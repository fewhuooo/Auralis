# Auralis 项目与系统总览

更新时间：2026-12-22

文档状态：现行

权威范围：项目定位、仓库目录、总体架构、信任与事务边界及核心数据流

事实来源：`Auralis-PC`、`Auralis-Mobile`、`Auralis-Server`、`packages/local-core` 与 `docker-compose.yml`

## 项目定位

Auralis 是面向学习场景的多端本地优先知识与任务工作台，围绕同一套 Spring Boot 后端与统一同步账本提供三个原生 Tauri 2 客户端目标：

| 端 | 载体与标识 | 核心职责 |
| --- | --- | --- |
| **PC**（`Auralis-PC`） | Windows x64 Tauri 2 原生 SQLite 桌面端（`com.auralis.app`） | 重度整理、学科工作区、本机原文件库与离线 OCR/解析、笔记与知识块、日程排期、FSRS-6 复习、本地统计与 AI 伴读 |
| **Mobile**（`Auralis-Mobile`） | Android 竖屏 Tauri 2 原生 App（`Auralis`，`com.auralis.mobile`） | 移动采集、当日待办/排期、轻量复习、番茄专注、统计与 AI 检索 |
| **Tablet**（`Auralis-Mobile`） | Android 横屏 Tauri 2 原生 App（`Auralis HD`，`com.auralis.hd`） | 多栏伴读预览、笔记与知识块、复习与统计、悬浮 AI 面板及默认关闭开关的本地画布 |
| **Server**（`Auralis-Server`） | Java 21 / Spring Boot 4.1 / Spring Modulith 2.1 模块化单体 | 认证会话、统一同步账本、FSRS-6 权威复习状态、专注序列、MinIO 对象元数据、摄入检索、AI 网关/配额与实时通知 |
| **共享内核**（`packages/local-core`） | `@auralis/local-core` TypeScript 包 | SQLite schema v18、`LocalRepository`、`LocalQueryService`、FSRS-6 引擎、Focus/Overview/Review 同步、`FreezableSqlDatabase`、`UserSessionRuntime` 与 5 通道 `SyncCoordinator` |

> 当前 `Auralis-PC` 已全面接入 `@auralis/local-core` v18；`Auralis-Mobile` 的接入边界见 [MobileTablet.md](MobileTablet.md) 与 [Issues.md](../current/Issues.md)。

## 仓库目录

```text
Auralis/
├── Auralis-PC/             # Vue 3 + Vite 8 + Tauri 2 桌面客户端（含 src-tauri/ 与 ocr-sidecar/）
├── Auralis-Mobile/         # Vue 3 + Vite 8 + Tauri 2 Android 手机/平板双目标工程
├── Auralis-Server/         # Spring Boot 模块化单体（12 个顶层领域包 + Flyway V1–V55）
├── packages/local-core/    # @auralis/local-core 共享本地优先内核（SQLite v18、同步与 FSRS-6）
├── scripts/                # OpenAPI 生成/校验、Server 测试、双端发布构建、MinIO 审计与种子脚本
├── deploy/                 # Caddy 2.9 HTTPS 网关叠加配置（docker-compose.caddy.yml、Caddyfile）
├── docs/                   # 唯一现行文档中心（入口为 docs/README.md）
├── docker-compose.yml      # 基础 4 服务栈：db、minio、minio-init、backend
├── docker-compose.overview-trace.yml  # 可选 Overview 诊断轨迹挂载叠加配置
├── .env.example            # 环境变量示例
└── AGENTS.md               # 工程协作硬性红线
```

基础设施默认仅包含 4 个 Compose 服务：`db`（`pgvector/pgvector:0.8.6-pg17-bookworm`）、`minio`、`minio-init`、`backend`，持久化卷为 `auralis-postgres-data` 与 `auralis-minio-data`。详细拓扑与配置见 [Deployment.md](../ops/Deployment.md)。

## 总体架构与模块边界

```mermaid
flowchart LR
    PC["Auralis-PC (Tauri 2 + SQLite v18)"] --> LC["@auralis/local-core"]
    PC --> Rust["Rust 原生层 + OCR Sidecar"]
    Mob["Auralis-Mobile (Phone / Tablet)"] -. "待接入" .-> LC
    LC --> API["Auralis-Server (/api/** + /ws/events)"]
    Rust --> MinIO["MinIO 对象存储 (直传 PUT/GET)"]
    API --> PG["PostgreSQL 17 + pgvector"]
    API --> MinIO
    API --> AI["外部 LLM / Embedding Provider"]
```

- **Server 12 个顶层包**（`com.auralis.app.*`）：`identity`、`subject`、`source`、`knowledge`、`task`、`note`、`review`、`focus`、`sync`、`ai`、`realtime`、`shared`。Spring Modulith 与 `ArchitectureTests` 强制约束禁止跨模块访问 `internal` 包、禁止业务适配器绕过 `AiInvocationGateway` 直调 Provider、禁止 Repository `@Query` 跨模块引用他方 `@Entity`。
- **客户端数据隔离**：PC 为纯原生 SQLite 桌面客户端（非 Tauri 环境抛出 `DESKTOP_TAURI_REQUIRED`），所有本地表按 `(user_id, device_id)` 作用域隔离；会话切换/登出/重置通过 `UserSessionRuntime` 与 `FreezableSqlDatabase` 阻断跨会话迟到写入。

## 信任、事务与锁序边界

1. **鉴权与会话吊销**：受保护 HTTP 端点由 `JwtAuthenticationFilter` 校验 Bearer Access JWT（`typ == "access"`）、用户 `ACTIVE`、`credentialGeneration`、设备未吊销与对应刷新会话未吊销；吊销会话/设备即时失效，并经 `AFTER_COMMIT` 事件断开关联 WebSocket 连接。刷新令牌仅可用于 `/api/auth/refresh`。
2. **所有权与不可信输入**：所有读写接口从认证主体获取 `userId`，不信任客户端传入的 owner、对象键、Provider URL、文件内容或模型输出；跨用户查询统一返回 `404`。
3. **固定锁序与事务隔离**：
   - 用户行悲观锁在 PostgreSQL 上采用 `FOR NO KEY UPDATE`，避免与子表外键 `FOR KEY SHARE` 死锁。
   - 跨资源锁序：`users` → `subjects`（按 UUID 升序）→ 具体资源（`sources` / `knowledge_blocks` / `tasks` / `notes` / `review_subject_settings` / `review_states`）→ 序列/高水位行（`review_sync_high_water` / `sync_cursor_high_water`）。
   - Chat 领域固定为 `conversations` → `chat_runs` → `chat_attempts` → `sources`（UUID 升序）；AI 用量守卫固定为 `users` → `ai_usage_locks`（`GLOBAL` → `USER:<id>` → `TASK:<hash>`）。
   - 跨表只读快照（分页快照、复习增量、Overview 读取、AI 用量快照）统一使用 `Isolation.REPEATABLE_READ`。
   - **禁止在数据库事务内执行外部 I/O**：MinIO 读写/HEAD/流式哈希、Gzip/JSON 校验、SMTP 发信、AI Provider HTTP/SSE 与 Embedding 调用均置于事务外执行；JPA `open-in-view` 全局关闭。
4. **生命周期与单实例假设**：软删除学科级联软删除下属 `Source`/`KnowledgeBlock`/`Task`/`Note` 并终止关联 Chat 运行；恢复学科不自动恢复子项。删除来源保留既有知识块与引用。资产 GC 先标 `ORPHANED`，事务提交后再删除 MinIO 对象。账号注销为异步延迟清理。进程内 WebSocket 路由、登录限流窗口与部分定时清理任务当前按单实例 Server 部署。

## 核心数据流

1. **核心同步（Core Sync）**：客户端本地 SQLite 事务写入镜像表与 `local_mutations` outbox → UI 立即更新 → `SyncCoordinator` `core` 通道经 `POST /api/sync/push` 推送、`GET /api/sync/pull` 增量拉取；游标过期时经 `GET /api/sync/snapshot/pages` 分页重建（覆盖 `SUBJECT`、`SOURCE`、`KNOWLEDGE_BLOCK`、`TASK`、`NOTE` 五类资源）。
2. **FSRS-6 复习**：客户端本地 `fsrs6.ts` 与服务端 `Fsrs6Scheduler` 共享同一 21 权重参数向量，离线入队 `local_review_intents`，通过 `/api/reviews/records`、`/api/reviews/undo`、`/api/reviews/subjects/{subjectId}/settings` 与 `/api/reviews/changes`（`sync_seq`）收敛。
3. **专注与本地统计**：专注会话经 `POST /api/focus-sessions`（按 `clientSessionId` 幂等）上传，并按 `user_seq` 通过 `GET /api/focus-sessions` 拉取多端记录；首页、周报与学科统计均由 `@auralis/local-core` `LocalQueryService` 在本地 SQLite 实时聚合。
4. **资料、OCR 与 RAG 摄入**：PC 先以未加密 SHA-256 存入本机资产库 → 申请 MinIO 预签名直传 → `complete` 建 `FILE` 来源（`AWAITING_CLIENT`）→ 后台 `BackgroundParserHost` 结合 PDF.js/Office 解析器与受管 Python OCR Sidecar 生成解析包 → OS Keyring AES-256-GCM 分块加密缓存（`AURL1`/`AURC1`）→ 上传预签名包 → 服务端事务外校验后原子入队 `IngestionWorker` 分块并调用 1024 维 Embedding 切换 `source_chunks` generation。
5. **AI Gateway、Overview 与 Chat**：统一经 `AiInvocationGateway` + `AiUsageGuard` 管控并发与额度（平台额度与 BYOK 分离计量）。Overview 采用直接 `CLEAN → OUTLINE → SUMMARY` Markdown v2 生成与独立 CAS 保存；Chat 采用协议 1 持久 `run`/`attempt`、锁定会话阅读范围、原生工具调用与 `UNKNOWN` 显式恢复。
6. **实时通知**：`POST /api/realtime/ticket` 签发 5 分钟一次性哈希 ticket → 连接 `WS /ws/events?ticket=...` → 接收 `SYNC_CHANGED`、`REVIEW_UPDATED`、`OVERVIEW_UPDATED`、`FOCUS_UPDATED` 唤醒对应同步通道。

## 继续阅读

- 产品规则与 PC 页面使用逻辑：[Product.md](Product.md)
- 五大核心机制技术设计：[Design.md](Design.md)
- 视觉令牌、交互栈与三端路由：[FrontendDesign.md](FrontendDesign.md)
- 各端实现细节：[Server.md](Server.md) · [PC.md](PC.md) · [MobileTablet.md](MobileTablet.md)
- 权威接口与数据契约：[API.md](../contracts/API.md) · [ChatRuntime.md](../contracts/ChatRuntime.md) · [Database.md](../contracts/Database.md)
