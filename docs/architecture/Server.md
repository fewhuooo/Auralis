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
- FSRS-6 复习三表（`review_subject_settings`、`review_states`、`review_events`）共享用户级单调 `sync_seq`，由 `GET /api/reviews/changes` 在 `REPEATABLE_READ` 快照中按序合并返回并动态附带 `knowledgeBlockVersion`。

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
