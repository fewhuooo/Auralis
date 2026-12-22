# Auralis

面向学习场景的多端知识与任务工作台，包含 PC 桌面/Web、手机/平板与后端服务。

**[文档中心](docs/README.md)** · [当前状态](docs/current/Status.md) · [已知问题](docs/current/Issues.md)

## 仓库结构

| 目录 | 用途 |
| --- | --- |
| Auralis-PC | Vue、TypeScript 与 Tauri 客户端 |
| Auralis-Mobile | Vue 3 + Vite + Tauri 2 Android 手机与平板独立客户端（Auralis / Auralis HD） |
| Auralis-Server | Java / Spring Boot 后端 |
| packages/local-core | 共享本地优先内核（SQLite v18、同步协调与 FSRS-6） |
| scripts | 跨端契约检查、数据准备及诊断工具 |
| docs | 开发、契约、运维与历史记录 |

## 开始开发

先阅读 [AGENTS.md](AGENTS.md) 和[协作协议](docs/Workflow.md)，再按目标进入 [PC](docs/architecture/PC.md)、[Mobile / Tablet](docs/architecture/MobileTablet.md)或[后端](docs/architecture/Server.md)。

环境配置与启动步骤见[部署指南](docs/ops/Deployment.md)，常见故障与测试数据初始化见[排障手册](docs/ops/Runbook.md)。系统总览与画面风格设计见[项目总览](docs/architecture/Overview.md)和[前端设计](docs/architecture/FrontendDesign.md)。

本页是仓库导航，现行文档统一由 docs/README.md 索引。验证结果和待验收范围以当前状态、问题登记为准。
