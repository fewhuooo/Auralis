---
updated: 2026-12-22
status: active
scope: 未关闭问题、验收缺口、开放 P2 跟进项与关闭条件
---

# Auralis 未关闭问题与风险登记

本页仅登记当前尚未关闭的问题与验收缺口。已关闭历史条目保存在 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/IssuesAndReview.md)。

## 主跟踪风险

### P1-Review-FSRS6-Live-Gate

- **状态**：Server/PC 代码、两轮 Reviewer、自动测试与 2026-12-22 单机桌面实测均已通过并合入 `main`。
- **影响**：在线 `Ctrl+Z` 撤销回声、跨学科移动知识块、离线重连与双端冲突采用缺真实双设备实测。
- **关闭条件**：完成真实多设备并发复习同步与冲突采用实测（可与统一同步门禁合并闭环）。

### P1-Mobile-Unified-Sync-Lag

- **状态**：按授权延后；`schema.ts` 已同步 `V55`，业务层仍滞后统一同步流与 `V55`。
- **影响**：`Auralis-Mobile` `vue-tsc` 失败，且旧 `useSyncApi`/`statsApi`/`reviewApi` 指向已下线路由。
- **关闭条件**：接入 `@auralis/local-core` v18、分页快照、本地统计与 FSRS-6 4 路由，并通过类型检查、单测与真机联调。

### P1-Unified-Sync-PG17-And-GUI-Gate

- **状态**：PG17 + MinIO 全量测试、新卷重建与单机常规桌面走查已通过。
- **影响**：直连 `docker.io` 解析 `dockerfile:1.7` 超时，官方远程 `Dockerfile` 未验；极端并发与 Android 真机未验收。
- **关闭条件**：联网/代理下通过官方 `Auralis-Server/Dockerfile` 构建，并完成双设备并发与 Android 真机验收。

### P1-PC-PerPage-PlanA-Audit

- **状态**：源码、构建、单测与只读 Reviewer（0 Blocker / 0 Important）已完成。
- **影响**：注销跳登录、浮层提示、`/asset` 队列与 `/subject` 路由恢复/`FILE_AI`/笔记防覆盖等 GUI 场景未全量点验。
- **关闭条件**：补齐真实桌面端对应 GUI 场景验收。

### P1-PC-Document-Encryption-Recovery

- **状态**：因用户已有「重置本地数据」兜底，按确认暂缓。
- **影响**：`e2ee.ts` 吞 keyring 异常返回 `false`，`crypto.rs` 折叠损坏为 `Ok(false)`，`runtime.ts` 阻断无密钥重建。
- **关闭条件**：仅 keyring 明确缺失时自动重建并清理旧加密 cache/续传进度，非缺失错误原样透出并验证凭据持久化。

### P1-Phase5-Suggestion-Quality

- **状态**：`SuggestionService` 仍为确定性模板，`citations` 为空。
- **影响**：尚无真实 LLM/RAG 建议生成与引用核验。
- **关闭条件**：接入真实 LLM/RAG 建议并完成引用与人工质量验收。

## 分领域开放验收缺口

### PC 数据、认证、排期与 UI

- **认证与多设备撤销（P1）**：改密后其他设备失效、登录守卫异常导航与注销后对象永久清理未实机验（`P1-Auth-Guard`）。
- **本地仓储与并发（P1）**：长期编辑、墓碑/未结算 mutation、迟到写入与双端冲突未实机复测（`P1-PC-Local-Repository-Cutover`）。
- **时间线与复习规模性能（P1）**：真实 Tauri 原生拖放/断网重启及 PG 多设备排期与 FSRS-6 规模性能（`P1-PC-Task-Scheduling-Atomicity`）。
- **桌面专项 GUI（P2）**：暗色/窄窗/拖放/中文输入法、新 CSP/自托管字体/单实例聚焦/代理热切换现场点验。
- **其他待复核（P2）**：自动概览开关专项、注册预校验、构建体积重核与 2026-10-07 遗留项（`O1/O2/O5–O8`）重查。

### PC 文件、OCR、资产与安装

- **处理链与 OCR 现场（P1）**：DOC/PPT、OCR 页级进度/空页、断网续传、修订替换、跨设备接手与 MinIO 异常收敛。
- **预览与直传（P1/P2）**：异常缓存回退与大文件缩放内存；真实 MinIO 直传/CORS/大小与 hash 不符/超时与生产 bucket policy。
- **本地资产备份（P1）**：Local Asset 尚缺完整备份、导出与恢复入口。
- **Windows x64 MSI（P2）**：安装/升级/卸载、安装后离线 OCR 与数据保留实测（`P2-PC-Tauri-MSI-Bundle`）。

### Overview、Chat 与 AI 安全

- **Overview 质量与边界（P1）**：复杂长文语义质量、限定条件/例外保护、大纲编辑与第 501 文件同步。
- **Overview 运行时（P1）**：真实代理断连/取消归因与超时对齐、多副本跨实例去重复核、历史 DDL 留存表清理策略。
- **Chat 真实联调（P1/P2）**：思考脱敏时间轴、`UNKNOWN` 显式恢复、断流/503/取消与 `read_source_overview` 现行镜像回放。
- **检索与安全（P1）**：中文语义召回/抗提示注入评测、真实 DNS/TLS/429/5xx/密钥轮换，及排查后关闭聊天原文诊断落盘。

### Mobile / Tablet 与生产基础设施

- **Android 真机全流程（P1）**：多指缩放、软键盘、后台计时、弱网/SSE 断流、MinIO 直传与多设备同步。
- **Android 发布合规（P1）**：Release Keystore 正式签名，切换 HTTPS/WSS 后收口 `network_security_config.xml` 与 CORS 白名单。
- **Server 收敛（P1）**：进程崩溃/stale worker/重连补传终态与 `SyncRetentionService` 定时任务生产日志核验。
- **运维演练（P1/P2）**：PG + MinIO + 密钥一致性备份恢复（RPO/RTO）、监控告警与扩展 CI 覆盖。

## 开放 P2 跟进汇总

以下非阻塞尾项归入 `P2-Post-Audit-Followups`，随对应模块维护顺带清理：

### Server 明确延后尾项

- Overview File 批量状态服务端接口。
- 参数边缘校验：`PushRequest.mutations` 与 `ReadingContext.sourceIds` 空元素 NPE、部分 `\u0000`/时间下界与 IPv6 `UrlSecurityPolicy`。
- 多副本部署前的 Overview 跨实例去重复核。
- 非调试环境关闭 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED`。

### PC 代码与文案残余

- `chatProcessFormat.ts` 与 `SubjectWorkspace` 脚本错误提示中残留的中文硬编码。
- `download_local_asset` 剩余边缘路径复查。

### 只读 Reviewer 延后项

- **文件与上传**：`DocumentJobRunner` / `ParsedDocumentUploadCoordinator` / `useAssetStore.upload` 窄窗取消与围栏。
- **数据库与同步**：`V51` `buildUniqueName` 代理对保护、`syncCoordinator` mid-pass 原始异常透传、`localSchema` 严格回执校验。
- **前端细节**：`runtime.ts` `currentScopeTicket`、`AppHeader`/`Login` resize `.catch`、`smoothStreamBuffer.finish()` `!destroyed` 守卫。
- **原生与 OCR**：`document_cache.rs` 删除重试顺序、`engine.py` RGBA 白底与 `exif_transpose`、`tauri.ts` `pageNumber` 上界。
- **代理与工具**：`http_client.rs` `is_loopback_host`（`::ffff:127.0.0.1`/`*.localhost`）与 `REG_EXPAND_SZ`、`single_instance.rs` 回退错误。
- **脚本与样式**：`check-r4-pc.mjs` 扫描 `index.html`、`build-ocr-sidecar.ps1` 未用变量、4 个 `:value`/`@input` 子组件与夹具绑定。
