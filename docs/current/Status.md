# Auralis 当前状态

更新时间：2026-12-22

文档状态：现行状态快照

权威范围：各模块当前实现摘要、最新验证基线与开放验收边界

事实来源：当前源码、最新自动验证输出与 2026-12-22 单机实测结果（整理前全文已归档至 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/README.md)）

## 阅读口径

源码存在、自动检查通过、运行环境健康与人工业务验收四级状态严格分离。以下仅记录最新有效结论；开放问题见 [Issues.md](Issues.md)，优先级与门禁见 [Roadmap.md](Roadmap.md)。

## 模块状态与最新验证

| 模块 | 当前实现摘要 | 最新验证基线（四级分离） |
| --- | --- | --- |
| **PC** | Vue 3 / Tauri 2 纯原生 SQLite 桌面端；`@auralis/local-core` schema **v18**；5 通道 `SyncCoordinator` + 单轨 `PcSessionRuntime`；离线自托管可变字体 + 严格 CSP + 单实例锁 + 动态 Windows 系统代理；非 AI 页面解耦与 FSRS-6 双模式复习 Zen UI 已合入 `main` | **自动检查（2026-12-22，`a040bda9`）**：`type-check`、`check:r4-pc`（272 文件）、`test:r4-pc`（**1159/1159**）、`vite build`（8.19s，47 assets）通过；根仓 `r4-ai-usage-guard-ui.test.mjs` **8/8**（`22b0b619`）；Rust `cargo test` **124/124**（`409efd83`）；OCR Python **18/18** + exe 冒烟（12-17）。<br>**实机验收（12-22）**：新后端（`4d36eefb2262`）+ `tauri dev` 单机实测通过（双端 0 `ERROR`）；双设备并发、MSI 安装/升级/卸载与 CSP/字体/单实例/代理热切换专项点验仍开放。 |
| **Server** | Java 21 / Spring Boot 4.1 / PG17 + pgvector + MinIO；统一同步账本；Flyway **V1–V55**（`V55` 重建 FSRS-6 复习表与 4 路由）；48 路径 / 59 REST 操作 + `/ws/events` | **自动检查（12-21～22）**：全量 PG17+MinIO（`793b2b79`）**931/931**；二轮收口定向 5 类（`a8e0c36b`）**18/18**；OpenAPI 校验（`e88e0093`）**18/18** + 双端 `schema.ts` 一致。<br>**运行健康（12-22）**：`auralis-backend`（`4d36eefb2262`，离线重打包）`readiness: UP`，`V55` 校验通过，0 `ERROR`；官方远程 `Dockerfile` 构建待验。 |
| **Overview** | `overview-markdown-v2`：`CLEAN → OUTLINE → SUMMARY`，超容自动分批；文件/学科直接入口保留 CAS 与来源修订校验 | **自动/实测**：定向回归与 32K 分批实测（11-13）及 2 份 `SOURCE` v2 快测（12-21）通过；复杂长文质量、真实取消/代理断连与多副本去重仍开放。 |
| **Chat** | 协议 1 原生 `tool_calls` + 公开 `parts`/`citations`；范围绑定、`UNKNOWN` 显式恢复、中文工具摘要；默认上限 **20 轮 / 40 次工具**（硬帽 30 / 60） | **自动/实测**：Server 定向 8 类通过（11-19）；快测 `chat_runs`/`chat_attempts` `COMPLETED`（12-21）；真实 Provider 流式/取消/断流恢复与 LLM Suggestions 仍开放。 |
| **Mobile / Tablet** | Vue 3 + Vite 8 + Tauri 2 Android 双目标（`Auralis` 7 路由 / `Auralis HD` 8 路由）；`schema.ts` 已同步 `V55`；业务层仍滞后统一同步流与 `V55` | **自动检查（12-07，`deedc2d3`）**：`check:r4-mobile`（138 文件）、`test:r4-mobile`（**153/153**）、`test:tablet` 通过；`type-check` 仅存既定 `P1-Mobile-Unified-Sync-Lag` 错误；统一同步接入、Release 签名与物理真机验收仍开放。 |
| **基础设施** | Compose 4 服务（`db`、`minio`、`minio-init`、`backend`）+ 可选 Caddy 2.9 与 Overview Trace Overlay；OpenAPI CI 已启用 | **运行健康（12-22）**：本机 `auralis-db`（PG17 `V55`）、`auralis-minio`、`auralis-backend` 均 `healthy`；生产备份恢复演练、监控告警与扩展 CI 仍开放。 |

## 当前焦点与下一步

1. **已完成**：PC 非 AI 页面层解耦（`refactor/pc-page-decoupling`）、FSRS-6 全栈重构与单机实测合入 `main`（`281e539f`）、文档体系精简与 `Design.md` 建立（当前分支 `docs/restructure-and-sync`）。
2. **下一专题**：`Roadmap.md` 待办 **#3 AI 功能解耦**（抽离 `SubjectWorkspace/index.vue` 中 Chat 状态机/Overview 运行时与 `Profile/index.vue` 中 BYOK/用量逻辑）。
3. **关键未闭环门禁**：真实多设备并发同步与冲突采用实测、`Auralis-Mobile` 统一同步/FSRS-6 接入、Android 正式签名与真机验收、官方远程 `Dockerfile` 构建与生产备份恢复演练。
