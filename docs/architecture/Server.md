---
updated: 2026-12-22
status: active
scope: 后端技术栈、模块边界、核心机制、AI 调优与验证命令
---

# Auralis 后端架构与模块说明

Auralis 后端基于 Java 21 与 Spring Boot 4.1 构建，采用 Spring Modulith 模块化单体架构。

> [!NOTE]
> 所有环境均全局关闭 `spring.jpa.open-in-view`，DTO 映射必须在事务内完成。

## 技术栈

下表列出服务端主要依赖与运行时组件：

| 组件 | 选型与版本 | 说明 |
| :--- | :--- | :--- |
| 运行时 | Java 21 / Spring Boot `4.1.0` | 含 Spring Modulith `2.1.0` 与 Springdoc `3.0.0` |
| 数据与迁移 | PostgreSQL 17 + `pgvector` | Flyway `V1–V55`（50 SQL + 5 Java 迁移） |
| AI 与存储 | LangChain4j Core `1.22.0` | MinIO SDK `8.5.17`，Jackson 3 |
| 测试栈 | JUnit / MockMvc / Mockito `5.23.0` | H2 `2.2.224` 与 Testcontainers `2.0.5` |

## 领域模块边界

`com.auralis.app.*` 下共包含 12 个顶层模块：

| 模块 | 核心职责 |
| :--- | :--- |
| `identity` | 用户、邮箱验证码、JWT、刷新令牌轮换、设备、头像与异步注销 |
| `subject` | 学科同步写入、名称唯一约束、按 UUID 升序加锁与级联事件 |
| `source` | 来源/资产/解析包控制器、MinIO 适配器、校验器与保留期清理 |
| `knowledge` | 知识块单条查询、同步写入、SHA-256 内容哈希与变更事件 |
| `task` | 任务同步写入（含可选 `subjectId` 与 `location`）及归属校验 |
| `note` | 三类笔记同步写入、活动态槽位唯一与删除/迁科级联 |
| `review` | FSRS-6 调度器、4 个复习路由、统一 `sync_seq` 分配与进度重置 |
| `focus` | 专注会话幂等上报与按 `user_seq` 增量拉取 |
| `sync` | 推送/拉取/分页快照、单条 `REQUIRES_NEW` 事务与 30 天清理 |
| `ai` | Chat、Overview、BYOK、摄入 worker、向量检索与用量守卫 |
| `realtime` | 5 分钟一次性 ticket、`/ws/events` 握手核销与提交后广播 |
| `shared` | 配置、全局异常处理、Problem Details、分页、安全上下文与追踪 |

`ArchitectureTests` 强制守护以下 3 条架构不变量：

- `ApplicationModules.of(AuralisApplication.class).verify()` 校验模块隔离。
- 业务适配器禁止直接注入 Provider 端口或注册表，必须统一经 `AiInvocationGateway`。
- 任意 Repository 的 `@Query` JPQL 禁止引用其他模块的 `@Entity`。

## 鉴权、锁序与事务边界

- **即时会话吊销**：`JwtAuthenticationFilter` 每次受保护请求核验 `typ == "access"`、`ACTIVE`、`credentialGeneration`、设备未吊销与关联刷新会话未吊销。
- **异步账号注销**：`DELETE /api/auth/me` 禁用账号、吊销设备并快照对象键（`not_before = now + presignTtl + 60s`）；定时任务在事务外删对象后级联清理用户。
- **固定锁序**：PG 用户行锁使用 `FOR NO KEY UPDATE`；Core 写路径遵循 `users → subjects (UUID asc) → 具体资源 → 高水位行`。
- **级联与 AI 锁序**：学科删除监听先执行 `ConversationService` 再执行 `SourceService`；AI 用量锁序为 `users → ai_usage_locks (GLOBAL → USER → TASK)`。
- **快照与事务外 I/O**：分页快照、复习增量、Overview 读取与用量快照均用 `Isolation.REPEATABLE_READ`；MinIO、Gzip 校验、SMTP 与 AI 调用均置于事务外。

## 核心子系统

### 同步与 FSRS-6 复习

- **Core Sync**：逐条在 `REQUIRES_NEW` 事务内处理并按 `(user_id, server_device_id, client_mutation_id)` + `request_hash` 幂等回放；变更日志保留 30 天。
- **FSRS-6 基础参数**：与 `@auralis/local-core` 共享官方 21 权重 `W[0..20]` 及 `round6` 精度；`DECAY = -W[20] (-0.1542)`，`DESIRED_RETENTION = 0.90`。
- **FSRS-6 间隔约束**：`AGAIN` 重学 `600s`、默认难度 `5.0`（`[1.0, 10.0]`）、最小稳定性 `0.01`、最大间隔 `36500` 天、掌握阈值 `stability >= 14.0` 天。
- **同日与跨日公式**：`elapsedDays < 1.0` 时走短期稳定性 $S' = S \cdot e^{W_{17}(g-3+W_{18})} \cdot S^{-W_{19}}$；跨日按阻尼均值回归更新难度与稳定性。
- **结课上限与静音**：`courseEndDate` 未过期时按 `max(1, floor(remainingDays / 2))` 截断间隔；已结课或过期后抑制到期提醒。
- **内容耦合与并发**：正文变更重置 `review_states` 并推进 `sync_seq`；陈旧 `contentHash` 返回 `409`；乱序较早评分仅记审计；单步撤销仅限最新未撤销事件。
- **增量收敛**：`review_subject_settings`、`review_states`、`review_events` 共享 `sync_seq`，由 `GET /api/reviews/changes` 合并返回。

### Overview 三阶段与 Token 预算

- **流水线（`overview-markdown-v2`）**：由直接同步入口驱动，配合 `OverviewGenerationCoordinator` 租约与 `overview_cache_capacity_guard` 容量驱逐。
- **CLEAN 阶段**：对原始物理行编号，仅允许 5 类白名单闭区间排除（`COVER_COPYRIGHT`、`PREFACE_REVISION`、`TOC`、`COURSE_ADMIN`、`CONTENT_PREVIEW`），逐字切片保留原文。
- **分批窗口**：超容时按核心窗口 `32,000` 字符、重叠 `300` 字符、单行切分阈值 `4,000` 字符执行分批处理。
- **OUTLINE 阶段**：直出 `# 主题` + 上位 `## 话题` + 1–2 条短语；超容切为带行号 Map 与 `>= 0.9` 收敛守卫的层级 Merge。
- **SUMMARY 阶段**：清理后 `<= 10,000` 字符软目标 `1200–1600`（锚点 `1,800`）；超过时软目标 `3000–4000`（锚点 `5,000`）。
- **输入估算器（`unicode-category-v1`）**：每 100 码点权重为 CJK `125`、拉丁 `60`、数字 `70`、空白 `40`、常见标点 `95`；代码与不透明串局部回退字节计费。
- **结构裕量与实测**：每请求 `+64`、每消息 `+8`、`structuredJson` `+32`；16 条跨模型回放估算/实际比 `1.47–2.12x`（中位 `1.91x`，0 低估）。
- **已知边界**：禁用单供应商系数拟合跨模型预算；混合行误删、大纲稳定性与估算器代码/OCR 长尾仍待留出验证。

下表列出 `OverviewBudgetPlanner` 各阶段最低输出公式（`target = min + ceil(min / 2)`，受上下文与模型上限封顶）：

| 阶段 | 最低输出 Token 公式 |
| :--- | :--- |
| `CLEAN` / `CLEAN_BATCH` | `256 + 64 * ceil(lines / 32)` |
| `OUTLINE` | `512 + 256 * ceil(chars / 2000)` |
| `OUTLINE_MAP` / `OUTLINE_MERGE` | `min(4096, 768 + 256 * ceil(chars / 4000))` |
| `SUMMARY_MAP` | `min(4096, 1024 + 256 * ceil(chars / 4000))` |
| `SUMMARY` | `512 + 2 * min(chars, 1800 \| 5000)` |
| `SUMMARY_MERGE` | `min(6144, 1024 + chars / 2)` |

### 资料摄入、MinIO 与 pgvector

- **`FILE` 来源**：初始为 `AWAITING_CLIENT`；PC 上传 `parsed-document-v1`（单块 `<= 100k` 字符、最多 `10k` 块、总文本 `<= 2M` 字符、压缩比 `<= 100x`）。
- **`TEXT` / `URL` 来源**：直接入队服务端解析，`UrlSecurityPolicy` 强制公网 IP 钉扎与最多 3 次重定向。
- **`IngestionWorker`**：分块 `1200 / 120`，租约 `300s`（最多 3 次），单批 Embedding `<= 32` 条 / `<= 32 KiB`，原子切换 1024 维 pgvector HNSW generation。

### 线程池、AI 配额与安全

- **有界执行池**：`mvcAsyncTaskExecutor`（4/8/队列 16）、`overviewGenerationExecutor`（4/8/队列 16）、`overviewSseWriterExecutor`（8/队列 8）及两个独立 1 线程定时器。
- **SSE 并发许可**：`OverviewSseAdapter` 限制 24 个并发请求与 8 个 SSE 许可（750ms `:heartbeat`）；队列拒绝返回 `503` + `Retry-After: 1`。
- **Chat Agent 限额**：默认 `maxIterations = 20`（硬帽 `30`）、`maxToolCalls = 40`（硬帽 `60`）、`attemptDeadlineSeconds = 300`、工具结果 `64 KiB`、请求体 `512 KiB`。
- **BYOK 与出站安全**：选用用户最近更新的有效 AES-GCM 密文凭据（Embedding 恒为服务端托管）；出站仅许 HTTPS/443、禁重定向、DNS 钉扎与主机白名单。
- **诊断边界**：常规日志仅记录安全码、ID 与字节数；可选聊天原文诊断默认关闭且不随账号删除清理，生产环境保持关闭。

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

在仓库根目录运行隔离 PG17 + MinIO + TLS 全量或定向测试：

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
