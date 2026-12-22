---
updated: 2026-12-22
status: active
scope: 全部 48 条路径 / 59 个 REST 操作、WS 与错误映射契约
---

# Auralis HTTP / SSE / WebSocket 接口契约

本页汇总后端全部现行 REST、SSE、WebSocket 与 Actuator 端点。机器可读定义以 [auralis-openapi.json](openapi/auralis-openapi.json) 为准，Chat 流式与工具细节见 [ChatRuntime.md](ChatRuntime.md)。

## 通用规则

- **路径与格式**：统一 `/api/...` 前缀、小驼峰 JSON、UUID 字符串与 RFC 3339 UTC 时间戳，直接返回 DTO。
- **鉴权与即时吊销**：受保护接口须传 `Authorization: Bearer <accessToken>`；每次请求核验 `typ == "access"`、`ACTIVE`、`credentialGeneration`、设备与刷新会话均未吊销。
- **归属隔离**：`userId` 始终取自认证主体，不接受请求体传入 owner；跨用户访问统一返回 `404`。
- **CORS**：`/api/**` 允许 `GET/POST/PUT/PATCH/DELETE/OPTIONS`。
  - 允许头：`Authorization`、`Content-Type`、`X-Trace-Id`、`X-Realtime-Ticket`、`X-Overview-Request-Id`。
  - 暴露头：`X-Trace-Id`、`Retry-After`、`Location`。
- **请求追踪**：合法 `X-Trace-Id`（`[A-Za-z0-9_-]{1,64}`）原样回显，否则生成 UUID 并写入响应头与错误体 `traceId`。

## Problem Details 错误映射

失败响应使用 `application/problem+json`（字段含 `type`、`title`、`status`、`detail`、`instance`、`code`、`traceId`、`fieldErrors`，以及按场景返回的 `current`、`retryAfterSeconds`、`resetAt`）：

| HTTP | 代表错误码 |
| :--- | :--- |
| `400` | `VALIDATION_FAILED`、`UPLOAD_VALIDATION_FAILED`、`PARSED_DOCUMENT_INVALID` |
| `400` | `CHAT_TOOL_ARGUMENT_INVALID`、`CHAT_TOOL_NOT_ALLOWED` |
| `401` | `UNAUTHENTICATED`（缺失/过期/已吊销 JWT 或误传 Refresh Token） |
| `403` | `FORBIDDEN`、`SOURCE_SCOPE_DENIED` |
| `404` | `RESOURCE_NOT_FOUND`、`RESOURCE_DELETED` |
| `405` / `406` / `415` | `VALIDATION_FAILED` / `NOT_ACCEPTABLE` / `VALIDATION_FAILED` |
| `409` | `RESOURCE_VERSION_CONFLICT`、`MUTATION_REJECTED`、`PARSED_DOCUMENT_CONFLICT` |
| `409` | `INGESTION_REVISION_STALE`、`SOURCE_SCOPE_CHANGED`、`SOURCE_NOT_READY` |
| `409` | `CHAT_PROTOCOL_UNSUPPORTED`、`CHAT_RUN_ACTIVE`、`CHAT_RUN_FENCE_LOST` |
| `409` | `CHAT_REQUEST_CONFLICT`、`CHAT_SCOPE_CONFLICT`、`CHAT_PROFILE_CHANGED` |
| `409` | `CHAT_RETRY_NOT_ALLOWED`、`CHAT_RECOVERY_NOT_ALLOWED` |
| `409` | `CHAT_ACTIVITY_CONFLICT`、`CHAT_CONTEXT_UNAVAILABLE` |
| `413` | `UPLOAD_VALIDATION_FAILED`、`AI_REQUEST_BUDGET_EXCEEDED` |
| `422` | `INGESTION_FAILED`、`AI_TASK_BUDGET_EXCEEDED` |
| `429` | `RATE_LIMITED`、`AI_CONCURRENCY_LIMIT`、`AI_HOURLY/DAILY_QUOTA_EXCEEDED` |
| `502` | `MODEL_PROVIDER_ERROR`、`OVERVIEW_PROVIDER_OUTPUT_TOO_LARGE/TRUNCATED` |
| `502` | `OVERVIEW_PROMPT_BUDGET_EXCEEDED`、`OVERVIEW_RECOVERY_EXHAUSTED` |
| `503` | `MODEL_UNAVAILABLE`、`SERVICE_UNAVAILABLE`、`AI_GLOBAL_QUOTA_EXCEEDED` |
| `504` | `MODEL_TIMEOUT`、`CHAT_ATTEMPT_DEADLINE` |
| `500` | `INTERNAL_ERROR`、`AI_POLICY_CONTRACT_VIOLATION` |

## 认证与账号

以下 17 个端点管理注册、登录、会话轮换、个人资料与异步注销：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `POST /api/auth/register/email-code` | 公开 | `204` | 发送注册 6 位邮箱验证码（10m TTL） |
| `POST /api/auth/register` | 公开 | `201` | 校验邮箱码并注册，返回 `AuthResult` |
| `POST /api/auth/login` | 公开 | `200` | 用户名或已验证邮箱登录（带限流） |
| `POST /api/auth/password/reset/email-code` | 公开 | `204` | 发送重置密码验证码（不泄露账号存在性） |
| `POST /api/auth/password/reset` | 公开 | `204` | 重置密码并吊销全部设备与会话 |
| `POST /api/auth/refresh` | 公开 | `200` | 轮换刷新会话，重放旧令牌吊销整族 |
| `POST /api/auth/logout` | Bearer | `204` | 吊销当前会话家族并断开 WS |
| `GET /api/auth/me` | Bearer | `200` | 查询当前 `UserView`（含 `hasAvatar`） |
| `PUT /api/auth/me` | Bearer | `200` | CAS 修改 `displayName`（1..120） |
| `PUT /api/auth/password` | Bearer | `204` | CAS 改密，保留当前设备、吊销其他设备 |
| `POST /api/auth/me/avatar` | Bearer | `204` | 上传 PNG/JPEG 头像（重编码 PNG） |
| `GET /api/auth/me/avatar` | Bearer | `200` | 下载 `image/png`（`no-store, private`） |
| `DELETE /api/auth/me/avatar` | Bearer | `204` | 删除当前用户头像 |
| `DELETE /api/auth/me` | Bearer | `202` | 密码确认后幂等创建异步注销任务 |
| `GET /api/auth/sessions` | Bearer | `200` | 列出按设备去重的活跃会话 |
| `DELETE /api/auth/sessions/{sessionId}` | Bearer | `204` | 吊销目标设备全部会话并断开 WS |
| `DELETE /api/auth/sessions/others` | Bearer | `204` | 吊销除当前设备外全部设备与会话 |

- **注册与密码策略**：`username` 1..64 且不含 `@`；密码 8..72 UTF-8 字节且须含大小写字母与符号。
- **头像限制**：multipart 字段 `file`，文件上限 5 MiB（请求 6 MiB），尺寸 `<= 4096×4096`、`<= 16M` 像素。
- **注销行为**：`DELETE /api/auth/me` 禁用账号、吊销设备、快照对象键并延迟删除，无公开进度查询路由。

## 统一同步账本与单条查询

以下 6 个端点覆盖 `SUBJECT`、`SOURCE`、`KNOWLEDGE_BLOCK`、`TASK`、`NOTE` 五类核心资源：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `POST /api/sync/push` | Bearer | `200` | 批量推送 0..200 条变更并返回逐条回执 |
| `GET /api/sync/pull` | Bearer | `200` | 按游标增量拉取（`limit` 1..200，默认 100） |
| `GET /api/sync/snapshot/pages` | Bearer | `200` | 按资源类型分页快照重建（`limit` 1..500） |
| `GET /api/knowledge-blocks/{id}` | Bearer | `200` | 单条活动态知识块查询（冲突解决） |
| `GET /api/sources/{id}` | Bearer | `200` | 单条活动态来源查询（含摄入状态） |
| `POST /api/sources/{id}/reingest` | Bearer | `200` | 按 `baseVersion` CAS 触发重新摄入 |

- **推送幂等**：`serverDeviceId` 须匹配 JWT（否则 `403`）；`CREATE` 须 `baseVersion = 0`。
  - 逐条 `REQUIRES_NEW` 事务按 `(userId, serverDeviceId, clientMutationId)` + `requestHash` 幂等回放。
- **游标与快照**：变更日志保留 30 天，过期游标返回 `resetRequired = true`；分页快照在 `REPEATABLE_READ` 下先读 `latestCursor` 再查页（含墓碑）。
- **重摄入**：拒绝 `READY` 来源（`409`）；`FILE` 若已有 `ACCEPTED` 解析包则复用入队，否则回退 `AWAITING_CLIENT`。

## FSRS-6 复习

以下 4 个端点实现基于共享 `sync_seq` 的间隔重复状态收敛：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `POST /api/reviews/records` | Bearer | `200` | 提交 `REVIEW` / `ARCHIVE` / `REOPEN` 记录 |
| `POST /api/reviews/undo` | Bearer | `200` | 撤销知识块最新未撤销复习事件 |
| `PUT /api/reviews/subjects/{subjectId}/settings` | Bearer | `200` | 更新学科 `courseEndDate` 与 `concluded` |
| `GET /api/reviews/changes` | Bearer | `200` | 增量拉取复习状态、设置与事件（`limit` 1..200） |

- **幂等与冲突**：`RECORD` 按 `(userId, clientEventId)` 幂等（载荷失配 `409`）；`contentHash` 失配返回 `409 RESOURCE_VERSION_CONFLICT`；乱序较早评分仅记审计不回退状态。
- **撤销与快照**：`UNDO` 仅限 `state.lastEventId == target.id`；`changes` 在 `REPEATABLE_READ` 快照中合并三表并附带实时 `knowledgeBlockVersion`。

## 专注会话

以下 2 个端点管理跨设备专注记录：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `GET /api/focus-sessions` | Bearer | `200` | 按 `user_seq ASC` 拉取（`limit` 1..500） |
| `POST /api/focus-sessions` | Bearer | `200` | 按 `clientSessionId` 幂等上报专注会话 |

- **校验规则**：`Instant.EPOCH <= startedAt <= endedAt <= now + 5m`，`0 <= durationSeconds <= min(86400, elapsed)`；同 `clientSessionId` 不同载荷返回 `409`。

## 资产与解析包直传

以下 5 个端点编排 MinIO 预签名直传与事务外校验：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `POST /api/assets/upload-intents` | Bearer | `201` | 申请资产直传 PUT URL（上限 50 MiB） |
| `POST /api/assets/{id}/complete` | Bearer | `200` | 事务外校验对象并标记 `READY` |
| `POST /api/assets/{id}/download-url` | Bearer | `200` | 获取归属 `READY` 资产的预签名下载链接 |
| `POST /api/sources/{sourceId}/parsed-documents/upload-intents` | Bearer | `201` | 申请解析包 `application/gzip` 上传 URL |
| `POST /api/sources/{sourceId}/parsed-documents/{parsedDocumentId}/complete` | Bearer | `200` | 校验并原子采纳唯一赢家，入队摄入 |

- **资产幂等**：按 `clientImportId` 幂等，元数据失配 `409`；`READY`/`ORPHANED` 返回 `uploadUrl: null`。
- **解析包校验**：仅限当前 `ingestionRevision` 的 `FILE` 来源；同修订同 `payloadSha256` 回放赢家，异哈希返回 `409 PARSED_DOCUMENT_CONFLICT`。

## Overview 生成与正式结果

以下 7 个端点覆盖直接生成与 CAS 正式结果保存：

| 方法与路径 | 鉴权 | 媒体 / 状态 | 用途 |
| :--- | :--- | :--- | :--- |
| `POST /api/ai/source-overviews` | Bearer | `json`/`sse` `200` | 生成单文件 Markdown v2 总览 |
| `POST /api/ai/subject-overviews` | Bearer | `json`/`sse` `200` | 生成学科汇总 Markdown v2 总览 |
| `GET /api/overview-results/sources/{sourceId}` | Bearer | `200` | 读取当前 `READY` 来源正式总览 |
| `PUT /api/overview-results/sources/{sourceId}` | Bearer | `200` | CAS 保存单文件正式总览 |
| `GET /api/overview-results/subjects/{subjectId}` | Bearer | `200` | 读取并核验学科正式总览 manifest |
| `PUT /api/overview-results/subjects/{subjectId}` | Bearer | `200` | CAS 保存学科正式总览 |
| `POST /api/overview-results/subjects/statuses` | Bearer | `200` | 批量查询 1..100 个学科总览状态 |

- **SSE 与幂等**：传 `Accept: text/event-stream` 启用 SSE（750ms `:heartbeat`）；支持 `X-Overview-Request-Id` 与 `retryOfRequestId`。
- **保存校验**：写接口使用 `clientWriteId` 幂等与 `baseVersion` CAS（首次建档须 `baseVersion = 0` 且 `mode = ALL`）；学科总览核对 `SOURCE_OVERVIEW_PARTS` manifest 与指纹。

## Chat 运行时与会话

以下 11 个端点管理协议 1 会话、流式生成、取消、重试与显式恢复：

| 方法与路径 | 鉴权 | 媒体 / 状态 | 用途 |
| :--- | :--- | :--- | :--- |
| `GET /api/ai/conversations` | Bearer | `200` | 列出会话（可选 `?subjectId=`） |
| `POST /api/ai/conversations` | Bearer | `201` | 幂等新建 `UNBOUND` 协议 1 会话 |
| `GET /api/ai/conversations/{conversationId}` | Bearer | `200` | 读取会话消息、`parts`、`citations` |
| `PATCH /api/ai/conversations/{conversationId}` | Bearer | `200` | CAS 重命名会话（活跃运行拒 `409`） |
| `DELETE /api/ai/conversations/{conversationId}` | Bearer | `204` | 必选 `?baseVersion=` CAS 软删除 |
| `POST /api/ai/messages/stream` | Bearer | `sse` `200` | 发起 `turn` 或 `activity_submission` |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/attempts` | Bearer | `sse` `200` | 同 run 重试失败/取消/过期尝试 |
| `GET /api/ai/conversations/{conversationId}/runs/{runId}` | Bearer | `200` | 查询运行状态、计费与工具轨迹 |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/attempts/{attemptId}/recover` | Bearer | `200` | 显式结算 `UNKNOWN` 尝试并释放槽位 |
| `POST /api/ai/conversations/{conversationId}/runs/{runId}/cancel` | Bearer | `200` | 取消 `PENDING` 或请求中断 `RUNNING` |
| `POST /api/ai/text-generations` | Bearer | `200` | 一次性非流式受治理文本生成 |

## AI 设置、用量与建议

以下 6 个端点管理 BYOK 凭据、额度快照与学习建议：

| 方法与路径 | 鉴权 | 状态码 | 用途 |
| :--- | :--- | :--- | :--- |
| `GET /api/ai/usage` | Bearer | `200` | `REPEATABLE_READ` 返回小时/日与全量用量 |
| `GET /api/ai/settings` | Bearer | `200` | 列出已保存 BYOK（仅返回 `hasApiKey`） |
| `PUT /api/ai/settings` | Bearer | `200` | 保存/更新 BYOK（更新留空保留原密钥） |
| `GET /api/ai/settings/{provider}/models` | Bearer | `200` | 用已保存 BYOK 探测模型（最多 200 项） |
| `POST /api/ai/settings/{provider}/test-connection` | Bearer | `200` | 最小 `max_tokens=32` 连通性测试 |
| `POST /api/ai/suggestions` | Bearer | `200` | 确定性学习建议基线（`limit` 1..20） |

## 实时通知与系统端点

- **`POST /api/realtime/ticket`**（Bearer，`201`）：签发 5 分钟一次性哈希 ticket，返回 `websocketUrl: "/ws/events?ticket=..."`。
- **`WS /ws/events`**：通过 `?ticket=` 或 `X-Realtime-Ticket` 握手核销（失败 `401`），仅推送 `SYNC_CHANGED`、`REVIEW_UPDATED`、`OVERVIEW_UPDATED`、`FOCUS_UPDATED`。
- **Actuator（公开）**：`/actuator/health`、`/actuator/health/liveness`、`/actuator/health/readiness`、`/actuator/info`（其余拒绝）。
- **OpenAPI（仅非 `prod`）**：`/v3/api-docs`、`/swagger-ui/index.html`。
