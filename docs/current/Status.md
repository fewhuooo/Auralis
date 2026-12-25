---
updated: 2026-12-25
status: active
scope: 各模块现行实现摘要、最新验证基线与当前焦点
---

# Auralis 当前状态

本页记录各模块最新有效状态与验证基线。开放问题见 [Issues.md](Issues.md)，优先级与门禁见 [Roadmap.md](Roadmap.md)。

> [!NOTE]
> 源码存在、自动检查通过、运行环境健康与人工业务验收四级状态严格分离，不得混同为统一的“已完成”。

## 模块总览

下表概括各模块当前载体与标准状态（状态词严格遵循 [README.md](../README.md#状态词典)）：

| 模块 | 当前载体与基线版本 | 状态 | 待闭环说明 |
| :--- | :--- | :--- | :--- |
| PC | Vue 3 / Tauri 2 原生 SQLite 客户端（本地结构版本 `v18`） | 已构建待验收 | 待双设备并发、MSI 安装与桌面专项人工验收 |
| Server | Java 21 / Spring Boot 4.1 / PG17（迁移版本 `V55`） | 已构建待验收 | 已于远端 CI 通过官方 `Dockerfile` 构建；待 MinIO 替代 S3 镜像迁移与生产联调 |
| Overview | 三阶段总览 `overview-markdown-v2`（清洗 → 大纲 → 摘要） | 已构建待验收 | 待复杂长文质量与断连归因验收 |
| Chat | 协议 1（原生工具调用 + 对外输出结构化 `parts`/`citations`） | 已构建待验收 | 待真实 Provider 流式/恢复与 LLM 建议验收 |
| Mobile / Tablet | Vue 3 / Tauri 2 Android 双包（`Auralis` / `Auralis HD`） | 进行中 | 业务层滞后于统一同步流程与后端 `V55` |
| 基础设施 | Compose 4 服务 + 可选 Caddy / 诊断轨迹叠加配置 + CI/PR 工作流（无 CD） | 已构建待验收 | 待备份恢复演练、监控告警与替代 S3 镜像迁移 |

## 最新验证基线

### PC 客户端

- **自动检查**（2026-12-22，`commit a040bda9`）：`type-check`、`check:r4-pc`（272 个生产文件）、`test:r4-pc`（**1159/1159**）与 `vite build`（8.19s，47 个资源）均通过。
- **专项基线**：仓库根目录脚本测试 `scripts/r4-ai-usage-guard-ui.test.mjs` **8/8**（`commit 22b0b619`）；Rust `cargo test` **124/124**（`commit 409efd83`）；OCR Python 单元测试 **18/18** 与打包后独立 OCR 可执行文件冒烟验证（2026-12-17）。
- **实机验收**（2026-12-22）：新后端容器（镜像 ID `4d36eefb2262`）配合 `tauri dev` 单机实测通过，运行期间双端日志 0 `ERROR`。
- **待验收**：双设备并发同步、MSI 安装/升级/卸载，以及 CSP（内容安全策略）、自托管字体、单实例聚焦和系统代理动态切换（无需重启客户端）的专项人工验收。

### Server 与契约

- **自动检查**（2026-12-21～22）：PG17 + MinIO 集成测试全集（`commit 793b2b79`）**931/931** 条 JUnit 用例通过；FSRS-6 复习与同步二轮修复后的 5 个定向测试类（`commit a8e0c36b`）**18/18** 通过；OpenAPI 契约校验（`commit e88e0093`）**18/18** 通过且双端 `schema.ts` 字节一致。
- **运行健康**（2026-12-22）：`auralis-backend` 容器（镜像 ID `4d36eefb2262`，因直连 `docker.io` 解析 `dockerfile:1.7` 超时而采用本地预打包镜像）`/actuator/health/readiness` 返回 `UP`，Flyway `V55` 校验通过且 0 `ERROR`。
- **待验收**：官方 `Auralis-Server/Dockerfile` 已于 2026-12-25 在 GitHub Actions `server-docker-build` 完成联网完整构建；待 MinIO 替代 S3 镜像迁移与多实例部署验证。

### Overview 与 Chat

- **Overview**：2026-11-13 定向回归与 32K 字符分批实测通过；2026-12-21 快速冒烟测试完成 2 份 `SOURCE` v2 总览生成；复杂长文语义质量、断连/取消归因与多实例部署下的并发去重仍待验收。
- **Chat**：2026-11-19 定向 8 个测试类通过；2026-12-21 快速冒烟测试中单轮执行与尝试记录（`chat_runs` / `chat_attempts`）均正常收口为 `COMPLETED`；默认上限为 **20 轮 / 40 次工具**（系统配置硬上限为 **30 轮 / 60 次工具**）；真实 Provider 流式与 LLM 建议仍待验收。

### Mobile / Tablet

- **自动检查**（2026-12-07，`commit deedc2d3`）：`check:r4-mobile`（138 个文件）、`test:r4-mobile`（**153/153**）与 `test:tablet` 通过。
- **已知差异**：`src/api/generated/schema.ts` 已随 `V55` 同步，但 `type-check` 仍存在既定 `P1-Mobile-Unified-Sync-Lag` 类型错误。
- **待验收**：接入 `@auralis/local-core` v18、Android 正式发布签名密钥库（Release Keystore）与物理真机验收。

### 基础设施

- **自动检查**（2026-12-25）：PR #1（`commit 3f7e89ad`）与合入 `main` 后全量 `CI`（run `51794418734`）全部通过，覆盖 PG17 集成测试（929 条）、官方 `Dockerfile` 构建、PC Web（1159/1159）、PC Tauri Rust（Windows runner）、PC OCR、Mobile & Tablet、OpenAPI（18/18）、Docs Lint 及 Root Scripts & Compose（`MinioAssetStorageIntegrationTests` 因 Docker Hub 下架 `minio/minio` 暂以 `-Dauralis.minio.it=false` 跳过）。远端 `main` 已激活 `Protect main (CI & PR Gate)` Ruleset 与自动合并。
- **运行健康**（2026-12-22）：本机 `auralis-db`（PG17 `V55`）、`auralis-minio` 与 `auralis-backend` 均处于 `healthy`。
- **待验收**：MinIO 替代 S3 镜像迁移、生产备份恢复演练与监控告警送达。

## 当前焦点与下一步

1. **已合入 `main`（待补全多端与 GUI 验收）**：PC 非 AI 页面层解耦（`refactor/pc-page-decoupling`）、FSRS-6 全栈重构与单机实测（`commit 281e539f`）、文档体系精简与核校（`docs/restructure-and-sync`，`commit 9e0936af`）以及单仓 CI/PR 治理工作流与分支保护（PR #1，`commit 3f7e89ad`，剩余门禁见 [Issues.md](Issues.md)）。
2. **下一专题**：[Roadmap.md](Roadmap.md) 待办 **AI 功能解耦**（抽离 `SubjectWorkspace` 中的 Chat/Overview 运行时与 `Profile` 中的自定义模型密钥/用量逻辑）与后续专项。
3. **关键待闭环门禁**：真实多设备并发同步与冲突采用云端最新状态的实测、`Auralis-Mobile` 统一同步接入、Android 正式签名与真机验收、MinIO 替代 S3 镜像迁移及备份演练。
