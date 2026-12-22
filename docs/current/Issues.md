# Auralis 未关闭问题与风险登记

更新时间：2026-12-22

文档状态：现行风险登记

权威范围：仅登记当前尚未关闭的问题、验收缺口与关闭条件

事实来源：当前源码核对、最新测试与用户实测反馈（已关闭历史条目见 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/IssuesAndReview.md)）

## 一、主跟踪风险（P1）

| 风险 ID | 当前状态 | 影响 | 关闭条件 |
| --- | --- | --- | --- |
| `P1-Review-FSRS6-Live-Gate` | Server/PC 代码、两轮 Reviewer、自动测试与 12-22 单机桌面实测均已通过并合入 `main` | 在线 `Ctrl+Z` 撤销回声、跨学科移动知识块、离线重连与双端冲突采用仅有节点级回归，缺真实双设备实测 | 完成真实多设备并发复习同步与冲突采用实测（可与下方统一同步门禁合并关闭） |
| `P1-Mobile-Unified-Sync-Lag` | 按授权延后；`schema.ts` 已同步 `V55`，业务层仍滞后统一同步流与 `V55` | `Auralis-Mobile` `vue-tsc` 失败，且旧 `useSyncApi`/`statsApi`/`reviewApi` 指向已下线路由 | 独立任务接入 `@auralis/local-core` v18、分页快照、本地统计与 FSRS-6 4 路由，通过 `type-check`、`test:r4-mobile`、`test:tablet` 与真机联调 |
| `P1-Unified-Sync-PG17-And-GUI-Gate` | PG17+MinIO 全量、新卷重建与单机常规桌面走查已通过 | 本机直连 `docker.io` 解析 `dockerfile:1.7` 超时，官方远程 `Dockerfile` 构建未验；极端并发/双设备同步与 Android 真机未验收 | 联网/代理下通过官方 `Auralis-Server/Dockerfile` 构建，并完成桌面极端并发/双设备同步与 Android 真机验收 |
| `P1-PC-PerPage-PlanA-Audit` | 源码、构建、单测与只读 Reviewer（0B/0I）已完成 | 真实 Tauri GUI 专项（注销跳登录、浮层提示、`/asset` 队列红点/重解析、`/subject` 路由恢复/`FILE_AI`/笔记防覆盖/块删除/拖放）未全量点验 | 补齐真实桌面端对应 GUI 场景验收 |
| `P1-PC-Document-Encryption-Recovery` | 用户因已有「重置本地数据」兜底确认暂缓 | `e2ee.ts` 吞 keyring 异常返回 `false`，`crypto.rs` 折叠损坏为 `Ok(false)`，`runtime.ts` 阻断无密钥重建 | 仅 keyring 明确缺失时自动重建并清理旧加密 cache/续传进度，验证 Windows Credential Manager 持久化且非缺失错误原样透出 |
| `P1-Phase5-Suggestion-Quality` | `SuggestionService` 仍为确定性模板，`citations` 为空 | 尚无真实 LLM/RAG 建议生成与引用核验 | 接入真实 LLM/RAG 建议并完成引用与人工质量验收 |

## 二、分领域开放验收缺口

### PC 数据、认证、排期与 UI
- **认证与多设备撤销（P1）**：改密后其他设备旧凭证失效、登录守卫刷新/过期/失败导航、账号注销后后台对象永久清理未实机核验（`P1-Auth-Guard`、`P1-Backend-Contract-Cutover`、`P1-Device-Identifier-Contract-Cutover`）。
- **本地仓储与并发（P1）**：长期连续编辑、墓碑/未结算 mutation、迟到写入与双设备冲突（含云端删除随快照到达时的本机内容保留）（`P1-PC-Local-Repository-Cutover`、`P1-PC-Knowledge-Late-Publish` 实机竞态）。
- **时间线与复习规模性能（P1）**：真实 Tauri 原生拖放/连续换位/未结算取消重排/断网重启及 PG 多设备排期（`P1-PC-Task-Scheduling-Atomicity`）；真实数据规模下的 FSRS-6 复习加载/同步耗时与 PG 多设备并发。
- **桌面专项 GUI（P2）**：暗色/窄窗/拖放/中文输入法、新 CSP + 自托管字体 + 双开单实例聚焦 + 代理热切换现场点验、自动概览开关专项、注册预校验与最新构建体积重核、以及 2026-10-07 遗留项（`O1/O2/O5/O6/O7/O8`）对现行源码复核。

### PC 文件、OCR、资产与安装
- **处理链与 OCR 现场（P1）**：DOC/PPT、OCR 页级进度/空页、断网续传、修订替换、跨设备接手、OCR 中删除与 MinIO 异常收敛（`P1-PC-Document-Real-Processing-Validation`、`P1-PC-OCR-GUI-Validation`、`P1-PC-AI-Reading-Flow`、`P1-PC-OCR-Privacy-Observation`）。
- **预览、直传与资产备份（P1/P2）**：异常缓存回退与大文件缩放/旋转内存占用（`P1-PC-FilePreview-GUI-Validation`、`P2-PC-File-Viewer-Validation`）；真实 MinIO 直传/CORS/大小与 hash 不符/超时/重复 complete/生产 bucket policy（`P1-Asset-Verification`、`P2-PC-Asset-Upload-Validation`）；Local Asset 备份/导出/恢复入口。
- **Windows x64 MSI（P2）**：安装/升级/卸载、安装后离线 OCR 与数据保留实测（`P2-PC-Tauri-MSI-Bundle`）。

### Overview、Chat 与 AI 安全
- **Overview（P1）**：复杂长文语义质量（限定条件/例外遗漏、主题密度、多批预算期限）；大纲编辑与第 501 文件同步；真实代理断连/取消归因与超时对齐（`P1-PC-Overview-Tauri-Provider-Attribution`、`P1-PC-Overview-Timeout-Mismatch`）；多副本跨实例去重复核（`P1-PC-Overview-Server-Deduplication`）；历史 DDL 留存表与诊断导出清理策略。
- **Chat 与 AI 安全（P1/P2）**：思考脱敏与时间轴真实 Provider/GUI 验收、`UNKNOWN` 显式恢复与断流/503/取消真实联调（`P1-PC-AI-Recovery-Validation`、`P2-Phase5-Stream-Granularity`）、`read_source_overview` 现行镜像回放、中文语义召回/抗提示注入评测、真实 DNS/TLS/429/5xx/密钥轮换（`P1-Phase5-Provider-Security`），以及调试环境用完关闭 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED`。

### Mobile / Tablet 与生产基础设施
- **Android 手机与平板发布前 3 门禁（P1）**：① 物理真机全流程（多指缩放、软键盘、后台计时、弱网/SSE 断流、MinIO 直传、多设备同步）；② Release Keystore 正式签名；③ 切换 HTTPS/WSS 后收口 `network_security_config.xml` 明文域与服务端 CORS 白名单（`P1-Mobile-Platform-Validation`、`P2-Tablet-Validation`）。
- **Server 收敛与发布演练（P1/P2）**：进程崩溃/stale worker/重连补传跨设备终态（`P1-Phase5-Ingestion-Fencing`、`P1-PC-Source-Convergence-External-Validation`、`P1-Backend-Docker-Gate`）；`SyncRetentionService` 定时任务生产形态日志核验（`P1-Server-Scheduled-Retention-Transaction`）；PG+MinIO+密钥一致性备份恢复演练（RPO/RTO）、监控告警与扩展 CI（`P1-Phase5-External-Infra`、`P2-Infra-Readiness`、`P2-Migration-Strategy`）。

## 三、开放 P2 跟进汇总（`P2-Post-Audit-Followups`）

- **Server 明确延后尾项**：`#3` Overview File 批量状态接口；参数边缘校验（`PushRequest.mutations`/`ReadingContext.sourceIds` 空元素 NPE、部分 `\u0000`/时间下界/IPv6 `UrlSecurityPolicy`/`X-Overview-Request-Id`/`ChatReadTools`）；多副本前 Overview 去重复核；非调试环境关闭聊天原文诊断落盘。
- **PC 代码与文案残余**：`chatProcessFormat.ts` 与 `SubjectWorkspace` 脚本错误提示残留中文硬编码；`download_local_asset` 剩余边缘复查。
- **Reviewer 依规延后 `OPTIONAL` 分类**：随对应模块维护顺带清理并补行为回归，不单独立项——涉及 `DocumentJobRunner`/`ParsedDocumentUploadCoordinator`/`useAssetStore.upload` 窄窗取消与围栏、`V51` `buildUniqueName` UTF-16 代理对、`syncCoordinator` mid-pass 原始异常透传、`localSchema` `sanitizeLocalCacheReceipt` 严格对齐、`runtime.ts` `currentScopeTicket`、`AppHeader`/`Login` `handleWindowResize` `.catch`、`document_cache.rs` 删除重试顺序、`smoothStreamBuffer.finish()` `!destroyed` 守卫、`engine.py` RGBA 白底与 `exif_transpose`、`tauri.ts` `pageNumber` 上界、`http_client.rs` `is_loopback_host`（`::ffff:127.0.0.1`/`*.localhost`）与 `REG_EXPAND_SZ`、`single_instance.rs` 回退错误与闪窗、`check-r4-pc.mjs` 扫 `index.html`、`build-ocr-sidecar.ps1` 未用变量，以及非 AI 解耦留存的 4 个 `:value`/`@input` 子组件与夹具兼容绑定。
