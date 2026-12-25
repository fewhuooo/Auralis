---
updated: 2026-12-22
status: active
scope: 未关闭问题、验收缺口、开放 P2 跟进项与关闭条件
---

# Auralis 未关闭问题与风险登记

本页仅登记当前尚未关闭的问题与验收缺口。已关闭历史条目保存在 [2026-12-22 快照](../archive/snapshots/maintenance-2026-12-22/IssuesAndReview.md)。

## 主跟踪风险

### P1-Review-FSRS6-Live-Gate

- **状态**：Server 与 PC 代码、两轮只读代码审查（Reviewer）、自动测试及 2026-12-22 单机桌面实测均已通过并合入 `main`。
- **影响**：在线按 `Ctrl+Z` 撤销评分后云端回传是否覆盖本地撤销结果（撤销回声）、跨学科移动知识块、离线重连与双端冲突采用尚缺真实双设备实测。
- **关闭条件**：完成真实多设备并发复习同步与冲突采用实测（可与统一同步门禁合并闭环）。

### P1-Mobile-Unified-Sync-Lag

- **状态**：按授权延后；`schema.ts` 已同步 `V55`，业务层仍滞后于统一同步流程与后端 `V55` 数据结构。
- **影响**：`Auralis-Mobile` 类型检查失败，且旧 `useSyncApi`、`statsApi` 与 `reviewApi` 仍调用已下线路由。
- **关闭条件**：接入 `@auralis/local-core` v18、分页快照、本地统计与 4 个 FSRS-6 复习路由（`/api/reviews/*`），并通过类型检查、单测与真机联调。

### P1-Unified-Sync-PG17-And-GUI-Gate

- **状态**：PG17 + MinIO 全量测试、空数据卷从零初始化迁移与单机桌面端常规流程人工核验已通过。
- **影响**：本机直连 `docker.io` 解析 BuildKit 语法前端镜像 `docker/dockerfile:1.7` 超时，官方 `Dockerfile` 完整构建未验；极端并发与 Android 真机未验收。
- **关闭条件**：联网或代理下通过官方 `Auralis-Server/Dockerfile` 完整构建，并完成双设备并发与 Android 真机验收。

### P1-PC-PerPage-PlanA-Audit

- **状态**：PC 非 AI 页面按页解耦方案（PlanA）的代码、构建、单测与只读代码审查（0 Blocker / 0 Important）已完成。
- **影响**：退出登录后跳转登录页、全局浮层提示、`/asset` 上传与解析队列，以及 `/subject` 路由恢复、文件类 AI 笔记（`FILE_AI`）、笔记防覆盖保护与块删除等桌面界面场景尚未逐项人工验收。
- **关闭条件**：补齐真实桌面端对应 GUI 场景的人工验收。

### P1-PC-Document-Encryption-Recovery

- **状态**：因用户已有「重置本地数据」兜底，按确认暂缓。
- **影响**：`Auralis-PC/src/api/e2ee.ts` 静默捕获系统密钥环（OS Keyring）读取异常后直接返回 `false`；`src-tauri/src/crypto.rs` 将密钥损坏归并为 `Ok(false)`；`src/services/documentProcessing/runtime.ts` 在无可用密钥时阻断重建流程。
- **关闭条件**：仅在系统密钥环明确报告密钥缺失时才自动重建并清理旧加密缓存与续传进度，其余读取故障原样报错，并验证 Windows 凭据管理器持久化。

### P1-Phase5-Suggestion-Quality

- **状态**：`SuggestionService` 仍返回按固定规则拼接的静态模板文案，引用列表 `citations` 为空。
- **影响**：尚未接入真实大模型（LLM）与知识检索（RAG）建议生成及引用核验。
- **关闭条件**：接入真实 LLM/RAG 建议并完成引用正确性与人工质量验收。

## 分领域开放验收缺口

### PC 数据、认证、排期与 UI

- **认证与多设备撤销（P1）**：改密后其他设备旧凭证失效、登录守卫异常导航与注销后后台对象永久清理尚未完成真实环境人工验证（`P1-Auth-Guard`）。
- **本地仓储与并发（P1）**：长期连续编辑、软删除墓碑（tombstone，向其他设备同步删除状态）、本地待同步队列（outbox）未结算变更、异步迟到写入防护与双端冲突尚未完成实机复测（`P1-PC-Local-Repository-Cutover`）。
- **时间线与复习规模性能（P1）**：真实桌面端 WebView 内时间线拖放排期、断网重启恢复、PG 多设备排期与大数据量 FSRS-6 复习性能尚未完成实测与压测（`P1-PC-Task-Scheduling-Atomicity`）。
- **桌面专项 GUI（P2）**：暗色模式、窄窗口、拖放、中文输入法（IME），以及内容安全策略（CSP）、自托管字体、单实例聚焦（重复启动自动唤起旧窗口）与系统代理动态切换尚待现场人工验收。
- **其他待复核项（P2）**：自动概览开关专项、注册预校验、构建体积重核，以及原 2026-10-07 审计项 `O1/O2/O5–O8`（统计失败反馈、搜索失败与空结果区分、UTC 今日标记、时间线跨日/跨周守卫及同名学科并发）待对现行源码重核。

### PC 文件、OCR、资产与安装

- **处理链与 OCR 现场（P1）**：DOC/PPT 解析、OCR 页级进度与空页、断网续传、修订替换、跨设备接手及 MinIO 异常收敛仍待实机全链路验收。
- **预览与直传（P1/P2）**：异常缓存回退、大文件缩放内存占用、真实 MinIO 直传/CORS、大小与哈希不符、超时及生产 bucket 策略仍待验收。
- **本地资产备份（P1）**：Local Asset 尚缺完整的备份、导出与恢复入口。
- **Windows x64 MSI（P2）**：安装、升级、卸载及安装后离线 OCR 与数据保留尚待实测（`P2-PC-Tauri-MSI-Bundle`）。

### Overview、Chat 与 AI 安全

- **Overview 质量与边界（P1）**：复杂长文语义质量、限定条件与例外保护、大纲编辑，以及单学科文件超过单页快照上限（500 条）时的第 501 个文件跨页同步仍待验收。
- **Overview 运行时（P1）**：真实代理断连与取消归因、超时层级对齐、多实例部署下的并发生成去重复核，以及历史遗留数据表清理策略仍待闭环。
- **Chat 真实联调（P1/P2）**：经安全过滤的思考时间轴展示、模型调用结果进入不确定状态（`UNKNOWN`）后的用户显式恢复结算、断流/503/手动取消处理，以及 `read_source_overview` 读取现行 v2 总览结果的联调回放均待真实 Provider 验证。
- **检索与安全（P1）**：中文语义召回与抗提示注入评测、真实 DNS/TLS/429/5xx/密钥轮换，以及排查结束后关闭聊天原文诊断落盘开关均待验收与落实。

### Mobile / Tablet 与生产基础设施

- **Android 真机全流程（P1）**：多指缩放、软键盘、后台计时、弱网/SSE 断流、MinIO 直传与多设备同步均待物理真机验收。
- **Android 发布合规（P1）**：待配置正式发布签名密钥库（Release Keystore），并在切换 HTTPS/WSS 后收紧 `network_security_config.xml`（移除开发期明文 HTTP 放行项）与 CORS 来源白名单。
- **Server 异常收敛（P1）**：进程崩溃、因租约过期而失效的工作线程（stale worker，须被版本号拦下迟到写入）与重连补传终态，以及 `SyncRetentionService` 定时清理任务生产日志仍待核验。
- **运维演练（P1/P2）**：PG + MinIO + 密钥一致性备份恢复（实测最大可接受数据丢失窗口 RPO 与业务恢复耗时 RTO）、监控告警与扩展 CI 覆盖仍待演练建设。
- **MinIO 官方 Docker Hub 镜像下架（P1）**：Docker Hub 已删除 `minio/minio` 与 `minio/mc` 公共仓库（CI 拉取返回 HTTP 404），`ci.yml` 的 `server-test` 暂以 `-Dauralis.minio.it=false` 跳过 `MinioAssetStorageIntegrationTests`；新环境部署 `docker-compose.yml` 与恢复 CI 对象存储集成测试前须迁移至兼容 S3 镜像源。

## 开放 P2 跟进汇总

以下非阻塞尾项归入 `P2-Post-Audit-Followups`，随对应模块维护顺带清理：

### Server 明确延后尾项

- Overview File 批量状态服务端接口。
- 参数边缘校验：`PushRequest.mutations` 与 `ReadingContext.sourceIds` 空元素 NPE、部分 `\u0000`/时间下界与 IPv6 `UrlSecurityPolicy`。
- 多实例部署前的 Overview 跨实例并发去重复核。
- 非调试环境关闭 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED` 诊断落盘。

### PC 代码与文案残余

- `chatProcessFormat.ts` 与 `SubjectWorkspace` 脚本错误提示中残留的中文硬编码。
- `download_local_asset` 剩余边缘路径复查。

### 只读代码审查延后项

- **文件与上传**：`DocumentJobRunner`、`ParsedDocumentUploadCoordinator` 与 `useAssetStore.upload` 在状态切换窄窗口内的取消竞态与会话世代围栏校验。
- **数据库与同步**：Flyway Java 迁移 `V51` 重名截断时避免切碎 UTF-16 代理对（如 Emoji）；`syncCoordinator` 同步中途异常透传原始错误；`localSchema` 对齐严格回执校验。
- **前端细节**：解析运行时在会话切换边界补齐 `currentScopeTicket` 校验；`AppHeader`/`Login` 窗口 resize 回调补 `.catch`；`smoothStreamBuffer.finish()` 补充 `!destroyed` 守卫。
- **原生与 OCR**：`document_cache.rs` 调整临时文件删除与重试顺序；`engine.py` 将透明图片（RGBA）铺白底并按 EXIF 自动旋转；`tauri.ts` 补齐 `pageNumber` 上界校验。
- **代理与窗口**：`http_client.rs` 回环地址判断补充 `::ffff:127.0.0.1` 与 `*.localhost`，兼容注册表可扩展字符串 `REG_EXPAND_SZ`；`single_instance.rs` 保留首次回退错误细节。
- **脚本与表单组件**：`check-r4-pc.mjs` 补扫 `index.html`；清理 `build-ocr-sidecar.ps1` 未用变量；复核非 AI 解耦留存的 4 个使用 `:value`/`@input` 的子组件与夹具兼容绑定（保持不阻断当前流程）。
