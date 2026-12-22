> [!WARNING]
> 本文件是 2026-12-22 文档体系精简前的原文快照，仅供历史追溯，不作为现行实现、接口、配置或任务依据。

<!-- ORIGINAL WORKTREE CONTENT -->
# Auralis 当前问题与审查登记

更新时间：2026-12-22

文档状态：现行风险登记

权威范围：未关闭问题、验收缺口、待核实风险及关闭条件

事实来源：当前源码核对、现行模块/契约、带日期验证及用户试测反馈；各条验证边界分别记录。

## 使用规则

本页将“已知代码问题”“待真实验收”“历史记录待核实”分开。待核实项不代表当前已复现，也不因归档而关闭。旧记录的日期环境、旧测试数量和“未部署”不直接当作今天状态。

[当前状态](Status.md)集中记录近期验证结果；完整过程原文保存在[整理前问题记录](../archive/snapshots/maintenance-2026-11-13/IssuesAndReview.md)，只用于追溯证据。下方保留原风险 ID 与归并去向，便于旧交接定位。

## 代码问题与自动检查状态

### P1-Review-FSRS6-Live-Gate：FSRS-6 复习系统重构单机实测已通过并合入 `main`（仅余真实双设备并发冲突实测，2026-12-22）

- **状态**：已完成 Server（`793b2b79`、`a8e0c36b`）、OpenAPI（`e88e0093`，`18/18`）、`@auralis/local-core` v18（`82d6b341`）、PC 集成与双模式 UI 定型（`计划复习` / `自由自测`，`a33b596d..6c3d91e2`：移除里程碑提示条、`不再复习`/`重学此卡` 顶栏按钮与评分间隔副文案，采用温润画布双栏学习台与莫兰迪无边框单行四色评分按钮），以及两轮只读 Reviewer 收口（`242290c8` 修复 6 项 `IMPORTANT`；`a8e0c36b`、`a040bda9` 修复 3 项 `BLOCKER`：在线撤销回声清零 `last_client_event_id`、推送循环复活已撤销 `pending` 意图、`changes()` `READ COMMITTED` 漏同步，以及 8 项 `IMPORTANT`：锁序、`pullChanges` 陈旧快照、`adoptCloud` 吞错且绕过协调器、跨学科移动删旧学科误删进度、`getDashboardSummary` 漏传时区、`pending` 撤销后游标漏拉、Mobile 滞后说明与权威文档漂移，并清理零引用 `src/services/fsrs6.ts`、`currentPreviews` 与未用 CSS 变量）。PC `type-check`、`check:r4-pc`（`272` 文件）、`test:r4-pc`（`1159/1159`）、`vite build` 与 Server 定向 PG17 测试（`18/18`）均已通过；2026-12-22 已离线重建 `auralis-backend` 容器（`4d36eefb2262`，含 `a8e0c36b`，`readiness: UP`、保留 `V55`/MinIO 数据卷）并启动最新 `Auralis-PC`（`tauri dev`），已由用户完成单机桌面实测并反馈无问题（实测期间双端 0 `ERROR`），已 `--ff-only` 合入本地 `main`。
- **关闭条件**：完成真实多设备并发同步（在线立即 `Ctrl+Z` 撤销回声、跨学科移动知识块、离线重连与双端冲突采用）实测后关闭（可随 `P1-Unified-Sync-PG17-And-GUI-Gate` 双设备实测一并关闭）。

### P1-Mobile-Unified-Sync-Lag：`Auralis-Mobile` 滞后于 2026-12-01 后端统一同步流重构（按用户授权延后单独修复）

- **证据与影响**：`Auralis-Server` 提交 `2d526e0` 已下线移除 `/api/stats/*`、`Subject`/`Task`/`Note`/`Relation` REST 控制器、`GET /api/reviews/states`、`GET /api/reviews/queue` 与整库 `GET /api/sync/snapshot`；2026-12-21 `V55` 进一步替换 `/api/reviews/lifecycle/*` 为 FSRS-6 4 路由并更新了 `Auralis-Mobile/src/api/generated/schema.ts`（未改业务代码）。
- **处理与关闭条件**：在独立 Mobile 适配任务中接入 `packages/local-core`（`@auralis/local-core` schema v18 + `LocalQueryService` + 已抽离的 `LocalRepository`/`runSyncCycle`/`FocusSessionSyncService`/`CoreReviewSyncService`/`CoreOverviewResultsSyncService`/`CoreRealtimeController`/`FreezableSqlDatabase`/`UserSessionRuntime`/`SyncCoordinator`）及分页同步流（`GET /api/sync/snapshot/pages`、`GET /api/focus-sessions`、`GET /api/reviews/changes`），并通过 Mobile/Tablet `vue-tsc`、`test:r4-mobile`、`test:tablet` 与真机联调后关闭（`RELATION` 与知识块选色字段已于 2026-12-04 随 `V54`/`2ad2514d` 提前在 Mobile 同步清理）。

### P1-Unified-Sync-PG17-And-GUI-Gate：统一同步与纯 Tauri SQLite 的桌面实测门禁（PG17/MinIO、删库重建与单机桌面常规试测已通过；仅余极端并发/双设备、Android 真机及正式远程镜像构建）

- **证据与影响**：2026-12-07 已将 `fix/p0-p1-audit-hardening`（`d445282a`～`29fd4e35`）`--ff-only` 合入 `refactor/unified-sync-and-sqlite`，并在开启 Docker Desktop 后完整通过 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\test-server.ps1`（PostgreSQL `17.11` + MinIO Testcontainers：**932/932**，0 失败/0 错误/0 跳过，耗时 `04:08 min`，覆盖 Flyway `V1`–`V54`、`ArchitectureTests`、`MinioAssetStorageIntegrationTests`、`AssetRetentionConcurrencyIntegrationTests`、`PgVector*`、`OverviewDeadlineSlowDripTests` 及全量并发 Postgres 测试；总用例数随 `V54` 下线 `Relation` 从 `935` 调整为 `932`）；结合 `deedc2d3` / `29fd4e35` 验证，OpenAPI `18/18`、Rust `90/90`、PC `type-check` / `vue-tsc --noUnusedLocals` / `build`（`6.00s`）/ `check:r4-pc`（132 文件）/ `test:r4-pc`（**971/971**）+ 独立 3 套件（**58/58**）及 Mobile `check:r4-mobile`（138 文件）/ `test:r4-mobile`（**153/153**）/ `test:tablet` 均已通过。Clean-Break 删库重建也已完成：清空 `auralis` Compose 数据卷并重跑 `V1–V54` PG17 + MinIO，`auralis-backend:local-dev`（本机 JDK 21 打包结合缓存运行时层离线重打包）健康就绪（`readiness: UP`）；桌面旧 `< v17` 目录已备份至 `com.auralis.app.backup-20261207-110511` 并生成全新 `v17` `auralis.db` 启动 `Auralis-PC`，用户已完成单机常规流程试测并反馈无异常（不覆盖极端并发/极限异常边界）。
- **处理与关闭条件**：① 连网恢复或配置代理后验证一次官方 [Dockerfile](../../Auralis-Server/Dockerfile) 远程构建（当前直连 `docker.io` 解析 `dockerfile:1.7` 超时）；② 完成桌面极端竞态/多设备并发同步及 Android 真机人工验收后正式关闭。

### P1-PC-PerPage-PlanA-Audit：PC 逐页接入审查方案 A 收口状态（2026-12-02，源码/构建/单测/审查已完成，真实桌面 GUI 待验收）

- **四级状态分离结论**：
  - **代码与构建**：本地提交 `f2e8cc0e`、`a207eec2`（保留工作树既有未改动项 `Auralis-PC/src-tauri/Cargo.toml`）；`npm run type-check`、`npm run build`（`vue-tsc -b && vite build`）及 `node scripts/check-r4-pc.mjs`（130 个生产文件）全部通过，并确认 `element-plus/theme-chalk` 下 `el-message.css`、`el-message-box.css`、`el-notification.css` 存在。
  - **自动化测试**：`npm run test:r4-pc` **905/905**（0 失败/0 跳过）与 `node --experimental-strip-types --test scripts/r4-local-asset-service.test.mjs` **11/11**（0 失败/0 跳过）通过。
  - **唯一只读审查**：对 `2926f4c7..HEAD` 审查结论为 **0 BLOCKER, 0 IMPORTANT**；3 项 `OPTIONAL` 依 `AGENTS.md` §6 保留不改（`handleApplyPendingAiUpdate` 持久化后增量同步前复验、`origin: 'reset'` 置空 `overviewRepository` 后停留工作区时的惰性重建路径、`watch(centerView)` 与 `router.replace` 二次收敛）。
  - **真实运行环境 / Tauri GUI 验收**：**尚未执行**；需在真实桌面端实测注销跳登录、Element Plus 全局浮层提示、`/asset` 队列红点/手动重解析、`/subject` 路由恢复/单文件 `FILE_AI` 入口/笔记防覆盖/块删除确认/异步重试与导入胶囊拖放。
- **独立待办边界**：逐页审计中的结构性重构候选（方案 B/C）及下方 `P1-PC-Note-Artifact-Audit` 继续独立跟踪，不并入本轮关闭。

### P1-PC-Note-Artifact-Audit：工作台笔记产物跨账号围栏与 AI 追加基线（2026-12-07 已关闭，提交 `af647182`；真实 GUI 验收归并至 `P1-Unified-Sync-PG17-And-GUI-Gate`）

- **关闭与源码/测试结论**：
  - `SubjectWorkspace/index.vue` 中 `syncOverviewRecordsToNotes` 已按 `authStore.loginGeneration` / `userId` / `serverDeviceId` / `subjectId` / `isComponentMounted` 与 `manualRunToken` 逐项复核边界；`useNoteStore.ts` 在所有写入口进入 `withSerializedKey` 前捕获 `loginGeneration` 并在 `syncOverviewToInitialNote` 已有笔记分支以 `scopeKey -> existing.id` 串行化直调 `writeNoteUpdate`（抛出 `SyncScopeChangedError` 隔离迟到写入）。
  - `applyPendingAiUpdate(..., 'APPEND')` 已修正为保留原有用户 `baselineMarkdown`（不再将合并后文本覆盖回基线），仅写入新 `pending.contentMarkdown` 对应的独立基线并在写失败或作用域切换时保留待决 AI 草稿。已由 `r4-workspace-notes.test.mjs` 新增回归测试并通过 `970/970` 全量验证；Windows 真实 GUI 走查归并至上方 `P1-Unified-Sync-PG17-And-GUI-Gate` 统一跟踪。

### P1-PC-GroupB-SubjectWorkspace-Audit：学科工作台专项 P1 闭环清单（2026-12-07 已关闭，提交 `e934a73c`、`bc82f9fd`、`af647182`、`44c4b106`、`deedc2d3`、`e6c11482`；真实 GUI 验收归并至 `P1-Unified-Sync-PG17-And-GUI-Gate`）

- **A 组关闭与 `A3` 说明**：全站复查 A 组（Timeline `taskId` TDZ、`A1`/`A2`/`A4`–`A14`）已随 `c518b412`、`82dbf3aa`、`122e5c83` 关闭；`A3`（编辑知识块正文后重放旧 `clientCommandId`）经核对 `docs/contracts/API.md` 与 `ReviewLifecycleServiceTests` 确认为契约要求行为（非缺陷）并已撤回。
- **B 组 6 项修复与 Reviewer 收口**：
  1. **离场过渡防抢删参数**：`SubjectWorkspace/index.vue` 清理 `?noteId`/`?sourceId`/`?view` 与异步恢复统一复核当前 `mountedPath`、`loginGeneration` 与选定作用域。
  2. **`useNoteStore` 跨账号与写序列化**：`useNoteStore.ts` 全写入口前置世代捕获与 `SyncScopeChangedError` 围栏，捕获终端删除/版本冲突并序列化 `syncOverviewToInitialNote` / `applyPendingAiUpdate`。
  3. **`WorkspaceNoteEditor` 自动保存竞态与脏状态**：引入 `pendingEmittedSaves` 对账保护 `A -> AB -> A` 编辑、`trim()` 标题比对与非乐观 `consumePendingDraft()` 保留失败草稿。
  4. **AI 对话 4 项生命周期缺陷**：`useChatStore.ts` 与 `SubjectWorkspace/index.vue` 修复 `activeRecoveryToken` 解锁 `isRecovering`、`UNBOUND` 会话保留 `subjectId`、切换学科同步清空投影、首包前中止 SSE 流及删活跃会话清理在途运行与草稿。
  5. **`SubjectStatsPane` 与 `SubjectReviewPane` 隔离**：`SubjectStatsPane` 将 `subjectId` 纳入 `lastValidStatsScope` 并隐藏切换时旧 tooltip；`SubjectReviewPane` 增加卸载与学科切换重置及按键/弹窗围栏。
  6. **资料处理中心联动、范围降级与孤儿清理**：`DocumentNotReadyDialog` 改链 `/asset`，`useSourceStore` 补齐 `scheduleAwaitingClientDocuments`/`retrySourceProcessing` 围栏；`e6c11482` 同步修复只读 Reviewer 指出的 `selectedAiSourceIds` 降级保护、`handleRegisterFile` `uploadAttemptGeneration` + `cleanupUnreferencedAsset` 孤儿清理及 `chatInitialization` 后路由复核。
- **验证与关闭边界**：上述 6 项及 Reviewer 3 项 `IMPORTANT` 均已补充行为回归并纳入最终 PC 全量验证（`type-check`、`build`、`check:r4-pc` 132 文件、`test:r4-pc` **970/970**、独立 3 套件 **58/58**）；真实 Tauri 桌面 GUI 实测统一归并 `P1-Unified-Sync-PG17-And-GUI-Gate` 闭环。

### P2-Post-Audit-Followups：次优先级边界与只读 Reviewer 延后项（2026-12-04～07 复查 C 组 + Reviewer `OPTIONAL`）

- **C 组（P2）**：`download_local_asset` 修复未覆盖与缺超时（注：`SubjectReviewPane` 空格 `event.repeat`/模态 `Esc` 隔离及 Rust `asset` 下载锁/超时的主体已于 `44c4b106`/`e934a73c` 加固；`BackgroundParserHost.prepare()` 与 `ocr_sidecar.rs` 临时 PNG 清理已于 `fix/pc-next-layer-hardening` 收敛修复；第 1 层 `AppHeader` `resize` 同步最大化图标与路由兜底/离线投影优先级已于 `61fd81aa` 修复；第 2 层中 Timeline/Dashboard 对已结束/逾期任务阻断「进入专注」(`75dcf64f`)、`SearchPalette` `Ctrl+K` 大小写不敏感 (`aaf7a188`) 与 `SubjectWorkspace` 模板主要中文硬编码收口至 `workspaceMessages.ts` (`1ab01e8d`) 已在 `refactor/local-core-sync-runtime` 关闭；第 6 层已于 `6f40e5ad` 核实 `AppSidebar.vue` 全部可见文案与 ARIA 均已走 `i18n` 并收口 `filePreview.ts`/`useAssetApi.ts`/`ocrDiagnostics.ts` 国际化与原型链查表）；仍开放后端 `PushRequest.mutations`/`ReadingContext.sourceIds` 空元素 NPE、部分 `\u0000`/时间下界/IPv6 `UrlSecurityPolicy`/`X-Overview-Request-Id`/`ChatReadTools` 参数异常边界，以及 `chatProcessFormat.ts` 与 `SubjectWorkspace` 脚本错误提示中残留中文硬编码。
- **A 组只读 Reviewer 4 项 `OPTIONAL`（2026-12-04）**：`DocumentJobRunner` `packager.finish()` 至 `transition('PACKAGING')` 窄窗口取消缓存清理；`ParsedDocumentUploadCoordinator` `completeParsedDocument` 返回后复核取消；`useAssetStore.upload` `catch` 分支补充 `loginGeneration`/`resetEpoch` 围栏；`V51` `buildUniqueName` 在 120 UTF-16 码元处防切裂代理对。
- **P0/P1 加固只读 Reviewer 4 项 `OPTIONAL`（2026-12-07，`fix/p0-p1-audit-hardening`）**：4 项已全部闭环（`Auralis-PC/src-tauri/src/document_upload.rs` 补充 `.connect_timeout(Duration::from_secs(30))` 并复用共享 `Client` 已于 `6dc02f0c` 修复关闭；其余 3 项前端项已分别在第 2 层提交 `75dcf64f`、`c9cc89ea`、`75dcf64f` 中修复关闭）。
- **local-core、第 1～6 层审计及 12-21 离线/原生加固只读 Reviewer `OPTIONAL` 更新（2026-12-09～21，`refactor/local-core-sync-runtime`）**：此前 4 项 `OPTIONAL` 均已于 `70e29944`–`2c7f09e7` 修复关闭。最近七轮只读 Reviewer 延后项分别为：① `b814bf8f..3e541ab1`（3 项）：`packages/local-core/src/syncCoordinator.ts` `core` 通道 mid-pass 离线失败保留原始传输异常、`Auralis-PC/src/store/useSyncStore.ts` `activeRealtimeEventSyncListeners` 销毁递减位于 `typeof window !== 'undefined'` 分支内、`Auralis-PC/src/services/documentProcessing/runtime.ts` `stopForReset` 清理逻辑；② `166439b6..fa1d002f`（3 项）：`Auralis-PC/src/services/documentProcessing/runtime.ts:536-545, 621`（`currentScopeTicket()` 无活跃运行时时未显式抛 `SyncScopeChangedError`，现由生命周期前后启停顺序约束）、`Auralis-PC/src/services/localSchema.ts:281-304`（`sanitizeLocalCacheReceipt` 仍保留 `envelopeVersion: 1` 与 `'parsed-document-local-v1'` 默认填充，未与 `sanitizeParsedDocumentServerReceipt` 对齐严格拒绝）、`Auralis-PC/scripts/r4-sync-coordinator-runtime.test.mjs:2710`（测试调用 `SyncCoordinator` 私有方法 `markDirty` 而非公开入口 `markChannelsDirty`）；③ `c13a444b..61fd81aa`（2 项）：`AppHeader.vue:170-183` `handleWindowResize` 内 `void syncMaximizedState()` 未加 `.catch`（同原 `onMounted` 写法）、`r4-header-pomodoro-pill.test.mjs:263-270` 卸载用例未显式挂起在途 `isWindowMaximized()` Promise（生产代码已由 `disposed` 守卫覆盖）；④ `2e012c16..1ab01e8d` 第 2 层全量审（**`APPROVE`**，4 项）：`ModalShell` `isClosing`/多弹窗 `restorePreviousFocus`、`DocumentProcessingCenter` `runGuardedJobAction` 单任务动作与 `SubjectWorkspace` `watch(isAiStreaming)` `!hasSettlingOutput` 等 UI 守卫分支尚无独立触发用例；`Pomodoro/index.vue:692-727` `hasCompletedRouteTaskHydration` 仅在 `onMounted` 置 `true` 并在 `loginGeneration` 变化复位（现由 `App.vue` 登出跳 `/login` 卸载保证）；`Login/index.vue:301-320` `handleWindowResize` 内 `void syncMaximizedState()` 未加 `.catch`；`r4-reading-selection.test.mjs:10-24` 既有源码正则断言随移除 `explainSelection`/`askSelection` 同步更新为 `addSelectionToChat`/`createTaskFromSelection`；⑤ `96aed008..6a76c581` 第 3–5 层全量审（0 `BLOCKER` / 4 项第 5 层 `IMPORTANT` 已于 `3521fda6` 全量修复并重验通过，`2 OPTIONAL` 依规不改）：`Auralis-PC/src-tauri/src/document_cache.rs:372-378`（`encrypt_gzip_file_unique` 中 `fs::remove_file(&temp_path)` 先于 `CACHE_TEMP_OPEN_FAILED:` 重试判断执行）、`Auralis-PC/src/services/smoothStreamBuffer.ts:216-219`（`finish()` 调用 `options.onComplete?.()` 前未与 `startLoop`/`flush` 同步增加 `if (!destroyed)` 守卫）；⑥ `dddb8448..38d925aa` 第 6 层全量审（`1 BLOCKER` + `2 IMPORTANT` 已于 `8e1ba43e` 全量修复并重验通过，`3 OPTIONAL` 依规不改）：`Auralis-PC/ocr-sidecar/engine.py:148`（`_load_bounded_bgr_image` 使用 `img.convert("RGB")` 未按白底合成透明 RGBA 且未调用 `ImageOps.exif_transpose`）、`Auralis-PC/src/api/tauri.ts:62-63`（`validateOcrPageCommand` 未上限校验 `pageNumber <= 0xFFFF_FFFF`，当前由 Rust `u32` 与 Python 侧拦截）、`Auralis-PC/scripts/build-ocr-sidecar.ps1:27`（`$manifestJson` 变量赋值后未使用）；⑦ **已关闭的原第 5–6 层延后配置项（2026-12-21，`ae9ff4e7`、`b45fc630`、`409efd83`）**：`src/styles/index.css` 外部 Google Fonts 已改为 `@fontsource-variable/{dm-sans,inter,fira-code}` 本地自托管并扩展 `check-r4-pc.mjs` 静态封禁；`tauri.conf.json` 已开启严格 `csp`；`#7` Rust 单实例锁已由 `src-tauri/src/single_instance.rs` 实现；`Cargo.toml` 已移除未用的 `reqwest` `blocking`/`stream` 并由 `src-tauri/src/http_client.rs` 替代静态 `system-proxy` 实现动态环境变量/Windows 注册表代理与 `<local>`/多段通配符绕过（`download_local_asset` 同步复用共享客户端）；⑧ **`fa9abebd..b45fc630` 只读 Reviewer（0 `BLOCKER` / 1 `IMPORTANT` 已于 `409efd83` 修复复验，`7 OPTIONAL` 依规不改）**：`http_client.rs:310-316`（`is_loopback_host` 未覆盖 `::ffff:127.0.0.1`、`localhost.` 与 `*.localhost`）、`tauri.conf.json:28`（`img-src 'self' blob: data:` 会拦截 Markdown 中外链图片，符合离线无外联边界）、`scripts/check-r4-pc.mjs:7-24`（未扫描 `index.html`）、`single_instance.rs:107-122`（回退 `rename` 失败返回首次错误及 `lib.rs` exit 前无 `visible: false` 可能短暂闪窗）、`http_client.rs:41-44`（`reqwest` 对明文 HTTP 会多次调用动态代理回调，且既有 keep-alive 连接不即时重建）、`http_client.rs:159,231`（`raw.contains('=')` 极窄边缘与 `REG_EXPAND_SZ` 未展开 `%VAR%`）、`@file-viewer/renderer-drawing` 含 `new Function`（当前 `CAPABILITIES` 未启用）；⑨ **明确延后记录的 Server 尾项（2026-12-21 用户确认暂缓）**：`#3` Overview File 批量状态服务端接口、上述 C 组 P2 参数空元素/边界校验（`PushRequest.mutations`、`ReadingContext.sourceIds`、部分 `\u0000`/时间下界/IPv6 `UrlSecurityPolicy`/`X-Overview-Request-Id`/`ChatReadTools`）及多副本部署前 Overview 跨实例去重复核；本机测试容器 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED=true` 调试落盘（`CHAT_RAW_CONTENT_CAPTURE`）在非调试/发布环境需关闭。
- **处理与关闭条件**：按业务排期在对应模块维护时顺带收敛并补充行为回归验证后关闭。

### P2-Relation-Simplification-Evaluation：`Relation` 跨资源关联模型下线移除（2026-12-04 已关闭）

- **处理结论（Clean-Break，不兼容旧端且支持重建数据库）**：按用户确认直接下线 `Relation` 模块及同步资源，同步提交为 `678b3f0a` 与 `2ad2514d`。
  - **后端与 OpenAPI**：删除 `com.auralis.app.relation` 全部 9 个文件；移除 `ResourceType.RELATION`、`SyncResourceType.RELATION`、`DomainWritePort` / `SyncService` 中的 `RELATION` 分支；新增 `V54__remove_relation_and_knowledge_block_color.sql` 清理 `change_log` / `inbound_mutations` 中的 `'RELATION'` 行、重设 5 资源类型约束并 `DROP TABLE IF EXISTS relations`；重新生成 `auralis-openapi.json` 及 PC/Mobile `schema.ts`。
  - **共享核心与端侧**：`@auralis/local-core` 升级至 `v17`（移除 `relations` 表与 `idx_relations_endpoints`，无运行期兼容迁移）；移除 `Auralis-PC`、`Auralis-Mobile` 与相关测试夹具中的 `RELATION` 映射及级联代码（保留 `PptxTextAdapter.ts` OOXML `<Relationship>` 解析）。
- **验证与残留边界**：`scripts/check-openapi.ps1`（18/18）、Server H2 全量 `867/867`（含 `V54RemoveRelationAndKbColorMigrationTests`）、PC `type-check`/`build`/`961+32` 与 Mobile `152+tablet` 全部通过；PG17/MinIO 容器集成测试及 PG 重建/旧 `< v17` `auralis.db` 删除重同步归并至 `P1-Unified-Sync-PG17-And-GUI-Gate` 跟踪，已由本项关闭不再单列待办。

### P2-KnowledgeBlock-Color-Removal：知识块 `colorOverride` 冗余字段下线清理（2026-12-04 已关闭）

- **处理结论（Clean-Break，不兼容旧端且支持重建数据库）**：随同一批 Clean-Break 改造（`678b3f0a`、`2ad2514d`）彻底移除 `knowledge_blocks.color_override` 及双端知识块选色能力。
  - **后端与契约**：从 `KnowledgeBlockEntity` / `Command` / `View` / `Dtos` / `Service` 移除 `colorOverride`，并通过 `V54` 执行 `ALTER TABLE knowledge_blocks DROP COLUMN IF EXISTS color_override`；未清洗 `change_log` 中历史 `'KNOWLEDGE_BLOCK'` JSON 荷载（服务端 `DomainWritePort` 与端侧均显式投影忽略，由重建数据库清空）。
  - **共享核心、PC、Mobile 与种子脚本**：`@auralis/local-core` v17 移除 `knowledge_blocks.color_override` 列及提取；移除 PC `WorkspaceKnowledgeBlockDialog.vue` / `KnowledgeBlockViewDialog.vue` / `SubjectWorkspace/index.vue` 与 Mobile/Tablet `WorkspaceKnowledgeBlockModal.vue` / `localDb.ts` / `blockSyncMapper.ts` / `useBlockStore.ts` / `syncController.ts` 的 `colorOverride`/`color` 字段与选色 UI（保留 `localDb.cleanTaskMutationPayload` 任务颜色迁移测试），同步更新 `scripts/seed-knowledge-blocks.mjs`。
- **验证与残留边界**：上述契约、H2、PC 与 Mobile 自动化测试均已通过，只读 Reviewer `0 BLOCKER`；另有 4 项 `OPTIONAL` 延后不改（历史 `'KNOWLEDGE_BLOCK'` 账本 JSON 未清洗、`V54` 带数据升级仅测 H2 未测 PG17、`SyncControllerJsonCompatibilityTests` 移除了 `"colorOverride":null` 忽略断言、`ResourceChangeDeferral` 注释及 Mobile 旧库历史 `knowledge_blocks.color` 列未补删）；主工作树 `docs/current/PCUsageLogic.md` 中的“按……颜色……筛选”旧措辞已于 12-08 合入 `main` 时清理关闭。

### P1-PC-Knowledge-Late-Publish：知识块迟到写入发布（源码修复）

- `addBlock` 在创建开始时捕获登录世代，本地提交完成后复核；账号已切换时不更新新账号的共享投影，也不以旧请求唤醒新账号同步。旧账号已提交的数据与 outbox 保留。
- 11-16 定向测试 69/69、PC 全量 879/879，通过真实 Store/本地仓储验证提交等待期间切换账号后的结果隔离。真实桌面竞态尚未人工复测；没有据此宣称所有跨设备边界通过。

### P1-Overview-Subject-Job-Input：学科后台作业输入为空（按用户要求退役）

- 11-16 用户确认移除未被 PC 使用的持久后台 Overview job，而非补全该功能。创建、查询、候选及控制 API、worker 和专属执行分支退役；现行直接生成、PC 自动文件概览与正式结果保存保留。
- 历史作业表与记录保留，调用账本和直接生成安全重试校验保留。验证结果见 Status；11-16 15:36 已更新本地后端，容器健康且 readiness 为 UP。

### P1-Mobile-Review-Type-Drift：4 项类型错误已修复

手机和平板独立复习页已使用现行生命周期。平板创建知识块时先生成 ID，保存成功后按该 ID 选中条目。移动端类型检查及自动回归通过。独立复习和平板工作区复习的真机走查仍开放。

### P1-Test-Baseline：本轮 PC / Server 自动化已通过

- **11-16 剩余清理最终结果**：PC 类型/静态、全量 866/866、构建通过；Server 清洁编译、全量 884/884 和打包通过；OpenAPI 19/19 与双端 SDK 已同步。Mobile 协议 28/28，类型检查仍只有上方登记的 4 项既有错误（图标模板清理后 workspace 行号移动到 1441/1442）。旧格式专属测试随退役能力删除，当前 schema 重开、Task 日期保留、SubjectHall 统计/账号切换和会话范围仍有行为回归。唯一审查无未解决 BLOCKER/IMPORTANT。初次原生内存分配失败后串行、限制进程内存验证通过；C 盘空间不足造成部分 Surefire 成功日志捕获失败，测试汇总与退出码均成功。日志 `D:/Temp/auralis-cleanup-followup/`。没有新增 GUI、真机或 Provider 验收。

- **11-16 冗余清理后的验证**：Server 最终全量 885/885、打包通过；PC 全量 869/869、Rust 79/79，通过后仅有一行请求类型删除，最终类型检查、相关 192/192 与 Web 构建通过。退役能力专属测试随实现移除，不能将测试总数变化视为现行业务覆盖率变化。最后只读补审发现的手写 Overview 请求类型残留已修复。未重新进行 GUI、真实 Provider 或部署验收。

- 11-16 PC 定向 69/69、全量 879/879，类型检查和 Web 构建通过；接口生成类型更新后再次构建通过。统计测试使用固定测试时钟，搜索测试不再依赖局部变量名，知识块测试上下文已对齐当前实现。生产地址静态检查通过 126 个文件，Rust 测试模块中的回环地址不再误报。
- Server 从 `mvnw clean` 后经 `scripts/test-server.ps1` 使用任务专用 PostgreSQL 与合成 TLS 证书执行：888 项，0 失败、0 错误、0 跳过，退出码 0；随后 `-DskipTests package` 通过。Chat 策略断言已对齐分阶段调用限制，PostgreSQL 两种参数和 TLS 文件均由隔离测试入口准备。
- 本轮中途发现的退役清理 SQL、历史私有载荷清理和两项旧接管预期均已修正并纳入最终全量；只读审查提出的历史载荷保留期/来源撤销问题已关闭。历史后台作业专属测试随功能退役移除，测试总数不可直接与先前 924 项相减当成覆盖率变化。
- 原 PC 877/879 及 Server 924 项中的失败属于修复前证据，不再列为本轮开放失败。最终日志、退出码和 Surefire 汇总见 `D:/Temp/auralis-audit-fixes-20261116/`；PC 全量只有执行结果摘要，其余检查保留日志。
- 本轮未运行 Mobile/Tablet 检查，未部署后端、重启桌面或进行新的真实 Provider/GUI 验收；其他端类型问题和下方现场验收项继续独立跟踪。

## 按领域保留的验收与待核实项

### PC 数据、登录、排期与复习

- **确认弹窗（11-16）**：个人中心退出/重置/注销及文件删除共用 Element Plus MessageBox；全局遗漏 `el-overlay.css` 导致遮罩为 static、弹窗落在视窗底部。已补全局样式并通过隔离浏览器前后对比及登出定向回归；用户随后在 Tauri 确认弹窗恢复可用，并完成文件删除、测试账号本地重置及注销流程反馈；该可见性问题关闭，注销后的后台永久清理未独立核验。
- **本轮桌面试测范围（11-15～16）**：用户确认本轮资料、知识、Chat、排期、专注、复习、离线补传和重启保留场景通过，详见 Status。后续确认了改密和邮件重置后登录、文件删除、双账号切换隔离及本地重置后云端恢复无重复，并反馈测试账号注销流程通过。该反馈不关闭多设备、并发、长期运行、异常回执、全部文件样本及后台永久清理风险。
- **历史审计待核实（P2）**：[2026-10-07 审计](../archive/design-and-plans/superseded-2026-11-15/2026-10-07-pc-service-function-audit.md) 的 O1（统计请求失败反馈）、O2（搜索失败与空结果区分）、O5（UTC 今日标记）、O8（同名学科并发）、O6/O7（时间线当前时刻/午夜与跨周守卫）是旧时点发现，不是本轮新复现；后续页面和排期已有修改，现行是否仍存在需分别核实。关闭条件为逐项对照当前实现及已有相关回归，记录已修复、仍存在或范围决策及证据，不直接沿用旧源码行号实施修复。
- **认证验收（11-15）**：桌面试测已确认 QQ 注册验证码到达真实收件箱，隔离 SMTP 走通注册与重置。11-16 本机 PC 注册、改密与真实邮箱重置后登录已有用户通过反馈；Mobile/Tablet 和其他部署环境仍待分别验收。改密的自动验证覆盖当前设备续期成功及其他设备旧凭证失效，真实双设备走查仍待进行。
- **同步与自动概览（P2）**。自动同步与自动生成概览已接通。本轮 Tauri 暂停同步后编辑、重新启用补传、离线编辑联网后同步和重启保留已有用户通过反馈；自动概览开关与文件处理触发关系仍待专项走查。见 [PC 同步与文件概览](../modules/FrontendPC.md#同步与文件概览)。界面语言已接通主要页面，资料预览、关系图谱以及部分学科工作区子视图和通知仍有未翻译文案。
- **会话与本地仓储（P1）**：本轮 Tauri 已有单设备离线保存、重启、双账号隔离切换及 reset 后云端恢复无重复的用户反馈；旧数据边界、长期连续编辑、墓碑/未结算 mutation、迟到写入及双设备冲突仍缺完整现场证据。登录守卫源码已恢复；验收目标是登录、刷新、退出、过期与失败导航，不再将“守卫直接 next”列为当前缺陷。
- **学科工作区知识块**。学科工作区已覆盖详情刷新、草稿保留、重复创建防护和知识块版本冲突。PC SQLite 回归覆盖删除前版本复核和拒绝回执后的本地收敛。本轮 Tauri 普通知识块创建、编辑与搜索已获用户确认；双设备同步及冲突恢复仍待验收。现有冲突恰逢全量快照重置时，若云端删除只随快照到达，客户端可能暂时无法在详情确认该删除，仍保留本机内容。
- **排期（P1）**：连续拖动与基线映射有修复/定向记录。11-14 桌面试测发现连续换位可能因同一时刻的不同写法（`.000Z` 与 `Z`）误报来源变化，前一笔回执在排期计算后更新版本时也会误报其他窗口改期。现按实际时刻比较，并在事务内复核排期计算字段，字段一致时采用当前版本。已有普通创建或更新的任务在与排期队列合并前同步核对队列与本地基线，定向测试覆盖拒绝时保留草稿和原命令、结算后可重试。
- **原生拖放与同步验收（P1）**：隔离 Chromium 已复现并验证日视图行间空隙接收放置事件及卡片主体落回原时段的提示。桌面另有未来空槽显示禁止放置的反馈，当时数据库任务均可排期且无未结算命令。重开后捕获到一次从空槽选中文字后拖向卡片、没有任务拖放数据的事件，日视图与周视图已禁用排期区域的文字选取。此前整页出现禁止符号仍待采集原生拖放事件。关闭需复测真实 Tauri 连续换位、未结算取消后重排、拒绝恢复与断网重启，以及 PostgreSQL 多设备排期。取消协调的关闭条件见 [PC 交接归档](../archive/design-and-plans/plans/learning/2026-11-03-pc-review-unschedule-handoff.md)。
- **排期分支 Server 全量（11-14）**：执行 889 项，其中 2 项既有断言失败、47 项报错、5 项跳过。报错涉及 PostgreSQL、MinIO 和 TLS 测试环境，以及一项定向复测通过的资料版本冲突。测试日志见 `D:/Temp/auralis-timeline-refactor-20261114/`。
- **复习（P1，待核实现场）**：数据库对象误传与重复读等待已有修复；审计时间精度导致的既有冻结回执恢复仍须按完整血缘处理，不能直接采用云端状态。实施与恢复约束（见[PC 交接归档](../archive/design-and-plans/plans/learning/2026-11-03-pc-review-unschedule-handoff.md)）：仅对 `createdAt/updatedAt` 接受数据库微秒精度等价比较，且仅对 `status=conflict && prepared=false` 的 FIFO 队首在核对完整 protocolVersion=2 血缘与原子 CAS 条件后恢复为 `pending`；`prepared=true` 或已派发命令不得自动解锁。关闭需真实数据规模的加载/同步耗时和回执恢复记录。
- **学科复习提交与历史一致性（11-13）**。活动轮次内已提供失败恢复入口。本地事务拒绝过期版本的请求，服务端使用同一快照读取复习历史。真实 Tauri 的卡片恢复与 PostgreSQL 双设备并发待验收。
- **近期 UI（P2）**：首页搜索/任务反馈、重名提示、删除当前文件、Overview 生成与停止、解析中心、主题/窄窗、弹窗焦点、任务计时及学科图标尚未形成统一 GUI 验收。关闭需指定场景的浏览器/Tauri 证据；样式自动断言不能代替视觉验收。
- **注册前校验与构建体积（P2，待核实）**：旧记录中的前端预校验缺口、大 chunk 警告保留待核实，先查现行表单与新构建输出，不能沿用旧 bundle 文件名和体积实施优化。

### PC 文件、OCR、资产与安装

- **资料导入与处理（11-15）**。后台索引队列在隔离 H2 双账号回归中可处理已删除学科遗留的任务。早先已收到拒绝回执的资料登记需要手动重新登记。前三项修复后的 PC 全量回归 871/873，统计固定日期与 SearchPalette 断言两项失败均已在基线复现。资料库状态已按当前版本核对，定向测试覆盖提交、索引、失败与就绪回包的徽标变化。本轮 Tauri 普通导入与预览已获用户确认；MinIO 异常与跨设备导入走查待进行。
- **处理链（P1）**：本轮 PDF、DOCX、PPTX 与扫描 PDF/OCR 导入及预览样本已获用户确认。DOC/PPT、OCR 页级进度/空页、断网续传、revision 替换、跨设备接手、OCR 中删除及异常 complete/indexing 的最终 UI 收敛仍需端到端验收。11-13 删除切换的定向通过没有关闭这些场景。
- **密钥和隐私（P1，用户 12-21 确认暂缓）**：12-17 第 6 层审计复核确认该项仍未实现，12-21 用户确认当前已有「重置本地数据」兜底故暂不优先处理：`src/api/e2ee.ts` `isEnabled()`/`initialize()` 仍吞掉 keyring 异常并返回 `false`，`src-tauri/src/crypto.rs` 仍将损坏条目折叠为 `Ok(false)`，文档 `runtime.ts` `ensureEncryptionReady()` 仍以 `payloadCacheId`/`payloadReceipt` 阻止缺失密钥时的初始化；[10-10 批准的恢复方案](../archive/design-and-plans/design/frontend/2026-09-04-pc-document-encryption-recovery-design.md)尚未实现。已批准的实施与关闭约束：仅当 OS keyring 明确确认原密钥条目不存在时才自动初始化新密钥（访问被拒或凭据库异常必须原样报错，禁止当作缺失或轮换密钥，须修正 `e2ee.isEnabled()` 吞异常行为）；安全废弃受影响任务的旧加密 cache、`payloadReceipt` 与续传进度（覆盖失败重试保留 receipt 及 `READY` 清理残留场景，禁止按终态阶段白名单放行），随后从本地/受管原始文件重新处理并上传，原文件不可得时提示用户重新选择文件；不得生成新 key 冒充旧缓存恢复。需验证 Windows Credential Manager 跨 Entry 持久化，并检查临时文件、日志、剪贴板/accessibility 不泄漏正文、凭据或签名 URL。
- **预览（P1/P2）**。异常缓存回退和 PDF 错误后的当前文件重试已有定向覆盖。普通多格式预览已有本轮 Tauri 用户反馈；异常缓存回退仍需结合对象存储验收，大文件、分页、缩放、旋转、快速切换、窄栏与内存占用保留专项。
- **资料管理预览与星图**。定向回归覆盖学科分组与汇总分组的文件选择，以及 Source 同步删除后关闭预览。真实 Tauri 双设备同步待验收。
- **上传与 MinIO（P1/P2）**：真实直传、签名 URL、CORS、大小/hash 不符、对象不存在、超时/重复 complete、生产 bucket policy 和凭据仍需专项证据。
- **本地导出与恢复（P1）**。Local Asset 尚无完整备份、导出和恢复入口。关闭条件是明确产品导出范围并验证相应数据与原文件的恢复流程。
- **安装（P2）**：历史 MSI/bundle 验证与 Error 1925/1603 仅是当时记录；安装/升级/卸载、安装后离线 OCR 和数据保留尚未关闭，需有安装权限的 Windows x64 现场。

### Overview

- **质量与容量（P1）**：估算与提示均为启发式。已有样本出现限定条件遗漏（手册教师团队成员例外）、术语泛化、主题条目偏密和背景残留；长文多批流程仍受任务额度与期限限制。关闭需当前正式版本的带原文核对样本，不能以模型正常结束代替内容正确。
- **大纲编辑与总览同步（待真实验收）**：定向回归覆盖按当前修订编辑、保存期间继续输入、第 501 个文件同步及旧快照下的新修订待写。关闭需 Tauri 编辑交互和真实服务同步证据。
- **真实取消与归因（P1）**：代理缓冲/断开、远端计算取消、启动/联网/手动重试等触发归因、PC—Server—Provider 关联仍需真实链路。安全诊断必须继续脱敏。
- **跨实例协调（P1，待核实）**：旧 `P1-PC-Overview-Server-Deduplication` 是旧生成链的单实例证据；Markdown v2 下的同键并发/多副本成本与发布行为须重新按现行代码核对。没有多副本验收，不把旧实现结论直接移植到新链。
- **历史生命周期与 trace（P1/P2，待核实）**：旧 generation/checkpoint 表的保留清理与新生成路径分开核对；不得删除账本或用户数据。11-13 本轮没有重新验收后台清理、容量压力、断连收尾、日志保留或用户删除对本地诊断导出的处理。

### Chat、检索与 AI 安全

- **Chat 思考过程展示内容与跨端对齐调优（2026-11-19，代码与自动化已收口，真实 Provider/GUI 复测开放）**：针对早先思考过程泄漏内部工具名（如 `list_sources`、`chunk`、`read_source_overview`）、规则自述及跨端差异问题，2026-11-19 已在 `ChatAgentOrchestrator.SYSTEM_PROMPT` 与前后端两侧收敛思考表达、补充 `ChatToolPresentation` 中文工具名与安全 `label`（保留底层 Provider ASCII 协议名），并在 PC / Mobile / Tablet（含 `WorkspaceAiPanel`）全端对齐交叉过程时间轴、左侧绿勾样式、`13px` `#8C887F` 思考脱敏与列表悬挂缩进排版；经本轮唯一只读 Reviewer 核查发现的 1 个 `BLOCKER`（`toolTrace` 小写状态兼容性）与 7 个 `IMPORTANT` 项已全部修复并通过回归与构建（5 项 `OPTIONAL` 如死导出 `formatAiToolStatus`、卸载通知、`ol` 属性选择器、视口 resize 重测、既有文件旧 `any` 保持延后不乱改）。真实大模型生成效果、多端触控/桌面 GUI 与断流恢复联调仍待实测关闭。
- **真实恢复（P1）**：会话范围绑定、UNKNOWN 显式恢复、retry/cancel、迟到事件和已提交活动保留需真实 Provider/GUI 验收；恢复不等于退款，也不证明远端计算已停止。
- **Chat 断流恢复与入队拒绝（待真实验收）**。PC 断流误完成、恢复丢失重试身份和迟到历史覆盖已加入定向回归。题卡现行字段及旧会话只读有自动验证。Server 的 503 回归覆盖未派发结算、拒绝重放和已提交答案的保留。真实 Tauri、网络代理和 PostgreSQL 联调仍待验收。
- **来源总览与部署对应性（P1）**：`read_source_overview` 事务边界已有 PG 回归，缺失/失效/分页亦有定向证据；当日“未部署”不能推断今天仍旧版本。需核对当前镜像并回放原故障，确认正式结果有效性与范围边界。
- **输出与检索质量（P1）**：目录不是全文阅读；定向 search 与有界 evidence 不证明中文语义召回、停止无关检索或抗提示注入。空回复、展示组件选择、中文表达、题卡语义及正文伪 `render_*` 调用仍需带标签真实样例；历史单例成因不明不得写成普遍缺陷。
- **网络、安全和额度（P1）**：真实 DNS/证书/代理、429/5xx、断流/背压、期限、密钥轮换及日志采集/轮转仍需专项。模型/工具次数、Token/费用和重试账本各自约束；不以提高本机额度关闭预算/并发问题。
- **诊断保留（P2）**：本机 raw assistant capture 仅显式开启时写入，不能代表 HTTP 原始 wire；复现后关闭并按授权清理，私有正文不得扩散到公开接口或日志。
- **Suggestions（P1）**：源码 `SuggestionService` 仍为确定性模板且 citations 为空；真实 LLM/RAG 建议、引用正确性和人工质量验收未完成。

### Mobile、Tablet 与发布基础设施

- **Mobile / Tablet Tauri 2 Android 迁移收口（2026-11-26～27，代码、自动化与 MuMu 15 初验完成，物理真机与签名发行版仍开放）**：完成 `Auralis-Mobile` 从 Uni-app 原地重构至 Vue 3.5 + Vite 8 + Pinia 3 + vue-router 4 + Tauri 2（`com.auralis.mobile` 竖屏与 `com.auralis.hd` 横屏双独立包）；微信小程序与 Mobile H5 已退出发布范围，原 Uni-app 实现归档至 `D:\CodeBase\Archive\Auralis-Mobile-uniapp-20261127\` 与 Git 标签 `archive/mobile-uniapp-20261127`。迁移与后续视觉/触控修复（`6219ea8`～`3dc3285`）包含手机全宽适配、平板紧凑令牌与 `.is-tablet-target` 根类名重构（修复 `:global()` 编译截断页面根宽问题）、`touchFeedback.ts` 委托触控动效，以及切回原生 `1.0` 视口消除 Chromium 110 WebView 小于 `1.0` 分数级缩放文字模糊。最终代码（`3dc3285`）通过 `vue-tsc -b`、`check:r4-mobile`（138 文件）、`test:r4-mobile`（152/152）、`test:tablet`、`check-tablet-sidebar-transition.mjs`、双端 Vite 构建与 Debug/Release-unsigned APK 构建，并在 MuMu 15（Android 15）验证手机登录切换与平板首页/学科页清晰比例。**仍开放的发布前门禁**：① 物理 Android 手机与横屏平板多机型真实业务全流程（含大文档多指缩放滚动、软键盘、后台保活计时、弱网/SSE 断流、MinIO 真实签名上传及多设备并发同步）；② 正式发行版 Release Keystore 签名配置；③ 切换 HTTPS/WSS 后收口 `network_security_config.xml` 测试明文域名与服务端 CORS 白名单。
- **环境旧项（P2，待核实）**：涉及旧 Mobile localhost、页面未接 API、Sass/import 警告的历史登记（其中涉及微信/H5 专属表述已随退出发布范围失效），须针对现行 Tauri 2 runtime 与页面映射按需核实。
- **服务端收敛（P1）**：Source/job 事务与 revision/lease 栅栏有自动证据；真实进程崩溃、stale worker、长 Provider 请求、提交后 WebSocket、遗漏事件重连和跨设备最终状态仍需场景验收。
- **定时清理（P1）**：SyncRetentionService 事务错误有修复回归；至少一次生产形态 scheduled run 日志无相应异常的证据仍待核实。
- **发布（P1/P2）**：生产迁移/恢复、PostgreSQL/MinIO 异常、监控告警、CI 覆盖及正式备份恢复演练未由本机健康检查关闭。旧“没有 CI”表述先按仓库实际重新核对；生产 secret 与部署行为不在文档整理中更改。

## 原风险 ID 归并索引

旧 ID 不因归并而丢失。表内“待核实”指需要针对现行代码/环境判断，仍保留在待办范围；“历史已关闭”只继承原文的明确关闭记录，不意味着所有外部验收完成。原文位置按同名 ID 在[整理前记录](../archive/snapshots/maintenance-2026-11-13/IssuesAndReview.md)检索。

| 原 ID | 本页归属与状态 |
| --- | --- |
| `P1-Asset-Verification` | PC 文件、OCR、资产与安装：MinIO 异常与生产配置开放 |
| `P1-Auth-Guard` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-Backend-Contract-Cutover` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-Backend-Docker-Gate` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Device-Identifier-Contract-Cutover` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-Mobile-Platform-Validation` | Mobile、Tablet 与发布基础设施：接入/平台验收开放或待核实 |
| `P1-OpenAPI-Mobile-Schema-Lock` | 历史已明确关闭；后续契约/真实设备验收仍独立跟踪 |
| `P1-OpenAPI-PC-Schema-Stale` | 历史已明确关闭；后续契约/真实设备验收仍独立跟踪 |
| `P1-PC-AI-Reading-Flow` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P1-PC-AI-Recovery-Validation` | Chat、检索与 AI 安全：真实 Provider/客户端验收开放 |
| `P1-PC-Document-Real-Processing-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P1-PC-FilePreview-GUI-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P1-PC-Local-Repository-Cutover` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-PC-OCR-GUI-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P1-PC-OCR-Privacy-Observation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P1-PC-Overview-Server-Deduplication` | Overview：真实链路/跨实例等边界，开放或待核实现行对应 |
| `P1-PC-Overview-Tauri-Provider-Attribution` | Overview：真实链路/跨实例等边界，开放或待核实现行对应 |
| `P1-PC-Overview-Timeout-Mismatch` | Overview：真实链路/跨实例等边界，开放或待核实现行对应 |
| `P1-PC-Source-Convergence-External-Validation` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-PC-Task-Scheduling-Atomicity` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-PC-Task15-External-Validation` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-PC-Task16-External-Validation` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Phase5-External-Infra` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Phase5-Ingestion-Fencing` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Phase5-Provider-Security` | Chat、检索与 AI 安全：真实 Provider/客户端验收开放 |
| `P1-Phase5-Suggestion-Quality` | Chat、检索与 AI 安全：Suggestions，开放 |
| `P1-Server-Scheduled-Retention-Transaction` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Server-Task14-External-Validation` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P1-Subject-Color-Contract-Cutover` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P1-Sync-Cursor-Concurrency` | 历史已明确关闭；后续契约/真实设备验收仍独立跟踪 |
| `P1-Sync-Snapshot-Tombstone` | 历史已明确关闭；后续契约/真实设备验收仍独立跟踪 |
| `P1-Test-Coverage` | 本轮 PC/Server 自动化通过；其他端及各领域真实验收仍开放 |
| `P2-Infra-Readiness` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P2-Migration-Strategy` | Mobile、Tablet 与发布基础设施：运行/收敛/发布验收开放；旧环境原因待核实 |
| `P2-Mobile-BaseUrl` | Mobile、Tablet 与发布基础设施：接入/平台验收开放或待核实 |
| `P2-Mobile-Build-Warning` | Mobile、Tablet 与发布基础设施：接入/平台验收开放或待核实 |
| `P2-Mobile-Contract` | Mobile、Tablet 与发布基础设施：接入/平台验收开放或待核实 |
| `P2-PC-Asset-Upload-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P2-PC-Auth-Validation-UX` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-PC-Bundle-Size` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-PC-Document-Processing-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P2-PC-File-Viewer-Validation` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P2-PC-Frontend-Refactor-Validation` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-PC-Modal-Consistency` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-PC-Subject-Icon-Validation` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-PC-Tauri-MSI-Bundle` | PC 文件、OCR、资产与安装：现场验收开放 |
| `P2-PC-Workspace-Prototype-Validation` | PC 数据、登录、排期与复习：验收开放；旧实现描述待核实 |
| `P2-Phase5-Stream-Granularity` | Chat、检索与 AI 安全：真实 Provider/客户端验收开放 |
| `P2-Tablet-Validation` | Mobile、Tablet 与发布基础设施：接入/平台验收开放或待核实 |

## 已替代记录与维护边界

源码已确认 Overview 使用 Markdown v2 与分批 Pipeline，旧 adaptive 类和 ChatStreamParser 已不在当前生产树。旧 INDEX/ROUTE/WRITER 修复、JSON 尾缀修复、marker/NDJSON parser 等记录只保留在历史快照，不继续列为现行算法待办；用户数据、保留期清理和外部验收仍按上方开放项跟踪。

本轮未重新批准任何历史删除、部署或凭据操作。已关闭的视觉/类型/事务修复从逐日流水移到历史记录，不借整理扩大修复范围。新增问题需给出源码或现场证据、影响、动作和关闭条件；关闭时记录实际验证并在当前清单明确更新，不用“构建成功”替代业务验收。

## 手机后端接入专项边界（2026-11-16）

- **已修复：上传补算哈希后的幂等重放**。`AssetService.verifyImmutableMetadata` 不再把缺省 SHA 与补算后的持久值冲突；显式 SHA 和其他元信息仍严格比较。`AssetShaBackfillTests` 覆盖同一 READY 返回及失败重试不降低校验，自动验证见 Status；真实手机上传/PC 接手待联调。
- **已修复：用户级本地自然日趋势（接口已于 2026-12-01 下线）**。`GET /api/stats/weekly` 曾支持可选 IANA `timeZone`；自 2026-12-01 统一同步重构后 `/api/stats/*` 已全面下线，本地自然日趋势计算由端侧 `@auralis/local-core` `LocalQueryService` 承担（`Auralis-Mobile` 待后续重构接入）。
- **已修复：资料接收与读取占用数据库事务**。Asset HEAD、流式 SHA 补算、解析接收及读取已移出事务；短事务复核账号、状态与修订。解析清理先作废过期上传，再在锁外删除载荷。自动测试覆盖锁外读取、迟到失败、注销、资料删除/修订变化和清理竞争。真实慢网及手机上传后由 PC 接手的业务验收仍待进行。
