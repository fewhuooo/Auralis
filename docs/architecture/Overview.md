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
| PC（`Auralis-PC`） | Windows x64 Tauri 2（`com.auralis.app`） | 原生 SQLite 主工作台、本机文件库/OCR、笔记、排期、FSRS-6 与 AI |
| Mobile（`Auralis-Mobile`） | Android 竖屏 APK（`com.auralis.mobile`） | 移动采集、当日待办/排期、轻量复习、专注与 AI 检索 |
| Tablet（`Auralis-Mobile`） | Android 横屏 APK（`com.auralis.hd`） | 多栏伴读预览、笔记与知识块、悬浮 AI 与本地自由画布 |
| Server（`Auralis-Server`） | Java 21 / Spring Boot 4.1 单体 | 鉴权、同步账本、FSRS-6、专注序列、MinIO 元数据、AI 网关与 WS |
| 共享内核（`packages/local-core`） | `@auralis/local-core` TypeScript 包 | SQLite v18、本地仓储/统计、FSRS-6、会话冻结与 5 通道同步 |

> [!NOTE]
> `Auralis-PC` 已全面接入 `@auralis/local-core` v18；`Auralis-Mobile` 当前同步层滞后情况见 [MobileTablet.md](MobileTablet.md) 与 [Issues.md](../current/Issues.md)。

## 仓库目录

仓库根目录结构如下：

```text
Auralis/
├── Auralis-PC/             # Vue 3 + Vite 8 + Tauri 2 桌面端（含 src-tauri/ 与 ocr-sidecar/）
├── Auralis-Mobile/         # Vue 3 + Vite 8 + Tauri 2 Android 双目标工程
├── Auralis-Server/         # Spring Boot 模块化单体（12 个领域包 + Flyway V1–V55）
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

下图展示现行组件间的调用与存储拓扑：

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

- **Server 模块边界**：包含 `identity`、`subject`、`source`、`knowledge`、`task`、`note`、`review`、`focus`、`sync`、`ai`、`realtime`、`shared` 共 12 个顶层包。
- **架构守护**：Spring Modulith 与 `ArchitectureTests` 强制禁止跨模块访问 `internal` 包、禁止绕过 `AiInvocationGateway` 直调 Provider、禁止 `@Query` 跨模块引用他方实体。
- **桌面端隔离**：PC 为纯原生 SQLite 桌面端（非 Tauri 环境抛出 `DESKTOP_TAURI_REQUIRED`），全部本地表按 `(user_id, device_id)` 隔离。

## 信任、事务与锁序边界

- **即时会话吊销**：`JwtAuthenticationFilter` 每次请求校验 `typ == "access"`、`ACTIVE`、`credentialGeneration`、设备未吊销与刷新会话未吊销；吊销即刻生效并断开 WS。
- **所有权与输入边界**：服务端始终从认证主体取 `userId`，不信任客户端传入的 owner、对象键、URL、文件或模型输出；跨用户查询统一返回 `404`。
- **固定锁序**：PG 用户行锁采用 `FOR NO KEY UPDATE`；Core 写路径遵循 `users → subjects (UUID asc) → 具体资源 → 高水位行`。
- **领域专用锁序**：Chat 遵循 `conversations → chat_runs → chat_attempts → sources`；AI 用量遵循 `users → ai_usage_locks (GLOBAL → USER → TASK)`。
- **事务与 I/O 隔离**：跨表只读快照统一使用 `Isolation.REPEATABLE_READ`；JPA `open-in-view` 全局关闭；MinIO、SMTP 与外部 AI 调用严禁置于事务内。
- **级联与单实例**：软删除学科级联软删除子项并终止关联 Chat，恢复时不自动恢复子项；WS 路由与限流窗口按单实例 Server 部署。

## 核心数据流

- **Core Sync**：本地 SQLite 事务写入镜像与 `local_mutations` outbox → `core` 通道经 `POST /api/sync/push` 与 `GET /api/sync/pull` 同步；过期游标经分页快照重建。
- **FSRS-6 复习**：客户端 `fsrs6.ts` 与服务端 `Fsrs6Scheduler` 共享 21 权重参数，通过 4 个 `/api/reviews/*` 路由按 `sync_seq` 收敛。
- **专注与统计**：`POST/GET /api/focus-sessions` 按 `user_seq` 同步；仪表盘、周报与学科统计全部由 `LocalQueryService` 在本地实时计算。
- **文件、OCR 与摄入**：PC 未加密存原文件 → MinIO 直传 → 后台解析与离线 OCR → AES-256-GCM 缓存打包上传 → 服务端校验入队分块与 1024 维 Embedding。
- **AI 网关与实时通知**：统一经 `AiInvocationGateway` 与 `AiUsageGuard` 管控配额；`POST /api/realtime/ticket` 签发一次性 ticket 连接 `WS /ws/events` 唤醒对应通道。

## 继续阅读

- 产品规则与 PC 页面逻辑：[Product.md](Product.md)
- 画面风格、视觉令牌与三端路由：[FrontendDesign.md](FrontendDesign.md)
- 各端实现细节：[Server.md](Server.md)、[PC.md](PC.md)、[MobileTablet.md](MobileTablet.md)
- 接口与数据契约：[API.md](../contracts/API.md)、[ChatRuntime.md](../contracts/ChatRuntime.md)、[Database.md](../contracts/Database.md)
