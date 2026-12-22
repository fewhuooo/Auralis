# Auralis 路线规划与发布前门禁

更新时间：2026-12-22

文档状态：现行路线与门禁

权威范围：工作优先级、架构重构待办、分领域收口清单、Tablet 手写保留边界与候选部署测试前门禁（R0–R6）

事实来源：现行架构与 [Issues.md](Issues.md)（2026-12-10 未提交草稿原文已保全至 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/RoadmapAndGates.md)）

## 推进原则与优先级

- **严格分开判定状态**：源码存在、自动验证通过、运行环境健康与人工业务验收互不等同；不将已合入重构重复列为待办。
- **优先级定义**：`P0` 防数据泄露/不可逆损失/凭据安全；`P1` 主流程与外部服务闭环；`P2` 发布与体验完善；`P3` 增强能力。
- **5 步推进流程**：确定目标与范围 → 查清现行代码与依赖 → 分步实现并原子提交 → 按影响闭包验证 → 更新文档与验收边界。

| 顺序 | 阶段 | 核心要求 |
| --- | --- | --- |
| 1 | 已知 correctness 与门禁 | 修复阻塞正确性、类型或核心测试的问题 |
| 2 | 身份、资料与数据恢复 | 鉴权撤销、资产一致性、加密密钥与本地库恢复闭环 |
| 3 | PC 与跨端主流程 | 双设备并发同步、Mobile/Tablet 接入与真机验收 |
| 4 | AI 与外部依赖质量 | 真实 Provider、长文质量、流式恢复与 LLM 建议 |
| 5 | 候选发布（R0–R6） | 配置、制品、安全、监控、备份恢复与回滚演练 |
| 6 | 后续能力 | 平板手写正式开放与其他平台独立排期 |

## 架构重构与体验优化待办（2026-12-10 登记更新）

1. **页面层解耦（非 AI）** — **已完成（2026-12-21，`refactor/pc-page-decoupling`）**：拆分 `Profile`、`Dashboard`、`Asset`、`SubjectWorkspace`（非 AI 部分），抽离 `useZenTooltip`/`useFileRegistration`，认证收口 `useAuthStore`，统一非模态 Escape/IME 与浮层层级。
2. **复习机制优化（FSRS-6）** — **已完成（2026-12-21～22，`refactor/review-fsrs6-redesign`，已合入 `main`）**：全栈 Clean-Break 迁至 FSRS-6（`V55` + `@auralis/local-core` v18 + 双模式 Zen UI），`SubjectReviewPane.vue` 拆入 `components/subject/review/*` 并经 Store/Repository 访问。
3. **AI 功能解耦** — **计划中（下一专题）**：将耦合在 `SubjectWorkspace/index.vue` 的 Chat 流式/settling 状态机、Overview 生成与同步运行时，以及 `Profile/index.vue` 的 BYOK 配置校验/用量/`autoOverview` 抽离为独立领域服务/组合式边界。

## Mobile / Tablet 落地顺序

已完成 Vue 3 + Vite 8 + Tauri 2 双包迁移（`Auralis` `com.auralis.mobile` / `Auralis HD` `com.auralis.hd`）。后续按 5 阶段推进：
1. 统一任务日期、复习与数据范围（接入 `@auralis/local-core` v18、分页快照、本地统计与 FSRS-6 4 路由）。
2. 手机资料采集、PC 整理与平板阅读（真实文件与正式总览）。
3. 平板资料伴读、知识编辑、来源回跳与专注计时统计。
4. 本地自由画布与分屏学习（见下方手写边界）。
5. 收口导航、平板学习首页、触控与逐端真机验收。

## 分领域收口清单

- **后端与数据**：官方远程 `Dockerfile` 联网构建验证；`SyncRetentionService` 定时任务生产日志核验；参数边界 P2 收口；多副本部署前 Overview 跨实例去重复核；历史 DDL 留存表与诊断落盘清理策略；账号注销后对象永久清理验证；PG17 规模性能与多设备并发测试；`#3` Overview File 批量状态接口（按需）；非调试环境关闭聊天原文落盘。
- **PC 桌面**：完成 AI 功能解耦（#3）；双设备并发同步与 FSRS-6 冲突采用实测；`P1-PC-Document-Encryption-Recovery`（按需）；文件处理/OCR/预览异常与大文件实测；暗色/窄窗/拖放/IME 与 CSP/字体/单实例/代理热切换现场点验；Windows x64 MSI 安装/升级/卸载与离线 OCR 验证；Local Asset 备份导出恢复入口；持续保持 `check:r4-pc` 与 `test:r4-pc` 全绿。
- **Mobile / Tablet**：解除 `P1-Mobile-Unified-Sync-Lag` 并清零 `vue-tsc` 错误；物理手机与平板全流程验收；Release Keystore 正式签名；HTTPS/WSS 与 `network_security_config.xml`/CORS 收口；MinIO 直传与弱网/SSE 断流恢复；后台计时与多指缩放内存测试；评估并启用适当 CSP。
- **AI 与 RAG**：真实 Provider 端到端流式/取消/`UNKNOWN` 恢复验收；Overview 复杂长文质量与多批预算期限评估；CLEAN 混合行保护与大纲稳定性调优；估算器密集英文/代码/OCR 长尾留出验证；中文语义召回与抗提示注入评测；`SuggestionService` 接入真实 LLM/RAG 与引用核验；真实 429/5xx/TLS/密钥轮换演练。
- **基础设施与发布**：扩展 CI 覆盖构建/测试/扫描（当前已有 OpenAPI CI）；镜像消化固定、SBOM 与漏洞扫描；PG + MinIO + 密钥一致性备份恢复演练与 RPO/RTO 记录；监控告警与日志轮转验证；`deploy/docker-compose.caddy.yml` 真实域名 TLS 演练；同版本制品可追溯清单；回滚步骤演练；上线前全套权威文档一致性核对。

## Tablet 手写保留边界

- **开关与隔离**：`VITE_TABLET_HANDWRITING_NOTES_ENABLED` 默认关闭；画布数据仅存本机，**不进入 Server 同步**。
- **架构原则**：独立数据域不伪装知识块；批注按 `subject_id`/`asset_id`/`mode` 绑定；笔迹原始数据优先，AI 转换为可选派生；开关与数据迁移分离（关入口不删数据）。
- **启用前 7 项任务**：① 通过 `test:tablet`；② 完成版本/序列化/损坏/容量边界处理；③ 提供手动导出与账号隔离验证；④ 真机验证画布/笔刷/橡皮/撤销；⑤ 验证长时/低内存/后台/大文档表现；⑥ 明确图文混排/套索/分屏上下文边界；⑦ 全部验收后开启开关并同步文档。

## 部署测试前门禁（R0–R6）

**候选范围**：Windows x64 PC Tauri、Android 手机（`Auralis`）、Android 平板（`Auralis HD`）。范围外：PC Web/H5/微信、iOS/iPadOS、平板手写云同步、跨实例消息代理、AI 自动篡改领域数据。

### R0：基线与范围冻结
- `R0-01` 确认候选发布目标、环境范围与验收角色。
- `R0-02` 冻结分支、提交哈希、工作树保护状态与回退边界。
- **放行 `G0`**：范围与基线书面确认，无未决 P0。

### R1：后端正确性与核心契约
- `R1-01` BYOK/Provider HTTPS、DNS 钉扎、禁重定向、期限与密钥保护通过验证。
- `R1-02` 摄入 `claim`/`lease`/`revision`/stale worker 围栏通过并发测试。
- `R1-03` 真实 PG `pgvector` 写入、用户隔离、`generation` 切换与回滚验证。
- `R1-04` Chat 协议 1 run/attempt/工具/SSE/取消/`UNKNOWN` 回归通过。
- `R1-05` 版本、锁序、分页、cursor、墓碑、Sync 与 30 天清理验证。
- `R1-06` Maven/Java 21/配置、`open-in-view: false` 与调试端点关闭核验。
- **放行 `G1`**：Server 隔离 PG17 + MinIO 全量测试通过且 0 回归。

### R2：基础设施与外部依赖集成
- `R2-01` Compose 4 服务（`db`、`minio`、`minio-init`、`backend`）配置解析与一致性校验。
- `R2-02` 后端非 root 镜像可构建并固定 digest。
- `R2-03` 真实 PG/pgvector 迁移、约束、锁、向量与执行计划核查。
- `R2-04` MinIO PUT/HEAD/complete/GET/delete 及异常孤儿对账。
- `R2-05` Provider 429/5xx/超时/断流/非法响应及受控真实 chat/embedding 冒烟。
- **放行 `G2`**：集成依赖全绿，官方镜像可复现构建。

### R3：API 契约与多端同源
- `R3-01` 运行时 OpenAPI 与冻结 `auralis-openapi.json` 及 `API.md`/`ChatRuntime.md` 一致。
- `R3-02` PC/Mobile `schema.ts` 同源生成并通过类型门禁。
- `R3-03` 版本、旧数据显式迁移、`cursor` reset 路径核验完毕。
- **放行 `G3`**：`scripts/check-openapi.ps1` 通过且双端零契约漂移。

### R4：客户端工程与原生打包
- `R4-01` PC 路由守卫、会话隔离、配置与 `/ws/events` ticket 核验。
- `R4-02` PC 契约、user+device 隔离、outbox、上传与 AI 上下文边界通过。
- `R4-03` Tauri SQLite、文件、keyring、权限、MSI 安装/升级/卸载与恢复。
- `R4-04` Mobile/Tablet `type-check`、`check:r4-mobile`、`test:r4-mobile`、`test:tablet` 与双端构建通过。
- `R4-05` Android 手机与平板真实 API、SQLite、隔离、冲突、WS、复习与 Chat。
- `R4-06` Android Release 签名、HTTPS/WSS、`network_security_config.xml`、`http://tauri.localhost` CORS、体积与真机。
- `R4-07` Tablet 工作区、横屏触控、1.0 视口、IndexedDB 缓存与手写边界。
- **放行 `G4`**：三端正式包与真机基础链路均通过验证。

### R5：端到端业务验收
- `R5-01` 认证全链路与双用户严格隔离实测。
- `R5-02` 上传 → 解析/OCR/摄入 → 检索引用 → 删除全链路。
- `R5-03` 双设备同步、断网重连、冲突解决、`cursor reset` 与墓碑收敛。
- `R5-04` FSRS-6 复习（计划复习/自由自测/结课/撤销/冲突采用）与 Task 状态/日期统计。
- `R5-05` 有无冲突资料引用、Overview 多批、Chat 取消恢复及脱敏指标。
- `R5-06` Windows PC + Android 手机/平板三端视觉、触控、输入法、权限、横屏分屏与长时证据。
- **放行 `G5`**：全量 E2E 证据齐全，无未闭环 P0/P1 缺陷。

### R6：发布、安全与运维就绪
- `R6-01` 扩展 CI 全绿且 0 P0。
- `R6-02` 依赖/镜像固定、SBOM/安全扫描、CORS/TLS/密钥/调试端点/限流核验。
- `R6-03` 脱敏日志、指标、告警触发与恢复证据。
- `R6-04` PG + MinIO + 密钥一致性备份恢复与实测 RPO/RTO（个人中心 JSON 非完整备份）。
- `R6-05` 镜像、客户端、OpenAPI、Flyway、SBOM 同版本可追溯。
- `R6-06` 全套现行文档与实际系统一致。
- `R6-07` 记录实测构建警告、产物大小与未发布能力清单。
- **放行 `G6`**：形成包含版本、证据索引、已知风险与回滚负责人的正式放行记录。
