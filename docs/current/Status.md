---
updated: 2026-12-22
status: active
scope: 各模块现行实现摘要、最新验证基线与当前焦点
---

# Auralis 当前状态

本页记录各模块最新有效状态与验证基线。开放问题见 [Issues.md](Issues.md)，优先级与门禁见 [Roadmap.md](Roadmap.md)。

> [!NOTE]
> 源码存在、自动检查通过、运行环境健康与人工业务验收四级状态严格分离，不混写为同一“已完成”状态。

## 模块总览

下表概括各模块当前所处阶段与核心载体：

| 模块 | 当前载体与基线版本 | 状态 |
| :--- | :--- | :--- |
| PC | Vue 3 / Tauri 2 原生 SQLite 客户端（schema `v18`） | 已构建待多端实测 |
| Server | Java 21 / Spring Boot 4.1 / PG17（Flyway `V55`） | 已构建待远程镜像构建 |
| Overview | `overview-markdown-v2`（`CLEAN → OUTLINE → SUMMARY`） | 已构建待长文验收 |
| Chat | 协议 1 原生 `tool_calls` + 公开 `parts` / `citations` | 已构建待真实流式验收 |
| Mobile / Tablet | Vue 3 / Tauri 2 Android 双包（`Auralis` / `Auralis HD`） | 同步层滞后待重构 |
| 基础设施 | Compose 4 服务 + 可选 Caddy / Trace Overlay | 本地健康待演练 |

## 最新验证基线

### PC 客户端

- **自动检查**（2026-12-22，`a040bda9`）：`type-check`、`check:r4-pc`（272 文件）、`test:r4-pc`（**1159/1159**）与 `vite build`（8.19s，47 assets）通过。
- **专项基线**：根仓 `r4-ai-usage-guard-ui.test.mjs` **8/8**（`22b0b619`）；Rust `cargo test` **124/124**（`409efd83`）；OCR Python **18/18** 与 exe 冒烟（12-17）。
- **实机验收**（2026-12-22）：新后端（`4d36eefb2262`）配合 `tauri dev` 单机实测通过（双端 0 `ERROR`）。
- **待验收**：双设备并发、MSI 安装/升级/卸载，以及 CSP/字体/单实例/代理热切换专项点验。

### Server 与契约

- **自动检查**（2026-12-21～22）：全量 PG17 + MinIO（`793b2b79`）**931/931**；二轮收口定向 5 类（`a8e0c36b`）**18/18**；OpenAPI 校验（`e88e0093`）**18/18** 且双端 `schema.ts` 一致。
- **运行健康**（2026-12-22）：`auralis-backend`（`4d36eefb2262`，离线重打包）`readiness: UP`，`V55` 校验通过，0 `ERROR`。
- **待验收**：官方远程 `Auralis-Server/Dockerfile` 构建。

### Overview 与 Chat

- **Overview**：11-13 定向回归与 32K 分批实测通过；12-21 快测 2 份 `SOURCE` v2 总览通过；长文语义质量、取消归因与多副本去重仍开放。
- **Chat**：11-19 定向 8 类通过；12-21 快测 `chat_runs`/`chat_attempts` `COMPLETED`；默认上限为 **20 轮 / 40 次工具**（硬帽 30 / 60）；真实 Provider 流式与 LLM 建议仍开放。

### Mobile / Tablet

- **自动检查**（12-07，`deedc2d3`）：`check:r4-mobile`（138 文件）、`test:r4-mobile`（**153/153**）与 `test:tablet` 通过。
- **已知差异**：`schema.ts` 已同步 `V55`，`type-check` 仅剩既定 `P1-Mobile-Unified-Sync-Lag` 错误。
- **待验收**：接入 `@auralis/local-core` v18、Release Keystore 签名与物理真机验收。

### 基础设施

- **运行健康**（2026-12-22）：本机 `auralis-db`（PG17 `V55`）、`auralis-minio` 与 `auralis-backend` 均处于 `healthy`。
- **待验收**：生产备份恢复演练、监控告警送达与扩展 CI。

## 当前焦点与下一步

1. **已完成**：PC 非 AI 页面层解耦（`refactor/pc-page-decoupling`）、FSRS-6 全栈重构与单机实测合入 `main`（`281e539f`）。
2. **进行中**：文档体系精简与格式标准化（分支 `docs/restructure-and-sync`，16 份现行文档）。
3. **下一专题**：[Roadmap.md](Roadmap.md) 待办 **AI 功能解耦**（抽离 `SubjectWorkspace` 中的 Chat/Overview 运行时与 `Profile` 中的 BYOK/用量逻辑）。
4. **关键门禁**：真实多设备并发同步与冲突采用实测、`Auralis-Mobile` 统一同步接入、Android 正式签名与真机验收、远程镜像与备份演练。
