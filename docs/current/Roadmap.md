---
updated: 2026-12-22
status: active
scope: 工作优先级、重构待办、领域收口清单与发布门禁（R0–R6）
---

# Auralis 路线规划与发布前门禁

本页维护当前工作优先级、分领域收口清单、平板手写保留边界与候选部署门禁。未关闭问题详见 [Issues.md](Issues.md)，2026-12-10 待办草稿原文见 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/RoadmapAndGates.md)。

## 推进原则与优先级

- **四级状态分离**：源码存在、自动验证通过、运行环境健康与人工业务验收互不等同；不将已合入 `main` 的重构重复列为待办。
- **优先级定义**：`P0` 防数据泄露与凭据安全；`P1` 主流程与外部依赖闭环；`P2` 发布与体验完善；`P3` 增强能力。
- **推进节奏**：确定范围 → 核查现行代码 → 原子提交实现 → 按影响闭包验证 → 回写权威文档。

下表定义工作推进顺序：

| 顺序 | 阶段 | 核心目标 |
| :--- | :--- | :--- |
| 1 | 正确性与门禁 | 修复阻塞正确性、类型或核心测试的问题 |
| 2 | 身份与数据恢复 | 鉴权撤销、资产一致性、加密密钥与本地库恢复闭环 |
| 3 | PC 与跨端主流程 | 双设备并发同步、Mobile/Tablet 接入与真机验收 |
| 4 | AI 与外部依赖 | 真实 Provider、长文质量、流式恢复与 LLM 建议 |
| 5 | 候选发布（R0–R6） | 配置、制品、安全、监控、备份恢复与回滚演练 |
| 6 | 后续能力 | 平板手写正式开放与其他平台独立排期 |

## 架构重构待办

以下 3 项于 2026-12-10 登记，状态词遵循 [README.md](../README.md#状态词典)：

- **页面层解耦（非 AI）**：**已构建待验收**（2026-12-21，`refactor/pc-page-decoupling`）。已合入 `main`，拆分 `Profile`、`Dashboard`、`Asset` 与 `SubjectWorkspace` 非 AI 部分；剩余桌面 GUI 验收见 [Issues.md](Issues.md)。
- **复习机制优化（FSRS-6）**：**已构建待验收**（2026-12-22，`refactor/review-fsrs6-redesign`）。已合入 `main` 并完成单机实测，全栈迁至 FSRS-6（`V55` + `@auralis/local-core` v18 + 双模式 Zen UI）；剩余双设备并发实测见 [Issues.md](Issues.md)。
- **AI 功能解耦**：**计划中（下一专题）**。计划将 `SubjectWorkspace` 中的 Chat 流式与 Overview 运行时，以及 `Profile` 中的自带模型密钥（BYOK）配置与用量逻辑抽离为独立领域服务。

## Mobile 与 Tablet 落地顺序

双包已迁移至 Vue 3 + Vite 8 + Tauri 2（`Auralis` / `Auralis HD`），后续按顺序推进：

1. 统一任务日期、复习与数据范围（接入 `@auralis/local-core` v18、分页快照、本地统计与 4 个 FSRS-6 复习路由 `/api/reviews/*`）。
2. 手机资料采集、PC 整理与平板阅读（真实文件与正式总览）。
3. 平板资料伴读、知识编辑、来源回跳与专注计时统计。
4. 本地自由画布与分屏学习（见下文手写边界）。
5. 定型并统一导航结构、平板学习首页、触控反馈与逐端真机验收。

## 分领域收口清单

### 后端与数据

- 验证官方 `Dockerfile` 在联网或代理下的完整构建，并以 SHA-256 镜像摘要（digest）固定基础镜像版本以保证可复现。
- 核验 `SyncRetentionService` 定时任务生产日志及注销后对象永久清理。
- 收口参数校验 P2 边缘项与多实例部署前的 Overview 跨实例并发去重复核。
- 完成 PG17 规模性能、多设备并发测试，并制定历史遗留数据表清理策略。
- 按需补齐 Overview File 批量状态接口；非调试环境关闭聊天原文诊断落盘。

### PC 桌面

- 完成 AI 功能解耦重构与双设备并发/FSRS-6 冲突采用云端最新状态的实测。
- 按需落地 `P1-PC-Document-Encryption-Recovery`。
- 实测文件处理、OCR、预览异常、大文件内存与 Local Asset 备份导出恢复。
- 人工实机验收暗色模式、窄窗口、拖放、中文输入法（IME），以及内容安全策略（CSP）、自托管字体、单实例聚焦与系统代理动态切换。
- 完成 Windows x64 MSI 安装、升级、卸载与离线 OCR 验证。

### Mobile 与 Tablet

- 解除 `P1-Mobile-Unified-Sync-Lag` 并清零 `vue-tsc` 错误。
- 完成物理手机与平板全流程、MinIO 直传、弱网/SSE 断流与后台计时验收。
- 配置 Release Keystore 正式签名，收紧 `network_security_config.xml` 与 CORS 白名单。
- 评估并启用适度的移动端 CSP 策略。

### AI 与 RAG

- 完成真实 Provider 流式、取消、`UNKNOWN` 恢复与 429/5xx/TLS 演练。
- 评估 Overview 复杂长文质量、原文清洗（CLEAN）阶段对“噪声与正文混排”混合行的保护及大纲稳定性。
- 使用未参与调参的独立验证集（留出样本）评估密集英文、代码与 OCR 文本等长尾场景下的 Token 估算准确度。
- 评测中文语义召回与抗提示注入，将 `SuggestionService` 接入真实 LLM/RAG。

### 基础设施与发布

- 扩展 CI 覆盖构建、测试与安全扫描（当前已启用 OpenAPI 契约漂移检查 CI）。
- 完成依赖与镜像固定、软件物料清单（SBOM）生成、漏洞扫描与日志轮转验证。
- 演练 PG + MinIO + 密钥一致性备份恢复（实测最大数据丢失窗口 RPO 与恢复耗时 RTO）及 Caddy TLS 部署。
- 建立同版本制品追溯清单并演练回滚步骤。

## Tablet 手写保留边界

- **默认隔离**：`VITE_TABLET_HANDWRITING_NOTES_ENABLED` 默认关闭；画布数据仅存本机，不进入云端同步。
- **架构原则**：使用独立本机数据域，不混入或伪装为知识块；按 `subject_id`/`asset_id`/`mode` 绑定；笔迹原始数据优先，AI 转换可选；关闭功能开关仅隐藏入口，不删除本地已有笔迹。

启用前须依次完成以下任务：

- 通过 `test:tablet` 自动化测试。
- 补齐数据版本、序列化、损坏恢复与容量边界处理。
- 提供手动导出能力并验证跨账号隔离。
- 真机验证画布、笔刷、橡皮、撤销以及长时、低内存与大文档表现。
- 明确图文混排、套索与分屏上下文交互边界，验收通过后开启开关并同步文档。

## 部署测试前门禁

候选范围：Windows x64 PC Tauri、Android 手机（`Auralis`）、Android 平板（`Auralis HD`）。范围外：PC Web/H5/微信、iOS/iPadOS、平板手写云同步、跨实例消息代理与 AI 自动领域写入。

### 基线与范围冻结（R0）

- `R0-01` 确认候选发布目标、环境范围与验收角色。
- `R0-02` 冻结分支、提交哈希、工作树保护状态与回退边界。
- **放行 `G0`**：范围与基线书面确认，无未决 P0。

### 后端正确性与核心契约（R1）

- `R1-01` BYOK/Provider HTTPS、DNS 钉扎（绑定公网 IP 防 DNS 重绑定/SSRF 攻击）、禁重定向、请求总超时期限（deadline）与密钥保护通过验证。
- `R1-02` 文档入库任务的认领（claim）、租约续期（lease）、修订版本（revision）及过期工作线程（stale worker）并发写入拦截通过测试。
- `R1-03` 真实 PG `pgvector` 写入、用户隔离、向量索引重建世代（generation）原子切换与回滚验证。
- `R1-04` Chat 协议 1 的 run/attempt/工具/SSE/取消/`UNKNOWN` 回归通过。
- `R1-05` 版本、锁序、分页、同步游标（cursor）、软删除墓碑、Sync 与 30 天清理验证。
- `R1-06` Maven/Java 21/配置、禁用视图层延迟加载（`open-in-view: false`）与调试端点关闭核验。
- **放行 `G1`**：Server 隔离 PG17 + MinIO 全量测试通过且 0 回归。

### 基础设施与外部依赖集成（R2）

- `R2-01` Compose 4 服务（`db`、`minio`、`minio-init`、`backend`）配置解析与一致性校验。
- `R2-02` 后端非 root 镜像（UID `10001`）可构建并固定 SHA-256 镜像摘要（digest）。
- `R2-03` 真实 PG/pgvector 迁移、约束、锁、向量与执行计划核查。
- `R2-04` MinIO 上传、校验、完成、下载、删除及数据库与对象不一致（孤儿记录/孤儿对象）对账。
- `R2-05` Provider 429/5xx/超时/断流/非法响应及受控真实 chat/embedding 冒烟。
- **放行 `G2`**：集成依赖全绿，官方镜像可复现构建。

### API 契约与多端同源（R3）

- `R3-01` 运行时 OpenAPI 与冻结 `auralis-openapi.json` 及 `API.md`/`ChatRuntime.md` 一致。
- `R3-02` PC/Mobile `schema.ts` 同源生成并通过类型门禁。
- `R3-03` 版本、旧数据显式迁移与游标失效时触发全量分页快照重建（`resetRequired`）路径核验完毕。
- **放行 `G3`**：`scripts/check-openapi.ps1` 通过且双端零契约漂移。

### 客户端工程与原生打包（R4）

- `R4-01` PC 路由守卫、会话隔离、配置与 `/ws/events` ticket 核验。
- `R4-02` PC 契约、user+device 隔离、本地待同步变更队列（outbox）、上传与 AI 上下文边界通过。
- `R4-03` Tauri SQLite、文件、keyring、权限、MSI 安装/升级/卸载与恢复。
- `R4-04` Mobile/Tablet 的 `type-check`、`check:r4-mobile`、`test:r4-mobile`、`test:tablet`、`check-tablet-sidebar-transition.mjs` 与双端构建通过。
- `R4-05` Android 手机与平板真实 API、SQLite、隔离、冲突、WS、复习与 Chat。
- `R4-06` Android Release 签名、HTTPS/WSS、`network_security_config.xml`、`http://tauri.localhost` CORS 与真机。
- `R4-07` Tablet 工作区、横屏触控、固定 `1.0` 初始缩放视口（防误缩放错位）、IndexedDB 缓存与手写边界。
- **放行 `G4`**：三端正式包与真机基础链路均通过验证。

### 端到端业务验收（R5）

- `R5-01` 认证全链路与双用户严格隔离实测。
- `R5-02` 上传 → 解析/OCR/摄入 → 检索引用 → 删除全链路。
- `R5-03` 双设备同步、断网重连、冲突解决、`cursor reset` 与墓碑收敛。
- `R5-04` FSRS-6 复习（计划复习/自由自测/结课/撤销/冲突采用）与 Task 状态/日期统计。
- `R5-05` 资料观点一致与存在内容矛盾两类场景下的引用核验、Overview 多批、Chat 取消恢复及脱敏指标。
- `R5-06` Windows PC + Android 手机/平板三端视觉、触控、输入法、权限、横屏分屏与长时证据。
- **放行 `G5`**：全量 E2E 证据齐全，无未闭环 P0/P1 缺陷。

### 发布、安全与运维就绪（R6）

- `R6-01` 扩展 CI 全绿且 0 P0。
- `R6-02` 依赖与镜像固定、SBOM/安全扫描、CORS/TLS/密钥/调试端点/限流核验。
- `R6-03` 脱敏日志、指标、告警触发与恢复证据。
- `R6-04` PG + MinIO + 密钥一致性备份恢复与实测 RPO/RTO（个人中心 JSON 非完整备份）。
- `R6-05` 镜像、客户端、OpenAPI、Flyway、SBOM 同版本可追溯。
- `R6-06` 全套现行文档与实际系统一致。
- `R6-07` 记录实测构建警告、产物大小与未发布能力清单。
- **放行 `G6`**：形成包含版本、证据索引、已知风险与回滚负责人的正式放行记录。
