# Auralis PC 桌面端模块说明

更新时间：2026-12-22

文档状态：现行

权威范围：PC 技术栈、解耦后目录结构、15 个 Store、`@auralis/local-core` v18 集成、12 个 Rust 原生模块、OCR Sidecar、CSP 与开发验证命令

事实来源：`Auralis-PC/package.json`、`Auralis-PC/src/`、`Auralis-PC/src-tauri/`、`Auralis-PC/ocr-sidecar/` 与 `packages/local-core/`

## 技术栈

- **前端**：Vue `3.5`、Vue Router `4.6`、Pinia `3.0`（+ `pinia-plugin-persistedstate`）、Vite `8.0`、TypeScript `6.0`、`vue-tsc`、Element Plus `2.13`、`@tabler/icons-vue`、`@file-viewer/vue3` / `vue3-full`、`pdfjs-dist`、`marked`、`katex`、`dompurify`、`jszip`、`axios`、`@fontsource-variable/{dm-sans,inter,fira-code}`、`@auralis/local-core`（`file:../packages/local-core`）。
- **原生 / Rust（Tauri `2.11`）**：`tauri-plugin-sql`（SQLite）、`tauri-plugin-log`、`sqlx`（SQLite 单连接池）、`reqwest`（`rustls`，动态系统代理）、`aes-gcm`、`sha2`、`flate2`、`keyring`（`windows-native`）、`windows-sys`（JobObjects / Registry / WindowsAndMessaging）。
- **运行约束**：仅支持 Tauri 桌面运行时（非 Tauri 环境抛出 `DESKTOP_TAURI_REQUIRED`）；应用标识 `com.auralis.app`，默认窗口 `1280×800`（最小 `960×600`，无边框 `decorations: false`，`dragDropEnabled: false`），发布包目标为 `msi`。

## 解耦后目录结构

```text
Auralis-PC/
├── src/
│   ├── views/
│   │   ├── Dashboard/          # index.vue + formatters + shared.css + 4 composables + 5 子组件
│   │   ├── Asset/              # index.vue + types/formatters + shared.css + 4 composables + 7 子组件
│   │   ├── Profile/            # index.vue（含 AI 设置/用量）+ errors/messages/css + 2 composables + 4 子组件
│   │   ├── SubjectWorkspace/   # index.vue（含 AI Chat/Overview/Notes 桥接）+ 3 composables + 6 子组件
│   │   ├── SubjectHall/        # index.vue
│   │   ├── Timeline/           # index.vue
│   │   ├── Pomodoro/           # index.vue
│   │   └── Login/              # index.vue + loginProblemPresentation.ts
│   ├── components/subject/     # SubjectReviewPane.vue + review/{Dashboard,SessionView,SessionSummary,useReviewSession,reviewMessages} + SubjectStatsPane + SubjectCreateModal + WorkspaceNoteEditor
│   ├── composables/            # useFileRegistration.ts、useZenTooltip.ts
│   ├── store/                  # 15 个 Pinia Store（见下表）
│   ├── services/               # localCore 桥接、localSchema（5 PC 扩展表）、localDb、sessionRuntime、文档解析/处理、AI 流式与同步封装
│   ├── api/                    # 生成契约 generated/schema.ts + 领域 API 客户端
│   ├── router/                 # index.ts（8 路由 + 通配重定向）
│   └── styles/                 # 语义令牌与明暗主题
├── src-tauri/src/              # 12 个 Rust 模块（见下文）
├── ocr-sidecar/                # Python PyInstaller 离线 OCR（main.py、engine.py、protocol.py、auralis-ocr.spec、tests/）
└── scripts/                    # check-r4-pc.mjs、75 个 .test.mjs 回归套件、build-ocr-sidecar.ps1、verify-ocr-bundle.mjs
```

## 15 个 Pinia Store 职责

| Store | 核心职责 |
| --- | --- |
| `useAuthStore` | 登录态、令牌、刷新、`loginGeneration` 及对 `Profile`/`Login` 暴露的统一认证门面 |
| `useSyncStore` | 持有 `PcSessionRuntime` 与 5 通道 `SyncCoordinator`，处理 `resetOfflineData` 与冲突采用 |
| `useSubjectStore` | 学科本地优先 CRUD、结课状态与筛选排序 |
| `useSourceStore` | 来源管理、重解析触发与处理状态投影 |
| `useKnowledgeStore` | 知识块本地 CRUD、检索与跨学科移动 |
| `useNoteStore` | `NOTE` 一等同步资源 CRUD、版本冲突与 Overview 待处理 AI 更新桥接 |
| `useTaskStore` | 任务与排期本地 CRUD、逾期自动完成与日程校验 |
| `useAssetStore` | 资产导入、上传队列状态与引用解析 |
| `useReviewStore` | FSRS-6 状态、学科设置、评分、`Ctrl+Z` 撤销与云端冲突采用（经 `SyncCoordinator`） |
| `useStatsStore` | 封装 `@auralis/local-core` `LocalQueryService` 输出本地实时统计 |
| `usePomodoroStore` | 设备级计时器持久化与跨端专注会话投影 |
| `useChatStore` | 协议 1 会话、运行、SSE 流式渲染、取消与 `UNKNOWN` 显式恢复 |
| `useDocumentProcessingStore` | 后台解析/OCR 任务队列状态与手动恢复 |
| `useSettingsStore` | 主题、紧凑模式、字号、语言、`autoSync` 与 `autoOverview` 偏好 |
| `useWorkspaceNavStore` | 学科工作区左导轨原位切换与二级抽屉悬浮/固定状态 |

## 本地数据库与单轨会话运行时

- **Schema v18（23 张表）**：通过 `packages/local-core/src/schema.ts` 创建 18 张核心表，经 `src/services/localSchema.ts` 附加 5 张 PC 扩展表（`document_processing_jobs`、`local_asset_files`、`local_asset_sync_jobs`、`local_source_drafts`、`local_parsed_documents`）。详见 [Database.md](../contracts/Database.md)。
- **单连接池与串行化**：Rust `initialize_local_database_pool` 将 SQLx 连接池固定为 `max_connections = 1`（`WAL`、`synchronous = NORMAL`、`busy_timeout = 5000ms`），确保裸 SQL 事务落于同一连接；JS 侧再经 `LocalSqlQueue` 串行化访问。
- **单轨会话与 `FreezableSqlDatabase`**：`PcSessionRuntime` 继承 `UserSessionRuntime`，统一持有独立 `Symbol` 键、`AbortController`、`SyncRequestScopeTicket`、`FreezableSqlDatabase`（`active → draining → frozen` 三态；已冻结仅放行 `ROLLBACK`，其余抛 `SessionDatabaseFrozenError`）、7 个作用域仓储与 `focusSyncService`。`dispose(reason)` 依次执行 `beforeFreeze` → 中止信号 → 取消调度器 → `db.disposeAndDrain()` → 停扩展 → `syncCoordinator.disposeAndWait()`；`beginLocalDatabaseResetBarrier` 阻断重置期裸库回退。
- **5 通道 `SyncCoordinator`**：统筹 `asset` / `core` / `review` / `overview` / `focus`（错误暴露优先级 `core > asset > review > overview > focus`；`SyncScheduler` 默认 500 ms 去抖单飞，手动触发可升级在途后台 pass）。
  - 依赖自动升级：`focus`/`review`/`overview` 存在依赖变更时先补跑 `core`。
  - 级联与单次升级：`core` 触发 `hadSnapshotReset` 级联 `overview`+`review`+`focus (push_pull)`；`SUBJECT`/`SOURCE` 变更级联 `overview`；`SUBJECT`/`KNOWLEDGE_BLOCK` 变更级联 `review`；`review` 单独遇 `RESOURCE_VERSION_CONFLICT`（`deferReviewOnStaleCoreVersion`）时触发一次 `core + review` 补跑。
  - 实时路由：`FOCUS_UPDATED` → `focus (pull_only)`；`REVIEW_UPDATED` → `review`；`OVERVIEW_UPDATED` → `overview`；其余 → `core`。
  - 复习撤销与冲突保护：`pending` 本地 `RECORD` 撤销直接删意图并重置 `review_sync_seq = 0`；拉取 `/api/reviews/changes` 跳过活跃本地意图目标，推送前重新认领防复活已撤销意图；`adoptCloudBlockState` 先拉满云端页再归档目标冲突。
- **双轨流式吐字调速（`smoothStreamBuffer.ts`）**：`performance.now()` 驱动，单帧 `deltaSeconds <= 80ms`，5 段连续单调目标速率函数，排空公式 `min(maxSpeed, max(finishSpeed, baseSpeed + remaining * 0.55))`，空池/`flush`/`reset` 强制复位 `currentSpeed = minSpeed`：
  - **正文轨道**：`min=14 / base=28 / max=105 / finish=58` 字/秒，`damping=3.8`。
  - **思考轨道**：`min=18 / base=38 / max=125 / finish=76` 字/秒，`damping=4.2`。

## Tauri 原生层（12 个 Rust 模块）与 CSP

| 模块 | 职责 |
| --- | --- |
| `main.rs` / `lib.rs` | 入口、插件注册、`.setup()` 单实例加锁与暂存回收、`RunEvent::Exit` 统一停机 |
| `single_instance.rs` | 按数据目录加锁 `auralis.instance.lock`，通过 `auralis.instance.meta` 聚焦既有窗口并退出新实例 |
| `http_client.rs` | 共享 `reqwest::Client`（`rustls`，禁重定向），动态读取环境变量与 Windows 注册表代理（含多段通配符绕过） |
| `window_theme.rs` | 原生窗口明暗主题同步 |
| `local_database.rs` | `initialize_local_database_pool` 单连接 SQLite 池初始化 |
| `crypto.rs` | OS Keyring（`service="auralis"`, `user="master_key"`）32B AES-256-GCM 主密钥存取与易失性写 + `SeqCst` 零化擦除 |
| `local_asset_store.rs` | 原始文件以**未加密**内容寻址写入 `{app_data_dir}/assets/...`（50 MiB 上限、SHA-256 校验、Raw Binary IPC、共享读锁、staging/7 天 quarantine 与崩溃对账） |
| `document_cache.rs` | 解析块（`<= 100k` 字符/块，gzip）经 4 MiB 分块 + AES-256-GCM（12B nonce + 作用域 AAD）加密缓存为 `AURL1`（本地 512 MiB/200x 限）与 `AURC1`（上传包）；启动清理超 1h 孤立 `.tmp` |
| `document_packager.rs` | 生成 `parsed-document-v1` 上传包并支持 `document_local_cache_bind` 免重解析重绑 |
| `document_upload.rs` | 支持 `CancelSignal` 取消的预签名直传 PUT |
| `ocr_sidecar.rs` | 受管 Python OCR 进程（Windows Job Object 必杀、独立 `TEMP/TMP` 并在启动清理旧 `_MEI*`/`launch-*`、`MAX_IMAGE_BYTES=20 MiB`、`MAX_TIMEOUT_MS=120s`、`MAX_QUEUE_DEPTH=1`、`MAX_RESTARTS=2`、`MAX_STDOUT_LINE_BYTES=512 KiB`、20 行 stderr 环形缓存、UTF-8 帧协议与 `fd 1 → stderr` 重定向） |

**严格 CSP（`src-tauri/tauri.conf.json`）**：

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:;
connect-src 'self' ipc: http://ipc.localhost blob: data: http: https: ws: wss:;
object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
```

## 开发、检查、测试与构建命令

- **前端（`Auralis-PC/`）**：
  - 安装与开发：`npm ci`、`npm run dev`、`npm run tauri dev`
  - 类型与静态守卫：`npm run type-check`（`vue-tsc -b`）、`npm run check:r4-pc`（扫描 `src/`、`src-tauri/src/`、`../packages/local-core/src` 禁令，含 `crypto.subtle` 与外部 Google Fonts）
  - 全量行为测试：`npm run test:r4-pc`（Node `--experimental-strip-types --test` 运行全部 **75** 个 `.test.mjs` 套件）
  - 构建：`npm run build`（`vue-tsc -b && vite build`）、`npm run tauri -- build --no-bundle`
- **Rust（`Auralis-PC/src-tauri/`）**：`cargo check --tests`、`cargo test`
- **Python OCR Sidecar（`Auralis-PC/ocr-sidecar/`）**：`python -m unittest discover -s tests -v`；打包与校验（`Auralis-PC/`）：`pwsh -File scripts/build-ocr-sidecar.ps1`、`node scripts/verify-ocr-bundle.mjs`
- **Windows MSI 正式发布（仓库根目录）**：`pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl <url> -WsBaseUrl <ws-url>`（详见 [Deployment.md](../ops/Deployment.md)）
