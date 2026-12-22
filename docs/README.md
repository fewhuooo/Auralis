# Auralis 文档中心

更新时间：2026-12-22

文档状态：现行

权威范围：现行文档唯一入口、4 类目录职责、状态词典与历史归档边界

事实来源：当前仓库结构、[AGENTS.md](../AGENTS.md) 与各权威文档

> 所有 `architecture/` 与 `contracts/` 文档仅描述**现行实现与现行契约**。验证结果、未关闭风险与待验收门禁统一以 `current/` 为准。

## 快速入口

| 你想了解什么 | 入口 |
| --- | --- |
| **现在什么状态 / 最新验证** | [Status.md](current/Status.md) |
| **还有哪些未关闭问题** | [Issues.md](current/Issues.md) |
| **优先级、待办与 R0–R6 门禁** | [Roadmap.md](current/Roadmap.md) |
| **协作流程与提交/回写速查** | [Workflow.md](Workflow.md) · [AGENTS.md](../AGENTS.md) |
| **总体架构与核心数据流** | [Overview.md](architecture/Overview.md) |
| **产品范围与 PC 页面使用逻辑** | [Product.md](architecture/Product.md) |
| **核心机制技术设计（同步/FSRS-6/加密/OCR/AI）** | [Design.md](architecture/Design.md) |
| **视觉令牌、交互与三端路由** | [FrontendDesign.md](architecture/FrontendDesign.md) |
| **各端实现细节** | [Server.md](architecture/Server.md) · [PC.md](architecture/PC.md) · [MobileTablet.md](architecture/MobileTablet.md) |
| **接口与数据契约** | [API.md](contracts/API.md) · [ChatRuntime.md](contracts/ChatRuntime.md) · [Database.md](contracts/Database.md) · [auralis-openapi.json](contracts/openapi/auralis-openapi.json) |
| **部署、发布脚本与排障造数** | [Deployment.md](ops/Deployment.md) · [Runbook.md](ops/Runbook.md) |

## 目录职责与状态词典

| 目录 | 只回答的问题 | 现行文档 |
| --- | --- | --- |
| `docs/` 根 | 从哪开始、怎么协作 | `README.md` · `Workflow.md` |
| `current/` | 现在状态如何、有什么坑、下一步做什么 | `Status.md` · `Issues.md` · `Roadmap.md` |
| `architecture/` | 产品、架构、核心机制与各端如何设计和实现 | `Overview.md` · `Product.md` · `Design.md` · `FrontendDesign.md` · `Server.md` · `PC.md` · `MobileTablet.md` |
| `contracts/` | HTTP / SSE / WS 与数据库现行契约是什么 | `API.md` · `ChatRuntime.md` · `Database.md`（另含 `openapi/` 与 `fixtures/` 机器产物） |
| `ops/` | 怎么部署发布、怎么排障恢复和重置造数 | `Deployment.md` · `Runbook.md` |
| `archive/` | 历史快照与方案（只读，禁止作为现行依据） | [归档总入口](archive/README.md)（含 [2026-12-22 重构快照](archive/snapshots/maintenance-2026-12-22/README.md)） |

| 状态词 | 判定标准 |
| --- | --- |
| 已验收 | 有构建、测试、联调或人工验收证据，且满足完成定义 |
| 已构建待验收 | 代码或页面存在，但缺少足够联调或人工验收证据 |
| 进行中 | 部分实现存在，主流程、测试或文档尚未闭环 |
| 计划中 | 仅有需求、设计或待办，尚未开始实现 |
| 阻塞 | 依赖外部配置、设备、权限或产品决策，当前无法继续验证 |

## 历史归档

历次设计稿、已替代方案、实验报告、旧变更日志与文档整理快照统一存于 [docs/archive/README.md](archive/README.md)，不再参与现行判断。
