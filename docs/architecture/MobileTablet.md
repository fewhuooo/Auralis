---
updated: 2026-12-22
status: active
scope: Android 双目标工程架构、路由 Store、命令与滞后边界
---

# Auralis Mobile 与 Tablet 模块说明

`Auralis-Mobile` 采用单一 Vue 3 + Vite 8 + Tauri 2 代码库（`minSdk 24`），通过 `VITE_APP_TARGET=phone|tablet` 与 Gradle `AURALIS_APP_TARGET` 构建两个独立 Android APK。

## 双目标交付配置

下表对比两个 Android 目标的核心差异：

| 目标 | 应用名与包名 | 方向与产物 | 核心能力 |
| :--- | :--- | :--- | :--- |
| Phone | `Auralis`（`com.auralis.mobile`） | `portrait`、`dist-phone` | 7 路由，不含 `@file-viewer`，侧重采集/待办/复习/专注 |
| Tablet | `Auralis HD`（`com.auralis.hd`） | `sensorLandscape`、`dist-tablet` | 8 路由，内置 `@file-viewer/core` 与 IndexedDB 缓存 |

> [!NOTE]
> Tablet 文档缓存库名为 `auralis_doc_cache_v1`（按 LRU 策略淘汰，单文件上限 `50 MiB`，总量上限 `160 MiB` / `20` 个文件）。

## 技术栈与原生壳

- **前端核心**：Vue `3.5`、`vue-router` `4.6`（Hash 路由）、Pinia `3.0`、Vite `8.0`、TypeScript `6.0`。
- **渲染与工具**：`@tauri-apps/api` `2.12`、`katex`、`marked`、`dompurify`、`jspdf`、`jszip`、`perfect-freehand`。
- **Rust 原生插件**（`src-tauri/src/lib.rs`）：挂载 `tauri-plugin-sql`、`tauri-plugin-opener` 与 `tauri-plugin-clipboard-manager`；`tauri-plugin-haptics` 通过 `#[cfg(mobile)]` 条件编译，仅在 Android 端加载。
- **安全与视口**：当前 `src-tauri/tauri.conf.json` 设置 `"csp": null`（即尚未启用 WebView 内容安全策略，属待加固项）；`MainActivity.kt` 适配全面屏状态栏/导航栏安全区（Edge-to-Edge `WindowInsets`）与软键盘弹出避让（IME），并锁定页面初始缩放比例 `1.0` 防止文字发虚。
- **平台适配层**（`src/platform/*`）：封装导航、存储、`fetch`、WebSocket、剪贴板、触觉、外链打开、返回键、`PlatformFeedbackHost.vue` 与 `touchFeedback.ts`。

## 路由与 Store

- **Phone 路由（7）**：`/pages/mobile/{home,learn,review,pomodoro,profile,ai-search,login}/index`。
- **Tablet 路由（8）**：`/pages/tablet/{dashboard,subject-hall,workspace,handwriting,pomodoro,profile,ai-search,login}/index`（`handwriting` 默认关闭，仅存本地不上云）。
- **Stores（8）**：`useAuthStore`、`useBlockStore`、`useDeviceStore`、`useFocusStore`、`useLayoutStore`、`useSubjectStore`、`useSyncStore`、`useTaskStore`。

## 当前滞后边界

`src/api/generated/schema.ts` 已同步至服务端 `V55`，但客户端业务代码尚未迁移到与 PC 共用的同步内核（`@auralis/local-core`）及 `V55` 后端接口（登记为 `P1-Mobile-Unified-Sync-Lag`）。当前直接与 `V55` 新后端联调时，全量快照、统计与复习请求会命中已下线路径并返回 `404`：

- **未接入 `@auralis/local-core`**：`src/services/localDb.ts` 仍使用本地旧表结构，缺 `NOTE` 资源与 5 通道 `SyncCoordinator`。
- **快照接口不匹配**：`src/api/useSyncApi.ts` 仍调用已下线的 `GET /api/sync/snapshot`（应切至分页 `GET /api/sync/snapshot/pages`）。
- **统计接口不匹配**：`src/api/statsApi.ts` 仍调用已下线的 `/api/stats/*`（应切至本地 `LocalQueryService`）。
- **复习接口不匹配**：`src/api/reviewApi.ts` 仍调用已下线的旧复习路由（应接入 4 个 FSRS-6 复习路由）。
- **专注缺少增量拉取**：已实现 `POST /api/focus-sessions`，尚未接入 `GET /api/focus-sessions?afterSeq=` 与 `FOCUS_UPDATED`。

## 开发与构建命令

在 `Auralis-Mobile/` 目录运行检查与测试：

```powershell
npm ci
npm run type-check
npm run check:r4-mobile
npm run test:r4-mobile
npm run test:tablet
node scripts/check-tablet-sidebar-transition.mjs
```

启动开发服务或构建双端 Web 产物：

```powershell
npm run dev:phone
npm run dev:tablet
npm run build:phone
npm run build:tablet
```

打包 Android Debug/Release APK：

```powershell
npm run tauri:dev:phone
npm run tauri:dev:tablet
npm run android:build:phone
npm run android:build:tablet
```

在仓库根目录执行统一发布封装（正式包须提供签名密钥库参数或环境变量；测试可加 `-AllowUnsigned` 或 `-DebugBuild`）：

```powershell
pwsh -File scripts/build-mobile-release.ps1 -Target all -ApiBaseUrl https://<api-domain> -WsBaseUrl wss://<api-domain>
```
