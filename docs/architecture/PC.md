---
updated: 2026-12-22
status: active
scope: PC 技术栈、解耦目录、15 个 Store、本地同步、原生层与命令
---

# Auralis PC 桌面端模块说明

`Auralis-PC` 是基于 Vue 3、Vite 8 与 Tauri 2 的 Windows x64 纯原生 SQLite 桌面客户端（`com.auralis.app`）。

> [!NOTE]
> 默认窗口 `1280×800`（最小 `960×600`，`decorations: false`，`dragDropEnabled: false`），发布包目标为 `msi`；非 Tauri 运行时抛出 `DESKTOP_TAURI_REQUIRED`。

## 技术栈

下表列出前端与原生层的核心依赖：

| 层级 | 主要技术与包 |
| :--- | :--- |
| 前端框架 | Vue `3.5`、Vue Router `4.6`、Pinia `3.0`、Vite `8.0`、TypeScript `6.0` |
| UI 与图标 | Element Plus `2.13`、`@tabler/icons-vue` |
| 文档与渲染 | `@file-viewer/vue3`、`pdfjs-dist`、`marked`、`katex`、`dompurify` |
| 字体与内核 | `@fontsource-variable/{dm-sans,inter,fira-code}`、`@auralis/local-core` |
| Rust 核心 | Tauri `2.11`、`tauri-plugin-sql`、`sqlx`、`reqwest`（`rustls`） |
| 加密与密钥 | `aes-gcm`、`sha2`、`flate2`、`keyring` |

## 解耦目录结构

主要目录职责如下：

```text
Auralis-PC/
├── src/
│   ├── views/
│   │   ├── Dashboard/          # index.vue + formatters + shared.css + 4 composables + 5 子组件
│   │   ├── Asset/              # index.vue + types/formatters + shared.css + 4 composables + 7 子组件
│   │   ├── Profile/            # index.vue（含 AI 设置/用量）+ 2 composables + 4 子组件
│   │   ├── SubjectWorkspace/   # index.vue（含 Chat/Overview/Notes）+ 3 composables + 6 子组件
│   │   ├── SubjectHall/        # index.vue
│   │   ├── Timeline/           # index.vue
│   │   ├── Pomodoro/           # index.vue
│   │   └── Login/              # index.vue + loginProblemPresentation.ts
│   ├── components/subject/     # SubjectReviewPane.vue + review/* + Stats + CreateModal + NoteEditor
│   ├── composables/            # useFileRegistration.ts、useZenTooltip.ts
│   ├── store/                  # 15 个 Pinia Store
│   ├── services/               # localCore 桥接、localSchema（5 PC 扩展表）、同步与解析服务
│   ├── api/                    # generated/schema.ts + 领域 API 客户端
│   ├── router/                 # index.ts（8 路由 + 通配重定向）
│   └── styles/                 # 语义令牌与明暗主题
├── src-tauri/src/              # 12 个 Rust 模块
├── ocr-sidecar/                # Python PyInstaller 离线 OCR Sidecar 与单测
└── scripts/                    # check-r4-pc.mjs、75 个测试套件与 OCR 打包校验脚本
```

## Pinia Store 职责

`src/store/` 下共维护 15 个 Store：

| Store | 核心职责 |
| :--- | :--- |
| `useAuthStore` | 登录态、令牌、`loginGeneration` 及统一认证门面 |
| `useSyncStore` | 持有 `PcSessionRuntime` 与 5 通道 `SyncCoordinator`，处理重置与冲突 |
| `useSubjectStore` | 学科本地优先 CRUD、结课状态与筛选排序 |
| `useSourceStore` | 来源管理、重解析触发与处理状态投影 |
| `useKnowledgeStore` | 知识块本地 CRUD、检索与跨学科移动 |
| `useNoteStore` | `NOTE` 一等同步资源、版本冲突与 AI 更新桥接 |
| `useTaskStore` | 任务排期 CRUD、逾期自动完成与日程校验 |
| `useAssetStore` | 资产导入、上传队列状态与引用解析 |
| `useReviewStore` | FSRS-6 状态、设置、评分、`Ctrl+Z` 撤销与云端冲突采用 |
| `useStatsStore` | 封装 `LocalQueryService` 输出本地实时统计 |
| `usePomodoroStore` | 设备计时器持久化与跨端专注会话投影 |
| `useChatStore` | 协议 1 会话、运行、SSE 渲染、取消与 `UNKNOWN` 恢复 |
| `useDocumentProcessingStore` | 后台解析/OCR 任务队列状态与手动恢复 |
| `useSettingsStore` | 主题、紧凑模式、字号、语言、`autoSync` 与 `autoOverview` |
| `useWorkspaceNavStore` | 工作区左导轨原位切换与二级抽屉悬浮/固定状态 |

## 本地数据库、会话冻结与五通道同步

- **Schema v18（23 表）**：`@auralis/local-core` 创建 18 张核心表，`src/services/localSchema.ts` 附加 5 张 PC 扩展表；详情见 [Database.md](../contracts/Database.md)。
- **单连接池与串行化**：Rust `initialize_local_database_pool` 固定连接池为 `max_connections = 1`。
  - 启用 `WAL`、`synchronous = NORMAL`、`busy_timeout = 5000ms`；JS 侧再经 `LocalSqlQueue` 串行化。
- **`FreezableSqlDatabase` 三态冻结**：状态经 `active → draining → frozen` 演进；冻结后仅放行 `ROLLBACK`，其余语句抛出 `SessionDatabaseFrozenError`。
- **退出排空顺序**：`dispose(reason)` 依次执行 `beforeFreeze` → 中止信号 → 取消调度器 → `disposeAndDrain()` → 停扩展 → `syncCoordinator.disposeAndWait()`。
- **重置屏障**：`beginLocalDatabaseResetBarrier` 阻断重置期裸库回退，防止旧异步结果污染新会话。
- **5 通道 `SyncCoordinator`**：统筹 `asset`、`core`、`review`、`overview`、`focus` 通道（默认 500 ms 去抖单飞）。
  - 错误暴露优先级：`core > asset > review > overview > focus`。
- **依赖与级联**：`focus`/`review`/`overview` 含依赖变更时先补跑 `core`；`hadSnapshotReset` 级联全部业务通道；`review` 遇陈旧版本冲突触发一次 `core + review` 补跑。
- **实时路由**：`FOCUS_UPDATED` → `focus (pull_only)`；`REVIEW_UPDATED` → `review`；`OVERVIEW_UPDATED` → `overview`；其余 → `core`。
- **复习撤销与冲突**：本地 `pending` `RECORD` 撤销直接删意图并重置 `review_sync_seq = 0`；拉取跳过活跃意图目标，推送前重认领防复活；`adoptCloudBlockState` 先拉满云端页再归档冲突。

## 双轨流式吐字调速

`smoothStreamBuffer.ts` 由 `performance.now()` 驱动（单帧 `deltaSeconds <= 80ms`），采用 5 段连续目标速率函数与排空公式，空池/`flush`/`reset` 强制复位 `currentSpeed = minSpeed`：

| 轨道（字/秒） | `minSpeed` | `baseSpeed` | `maxSpeed` | `finishSpeed` | `damping` |
| :--- | ---: | ---: | ---: | ---: | ---: |
| 正文 | 14 | 28 | 105 | 58 | 3.8 |
| 思考 | 18 | 38 | 125 | 76 | 4.2 |

## Tauri 原生层与 CSP

`src-tauri/src/` 包含 12 个 Rust 模块：

| 模块 | 核心职责 |
| :--- | :--- |
| `main.rs` / `lib.rs` | 入口、插件注册、`.setup()` 单实例锁与暂存回收、`RunEvent::Exit` 停机 |
| `single_instance.rs` | 加锁 `auralis.instance.lock`，经 `auralis.instance.meta` 聚焦既有窗口并退出 |
| `http_client.rs` | 共享 `reqwest::Client`（`rustls`、禁重定向），动态读取环境变量与系统代理 |
| `window_theme.rs` | 原生窗口明暗主题同步 |
| `local_database.rs` | 单连接 SQLite 连接池初始化 |
| `crypto.rs` | OS Keyring 32B AES-256-GCM 主密钥存取与 `SeqCst` 零化擦除 |
| `local_asset_store.rs` | 未加密原始文件库（50 MiB 上限、SHA-256、Raw Binary IPC、7 天隔离） |
| `document_cache.rs` | 4 MiB 分块 gzip + AES-256-GCM 缓存（`AURL1`/`AURC1`、AAD 绑定） |
| `document_packager.rs` | 生成 `parsed-document-v1` 上传包与免重解析重绑 |
| `document_upload.rs` | 支持 `CancelSignal` 取消的预签名直传 PUT |
| `ocr_sidecar.rs` | 受管 OCR 进程（Job Object 必杀、独立 `TEMP/TMP`、UTF-8 帧协议） |

- **OCR 硬限额**：`MAX_IMAGE_BYTES = 20 MiB`、`MAX_TIMEOUT_MS = 120s`、`MAX_QUEUE_DEPTH = 1`、`MAX_RESTARTS = 2`。
  - 输出上限：`MAX_STDOUT_LINE_BYTES = 512 KiB` 与 20 行 stderr 环形缓存。
- **动态代理绕过**：优先读取 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`/`NO_PROXY`，其次读取注册表 `HKCU\...\Internet Settings`（支持 `<local>`、CIDR 与多段 IPv4 通配符）。

`src-tauri/tauri.conf.json` 启用的严格 CSP 策略如下：

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:;
connect-src 'self' ipc: http://ipc.localhost blob: data: http: https: ws: wss:;
object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
```

## 开发与验证命令

在 `Auralis-PC/` 目录运行前端开发、检查、全量测试与构建：

```powershell
npm ci
npm run tauri dev
npm run type-check
npm run check:r4-pc
npm run test:r4-pc
npm run build
```

在 `Auralis-PC/src-tauri/` 目录验证 Rust 原生模块：

```powershell
cargo check --tests
cargo test
```

运行 Python OCR Sidecar 单测与打包校验：

```powershell
python -m unittest discover -s ocr-sidecar/tests -v
pwsh -File scripts/build-ocr-sidecar.ps1
node scripts/verify-ocr-bundle.mjs
```

在仓库根目录构建 Windows MSI 正式包：

```powershell
pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl <url> -WsBaseUrl <ws-url>
```
