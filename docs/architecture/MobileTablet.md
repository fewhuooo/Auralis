# Auralis Mobile / Tablet 模块说明

更新时间：2026-12-22

文档状态：现行（业务层同步与复习接入待重构）

权威范围：双目标 Android Tauri 2 工程架构、路由与 Store、构建命令及当前统一同步/v18 滞后精确边界

事实来源：`Auralis-Mobile/package.json`、`src/` 与 `src-tauri/`

## 双目标 Android 架构

`Auralis-Mobile` 采用单一 Vue 3 + Vite 8 + Tauri 2 代码库（`minSdk 24`），通过 `VITE_APP_TARGET=phone|tablet` 与 Gradle `AURALIS_APP_TARGET` 构建为两个独立 Android APK：

| 目标 | 应用名与包名 | 方向与构建产物 | 页面与能力特征 |
| --- | --- | --- | --- |
| **Phone** | `Auralis`（`com.auralis.mobile`） | `portrait`，`dist-phone` | 7 路由，排除 `@file-viewer`，侧重采集、待办、复习、专注与 AI |
| **Tablet** | `Auralis HD`（`com.auralis.hd`） | `sensorLandscape`，`dist-tablet` | 8 路由，内置 `@file-viewer/core`（PDF/Word/PPT 渲染）与 IndexedDB 缓存（`auralis_doc_cache_v1`，LRU 50MB/文件、160MB/20 文件） |

## 技术栈与原生壳

- **前端**：Vue `3.5`、`vue-router` `4.6`（Hash 路由）、Pinia `3.0`、Vite `8.0`、TypeScript `6.0`、`@tauri-apps/api` `2.12`、`katex`、`marked`、`dompurify`、`jspdf`、`jszip`、`perfect-freehand`。
- **Rust 原生插件**（`src-tauri/src/lib.rs`）：仅挂载 4 个官方插件：`tauri-plugin-sql`（SQLite）、`tauri-plugin-opener`、`tauri-plugin-clipboard-manager` 与 Android 专用 `tauri-plugin-haptics`。当前 `src-tauri/tauri.conf.json` 设置 `"csp": null`。
- **平台适配层**（`src/platform/*`）：封装导航、存储、HTTP（`fetch`）、WS、剪贴板、触觉、外链打开、Android 返回键/生命周期、`PlatformFeedbackHost.vue` 与 `touchFeedback.ts`。`MainActivity.kt` 处理 Edge-to-Edge `WindowInsets` 与 IME 避让并保持 `initial-scale=1.0`。

## 路由与 Store

- **Phone 路由（7）**：`/pages/mobile/{home,learn,review,pomodoro,profile,ai-search,login}/index`
- **Tablet 路由（8）**：`/pages/tablet/{dashboard,subject-hall,workspace,handwriting,pomodoro,profile,ai-search,login}/index`（`handwriting` 由 `VITE_TABLET_HANDWRITING_NOTES_ENABLED` 控制，默认关闭，仅本地保存不上云）
- **Pinia Stores（8）**：`useAuthStore`、`useBlockStore`、`useDeviceStore`、`useFocusStore`、`useLayoutStore`、`useSubjectStore`、`useSyncStore`、`useTaskStore`。

## 当前滞后边界（`P1-Mobile-Unified-Sync-Lag`）

`Auralis-Mobile/src/api/generated/schema.ts` 已同步至服务端 `V55`，但业务层代码**尚未接入** `@auralis/local-core` v18 与统一同步流，存在以下 5 处具体缺口（见 [Issues.md](../current/Issues.md)）：

1. **未依赖 `@auralis/local-core`**：`src/services/localDb.ts` 仍使用本地独立旧表结构（`knowledge_blocks`、`task_blocks`、`source_files`、`review_states_cache`、`subject_stats_cache` 等），缺 `NOTE` 资源与 5 通道 `SyncCoordinator`。
2. **快照接口不匹配**：`src/api/useSyncApi.ts` 仍调用已下线的 `GET /api/sync/snapshot`（应改为分页 `GET /api/sync/snapshot/pages`）。
3. **统计接口不匹配**：`src/api/statsApi.ts` 仍调用已下线的 `/api/stats/*`（应改为本地 `LocalQueryService` 实时聚合）。
4. **复习接口不匹配**：`src/api/reviewApi.ts` 仍调用已下线的 `/api/reviews/states`、`/api/reviews/queue` 与 `/api/reviews/lifecycle/*`（应接入 FSRS-6 4 路由）。
5. **专注缺少增量拉取**：已实现 `POST /api/focus-sessions`，尚未接入 `GET /api/focus-sessions?afterSeq=` 与 `FOCUS_UPDATED` 通知。

## 构建、检查与测试命令（`Auralis-Mobile/`）

- `npm ci`
- `npm run type-check`（`vue-tsc -b`，当前仅存上述 `P1-Mobile-Unified-Sync-Lag` 既定类型错误）
- `npm run check:r4-mobile`（静态守卫，138 文件）
- `npm run test:r4-mobile`（13 个测试文件）、`npm run test:tablet`（3 个平板测试）
- `node scripts/check-tablet-sidebar-transition.mjs`
- 开发与构建：`npm run dev:phone`、`npm run dev:tablet`、`npm run build:phone`、`npm run build:tablet`、`npm run tauri:dev:phone`、`npm run tauri:dev:tablet`
- Android 打包：`npm run android:build:phone[:release]`、`npm run android:build:tablet[:release]`；双端统一发布封装见根目录 `scripts/build-mobile-release.ps1`（详见 [Deployment.md](../ops/Deployment.md)）。
