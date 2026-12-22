---
updated: 2026-12-22
status: active
scope: 协作协议、必读与验证矩阵、文档规范及提交清单
---

# Agent 编码前协议与检查清单

本文件维护任务执行前的速查矩阵、验证节奏、文档规范与交接模板。

> [!NOTE]
> 工程红线、分支隔离、根因先查与代码风格约束统一维护在根目录 [AGENTS.md](../AGENTS.md)。

## 规范用语与优先级

文档中的约束词含义如下：

- **必须**：不可跳过；未满足时禁止声明完成。
- **禁止**：任何开发者或 Agent 都不得执行。
- **应当**：默认执行；偏离时必须说明冲突与理由。
- **可以**：可选行为，不影响完成判定。

冲突裁决按以下顺序（由高到低）：

1. 用户在当前任务中的最新明确要求。
2. 根目录 `AGENTS.md`。
3. 本文件（`docs/Workflow.md`）。
4. `architecture/`、`contracts/` 中的对应权威文档。
5. `current/Roadmap.md` 中的工作优先级与发布门禁。
6. `docs/archive/`（仅作历史追溯，不作现行依据）。

## 任务必读矩阵

所有修改任务都必须先阅读 [Status.md](current/Status.md) 与 [Issues.md](current/Issues.md)，再按领域补读下表文档：

| 任务领域 | 额外必读文档 |
| :--- | :--- |
| PC 客户端 | `architecture/PC.md`、`architecture/FrontendDesign.md` |
| Mobile / Tablet | `architecture/MobileTablet.md`、`architecture/FrontendDesign.md` |
| 后端服务 | `architecture/Server.md`、`contracts/API.md` |
| Chat 流式与工具协议 | `contracts/ChatRuntime.md` |
| 数据、同步与核心机制 | `contracts/Database.md`、`architecture/Server.md`、`architecture/PC.md` |
| 基础设施与运维 | `ops/Deployment.md`、`ops/Runbook.md` |
| 产品或总体架构 | `architecture/Overview.md`、`architecture/Product.md` |
| 仅文档维护 | `docs/README.md` 与所有受影响权威文档 |

**小改动读法**：仅限单一模块、不涉接口/数据结构/同步字段/路由/Store/鉴权，且不改变 `Status.md` 或 `Issues.md` 状态时，可按任务关键词检索确认不触碰 frozen 区域与已知冲突。

## 验证节奏

编辑完成后统一验证一次；验证通过后只要补充修改任何源码或测试，前次结果立即作废，必须基于最终落盘代码重跑对应验证。

执行顺序由快到慢：类型/静态检查 → 对应行为测试 → OpenAPI/SDK 一致性 → 构建。下表定义各类改动的最小检查范围：

| 改动类型 | 必跑检查 |
| :--- | :--- |
| 纯文档、注释、文案 | 目录结构、相对链接、markdownlint 与 `git diff --check` |
| 前端局部（单组件/单 Store） | 对应端 `type-check` / 静态检查 + 行为回归测试 |
| 后端单模块 | 编译检查 + 对应单元/集成测试 |
| API / DTO / OpenAPI 契约 | `check-openapi.ps1` + 双端 `type-check` + 消费者测试 |
| 公共模块、配置、数据库、鉴权 | 定向回归 + 全量测试（核对基线差量）+ 构建 |

同一失败最多重试 3 次，之后停止并汇报根因、已尝试修复与阻塞点。

## 文档格式规范

所有现行 Markdown 文档须遵循根目录 `.markdownlint.json`（历史归档目录已在 `.markdownlintignore` 中排除）：

- 顶部统一使用 YAML Frontmatter（`updated`、`status`、`scope`），后接唯一 `#` 标题。
- `##` 与 `###` 标题不加手工编号，避免混用中文数字与阿拉伯数字；不跳级。
- 标题、列表、表格、代码块与警示块上下均须留空行。
- 表格仅用于短字段对照（禁止 `<br>` 换行），复杂说明改为 `###` 小节与短列表。
- 可执行命令统一放入带语言标识的代码块（不带 `$` 提示符），便于复制。
- 中西文及数字混排时加半角空格，中文正文统一全角标点。

## 完成前必须回写

仅当下表对应事实发生变化时回写；新增现行文档须落入 `current/`、`architecture/`、`contracts/` 或 `ops/` 并登记到 `docs/README.md`：

| 变化类型 | 回写目标 |
| :--- | :--- |
| 总体架构、目录边界 | `architecture/Overview.md` |
| 产品范围、PC 页面逻辑 | `architecture/Product.md` |
| 画面风格、视觉令牌、路由 | `architecture/FrontendDesign.md` |
| 后端实现、FSRS-6 与 Overview 调优 | `architecture/Server.md` |
| PC 实现、同步协调、加密缓存与 OCR | `architecture/PC.md` |
| Mobile / Tablet 实现与滞后边界 | `architecture/MobileTablet.md` |
| API / Chat 协议 | `contracts/API.md`、`contracts/ChatRuntime.md` |
| 数据库结构与同步字段 | `contracts/Database.md` |
| 状态、风险或路线门禁 | `current/Status.md`、`current/Issues.md`、`current/Roadmap.md` |
| 部署、排障与造数流程 | `ops/Deployment.md`、`ops/Runbook.md` |

## 分支与提交检查表

- 分支命名：`<type>/<topic>`（常用 `feat/`、`fix/`、`refactor/`、`docs/`、`chore/`）。
- Commit 格式：`<type>(<scope>): <summary>`，单一可独立回退的原子结果。

提交前依次核对以下 6 项：

1. 当前步对应检查与测试已基于最终落盘代码通过。
2. 仅通过 `git add -- <paths>` 精确暂存（禁止 `git add -A` 或 `git add .`）。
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
