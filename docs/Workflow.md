---
updated: 2026-12-25
status: active
scope: 协作流程、必读与验证矩阵、文档规范及提交与 PR/CI 门禁清单
---

# 协作流程、验证规范与提交检查清单

本文件维护任务执行前的必读矩阵、验证节奏、文档格式规范、回写要求与交接模板。

> [!NOTE]
> 工程红线、分支隔离、根因定位先行与代码风格约束统一维护在根目录 [AGENTS.md](../AGENTS.md)。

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
4. 现状与开放风险以 `current/Status.md`、`current/Issues.md` 为准；设计与接口规范以 `architecture/`、`contracts/` 为准。
5. 排期与发布门禁以 `current/Roadmap.md` 为准。
6. `docs/archive/`（仅作历史追溯，不作为现行依据）。

## 任务必读矩阵

所有修改任务都必须先阅读 [Status.md](current/Status.md) 与 [Issues.md](current/Issues.md)，再按领域补读下表文档：

| 任务领域 | 额外必读文档 |
| :--- | :--- |
| PC 客户端 | [PC.md](architecture/PC.md)、[FrontendDesign.md](architecture/FrontendDesign.md) |
| Mobile / Tablet | [MobileTablet.md](architecture/MobileTablet.md)、[FrontendDesign.md](architecture/FrontendDesign.md) |
| 后端服务 | [Server.md](architecture/Server.md)、[API.md](contracts/API.md) |
| Chat 流式与工具协议 | [ChatRuntime.md](contracts/ChatRuntime.md) |
| 数据、同步与核心机制 | [Database.md](contracts/Database.md)、[Server.md](architecture/Server.md)、[PC.md](architecture/PC.md) |
| 基础设施与运维 | [Deployment.md](ops/Deployment.md)、[Runbook.md](ops/Runbook.md) |
| 产品或总体架构 | [Overview.md](architecture/Overview.md)、[Product.md](architecture/Product.md) |
| 仅文档维护 | [README.md](README.md) 与所有受影响权威文档 |

**小改动快速读法**：当改动仅限单一模块、不涉及接口、数据结构、同步字段、路由、Store 或鉴权，且不改变 `Status.md` 与 `Issues.md` 状态时，可按关键词检索上述文档，确认不触碰 `frozen` 区域（已通过测试、审查或人工验收的稳定代码）及已知冲突。

## 验证节奏

编辑完成后统一验证一次；验证通过后只要补充修改任何源码或测试，前次结果立即作废，必须基于最终落盘代码重跑对应验证。

执行顺序由快到慢：类型检查 / 静态检查 → 对应行为测试 → OpenAPI / SDK 一致性 → 构建。下表定义各类改动的最小检查范围：

| 改动类型 | 必跑检查 |
| :--- | :--- |
| 纯文档、注释、文案 | 目录结构、相对链接、markdownlint 与 `git diff --cached --check` |
| 前端局部（单组件/单 Store） | 对应端 `type-check` / 静态检查 + 对应行为回归测试 |
| 后端单模块 | 编译检查 + 对应单元测试与集成测试 |
| API / DTO / OpenAPI 契约 | `scripts/check-openapi.ps1` + 双端 `type-check` + 受影响双端接口与协议行为测试（如 `test:r4-pc` / `test:r4-mobile`） |
| 公共模块、配置、数据库、鉴权 | 定向回归 + 全量测试（核对基线差量：区分本轮新增回归与 `Issues.md` 中既有问题）+ 构建 |

同一失败最多重试 3 次，之后停止并汇报根因、已尝试修复与阻塞点。

## 文档格式规范

所有现行 Markdown 文档须遵循根目录 `.markdownlint.json`（历史归档目录已在 `.markdownlintignore` 中排除）：

- 顶部统一使用 YAML Frontmatter（`updated`、`status`、`scope`），后接唯一 `#` 标题。
- `##` 与 `###` 标题不加手工编号，避免混用中文数字与阿拉伯数字；不跳级。
- 标题、列表、表格、代码块与警示块上下均须留空行。
- 表格仅用于结构化对照（禁止 `<br>` 换行），复杂说明改为 `###` 小节与短列表。
- 可执行命令统一放入带语言标识的代码块（不带 `$` 提示符），便于复制。
- 中英文及数字与中文之间加半角空格（如 `2026-12-22 实测`）；常见英文单位紧随数值（如 `500 ms` 或 `8.19s`，同一文档保持一致）；中文正文统一使用全角标点。

## 完成前必须回写

仅当下表对应事实发生变化时回写；新增现行文档须落入 `current/`、`architecture/`、`contracts/` 或 `ops/` 并登记到 [README.md](README.md)：

| 变化类型 | 回写目标 |
| :--- | :--- |
| 总体架构、目录边界 | `architecture/Overview.md` |
| 产品范围、PC 页面逻辑 | `architecture/Product.md` |
| 画面风格、视觉令牌、路由 | `architecture/FrontendDesign.md` |
| 后端实现、FSRS-6（间隔重复复习算法）与 Overview（AI 总览生成流水线） | `architecture/Server.md` |
| PC 实现、同步协调、加密缓存与 OCR（离线文字识别） | `architecture/PC.md` |
| Mobile / Tablet 实现现状与同步层滞后范围 | `architecture/MobileTablet.md` |
| API / Chat 协议 | `contracts/API.md`、`contracts/ChatRuntime.md` |
| 数据库结构与同步字段 | `contracts/Database.md` |
| 状态、风险或路线门禁 | `current/Status.md`、`current/Issues.md`、`current/Roadmap.md` |
| 部署、排障与测试数据初始化流程 | `ops/Deployment.md`、`ops/Runbook.md` |
| CI / PR 工作流与分支保护策略 | `docs/Workflow.md`、`docs/ops/Deployment.md`、`docs/current/Status.md` |

## 分支与提交检查表

- 分支命名：`<type>/<topic>`（常用 `feat/`、`fix/`、`refactor/`、`docs/`、`chore/`）。
- Commit 格式：`<type>(<scope>): <summary>`，每次提交只包含一个完整、可独立验证且可单步回退的改动。

提交前依次核对以下 6 项：

1. 当前步对应检查与测试已基于最终落盘代码通过。
2. 仅通过 `git add -- <paths>` 精确暂存（禁止 `git add -A` 或 `git add .`）。
3. 核对 `git diff --cached --name-status` 无无关改动或死代码。
4. 运行 `git diff --cached --check` 确认暂存区无空白错误。
5. 受影响契约、SDK 与权威文档已同步。
6. 仅做本地 `git commit`，未获明确指令禁止 `git push`。

## PR 与 CI 门禁合入流程

- **受保护主干约束**：远端 `main` 已启用 GitHub Repository Ruleset（`Protect main (CI & PR Gate)`，无管理员绕过），**禁止向 `main` 直接推送、强推或删除分支**；所有修改必须经独立分支提交 Pull Request 合入。
- **PR 标题与正文要求**：
  - 标题必须符合 Conventional Commits 格式 `<type>(<scope>): <summary>`（允许省略 `scope`，允许类型为 `feat`、`fix`、`refactor`、`docs`、`chore`、`test`、`ci`、`perf`、`style`、`build`、`revert`）。
  - 正文须按 [PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) 如实填写变更摘要、涉及模块、四级状态分离验证记录、文档回写与合并前自检清单。
  - 若改动涉及 `.github/workflows/*`，本地推送凭据须具备 `workflow` scope（使用 GitHub CLI 凭据助手时执行 `gh auth refresh -h github.com -s workflow` 补权）。
- **远端必选检查（Required Status Checks）**：PR 合并前须全部通过以下 3 项 GitHub Actions 必选检查（`0` 人审批，`strict=false`，不强制合并前先同步最新 `main`）：
  1. `CI Gate`（`.github/workflows/ci.yml`）：PR 经 `changes` 路径过滤仅运行受影响模块；修改 `ci.yml`、`.gitattributes` 或合入 `main` 触发 `push` 时执行全量检查。
  2. `Conventional PR Title`（`.github/workflows/pr-checks.yml`）：校验 PR 标题格式。
  3. `PR Diff & Security Hygiene`（`.github/workflows/pr-checks.yml`）：校验空白与冲突标记，并扫描 PR 差异及全部提交历史拦截 `.env`、签名密钥、`ai_config_backup.json` 与禁止入库的构建产物（含 `node_modules/`、`target/`、`dist/`、`file-viewer/` 等）。
- **自动合并与分支清理**：仓库已启用 `allow_auto_merge`、`delete_branch_on_merge` 与 `allow_update_branch`（允许 `Squash`、`Merge` 与 `Rebase`）。推荐常规 PR 在提单后开启自动合并（如 `Squash`），3 项必选检查全绿后自动合入 `main` 并删除远端源分支。合入后本地按需同步主干并清理旧特性分支：

```bash
git fetch origin main:main --prune
git branch -D <branch>
```

- **CI 失败排障与测试纪律**：远端作业失败时必须拉取失败日志定位根因，严禁通过绕过检查或屏蔽核心断言强行合入。所有自动化测试必须能在干净的远端 Runner 上独立复现，禁止依赖 `.gitignore` 忽略的本机私有目录（如 `docs/test/`）或本机残留容器缓存。

## 最终交接模板

```text
完成内容：本轮实际完成的结果（含所做假设）
修改文件：按领域列出文件
提交基线：分支名与本地 commit 哈希/消息
验证命令：实际执行的命令
验证结果：通过/失败/受限与关键输出（区分本轮新增回归与既有基线）
未运行的检查：检查项 + 原因
文档回写：已同步的权威文档
剩余风险：未关闭问题与关闭条件
人工验收：GUI/真机/外部服务待验收项
工作树保护：确认既有改动未被覆盖
```
