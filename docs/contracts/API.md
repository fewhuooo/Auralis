# Auralis HTTP / SSE / WebSocket 接口契约

更新时间：2026-12-22

文档状态：现行

权威范围：后端全部 48 条路径 / 59 个 REST 操作、`WS /ws/events`、Actuator/OpenAPI 入口与 Problem Details 错误规范

事实来源：`Auralis-Server` 全部 12 个 `@RestController` 与 [auralis-openapi.json](openapi/auralis-openapi.json)（OpenAPI 3.1.0，v0.1.0）

> 机器可读契约以 `docs/contracts/openapi/auralis-openapi.json` 为准，双端 `src/api/generated/schema.ts` 通过 `scripts/generate-openapi-sdk.ps1` 同源生成。Chat 流式字段、工具 Schema 与 SSE 事件细则见 [ChatRuntime.md](ChatRuntime.md)。

## 通用规则

- **路径与格式**：统一 `/api/...` 前缀，JSON 小驼峰字段，UUID 字符串，RFC 3339 UTC 时间戳，直接返回 DTO（无外层 `Result<T>` 包装）。
- **认证与归属**：受保护接口使用 `Authorization: Bearer <accessToken>`；服务端始终从认证主体取 `userId`，不接受请求体传入 owner。每次受保护请求均校验 `typ == "access"`、`ACTIVE` 状态、`credentialGeneration`、设备未吊销与关联刷新会话未吊销；吊销会话/设备即时生效。
- **CORS**（`/api/**`）：允许 `GET, POST, PUT, PATCH, DELETE, OPTIONS`；允许头 `Authorization, Content-Type, X-Trace-Id, X-Realtime-Ticket, X-Overview-Request-Id`；暴露头 `X-Trace-Id, Retry-After, Location`；允许凭据，`maxAge = 3600`。
- **追踪**：有效 `X-Trace-Id`（`[A-Za-z0-9_-]{1,64}`）原样回显，否则生成 UUID 并写入响应头及 Problem Details `traceId`。

## Problem Details 错误映射

失败响应返回 `application/problem+json`（字段：`type`、`title`、`status`、`detail`、`instance`、`code`、`traceId`、`fieldErrors`，以及按场景出现的 `current`、`retryAfterSeconds`、`resetAt`）：

| HTTP | 典型 `code` |
| --- | --- |
| `400` | `VALIDATION_FAILED`、`UPLOAD_VALIDATION_FAILED`、`PARSED_DOCUMENT_INVALID`、`CHAT_TOOL_ARGUMENT_INVALID`、`CHAT_TOOL_NOT_ALLOWED` |
| `401` | `UNAUTHENTICATED`（缺失/过期/吊销 Access JWT、误传 Refresh Token 或凭据错误） |
| `403` | `FORBIDDEN`、`SOURCE_SCOPE_DENIED` |
| `404` | `RESOURCE_NOT_FOUND`、`RESOURCE_DELETED`（跨用户访问统一返回 404 不泄露归属） |
| `405` / `406` / `415` | `VALIDATION_FAILED` / `NOT_ACCEPTABLE` / `VALIDATION_FAILED` |
| `409` | `RESOURCE_VERSION_CONFLICT`（可附带 `current`）、`MUTATION_REJECTED`、`PARSED_DOCUMENT_CONFLICT`、`INGESTION_REVISION_STALE`、`CHAT_PROTOCOL_UNSUPPORTED`、`CHAT_RUN_ACTIVE`、`CHAT_RUN_FENCE_LOST`、`CHAT_REQUEST_CONFLICT`、`CHAT_SCOPE_CONFLICT`、`CHAT_PROFILE_CHANGED`、`CHAT_RETRY_NOT_ALLOWED`、`CHAT_RECOVERY_NOT_ALLOWED`、`CHAT_ACTIVITY_CONFLICT`、`SOURCE_SCOPE_CHANGED`、`CHAT_CONTEXT_UNAVAILABLE`、`SOURCE_NOT_READY` |
| `413` | `UPLOAD_VALIDATION_FAILED`（超上传上限）、`AI_REQUEST_BUDGET_EXCEEDED` |
| `422` | `INGESTION_FAILED`、`AI_TASK_BUDGET_EXCEEDED` |
| `429` | `RATE_LIMITED`（`Retry-After: 60`）、`AI_CONCURRENCY_LIMIT`、`AI_HOURLY_QUOTA_EXCEEDED`、`AI_DAILY_QUOTA_EXCEEDED` |
| `502` | `MODEL_PROVIDER_ERROR`、`OVERVIEW_PROVIDER_OUTPUT_TOO_LARGE`、`OVERVIEW_PROMPT_BUDGET_EXCEEDED`、`OVERVIEW_PROVIDER_OUTPUT_TRUNCATED`、`OVERVIEW_RECOVERY_EXHAUSTED` |
| `503` | `MODEL_UNAVAILABLE`、`SERVICE_UNAVAILABLE`（`Retry-After: 1`）、`AI_GLOBAL_QUOTA_EXCEEDED` |
| `504` | `MODEL_TIMEOUT`、`CHAT_ATTEMPT_DEADLINE` |
| `500` | `INTERNAL_ERROR`、`AI_POLICY_CONTRACT_VIOLATION` |

## 1. 认证与账号（17 ops）

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `POST /api/auth/register/email-code` | 公开 | `204` | `{email}`；异步发送 6 位注册验证码（10m TTL，用途隔离）。 |
| `POST /api/auth/register` | 公开 | `201` + `Location` | `{username(1..64,不含@), email, emailCode([0-9]{6}), password(8..72B,大小写+符号), clientDeviceKey, deviceName, platform}` → `AuthResult`；重名/重邮 `409`。 |
| `POST /api/auth/login` | 公开 | `200` | `{username(用户名或已验证邮箱), password, clientDeviceKey, deviceName, platform}` → `AuthResult`；带限流，同设备替换活跃会话。 |
| `POST /api/auth/password/reset/email-code` | 公开 | `204` | `{email}`；对不存在或禁用邮箱同样返回 `204`。 |
| `POST /api/auth/password/reset` | 公开 | `204` | `{email, emailCode, newPassword}`；递增 `credentialGeneration` 并吊销全部设备与会话。 |
| `POST /api/auth/refresh` | 公开 | `200` | `{refreshToken}`；轮换刷新会话并保持 `serverDeviceId`；重放旧/已吊销令牌会吊销整个轮换家族与设备。 |
| `POST /api/auth/logout` | Bearer | `204` | 吊销当前会话轮换家族（若无活跃会话一并吊销设备）并断开 WS。 |
| `GET /api/auth/me` | Bearer | `200` | 返回 `UserView {id, username, displayName, version, hasAvatar}`。 |
| `PUT /api/auth/me` | Bearer | `200` | `{baseVersion, displayName(1..120)}`；CAS 校验 `user.version`。 |
| `PUT /api/auth/password` | Bearer | `204` | `{baseVersion, currentPassword, newPassword}`；CAS 校验，递增 `credentialGeneration`，吊销其他设备、保留当前设备刷新态。 |
| `POST /api/auth/me/avatar` | Bearer | `204` | `multipart/form-data` part `file`；上限 5 MiB（请求 6 MiB），仅真 PNG/JPEG（`<=4096×4096`、`<=16M` 像素），服务端重编码为 PNG 存储。 |
| `GET /api/auth/me/avatar` | Bearer | `200` (`image/png`) | `Cache-Control: no-store, private`，`X-Content-Type-Options: nosniff`；无头像返回 `404`。 |
| `DELETE /api/auth/me/avatar` | Bearer | `204` | 删除当前用户头像。 |
| `DELETE /api/auth/me` | Bearer | `202` | `{password}`；幂等创建异步注销任务（禁用用户、吊销全设备、快照对象键并设延迟清理窗口），无公开状态查询路由。 |
| `GET /api/auth/sessions` | Bearer | `200` | 返回按 `serverDeviceId` 去重的活跃设备会话列表（当前设备置顶）。 |
| `DELETE /api/auth/sessions/{sessionId}` | Bearer | `204` | 吊销目标设备全部会话并断开 WS；不存在或跨用户 `404`。 |
| `DELETE /api/auth/sessions/others` | Bearer | `204` | 吊销除当前 `serverDeviceId` 外全部设备与会话并断开 WS。 |

## 2. 统一同步账本与单条查询（6 ops）

`SUBJECT`、`SOURCE`、`KNOWLEDGE_BLOCK`、`TASK`、`NOTE` 五类核心资源统一经 Sync 同步变更。

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `POST /api/sync/push` | Bearer | `200` | `{serverDeviceId, mutations[0..200]}`；`serverDeviceId` 须匹配 JWT（否则 `403`）。支持 `CREATE\|UPDATE\|DELETE\|RESTORE`。逐条 `REQUIRES_NEW` 事务，按 `(userId, serverDeviceId, clientMutationId)` + `requestHash` 幂等（冲突返回单条 `CONFLICT`/`REJECTED` 回执）；`CREATE` 须 `baseVersion=0`。返回 `{results[], serverCursor}`。 |
| `GET /api/sync/pull` | Bearer | `200` | `?cursor=<opaque>&limit=<1..200,默认100>`；返回 `{changes[], nextCursor, hasMore, resetRequired}`。变更日志保留 30 天，游标过期返回 `resetRequired=true`。 |
| `GET /api/sync/snapshot/pages` | Bearer | `200` | `?resourceType=<必选>&cursor=<可选>&limit=<1..500,默认500>`；`REPEATABLE_READ` 快照内先读 `latestCursor` 再查页（含软删除墓碑）。返回 `{latestCursor, resourceType, items[], nextCursor, hasMore}`。 |
| `GET /api/knowledge-blocks/{id}` | Bearer | `200` | 归属校验活动态单条查询（用于冲突解决）。 |
| `GET /api/sources/{id}` | Bearer | `200` | 归属校验活动态单条查询（含只读 `ingestionRevision`、`ingestionStatus`、`assetSizeBytes`）。 |
| `POST /api/sources/{id}/reingest` | Bearer | `200` | `{baseVersion}`；CAS 校验，拒绝 `READY` 来源（`409`）。`FILE` 若已有 `ACCEPTED` `ParsedDocument` 则复用入队 `INDEXING`，否则旋转修订回到 `AWAITING_CLIENT`；`TEXT`/`URL` 旋转修订回到 `PENDING` 并入队。 |

## 3. FSRS-6 复习（4 ops）

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `POST /api/reviews/records` | Bearer | `200` | `{clientEventId, knowledgeBlockId, action(REVIEW\|ARCHIVE\|REOPEN), rating?, reviewedAt?, clientLocalDate?, durationSeconds?(0..86400), contentHash(64-hex)}`；`REVIEW` 必传 `rating`。按 `(userId, clientEventId)` 幂等回放（载荷不一致 `409 MUTATION_REJECTED`）；`contentHash` 失配 `409 RESOURCE_VERSION_CONFLICT`；乱序较早 `REVIEW` 仅记审计事件不回退状态。返回 `{event, state}`。 |
| `POST /api/reviews/undo` | Bearer | `200` | `{clientUndoId, knowledgeBlockId, targetClientEventId}`；按 `(userId, clientUndoId)` 幂等；仅允许撤销该知识块最新未撤销事件（`state.lastEventId == target.id`，否则 `409`），恢复 `before_state_json`。返回 `{event, state}`。 |
| `PUT /api/reviews/subjects/{subjectId}/settings` | Bearer | `200` | `{courseEndDate(YYYY-MM-DD\|null), concluded(boolean)}`；先锁学科再锁设置并分配 `sync_seq`，返回 `SubjectSettingView`。 |
| `GET /api/reviews/changes` | Bearer | `200` | `?afterSeq=<>=0,默认0>&limit=<1..200,默认100>`；`REPEATABLE_READ` 只读快照，按用户级统一 `sync_seq` 合并返回 `{states[], subjectSettings[], events[], nextSeq, hasMore}`（附带实时 `knowledgeBlockVersion`）。 |

## 4. 专注会话（2 ops）

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `GET /api/focus-sessions` | Bearer | `200` | `?afterSeq=<>=0,默认0>&limit=<1..500,默认200>`；按 `user_seq ASC` 返回 `{items[], nextSeq, hasMore}`。 |
| `POST /api/focus-sessions` | Bearer | `200` | `{clientSessionId, taskId?, startedAt, endedAt, durationSeconds(0..86400), completed}`；校验时间窗与 `durationSeconds <= elapsed`。按 `(userId, clientSessionId)` 幂等（载荷不一致 `409 RESOURCE_VERSION_CONFLICT`），分配单调 `user_seq`。 |

## 5. 资产与解析包直传（5 ops）

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `POST /api/assets/upload-intents` | Bearer | `201` + `Location` | `{baseVersion(0), clientImportId, originalName(<=255), sizeBytes(1..50MiB), mimeType, sha256?(64-hex)}`；按 `clientImportId` 幂等（元数据失配 `409`），`UPLOADING`/`FAILED` 重发 PUT URL，`READY`/`ORPHANED` 返回 `uploadUrl: null`。 |
| `POST /api/assets/{id}/complete` | Bearer | `200` | 无请求体；事务外执行存储 `HEAD` 与 SHA 校验，随后短事务置 `READY` 或 `FAILED`（`400`，保留对象待重试）；对 `READY` 幂等。 |
| `POST /api/assets/{id}/download-url` | Bearer | `200` | 仅限归属 `READY` 资产，返回 `{url, expiresAt, originalName, mimeType}`。 |
| `POST /api/sources/{sourceId}/parsed-documents/upload-intents` | Bearer | `201` + `Location` | `{ingestionRevision, schemaVersion(1), parserId, parserVersion, normalizationVersion, ocrModelVersion?, sourceAssetSha256, payloadSha256, sizeBytes}`；仅限当前修订的 `FILE` 来源（过期 `409`），签发 `application/gzip` 预签名 PUT URL。 |
| `POST /api/sources/{sourceId}/parsed-documents/{parsedDocumentId}/complete` | Bearer | `200` | 无请求体；事务外校验存储对象、资产 SHA 与有界 gzip/JSON，短事务原子采纳首个合法赢家并入队摄入；同修订同 `payloadSha256` 回放赢家，异哈希 `409 PARSED_DOCUMENT_CONFLICT`。 |

## 6. Overview 生成与正式结果（7 ops）

| 方法与路径 | 鉴权 | 状态码 / 媒体 | 契约要点 |
| --- | --- | --- | --- |
| `POST /api/ai/source-overviews` | Bearer | `200` (`json` / `sse`) | 可选头 `X-Overview-Request-Id`、`Accept: text/event-stream`。体 `{sourceId, mode(ALL\|OUTLINE\|SUMMARY), instruction?(<=2000), retryOfRequestId?}`。返回 `OverviewResponse {schemaVersion:2, title, outlineMarkdown, summaryMarkdown}`（SSE 含 750ms `:heartbeat` 与 `result`/`error` 终态）；不直接写入 `overview_results`。 |
| `POST /api/ai/subject-overviews` | Bearer | `200` (`json` / `sse`) | 同头与 SSE 包装。体 `{subjectId, mode, instruction?, sources[]（非空）, retryOfRequestId?}`。 |
| `GET /api/overview-results/sources/{sourceId}` | Bearer | `200` | 可选 `?ingestionRevision=<UUID>`；`REPEATABLE_READ` 只读返回当前 `READY` 来源的 v2 `OverviewResultView`；缺失或过期 `404`。 |
| `PUT /api/overview-results/sources/{sourceId}` | Bearer | `200` | `OverviewResultCommand {baseVersion, clientWriteId, mode, ingestionRevision, sourceManifest(空), inputFingerprint?, outlineGeneratedAt?, summaryGeneratedAt?, result(v2)}`；CAS + `(userId, clientWriteId)` 幂等（失配 `409`）；首次建档须 `baseVersion=0` 且 `mode=ALL`。 |
| `GET /api/overview-results/subjects/{subjectId}` | Bearer | `200` | `REPEATABLE_READ` 重算并核对 `READY` `FILE` 来源 `SOURCE_OVERVIEW_PARTS` manifest 与指纹。 |
| `PUT /api/overview-results/subjects/{subjectId}` | Bearer | `200` | 同 `OverviewResultCommand`（`ingestionRevision` 须为 null，`sourceManifest` 与 `inputFingerprint` 必填且匹配当前分片版本）。 |
| `POST /api/overview-results/subjects/statuses` | Bearer | `200` | `{subjectIds(1..100)}`；保序去重返回各学科状态（`AVAILABLE\|MISSING\|UNAVAILABLE`）及版本号。 |

## 7. Chat 运行时与会话（11 ops）

完整 SSE 事件、工具协议与 `parts` 结构见 [ChatRuntime.md](ChatRuntime.md)。

| 方法与路径 | 鉴权 | 状态码 / 媒体 | 契约要点 |
| --- | --- | --- | --- |
| `GET /api/ai/conversations` | Bearer | `200` | 可选 `?subjectId=<UUID>`（筛选已绑定该学科的会话）；批量附带 `activeRun`。 |
| `POST /api/ai/conversations` | Bearer | `201` | `{title?(<=240), baseVersion(0), clientRequestId?(<=128)}`；按 `clientRequestId` 幂等，新建 `UNBOUND` 协议 1 会话。 |
| `GET /api/ai/conversations/{conversationId}` | Bearer | `200` | 返回含 `messages[]`（含 `parts[]` 与 `citations[]`）及 `activeRun` 的 `ConversationView`。 |
| `PATCH /api/ai/conversations/{conversationId}` | Bearer | `200` | `{title(1..240), baseVersion}`；CAS 校验，有活跃运行返回 `409 CHAT_RUN_ACTIVE`。 |
| `DELETE /api/ai/conversations/{conversationId}` | Bearer | `204` | 必选 `?baseVersion=<long>`；CAS 校验，活跃运行拒绝（`409`），软删除。 |
| `POST /api/ai/messages/stream` | Bearer | `200` (`sse`) | `{protocolVersion:1, action(turn\|activity_submission), conversationId, requestId, content?, readingContext?, selectionText?, activityId?, questionVersion?, submissionId?, answer?}`；按 `(userId, requestId)` + hash 幂等；执行器满队列直接结算 `FAILED` 并返回 `503`。 |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/attempts` | Bearer | `200` (`sse`) | `{requestId}`；在同 run 与用量任务下重试 `FAILED`/`CANCELLED` 或过期外部 `PENDING` 尝试（配置变更 `409 CHAT_PROFILE_CHANGED`）。 |
| `GET /api/ai/conversations/{conversationId}/runs/{runId}` | Bearer | `200` | 返回 `ChatRunStatusView`（含 `status`、`fenceVersion`、`accountingSummary`、`publicSnapshot`、`toolTrace`、`attempts[]`）。 |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/attempts/{attemptId}/recover` | Bearer | `200` | 无请求体；显式结算活跃运行的当前 `UNKNOWN` 尝试并释放槽位（无自动重发）。 |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/cancel` | Bearer | `200` | 无请求体；`PENDING` 立即置 `CANCELLED` 释放槽位，`RUNNING` 置 `CANCEL_REQUESTED` 并中断读流。 |
| `POST /api/ai/text-generations` | Bearer | `200` | `{operation(summary\|extract\|format\|transcript), input(1..48000), requestId?(<=128)}` → `{text}`。 |

## 8. AI 设置、用量与建议（6 ops）

| 方法与路径 | 鉴权 | 状态码 | 契约要点 |
| --- | --- | --- | --- |
| `GET /api/ai/usage` | Bearer | `200` | `REPEATABLE_READ` 快照，返回 `{hourly, daily, allCalls}`（平台窗口不含 Embedding；`allCalls` 按 `PLATFORM\|USER_SUPPLIED\|LEGACY_UNKNOWN` 分组）。 |
| `GET /api/ai/settings` | Bearer | `200` | 返回已保存 BYOK 配置列表（仅含 `hasApiKey` 布尔值，不泄露明文或密文）。 |
| `PUT /api/ai/settings` | Bearer | `200` | `{provider(DEEPSEEK\|OPENAI_COMPATIBLE\|SILICONFLOW), baseUrl, chatModel, apiKey?}`；首次必填 `apiKey`，更新留空保留原密钥。 |
| `GET /api/ai/settings/{provider}/models` | Bearer | `200` | 使用已保存 BYOK 调 `GET /models`（最多 200 项，计入 `PROVIDER_METADATA`）；未配置返回 `503`。 |
| `POST /api/ai/settings/{provider}/test-connection` | Bearer | `200` | 最小 `POST /chat/completions`（`max_tokens=32`，计入 `PROVIDER_TEST`）。 |
| `POST /api/ai/suggestions` | Bearer | `200` | `{type(SUMMARY\|QUESTIONS\|NEXT_STEPS\|REVIEW_PROMPT), knowledgeBlockId, limit?(1..20,默认3)}`；确定性基线建议。 |

## 9. 实时通知（1 REST + 1 WS）与系统端点

- `POST /api/realtime/ticket`（Bearer，`201` + `Location`）：无请求体，签发 5 分钟一次性哈希 ticket，返回 `{ticket, expiresAt, websocketUrl: "/ws/events?ticket=..."}`。
- `WS /ws/events`：通过 `?ticket=` 或 `X-Realtime-Ticket` 握手核销（失败 `401`），校验 `auralis.api.allowed-origins`；仅推送事务提交后的用户级 `RealtimeEventView`：`SYNC_CHANGED`、`REVIEW_UPDATED`、`OVERVIEW_UPDATED`、`FOCUS_UPDATED`。
- **Actuator（公开）**：`GET /actuator/health`、`GET /actuator/health/liveness`、`GET /actuator/health/readiness`、`GET /actuator/info`（其余 `/actuator/**` 显式拒绝）。
- **OpenAPI（仅非 `prod` profile）**：`GET /v3/api-docs`、`GET /swagger-ui/index.html`。
