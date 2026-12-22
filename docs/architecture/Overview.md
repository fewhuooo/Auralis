---
updated: 2026-12-22
status: active
scope: 项目定位、仓库结构、系统架构、信任锁序与核心数据流
---

# Auralis 项目与系统总览

Auralis 是面向学习场景的多端本地优先知识与任务工作台，围绕同一 Spring Boot 后端交付三个原生 Tauri 2 客户端目标。

## 端与组件分工

下表列出仓库现行全部运行组件及其定位：

| 组件 | 载体与标识 | 核心职责 |
| :--- | :--- | :--- |
| PC（`Auralis-PC`） | Windows x64 Tauri 2（`com.auralis.app`） | 原生 SQLite 主工作台、本机文件库/离线文字识别（OCR）、笔记、排期、间隔重复复习（FSRS-6）与 AI |
| Mobile（`Auralis-Mobile`） | Android 竖屏 APK（`com.auralis.mobile`） | 移动采集、当日待办/排期、轻量复习、专注与 AI 检索 |
| Tablet（`Auralis-Mobile`） | Android 横屏 APK（`com.auralis.hd`） | 多栏伴读预览、笔记与知识块、悬浮 AI 与本地自由画布 |
| Server（`Auralis-Server`） | Java 21 / Spring Boot 4.1 单体 | 鉴权、同步变更日志、FSRS-6、按序专注记录、MinIO 元数据、AI 网关与 WebSocket 实时推送 |
| 共享内核（`packages/local-core`） | `@auralis/local-core` TypeScript 包 | SQLite v18、本地仓储/统计、FSRS-6、会话冻结（退出/切号时阻断滞后写入）与 5 通道同步 |

> [!NOTE]
> `Auralis-PC` 已接入 `@auralis/local-core` v18，同步协调器包含 5 个通道：`asset`（资产）、`core`（核心实体）、`review`（复习）、`overview`（总览）与 `focus`（专注）。`Auralis-Mobile` 滞后情况见 [MobileTablet.md](MobileTablet.md) 与 [Issues.md](../current/Issues.md)。

## 仓库目录

仓库根目录结构如下：

```text
Auralis/
├── Auralis-PC/             # Vue 3 + Vite 8 + Tauri 2 桌面端（含 src-tauri/ 与 ocr-sidecar/）
├── Auralis-Mobile/         # Vue 3 + Vite 8 + Tauri 2 Android 双目标工程
├── Auralis-Server/         # Spring Boot 模块化单体（12 个领域包，Flyway V1–V55：50 SQL + 5 Java 迁移）
├── packages/local-core/    # 共享本地优先内核（SQLite v18、同步协调与 FSRS-6）
├── scripts/                # OpenAPI、测试、双端发布构建、MinIO 审计与种子脚本
├── deploy/                 # Caddy 2.9 HTTPS 网关叠加配置
├── docs/                   # 唯一现行文档中心（入口为 docs/README.md）
├── docker-compose.yml      # 基础 4 服务：db、minio、minio-init、backend
├── docker-compose.overview-trace.yml  # 可选 Overview 诊断轨迹叠加配置
├── .env.example            # 环境变量模板
└── AGENTS.md               # 工程协作硬性红线
```

## 总体架构

下图展示现行组件间的调用与存储拓扑（客户端均经后端签发的预签名 URL 直传 MinIO）：

```mermaid
flowchart LR
    PC["Auralis-PC (Tauri 2 + SQLite v18)"] --> LC["@auralis/local-core"]
    PC --> Rust["Rust 原生层 + OCR Sidecar"]
    Mob["Auralis-Mobile (Phone / Tablet)"] -. "待接入" .-> LC
    LC --> API["Auralis-Server (/api/** + /ws/events)"]
    Rust --> MinIO["MinIO 对象存储 (经预签名 URL 直传 PUT/GET)"]
    Mob -.-> MinIO
    API --> PG["PostgreSQL 17 + pgvector"]
    API --> MinIO
    API --> AI["外部 LLM / Embedding Provider"]
```

- **Server 模块边界**：包含 `identity`、`subject`、`source`、`knowledge`、`task`、`note`、`review`、`focus`、`sync`、`ai`、`realtime`、`shared` 共 12 个顶层包。
- **架构守护**：Spring Modulith 与 `ArchitectureTests` 强制禁止跨模块访问 `internal` 包、禁止绕过 `AiInvocationGateway` 直调 Provider、禁止 `@Query` 跨模块引用他方实体。
- **桌面端隔离**：PC 为纯原生 SQLite 桌面端（非 Tauri 环境抛出 `DESKTOP_TAURI_REQUIRED`），全部本地表按 `(user_id, device_id)` 隔离。

## 信任、事务与锁序边界

- **即时会话吊销**：`JwtAuthenticationFilter` 拒绝使用 refresh token 访问普通 API，每次校验账号有效、凭据代际（改密或重置后递增以即时作废旧令牌）及设备与刷新会话均未吊销；吊销即刻生效并断开 WebSocket。
- **所有权与输入边界**：服务端始终从认证主体取 `userId`，不信任客户端传入的 owner、对象键、URL、文件或模型输出；跨用户查询统一返回 `404`（避免向未授权用户暴露资源是否存在）。
- **核心写路径锁序**：PostgreSQL 用户行锁使用 `FOR NO KEY UPDATE`（仅阻塞用户行更新/删除，不阻塞子表外键并发写入）；写路径严格遵循 `users → subjects (UUID 升序) → 具体资源行 → 同步高水位行`（记录用户最新变更序号的游标锚点），消除并发死锁。
- **领域专用锁序**：Chat 会话与轮次并发更新遵循 `conversations → chat_runs → chat_attempts → sources`；全局/用户/任务三级 AI 配额预扣遵循 `users → ai_usage_locks (GLOBAL → USER → TASK)`。
- **一致读快照与事务外 I/O**：跨表只读快照统一使用 `Isolation.REPEATABLE_READ`（可重复读隔离级别，防止分页前后数据撕裂）；全局关闭 JPA `open-in-view`（强制在事务内完成 DTO 映射，避免长连接占用）；MinIO、SMTP 与外部 AI 调用严禁放在数据库事务内。
- **级联生命周期**：软删除学科会级联软删除下属子项并终止关联 Chat 运行；恢复学科时不会自动恢复已删除子项。
- **单实例部署边界**：当前 WebSocket 路由与部分内存限流窗口按单实例后端设计，不依赖跨实例消息代理。

## 核心数据流

- **Core Sync**：先在同一本地 SQLite 事务中写入业务镜像表与待同步变更队列（`local_mutations` 发件箱/outbox），确保原子一致；再经 `core` 通道调用 `POST /api/sync/push` 与 `GET /api/sync/pull` 同步，游标过期时拉取分页快照重建。
- **FSRS-6 复习**：客户端 `fsrs6.ts` 与服务端 `Fsrs6Scheduler` 共享官方 21 个权重参数，保证离线与云端排期一致，经 4 个 `/api/reviews/*` 路由按复习域递增序号 `sync_seq` 收敛。
- **专注与本地统计**：`POST/GET /api/focus-sessions` 按用户递增序号 `user_seq` 同步专注记录；仪表盘、周报与学科统计全部由 `LocalQueryService` 在本地实时计算，离线也可即时查看。
- **文件、OCR 与摄入**：PC 端在本地未加密保存原始文件（供预览与导出）并经预签名 URL 直传 MinIO；后台解析与离线 OCR 完成后，将结果以 AES-256-GCM 加密缓存于本机磁盘；上传解析包时由 Rust 层解密并校验 SHA-256，打包为 gzip 压缩的 `parsed-document-v1` 直传对象存储；服务端校验后入队分块并生成 1024 维语义向量写入 `pgvector`。
- **AI 网关与实时通知**：AI 请求统一经 `AiInvocationGateway` 与 `AiUsageGuard` 管控配额；`POST /api/realtime/ticket` 签发一次性票据握手 `/ws/events`（避免将长效 JWT 暴露在 URL 中），推送事件唤醒对应同步通道。

## 继续阅读

- 产品规则与 PC 页面逻辑：[Product.md](Product.md)
- 画面风格、视觉令牌与三端路由：[FrontendDesign.md](FrontendDesign.md)
- 各端实现细节：[Server.md](Server.md)、[PC.md](PC.md)、[MobileTablet.md](MobileTablet.md)
- 接口与数据契约：[API.md](../contracts/API.md)、[ChatRuntime.md](../contracts/ChatRuntime.md)、[Database.md](../contracts/Database.md)
