---
updated: 2026-12-22
status: active
scope: Chat 协议 1 范围绑定、工具契约、SSE 事件与 UNKNOWN 恢复
---

# Chat Runtime 协议契约

本页是 `POST /api/ai/messages/stream`（`protocolVersion: 1`）的字段级契约。外层 HTTP/鉴权/取消接口见 [API.md](API.md#chat-运行时与会话)。

## 运行时边界与会话范围

### 会话阅读范围绑定

- 新建会话初始为 `chatScopeState = "UNBOUND"`。
- 首轮成功接纳的 `turn` 在同事务内绑定归一化 `chatScope`（`retrievalMode`、`subjectId`、`currentSourceId`、`sourceIds`）；未传标题时自动派生会话标题。
- 首轮失败或取消不影响已绑定范围；后续轮次省略 `readingContext` 即继承，传入不一致（忽略 `sourceIds` 顺序）返回 `409 CHAT_SCOPE_CONFLICT`。
- 首轮不带 `readingContext` 绑定为全局范围（`BOUND` 且 `chatScope: null`）。
- 每轮支持顶层 `selectionText`（最多 `4000` 字符）作为不可信引用上下文；`activity_submission` 继承并校验范围一致。

### 模型历史构建与空 STOP 续写

- 请求与历史重建均将每轮问题与持久化 `selectionText` 合并入该轮 `USER` 消息。
- 历史按 `USER` 序号对齐其 `run` 的 `current_reply_message_id` 与 `current_attempt_id`，重试旧问题时替代回答保留原位。
- 有效 `STOP` 若无非空公开文本且无 `READY` 非活动展示块，在迭代允许时执行至多 1 次 continuation；纯思考或无效预览不算回答。

### 显式 UNKNOWN 恢复

- `POST .../attempts/{attemptId}/recover`（无请求体）仅作用于活跃运行的当前 `UNKNOWN` 尝试，从不自动重发模型。
- 无已提交活动时围栏结算为 `FAILED`（`CHAT_UNKNOWN_ABANDONED`），保留已输出文本与用量账本，未完成块标 `INVALID`。
- 存在已提交 `READY`/`SUBMITTED` 活动时结算为 `COMPLETED` 并释放槽位；已结算目标幂等返回，其余返回 `409 CHAT_RECOVERY_NOT_ALLOWED`。

## 有界资料发现与容量投影

- **范围校验**：`SUBJECT` 模式下客户端 `currentSourceId` 须为 null、`sourceIds` 须为空；工具 `search.sourceIds` 仅在捕获范围内收窄（最多 100 个唯一 UUID）。
- **只读总览**：`read_source_overview` 在 `REPEATABLE_READ` 只读事务下读取 `SOURCE_REVISION` schemaVersion 2 正式总览。
- **渲染与分页**：按 `"# " + title + "\n\n" + summaryMarkdown + "\n\n" + outlineMarkdown` 渲染后按 Unicode 码点分页（上限 `8192`）；续页必传 `overviewVersion`。
- **当前轮证据投影**：超限时按确定性顺序对旧历史与当前轮只读结果去重与截断，保留最新结果、系统指令、用户问题与活动上下文。
- **容量诊断**：最终仍超限返回 `AI_REQUEST_BUDGET_EXCEEDED`，仅记录不含正文的分角色字节统计日志。

## 工具目录与参数契约

所有工具 schema 声明 `additionalProperties: false`。单次序列化请求与展示工具参数上限 `524,288` B，单条工具结果上限 `65,536` B。

### 只读数据工具

下表列出 4 个受授权范围约束的只读数据工具：

| 工具 | 关键参数 | 返回内容 |
| :--- | :--- | :--- |
| `search` | `query`（1–1000 字符），可选 `sourceIds`（<=100 UUID） | 最多 5 条含 `sourceId`/`chunkId`/`ordinal`/`title`/`excerpt` 的证据 |
| `list_sources` | 可选 `offset`（0）、`limit`（<=20） | 快照内 `{items:[{sourceId,title,revision,hasOverview}],total,hasMore,nextOffset}` |
| `read_source_excerpt` | `sourceId`、`chunkId` | 授权范围内指定分片原文与元数据 |
| `read_source_overview` | `sourceId`，可选 `offset`/`limit`（<=8192）/`overviewVersion` | 当前正式 Markdown v2 总览分页与 `AVAILABLE`/`UNAVAILABLE`/`STALE` |

### 展示与互动工具

服务端最终校验拒绝重复键、尾随 token 与未知字段；`reference` 若存在仅留存服务端私有存储，绝不下发客户端：

| 工具 | 必填与关键字段 | 核心约束 |
| :--- | :--- | :--- |
| `render_steps` | `title`、`items[]`（含 `title`） | `items` 非空，必填文本非空白 |
| `render_compare` | `title`、`items[]`（含 `title`、`entries[]`） | 至少 1 维度，每维度至少 2 项 |
| `render_roadmap` | `title`、`items[]`（含 `title`） | 可选 `description`/`tag`/`current` |
| `render_chart` | `title`、`chartType`、`items[]`（`label`/`value`） | `bar`/`proportion`，`proportion` 和须为正 |
| `render_quiz` | `question`、`questionType`、`options[]`（>=2） | 可选 `reference`；`explanation` 若出现须非空白 |
| `render_question` | `question`，可选 `placeholder` | `points` 与 `answer` 二选一；`explanation` 须非空白 |

## 流式执行与限额

- **限额默认与硬帽**（`ChatAgentProperties`）：`maxIterations` 默认 `20`（`1..30`）、`maxToolCalls` 默认 `40`（`1..60`）、`attemptDeadlineSeconds` 默认 `300`（`1..300`）。
- **终态门禁**：分片按 `(responseId, index)` 隔离预览，仅正常 `tool_calls` 终态且完整复验通过后才执行；异常终态/EOF/取消将预览标 `INVALID`。
- **修复与收尾**：展示参数错与读工具参数错/未找到每尝试各最多获 1 次私有修正引导；最后允许轮禁调新工具强制收尾。
- **活动提交**：首个合法互动工具经 `readyActivity` 事务原子提交 `READY` 后才发出 `activity.ready` 并终止本轮循环，程序不自动判分。
- **中文工具名**（`ChatToolPresentation`）：`tool.*` 的 `name` 映射中文名（`检索资料`/`查看资料目录`/`阅读资料摘录`/`查看资料总览`/各类卡片，兜底 `检索与分析`），`label` 始终存在且非空。

## 公开 SSE 事件与组件形状

每条 SSE `data:` 为 `ChatSseEnvelope`（含 `protocolVersion: 1`、`conversationId`、`requestId`、`runId`、`attemptId`、`userMessageId`、`replyMessageId`、`iterationId`、`blockId`、`sequence`、`event`、`payload`）：

| 事件 | `payload` 字段 |
| :--- | :--- |
| `run.started` | `{status:"RUNNING"}`（活跃回放含 `replayed:true, executionActive:true`） |
| `text.delta` | `{text, publicTextDelta}` |
| `reasoning.delta` | `{text}`（仅显式提供商思考增量） |
| `block.started` | `{componentId, component, publicTextDelta}` |
| `block.item` | `{componentId, component, row, publicTextDelta}` |
| `block.completed` | `{componentId, part, publicTextDelta}` |
| `block.error` | `{componentId, safeErrorCode, publicTextDelta}` |
| `activity.ready` | `{activityId, questionId, questionVersion, componentId, publicTextDelta:""}` |
| `activity.submitted` | `{activityId, submissionId, questionId, part, publicTextDelta:""}` |
| `tool.started` / `tool.completed` | `{toolCallId, name, label}`（`label` 必选非空） |
| `tool.error` | `{toolCallId, name, label, safeErrorCode}` |
| `run.completed` | `{replyMessageId, executionActive:false, citations[]}`（最多 12 条来源级引用） |
| `run.failed` | `{replyMessageId, executionActive:false, safeErrorCode}` |
| `run.cancelled` | `{replyMessageId, executionActive:false}` |
| `run.unknown` | `{replyMessageId, executionActive:true, safeErrorCode:"CHAT_WORKER_OWNERSHIP_UNKNOWN"}` |

### 规范 `part` 与 `row` 结构

- `steps`：`meta {title, description?}` / `item {title, description?}`
- `compare`：`meta {title, description?}` / `item {title, entries:[{label, text}]}`
- `roadmap`：`meta {title, description?}` / `item {title, description?, tag?, current?}`
- `chart`：`meta {title, description?, chartType, unit?}` / `item {label, value}`
- `quiz`：`stem {question, questionType}` / `option {key, text}`
- `question`：`stem {question, placeholder?}`（无 item 行）

规范 `part` 为 `{id, componentId, kind:"block", component, state, meta, items, questionId?}`（`state` ∈ `GENERATING`/`READY`/`SUBMITTED`/`INVALID`）。`MessageView` 同时返回 `parts`、`citations`（最多 12 条 `{sourceId, title}`）与确定性 Markdown 投影 `content`。

## 取消、槽位归属与可选诊断

- **拒绝与取消**：MVC 执行器启动前拒收的新请求结算为 `FAILED / CHAT_ATTEMPT_NOT_DISPATCHED` 并释放槽位（`503`）；执行线程退出并经围栏落库前不释放槽位。
- **可选诊断抓包**：仅当 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED=true`（默认 `false`）时写入 `/tmp/auralis-chat-diagnostics`，不含于 SSE 或公开消息，生产环境保持关闭。
- **单一协议边界**：仅接受原生 `tool_calls` 分片与本契约公开 `parts`，不存在正文内嵌标记或 NDJSON 兼容解析路径。
