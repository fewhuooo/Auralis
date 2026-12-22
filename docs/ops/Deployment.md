---
updated: 2026-12-22
status: active
scope: Compose 服务拓扑、配置分组、发布脚本、冒烟与回滚
---

# Auralis 部署与基础设施指南

本指南覆盖基础 Compose 服务栈、可选 HTTPS/诊断叠加配置、环境变量分组与三端正式构建入口。

## 服务拓扑与持久化

基础 `docker-compose.yml` 包含 **4 个服务**（共享网络 `auralis-network`）：

| 服务（容器名） | 镜像 / 构建来源 | 默认端口绑定 | 持久化 / 探针 |
| :--- | :--- | :--- | :--- |
| `db`（`auralis-db`） | `pgvector/pgvector:0.8.6-pg17-bookworm` | `127.0.0.1:5432:5432` | 卷 `auralis-postgres-data`、`pg_isready` |
| `minio`（`auralis-minio`） | `minio/minio:RELEASE.2025-09-07T16-13-09Z` | `0.0.0.0:9000` / `127.0.0.1:9001` | 卷 `auralis-minio-data`、对象探针 |
| `minio-init`（`auralis-minio-init`） | `minio/mc:RELEASE.2025-08-13T08-35-41Z` | — | 一次性建 bucket 后退出 `0` |
| `backend`（`auralis-backend`） | `./Auralis-Server/Dockerfile`（UID `10001`） | `0.0.0.0:8080:8080` | `prod` profile、`/actuator/health/readiness` |

可选叠加配置：

- **HTTPS 网关**：`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile`（`caddy:2.9-alpine`，80/443）。
  - 关闭压缩、`flush_interval -1`、360s 读写超时、存储 `max_size 64MB`。
- **Overview 诊断**：`docker-compose.overview-trace.yml` 挂载 `AURALIS_OVERVIEW_TRACE_HOST_DIR` 至 `/app/overview-traces`。
  - 同时设置 `AURALIS_AI_LIMITS_OVERVIEW_MAX_CALLS=0`。
- **预构建后端镜像**：低内存机可设 `AURALIS_BACKEND_DOCKERFILE=Dockerfile.prebuilt` 并先本地打包 JAR。

## 环境变量分组

从 `.env.example` 复制创建 `.env`。

> [!WARNING]
> 严禁提交、打印或将真实 `.env` 文件纳入版本控制。

下表概括 `.env.example` 的核心配置分组：

| 分组 | 关键变量 |
| :--- | :--- |
| 数据库 | `AURALIS_DB_USER`、`AURALIS_DB_PASSWORD`、`AURALIS_DB_NAME`、`AURALIS_DB_BIND_IP` |
| MinIO 与上传 | `AURALIS_MINIO_ROOT_*`、`AURALIS_MINIO_BUCKET`、`AURALIS_UPLOAD_*` |
| 身份与安全 | `AURALIS_JWT_SECRET`、`AURALIS_AI_ENCRYPTION_KEY`、`AURALIS_CORS_ALLOWED_ORIGINS` |
| 构建与运行 | `AURALIS_BACKEND_DOCKERFILE`、`AURALIS_BACKEND_JAVA_OPTS`、`AURALIS_SERVER_BIND_IP` |
| AI 与 BYOK | `AURALIS_AI_GENERATION_*`、`AURALIS_AI_EMBEDDING_*`、`AURALIS_AI_ALLOWED_PROVIDER_HOSTS` |
| 限额与超时 | `AURALIS_AI_OVERVIEW_*`、`AURALIS_AI_CHAT_AGENT_*`、`AURALIS_AI_LIMITS_*` |
| 诊断开关 | `AURALIS_AI_SHADOW_TOKEN_ESTIMATE_ENABLED` 等（生产关聊天抓包） |

## 启动与更新 Compose

校验配置语法并启动或更新服务：

```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --build
```

仅更新后端容器（严禁把 `down -v` 当作常规更新）：

```powershell
docker compose --env-file .env build backend
docker compose --env-file .env up -d --no-deps --force-recreate backend
```

启用 Caddy HTTPS 叠加配置：

```powershell
docker compose --env-file .env -f docker-compose.yml -f deploy/docker-compose.caddy.yml up -d
```

> [!NOTE]
> 若直连 `docker.io` 解析 `dockerfile:1.7` 超时，可先在 `Auralis-Server/` 以 JDK 21 打包 JAR，再基于缓存的 `auralis-backend:runtime-base` 用 `DOCKER_BUILDKIT=0` 在临时上下文替换 `/app/app.jar` 重标 `latest`，最后执行 `docker compose up -d --no-build --force-recreate --no-deps backend`。

## 三端构建与正式发布

打包后端可执行 JAR：

```powershell
cd Auralis-Server
.\mvnw.cmd -B -ntp -DskipTests package
```

构建并核验 PC OCR Sidecar，然后生成 Windows MSI 正式包：

```powershell
pwsh -File Auralis-PC/scripts/build-ocr-sidecar.ps1
node Auralis-PC/scripts/verify-ocr-bundle.mjs
pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl <url> -WsBaseUrl <ws-url>
```

构建 Android 手机/平板双包（正式包须 HTTPS/WSS 与签名 Keystore）：

```powershell
pwsh -File scripts/build-mobile-release.ps1 -Target all -ApiBaseUrl <url> -WsBaseUrl <ws-url>
```

校验 OpenAPI 契约（由 `.github/workflows/openapi-contract.yml` 自动守护）：

```powershell
pwsh -File scripts/check-openapi.ps1
```

## 上线冒烟与回滚

- **基础健康**：确认 `db`/`minio`/`backend` 均 `healthy`、`minio-init` 退出 `0`，`/actuator/health/readiness` 返回 `UP`。
- **SSE 与 WS**：确认 Overview SSE 正常收发 `:heartbeat` 与终态；经 `POST /api/realtime/ticket` 握手 `/ws/events` 并验证会话吊销即时断连。
- **门禁放行**：候选发布前须逐项满足 [Roadmap.md](../current/Roadmap.md#部署测试前门禁) 的 `R0–R6` 与 `G0–G6`。
- **回滚原则**：发布前保留旧镜像 tag 与 `pg_dump --format=custom` 备份；异常时回退旧镜像并核对 Flyway 兼容性，禁止未经授权清空数据卷。
