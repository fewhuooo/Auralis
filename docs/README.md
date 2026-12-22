---
updated: 2026-12-22
status: active
scope: 现行文档唯一入口、目录职责与状态词典
---

# Auralis 文档中心

本页是 Auralis 仓库现行文档的唯一导航入口。

> [!NOTE]
> `architecture/` 与 `contracts/` 仅描述现行实现与现行契约。验证结果、未关闭问题与待验收门禁统一以 `current/` 为准。

## 快速入口

按当前查阅目标直接进入对应权威文档：

| 查阅目标 | 入口文档 |
| :--- | :--- |
| 当前状态与最新验证 | [Status.md](current/Status.md) |
| 未关闭问题与关闭条件 | [Issues.md](current/Issues.md) |
| 优先级、待办与发布门禁 | [Roadmap.md](current/Roadmap.md) |
| 协作流程、验证与提交规范 | [Workflow.md](Workflow.md)、[AGENTS.md](../AGENTS.md) |
| 总体架构与核心数据流 | [Overview.md](architecture/Overview.md) |
| 产品范围与 PC 页面逻辑 | [Product.md](architecture/Product.md) |
| 画面风格、视觉令牌（Design Token）与路由 | [FrontendDesign.md](architecture/FrontendDesign.md) |
| 后端实现 | [Server.md](architecture/Server.md) |
| 客户端实现 | [PC.md](architecture/PC.md)、[MobileTablet.md](architecture/MobileTablet.md) |
| 接口契约 | [API.md](contracts/API.md)、[ChatRuntime.md](contracts/ChatRuntime.md) |
| 数据库契约 | [Database.md](contracts/Database.md) |
| 已冻结（基线锁定）的 OpenAPI 契约产物 | [auralis-openapi.json](contracts/openapi/auralis-openapi.json) |
| 部署、发布、排障与测试数据初始化 | [Deployment.md](ops/Deployment.md)、[Runbook.md](ops/Runbook.md) |

## 目录职责

仓库文档划分为 4 个现行分类目录、1 个只读历史归档目录（`archive/`）以及 `docs/` 根目录 2 份导航与协作规范文件：

| 目录 | 职责边界 | 文档清单 |
| :--- | :--- | :--- |
| `docs/` 根 | 导航与协作规范 | `README.md`、`Workflow.md` |
| `current/` | 现状、风险与路线 | `Status.md`、`Issues.md`、`Roadmap.md` |
| `architecture/` | 产品、架构、视觉设计与各端实现 | `Overview.md`、`Product.md`、`FrontendDesign.md`、`Server.md`、`PC.md`、`MobileTablet.md` |
| `contracts/` | 接口与数据现行契约 | `API.md`、`ChatRuntime.md`、`Database.md`（另含 `openapi/` 与 `fixtures/`） |
| `ops/` | 部署、发布、排障与测试数据初始化 | `Deployment.md`、`Runbook.md` |
| `archive/` | 只读历史归档 | [归档总入口](archive/README.md) |

## 状态词典

现行文档统一使用以下 5 个标准状态词标明模块或任务的推进阶段（不得另造混写状态）：

| 状态词 | 判定标准 |
| :--- | :--- |
| 已验收 | 代码实现、自动测试、运行联调及对应人工业务验收均已完成并留证，满足完成定义 |
| 已构建待验收 | 代码或页面已存在，尚缺足够联调或人工业务验收证据 |
| 进行中 | 部分实现已落地，主流程、测试或文档尚未闭环 |
| 计划中 | 仅有需求、设计或待办，尚未开始编码 |
| 阻塞 | 依赖外部配置、设备、权限或产品决策，暂无法继续验证 |

## 历史归档

历次设计稿、已替代方案、实验报告、旧变更日志与文档快照统一保存在 [docs/archive/README.md](archive/README.md)，包含 [2026-12-22 重构快照](archive/snapshots/maintenance-2026-12-22/README.md)。归档内容仅供历史追溯，不作为当前实现、契约或验收状态的判断依据。
