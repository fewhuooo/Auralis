# Agent 编码前协议与检查清单

更新时间：2026-12-22

文档状态：现行

权威范围：指令优先级、任务必读矩阵、验证节奏矩阵、文档回写矩阵、Git 提交检查清单与交接模板

事实来源：[AGENTS.md](../AGENTS.md)、[docs/README.md](README.md) 与当前仓库结构

> 工程红线、分支与原子提交纪律、根因与影响闭包门禁及代码规范统一维护在根目录 [AGENTS.md](../AGENTS.md)，本文件仅保留速查矩阵与交接模板。

## 规范用语与指令优先级

- **必须**：不可跳过；未满足时禁止声明任务完成。
- **禁止**：任何开发者或 Agent 都不得执行。
- **应当**：默认执行；偏离时必须说明冲突和理由。
- **可以**：可选行为，不影响完成判定。

冲突裁决顺序（由高到低）：
1. 用户在当前任务中的最新明确要求。
2. 根目录 `AGENTS.md`。
3. 本文件（`docs/Workflow.md`）。
4. `architecture/`、`contracts/` 中的对应权威文档。
5. `current/Roadmap.md` 中的工作优先级与 R0–R6 门禁。
6. `docs/archive/`（仅作历史追溯，不作当前依据）。

## 任务分类与必读矩阵

所有修改任务都必须先读：[Status.md](current/Status.md)、[Issues.md](current/Issues.md) 以及下表对应文档：

| 任务领域 | 额外必读 |
| --- | --- |
| PC | `architecture/PC.md`、`architecture/FrontendDesign.md` |
| Mobile / Tablet | `architecture/MobileTablet.md`、`architecture/FrontendDesign.md` |
| 后端 | `architecture/Server.md`、`contracts/API.md`（涉 Chat 流式/工具协议时读 `contracts/ChatRuntime.md`） |
| 数据、同步与核心机制 | `contracts/Database.md`、`architecture/Server.md`、`architecture/PC.md` |
| 基础设施与运维 | `ops/Deployment.md`、`ops/Runbook.md` |
| 产品或总体架构 | `architecture/Overview.md`、`architecture/Product.md` |
| 仅文档 | `docs/README.md` 与所有受影响权威文档 |

**小改动读法**：仅限单一模块、不涉接口/数据结构/同步字段/路由/Store/鉴权、且不改变 `Status.md`/`Issues.md` 状态时，可按任务关键词检索确认不触碰 frozen 区域与已知冲突。

## 验证节奏

编辑完成后统一验证一次；**验证通过后只要修改任何源码或测试，前次结果立即作废，必须基于最终落盘代码重跑对应验证**。执行顺序由快到慢：类型/静态检查 → 对应行为测试 → OpenAPI/SDK 一致性 → 构建。

| 改动类型 | 必须运行的检查 |
| --- | --- |
| 纯文档、注释、文案 | 不跑应用测试；校验目录结构、相对链接、旧路径残留与 `git diff --check` |
| 前端局部（单组件/样式/单 Store） | 对应端 `type-check` / 静态检查 + 对应行为回归测试 |
| 后端单模块 | 静态检查 + 对应单元测试 / 集成测试 |
| API / DTO / OpenAPI 契约 | `scripts/generate-openapi-sdk.ps1` 或 `scripts/check-openapi.ps1` + 双端 `type-check` + 消费者测试 |
| 公共模块、依赖、配置、数据库、鉴权、同步字段 | 定向回归 + 全量测试（逐项核对基线差量）+ 构建 |

同一失败最多重试 3 次后停止汇报。

## 完成前必须回写

仅当下表对应事实变化时回写。新增现行文档须落入 `current/`、`architecture/`、`contracts/`、`ops/` 四类目录之一（附四项元数据）并登记至 `docs/README.md`。

| 变化 | 必须回写 |
| --- | --- |
| 总体架构、目录边界 | `architecture/Overview.md` |
| 产品范围、PC 页面使用逻辑 | `architecture/Product.md` |
| 画面风格、视觉令牌、交互、三端路由 | `architecture/FrontendDesign.md` |
| 后端实现、FSRS-6 与 Overview/AI 调优 | `architecture/Server.md` |
| PC 实现、同步协调、加密缓存、OCR 与流式调速 | `architecture/PC.md` |
| Mobile / Tablet 实现与滞后边界 | `architecture/MobileTablet.md` |
| API / Chat 协议 | `contracts/API.md`、`contracts/ChatRuntime.md` |
| 数据库结构与同步字段 | `contracts/Database.md` |
| 状态、未关闭问题或路线门禁 | `current/Status.md`、`current/Issues.md`、`current/Roadmap.md` |
| 部署、排障与造数 | `ops/Deployment.md`、`ops/Runbook.md` |

## Git 分支、Commit 格式与提交前检查表

- **分支命名**：`<type>/<topic>`（`feat/`、`fix/`、`refactor/`、`docs/`）。
- **Commit 格式**：`<type>(<scope>): <summary>`（祈使语义，单一可回退原子结果）。
- **提交前 6 项检查**：
  1. 本步对应检查与测试基于最终落盘代码通过。
  2. 仅通过 `git add -- <paths>` 精确暂存（禁止 `git add -A` / `git add .`）。
  3. 核对 `git diff --cached --name-status` 无无关改动或死代码。
  4. `git diff --cached --check` 无空白错误。
  5. 受影响契约、SDK 与权威文档已同步。
  6. 仅做本地 `git commit`，未获明确指令禁止 `git push`。

## 最终交接模板

```text
完成内容：本轮实际完成的结果（含所做假设）
修改文件：按领域列出文件
提交基线：分支名与本地 commit 哈希/消息
验证命令：实际执行的命令
验证结果：通过/失败/受限与关键输出（区分基线差量）
未运行的检查：检查项 + 原因
文档回写：已同步的权威文档
剩余风险：未关闭问题与关闭条件
人工验收：GUI/真机/外部服务待验收项
工作树保护：确认既有改动未被覆盖
```
