# Auralis 后端模块与架构说明

更新时间：2026-12-22

文档状态：现行

权威范围：后端技术栈、12 个领域模块边界、鉴权与事务约束、核心流水线与开发验证命令

事实来源：`Auralis-Server/` 当前源码、`pom.xml`、`application*.yml` 与 `ArchitectureTests.java`

## 技术栈与运行配置

- **核心框架**：Java 21、Spring Boot `4.1.0`、Spring Modulith `2.1.0`、Spring Data JPA、Springdoc `3.0.0`、LangChain4j Core `1.22.0`、MinIO SDK `8.5.17`、Jackson 3（`JacksonConfiguration` 注册全局 `ObjectMapper` Bean）。
- **数据库与迁移**：PostgreSQL 17 + `pgvector`；Flyway `V1–V55`（50 个 SQL 迁移 + 5 个 Java 迁移：`V9`、`V11`、`V20`、`V21`、`V51`）。
- **JPA 规则**：所有环境关闭 `spring.jpa.open-in-view: false`，DTO 映射必须在事务内完成。
- **测试依赖**：JUnit、MockMvc、H2 `2.2.224`（PostgreSQL 兼容模式）、Testcontainers `2.0.5`（PG17 + pgvector、MinIO）、Mockito `5.23.0`。

## 12 个顶层模块边界（`com.auralis.app.*`）

| 模块 | 职责与核心入口 |
| --- | --- |
| `identity` | 用户、已验证邮箱验证码（10m TTL，HMAC-SHA256 存储）、bcrypt 密码、JWT（`typ=access`）、刷新令牌轮换家族吊销、设备管理、头像 PNG 归一化与异步账号注销（`AccountDeletionCleanupService` + `AccountDeletionObjectKeyProvider` SPI） |
| `subject` | 学科同步写入、活动态大小写不敏感名称唯一、`SubjectLockCoordinator`（按 UUID 升序加锁）、软删除级联事件 |
| `source` | `SourceController`（单条查询与 `reingest`）、`AssetController`、`ParsedDocumentController`、MinIO 适配器、`ParsedDocumentValidator`、资产与解析包保留期清理任务 |
| `knowledge` | `KnowledgeBlockController`（单条查询）、同步写入、`KnowledgeBlockContentHash`（SHA-256）、正文/所属学科变更事件 |
| `task` | 任务同步写入（可空 `subjectId`、可选 `location`、`TODO/IN_PROGRESS/DONE/CANCELLED`）、归属校验 |
| `note` | 笔记同步写入（`FILE_AI` / `SUBJECT_AI` / `STANDALONE`，活动态槽位唯一）、随学科删除与来源迁科级联 |
| `review` | `Fsrs6Scheduler`（纯函数 21 权重）、`ReviewController`（4 路由）、`ReviewService`、`ReviewSyncSequenceAllocator`、监听知识块正文变更重置进度 |
| `focus` | `FocusSessionController`（2 路由）、`FocusSessionService`（按 `clientSessionId` 幂等、分配单调 `user_seq`） |
| `sync` | `SyncController`（3 路由）、`SyncService`、`SyncMutationProcessor`（单条 `REQUIRES_NEW` 事务 + `InboundMutationRepository`）、`ChangeLogService`（`sync_cursor_high_water`）、`SyncRetentionService`（30 天保留期与 Micrometer 指标） |
| `ai` | `AiController`、`ChatRuntimeController`、`OverviewResultController`、`AiSettingsService`（BYOK AES-GCM）、`AiProviderDiscoveryService`、`ConversationService`、`SuggestionService`、`TextGenerationService`；子包涵盖 `ingestion`、`retrieval`、`usage`、`diagnostics`、`internal/chat`、`internal/provider`、`internal/security` |
| `realtime` | `RealtimeController`（5m 一次性哈希 ticket）、`RealtimeWebSocketConfiguration`（`/ws/events`）、握手核销拦截器、`RealtimeDomainEventListener`（`AFTER_COMMIT` 广播与吊销断连） |
| `shared` | 配置（`AuralisProperties`、`WebConfiguration`、`JacksonConfiguration`、`OpenApiConfiguration`）、领域事件、`ApiErrorCode`/`GlobalExceptionHandler`/`ApiProblemDetails`、游标分页、`AuthenticatedUser`、`TraceIdFilter` |

**自动化架构守护（`ArchitectureTests.java`）**：
1. `ApplicationModules.of(AuralisApplication.class).verify()` 校验 Spring Modulith 模块隔离。
2. `ChatAgentOrchestrator`、`OverviewGenerationService`、`AiProviderDiscoveryService`、`IngestionWorker` 禁止直接注入 `AiProviderPort`/`EmbeddingProviderPort` 或注册表，所有调用必须经 `AiInvocationGateway`。
3. 任意 Repository 的 `@Query` JPQL 禁止引用其他模块的 `@Entity`。

## 身份隔离、锁序与事务边界

- **即时会话吊销**：`JwtAuthenticationFilter` 每次受保护请求核验 `typ == "access"`、`user.status == ACTIVE`、`user.credentialGeneration == jwt.credentialGeneration`、`device.revokedAt == null` 且关联 `refreshSession.revokedAt == null` 与 `serverDeviceId` 匹配；吊销即刻生效，并同步断开 WebSocket。
- **异步账号注销**：`DELETE /api/auth/me` 禁用账号、吊销全设备、经 SPI 快照对象键并设 `not_before = now + presignTtl + 60s`。定时清理（默认 60s 间隔、30m 租约）在事务外删除对象，复核无新增对象键后清空 `refresh_sessions.replaced_by_session_id` 并删除 `users` 行（依赖 `ON DELETE CASCADE`，保留脱敏 `ai_usage_reservations` 与定期对象复扫任务）。
- **固定锁序与事务外 I/O**：
  - 用户行锁在 PG 上使用 `FOR NO KEY UPDATE`；Core 写路径遵循 `users → subjects (UUID asc) → 具体资源 → 高水位行`。
  - 学科删除监听器显式排序：`ConversationService`（`LOWEST_PRECEDENCE - 2`，锁 `conversations → chat_runs → chat_attempts`）先于 `SourceService`（`LOWEST_PRECEDENCE - 1`），与 Chat 运行时一致。
  - AI 用量锁序：`users → ai_usage_locks('GLOBAL' → 'USER:<id>' → 'TASK:<hash>')`。
  - `SyncService.snapshotPage`、`ReviewService.changes`、`OverviewResultService` 读取与 `AiUsageGuard.snapshotForUser` 均运行在 `@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)`。
  - 资产 `HEAD`/哈希流校验、解析包 Gzip/JSON 校验、MinIO 删除、SMTP 与所有外部 AI/Embedding 调用均置于事务外。

## 核心子系统运行机制

### 同步与 FSRS-6 复习
- Core 推送逐条在 `REQUIRES_NEW` 事务内执行，以 `(user_id, server_device_id, client_mutation_id)` + `request_hash` 幂等重放回执；变更日志保留 30 天，过期游标返回 `resetRequired = true` 引导分页快照重建。
- **FSRS-6 调度器（`Fsrs6Scheduler.java`）**：与共享内核 `packages/local-core/src/fsrs6.ts` 保持比特级一致的官方 **21 权重向量 `W[0..20]`** 与 `round6`（`1e-6`）精度：`DECAY = -W[20] (-0.1542)`、`FACTOR = 0.9^(1/DECAY) - 1`、`DESIRED_RETENTION = 0.90`、`AGAIN_LEARNING_SECONDS = 600`、`MAX_INTERVAL_DAYS = 36500`、`MIN_STABILITY = 0.01`、`DEFAULT_DIFFICULTY = 5.0`（范围 `[1.0, 10.0]`），已掌握阈值 `stability >= 14.0` 天。
  - 同日复评（`elapsedDays < 1.0`）走短期稳定性公式 $S' = S \cdot e^{W_{17}(g-3+W_{18})} \cdot S^{-W_{19}}$（`g >= 3` 时 `>= 1.0`）；跨日复评按阻尼均值回归更新难度与召回/遗忘稳定性。
  - **结课上限与静音**：设置 `courseEndDate` 且 `todayLocalDate <= courseEndDate` 时按 `capDays = remainingDays >= 2 ? max(1, floor(remainingDays / 2)) : 1` 截断间隔（`clientLocalDate` 须落在 `reviewedAt` UTC `±1` 天内）；`concluded === true` 或已过结课日则抑制到期提醒。
  - **内容耦合、乱序与撤销**：知识块正文变动触发 `KnowledgeBlockContentChangedEvent` 重置 `review_states` 并推进 `sync_seq`，提交陈旧 `contentHash` 返回 `409 RESOURCE_VERSION_CONFLICT`；乱序较早 `REVIEW`（`reviewedAt < lastReviewedAt`）仅追加审计事件不回退状态；单步撤销仅允许作用于最新未撤销事件（`state.lastEventId == target.id`）。
- FSRS-6 复习三表（`review_subject_settings`、`review_states`、`review_events`）共享用户级单调 `sync_seq`，由 `GET /api/reviews/changes` 在 `REPEATABLE_READ` 快照中按序合并返回并动态附带 `knowledgeBlockVersion`。

### Overview 3 阶段流水线与 Token 预算规划
- **流水线（`overview-markdown-v2`，`schemaVersion = 2`）**：由直接同步入口驱动（进程内合并 + `OverviewGenerationCoordinator` 租约与 `overview_cache_capacity_guard` 容量驱逐）：
  1. **`CLEAN` / `CLEAN_BATCH`**：对物理行编号 `[L1]..[Ln]`，仅允许 5 类白名单闭区间排除（`COVER_COPYRIGHT`、`PREFACE_REVISION`、`TOC`、`COURSE_ADMIN`、`CONTENT_PREVIEW`），程序逐字切片保留原文；超容按核心窗口 `32,000` 字符、重叠 `300` 字符（单行切分阈值 `4,000`）分批。
  2. **`OUTLINE` / `OUTLINE_MAP → OUTLINE_MERGE`**：单次直出 `# 主题` + 上位 `## 话题` + 1–2 条 `-` 短语；超容走带行号窗口 Map 与收敛守卫（`>= 0.9` 收缩检查）的层级 Merge。
  3. **`SUMMARY` / `SUMMARY_MAP → SUMMARY_MERGE`**：清理后 `<= 10,000` 字符软目标 `1200–1600`（预算锚点 `1,800`），`> 10,000` 字符软目标 `3000–4000`（预算锚点 `5,000`）；首段保留限定对象/条件并禁止脑补因果。
- **输入 Token 估算器（`AiInputTokenEstimator`，`unicode-category-v1`）**：每 100 码点权重为 CJK `125`、拉丁 `60`、数字 `70`、空白 `40`、常见标点 `95`；围栏代码块、结构符号密集行（`>= 4` 且占比 `>= 1/8`）、长度 `>= 24` 不透明串与补充平面/ZWJ/VS16 局部回退至 UTF-8 字节；附加裕量（每请求 `+64`、每消息 `+8`、`structuredJson` `+32`）。16 条跨模型回放估算/实际比 `1.47–2.12x`（中位 `1.91x`，0 低估）。
- **动态输出预算（`OverviewBudgetPlanner`）**：`target = min + ceil(min / 2)`，受 `min(contextHeadroom, configuredOutputCap, modelOutput)` 封顶；最低输出：`CLEAN*` `256 + 64 * ceil(lines/32)`、`OUTLINE` `512 + 256 * ceil(chars/2000)`、`OUTLINE_MAP/MERGE` `min(4096, 768 + 256 * ceil(chars/4000))`、`SUMMARY_MAP` `min(4096, 1024 + 256 * ceil(chars/4000))`、`SUMMARY` `512 + 2 * min(chars, 1800|5000)`、`SUMMARY_MERGE` `min(6144, 1024 + chars/2)`。
- **已知调优边界**：避免以单供应商系数拟合跨模型预算或把 HTTP 200/`stop` 当作质量通过；CLEAN 混合行误删与制度/手册例外条款保护、大纲条数稳定性及估算器代码/OCR 噪声长尾仍待留出验证。

### 资料摄入、MinIO 与 pgvector
- `FILE` 来源初始为 `AWAITING_CLIENT`；PC 端上传 `parsed-document-v1`（`application/gzip`，单块 `<= 100k` 字符、最多 `10k` 块、总文本 `<= 2M` 字符、压缩比 `<= 100x`）。`complete` 事务外校验通过后，短事务原子采纳唯一赢家、切 `INDEXING` 并入队摄入任务。
- `TEXT`/`URL` 来源直接入队服务端解析（`UrlSecurityPolicy` 强制公网 IP 钉扎、HTTPS/HTTP 白名单与最多 3 次重定向）。
- `IngestionWorker`（分块 `1200 / 120`）持租约（默认 300s，最多 3 次尝试）分批调用服务端 Embedding（单批 `<= 32` 条 / `<= 32 KiB`），检查点续跑后原子切换 `source_chunks.active` generation（PG 使用 1024 维 HNSW 余弦索引；H2 回退 JSON 余弦计算）。

### 线程池、AI 配额与安全
- **有界执行池**（`WebConfiguration.java`）：`mvcAsyncTaskExecutor`（4/8/队列 16）、`overviewGenerationExecutor`（4/8/队列 16）、两个独立 1 线程守护定时器（Deadline/Heartbeat）、`overviewSseWriterExecutor`（8/队列 8）；`OverviewSseAdapter` 限制 24 个并发请求许可与 8 个 SSE 许可（750ms `:heartbeat`）。队列拒绝统一返回 `503 SERVICE_UNAVAILABLE` + `Retry-After: 1`。
- **默认配额**（`application.yml`）：`globalConcurrent=4`、`perUserConcurrent=2`（单用户 Overview 并发上限 `max(1, perUserConcurrent - 1)`）、`perUserHourlyTokens=1,000,000`、`perUserDailyTokens=2,000,000`、`globalDailyTokens=2,000,000`、`reservationLeaseMillis=300,000`、`heartbeatMillis=10,000`、`chatMaxOutputTokens=4,096`、`chatTaskTokens=655,360`、`overviewMaxCalls=0`、`overviewTaskTokens=524,288`、`ingestionMaxCalls=512`、`ingestionTaskTokens=16,777,216`。
- **Chat Agent 限额**：默认 `maxIterations=20`（硬帽 `30`）、`maxToolCalls=40`（硬帽 `60`）、`attemptDeadlineSeconds=300`（硬帽 `300`）、`maxToolResultUtf8Bytes=64 KiB`、`maxSerializedRequestUtf8Bytes=512 KiB`。
- **BYOK 与出站安全**：选用用户最近更新且含非空 AES-GCM 密文密钥的凭据，未配置回退平台生成端点；Embedding 始终由服务端托管。外部 Provider 仅允许 HTTPS 默认/443 端口、禁重定向、DNS 公网钉扎与 `AURALIS_AI_ALLOWED_PROVIDER_HOSTS` 主机白名单。
- **诊断边界**：常规日志仅记录安全错误码、ID、计数与字节数。可选本地诊断（`OverviewTrace` 与默认关闭的 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED`）落盘文件不随账号/来源删除自动清理，生产环境应关闭。

## 开发、契约与验证命令

- **隔离 PG17 + MinIO + TLS 全量测试**（仓库根目录）：
  - `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1`
  - 定向测试：`pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1 -Tests ReviewServiceTests,Fsrs6SchedulerTests`
- **打包 JAR**（`Auralis-Server/`）：`.\mvnw.cmd -B -ntp -DskipTests package`
- **OpenAPI 契约与双端 SDK 同步**（仓库根目录，固定 `openapi-typescript@7.13.0`）：
  - 生成：`pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/generate-openapi-sdk.ps1`
  - 校验：`pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/check-openapi.ps1`
