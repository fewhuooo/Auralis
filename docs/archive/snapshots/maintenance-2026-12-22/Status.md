> [!WARNING]
> 本文件是 2026-12-22 文档体系精简前的原文快照，仅供历史追溯，不作为现行实现、接口、配置或任务依据。

<!-- ORIGINAL WORKTREE CONTENT -->
# Auralis 当前状态

更新时间：2026-12-22

文档状态：现行状态快照

权威范围：当前实现摘要、最近验证边界、待验收事项与下一步

事实来源：当前源码、模块与契约文档，以及整理前现行记录中的带日期验证结果。

## 阅读口径

本页按模块维护结论，不逐次追加工作流水。下列验证均注明发生日期，自动检查、部署和业务验收仅按对应记录判断。源码、自动验证、运行环境和人工验收分别判断。

详细实现见[模块与契约入口](../README.md)，开放风险见[问题和审查](IssuesAndReview.md)。整理前的原始记录已完整保存到[历史快照](../archive/snapshots/maintenance-2026-11-13/Status.md)，仅供追溯当时命令和判断，不据此恢复旧实现或推断今天的运行状态。

## 模块状态

| 模块 | 当前实现摘要 | 验证与验收边界 |
| --- | --- | --- |
| PC | Vue/Tauri **纯桌面原生 SQLite 客户端**；`@auralis/local-core` schema **v18**（`SubjectReviewPane.vue` 已按 FSRS-6 重构并拆入 `components/subject/review/*`）；2026-12-09～17 在分支 `refactor/local-core-sync-runtime`（`0ae54aa8`～`8e1ba43e`）完成同步调度器、单轨会话运行时、深查并发/中止修复、旧版兼容清理与**自上而下第 1～6 层全量审计收敛**：① 第 1–2 层（`61fd81aa`～`1ab01e8d`）：路由通配兜底与离线连接投影优先级、防抖缩放同步最大化、全局模态框焦点/Esc/IME/防重入、`BackgroundParserHost`/`FilePreview`/解析中心/资产并发中断及孤儿清理、`SubjectWorkspace`/笔记/Chat/复习/统计异步世代围栏、Dashboard/Timeline/Pomodoro/SubjectHall/Profile/Login 加固与 3 个孤儿概览组件/时间线死代码移除；② 第 3 层 PC 服务与 Store（`d48df2d7`、`5ab5bef7`、`e471d371`）：Stores/`SubjectDeletionCoordinator`/弹窗 TDZ/任务规则/`smoothStreamBuffer` 加固，文档处理运行时、概览资格、解析中止与资产上传队列围栏，Markdown 外链/数学公式、`e2ee` 初始化、SSE 读取器清理与鉴权错误分级；③ 第 4 层 `@auralis/local-core`（`ee3f2c40`、`62c463ed`）：仓储结算与墓碑约束、会话冻结与 `disposeAndDrain` 排序、64 位游标数值序与投影事件快照隔离，同步调度器通道延迟/失败保留、概览作用域重启与事件时机、复习生命周期 `SUPERSEDED`/CAS 竞争防护、WS 重连/时钟容错、番茄钟恢复守卫及 10 个零调用死导出清理；④ 第 5 层 Tauri 原生层与 IPC（`6dc02f0c`、`45f35178`、`6a76c581`、`3521fda6`）：`import_local_asset_bytes` 改为 Raw Binary 帧 IPC、`OsRng` 随机隔离/暂存后缀与清理、`try_lock_shared` 共享读锁+单次哈希读取、无主密钥缓存删除与启动尽最大努力暂存清理、共享 `reqwest::Client`（30s `connect_timeout`）与派生载荷/上传上限、主密钥合法性校验与零化擦除（零堆 `Vec<u8>` 残留拷贝）、OCR sidecar 退出栅栏/Windows 临时目录容错/超时不 3 次重试与健康后重置重启预算/Job Tree 先终止再释放/`stdout`+`stderr` 有界读取/协议版本与页身份校验、`RunEvent::Exit` 全资源关闭以及 `AppHeader.vue` 双击最大化冲突修复；⑤ 第 6 层 Python OCR Sidecar、打包/脚本与入口/鉴权/工具/测试收敛（`380b1d6c`、`6f40e5ad`、`38d925aa`、`8e1ba43e`）：`ocr-sidecar` 改为二进制 `stdin.buffer` UTF-8 帧解码+64 KiB 限制、`os.dup2` 重定向 fd 1 防 C/C++ stdout 污染、响应按 ASCII 线编码 (`ensure_ascii=True, allow_nan=False`) 计字节、保留错误帧真实 `(taskId, pageNumber)`、统一 `taskId` 去首尾空白/32 位页码/有限数与孤立代理拒绝、`engine.py` 像素/尺寸上限与动态字典绑定、捕获 Windows 闭管 `OSError(EINVAL)` 退出 0、PyInstaller `X utf8` 选项与移除重复内嵌模型（构建产物自 121.5 MB 降至 98.15 MB）、`tauri.conf.json` 最小资源打包及 `build-ocr-sidecar.ps1`/`verify-ocr-bundle.mjs` 加固；前端 `runtime.ts` 改用 `sha256Bytes` 兼容非安全局域网 HTTP、`DesktopDatabaseStartup.vue` 增加库后挂载失败自愈/重试态与防重入、`routePreload.ts` 阻断无 `sessionStorage` 死循环重载、`filePreview.ts`/`chatProcessFormat.ts`/`documentProcessingStatus.ts`/`ocrDiagnostics.ts` 补齐 `Object.hasOwn` 原型链防线与 i18n、`authGuard.ts`/`deviceIdentity.ts`/`AppSidebar.vue` 加固、`vite.config.ts` `strictPort: true`+精确 `/^jszip$/`、`tsconfig.node.json` 开启 `strict: true`、移除 `outlineIdentity.ts` 等死代码，并重写 2 个失败独立正则测试且将 `scripts/` 全部 75 个测试文件统一纳入 `test:r4-pc` 与扩展 `check:r4-pc` 至 219 文件；⑥ 2026-12-21 加固收敛（`ae9ff4e7`、`b45fc630`、`409efd83`）：离线自托管 `@fontsource-variable`（`dm-sans`/`inter`/`fira-code`）并启用严格 Tauri `csp`（`check-r4-pc.mjs` 新增 CSS/Google Fonts 守卫、`r4-window-boundary.test.mjs` 增补 CSP 结构断言）；Rust 端新增按数据目录 `auralis.instance.lock`/`meta` 单实例锁与旧窗口 PID/HWND 聚焦（`single_instance.rs`）及动态 Windows 系统代理 HTTP 客户端（`http_client.rs`，`reqwest` 特性收口为 `["rustls"]` 并零新增 crate，支持环境变量优先、WinINet `http=...;https=...`、`<local>`/CIDR/多段 IPv4 通配符绕过与回环防循环）；⑦ 2026-12-21 在分支 `refactor/pc-page-decoupling`（`6fd40eda..d408c1ea`）完成非 AI 页面层解耦与共享收口：统一非模态 Escape/IME 守卫与浮层层级、认证调用收口 `useAuthStore`、抽离共享 `useZenTooltip`/`useFileRegistration`，并完成 `Profile`（`3,393→1,400`，AI 设置/额度/autoOverview 未拆）、`Dashboard`（`3,734→915`）、`Asset`（`3,822→846`）与 `SubjectWorkspace`（`8,302→5,706`，AI Chat/Overview/Notes-AI 桥接未拆）拆分、废弃非 AI 样式清理及 `Asset` Escape IME 守卫与 `AssetActionModals` Teleport 全局文字语义变量补齐；⑧ P1 E2EE/Keyring 缺失密钥恢复（用户已有重置兜底暂缓）、`#3` Overview File 批量接口与 P2 参数边界（记录待办）、远程 `Dockerfile`/MSI 走查及 `Auralis-Mobile` Stage 3 适配仍延后 | 12-22 基于 `a040bda9` 通过 PC `npm run type-check`（`vue-tsc -b`）、`npm run check:r4-pc`（**272** 个生产文件，0 违规）、统一 `npm run test:r4-pc`（**1159/1159**，0 失败/0 跳过）与 `npx vite build`（`8.19s`，`47/47` renderer assets）；根仓 `scripts/r4-ai-usage-guard-ui.test.mjs`（**8/8**）维持 `22b0b619` 结果未改；Rust `cargo check --tests && cargo test`（**124/124**，0 警告/0 失败/0 忽略）维持 `409efd83` 基线未改；OCR Python `python -m unittest discover -s tests -v`（**18/18**）与 `auralis-ocr-x86_64-pc-windows-msvc.exe`（`98.15 MB`）冒烟维持 12-17（`8e1ba43e`）结果未改；同日 `ae9ff4e7` 前已完成 PG17.11 `V1–V54`/MinIO 新数据卷重建与 `ef92cf67d682` 后端下 `Gnasche` 全流程实机走查；FSRS-6 重构分支（`refactor/review-fsrs6-redesign`）已完成离线重建 `auralis-backend` 容器（`4d36eefb2262`，含 `a8e0c36b`，`readiness: UP`）与最新前后端单机桌面端实测通过（双端 0 `ERROR`），并已 `--ff-only` 合入本地 `main`；真实双设备并发冲突采用实测仍开放；`Auralis-Mobile` 维持前序 `388e9a4a`（**153/153**，因 `V55` schema 同步存在既定滞后类型错误） |
| Overview | Markdown v2：CLEAN → OUTLINE → SUMMARY；超容量自动分批；文件和学科直接入口支持三种模式，正式保存保留 CAS/来源修订校验 | 11-13 有定向回归、真实文件生成及学科桌面保存回读记录；持久后台作业按用户要求退役；复杂材料质量和完整桌面走查仍开放 |
| Chat | 原生工具与公开 parts；会话读取范围绑定、Catalog/定向检索、来源总览读取、UNKNOWN 显式恢复、12 轮/20 次工具上限；2026-11-19 新增 `ChatToolPresentation` 在 `tool.*`/SSE 与 `toolTrace` 输出中文工具名与安全摘要 `label` 并收敛思考提示词，全端统一交叉时间轴与排版规范 | 11-19 Server 定向 8 个测试类（`ChatAgentProtocolPublicationTests` 等）Maven 测试通过；11-20 `auralis-backend` 容器已重建并 `healthy`；真实登录态下 Provider 流式重放、取消/断流真实链路仍待验收 |
| Server 核心 | 2026-12-01～04 完成统一同步账本重构、PG17 并发加固、跨模块 SQL/JPQL 解耦、逐页/A 组后端硬化（`c333fd1`..`c518b412`）与 `V54` Clean-Break 移除 `relation` 模块及 `KnowledgeBlock.colorOverride`（`678b3f0a`）；12-07 在 `d445282a` 修正 `OverviewIdentityPostgresIntegrationTests` 以适配 `V54` 并合入 `refactor/unified-sync-and-sqlite`（`29fd4e35`）：消除 GET 写锁与 N+1；新增 Flyway `V49`～`V54`；下线 `StatsController`、`Subject`/`Task`/`Note`/`Relation` REST 与 `relation` 领域模块、`GET /api/reviews/states`、`GET /api/reviews/queue` 与整库 `/api/sync/snapshot` | 12-07 合入 `refactor/unified-sync-and-sqlite`（`29fd4e35`，`Auralis-Server/src` 自 `d445282a` 后未再改动）后完整通过 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\test-server.ps1`（PG 17.11 + MinIO + PgVector + SlowDrip + 全量并发：**Tests run: 932, Failures: 0, Errors: 0, Skipped: 0**，耗时 `04:08 min`）；另 `deedc2d3` 通过 `scripts/check-openapi.ps1`（**18/18**，Found 28 JPA repository interfaces，OpenAPI 与双端 `schema.ts` 零残留漂移）；Docker Compose Clean-Break 新库（`V1–V54` PG17）与离线重打包 `auralis-backend:local-dev` 已拉起（`readiness: UP`） |
| Mobile / Tablet | Vue 3.5 + Vite 8 + Pinia 3 + vue-router 4 + Tauri 2 双目标 Android 原生客户端（竖屏手机 **Auralis** `com.auralis.mobile` 7 路由 + 横屏平板 **Auralis HD** `com.auralis.hd` 8 路由）；2026-12-04 随 `V54` 清理 `RELATION` 同步映射与知识块选色/`color` 字段（`2ad2514d`）；12-07 在 `d445282a` 补齐 `toServerMutation` 严格状态校验 | 12-07 基于 `deedc2d3`（Mobile 源码在 `d445282a` 后未改）通过 `check:r4-mobile`（138 个生产文件）、`test:r4-mobile`（**153/153**）与 `test:tablet`；`npm run type-check` 仅剩既有 `P1-Mobile-Unified-Sync-Lag` 接口滞后错误，**0 项由本次加固或移除 `RELATION`/`color` 引入的类型错误**；Mobile/Tablet 统一同步流适配与真机验收仍开放 |
| 基础设施 | Compose 使用 PostgreSQL/pgvector、MinIO、backend；PC 已停止作为生产浏览器目标，仅保留 Tauri 桌面运行时 | 12-07 Docker Desktop 运行中：`auralis` Compose 栈已按 `V54`/`v17` Clean-Break 清空旧卷重建（`auralis-db` PG17、`auralis-minio`、`auralis-backend:local-dev` 均 `healthy`）；桌面端 `< v17` 旧库已备份后初始化全新 `v17` `auralis.db`；因本机直连 `docker.io` 解析 `dockerfile:1.7` 超时，后端容器以本机 JDK 21 编译 JAR 结合缓存运行时层离线重打包启动 |

## FSRS-6 复习系统 Clean-Break 重构（2026-12-21～22，`refactor/review-fsrs6-redesign`）

基于 `main`（`3cfcadd3`）完成前后端全栈 FSRS-6 复习系统重构、双模式 Zen UI 定型与两轮只读 Reviewer 收口（保留 `KnowledgeBlock`、`Subject`、`Source`、`Task`、`Note` 数据结构与 Core Sync 不变；未修改 `Auralis-Mobile` 业务代码、`components.d.ts` 与 `RoadmapAndGates.md`，已 `--ff-only` 合入本地 `main`，暂未推送远端）：
1. **分步本地提交**：
   - `793b2b79`（Phase 1 Server）：全局 `ObjectMapper` 移至 `shared/config/JacksonConfiguration.java`；新增 `V55__fsrs_review_redesign.sql` 重建 `review_subject_settings`/`review_states`/`review_events`；实现 `Fsrs6Scheduler`（官方 21 权重 + 同日短期公式 + Cepeda `courseEndDate` 间隔上限 + `round6`）、`ReviewService`、`ReviewController`（4 个新路由）。
   - `e88e0093`（Phase 2 OpenAPI & SDK）：重生成 `docs/contracts/openapi/auralis-openapi.json` 及双端 `generated/schema.ts`。
   - `82d6b341`（Phase 3 `@auralis/local-core` v18）：`LOCAL_CORE_SCHEMA_VERSION = 18`；新增 `fsrs6.ts`，重写 `reviewRepository.ts`、`localReviewService.ts`、`reviewSyncService.ts`、`queryService.ts`。
   - `a33b596d`（Phase 4 PC 集成）：替换 `reviewLifecycleEngine.ts` 为 `fsrs6.ts`，重写精简 `useReviewStore.ts`，适配 `useReviewApi.ts`/`reviewSyncService.ts`/`useStatsStore.ts`/`useSyncStore.ts`/`SubjectCreateModal.vue`（可选结课日期）/`SubjectHall/index.vue`（结课/恢复学习按钮与提醒静音）/`SubjectWorkspace/index.vue`。
   - `c15534b1`（Phase 5 复习视图与测试）：拆分为 `components/subject/review/`（`reviewMessages.ts`、`useReviewSession.ts`、`ReviewDashboard.vue`、`ReviewSessionView.vue`、`ReviewSessionSummary.vue`）与薄编排 `SubjectReviewPane.vue`。
   - `242290c8`（首轮 Reviewer 收口）：修复 6 项 `IMPORTANT` 同步竞态与统计问题并补齐回归测试。
   - `ee862946..6c3d91e2`（UI 收敛与精简）：收敛为严格 2 模式（`计划复习` / `自由自测`）、消除外框顶部白条断层、重构为温润画布双栏闪卡台、柔和化结课按钮，移除里程碑提示条、顶栏 `不再复习`/`重学此卡` 与评分间隔副文案，定型莫兰迪无边框单行四色评分按钮。
   - `a8e0c36b`（二轮 Reviewer 服务端收口）：`ReviewService.changes()` 启用 `Isolation.REPEATABLE_READ` 快照隔离；修正 `updateSubjectSettings()` 先行锁后申请 `sync_seq` 锁序并补测试。
   - `a040bda9`（二轮 Reviewer 本地核与 PC 收口）：修复在线撤销被自身回传 `pullChanges` 清零 `last_client_event_id`、推送循环复活已撤销 `pending` 意图、`pullChanges` 陈旧 `activeTargets` 快照、`adoptCloudBlockState` 离线吞错且绕过 `SyncCoordinator`、跨学科移动删旧学科误删进度、`getDashboardSummary` 漏传时区、`pending` 撤销未重置 `review_sync_seq`、`SubjectHall` 编辑结课日回退与 `SubjectReviewPane` 切科 `isSubmitting` 围栏；清理零引用 `src/services/fsrs6.ts`、`currentPreviews` 与 4 个未用 CSS 变量，并新增 5 项行为回归测试。
2. **四级验证状态严格分离**：
   - **Server 自动验证**：全量 `793b2b79` PG17+MinIO **931/931**（0 失败/0 跳过）；`a8e0c36b` 定向 PG17 测试（`ReviewServiceTests`、`Fsrs6SchedulerTests`、`ReviewControllerTests`、`SyncExtensionAndLockOrderTests`、`SubjectLockCoordinatorPostgresIntegrationTests`）**18/18** 通过。
   - **OpenAPI 契约（`e88e0093`）**：`scripts\export-openapi.ps1`（`OpenApiArtifactTests` **18/18**）与 `fc /b` 双端 `schema.ts` 字节一致检查通过。
   - **PC 类型、静态、测试与构建（`a040bda9`）**：`npm run type-check`（`vue-tsc -b`）通过；`npm run check:r4-pc`（**272** 生产文件）通过；`npm run test:r4-pc`（**1159/1159**，0 失败/0 跳过）通过；`npx vite build`（`8.19s`，`47/47` renderer assets）通过；`git diff --check` 通过。
   - **真实运行环境 / GUI 验收**：2026-12-22 本机 JDK 21 重打包最新后端（含 `a8e0c36b`），基于 `auralis-backend:runtime-base` 离线重建 `auralis-backend` 容器（`4d36eefb2262`，保留 PG17 `V55` / MinIO 数据卷，`readiness: UP`，Flyway `V55` 校验通过，0 `ERROR`），拉起 `Auralis-PC`（`tauri dev` + OCR 预热 `ok=true`），已由用户完成最新前后端单机桌面端实测通过（双端 0 `ERROR` 与体验问题；此前亦已用本地 TS 调度器重放数据库真实 3 次评分记录确认与服务端数值比特级一致）；真实双设备并发同步与冲突采用实测仍保持开放（已有节点级回归覆盖）。

## PC 页面层非 AI 解耦重构（2026-12-21，`refactor/pc-page-decoupling`）

在用户确认「AI 功能暂不拆分」边界后，基于 `f184735a` 分 7 个本地原子提交完成 PC 非 AI 页面层解耦与复检收口（未修改 `components.d.ts`、`SubjectReviewPane.vue`、`.env`、`Auralis-Server`、`Auralis-Mobile` 或 AI Chat/Overview/BYOK 逻辑）：
1. **分步本地提交（基于 `f184735a`）**：
   - `6fd40eda`：为 6 处非模态 `Escape` 处理器补齐 IME/`hasOpenModals()`/`hasVisibleExternalOverlay()` 守卫，归一化 `Asset` `.ctx-menu` `z-index: var(--z-index-dropdown, 1000)` 并移除 `TimelineEventPopover` 硬编码 `z-index: 2700 !important`，在 `useAuthStore` 新增 7 个薄转发方法并移除 `Profile`/`Login` 对 `useAuthApi` 的直接调用。
   - `112814b3`：抽离跨页面共享组合式 `src/composables/useZenTooltip.ts` 与 `src/composables/useFileRegistration.ts`，并扩展 `check-r4-pc.mjs` 扫描 `src/composables/`。
   - `f3376ff0`（Phase 1 `Profile`）：入口 `3,393 -> 1,400` 行（`-58.7%`）；抽离 `profileErrors.ts`、`profileShared.css`（`:where(.profile-studio)`）、`useProfileStats.ts`、`useProfileAvatar.ts` 及 4 个私有子组件，完整保留 BYOK AI 设置、`autoOverviewSetting` 与 AI 用量 Guard B。
   - `aac4b29e`（Phase 2 `Dashboard`）：入口 `3,734 -> 915` 行（`-75.5%`）；抽离 `dashboardShared.css`、`dashboardFormatters.ts`、4 个局部组合式与 5 个私有子组件，升级 `r4-dashboard-launchpad.test.mjs`/`r4-dashboard-timeline.test.mjs` 沙盒以 `loadLocalModule` 驱动真实拆分模块。
   - `8a005ef1`（Phase 3 `Asset`）：入口 `3,822 -> 846` 行（`-77.9%`）；抽离 `assetTypes.ts`、`assetFormatters.ts`、`assetShared.css`、4 个局部组合式与 7 个私有子组件，升级 `r4-asset-tasks.test.mjs` 为 `compileScript` + `runInNewContext` + `loadLocalModule`。
   - `22b0b619`（Phase 4 `SubjectWorkspace` 非 AI）：入口 `8,302 -> 5,706` 行（`-31.3%`）；抽离 `workspaceTime.ts`、`useWorkspacePaneResize.ts`、`useWorkspaceTaskCreation.ts`、`useWorkspaceSelection.ts` 及 6 个私有子组件（Tier-2 抽屉、中栏头、文件预览面板、知识块视图、空态引导、选区气泡），清理 2,066 行已迁移与已验证废弃非 AI CSS，完整保留 AI Chat、Overview 运行时、Notes-AI 桥接与 `SubjectReviewPane.vue`。
   - `d408c1ea`（复检收口补丁）：补齐 `Asset` 非模态 `Escape` 的 IME 组合态守卫（`isComposing || keyCode === 229`），将 `AssetActionModals.vue` Teleport 槽内 `.dialog-label` / `.delete-confirm-copy` 改为全局语义变量 `--text-muted` / `--text-primary`（带回退色），并在 `r4-asset-tasks.test.mjs` 增补两条行为回归断言。
2. **四级验证状态严格分离**：
   - **类型检查、静态检查与构建（`d408c1ea`）**：PC `npm run type-check`（`vue-tsc -b`）退出码 `0`；`npm run check:r4-pc` 扫描 **268** 个生产文件通过；`npx vite build` 通过（`7.19s`，`47/47` renderer assets）。
   - **自动化测试（`d408c1ea`）**：`npm run test:r4-pc` **1262/1262** 通过（0 失败/0 跳过）；`git diff --check` 干净。根仓 `node --test scripts/r4-ai-usage-guard-ui.test.mjs`（**8/8**）维持 `22b0b619` 结果未改。
   - **单一只读 Reviewer（`f184735a..22b0b619`）**：**0 BLOCKER / 0 IMPORTANT / 4 OPTIONAL**（① `Asset/index.vue:759` Escape 处理器未检 IME 组合态与 ② `AssetActionModals.vue:138,170` 弹窗槽内两处引用局部 `--asset-*` 变量均已于 `d408c1ea` 闭环；③ 4 个子组件输入由原生 `v-model` 改为 `:value`+`@input`；④ `Dashboard/index.vue:485-488` 与 `Asset/index.vue:799-800` 为兼容既有单测夹具保留 `void` 解构绑定；剩余 2 项按 `AGENTS.md §6` 登记不改）。
   - **实机冒烟与未覆盖边界**：用户已于 `22b0b619` 完成约 `4m21s` `tauri dev` 桌面端实机冒烟（进程退出码 `0`、OCR sidecar 预热成功、`auralis-backend` 0 ERROR/4xx/5xx，未发现明显回归）；暗色主题、窄窗断点、拖放、中文输入法及 `d408c1ea` 补丁后的逐项 GUI 细测仍待点验。

## PC 与 `@auralis/local-core` 同步调度与会话运行时重构（2026-12-09，`refactor/local-core-sync-runtime`）

1. **分步本地提交（基于 `9a000cb6`）**：
   - `0ae54aa8`（Stage 0）：对齐 `@auralis/local-core` 类型定义，修复 PC 端登出/对账并发竞态并更新单实例服务约束文档。
   - `c7283f84`（Stage 1A）：将共享基础工具、同步端口、`LocalRepository`、`syncSnapshot` / `syncCycle` 与 `pomodoroSessionRuntime` / `focusSessionRepository` / `FocusSessionSyncService` 抽离至 `packages/local-core/src/`，PC 原路径保留薄包装。
   - `0d59ee93`（Stage 1B）：将 `Review`（生命周期引擎、仓储、本地服务、同步服务）、`Overview`（类型、仓储、结果同步服务）与 `CoreRealtimeController` 纯引擎抽离至 `packages/local-core/src/`，`ApiProblemError` 迁入共享协议层。
   - `3a1823d2`（Stage 2）：新增 `FreezableSqlDatabase`、`UserSessionRuntime` / `SessionRuntimeManager`（含 `beforeFreeze` 番茄钟登出归档钩子）与 5 通道 `SyncCoordinator`（精准通道触发、依赖升级、`Core` 级联、双层错误隔离及 `DocumentProcessingRuntime` 选择性唤醒）；改由 PC 各 Store / `realtimeController` / `Profile` 接入精准触发。
   - `c1448460`（Reviewer 修复收口）：关闭唯一只读 Reviewer 发现的全部 4 BLOCKER 与 4 IMPORTANT（`resetOfflineData` 同会话激活屏障、`LocalAssetRepository`/`LocalParsedDocumentRepository` 跨 wrapper 按归属串行化、同账号 `s1 -> s2` 队列/总览衔接隔离、`authStore.setSession` 原子切换、`SyncCoordinator` 后台 `assetWork` 排空与手动非 Core 失败传播、Axios `AbortSignal` 链路贯通及 13 项行为回归补强）。
   - `b98b1bf6`（实网联调缺陷修复）：修复真实后端双设备联调场景 2 暴露的 `SyncCoordinator` 过期去抖定时器未取消及 `dirtyChannels` 为空时被定时回调误扩成 5 通道全量同步的缺陷，并补充行为回归测试第 14 项。
   - `79e6e141`（路线 B `#8` 共享包形式化与 PC Schema 拆分）：在 `Auralis-PC/package.json` 新增 `"@auralis/local-core": "file:../packages/local-core"` 本地依赖并将 `localCore.ts` 对接包导入，同时把 5 张 PC 专属本机扩展表拆回 `Auralis-PC/src/services/localSchema.ts`（保持核心 `LOCAL_CORE_SCHEMA_SQL` 纯净 18 表）。
   - `aa0d8d07`（路线 B `#4` 同步服务层报错诚实透传）：改造 `FocusSessionSyncService`（`lastError`）、`CoreOverviewResultsSyncService`（`OverviewReconcileResult.firstTransportError` + `isOfflineTransportFailure` 回退）与 `CoreReviewSyncService`（`transportError`），消除静默吞错误报「已同步」。
   - `c98feeca`（路线 B `#1` + `#5` 单轨会话仓储与单向 Focus 同步）：由 `useAuthStore` 按登录态同步激活 `PcSessionRuntime` 并由 `useSyncStore` 复用，将 `localDb.ts` 全套 `get*Repository` 与新 `getScopedSqlDatabase` 收口到活跃 `PcSessionRuntime`（`beforeFreeze` 排空 `withLocalAssetLifecycleLock`，且 `LocalAssetService`/`LocalSourceDraftService` 缓存按仓储实例引用校验失效）；Focus 同步改由 `runtime.focusSyncService` 单向驱动并经 `'FOCUS'` 投影通知 `usePomodoroStore`。
   - `71fb4073`（路线 B `#2`、`#6`、`#9` 收口）：将 `runtime.ts`、`SubjectReviewPane.vue` 与 `useSourceStore.resumeDocumentProcessing` 全量触发收敛为显式通道；在 `useSourceStore`（`createFileSource`/`updateSourceFile`/`deleteSourceFile`）补齐 `getLocalAssetResetEpoch` 围栏；为 `DocumentProcessingRuntime` 补充 `sessionId` 围栏及非 reset 会话退出自动停机扩展；在 `useChatStore` 监听 `origin === 'reset'` 清空会话状态与本机映射并补齐行为回归测试。
   - `539e4e13`（Reviewer 修复收口）：修复 `localCore.ts` 值重导出仍走相对路径的遗漏，并抽离导出 `clearChatProtocolMappings` 供 `useSyncStore.resetOfflineData` 直接清理未挂载场景下的 `auralis.chat.protocol1.*` 本地键及补充回归校验。
   - `b814bf8f`（文档收口）：补充记录路线 B 单轨会话运行时与 `@auralis/local-core` 拆分状态与验证基线。
   - `70e29944`（`local-core` 同步调度器与投影等待加固）：在 `SyncCoordinator` 补充 `beforePass` 通道前等待、`recorded`/`offline` 失败分级、后台转手动 coalescing 延续与 mid-pass 离线转 `SyncOfflineError`、`core` 成功后复位 `reviewEscalatedInFlight`；在 `localProjectionEvents.ts` 新增异步可等待的 `publishProjectionChangeAndWait`。
   - `2c7f09e7`（PC 冻结围栏、所有权与并发收口）：在 `localDb.ts` 新增 `beginLocalDatabaseResetBarrier`、4 项 `*RepositoryForReset` 专用重置入口、`getScopedSqlDatabase` 跨账号/按 Pinia 冻结守卫及 `getOrCreateScopedRepo` 跨 `localDb.init()` 冻结延续；修复 `useAuthStore` 在 `resetOfflineData` 后对 `PcSessionRuntime` 的所有权及清理、`useSyncStore` `beforePass` 排空与 `'PENDING'` 概览提权、`usePomodoroStore` `FOCUS` 等待同步与 `resetOfflineData` 后通知恢复、移除 `flushPending`/`pullRemoteSessions`/`runCoreSyncWithAssetQueueWakeup`/`getSessionSqlDatabase`、WS 事件单路径去重以及 `DocumentProcessingRuntime` 仓后 `isCurrentStart()` 与 `try/finally` 清理钩子。
   - `4733c2b9`（审计回归测试补全）：在 `r4-sync-coordinator-runtime.test.mjs` 新增 5 组行为回归测试，覆盖 `localDb` 冻结围栏、Focus 投影等待与 `detached` 通知、`resetOfflineData` 所有权保持、`'PENDING'` 提权、WS 去重与文档运行时启动失败清理。
   - `3e541ab1`（Reviewer 复查修复收口）：在 `SyncCoordinator` 改以按通道 `manualRecordedErrors`/`manualOfflineChannels` 保留跨多轮 pass 中未重跑通道的 manual 失败并先校验 `requireCurrent()`，补充 2 组行为回归测试覆盖 unretried error 保留与后台 `core` 失败转手动恢复。
   - `67abb8be`（`local-core` 深查修复与旧兼容清理）：在 `LocalRepository` 复核学科删除被拒后的 `review_sync_seq` 重置（保留 `review_lifecycle_*`），在 `CoreOverviewResultsSyncService` 保持 429/401/`AuthenticationRequiredError` 为可重试 `PENDING`、游标跳过可预判跳过意向及 `resolveConflict` 触发 `forceFollowUp`，在 `LocalReviewService` 保留 `isPresenceMarker: true`，并在 `SyncCoordinator` 剔除无调度器兼容回退且修补 `runCore`/mid-pass 离线与 `assetWork` 孤立异常、`FreezableSqlDatabase` `init()` 后状态清理。
   - `6dd6d748`（PC 运行时、信号中止与顺序加固）：在 `App.vue` 补齐冷启动全 5 通道（含 `overview`、`focus`）；`useSyncStore.resetOfflineData` 先调用 `resetOverviewScopeLifecycle` 与 `stopForReset` 后再开重置屏障与重建激活，并补充 Source/Knowledge 重置清空与 Task/Stats 冻结异常抑制；为 `DocumentProcessingRuntime` 补充 `sessionId == null` 停机兼容、异步引导前预先绑定 `'online'`、`RESUME_BOOTSTRAP` 捕获与活跃 `scopeTicket` 透传；打通 `request.ts`/`authenticatedSse.ts` 中 `scope.signal` 与 `ERR_CANCELED` 中止透传，修正 `LocalAssetSyncQueue` 作用域/冻结异常按中止处理、`SearchPalette` `origin === 'reset'` 清空及 `globalSearch` 作用域校验。
   - `26badbf2`（`localDb` 统一封冻与旧版兼容性/死代码全量 Clean-Break）：`localDb.ts` 统一经 `resolveScopedSqlDatabaseOrGuard` 延续 `init()` 前后冻结守卫并移除 `getLocalSqlDatabase`、`getReviewRepository`；在 `useAssetStore`/`useSubjectStore`/`useKnowledgeStore` 补充写前鉴权世代围栏；收紧 `DocumentCacheReceipt` v1 与 `sanitizeParsedDocumentServerReceipt` 严格校验并删除 `VERSIONED_LOCAL_SCHEMA_SQL`、`LOCAL_SCHEMA_VERSION`、`mutationFromRow`；移除 `Task` `'DONE'` 兼容分支与 `Task.position`、`useDocumentProcessingStore` 旧别名及 `OverviewResultsApi`，并清理不再使用的 `types/api.ts`、`types/sync.ts`、`syncOrdering.ts`、`syncScheduler.ts` 及 24 个受影响测试夹具引用。
   - `fa1d002f`（深查行为回归补全）：在 10 份 `Auralis-PC/scripts/r4-*.test.mjs` 新增真实行为回归用例，覆盖学科恢复 `review_sync_seq`、概览 `429/401`/`skippedIds`/`forceFollowUp`、`LocalAssetSyncQueue` 作用域中止、`DocumentProcessingRuntime` `stopForReset` 与 `'online'`/`scopeTicket`、冷启动 5 通道、`SearchPalette`/全局搜索、`request`/`authenticatedSse` 中止、`SyncCoordinator` 多轮边界、`resetOfflineData` 顺序与 `localDb`/Store 写围栏。
   - `388e9a4a`（Reviewer `IMPORTANT #1` 收口）：在 `useAssetStore.resolveSourceInput` 保留并合并传入 `options.scope` 与 `options.signal`，不再把带非 `Error` 原因的 `scope.signal` / caller abort 误判为 `NETWORK_OFFLINE`（改为抛出 `SyncScopeChangedError` 或透传调用方中止原因），补充 4 组行为回归验证。
   - `61fd81aa`（第 1 层路由兜底、离线投影优先级与 `AppHeader` 缩放同步）：在 `router/index.ts` 新增 `/:pathMatch(.*)*`（`NotFound` -> `'/'`）并清理 `App.vue` 仅 `onMounted` 一次的 `route.matched.length === 0` 兜底；在 `connectionStatusProjection.ts` 将 `!input.online` 置顶于 `syncError || serviceUnavailable` 之前并移除废弃 `chatError`/`chatErrorCode`（同步清理 `App.vue` 传参）；为 `AppHeader.vue` 新增 120ms 防抖 `resize` 监听、`maximizeSyncGeneration` 竞态世代防线与 `onUnmounted` 销毁清理，并补充 3 组行为回归测试。
   - `aaf7a188`～`1ab01e8d`（第 2 层全量组件与页面并发/围栏加固及死代码 Clean-Break，5 批本地原子提交）：`aaf7a188` 统一 `modalManager` 层级与 Esc/IME/焦点栈并加固 `SearchPalette` 与各弹窗防重入；`65e01e7f` 收敛 `BackgroundParserHost`、`FilePreview`、`DocumentProcessingCenter` 与 `/asset` 并发/中断及孤儿清理；`c9cc89ea` 加固 `SubjectWorkspace`、`WorkspaceNoteEditor`、Chat/复习/统计异步世代与跨学科围栏；`75dcf64f` 统一 `Dashboard`/`Timeline` 过期专注阻断、`Pomodoro` 启动前失效校验、`SubjectHall` 删除计数下沉与 `Profile` 撤销/BYOK 围栏；`1ab01e8d` 移除 3 个孤儿概览组件及 `components.d.ts` 声明、清理 `timeSlots`/`selectedDay`/`getTasksForTimeline` 及工作台/日历死代码、收口 `SubjectWorkspace` 模板国际化并加固 `Login` 按需验证码计时与多语言分隔符。
   - `d48df2d7`、`5ab5bef7`、`e471d371`（第 3 层 PC Stores、文档/概览/资产流水线、API/Markdown/SSE 收敛）：`d48df2d7` 加固 7 个 Store、`SubjectDeletionCoordinator` 级联删除、弹窗 TDZ、任务规则与 `smoothStreamBuffer`；`5ab5bef7` 补齐 `SourceJobScheduler` / `DocumentJobRunner` / `BackgroundParserHost` / 概览资格 / `LocalAssetSyncQueue` 并发中止、世代围栏及清理；`e471d371` 收紧 `markdown.ts` 协议白名单与 `e2ee` 初始化/恢复、`authenticatedSse` 读取器取消清理、`request.ts` 鉴权错误分级及死状态/死导出清理。
   - `ee3f2c40`、`62c463ed`（第 4 层 `@auralis/local-core` 32 文件全量收敛）：`ee3f2c40` 修复 `localRepository` `NOTE`/`KNOWLEDGE_BLOCK`/`Subject` 拒绝回执与 `clientMutationId` 幂等定界、`sessionRuntime` 先 `disposeAndDrain` 再停扩展、64 位游标数值序及投影事件快照隔离；`62c463ed` 修复 `overviewRepository` 符号守卫与写后广播、`overviewResultsSyncService` 活跃作用域自动重激活与重置清理、`syncCycle` `TASK UPDATE` 恢复与 KB 变更通知、`syncCoordinator` 失败通道延迟及 mid-run 离线衔接、`reviewLifecycle`/`reviewSyncService` 阻塞 `SUPERSEDED` 与回执 CAS、`realtimeController` 时钟容错/重连补传、`pomodoroSessionRuntime` 异常恢复守卫，并移除 10 个零调用死导出与补齐 10 个测试套件回归。
   - `6dc02f0c`、`45f35178`、`6a76c581`（第 5 层 Tauri 原生层与二进制 IPC 加固）：`6dc02f0c`（+ `45f35178` 测试 Mock 同步）将 `import_local_asset_bytes` 改为 Raw Binary 帧（消除 50 MiB JSON 内存膨胀）、使用 `OsRng` 随机隔离/暂存后缀并清理过期隔离项、读路径改用 `try_lock_shared` 共享锁并消除双次全文件哈希、实现无主密钥缓存删除与启动态尽最大努力暂存回收、复用带 30s `connect_timeout` 的共享 `reqwest::Client`、补齐 `PackageBuilder` / `document_upload` 512 MiB 上限与 Windows FS 边界；`6a76c581` 补充 `crypto.rs` 主密钥校验与堆/栈零化及 `DocumentCacheStore::drop` 擦除、`ocr_sidecar.rs` 容忍 Windows `ERROR_ACCESS_DENIED`/`ERROR_DIR_NOT_EMPTY`、`Timeout` 不 3 次重试且健康响应重置重启预算、`ChildJob` 必杀并先关 Job 再删临时目录、有界 `stdout`/`stderr` 读取、响应版本与 `(taskId, pageNumber)` 校验、`lib.rs` `RunEvent::Exit` 统一关闭停机、清理未使用 `log:default` 权限并修复 `AppHeader.vue` 双击最大化双次翻转。
   - `3521fda6`（第 3–5 层唯一只读 Reviewer 4 项 `IMPORTANT` 修复收口）：在 `ocr_sidecar.rs` 增加 `shutting_down: Arc<AtomicBool>` 阻断停机期间误拉起新 sidecar 进程；移除 `local_asset_store.rs` `delete_local_asset_sync` 热路径 unlink `.lock` 以消除 Windows `STATUS_DELETE_PENDING` 与 POSIX inode 锁分裂竞争；调整 `import_reader` 变量声明序确保 `output` 句柄总先于 `PartGuard` 释放；将 `crypto.rs` `get_master_key_bytes`/`ensure_master_key_bytes` 与 `document_packager.rs` 调用方改为直接返回定长 `[u8; 32]` 并在传出后立即擦除，彻底消除未零化的堆 `Vec<u8>` 主密钥拷贝（同步更新 `r4-document-processing-runtime.test.mjs:487` 签名正则）。
   - `380b1d6c`、`6f40e5ad`、`38d925aa`、`8e1ba43e`（2026-12-17 第 6 层 Python OCR Sidecar、入口/鉴权/工具/构建与全量测试统一收敛）：① `380b1d6c` 修复 PyInstaller 冻结态 `stdin` 按 CP936 解码导致非 ASCII 路径 OCR 全灭与孤立代理崩溃（改为 `stdin.buffer` 读取 UTF-8 + 64 KiB 帧上限）、`os.dup2` 重定向 OS fd 1 至 `stderr` 消除原生库 stdout 污染、响应按 ASCII 线编码（`ensure_ascii=True, allow_nan=False`）对齐 256 KiB 字节限制、错误响应保留真实 `(taskId, pageNumber)`、对齐 Rust/TS/Python `taskId` 去首尾空白与 32 位正整数校验、`engine.py` 增设图片文件/尺寸/25M 像素上限及 `with` 块释放句柄与动态字典接线、`auralis-ocr.spec` 剔除冗余 30.3 MB 内嵌模型、同步收口 `tauri.conf.json` 资源范围及 `build-ocr-sidecar.ps1`/`verify-ocr-bundle.mjs`/`THIRD-PARTY-NOTICES.txt`；② `6f40e5ad` 将 `documentProcessing/runtime.ts` `sha256File` 切为 `sha256Bytes` 兼容非安全局域网 HTTP、修复 `DesktopDatabaseStartup.vue`/`main.ts` 库后挂载失败永久卡死、`routePreload.ts` 无 `sessionStorage` 死循环重载、`filePreview.ts`/`chatProcessFormat.ts`/`documentProcessingStatus.ts`/`ocrDiagnostics.ts` 4 处 `Object.prototype` 原型链查表漏洞与上传/诊断 i18n、`authGuard.ts` `/login/` 及大小写归一、`deviceIdentity.ts` `SecurityError` 保护、`AppSidebar.vue` 嵌套按钮键盘冒泡、`vite.config.ts` `strictPort: true`+精确 `/^jszip$/` 别名、`tsconfig.node.json` `strict: true`、移除死文件 `outlineIdentity.ts`/`r4-outline-identity.test.mjs`、死导出 `isAuthenticationRequired` 及 `subjectIconOptions` 未使用中文标签，并补齐 6 份行为回归；③ `38d925aa` 重写 2 份过期源码正则测试（`r4-ocr-sidecar.test.mjs`、`r4-document-cache.test.mjs`）为 IPC 行为测试、将 `check-r4-pc.mjs` 扩展至全量 `src/`（219 文件）并新增 `crypto.subtle` 守卫、并将 `scripts/` 下全部 75 份 `.test.mjs` 统一接入 `test:r4-pc`；④ `8e1ba43e` 修复第 6 层唯一只读 Reviewer 发现的 1 项 `BLOCKER`（`auralis-ocr.spec` `[("X utf8", None, "OPTION")]`）与 2 项 `IMPORTANT`（`main.py` 捕获 Windows 闭管 `OSError(EINVAL/EPIPE)` 洁净退出 0 及 `r4-startup-bootstrap.test.mjs` 补充 `DesktopDatabaseStartup.vue` 行为测试），保留 3 项 `OPTIONAL` 登记延后。
   - `ae9ff4e7`、`b45fc630`、`409efd83`（2026-12-21 PC 离线字体/CSP、单实例锁与动态代理加固）：① `ae9ff4e7` 引入 `@fontsource-variable/dm-sans@5.3.1`、`@fontsource-variable/inter@5.3.2`、`@fontsource-variable/fira-code@5.3.1` 本地托管，移除 `src/styles/index.css` 外部 Google Fonts `@import`，启用 `tauri.conf.json` 严格 `"csp"`，并在 `check-r4-pc.mjs` 新增 `src/styles` `.css` / Google Fonts 禁令、`r4-window-boundary.test.mjs` 新增 CSP JSON 结构断言；② `b45fc630` 新增 `single_instance.rs`（`auralis.instance.lock` 排他锁 + `auralis.instance.meta` PID/HWND 校验与聚焦旧窗口，并在 `lib.rs` `.setup()` 清理临时目录前获取锁）与 `http_client.rs`（`Proxy::custom` 动态读取 Windows 注册表系统代理，支持环境变量优先与 `REQUEST_METHOD` 禁用 `HTTP_PROXY`、WinINet `http=...;https=...`、`<local>`/CIDR/域名端口/IPv4 通配符绕过及 `ProxySource::WindowsRegistry` 回环防循环），`Cargo.toml` 将 `reqwest` 特性收口为 `["rustls"]` 并为 `windows-sys` 添加 `Win32_System_Registry`/`Win32_UI_WindowsAndMessaging`（零新增 crate），`document_upload.rs` 与 `local_asset_store.rs` 复用共享 `build_http_client` 及 `LocalAssetUploadState`；③ `409efd83` 修复唯一只读 Reviewer 发现的 `IMPORTANT`（`matches_ip_rule` 仅剥离单段 `.*`，改为循环剥离以支持 `172.16.*.*`/`127.*.*.*`/`*.*.*.*`）并补充单元测试。
2. **四级状态严格分离与未覆盖边界**：
   - **代码与构建**：`67abb8be..409efd83` 均在 `refactor/local-core-sync-runtime` 上原地提交，未修改 `Auralis-Server/src`（`#3` 批量接口与 P2 边界记录待办）与 `Auralis-Mobile`（待 Stage 3 推进），工作树仅保留未触碰的 `docs/current/RoadmapAndGates.md` 既有未提交改动；在所有生产源码与测试最终修改完成后（`409efd83`）通过 PC `npm run type-check`（`vue-tsc -b`）、`npm run check:r4-pc`（**223** 个生产文件，0 违规）与 `npx vite build`（耗时 `6.10s`，`dist/assets/` 含 **35** 个 `.woff2` 其中 **16** 个自托管可变字体，0 CSS 引用 Google Fonts）；`Auralis-Mobile` `check:r4-mobile`（138 个生产文件）于前序同源码基线 `388e9a4a` 通过。
   - **自动化测试与打包产物冒烟（Mock/Node SQLite/Python/Rust/Mobile）**：基于 `409efd83` 最终落盘代码通过 Rust `cargo check --tests && cargo test` **124/124**（0 失败/0 忽略/0 编译警告）与统一 `npm run test:r4-pc` **1262/1262**（覆盖全部 75 个 `.test.mjs` 文件，0 失败/0 跳过）；OCR Python `python -m unittest discover -s tests -v` **18/18** 与冻结二进制 `auralis-ocr-x86_64-pc-windows-msvc.exe`（`98.15 MB`，`'X utf8'`、中文路径 OCR 与闭管 `RC=0` 冒烟）维持 12-17（`8e1ba43e`）结果未改；`Auralis-Mobile` `test:r4-mobile` **153/153** + `test:tablet` 于前序基线 `388e9a4a` 通过。
   - **真实后端走查与双设备 E2E 联调**：2026-12-21（`ae9ff4e7` 之前）已完成 PG17.11 `V1–V54` 与 MinIO 数据卷清空重建并离线重打包 `auralis-backend:local-dev`（`ef92cf67d682`，`readiness: UP`），向新账户 `Gnasche` 注入全量测试数据后完成不打包 `tauri dev` 实机快速走查（161 行后端日志 **0 ERROR / 0 异常 / 0 4xx/5xx/冲突**，`inbound_mutations` 9/9 `APPLIED`、`change_log` `642 -> 657`、OCR 2 页成功、2 份文档 `ACCEPTED`/`READY` 与 `SOURCE` v2 总览、`chat_runs`/`chat_attempts` `COMPLETED`、`ai_usage_reservations` 9/9 `COMPLETED`；本次快测未新建 `focus_sessions`/`review_lifecycle_commands`；本地 `.env` 启用了 `CHAT_RAW_CONTENT_CAPTURE` 诊断日志）。另在同分支早先提交 `539e4e13` 跑通隔离双 Node Worker 直连后端 E2E **7/7** 场景；后续 `70e29944..409efd83` 后**未重新执行**实网双设备 E2E。
   - **唯一只读 Reviewer**：`166439b6..fa1d002f` 报告 **0 BLOCKER / 1 IMPORTANT**（已于 `388e9a4a` 修复）与 3 `OPTIONAL`；`c13a444b..61fd81aa` 复审结论为 **`APPROVE`（0 BLOCKER / 0 IMPORTANT / 2 OPTIONAL）**；`2e012c16..1ab01e8d` 第 2 层复审结论为 **`APPROVE`（0 BLOCKER / 0 IMPORTANT / 4 OPTIONAL）**；`96aed008..6a76c581` 第 3–5 层复审报告 **0 BLOCKER / 4 IMPORTANT**（已于 `3521fda6` 全量关闭）/ **2 OPTIONAL**；`dddb8448..38d925aa` 第 6 层复审报告 **1 BLOCKER / 2 IMPORTANT**（已于 `8e1ba43e` 全部修复）/ **3 OPTIONAL**；`fa9abebd..b45fc630` 本轮加固复审报告 **0 BLOCKER / 1 IMPORTANT**（多段 IPv4 通配符绕过已于 `409efd83` 修复并补单测）/ **7 OPTIONAL**（依 `AGENTS.md` §6 保持不改并记入 `IssuesAndReview.md`）。
   - **未覆盖与待验收边界**：`ae9ff4e7..409efd83` 改动后的新 CSP/自托管字体渲染、双开单实例聚焦与代理热切换真实 Tauri 桌面 GUI 点验，远程 `Dockerfile` 镜像构建与 MSI 安装/升级/卸载实测（暂缓），`70e29944..409efd83` 后的实网双设备 E2E 复跑，P1 E2EE/Keyring 缺失密钥恢复（用户暂缓），`#3` Overview File 批量状态服务端接口与 P2 参数边界（已记录），以及 `Auralis-Mobile` Stage 3 接入仍保持开放。

## 主工作树合入与原前后端归档（2026-12-08，`main` ← `refactor/unified-sync-and-sqlite`）

1. **原 `main` 前后端归档备份**：在合并前将原 `main` 基准提交 `2d404b1f63b80cdb6ef9f91d04f5067afdbf4783` 保留于 Git 分支 `archive/pre-unified-sync-pc-server` 与注解标签 `archive/pre-unified-sync-20261208`，并将纯净源码快照与可独立克隆的 Git Bundle 备份至 `D:\CodeBase\Archive\Auralis-pre-unified-sync-20261208\`（含 `auralis-pre-unified-sync-20261208.bundle`、`ARCHIVE-README.md`、`Auralis-PC/`、`Auralis-Server/`、`docker-compose.yml`、`deploy/` 及 `docs/contracts/openapi/auralis-openapi.json`，不含 `node_modules/`、`target/`、`dist/` 与 `.env`）。
2. **收口修复与快进合入**：在 `refactor/unified-sync-and-sqlite` 修复 4 项过期 PC 测试脚本（`r4-local-asset-sync-queue.test.mjs`、`r4-local-source-draft.test.mjs` 补齐活跃父学科夹具，`r4-local-asset-schema.test.mjs` 对齐 v17 与 `LOCAL_SCHEMA_REBUILD_REQUIRED`，`r4-knowledge-block-flow.test.mjs` 移除跨端失效正则断言，提交 `e0a3e153`）并更新 `Backend.md`/`FrontendPC.md`/`API.md`/`Database.md` 中已退役的排期互斥与 `/api/stats/weekly` 说明（提交 `f52de899`），随后 `--ff-only` 快进合并到主工作树 `main` 并清理 `PCUsageLogic.md` 的旧“颜色”筛选措辞。
3. **主工作树复验**：在 `D:\CodeBase\Active\Auralis\Auralis-PC` 执行 `npm ci` 后，实测通过 `npm run type-check`、`npm run check:r4-pc`（132 文件）、`npm run test:r4-pc`（**971/971**）、4 项已修复脚本（**34/34**，含原 `r4-local-asset-sync-queue.test.mjs` 21/21）与 `npm run build`（`built in 9.54s`）。`Auralis-Mobile` 仍待后续独立重构适配新同步架构。

## 全站复查 P0/P1 加固收口与合入（2026-12-07，`refactor/unified-sync-and-sqlite` ← `fix/p0-p1-audit-hardening`）

在 `bc1d5415` 基础上新建分支 `fix/p0-p1-audit-hardening`（`D:\CodeBase\Active\Auralis-pc-dashboard`），按提交基线分步完成全站复查 P0/P1 项（含 B 组工作台专项 P1 与 `P1-PC-Note-Artifact-Audit`）的根因修复、两项历史遗留清理与两轮只读 Reviewer 闭环（`d445282a`～`29fd4e35`），并已通过 `--ff-only` 合并回 `refactor/unified-sync-and-sqlite`：
1. **分步修复提交摘要**：
   - `d445282a`：修复 Server `OverviewIdentityPostgresIntegrationTests` 适配 `V54`；PC `App.vue` 补齐 `out-in` 路由过渡守卫、`ocrDiagnostics` 剪贴板非安全上下文降级；Mobile `toServerMutation` 严格校验与 `@auralis/local-core` `LOCAL_SCHEMA_REBUILD_REQUIRED`；
   - `e934a73c`：Rust Tauri 端加固资产下载生命周期锁与请求超时、异步 `document_packager` 卸载、上传签名直传头/禁重定向校验及原子缓存写入；
   - `bc82f9fd`：PC 端补齐上传未关联孤儿清理、`resetEpoch` 跨重置围栏、`Profile` 生命周期围栏及 `Dashboard`/`SubjectHall`/`Asset`/`SubjectWorkspace` 路由与状态边界；
   - `af647182`：关闭 `useNoteStore` 跨账号写序列化与 `APPEND` 合并覆盖基线缺口（显式保持手工基线并在失败/过期时保留待决草稿）、`WorkspaceNoteEditor` 保存回声/草稿恢复/标题空白判定、`TaskCreateDialog` 防重及 `SubjectWorkspace` 概览与确认弹窗围栏；
   - `44c4b106`：关闭工作台 Chat 生命周期（`isRecovering` 令牌解锁、`UNBOUND` session 保留 `subjectId`、切换先清投影、SSE 首包前取消与删除活跃会话中断在途流）、`useSourceStore` 排程/重试围栏、`DocumentNotReadyDialog` 改链 `/asset`、`SubjectStatsPane` 按学科隔离统计以及 `SubjectReviewPane` `event.repeat`/模态框 `Esc`/哈希防重；
   - `deedc2d3`：恢复 `useSourceStore` 自动概览与 `document_packager.rs` `PackageBuilder::begin` 既有调用契约，完成全跨栈基线验证；
   - `e6c11482`：解决唯一只读 Reviewer 提出的 3 项 `IMPORTANT` 发现（`selectedAiSourceIds` 清理监听保留 `SELECTED_SOURCES` 降级路径、`handleRegisterFile` `uploadAttemptGeneration` + `cleanupUnreferencedAsset` 孤儿清理及 `finally` 进度隔离、`onMounted` `chatInitialization` 后复核 `route.path`）并补充行为回归测试；
   - `66ff30d5`：同步更新权威状态与审查文档，关闭 `P1-PC-GroupB-SubjectWorkspace-Audit` 与 `P1-PC-Note-Artifact-Audit`；
   - `29fd4e35`（冗余适配器与废弃测试清理，即新基线提交）：删除未纳入套件的过期脚本 `Auralis-PC/scripts/r4-store-local-asset-flow.test.mjs`，从 `localAssetService.ts` / `types/localAsset.ts` / `localAssetSyncQueue.ts` 彻底移除生产级 `TransientBrowserAssetAdapter`、`'transient-browser'` 与 `LOCAL_ASSET_TRANSIENT_FILE_MISSING` 回退分支（`LocalAssetService` 默认固定 `TauriLocalAssetNativeAdapter` 并无条件执行原生导入校验），在 `useSyncStore.getAssetQueue` 为 `reconcileLocalAssets()` 增加 `isTauriEnvironment()` 守卫，将 Node 测试替身收口至 `scripts/helpers/inMemoryLocalAssetAdapter.mjs`，并补充 `useSyncStore.getAssetQueue` 对 Tauri `reconcile_local_assets` 的触发与跳过回归覆盖。
2. **四级验证、删库重建与唯一只读审查结果（严格分离状态）**：
   - **代码与契约校验**：`scripts/check-openapi.ps1`（`OpenApiArtifactTests` **18/18** + PC/Mobile `schema.ts` 一致，基于 `deedc2d3`，后续仅改动 PC/测试与文档）；PC `npm run type-check`、`npx vue-tsc -p tsconfig.app.json --noEmit --noUnusedLocals`、`npm run build`（`vite v8.0.10 built in 6.00s`）、`npm run check:r4-pc`（132 个生产文件，基于 `29fd4e35`）；Mobile `npm run check:r4-mobile`（138 个生产文件，基于 `deedc2d3`）。
   - **自动化测试（含 PG17 + MinIO 全量）**：Server 完整 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\test-server.ps1` **932/932** 通过（0 失败/0 错误/0 跳过，耗时 `04:08 min`，覆盖 PostgreSQL `17.11` `V1–V54`、MinIO、PgVector、SlowDrip 与全量并发集成测试）；Rust `cargo test --locked` **90/90**（基于 `deedc2d3`）；PC `npm run test:r4-pc` **971/971** 与独立 3 套件 **58/58**（基于 `29fd4e35`；原未纳入 `test:r4-pc` 的 `r4-local-asset-sync-queue.test.mjs` 等 4 个过期脚本已于 12-08 在 `e0a3e153` 修复为 **34/34** 全绿）；Mobile `npm run test:r4-mobile` **153/153** 与 `npm run test:tablet`（基于 `deedc2d3`）。
   - **唯一只读 Reviewer**：P0/P1 加固审（`bc1d5415..deedc2d3`）**0 BLOCKER、3 IMPORTANT**（于 `e6c11482` 修复）与 **4 OPTIONAL**；冗余清理审（`66ff30d5..29fd4e35`前）**0 BLOCKER、1 IMPORTANT**（已补 `useSyncStore.getAssetQueue` Tauri 对账测试于 `29fd4e35` 合入并重跑全量通过）与 **3 OPTIONAL**（`InMemoryLocalAssetAdapter` 缺块抛 `FILE_MISSING`、默认构造未透传至真实适配器调用、`r4-store-local-asset-flow.test.mjs` 移除后跨 Store 边界说明；依规则保持延后不改）。
   - **干净删库重建与未覆盖边界**：已按 Clean-Break 清空 Docker `auralis` 数据卷完成 PG17 `V1–V54` 与 MinIO 重建并启动离线重打包的 `auralis-backend:local-dev`（`readiness: UP`），且已将旧桌面目录备份至 `com.auralis.app.backup-20261207-110511` 后初始化全新 `v17` `auralis.db` 并实际启动 `Auralis-PC`，用户已在干净库下完成单机常规流程试测并反馈无异常（不覆盖极端并发、异常竞态与长期运行）。**仍未闭环边界**为：① 本机直连 `docker.io` 解析 `Dockerfile` `dockerfile:1.7` 超时，尚缺一次连网后的官方 `Dockerfile` 镜像构建验证；② 桌面极端并发/双设备并发同步与 Android 真机**人工验收**仍开放。

## Clean-Break 移除 `Relation` 与 `KnowledgeBlock.colorOverride`（2026-12-04，`V54` / `@auralis/local-core` v17）

在用户确认放弃上述两项功能且不保留旧版本兼容（可重建数据库）后，于 `refactor/unified-sync-and-sqlite` 分步完成 Clean-Break 清理（`678b3f0a`、`2ad2514d`）：
1. **后端与 OpenAPI/双端 SDK（`678b3f0a`）**：删除整个 `com.auralis.app.relation` 模块（9 个文件），移除 `ResourceType.RELATION`、`SyncResourceType.RELATION`、`DomainWritePort` / `SyncService` 中的 `RELATION` 分支以及 `KnowledgeBlock*` 的 `colorOverride` 字段/校验（保留 `ResourceChangeDeferral`、`KnowledgeBlockService.requireActiveKnowledgeBlockForMutation`、`SourceService` 供跨模块调用方法与 `TaskService.ownerSubjectIdForMutation`）；新增 `V54__remove_relation_and_knowledge_block_color.sql`（清理 `'RELATION'` 账本记录、重设 `ck_change_log_resource_type` / `ck_inbound_mutations_resource_type` 为 5 类同步资源、`DROP TABLE IF EXISTS relations`、`ALTER TABLE knowledge_blocks DROP COLUMN IF EXISTS color_override`）与 `V54RemoveRelationAndKbColorMigrationTests`；重新导出 `auralis-openapi.json` 及 PC/Mobile `generated/schema.ts`。
2. **`@auralis/local-core` v17、PC 与 Mobile 同步/选色清理（`2ad2514d`）**：将 `@auralis/local-core` 升至 `LOCAL_CORE_SCHEMA_VERSION = 17`，移除 `relations` 表与 `knowledge_blocks.color_override`；清理 PC 同步白名单、`LocalRepository` 级联与知识块详情/编辑/新建弹窗“颜色标记”及 `themeColors`（保留 `PptxTextAdapter.ts` OOXML `<Relationship>` 解析与工作树既有未暂存 3 个 CRLF 文件）；同步清理 Mobile `syncController.ts`、`blockSyncMapper.ts`、`localDb.ts`（`saveBlockForScope` 15 列投影与建表对齐，保留任务颜色清理函数 `cleanTaskMutationPayload`）、`WorkspaceKnowledgeBlockModal.vue` 及相关测试脚本，以及 `scripts/seed-knowledge-blocks.mjs`。
3. **验证与只读审查（四级状态严格分离）**：
   - **代码与契约校验**：`scripts/check-openapi.ps1` 退出码 `0`（`OpenApiArtifactTests` **18/18**，28 个 JPA Repository，双端 `schema.ts` 零漂移）；PC `npm run type-check`、`npm run build`、`npm run check:r4-pc`（132 文件）退出码 `0`；Mobile `npm run check:r4-mobile`（138 文件）退出码 `0`，`npm run type-check` 失败仅限既有 `P1-Mobile-Unified-Sync-Lag`。
   - **自动化测试（H2 与本地 SQLite/协议）**：Server H2 PostgreSQL-mode 套件 **867/867** 通过（0 失败/0 错误/0 跳过，覆盖 `V54` 迁移与 `ArchitectureTests`）；PC `npm run test:r4-pc` **961/961** 与 `r4-local-asset-service.test.mjs` + `r4-local-parsed-coordinator.test.mjs` **32/32** 通过；Mobile `npm run test:r4-mobile` **152/152** 与 `npm run test:tablet` 通过。
   - **唯一只读 Reviewer（`72179cf0..HEAD`）**：**0 BLOCKER、1 IMPORTANT**（权威文档尚未同步回写，已由随后的文档提交闭环）、**4 OPTIONAL**（历史 `KNOWLEDGE_BLOCK` JSON 账本保留未洗、`V54` 带数据升级仅测 H2 未测 PG17、`SyncControllerJsonCompatibilityTests` 未测 `"colorOverride":null` 旧荷载忽略、`ResourceChangeDeferral` 注释及 Mobile 旧表历史列未补删；依规则延后不改）。
   - **未覆盖边界**：本机 Docker Desktop 未启动，基于 `V54` 的 PostgreSQL 17 + MinIO 全量容器测试、真实 PG 重建迁移及桌面端删旧 `< v17` `auralis.db` 后的真实 Tauri GUI 验收均**未执行**；主工作树 `docs/current/PCUsageLogic.md` 的“按……颜色……筛选”旧措辞已于 12-08 并入 `main` 时同步清理。

## 统一同步账本与纯 Tauri 原生 SQLite 重构（2026-12-01～02）

在分支 `refactor/unified-sync-and-sqlite` 分步完成后端同步账本收口、共享 `@auralis/local-core` schema v16 + `LocalQueryService`、PC 纯 Tauri 原生 SQLite 切换、深度自检修复、跨模块 SQL/JPQL 解耦与 PC 逐页接入方案 A 修复（`c333fd1`、`2d526e0`、`3154c2f`、`9e2422d`、`fcc12b5`、`9ad81ea`、`63eec40`、`64b19e4`、`45e00ff`、`21ff68d`、`9773cc4`、`3256d40`、`f2e8cc0e`、`a207eec2`）：
1. **服务端唯一同步账本化、PG17 加固与跨模块解耦**：`GET` 请求去写锁与去 N+1（`c333fd1`）；Flyway `V49` 新增 `focus_sessions.user_seq`、`review_sync_high_water` 与 `review_states.sync_seq`；新增分页快照与专注/复习变更序列；下线 `Stats`、`Subject`/`Task`/`Note`/`Relation` REST 控制器与旧队列路由；补充 PostgreSQL 17 `FOR NO KEY UPDATE` 用户锁、无效参数 `400 VALIDATION_FAILED` 映射、`REPEATABLE_READ` 只读快照及 `currentSubjectManifest` 批量查询（`63eec40`）；通过 `KnowledgeBlockService.findVersionsByIds` 与 `ArchitectureTests` `@Query` 跨实体守卫解除 `ReviewStateRepository` 对 `KnowledgeBlockEntity` 的 JPQL 穿透（`9773cc4`）；新增 `V50__account_deletion_cascade_fks.sql` 与 `AccountDeletionObjectKeyProvider` SPI，消除 `identity` 注销清理对全库业务表的硬编码直删/直查并覆盖 PG `information_schema` 零残留验证（`3256d40`）。
2. **PC 纯 Tauri SQLite、Schema v16 与深度自检收敛**：移除浏览器降级分支并全量迁至 `node:sqlite` 测试；12-02 将 `@auralis/local-core` 升至 schema **v16**，对齐 DTO 列并修复 `sqlUnlearnedCondition` NULL hash、`conflict` 意图统计、已删除 KB 历史复习保留、`notes.content_markdown` 搜索、总览清单完整性与 SQL `getSubjectResourceCounts`（`64b19e4`）；随后完成 `resetOfflineData` 在途同步屏障 + Pinia `origin: 'reset'` 全清理、快照保留 `DRAFT` Source 与 `assets`、`reviewSyncService` Phase 1.5 删后恢复 / 单块 `conflict` 无 HOL 阻塞 / Phase 2 `historyImported: true`、以及 `listCachedOverviews` 3-query 批量水合（`45e00ff`），并在独立提交移除运行期 `< v16` Clean-Break 迁移逻辑（`21ff68d`）；后续加固 `resetOfflineData` 的 `finally` 作用域恢复与 Pomodoro 先排空再清库、`importLifecycleHistory` `is_presence_marker = 1` 失配/超前收敛及 7 个 Pinia Store 的 `onScopeDispose` 退订；并分两步完成 PC 逐页接入方案 A（`f2e8cc0e` 覆盖注销重定向、全局消息/弹窗样式、侧栏连接状态去耦、资料删除生命周期加锁、文档处理运行时与 `/asset` 状态/重解析/红点、Task/Timeline `origin: 'reset'` 清理及测试 Pinia 作用域清理；`a207eec2` 覆盖 `SubjectWorkspace` `?view=`/`?sourceId=` 路由与激活学科删除回退、`WorkspaceNoteEditor` 外部变更防覆盖、`LocalQueryService.getSubjectOverviewStaleness` 统一、单文件 `FILE_AI` 入口、块删除单次确认、`async`/`await` 重试以及导入胶囊拖放交互）。
3. **验证与未覆盖边界**：Server PG17 + H2 全量（**876/876**）、OpenAPI 一致性（18/18）及 PC 全量（`npm run type-check`、`vue-tsc -b && vite build`、`check:r4-pc` 130 文件、**905/905** + `r4-local-asset-service.test.mjs` **11/11**）全部通过；PC 方案 A 唯一只读 Reviewer 审查 `2926f4c7..HEAD` 结论为 **0 BLOCKER, 0 IMPORTANT**（3 项 `OPTIONAL` 延后）；**仍待验收项**包括 `Auralis-Mobile` 业务层适配迁移、Windows 真实 Tauri 桌面交互 Walkthrough（含全新 v16 `auralis.db` 初始化、重同步、双设备并发同步与本次方案 A 各页真实 GUI 流程；若本机残留 `< v16` `auralis.db` 需先手动删除）与后端容器镜像重建部署。

## 逐页排查（第 1–8 站）与 A 组通用基线清理（2026-12-02～04）

1. **逐页排查与前后端加固（`f4569cb7`～`53747b2d`）**：依次完成 `/login`（登录错误本土化与过期提示）、`Ctrl+K` 全局检索（接入全部 5 类本地资源并移除类型过滤 tab）、Dashboard（`openBlock` 竞态与学科 UUID 回退）、SubjectHall 与学科级联（服务端事务/锁序、`V51`～`V53` 迁移、学科工作台路由与 Chat 历史/防泄漏）、Timeline 排期与任务校验（`durationSeconds` / NUL / `Instant` 下界）、`/asset` 资料就绪门控与建议锁外置（`asset-locks/`）、`/profile` BYOK/头像/离线重置、`/pomodoro` 专注同步与快捷键。
2. **A 组通用基线清理（`c518b412`、`82dbf3aa`、`122e5c83`）**：修复 A0 Timeline `taskId` TDZ 崩溃及 A1–A14 中的 14 项问题（`A1`/`A2`/`A4`–`A14`）；核实 **`A3` 属于误判并撤回**（依据 [API 契约](../contracts/API.md) 与 `ReviewLifecycleServiceTests`，活动知识块正文变化后旧成功重放亦须返回 `409 RESOURCE_VERSION_CONFLICT`）。唯一只读 Reviewer 审查发现 `0 BLOCKER`、`2 IMPORTANT`（Rust 取消上传前句柄共享冲突、IPC 注册前取消竞态及阻塞超时问题，均已采用异步 `reqwest::Client` + `CancelSignal` + `FILE_SHARE_DELETE` + `awaitWithPeriodicCancel` 修复并在最终代码上复测通过）、`4 OPTIONAL`（登记至问题清单暂不改）。
3. **2026-12-04 最终全量自动化验证（基于 `122e5c83` 落盘代码，严格分离验证等级）**：
   - **OpenAPI 与静态检查**：`scripts/check-openapi.ps1` 退出码 `0`（`OpenApiArtifactTests` **18/18**，PC/Mobile `schema.ts` 零漂移）；PC `npm run type-check`、`npm run build`、`npm run check:r4-pc`（132 个生产文件）退出码 `0`。
   - **自动化测试**：Server Docker PG 17.11 + MinIO 全量（`pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\test-server.ps1`）**935/935** 通过（0 失败/0 错误/0 跳过，含全部 Postgres/MinIO/PgVector/SlowDrip 与 H2 测试）；Rust `cargo test` **86/86** 通过；PC `npm run test:r4-pc` **961/961** 通过；PC 独立 `r4-local-asset-service.test.mjs` + `r4-local-parsed-coordinator.test.mjs` **32/32** 通过。
   - **未完成**：B 组学科工作台 6 项专项 P1、C 组次优先级 P2、Windows 真实 Tauri 桌面 GUI 全链路 Walkthrough 及后端 Docker 容器镜像重建部署。

## Mobile / Tablet：设计范围与迁移收口（2026-11-27）

2026-11-16 已确认三端职责：PC 集中管理资料、知识结构和任务编排；手机随身执行；平板保留完整学习能力，结合阅读、AI、学习复习、触控和分屏。本地手写采用自动保存的自由画布（继续隐藏保留），支持手动导出，不进入云同步。详见[产品需求](../project/ProductRequirements.md#跨端职责)和[交互目标](../project/FrontendDesign.md#mobile--tablet-已确认交互目标)。

2026-11-26～27 已完成从 Uni-app 到 **Vue 3 + Vite + Tauri 2（Android 双独立包 `Auralis` / `Auralis HD`）** 的阶段 0～5 全量迁移与 MuMu 15 比例/动效/清晰度收口（`6219ea8`、`77f452f`、`aeb40ce`、`76c5585`、`3dc3285`）；不迁移 Uni-app 旧本地数据，原 Uni-app 历史代码与快照已完整归档至 `D:\CodeBase\Archive\Auralis-Mobile-uniapp-20261127\` 与 Git 标签 `archive/mobile-uniapp-20261127`。现行结构、命令与剩余边界见[模块说明](../modules/FrontendMobileTablet.md#已确认目标与收口状态)。

## PC：近期结果

- **认证死状态与旧命名收口（11-16）**。移除仅测试使用的 createAuthSessionState/AuthSessionState，现行认证仍由 useAuthStore 和请求保护函数负责。三项偏好键统一为 auralis 命名空间，实际键为 `auralis.settings.language/autoSync/autoOverview`，主题事件为 `auralis:theme-change`；旧键不读取、不迁移，新键默认简体中文与两个自动开关开启。当前完整缓存上传命名为 `LOCAL_CACHE_SEED`，正文容量诊断命名为 `MESSAGE_CONTENT_BYTES`；算法、阈值和当前上传/CAS 行为不变。PC 最终类型/静态、定向 90/90、全量 867/867 与 Web 构建通过；Server 三类定向含 compile/test-compile，40/40、0 失败/错误/跳过；唯一只读审查 B0/I0/O0。内部名称变更不涉及 OpenAPI，未重新生成 SDK、运行 Server 全量或 GUI 验收。证据 `D:/Temp/auralis-name-cleanup/`，本地提交 `b3442b6`、`44ccb73`；既有工作树与混合文档改动保留，未推送或部署。

- **剩余兼容与无用代码收口（11-16）**。在无需旧数据兼容的前提下，删除 Chat 死方法/错误码、purpose/sourceId 与 LEGACY scope、Overview v1 覆盖/回执/同步分支、默认学科标记、PC 旧库升级/无账号备份/旧 Job 复制、无消费者状态与模型占位字段，并统一 Review 指纹、MinIO 元数据和双端语义学科图标。Task startTime 仅作展示，SubjectHall 通过正式复习仓储读取并复核异步 scope。保留当前容量校验、资料 SHA 补算、schema2 本地缓存上传、版本 CAS 和用户隔离；不删除现有数据或回改服务端历史迁移。最终 PC 类型/静态、全量 866/866 和 Web 构建通过，Server 清洁编译、全量 884/884（0 失败/错误/跳过）和打包通过，OpenAPI 19/19 与双端 SDK 同步，Mobile 协议 28/28、类型检查仍为既有 4 项错误。唯一只读审查无未解决 BLOCKER/IMPORTANT。初次并行验证遇内存提交不足，限制进程内存并串行重试后通过；C 盘空间不足曾影响部分 Surefire 成功日志捕获。证据 `D:/Temp/auralis-cleanup-followup/`；未部署、重启现有服务或开展新的 GUI 验收。代码分步本地提交 `513c15c`、`c5ff623`、`183dcb1`；权威文档与原有文档整理混合，回写保留在工作树，未夹带提交。

- **冗余清理（11-16）**。PC Task 统一 title/description/durationMinutes，保留 startTime 的时间展示转换；移除未消费 API、组件、依赖、7 个 Tauri IPC、旧 Catalog 链和失效样式/检查。Server 移除旧执行账本、SOURCE_CONTENT 绑定和无消费者配置，统计统一生命周期有效结果；Overview 写入移除 inputDescriptor，响应移除 rawUnits 并收口来源枚举，OpenAPI 与双端类型已生成。容量指纹、当前调用账本、CAS 和来源修订围栏保留。PC 全量 869/869、Rust 79/79、静态检查通过；随后仅删除手写请求类型中的旧字段，最终类型检查、相关定向 192/192 和 Web 构建通过。Server 最终全量 885/885，0 失败/错误/跳过，打包通过；OpenAPI 19/19。Mobile 协议 28/28，类型检查有 4 处既有错误，使用本轮前 schema 的隔离副本复现一致。日志见 `D:/Temp/auralis-remove-unnecessary-20261116/`。未部署、未重启已有服务或桌面，未进行新的 GUI 验收。

- **全流程后续核查修复（11-16）**。知识块创建提交后核对登录世代，旧账号迟到结果不再发布到新账号界面；旧账号已提交数据保留。修正统计测试固定日期、搜索变量名断言和知识块测试上下文，并修正静态扫描对 Rust 测试模块回环地址的误报。PC 定向 69/69、全量 879/879、类型检查、静态检查（126 个文件）和 Web 构建通过；构建仍有既有体积及依赖警告。全量日志仅保存结果摘要，其他命令日志见 `D:/Temp/auralis-audit-fixes-20261116/`。未重启桌面或部署后端，新的账号切换竞态修复尚未人工复测。

- **新密码规则（11-16）**。注册、重置和改密统一为至少 8 位且含大写、小写及标点或符号，保留 72 UTF-8 字节上限；旧密码登录不加新复杂度限制。PC/Mobile 校验与 Server DTO、OpenAPI 和双端生成类型已同步。PC 密码定向 17/17、Mobile 协议 27/27、OpenAPI 20/20；Server 全量首轮 924 项有 14 失败、36 错误、5 跳过，受策略影响的测试夹具更新后相关三个 Controller 类 36/36。当时未再次运行全量；后续本轮清洁构建的 Server 全量 888/888 已通过，见下方自动化收口记录。后端镜像已在用户授权后更新到本地环境，readiness 为 UP，数据库版本 46 无需迁移；未修改已有用户密码或发送测试邮件。
- **全流程反馈修复（11-16）**。补齐 Element Plus 全局遮罩样式，修复个人中心及文件删除确认框落在视窗底部的问题；时间线 × 改为移回待办，专注任务改用具体日期；Chat 消息选区提供「添加到对话」和「保存为知识块」，失败回复隐藏残文。PC 类型检查及 Web 构建通过，整批回归 877/879，当次失败为复习统计固定日期与 SearchPalette 静态变量名断言，后续已修正并全量通过；相关定向 Timeline 21/21、登出 3/3、Chat 66/66；最后的 Chat 来源边界修正另经相关 30/30 验证，全量数字对应该局部修正前的一次运行。隔离浏览器验证确认遮罩从 static 改为 fixed；修复后的确认弹窗、Chat 选区两项操作、时间线移回待办与专注日期已由用户在 Tauri 复测通过；异常回复的自动验证不替代全部断流恢复验收。日志：`D:/Temp/auralis-full-flow-fixes-20261115/`。
- **本轮桌面手工试测（11-15～16，用户反馈）**。测试账号已走通文件导入与预览（含 DOCX、PPTX、扫描 PDF/OCR）、文件概览、资料问答与题卡作答、知识块编辑与搜索、时间线排期/换位/跨天/完成恢复、专注与复习。用户确认暂停自动同步后本地保存、模拟离线编辑后补传，以及重开桌面后的数据保留正常。后续复测确认退出及确认弹窗、文件删除、新密码登录与邮箱重置后登录均正常，原账号数据保留；新建空测试账号看不到原账号数据，切回后原数据仍在；重置本地离线数据后学科从云端恢复且无重复。用户在测试账号注销流程指引后反馈通过，未独立核验后台对象永久清理。结果仅覆盖这轮样本和单设备，不关闭双设备并发、异常恢复、长期运行和生产发布门禁。
- **文档密钥恢复（11-15）**。源码核对确认旧阶段筛选修复不适用于现行失败重试与缓存清理路径；[10-10 批准的完整恢复方案](../archive/design-and-plans/design/frontend/2026-09-04-pc-document-encryption-recovery-design.md)仍待实现，本轮未修改运行代码。
- **文件预览恢复（11-15）**。已修复本机副本校验失败阻断云端预览、PDF 解码失败时缺少重试入口。PC 类型检查、139 项定向回归、Windows 上的前端构建及隔离 Chromium 重试验证通过。全量回归 873/875，两项失败与基线相同。真实 Tauri 与对象存储联调待验收。
- **资料导入与处理（11-15）**。后台已删除资料的失效索引任务会结算并释放队列。双账号隔离验证覆盖待领取和重试耗尽的旧任务，两种情况下另一账号的文件均能完成索引。Server 定向 56 项及打包通过。PC 在原文件确认就绪后同步登记，用真实 Store 回归覆盖上传与登记并发、退避到期唤醒和同步结果反馈。PC 定向 142 项、类型检查和 Windows 构建通过。资料库按当前 Source 状态和当前版本的本机进度显示处理徽标，状态同步后原位刷新。相关定向回归 118 项通过。
- **登录注册（11-15）**。邮箱验证码注册、用户名或邮箱登录、邮箱找回密码和透明窗口顶栏已接入。QQ SMTP 注册邮件已到达真实收件箱，隔离邮箱走通注册和重置。个人中心改密后当前设备自动续期并更新设备列表，其他设备的旧凭证在后续请求时失效。
- **个人中心同步与概览（11-15）**。自动同步可暂停本机后台同步并保留待同步数据。自动生成概览可暂停新的文件大纲和总结生成。两项设置均提供手动操作入口。PC 类型检查和 Windows 前端构建通过，全量回归 865/867，2 项失败均已在基线复现。本轮用户已确认暂停同步、离线补传及重启保留；自动概览开关专项仍待走查。
- **个人中心提醒设置（11-15）**。移除任务提醒与专注结束提醒的设置入口。
- **外观与显示（11-15）**。紧凑布局、基础字号及界面语言已通过用户的 Tauri 试测。界面语言覆盖导航和主要页面。隔离 Chromium 的 16 项检查通过，覆盖即时生效、刷新恢复和保留草稿。功能分支的 PC 类型检查及 Windows 前端构建通过，回归 860/863，3 项失败均在基线复现。
- **个人中心（11-14）**。左栏「账号与安全凭证」集中个人资料、登录设备管理、退出登录、重置本地离线数据和注销账户。右栏「AI 设置」集中自动生成概览偏好、使用额度和模型服务配置。PC 应用和 Vite 配置类型检查通过，37 项定向回归通过。扩展套件 7/8，唯一侧栏断言失败在改动前的版本复现。本轮账号安全与本地重置场景的 Tauri 用户复测见上方手工试测记录。

- **首页搜索与任务反馈（11-13）**：退出/切换会话后的迟到读取不再更新面板；日程保存失败校准勾选；快速创建防重复提交，失败保留表单。三项行为回归、直接 `vue-tsc` 与 Vite Web 构建通过。真实双账号和本地写入故障交互待验收。`addBlock` 的迟到写入发布另列开放问题。
- **学科改名（11-13）**：忽略首尾空白与大小写查重并排除自身；保留原名可修改其他字段。类型检查及定向 10/10 通过，桌面交互待验收。
- **删除当前文件（11-13）**：本地提交后切换到剩余文件，空列表回总览，删除期间手动改选优先；后台清理不阻塞切换。文件/本地资产回归 109/109、Overview 回归 155/155、类型检查通过；OCR 中删除等真实场景待验收。
- **Overview 与资料处理 UI（11-10～12）**：重新生成反馈、停止入口、Markdown 排版、解析卡片溢出修复有定向与构建记录；浅/深色、窄窗和真实资料 GUI 待走查。
- **学科工作区知识块（11-13）**。学科工作区的知识块详情跟随本地投影，编辑可保留草稿并核对云端版本。两个创建入口防止重复提交，删除在版本检查和拒绝回执后收敛。PC 应用类型检查和 Vite 构建通过。知识块、仓储与同步共 86/86，六个相关套件 148/149，唯一失败已在基线复现。首次扩展套件 853/859，其中一条知识块契约断言已修正并通过复测，其余五条在基线复现。
- **时间线排期（11-14）**：五种拖放保留既有落点规则，预览和本地提交共用排期计算。周列跨天只移动源任务，回执在本地结算后立即刷新投影。换位按实际时刻核对源排期，计算后收到回执时会在本地事务复核排期基线并保留最新任务资料。真实 Tauri 仍需复测连续换位、未结算取消后重新排期、拒绝恢复和断网重启，跨设备冲突待验收。见 [PC 试测步骤](../modules/FrontendPC.md#时间线隔离试测)。
- **复习**：数据库调用修复已有定向证据，既有复习回执精度恢复及真实断网、重启和双设备场景仍按问题登记推进。
- **学科复习（11-13）**。复习失败恢复入口已接入当前轮次。旧知识块版本的请求会在本地写入前被拒绝，服务端复习历史以同一快照返回状态与结果。PC 应用类型检查通过，四个复习套件 109/110，唯一失败为既有统计用例的固定日期，使用夹具对应时钟复测通过。最终学科复习套件 55/55。服务端 H2 定向 19/19，覆盖并发核对期间返回一致历史。真实 Tauri、PostgreSQL 并发及双设备待验收。
- **资料管理文件选择（11-13）**。资料管理刷新时更新当前文件的信息，保留原学科或全局星图范围。文件从活动资料列表移除后，关闭预览并回到资料阅览区的空态。PC 应用类型检查和定向回归 48/48 通过。真实 Tauri 双设备同步待验收。
- **本地环境（11-13）**：依赖包存在但 `.bin` 缺失已通过 `npm.cmd rebuild --ignore-scripts` 恢复；Tauri CLI 2.11.1 与 Rust/MSVC/WebView2 检查通过。本次未据此宣称桌面启动或安装升级已验收。

相关源码与命令见 [PC 模块](../modules/FrontendPC.md)，UI 规则见[前端设计](../project/FrontendDesign.md)。

## Overview：当前链路与实测边界

当前 `OverviewGenerationService` 使用 `overview-markdown-v2`，委托 `OverviewMarkdownPipeline` 与 `OverviewBatchPipeline`。旧 INDEX/ROUTE/分节 WRITER、旧候选预览与 publication 生成链已退役；历史算法调优记录不作为现行工作清单。

- 输入与动态输出预算为启发式，准入与 Gateway 共用计量；所有批次仍受原任务额度、取消、期限和来源复核限制。
- 11-13 自动分批首轮定向 196 项、长行修正后相关 34 项通过；学科直接入口定向 58 项通过。这是分批证据，不合并表述为一次全量通过。
- 11-13 本机记录：单次输入上限为 32,768 token；文件 `1.pdf` 分批成功并派发 8 次，其余三份资料各 3 次。12:02:15 香港时间，桌面学科总览生成、保存版本 2，并回读大纲与总结一致。
- 隔离真实模型中，PPT 三阶段与 PDF 小窗口多批均完成；正式 PDF/PPT、手册/计划书也有保存回读及用量结算证据。它们覆盖指定样本，不证明任意长文质量。
- 11-13 PC 大纲编辑与总览同步修复完成。应用类型检查通过，首轮 Overview 相关测试 220/220，最终同步套件 38/38，覆盖修订切换、保存等待期间继续输入和第 501 个文件同步。真实桌面交互与服务同步待验收。
- 持久后台 Overview job 已按用户要求退役，保留现行直接生成、PC 自动文件概览、正式结果和调用账本；历史作业记录不删除。复杂文档的限定条件遗漏、议题密度和多批语义质量需继续验收。

证据目录：`D:/Temp/auralis-overview-cap32k-20261113/`、`D:/Temp/auralis-overview-multibatch-implementation-20261113/`。11-12 历史原始实验已在[实验索引](../archive/overview-experiments/README.md)保存。

现行契约见 [API](../contracts/API.md)、[后端模块](../modules/Backend.md)与[Markdown 替换方案](../archive/design-and-plans/plans/overview/2026-11-12-overview-markdown-replacement.md)。

## Chat 与后端

- Chat 当前使用原生 `tool_calls`，不再使用旧 marker/NDJSON parser。会话绑定读取范围；LEGACY 对话保留查看，继续提问需新建。PC 已接入绑定范围与 UNKNOWN 显式恢复；不能推定 Mobile/Tablet 同步完成。
- 11-13 Chat 修复。PC 在断流后核对原 run，UNKNOWN 恢复保留原轮次的重试身份和新输入。题卡按现行字段读取，旧会话仅供查看。Server 对入队拒绝结算未启动尝试。PC 类型检查和 95 项定向测试通过，Server 分两批通过 61 项。真实桌面、代理与 PostgreSQL 联调待验收。
- `read_source_overview` 只读授权范围内当前正式 SOURCE 总览，缺失/失效正常返回，延续页防版本混用。11-05 PostgreSQL 只读事务与行锁冲突已修源码并有 PG/H2 9/9；真实 Provider 重放和部署对应性须针对当前镜像确认，不沿用当日“未部署”为今天事实。
- 11-11 Chat 收尾、配对和额度边界已有修正：默认及硬上限 12 轮模型调用、20 次工具执行，最后允许轮收尾不再执行新工具。token、费用、独立调用帽和 deadline 仍分别生效。
- Source 恢复、解析接收 SHA 校验、下载元数据和来源已删除知识块编辑均有 11-11 模块记录；详细行为以[后端模块](../modules/Backend.md)为准。
- Suggestions 当前仍是确定性基线，`SuggestionService` 返回空 citations；不可当作真实 LLM/RAG 建议质量已完成。

公开事件、恢复和历史边界见 [Chat Runtime API](../contracts/chat-runtime-api.md)。

## 最近验证记录

**11-16 全流程后续自动化收口**：Server 清理 `target` 后，通过 `scripts/test-server.ps1` 在独立回环 PostgreSQL 与合成 TLS 证书环境执行完整套件，888 项全部通过，0 跳过，runner 退出码 0；`-DskipTests package` 通过。任务临时容器与证书目录已清理，业务数据库和运行中的服务未变更。OpenAPI 19 项及生成流程通过，作业路由已从产物与双端生成类型移除；其他端仅更新生成契约，未检查或修改业务。PC 全量 879/879、定向 69/69，最终契约更新后的构建亦通过。证据：`D:/Temp/auralis-audit-fixes-20261116/server-full-suite-final.log`、`server-final-exit.txt`、`server-package.log`、`pc-build-final-contract.log`。本轮审查要求保留历史作业私有载荷清理，已恢复并验证；无剩余审查阻断。未部署、未新增 GUI/真实 Provider 验收。

登录注册分支的 Server 定向验证含 PostgreSQL 6 项，通过 OpenAPI 与两份生成类型核对。改密回归后 Server 定向 50 项和打包通过。PC 定向 101 项、类型检查和 Windows 前端构建通过，Mobile 协议 27 项和 H5 构建通过。真实双设备及完整三端走查见[问题和审查](IssuesAndReview.md#pc-数据登录排期与复习)。

| 日期与范围 | 已记录结果 | 限制与证据位置 |
| --- | --- | --- |
| 11-13 PC 首页 | 扩展全量首次 843/848；受影响本地优先断言修正后该套件 6/6；类型检查与 Web 构建通过 | 四项基线失败未关闭；`D:/Temp/auralis-dashboard-fixes-20261113/` |
| 11-13 PC 学科改名 | 类型检查、定向 10/10、diff check 通过 | GUI 待验；`D:/Temp/auralis-subject-rename-20261113/` |
| 11-13 PC 文件删除 | 类型检查、109/109 与 155/155 两批回归通过 | GUI 待验；`D:/Temp/auralis-file-delete-selection-20261113/` |
| 11-13 Overview | 自动分批 196 项、长行修正相关 34 项、直接入口 58 项分别通过 | 没有本次完整后端全绿结论；见上节证据目录 |
| 11-12 平台 AI 配置 | 相关 199 项通过、package exit 0；全量 911 项/3 失败/0 错误/2 跳过 | 策略及旧迁移断言未关闭；`D:/Temp/auralis-platform-ai-20261112/report.md` |
| 10-12 Mobile 最近记录 | 协议 24/24、静态扫描、H5 build 通过；type-check exit 2 | 当时因复习生成类型缺失失败，见下方 11-16 修复记录 |
| 11-14 PC 时间线 | 类型检查、Vite 构建通过。分支全量初次 856/860，连续换位修复后定向 232/232、全量 858/862，四项失败均已在分支基线复现。随后日视图落点与文字拖动的定向回归分别 114/114、117/117 | 记录属于各次分支验证，真实 Tauri 完整拖放复测仍开放。证据见 `D:/Temp/auralis-timeline-refactor-20261114/` |
| 11-14 Server 时间线 | 定向 80/80，打包、OpenAPI 与生成类型检查通过。回环 H2 后端经认证 Sync push 覆盖占用拒绝、仅移动源任务及幂等重放 | 分支全量 889 项、2 失败、47 错误、5 跳过。环境与复测边界见[问题和审查](IssuesAndReview.md#pc-数据登录排期与复习)，真实 PostgreSQL 多设备排期仍待验收 |
| 11-13 文档整理 | 170 份非归档、非展示 docs Markdown 相对文件链接无失效，指向本轮六份文档的锚点检查通过，diff check 通过 | 六份整理前原文 SHA-256 保全，49 个原风险 ID 保留；未检查外网链接，未运行业务测试 |
| 11-16 文档与规则重整 | 现行文档收敛至 6 个分类目录共 21 份（含 `docs/README.md`），`archive/` 收拢为 4 个子目录；重构 `AGENTS.md`（新增分支隔离/分步原子提交、根因与影响闭包核查、最终落盘代码验证铁律）并与 `BeforeCoding.md` 严格去重分工 | 纯文档整理，未运行应用测试或构建；带 SHA-256 快照原文保持未改，原有业务代码修改保持未覆盖 |

各行属于不同源码时点和范围，不相加为统一验收。完整命令、退出码和中间失败保留在相应报告及[整理前记录](../archive/snapshots/maintenance-2026-11-13/Status.md)。

## 运行环境与发布

11-16 15:36（香港时间）经用户授权，已从当前工作树重新构建镜像并执行 `docker compose --env-file .env up -d --no-deps backend`。新后端镜像为 `sha256:6337a8a8ca4be3df24f5110a345086d9cdff3cc8b69ec2715982a136b5f68849`；容器 healthy，readiness HTTP 200 / UP。Flyway 校验 46 个迁移，业务库仍为 V46，无需迁移。数据库与文件存储容器未重建，桌面未重启。本次仅验证部署启动与健康，未重新执行真实 Provider/GUI 业务流程。构建日志见 `D:/Temp/auralis-audit-fixes-20261116/backend-image-build.log`。

11-18（本地实测启动）应用户要求在本机启动真实后端联调手机端：更新根目录 `.env`（追加 `:5174` CORS）并重建 `auralis-minio` / `auralis-minio-init`；基于 `Auralis-Server` 本机打包的 `auralis-server-0.1.0-SNAPSHOT.jar` 更新 `auralis-backend:latest` 镜像并重建 `auralis-backend`（容器 `healthy`，`readiness` HTTP 200 `{"status":"UP"}`，`OPTIONS /api/reviews/queue` 返回 `Access-Control-Allow-Origin: http://localhost:5174`，未鉴权 `GET /api/reviews/queue` 返回 `401`）；同步启动 `Auralis-Mobile` H5 开发服务（`http://localhost:5174/` HTTP 200）。真实页面交互与业务验收待用户实测。

改动环境、构建或重启前须核对实际配置与运行镜像；本次整理没有读取密钥、改数据或重启进程。部署、诊断和本地依赖恢复分别见[部署指南](../operations/Deployment.md)与[Runbook](../operations/Runbook.md)。

## 下一步与维护

1. 按问题登记推进剩余 correctness 与门禁项；知识块迟到发布已有源码修复，持久后台 Overview job 已退役。移动端 4 项类型错误已关闭，工作区复习已接入现行接口，真机验收继续跟踪。
2. 本轮 PC/Server 自动化已通过；后续按新增改动选择回归范围，保留与本轮验证的差异。
3. 在本轮单设备主流程与双账号切换已获用户确认的基础上，补齐真实 Tauri 资料异常、排期/复习冲突、Chat 取消恢复和双设备验收；Mobile/Tablet 分端验收。
4. 补齐真实 Provider/MinIO 异常、安全专项、安装升级、备份恢复与发布演练。
5. Chat 思考过程展示内容调优按用户要求继续保留为待办；本轮未采集具体样例或确认成因，见[问题登记](IssuesAndReview.md#chat检索与-ai-安全)。

更新时改写对应模块摘要及最近证据，不在标题前追加日期流水。已发生的过程进入 [Changelog](../operations/Changelog.md)或任务报告；风险仅在满足关闭条件后从[开放清单](IssuesAndReview.md)移出。

## 手机优先：后端首步（2026-11-16）

修复无 SHA 上传经服务端补算后的原请求幂等重放；UPLOADING/FAILED 重试保留原校验要求，READY 不重新签发 PUT。源码和两项行为回归已完成。现有 Task、Review、Focus、Source/Asset 和 ParsedDocument 接口作为后续手机接入基础，不新增手机/平板专属后端。

最终 `mvnw.cmd -B -ntp -DskipTests compile` 通过；`-Dtest=AssetShaBackfillTests,SourceAssetRelationServiceTests,ParsedDocumentCompleteTests,FocusSessionControllerTests,ReviewLifecycleServiceTests,StatsControllerTests,CoreDomainControllerTests test` 60/60，通过；`scripts/check-openapi.ps1` 运行时契约及双端 SDK 比对通过。唯一只读 reviewer：BLOCKER 0、IMPORTANT 0、OPTIONAL 0。证据：`D:/Temp/auralis-mobile-backend/`。

本轮无 DTO/数据库/客户端改动，未运行前端类型检查、全量 Server、真实 MinIO/Provider 或 GUI/真机验收，未部署或重启服务。用户级 weekly 仍按现行 UTC 七天；本地自然日趋势与对象存储事务边界见问题登记，未在本轮关闭。

## 手机优先：后端时区与资料事务（2026-11-16）

用户级 weekly 按显式 IANA 时区划分连续七个自然日，省略仍用 UTC。对象存储 HEAD、流式 SHA 校验、解析载荷读取与过期清理脱离数据库事务；短事务重新验证活动账号、资料修订及状态，解析接收、更新资料与索引入队原子提交。失败 Asset 保留供同键重传。无数据库迁移。

后端编译、68 项定向测试、OpenAPI 19 项与双端生成类型一致性检查通过；PC 类型检查及相关消费者 23 项通过，Mobile 协议 28 项通过，类型检查仍是生成前复现的 4 项既有错误。`scripts/test-server.ps1` 在任务专用 PostgreSQL 和 TLS 测试环境通过全量 902 项（0 失败、错误、跳过），`mvnw.cmd -B -ntp -DskipTests package` 通过；唯一只读审查无未解决问题。日志位于 `D:/Temp/auralis-backend-followup/`。

本轮未部署或重启应用，未修改手机/平板页面。真实移动端接入与慢网、设备交接验收分别进行。

## 手机和平板阅读接口（2026-11-16）

共享后端新增到期复习队列和学科资料分页。复习读取支持跨学科，学科资料分页支持只加载当前学科。用户级统计概览和周统计在同一个读取快照上汇总，另一设备提交专注记录时，当前响应的时长和次数使用一致的读视图。

后端定向 50 项通过，含 PostgreSQL 并发统计测试。OpenAPI 19 项和双端 SDK 一致性检查通过，后端打包通过。PC 类型检查和学科复习测试 54 项通过，Mobile 协议测试 28 项通过。Mobile 类型检查仍有 4 条已登记错误，与此前输出逐行一致。日志位于 `D:/Temp/auralis-mobile-read-apis/`。

手机的复习入口和平板资料目录仍待客户端接入与真机验收。运行环境尚未部署本次提交。

## 手机和平板学习统计（2026-11-16）

手机统计页、平板仪表盘共用五项核心指标。个人资料页集中账号与设置，平板复习页聚焦本轮进度。静态检查、指标映射回归 1 项、移动端协议 28 项、H5 和微信小程序构建通过。类型检查仍有 4 项已登记错误，与既有基线逐行一致。运行验证尚待真机验收。日志位于 `D:/Temp/auralis-statistics-simplification/`。

## 手机和平板类型修复（2026-11-16）

移动端类型检查通过，原 4 项错误归零。独立复习接入现行到期队列和生命周期，待确认命令可在同设备重新打开页面后重试。平板创建知识块后按预生成 ID 选中新条目。静态检查、移动端协议与复习回归 29 项、平板逻辑测试、H5 与微信小程序构建通过。日志位于 D:/Temp/auralis-mobile-type-fixes/。独立复习与知识块创建未做真机验收。

平板工作区的「复习」已使用同一套到期队列、翻面核对、反馈确认和本机重试。队列限于当前学科。类型检查、静态检查、移动端 31 项测试、平板逻辑测试及 H5/微信小程序构建通过。学科分页、切换后的迟到响应、跨入口恢复及学科计数已纳入回归。真机走查待进行，验证日志位于 D:/Temp/auralis-tablet-workspace-review/。

## Mobile / Tablet 禅意风格重构、排版与界面打磨及审查收口（2026-11-17）

在保持 `Auralis-Server` 与 `Auralis-PC` 零修改的前提下，在独立分支 `refactor/mobile-tablet-pc-style` 先后完成 6 步基础重构提交（`d4678dc`、`528417e`、`77292c1`、`a9f075c`、`c190308`、`853ec54`）与 3 步体验/排版/架构精修提交（`051a1bb`、`bc6f4f5`、`4214e19`）：
1. **统一视觉令牌、堆叠架构与共享原语**：对齐 `Auralis-PC` 浅色燕麦禅意配色与 DM Sans/Inter 字体回退栈，修复 H5 `<uni-button>` / `<uni-input>` 原生外观、`.uni-picker-container` 层级及 `exitingRoute` 切页防闪烁；新增 `AppPageLayout` `#overlay` 插槽彻底解决底部抽屉被浮动 `AppTabBar` 遮挡，新增 `composables/useEscapeKey.ts` 支持 H5 按 `Escape` 关闭浮层，抽取 `ZenWeekStrip.vue` 与 `ZenTaskRow.vue`，并使 `StudyMetrics` 兼顾平板「个人中心」双列视觉平衡。
2. **Markdown TeX 数学排版与安全加固**：在 `utils/markdown.ts` 内建 `<rich-text>` 兼容的无外网依赖 LaTeX 排版渲染器（分式、根号、上下标、`TEX_SYMBOL_MAP` 精确查找、防冲突哨兵占位符与 `plainMarkdownExcerpt` 纯文本摘录）及严格的链接内联解析 / `renderer.image` 安全协议过滤；补充 `scripts/r4-markdown-math.test.mjs` 行为回归。
3. **手机与平板主体页及三栏工作区精修**：清理跨页面冗长标语与提示标签，对齐 AI 配额剩余额度进度条与数字读数（`remainingTokens / limitTokens`），修复 `tablet/pomodoro` 与手机垂直居中性，收口 `WorkspaceCenterReader` 单行 `54px` 四标签头部与 `?id=` / `?subjectId=` 双参数入参、修复资料预览名称/扩展名识别与 `reloadAll()` 状态顺序、修复 `reviewSaveError && !activeCard` 持久化待保存复习死锁。
4. **最终代码验证边界**：上述最终落盘代码已通过 `vue-tsc --noEmit`、`check:r4-mobile`（76 文件）、`check-tablet-sidebar-transition.mjs`（120ms < 160ms）、`test:r4-mobile`（46/46）、`test:tablet`、`build:h5` 与 `build:mp-weixin` 全部 7 项自动化验证（日志 `D:/Temp/auralis-mobile-awwwards-20261117/final-verification-post-review.log`），并通过唯一只读代码审查与 3 轮基于本地模拟后端预览服务的 H5 Chromium 多视口（`390x844`、`375x667`、`1280x820`、`820x1180`、`680x800`）视觉与 DOM 检查；微信开发者工具、物理手机/平板真机触控、真实 MinIO 预签名域名、WSS/SSE 断流与弱网双端同步仍需真实后端联调验收。

## 端到端用户体验与后端 BYOK / CORS 修复（2026-11-25）

- **Server 修复与验证**：修复 `OpenAiCompatibleProvider.complete` 对 `<= 0` 超时参数透传导致 `/api/ai/settings/{provider}/test-connection` 必报 502 的问题，新增 `SiliconFlowAiProvider` 注册 Bean，更新 `AiSettingsService.resolve` 对 `OPENAI_COMPATIBLE` 按 `updatedAt` 倒序选用已保存的有效 BYOK 槽位（含 `OPENAI_COMPATIBLE` / `DEEPSEEK` / `SILICONFLOW`），并将 `WebConfiguration` CORS 切换为 `.allowedOriginPatterns(...)` 扩展默认本地来源至 `:5174` / `127.0.0.1`（局域网真机联调仍按精确来源配置，避免宽泛通配串放宽凭证策略）。服务端定向 AI 套件 `AiSettingsServiceTests`、`AiSettingsByokResolutionTests`、`AiProviderDiscoveryServiceTests`、`AiProviderContractTests`、`AiProviderResilienceTests`、`AiProviderSecurityTests` 共 42/42 通过。**待联调事项**：需本地重建 `auralis-backend` Docker 镜像使后端 Java/YAML 改动生效。
- **Mobile / Tablet 体验修复与验证**：修复排期时间冲突被静默回退与提醒缺失、未同步离线任务关联专注记录因 404 误丢、WebSocket `OVERVIEW_UPDATED` / `TASK_UPDATED` / `KNOWLEDGE_UPDATED` 未分发、`ProblemDetails` 与 `'AI stream failed'` 英文直出、`useAiUsage` 重复请求与错误态清屏、上传禁用 `Content-Length` 头与 300s 超时及空文件拦截、跨 Tab 返回栈与工作区删除回退、全局登录守卫与 `@confirm` 提交、弹窗高度与零学科快建、AI 会话版本 409 重试与防重复气泡、工作区文档阅读器 `v-show` 保活、`StudyMetrics` 5 格骨架与用户作用域缓存，以及冷启动空白闪烁和手机专注页安全边距。前端通过 `vue-tsc --noEmit`、`check:r4-mobile`（84 文件）、`test:r4-mobile`（129/129）、`test:tablet`（3 组脚本）、`check-tablet-sidebar-transition.mjs`、`build:h5` 与 `build:mp-weixin`。真实 Docker 后端与物理机 H5 / 小程序端到端实测仍待用户验收。
