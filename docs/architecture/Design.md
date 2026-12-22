# Auralis 核心机制技术设计

更新时间：2026-12-22

文档状态：现行

权威范围：统一同步与会话冻结、FSRS-6 与多端冲突/撤销、本地资产与加密缓存/OCR、AI Overview/Chat 治理与流式调速、PC 原生可靠性

事实来源：`packages/local-core`、`Auralis-Server` 与 `Auralis-PC/src-tauri` 当前源码

## 1. 离线优先统一同步与会话冻结

### 1.1 五通道 `SyncCoordinator` 编排
`packages/local-core/src/syncCoordinator.ts` 将客户端同步收敛为 5 个通道：**`asset`**、**`core`**、**`review`**、**`overview`**、**`focus`**（错误暴露优先级：`core > asset > review > overview > focus`）。

- **依赖自动升级**：执行 `focus`（`push_pull` 含待传任务依赖）、`review`（存在待推 `KNOWLEDGE_BLOCK`/`SUBJECT` 变更）或 `overview`（存在待推 `SOURCE`/`SUBJECT` 变更）时，若 `core` 未入选则自动先补齐 `core`。
- **执行顺序**：后台 pass 中 `asset` 与 `core` 并发；手动 `flushNow` 中在 `core` 完成后等待 `asset`。随后严格按 `overview → review → focus` 串行推进。
- **级联与单次升级**：`core` 触发 `hadSnapshotReset` 时级联 `overview`、`review` 与 `focus (push_pull)`；`SUBJECT`/`SOURCE` 变更级联 `overview`；`SUBJECT`/`KNOWLEDGE_BLOCK` 变更级联 `review`。若 `review` 未经 `core` 单独执行且遇 `RESOURCE_VERSION_CONFLICT`（`deferReviewOnStaleCoreVersion = true`），则置位 `needsCoreSync` 触发一次 `core + review` 补跑。
- **实时事件路由**：`FOCUS_UPDATED` → `focus (pull_only)`；`REVIEW_UPDATED` → `review`；`OVERVIEW_UPDATED` → `overview`；其余变更 → `core`。
- **去抖合并与单飞**：`SyncScheduler` 默认 500 ms 去抖；并发触发复用 `cyclePromise` 并置 `syncRequested = true`，手动触发可提升在途后台 pass 的失败透传等级。

### 1.2 单轨 `UserSessionRuntime` 与 `FreezableSqlDatabase`
每个登录会话对应一个绑定 `(userId, serverDeviceId, sessionId)` 的 `UserSessionRuntime`（独立 `Symbol` 键、`AbortController`、`SyncRequestScopeTicket` 与共享 `FreezableSqlDatabase`）。

- **三态冻结机**：`active → draining → frozen`。每次 `execute` / `select` / `transaction` 及事务内每条语句和 `COMMIT` 前均核验 `state === 'active'`，已冻结则抛 `SessionDatabaseFrozenError`（仅放行 `ROLLBACK` 保障中止回收）。
- **退出排空顺序**：`dispose(reason)` 按序执行 `extensions.beforeFreeze`（`reset` 跳过）→ 中止 `AbortController` → 取消调度器 → `db.disposeAndDrain()` → 停止扩展 → `syncCoordinator.disposeAndWait()`。
- **重置屏障**：`SessionRuntimeManager` 跟踪 `pendingDisposals`，PC `localDb.ts` 经 `beginLocalDatabaseResetBarrier` 阻断重置期间任何裸库回退，防止旧会话异步回调污染新会话。

## 2. FSRS-6 间隔重复与多设备冲突/撤销

### 2.1 双端同构纯函数调度器
服务端 `Fsrs6Scheduler.java` 与共享内核 `packages/local-core/src/fsrs6.ts` 维护完全一致的 **FSRS-6 官方 21 权重向量 `W[0..20]`** 及 `round6`（`1e-6`）精度规则：

| 参数 | 值 | 说明 |
| --- | --- | --- |
| `DECAY` / `FACTOR` | `-W[20] (-0.1542)` / `0.9^(1/DECAY) - 1` | 幂律遗忘曲线 $R(t,S) = (1 + \text{FACTOR}\cdot t / S)^{\text{DECAY}}$ |
| `DESIRED_RETENTION` | `0.90` | 目标记忆保持率 |
| `AGAIN_LEARNING_SECONDS` | `600` | `忘记` 10 分钟短期重学 |
| `MAX_INTERVAL_DAYS` / `MIN_STABILITY` | `36500` / `0.01` | 间隔上限与最小稳定性 |
| `DEFAULT_DIFFICULTY` | `5.0` | 默认初始难度（区间 `[1.0, 10.0]`） |
| 已掌握阈值 | `stability >= 14.0` 天 | 用于本地队列与仪表盘分桶 |

- **首次评分（`NEW` / `reps == 0`）**：$D = \text{clamp}(W_4 - e^{W_5 (g-1)} + 1, 1, 10)$，$S = \max(0.01, W_{g-1})$。
- **同日复评（`elapsedDays < 1.0`）**：采用短期稳定性公式 $S' = S \cdot e^{W_{17}(g-3+W_{18})} \cdot S^{-W_{19}}$（`g >= 3` 时不低于 `1.0`）。
- **跨日复评**：按阻尼均值回归向 $D_0(\text{Easy})$ 更新难度；`AGAIN` 按遗忘稳定性 `W[11..14]` 转入 `LEARNING` (+600s)，`HARD`/`GOOD`/`EASY` 按召回稳定性 `W[8..10]`（含 `W[15]` 惩罚 / `W[16]` 奖励）转入 `REVIEW`。
- **分桶规则**：`NEW` 或 `contentHash` 失配 → `learning`；`ARCHIVED` → `mastered`；`REVIEW` 且 `stability >= 14.0`（未到期或已结课）→ `mastered`；其余按到期与否归入 `due` / `reviewing`。

### 2.2 结课日期上限与提醒静音
- 当学科设置 `courseEndDate` 且 `todayLocalDate <= courseEndDate` 时，按 Cepeda 上限截断：`capDays = remainingDays >= 2 ? max(1, floor(remainingDays / 2)) : 1`，`scheduledDays = min(baseDays, capDays)`。服务端校验 `clientLocalDate` 须落在 `reviewedAt` UTC 日期 `±1` 天内。
- 当 `concluded === true` 或 `todayLocalDate > courseEndDate` 时判定学科已结课（`isSubjectConcluded`）：抑制到期提醒与 `due` 分桶，保留历史进度与自由自测入口。

### 2.3 内容哈希、乱序收敛、单步撤销与冲突处理
- **内容耦合**：Java 与纯 JS 同步 SHA-256（兼容非安全上下文 LAN）统一哈希知识块正文。正文变化触发 `KnowledgeBlockContentChangedEvent` 重置 `review_states` 并分配新 `sync_seq`；提交陈旧 `contentHash` 返回 `409 RESOURCE_VERSION_CONFLICT`。
- **多端乱序与幂等**：`RECORD` 依 `(user_id, client_event_id)` 幂等回放（载荷不一致返回 `409 MUTATION_REJECTED`）；若 `REVIEW` 的 `reviewedAt < existing.lastReviewedAt`（且 `<= now + 300s`），保留较新 `review_states`，仅追加审计事件（`elapsedDays = scheduledDays = 0`）并推进 `sync_seq`。
- **单步最新撤销**：仅当 `state.lastEventId == target.id`（本地 `lastClientEventId == targetClientEventId`）且 `undoneAt == null` 时允许撤销，恢复 `before_state_json` 并清空 `lastEventId`。若本地欲撤销的 `RECORD` 仍处于 `pending`，直接删除本地意图并重置 `review_sync_seq = 0`；否则入队 `UNDO` 意图推送。
- **拉取保护与冲突采用**：`CoreReviewSyncService` 先在 `REPEATABLE_READ` 快照上拉取 `/api/reviews/changes?afterSeq=`（跳过存在活跃本地意图的目标；若拉回的知识块尚未落本地则暂停游标推进并请求 `needsCoreSync`），随后 FIFO 排空 `local_review_intents`（每次推送前重新认领防复活已撤销意图）。`404` 归档意图；`UNDO 409` 归档并重置 `review_sync_seq = 0`；`RECORD 409/400/422` 标记 `status = 'conflict'`。`adoptCloudBlockState` 先完整拉取云端页确认成功再归档目标冲突并收敛本地状态（避免离线吞错丢失冲突提示）。

## 3. 本地资产库、加密解析缓存与 OCR Sidecar

- **原始资产存储（`local_asset_store.rs`）**：导入的原始文件以**未加密**形式按内容摘要校验写入 `{app_data_dir}/assets/{userScope}/{deviceId}/{localAssetId}/content.{safeExtension}`（上限 `50 MiB`），采用 `asset-staging/`、`asset-locks/` 与 7 天保留的 `asset-quarantine/` 实现原子落盘、Raw Binary 帧 IPC 导入、共享读锁与崩溃对账。
- **加密解析文档缓存（`crypto.rs`、`document_cache.rs`、`document_packager.rs`）**：OS Keyring（`service = "auralis"`, `user = "master_key"`）保存 `OsRng` 生成的 32 字节主密钥，按需解码并在退出作用域前以易失性写 + `SeqCst` 栅栏擦除。解析块（单块 `<= 100,000` 字符，gzip 压缩）按 **4 MiB 分块 + AES-256-GCM（12B nonce）** 加密并绑定作用域 AAD（`auralis-cache|envelopeVersion|schemaVersion|userId|deviceId|sourceId|jobId|ingestionRevision`），产出两种信封：`AURL1`（本机离线缓存，限 512 MiB / 200x 压缩比）与 `AURC1`（绑定服务端 `ingestionRevision` 的上传包）；支持 `document_local_cache_bind` 免重解析重绑。启动时清理超过 1 小时的孤立 `.tmp` 暂存文件。
- **OCR Sidecar 监管（`ocr_sidecar.rs` + `ocr-sidecar/`）**：受管 PyInstaller 二进制 `binaries/auralis-ocr`，启动参数注入 `--allowed-image-root {app_data_dir}/ocr-images` 与每次启动独立 `TEMP/TMP` 目录（启动清理陈旧 `_MEI*`/`launch-*`）；Windows 通过 Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）确保进程树随宿主必杀。协议采用二进制 UTF-8 `stdin` 帧与 `fd 1 → stderr` 重定向防原生库污染，约束 `MAX_IMAGE_BYTES = 20 MiB`、`MAX_TIMEOUT_MS = 120s`、`MAX_QUEUE_DEPTH = 1`、`MAX_RESTARTS = 2`、`MAX_STDOUT_LINE_BYTES = 512 KiB` 与 20 行有界 `stderr` 环形缓存。

## 4. AI Overview、Chat Agent 治理与流式调速

### 4.1 Overview 3 阶段 Markdown v2 流水线
算法 `overview-markdown-v2`（`schemaVersion = 2`），由直接同步入口驱动（进程内去重合并 + `OverviewGenerationCoordinator` 租约与缓存容量守卫 `overview_cache_capacity_guard`）。

- **Stage 1 — `CLEAN` / `CLEAN_BATCH`**：对原始物理行编号 `[L1]..[Ln]`，模型仅返回 5 类白名单闭区间排除范围（`COVER_COPYRIGHT`、`PREFACE_REVISION`、`TOC`、`COURSE_ADMIN`、`CONTENT_PREVIEW`），程序按区间**逐字切片保留其余原文，绝不改写**。超容时按核心窗口 `CORE_CHARS = 32,000`、重叠 `OVERLAP_CHARS = 300`（单行切分阈值 `4,000`）切分。
- **Stage 2 — `OUTLINE` / `OUTLINE_MAP → OUTLINE_MERGE`**：单次直出 `# 主题` + 上位 `## 话题` + 1–2 条 `-` 短语；超容切为带行号范围的窗口 Map 与收敛度守卫（`>= 0.9` 收缩检查）的层级 Merge，并生成窗口至主题路由表。
- **Stage 3 — `SUMMARY` / `SUMMARY_MAP → SUMMARY_MERGE`**：基于清理正文与大纲生成；清理后 `<= 10,000` 字符软目标 `1200–1600`（预算锚点 `1,800`），`> 10,000` 字符软目标 `3000–4000`（预算锚点 `5,000`）；首段强制保留限定对象/条件并禁止脑补因果。

### 4.2 通用输入 Token 估算器（`unicode-category-v1`）与动态输出预算
- **输入估算（`AiInputTokenEstimator.java`）**：按每 100 码点权重计费——CJK `125`、拉丁 `60`、数字 `70`、空白 `40`、常见标点 `95`；对围栏代码块、结构符号密集行（符号 `>= 4` 且占比 `>= 1/8`）、长度 `>= 24` 不透明串与补充平面/ZWJ/VS16/未覆盖脚本局部回退至 UTF-8 字节；附加结构裕量（每请求 `+64`、每消息 `+8`、`structuredJson` `+32`）。16 条跨模型（DeepSeek / MiMo）回放中估算/实际比为 `1.47–2.12x`（中位 `1.91x`，0 低估）。
- **输出规划（`OverviewBudgetPlanner.java`）**：`target = min + ceil(min / 2)`，受 `min(contextHeadroom, min(configuredOutputCap, modelOutput))` 封顶。最低输出公式：`CLEAN*` `256 + 64 * ceil(lines/32)`；`OUTLINE` `512 + 256 * ceil(chars/2000)`；`OUTLINE_MAP/MERGE` `min(4096, 768 + 256 * ceil(chars/4000))`；`SUMMARY_MAP` `min(4096, 1024 + 256 * ceil(chars/4000))`；`SUMMARY` `512 + 2 * min(chars, 1800|5000)`；`SUMMARY_MERGE` `min(6144, 1024 + chars/2)`。

### 4.3 Chat Agent Loop 治理与 AI 用量守卫
- **短事务状态机**：外部 Provider 流与工具执行绝不占用 DB 事务；`ChatRuntimePersistenceService` 以 `conversations.chat_fence` 推进 `chat_runs`/`chat_attempts`，`ChatRuntimeRecoveryService` 在启动与每 5 秒对账孤儿/过期运行并落 `UNKNOWN`。
- **现行限额（`ChatAgentProperties.java`）**：`maxIterations = 20`（硬帽 `30`）、`maxToolCalls = 40`（硬帽 `60`）、`maxModelCalls = 0`、`maxEmbeddingCalls = 0`、`maxToolResultUtf8Bytes = 64 KiB`、`maxSerializedRequestUtf8Bytes = 512 KiB`、`attemptDeadlineSeconds = 300`（硬帽 `300`）、检查点间隔 `1s`。
- **工具与隔离**：4 个只读数据工具（`search`、`list_sources`、`read_source_excerpt`、`read_source_overview`，保持串行以共享用量租约与顺序自愈）+ 6 个展示/互动工具（`render_steps`、`render_compare`、`render_roadmap`、`render_chart`、`render_quiz`、`render_question`）。活动 `private_reference_json` 与 `private_tool_evidence_json` 严格留在服务端。最后允许轮强制禁止新工具执行收尾；空 `STOP` 最多自动 continuation 1 次。
- **用量守卫（`AiUsageGuard.java`）**：`REQUIRES_NEW` 短事务按 `GLOBAL → USER → TASK` 锁序执行单飞任务租约与预扣结算。`PLATFORM`（含历史 `NULL`）计入平台小时/日窗口；`USER_SUPPLIED` BYOK 仅占并发与审计不扣平台额度；`INGESTION_EMBEDDING`/`RETRIEVAL_EMBEDDING` 免计小时/日窗口。

### 4.4 跨端流式吐字调速（`smoothStreamBuffer.ts`）
`performance.now()` 驱动，单帧 `deltaSeconds <= 80ms`，采用 5 段连续单调目标速率函数及排空曲线 `min(maxSpeed, max(finishSpeed, baseSpeed + remaining * 0.55))`：

| 轨道 | `minSpeed` | `baseSpeed` | `maxSpeed` | `finishSpeed` | `damping` |
| --- | ---: | ---: | ---: | ---: | ---: |
| **正文**（字/秒） | 14 | 28 | 105 | 58 | 3.8 |
| **思考**（字/秒） | 18 | 38 | 125 | 76 | 4.2 |

当 `remaining === 0`、`flush` 或 `reset` 时强制复位 `currentSpeed = minSpeed`，防止空池后再次收到分片时猛冲。

### 4.5 已验证设计反模式与调优边界
- 避免单次 JSON 路由同时承担筛选、建树与全覆盖；避免以单供应商系数拟合跨模型预算；避免把 HTTP 200/`stop` 当作语义质量通过；避免在无实测收益下强行并行只读工具或引入重依赖。
- 仍待验证的 AI 调优边界：CLEAN 混合行保护与制度/手册类例外条款遗漏、跨文档大纲条数稳定性、估算器在密集英文/代码/OCR 噪声长尾的留出验证，以及真实 Provider 断流/恢复闭环。

## 5. PC 桌面原生可靠性

- **按数据目录单实例锁（`single_instance.rs`）**：`.setup()` 首步对 `{app_data_dir}/auralis.instance.lock` 加排他锁；遇 `WouldBlock` 读取 `auralis.instance.meta`（`pid` + `hwnd`），经 `GetWindowThreadProcessId` 核验归属后恢复并聚焦既有窗口（`SW_RESTORE`/`SW_SHOW` + `SetForegroundWindow`），自身退出 `0`。
- **动态 Windows 系统代理 HTTP 客户端（`http_client.rs`）**：共享 `reqwest::Client`（仅启用 `rustls`，禁用重定向 `Policy::none()`）挂载 `Proxy::custom` 每次动态解析——环境变量（`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`，含 `REQUEST_METHOD` 防护）优先，其次实时读取注册表 `HKCU\...\Internet Settings`（支持 `http=...;https=...`、`<local>`、CIDR、多段 IPv4 通配符绕过与回环防循环），供 `document_upload.rs` 与 `local_asset_store.rs` 复用并支持 `CancelSignal` 中止。
- **离线自托管字体与严格 CSP（`tauri.conf.json`）**：字体全量本地托管于 `@fontsource-variable/{dm-sans,inter,fira-code}`，禁止引用外部 Google Fonts CDN；CSP 限制 `default-src 'self'`、`font-src 'self' data:`、`img-src 'self' blob: data:`、`object-src 'none'`、`frame-ancestors 'none'`，静态检查脚本 `check-r4-pc.mjs` 守护该边界。
- **统一停机清理（`lib.rs`）**：`RunEvent::Exit` 统一触发取消在途上传、中止打包任务并终止 OCR Sidecar Job Object 进程树。
