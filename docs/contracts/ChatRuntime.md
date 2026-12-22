# Chat Runtime 协议契约

更新时间：2026-12-22

文档状态：现行

权威范围：Chat 协议 1 的会话范围绑定、模型历史构建、原生工具契约、流式 SSE 事件、公开 `parts`/`citations`、`UNKNOWN` 恢复与可选本地诊断

事实来源：`Auralis-Server` `internal/chat/`、`ChatRuntimeController`、`ChatAgentOrchestrator`、`ChatReadTools`、`DisplayToolRegistry`、`ChatToolPresentation` 与 `ChatAgentProperties`

## 1. 运行时边界与会话范围

Chat 流式入口为 `POST /api/ai/messages/stream`（`protocolVersion: 1`），请求/取消/重试/恢复包络见 [API.md](API.md#7-chat-运行时与会话11-ops)。所有模型与 Embedding 调用均经 `AiInvocationGateway` 与 `AiUsageGuard` 执行。

### 会话阅读范围绑定
- 新建会话初始为 `chatScopeState = "UNBOUND"`。首轮成功接纳的 `turn` 在同一事务内绑定归一化后的 `chatScope`（包含 `retrievalMode`、`subjectId`、`currentSourceId`、`sourceIds`，不含 `selectionText` 或 `ingestionRevision`）；若首轮未传标题，服务端在该准入事务内自动派生会话标题。
- 即使首轮后续失败或取消，绑定依然保持。后续轮次省略 `readingContext` 时继承会话绑定；显式传入且与绑定不一致（忽略 `sourceIds` 顺序）返回 `409 CHAT_SCOPE_CONFLICT`。首轮不带 `readingContext` 绑定为全局范围（`BOUND` 且 `chatScope: null`）。
- 每轮支持顶层 `selectionText`（最多 `4000` 字符）作为该轮不可信引用上下文。活动提交（`activity_submission`）继承并校验会话范围一致性。

### 模型历史构建与空 `STOP` 续写
- 请求与历史重建均将每轮问题与持久化的 `selectionText` 合并入该轮的 `USER` 消息；历史轮次按 `USER` 序号对齐其 `run` 的 `current_reply_message_id` 与 `current_attempt_id`，重试旧问题时替代回答保留在原轮次，旧尝试记录不混入历史。
- 有效的提供商 `STOP` 若无非空公开文本且无 `READY` 非活动展示块，在迭代额度允许时执行至多 1 次 continuation 请求；纯思考或无效预览不算公开回答。若仍无公开内容则输出简短完成说明。

### 显式 `UNKNOWN` 恢复
- `POST /api/ai/conversations/{conversationId}/runs/{runId}/attempts/{attemptId}/recover`（无请求体）仅作用于活跃运行的当前 `UNKNOWN` 尝试，从不自动重发模型。
- 若无已提交的 `READY`/`SUBMITTED` 活动，围栏结算运行与尝试为 `FAILED`（`CHAT_UNKNOWN_ABANDONED`），保留已输出文本与校验行，未完成块标 `INVALID`，保留用量账本；若存在已提交活动则结算为 `COMPLETED` 并释放槽位。已结算目标幂等返回；其余情况返回 `409 CHAT_RECOVERY_NOT_ALLOWED`。

## 2. 有界资料发现与容量投影

- **来源范围校验**：`retrievalMode = SUBJECT` 时客户端 `currentSourceId` 必须为 null、`sourceIds` 必须为空；工具 `search.sourceIds` 为单次调用收窄选择器（最多 100 个唯一 UUID，均须落于本尝试捕获的 `READY` 范围内，越界返回可修复 `CHAT_TOOL_ARGUMENT_INVALID`）。
- **只读总览（`read_source_overview`）**：在 `@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)` 下仅读取当前 `READY` 来源且修订匹配的正式 `SOURCE_REVISION` schemaVersion 2 总览，按 `"# " + title + "\n\n" + summaryMarkdown + "\n\n" + outlineMarkdown` 渲染后按 Unicode 码点分页（`offset`/`limit` 默认及上限 `8192`）；续页必传上次 `overviewVersion`，版本变化返回 `STALE`，缺失返回 `UNAVAILABLE`。
- **当前轮证据投影与容量诊断**：发请求前先对完整映射请求执行与 Gateway 一致的容量检查；超限按确定性顺序对旧历史及当前轮成功只读结果去重（仅同源/块/修订/全文）与截断，保留最新结果、系统指令、用户问题与活动上下文。最终仍超限返回 `AI_REQUEST_BUDGET_EXCEEDED` 并仅输出不含正文内容的分角色字节诊断日志。

## 3. 工具目录与参数契约

所有工具 schema 均声明 `additionalProperties: false`；单个序列化 Chat 请求与完整展示工具参数受 `maxSerializedRequestUtf8Bytes`（默认 `524,288` B）限制，单条工具结果受 `maxToolResultUtf8Bytes`（默认 `65,536` B）限制。

### 4 个只读数据工具
| 工具 | 参数 | 作用域与返回 |
| --- | --- | --- |
| `search` | `query`（去空白 1–1000 字符），可选 `sourceIds`（1–100 唯一 UUID） | 检索当前尝试捕获范围内的 `READY` 来源（空快照不调 Embedding），返回最多 5 条含真实 `sourceId`/`chunkId`/`ordinal`/`title`/`excerpt` 的证据。 |
| `list_sources` | 可选 `offset`（默认 `0`）、`limit`（默认及上限 `20`） | 按本尝试捕获快照分页返回 `{items:[{sourceId,title,revision,hasOverview}],total,hasMore,nextOffset}`；`hasOverview` 批量核验当前 `SOURCE_REVISION` v2 正式总览可读性。 |
| `read_source_excerpt` | `sourceId`、`chunkId`（UUID） | 读取授权范围内指定分片原文，返回来源/分片 ID、序号、标题与摘录。 |
| `read_source_overview` | `sourceId`，可选 `offset`、`limit`（上限 `8192`）、`overviewVersion`（`offset > 0` 必填） | 返回当前正式 `SOURCE` Markdown v2 总览分页及 `AVAILABLE`/`UNAVAILABLE`/`STALE` 状态与版本元数据。 |

### 6 个本地展示与互动工具
服务端最终校验拒绝重复键、尾随 token、未知字段、类型错误与语义不合法载荷；`reference` 若存在则仅服务端私有存储，绝不下发客户端。

| 工具 | 必填与关键字段 | 约束 |
| --- | --- | --- |
| `render_steps` | `title`、`items[]`（每项 `title`，可选 `description`）；根可选 `description` | `items` 非空，必填文本非空白。 |
| `render_compare` | `title`、`items[]`（每项 `title`、`entries[]` 含 `label`/`text`）；根可选 `description` | 至少 1 维度，每维度至少 2 个 `entries`。 |
| `render_roadmap` | `title`、`items[]`（每项 `title`，可选 `description`/`tag`/`current`）；根可选 `description` | `items` 非空。 |
| `render_chart` | `title`、`chartType`（`bar`/`proportion`）、`items[]`（`label`、`value >= 0` 有限数）；根可选 `description`/`unit` | `proportion` 总和须为正数。 |
| `render_quiz` | `question`、`questionType`（`single`/`multiple`）、`options[]`（至少 2 个，唯一 `key` + `text`）；可选私有 `reference {answer[], explanation?}` | `single` 仅 1 个答案，`multiple >= 1`；**`explanation` 若出现须为非空白字符串**。 |
| `render_question` | `question`；可选 `placeholder`；可选私有 `reference {points[] \| answer, explanation?}` | `points` 与 `answer` 二选一；**`explanation` 若出现须为非空白字符串**。 |

## 4. 流式工具执行与限额

- **限额默认与硬帽（`ChatAgentProperties`）**：`maxIterations` 默认 **`20`**（范围 `1..30`）；`maxToolCalls` 默认 **`40`**（范围 `1..60`）；`maxModelCalls = 0`；`maxEmbeddingCalls = 0`；`attemptDeadlineSeconds` 默认 **`300`**（范围 `1..300`）。
- **预览与终态门禁**：流式分片按 `(responseId, index)` 隔离；识别展示工具名后即建 `GENERATING` 块并逐行预览白名单字段，但仅在提供商正常 `tool_calls` 终态且完整参数复验通过后才正式执行/落库。异常终态、EOF、取消或参数错均将已开始预览标 `INVALID`。
- **修复与收尾规则**：
  - 展示工具参数可修复错误每尝试最多获 1 次修正迭代（同批后续调用记为 `not_executed`）。
  - 已知读工具 `CHAT_TOOL_ARGUMENT_INVALID` 与 `read_source_excerpt` `RESOURCE_NOT_FOUND` 每尝试最多返回 1 次私有 `tool_error` 引导修正；第二次触发关闭读取并强制进入最终收尾轮。
  - 最后一个允许迭代禁止执行任何新工具，强制基于现有证据回答或提示材料不足。
- **活动提交原子性**：执行序首个合法互动工具通过 `readyActivity` 事务原子提交 `READY`、证据与私有 `reference` 后才广播 `activity.ready` 并立即结束本轮循环（同批后续调用不执行）。程序不自动判分或写入掌握度。
- **工具展示标签（`ChatToolPresentation`）**：`tool.*` 事件与 `toolTrace` 省略原始参数、chunk ID 与私有答案；`name` 映射中文名（`检索资料`、`查看资料目录`、`阅读资料摘录`、`查看资料总览`、`生成流程卡片`、`生成对比卡片`、`生成路线图`、`生成数据图表`、`生成自测选择题`、`生成开放问答`，兜底 `检索与分析`），**`label` 始终存在非空**（安全摘要或回退为 `name`）。

## 5. 公开 SSE 事件与组件形状

每条 SSE `data:` 为 `ChatSseEnvelope`（`protocolVersion: 1`、`conversationId`、`requestId`、`runId`、`attemptId`、`userMessageId`、`replyMessageId`、`iterationId`、`blockId`、`sequence`、`event`、`payload`）：

| 事件 | `payload` |
| --- | --- |
| `run.started` | `{status:"RUNNING"}`（活跃回放时附带 `replayed:true, executionActive:true`）。 |
| `text.delta` | `{text, publicTextDelta}`。 |
| `reasoning.delta` | `{text}`（仅显式提供商思考增量）。 |
| `block.started` | `{componentId, component, publicTextDelta}`（`component` 为 `steps`/`compare`/`roadmap`/`chart`/`quiz`/`question`）。 |
| `block.item` | `{componentId, component, row, publicTextDelta}`。 |
| `block.completed` | `{componentId, part, publicTextDelta}`。 |
| `block.error` | `{componentId, safeErrorCode, publicTextDelta}`（保留已验证行）。 |
| `activity.ready` | `{activityId, questionId, questionVersion, componentId, publicTextDelta:""}`（仅在 `READY` 事务提交后发出）。 |
| `activity.submitted` | `{activityId, submissionId, questionId, part, publicTextDelta:""}`。 |
| `tool.started` / `tool.completed` | `{toolCallId, name, label}`（`label` 必选非空）。 |
| `tool.error` | `{toolCallId, name, label, safeErrorCode}`。 |
| `run.completed` | `{replyMessageId, executionActive:false, citations:[{sourceId, title}, ...]}`（最多 `12` 条来源级引用，不含 chunk ID/摘录；回放含 `replayed:true`）。 |
| `run.failed` | `{replyMessageId, executionActive:false, safeErrorCode}`。 |
| `run.cancelled` | `{replyMessageId, executionActive:false}`。 |
| `run.unknown` | `{replyMessageId, executionActive:true, safeErrorCode:"CHAT_WORKER_OWNERSHIP_UNKNOWN"}`（槽位保持占用）。 |

### `row` 与公开 `part` 形状
- `steps`：`meta {title, description?}` / `item {title, description?}`
- `compare`：`meta {title, description?}` / `item {title, entries:[{label, text}]}`
- `roadmap`：`meta {title, description?}` / `item {title, description?, tag?, current?}`
- `chart`：`meta {title, description?, chartType, unit?}` / `item {label, value}`
- `quiz`：`stem {question, questionType}` / `option {key, text}`
- `question`：`stem {question, placeholder?}`（无 item 行）

规范 `part` 为 `{id, componentId, kind:"block", component, state, meta, items, questionId?}`（`state`：`GENERATING`/`READY`/`SUBMITTED`/`INVALID`）。`MessageView` 返回 `parts`、`citations`（最多 12 条来源级 `{sourceId, title}`）与确定性 Markdown 投影 `content`。预览按分片到达顺序占槽，终态工具执行按提供商 index 顺序处理。

## 6. 取消、槽位归属与可选本地诊断

- **拒绝与取消**：MVC 执行器在启动前拒收的新请求结算为 `FAILED / CHAT_ATTEMPT_NOT_DISPATCHED` 并释放槽位（HTTP 503）；取消会中断读流并阻止后续工具，但在执行线程退出并经围栏落库前不释放会话槽位。断开 SSE 不代表上游执行已结束。
- **可选本地诊断落盘**：仅当 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED=true`（默认 `false`）时写入 `/tmp/auralis-chat-diagnostics`（`...-tool-<index>.json`，受单次响应字节上限约束）；诊断文件不含于 SSE、公开 `parts` 或模型上下文，生产环境保持关闭。
- **单一协议边界**：仅接受原生 `tool_calls` 分片与本契约公开 `parts`，不存在正文内嵌标记或 NDJSON 兼容解析路径。
