# PR 说明

## 变更摘要

简要说明本 PR 解决的问题、核心改动与取舍（如包含默认值假设或延后项，请一并列出）。

## 涉及模块

- [ ] `Auralis-Server`（后端 / 数据库迁移）
- [ ] `Auralis-PC`（桌面前端 / Tauri Rust / OCR Sidecar）
- [ ] `Auralis-Mobile`（手机 / 平板）
- [ ] `packages/local-core`（本地数据库与同步核心）
- [ ] `docs/` / `scripts/` / 基础设施 / CI

## 验证命令与结果

请按四级状态严格区分（源码存在、自动检查通过、运行环境健康、人工业务验收）：

- **自动检查命令与结果**：
- **运行环境 / 联调核验**：
- **人工 GUI / 真机待验收项**：
- **未运行的检查及原因**：

## 关联文档与问题

- 关联 Issue / 风险项：
- 已同步权威文档（按 `docs/Workflow.md` 回写矩阵）：

## 合并前自检清单

- [ ] PR 标题符合 `<type>(<scope>): <summary>` 规范。
- [ ] 改动最小闭环，未夹带无关重构、死代码或兼容双轨。
- [ ] 若修改接口或 DTO，已同步 `docs/contracts/openapi/auralis-openapi.json` 与双端 `generated/schema.ts`。
- [ ] 未提交 `.env`、密钥、签名文件（`*.jks` / `*.keystore` / `*.p12`）或构建产物。
- [ ] 仅基于最终落盘代码完成验证，无未说明的回归。
