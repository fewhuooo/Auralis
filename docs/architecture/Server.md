---
updated: 2026-12-22
status: active
scope: 后端技术栈、模块边界、核心机制、AI 调优与验证命令
---

# Auralis 后端架构与模块说明

Auralis 后端基于 Java 21 与 Spring Boot 4.1 构建，采用 Spring Modulith 模块化单体架构。

> [!NOTE]
> 所有环境均全局关闭 `spring.jpa.open-in-view`（禁用视图层延迟加载，强制在事务内完成 DTO 映射，避免长连接占用与隐式查库）。

## 技术栈

下表列出服务端主要依赖与运行时组件：

| 组件 | 选型与版本 | 说明 |
| :--- | :--- | :--- |
| 运行时 | Java 21 / Spring Boot `4.1.0` | 含 Spring Modulith `2.1.0` 与 Springdoc `3.0.0` |
| 数据与迁移 | PostgreSQL 17 + `pgvector` | Flyway `V1–V55`（含 50 个 `.sql` 脚本与 5 个 Java 迁移类：`V9`、`V11`、`V20`、`V21`、`V51`） |
| AI 与存储 | LangChain4j Core `1.22.0` | MinIO SDK `8.5.17`，Jackson 3 |
| 测试栈 | JUnit / MockMvc / Mockito `5.23.0` | H2 `2.2.224` 与 Testcontainers `2.0.5` |

## 领域模块边界

`com.auralis.app.*` 下共包含 12 个顶层模块：

| 模块 | 核心职责 |
| :--- | :--- |
| `identity` | 用户、邮箱验证码、JWT、刷新令牌轮换、设备、头像与异步注销 |
| `subject` | 学科同步写入、未删除名称唯一约束、按 UUID 升序加锁与级联事件 |
| `source` | 来源/资产/解析包控制器、MinIO 适配器、校验器与保留期清理 |
| `knowledge` | 知识块单条查询、同步写入、SHA-256 内容哈希与变更事件 |
| `task` | 任务同步写入（含可选 `subjectId` 与 `location`）及归属校验 |
| `note` | 三类笔记同步写入、业务层校验同来源同类型唯一及删除/迁科级联 |
| `review` | FSRS-6 调度器、4 个复习路由、统一 `sync_seq` 分配与进度重置 |
| `focus` | 专注会话幂等上报与按 `user_seq` 增量拉取 |
| `sync` | 推送/拉取/分页快照、单条独立子事务处理与 30 天清理 |
| `ai` | Chat、Overview、BYOK、摄入 worker、向量检索与用量守卫 |
| `realtime` | 5 分钟一次性票据、`/ws/events` 握手核销与提交后广播 |
| `shared` | 配置、全局异常处理、Problem Details、分页、安全上下文与追踪 |

`ArchitectureTests` 强制守护以下 3 条架构不变量：

- `ApplicationModules.of(AuralisApplication.class).verify()` 校验模块隔离。
- 业务适配器禁止直接注入 Provider 端口或注册表，必须统一经 `AiInvocationGateway`。
- 任意 Repository 的 `@Query` JPQL 禁止引用其他模块的 `@Entity`。

## 鉴权、锁序与事务边界

- **即时会话吊销**：`JwtAuthenticationFilter` 每次受保护请求核验 `typ == "access"`、`ACTIVE`、`credentialGeneration`、设备未吊销与关联刷新会话未吊销。
- **异步账号注销**：`DELETE /api/auth/me` 禁用账号、吊销设备并快照对象键（`not_before = now + presignTtl + 60s`）；定时任务在事务外删除对象后级联清理用户。
- **核心写路径锁序**：PostgreSQL 用户行锁使用 `FOR NO KEY UPDATE`（锁定用户行防写冲突，但不阻塞子表外键并发插入）；写路径遵循 `users → subjects (UUID 升序) → 具体资源行 → 同步高水位行`（记录用户最新变更序号的游标锚点）。
- **级联与 AI 锁序**：学科删除监听先执行 `ConversationService` 再执行 `SourceService`；AI 用量锁序为 `users → ai_usage_locks (GLOBAL → USER → TASK)`。
- **跨表一致读快照**：分页快照、复习增量、Overview 读取与用量快照统一使用 `Isolation.REPEATABLE_READ`（可重复读隔离级别，避免分页前后数据撕裂）。
- **事务外执行外部 I/O**：MinIO、Gzip 校验、SMTP 与外部 AI 调用均置于事务外执行，防止慢网络长期占用数据库连接。

## 核心子系统

### 同步与 FSRS-6 复习

- **Core Sync**：每条变更在独立子事务（`REQUIRES_NEW`）中提交，单条冲突不影响同批其他条目；按 `(user_id, server_device_id, client_mutation_id)` + `request_hash` 幂等回放，变更日志保留 30 天。
- **FSRS-6 基础参数**：与 `@auralis/local-core` 共享官方 21 权重 `W[0..20]` 及 `round6`（`1e-6`）精度；`DECAY = -W[20] (-0.1542)`，`DESIRED_RETENTION = 0.90`。
- **FSRS-6 间隔约束**：`AGAIN`（忘记）短期重学 `600` 秒、默认难度 `5.0`（范围 `[1.0, 10.0]`）、最小稳定性 `0.01` 天、最大间隔 `36500` 天、掌握阈值 `stability >= 14.0` 天。
- **同日复评公式**：当 `elapsedDays < 1.0` 时采用 $S' = S \cdot \text{sInc}$，其中 $S$ 为当前稳定性、$S'$ 为更新后稳定性、评分 $g \in \{1,2,3,4\}$ 对应忘记/模糊/熟悉/极熟，$\text{sInc} = e^{W_{17}(g - 3 + W_{18})} \cdot S^{-W_{19}}$；当 $g \ge 3$（熟悉/极熟）时对增幅因子做 `Math.max(1.0, sInc)` 下界保护（同日答对不降低稳定性），且最终稳定性不低于 `MIN_STABILITY (0.01)`。
- **跨日复评**：按阻尼均值回归更新难度（向最容易的初始难度平滑靠拢），并分别计算遗忘或召回稳定性。
- **结课上限与静音**：仅对非「忘记」（`grade != 1`）且当日（按 `clientLocalDate` 判定，缺省回退 UTC）未超过 `courseEndDate` 的记录按 `max(1, floor(remainingDays / 2))` 截断间隔；已手动结课或过期后抑制到期提醒。
- **内容耦合与并发**：正文变更重置 `review_states` 并推进 `sync_seq`；陈旧 `contentHash` 返回 `409`；乱序较早评分仅记审计不回退状态；单步撤销仅限最新未撤销事件。
- **增量收敛**：`review_subject_settings`、`review_states`、`review_events` 共享 `sync_seq`，由 `GET /api/reviews/changes` 合并返回。

### Overview 三阶段与 Token 预算

- **流水线（`overview-markdown-v2`）**：由直接同步入口驱动，配合 `OverviewGenerationCoordinator` 租约与 `overview_cache_capacity_guard` 容量驱逐。
- **CLEAN 阶段**：对原始物理行编号，仅允许 5 类白名单闭区间排除（`COVER_COPYRIGHT`、`PREFACE_REVISION`、`TOC`、`COURSE_ADMIN`、`CONTENT_PREVIEW`），逐字切片保留其余原文。
- **分批窗口**：超容时按核心窗口 `32,000` 字符、重叠 `300` 字符、单行切分阈值 `4,000` 字符执行分批处理。
- **OUTLINE 与 SUMMARY 收敛守卫**：`OUTLINE` 超容切为带行号 Map 与层级 Merge；`SUMMARY` 清理后 `<= 10,000` 字符软目标 `1200–1600`（上限锚点 `1,800`），超过时软目标 `3000–4000`（上限锚点 `5,000`）。`OUTLINE_MERGE` 与 `SUMMARY_MERGE` 两阶段均启用收敛守卫：每轮归并后若仍超出容量且缩减不足 10%（新长度 `>= 0.9 × 旧长度`），则中止并报 `OVERVIEW_PROMPT_BUDGET_EXCEEDED` 以防死循环。
- **输入估算器（`unicode-category-v1`）**：按每 100 个 Unicode 字符折算估算 Token 数——CJK `125`、拉丁 `60`、数字 `70`、空白 `40`、常见标点 `95`。
- **局部字节回退**：围栏代码块、符号密集行（结构符号 `>= 4` 且占比 `>= 1/8`）、长度 `>= 24` 的不透明串（如哈希/Base64），以及 CJK/拉丁以外脚本与 Emoji（码点 `>= 0x10000`）按 UTF-8 字节 1:1 计费，防止低估。
- **结构裕量与实测**：每请求 `+64`、每消息 `+8`、`structuredJson` `+32`；16 条跨模型回放估算/实际比 `1.47–2.12x`（中位 `1.91x`，0 低估）。
- **已知调优边界**：禁用单供应商系数拟合跨模型预算；混合行误删、大纲稳定性及密集英文/代码/OCR 长尾仍待使用独立验证集进一步实测。

下表列出 `OverviewBudgetPlanner` 各阶段最低输出 Token 公式（目标预留 `target = min + ceil(min / 2)`，受上下文与模型上限封顶）：

| 阶段 | 最低输出 Token 公式 | 变量口径说明 |
| :--- | :--- | :--- |
| `CLEAN` / `CLEAN_BATCH` | `256 + 64 * ceil(lines / 32)` | `lines`：`CLEAN` 为原文物理总行数，`CLEAN_BATCH` 为当前窗口可见行数 |
| `OUTLINE` | `512 + 256 * ceil(chars / 2000)` | `chars`：清理后正文的 Unicode 字符数 |
| `OUTLINE_MAP` / `OUTLINE_MERGE` | `min(4096, 768 + 256 * ceil(chars / 4000))` | `chars`：Map 为窗口正文长度，Merge 为局部议题 JSON 长度 |
| `SUMMARY_MAP` | `min(4096, 1024 + 256 * ceil(chars / 4000))` | `chars`：当前窗口核心正文或片段字符数 |
| `SUMMARY` | `512 + 2 * min(chars, cap)` | `chars <= 10,000` 时 `cap = 1,800`，超过时 `cap = 5,000` |
| `SUMMARY_MERGE` | `min(6144, 1024 + floor(chars / 2))` | `chars`：待汇总要点文本字符数 |

### 资料摄入、MinIO 与 pgvector

- **`FILE` 来源**：初始为 `AWAITING_CLIENT`；PC 上传 `parsed-document-v1`（单块 `<= 100,000` 字符、最多 `10,000` 块、总文本 `<= 2,000,000` 字符、压缩比 `<= 100x`）。
- **`TEXT` / `URL` 来源**：直接入队服务端解析，`UrlSecurityPolicy` 强制 DNS 钉扎（先校验目标公网 IP 再绑定发起请求，防 DNS 重绑定/SSRF 攻击）与最多 3 次重定向。
- **`IngestionWorker`**：按每块 `1,200` 字符、相邻块重叠 `120` 字符切片，租约 `300s`（最多重试 3 次），单批向量化 `<= 32` 条 / `<= 32 KiB`，原子切换 1024 维 `pgvector` HNSW 索引世代（generation）。

### 线程池、AI 配额与安全

- **有界执行池**（满载均按 `AbortPolicy` 拒绝）：`mvcAsyncTaskExecutor` 与 `overviewGenerationExecutor` 均为核心线程 `4`、最大线程 `8`、有界队列 `16`；`overviewSseWriterExecutor` 为固定 `8` 线程、有界队列 `8`；另配两个独立 1 线程守护定时器。
- **SSE 并发许可**：`OverviewSseAdapter` 限制 24 个并发请求与 8 个 SSE 许可（每 `750 ms` 发送 `:heartbeat` 保活注释）；队列拒绝返回 `503` + `Retry-After: 1`。
- **Chat Agent 限额**：默认 `maxIterations = 20`（配置硬上限 `30`）、`maxToolCalls = 40`（配置硬上限 `60`）、`attemptDeadlineSeconds = 300`、工具结果 `64 KiB`、请求体 `512 KiB`。
- **BYOK 与出站安全**：选用用户最近更新的有效 AES-GCM 密文凭据（Embedding 固定使用服务端托管配置）；出站仅许 HTTPS/443、禁重定向、DNS 钉扎与主机白名单。
- **诊断边界**：常规日志仅记录安全码、ID 与字节数；可选聊天原文诊断落盘默认关闭且不随账号删除清理，生产环境保持关闭。

下表列出 `application.yml` 默认 AI 额度配置：

| 参数 | 默认值 | 说明 |
| :--- | ---: | :--- |
| `globalConcurrent` / `perUserConcurrent` | `4` / `2` | 单用户 Overview 并发上限 `max(1, perUser - 1)` |
| `perUserHourlyTokens` / `perUserDailyTokens` | `1,000,000` / `2,000,000` | 用户小时/日平台窗口（不含 Embedding） |
| `globalDailyTokens` | `2,000,000` | 全局日平台额度窗口 |
| `reservationLeaseMillis` / `heartbeatMillis` | `300,000` / `10,000` | 预扣租约与心跳续期毫秒数 |
| `chatMaxOutputTokens` / `chatTaskTokens` | `4,096` / `655,360` | Chat 单次输出与任务总预算 |
| `overviewMaxCalls` / `overviewTaskTokens` | `0` / `524,288` | Overview 调用限制与任务总预算 |
| `ingestionMaxCalls` / `ingestionTaskTokens` | `512` / `16,777,216` | 摄入调用限制与任务总预算 |

## 开发与验证命令

在仓库根目录运行隔离 PG17 + TLS 全量或定向测试（注：MinIO 集成测试需额外启用 `-Dauralis.minio.it=true`）：

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1 -Tests ReviewServiceTests,Fsrs6SchedulerTests
```

在 `Auralis-Server/` 目录打包后端可执行 JAR：

```powershell
.\mvnw.cmd -B -ntp -DskipTests package
```

在仓库根目录生成并校验 OpenAPI 产物及双端 `schema.ts`：

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/generate-openapi-sdk.ps1
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/check-openapi.ps1
```
