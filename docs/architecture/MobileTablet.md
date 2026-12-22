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
> Tablet 文档缓存库名为 `auralis_doc_cache_v1`（LRU 单文件 50MB、总量 160MB / 20 文件）。

## 技术栈与原生壳

- **前端核心**：Vue `3.5`、`vue-router` `4.6`（Hash）、Pinia `3.0`、Vite `8.0`、TypeScript `6.0`。
- **渲染与工具**：`@tauri-apps/api` `2.12`、`katex`、`marked`、`dompurify`、`jspdf`、`jszip`、`perfect-freehand`。
- **Rust 原生插件**（`src-tauri/src/lib.rs`）：仅挂载 4 个官方插件。
  - `tauri-plugin-sql`、`tauri-plugin-opener`、`tauri-plugin-clipboard-manager`、`tauri-plugin-haptics`。
- **安全与视口**：当前 `src-tauri/tauri.conf.json` 设置 `"csp": null`；`MainActivity.kt` 处理 Edge-to-Edge `WindowInsets` 与 IME 避让并保持 `initial-scale=1.0`。
- **平台适配层**（`src/platform/*`）：封装导航、存储、`fetch`、WS、剪贴板、触觉、外链打开、返回键、`PlatformFeedbackHost.vue` 与 `touchFeedback.ts`。

## 路由与 Store

- **Phone 路由（7）**：`/pages/mobile/{home,learn,review,pomodoro,profile,ai-search,login}/index`
- **Tablet 路由（8）**：`/pages/tablet/{dashboard,subject-hall,workspace,handwriting,pomodoro,profile,ai-search,login}/index`（`handwriting` 默认关闭，仅存本地不上云）
- **Stores（8）**：`useAuthStore`、`useBlockStore`、`useDeviceStore`、`useFocusStore`、`useLayoutStore`、`useSubjectStore`、`useSyncStore`、`useTaskStore`。

## 当前滞后边界

`src/api/generated/schema.ts` 已同步至服务端 `V55`，但业务层代码仍滞后于统一同步流与 `V55`（登记为 `P1-Mobile-Unified-Sync-Lag`）：

- **未接入 `@auralis/local-core`**：`src/services/localDb.ts` 仍使用本地旧表结构，缺 `NOTE` 资源与 5 通道 `SyncCoordinator`。
- **快照接口不匹配**：`src/api/useSyncApi.ts` 仍调用已下线的 `GET /api/sync/snapshot`（应切至分页 `GET /api/sync/snapshot/pages`）。
- **统计接口不匹配**：`src/api/statsApi.ts` 仍调用已下线的 `/api/stats/*`（应切至本地 `LocalQueryService`）。
- **复习接口不匹配**：`src/api/reviewApi.ts` 仍调用已下线的旧复习路由（应接入 FSRS-6 4 路由）。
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

在仓库根目录执行统一发布封装：

```powershell
pwsh -File scripts/build-mobile-release.ps1 -Target all -ApiBaseUrl <url> -WsBaseUrl <ws-url>
```
