---
updated: 2026-12-25
status: active
scope: Compose 服务拓扑、配置分组、发布脚本、冒烟与回滚
---

# Auralis 部署与基础设施指南

本指南覆盖基础 Compose 服务栈、可选 HTTPS 与诊断叠加配置、环境变量分组及三端正式构建入口。

## 服务拓扑与持久化

基础 `docker-compose.yml` 包含 **4 个服务**（共享网络 `auralis-network`）：

| 服务（容器名） | 镜像 / 构建来源 | 默认端口绑定 | 持久化 / 健康检查 |
| :--- | :--- | :--- | :--- |
| `db`（`auralis-db`） | `pgvector/pgvector:0.8.6-pg17-bookworm` | `127.0.0.1:5432:5432` | 卷 `auralis-postgres-data`、`pg_isready` |
| `minio`（`auralis-minio`） | `minio/minio:RELEASE.2025-09-07T16-13-09Z` | API `0.0.0.0:9000:9000` / 控制台 `127.0.0.1:9001:9001` | 卷 `auralis-minio-data`、对象读写删闭环探针 |
| `minio-init`（`auralis-minio-init`） | `minio/mc:RELEASE.2025-08-13T08-35-41Z` | — | 一次性创建 bucket 后退出 `0` |
| `backend`（`auralis-backend`） | `./Auralis-Server/Dockerfile`（非 root UID `10001`） | `0.0.0.0:8080:8080` | `prod` profile、`/actuator/health/readiness` |

可选叠加配置：

- **HTTPS 网关**（`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile`）：使用 `caddy:2.9-alpine`（监听 80/443），关闭响应压缩并设 `flush_interval -1` 以避免缓冲 SSE 流式推送，读写超时 `360s` 覆盖长任务，存储入口限额 `64 MB`（对应单文件 `50 MiB` 上限并留出协议余量）。
- **Caddy 必填前置条件**：`.env` 必须配置 `AURALIS_API_DOMAIN` 与 `AURALIS_STORAGE_DOMAIN`（否则 Compose 直接报错）；域名 DNS A 记录须指向本机，将 `AURALIS_MINIO_PUBLIC_ENDPOINT` 改为 `https://<存储域名>` 并用 HTTPS/WSS 重新打包客户端。
- **Overview 诊断**（`docker-compose.overview-trace.yml`）：将 `AURALIS_OVERVIEW_TRACE_HOST_DIR`（未设置时默认 Windows 路径 `D:/Temp/auralis-overview-traces`）挂载至 `/app/overview-traces`，关闭独立调用次数限制（`AURALIS_AI_LIMITS_OVERVIEW_MAX_CALLS=0`）并开启完整正文记录，仅限排查使用。
- **内存受限服务器**：将 `AURALIS_BACKEND_DOCKERFILE` 设为 `Dockerfile.prebuilt`，先在本地打包 `Auralis-Server/target/auralis-server-0.1.0-SNAPSHOT.jar` 再构建镜像。

## 环境变量分组

从 `.env.example` 复制创建 `.env`，启动前务必替换所有 `replace-*` 占位值以及示例加密密钥 `AURALIS_AI_ENCRYPTION_KEY`。

> [!WARNING]
> 严禁提交、打印或将真实 `.env` 文件纳入版本控制。

下表概括 `.env.example` 的核心配置分组：

| 分组 | 关键变量 |
| :--- | :--- |
| 数据库 | `AURALIS_DB_USER`、`AURALIS_DB_PASSWORD`、`AURALIS_DB_NAME`、`AURALIS_DB_BIND_IP` |
| MinIO 与上传 | `AURALIS_MINIO_ROOT_*`、`AURALIS_MINIO_BUCKET`、`AURALIS_MINIO_PUBLIC_ENDPOINT`、`AURALIS_UPLOAD_*` |
| 身份与安全 | `AURALIS_JWT_SECRET`、`AURALIS_AI_ENCRYPTION_KEY`、`AURALIS_CORS_ALLOWED_ORIGINS` |
| 邮件服务 | `AURALIS_MAIL_HOST`、`AURALIS_MAIL_PORT`、`AURALIS_MAIL_USERNAME`、`AURALIS_MAIL_PASSWORD`、`AURALIS_MAIL_FROM`、`AURALIS_MAIL_STARTTLS` |
| HTTPS 网关域名 | `AURALIS_API_DOMAIN`、`AURALIS_STORAGE_DOMAIN`（仅启用 Caddy Overlay 时必填） |
| 构建与运行 | `AURALIS_BACKEND_DOCKERFILE`、`AURALIS_BACKEND_JAVA_OPTS`、`AURALIS_SERVER_BIND_IP` |
| AI 开关与 BYOK | `AURALIS_AI_ENABLED`（默认 `false`，不开启则模型密钥不生效）、`AURALIS_AI_GENERATION_*`、`AURALIS_AI_EMBEDDING_*`、`AURALIS_AI_ALLOWED_PROVIDER_HOSTS` |
| 限额与超时 | `AURALIS_AI_OVERVIEW_*`、`AURALIS_AI_CHAT_AGENT_*`、`AURALIS_AI_LIMITS_*`、`VITE_OVERVIEW_SSE_DEADLINE_MS` |
| 诊断开关 | `AURALIS_AI_SHADOW_TOKEN_ESTIMATE_ENABLED`、`AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED`（聊天原文诊断落盘，生产环境必须为 `false`） |

## 启动与更新 Compose

校验配置语法并启动或更新服务：

```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --build
```

仅更新后端容器（严禁将 `docker compose down -v` 当作常规更新，`-v` 会删除数据库与 MinIO 数据卷导致数据丢失）：

```powershell
docker compose --env-file .env build backend
docker compose --env-file .env up -d --no-deps --force-recreate backend
```

启用 Caddy HTTPS 叠加配置（确保域名变量与 DNS 已就绪）：

```powershell
docker compose --env-file .env -f docker-compose.yml -f deploy/docker-compose.caddy.yml up -d
```

> [!NOTE]
> 受限网络若无法访问 `docker.io` 解析 `dockerfile:1.7`：① 优先用 JDK 21 本地打包 JAR 后设 `AURALIS_BACKEND_DOCKERFILE=Dockerfile.prebuilt`（依赖已缓存的 `eclipse-temurin:21.0.8_9-jre-jammy`）；② 若同时无法访问 apt 源，才基于预先手工准备的含 JRE 与 `curl` 的本地基础镜像，关闭 BuildKit（`DOCKER_BUILDKIT=0`）替换 `/app/app.jar` 并打标为当前 Compose 后端镜像名后执行 `--no-build` 启动。

## 三端构建与正式发布

打包后端可执行 JAR：

```powershell
cd Auralis-Server
.\mvnw.cmd -B -ntp -DskipTests package
```

构建并核验 PC OCR Sidecar，然后生成 Windows MSI 正式包（脚本默认要求 `https://` 与 `wss://` 且拒绝回环地址；仅本地试构建可加 `-AllowHttp`）：

```powershell
pwsh -File Auralis-PC/scripts/build-ocr-sidecar.ps1
node Auralis-PC/scripts/verify-ocr-bundle.mjs
pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl https://<api-domain> -WsBaseUrl wss://<api-domain>
```

构建 Android 手机与平板双包（前置依赖：JDK 21、Android SDK/NDK 与 PowerShell 7 `pwsh`）：

- 构建 Release APK 时必须提供签名凭据（`-KeystorePath`/`-KeystorePassword`/`-KeyAlias`/`-KeyPassword`、对应 `AURALIS_ANDROID_*` 环境变量或 `Auralis-Mobile/src-tauri/gen/android/keystore.properties`）；本地验证可改传 `-AllowUnsigned` 或 `-DebugBuild`。

```powershell
pwsh -File scripts/build-mobile-release.ps1 -Target all -ApiBaseUrl https://<api-domain> -WsBaseUrl wss://<api-domain>
```

校验 OpenAPI 契约（由 `.github/workflows/ci.yml` 的 `openapi-contract` 作业自动守护）：

```powershell
pwsh -File scripts/check-openapi.ps1
```

## CI 与 PR 工作流

本仓库当前仅配置持续集成（CI）与 PR 规范校验，**不包含自动部署、镜像推送或客户端发布（CD）**。

- **`.github/workflows/ci.yml`（`CI`）**：`push` 到 `main`、所有 `pull_request` 及手动 `workflow_dispatch`（默认 `run_all=true`）触发。PR 场景下先经 `changes` 作业按路径过滤，仅运行受影响模块；修改 `ci.yml` / `.gitattributes` 或 `push` 到 `main` 时执行全量检查。包含 10 个校验作业：`docs-lint`、`openapi-contract`、`server-test`（PG17 + 临时 TLS 证书 + JAR 打包；因 Docker Hub 已下架 `minio/minio`，CI 暂以 `-Dauralis.minio.it=false` 跳过容器拉取，待后续迁移替代 S3 镜像后恢复）、`server-docker-build`（仅构建不推送）、`pc-web`、`pc-rust`（`windows-latest` + 占位 `auralis-ocr` 二进制）、`pc-ocr`（Python 3.12 单测与模型清单 SHA-256 校验）、`mobile-web`（`type-check` 暂因 `P1-Mobile-Unified-Sync-Lag` 延后）、`scripts-and-infra`（3 套 Compose 配置校验 + 根目录测试脚本）以及汇总门禁 `ci-gate`（`CI Gate`）。
- **`.github/workflows/pr-checks.yml`（`PR Checks`）**：`pull_request` 触发，最小只读权限（兼容 Fork PR）。包含 `pr-title`（`Conventional PR Title`，校验 `<type>(<scope>): <summary>`）与 `pr-hygiene`（`PR Diff & Security Hygiene`，检查空白/冲突标记、拦截 PR 差异及提交历史中的 `.env`/密钥与构建产物，并在 Summary 输出非阻塞的契约与文档同步提醒）。
- **`.github/PULL_REQUEST_TEMPLATE.md`**：统一 PR 变更摘要、涉及模块、四级状态分离验证记录、文档回写与合并前自检清单。
- **已启用的分支保护与自动合并配置**：`main` 已激活 GitHub Ruleset（`Protect main (CI & PR Gate)`，禁止直推、强推与删除且无管理员绕过，0 人审批，`strict=false`），必选 3 项 GitHub Actions 检查为 `CI Gate`、`Conventional PR Title`、`PR Diff & Security Hygiene`；仓库已开启 `allow_auto_merge`、`delete_branch_on_merge` 与 `allow_update_branch`，完整提单与合入规范见 [Workflow.md](../Workflow.md)。

## 上线冒烟与回滚

- **基础健康**：确认 `db`、`minio`、`backend` 均为 `healthy`，`minio-init` 退出 `0`，`/actuator/health/readiness` 返回 `UP`。
- **SSE 与 WebSocket**：确认 Overview SSE 正常收发 `:heartbeat`（保活心跳注释）与终态；经 `POST /api/realtime/ticket`（一次性握手票据）连接 `/ws/events` 并验证会话吊销即时断连。
- **门禁放行**：候选发布前须逐项满足 [Roadmap.md](../current/Roadmap.md#部署测试前门禁) 的 `R0–R6` 与 `G0–G6`。
- **回滚约束**：Flyway 不会自动回退已执行的数据库迁移；发布前必须保留旧镜像 tag 与 `pg_dump --format=custom` 备份，回滚前确认旧代码与当前数据库结构兼容，否则需配合备份恢复。
