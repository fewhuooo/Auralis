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
| `useNoteStore` | `NOTE` 独立同步资源、版本冲突与 AI 更新桥接 |
| `useTaskStore` | 任务排期 CRUD、逾期自动完成与日程校验 |
| `useAssetStore` | 资产导入、上传队列状态与引用解析 |
| `useReviewStore` | FSRS-6 状态、设置、评分、`Ctrl+Z` 撤销与云端冲突采用 |
| `useStatsStore` | 封装 `LocalQueryService` 输出本地实时统计 |
| `usePomodoroStore` | 设备计时器持久化与跨端专注会话投影 |
| `useChatStore` | 协议 1 会话、运行、SSE 渲染、取消与 `UNKNOWN` 恢复 |
| `useDocumentProcessingStore` | 后台解析/OCR 任务队列状态与手动恢复 |
| `useSettingsStore` | 仅管理 `isDark`（主题）、`fontSize`（字号）与 `compactLayout`（紧凑布局） |
| `useWorkspaceNavStore` | 工作区左导轨原位切换与二级抽屉悬浮/固定状态 |

> [!NOTE]
> `autoSync` 与 `autoOverview` 偏好维护在 `src/services/desktopPreferences.ts`，界面语言配置维护在 `src/i18n`。

## 本地数据库、会话冻结与五通道同步

- **Schema v18（23 张表）**：`@auralis/local-core` 创建 18 张核心表，`src/services/localSchema.ts` 附加 5 张 PC 扩展表；详情见 [Database.md](../contracts/Database.md)。
- **单连接池与串行化**：Rust `initialize_local_database_pool` 将连接池固定为 `max_connections = 1`，开启 `WAL`（预写日志提升读写性能）、`synchronous = NORMAL` 与 `busy_timeout = 5000ms`（遇锁最多等待 5 秒）；JS 侧再经 `LocalSqlQueue` 串行化访问。
- **`FreezableSqlDatabase` 三态冻结**：状态经 `active → draining → frozen` 演进；任何外部调用在非 `active` 态都会抛出 `SessionDatabaseFrozenError`，仅 `transaction()` 内部出错捕获时直接向底层连接执行 `ROLLBACK` 清理。
- **退出排空与重置屏障**：`dispose(reason)` 在 `reason === 'reset'` 时跳过 `beforeFreeze`，中止信号并取消调度器后，并发启动数据库排空、停止已注册会话扩展（如文档处理队列与实时连接）与同步协调器排空，并通过 `Promise.allSettled` 统一等待；重置期间通过 `beginLocalDatabaseResetBarrier` 防止迟到回调绕过已冻结会话直接写入底层 SQLite。
- **5 通道 `SyncCoordinator`**：统筹 `asset`、`core`、`review`、`overview`、`focus`（错误暴露优先级 `core > asset > review > overview > focus`）。后台同步默认 `500 ms` 防抖合并，且同一时刻仅运行一个同步周期（单飞执行），期间新请求合并并在本轮结束后自动续跑。
- **依赖与级联**：`focus`/`review`/`overview` 存在依赖变更时先补跑 `core`；`hadSnapshotReset` 级联全部业务通道；`review` 遇陈旧版本冲突时触发一次 `core + review` 补跑。
- **实时路由**：`FOCUS_UPDATED` → `focus (pull_only)`；`REVIEW_UPDATED` → `review`；`OVERVIEW_UPDATED` → `overview`；其余 → `core`。
- **复习撤销与冲突**：本地 `pending` `RECORD` 撤销直接删意图并重置 `review_sync_seq = 0`；拉取云端变更时跳过仍有未完成离线操作的目标知识块，推送前重新从库认领以防已撤销意图误推复活；`adoptCloudBlockState` 先拉满云端页再归档目标冲突。

## 双轨流式吐字调速

`smoothStreamBuffer.ts` 由 `requestAnimationFrame` 回调帧时间戳驱动（单帧上限 `deltaSeconds <= 80ms`），采用 5 段连续目标速率函数与排空公式，缓冲清空/`flush`/`reset` 时强制复位 `currentSpeed = minSpeed`；参数分别配置于 `ChatContentRenderer.vue` 与 `ChatProcessArea.vue`：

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
| `crypto.rs` | 在 Windows 凭据库存取 32 字节主密钥，用完经易失写与内存屏障（`SeqCst`）覆零防残留 |
| `local_asset_store.rs` | 按账号与设备隔离明文存放原始文件（便于预览导出，50 MiB 上限、SHA-256、7 天隔离区） |
| `document_cache.rs` | 将解析文本压缩后按 4 MiB 分块用 AES-256-GCM 加密缓存（`AURL1` 本地 / `AURC1` 上传） |
| `document_packager.rs` | 解密校验后打包 `parsed-document-v1`，原文件未变时复用缓存重绑新修订 |
| `document_upload.rs` | 支持 `CancelSignal` 取消的预签名直传 PUT |
| `ocr_sidecar.rs` | 受管 OCR 进程（绑定 Windows Job Object 防僵尸残留、独立临时目录、UTF-8 帧协议） |

- **传输与认证加密说明**：原始文件导入采用原始二进制 IPC 传输（避免 Base64 膨胀开销）；解析缓存加密通过附加认证数据（AAD）绑定账号、设备、来源与修订号，防止跨上下文篡改替换。
- **OCR 硬限额**：`MAX_IMAGE_BYTES = 20 MiB`、`MAX_TIMEOUT_MS = 120s`、`MAX_QUEUE_DEPTH = 1`、`MAX_RESTARTS = 2`、`MAX_STDOUT_LINE_BYTES = 512 KiB`、20 行 stderr 环形缓存。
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
pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl https://<api-domain> -WsBaseUrl wss://<api-domain>
```
