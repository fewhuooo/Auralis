# Auralis 部署与基础设施指南

更新时间：2026-12-22

文档状态：现行

权威范围：Compose 服务拓扑、持久化卷、环境变量分组、三端构建发布脚本、冒烟门禁与回滚流程

事实来源：`docker-compose.yml`、`deploy/*`、`docker-compose.overview-trace.yml`、`.env.example` 与 `scripts/*.ps1`

## 1. 服务拓扑与持久化

基础栈 `docker-compose.yml` 仅包含 **4 个服务**（网络 `auralis-network`）：

| 服务（容器名） | 镜像 / 构建 | 默认绑定端口 | 持久化 / 健康检查 |
| --- | --- | --- | --- |
| `db`（`auralis-db`） | `pgvector/pgvector:0.8.6-pg17-bookworm` | `${AURALIS_DB_BIND_IP:-127.0.0.1}:${AURALIS_DB_PORT:-5432}:5432` | 卷 `auralis-postgres-data:/var/lib/postgresql/data`；`pg_isready` |
| `minio`（`auralis-minio`） | `minio/minio:RELEASE.2025-09-07T16-13-09Z` | API `${AURALIS_MINIO_API_BIND_IP:-0.0.0.0}:9000`；Console `127.0.0.1:9001` | 卷 `auralis-minio-data:/data`；写读删对象探针 |
| `minio-init`（`auralis-minio-init`） | `minio/mc:RELEASE.2025-08-13T08-35-41Z` | — | 一次性建 bucket 后退出 `0` |
| `backend`（`auralis-backend`） | `./Auralis-Server/${AURALIS_BACKEND_DOCKERFILE:-Dockerfile}`（非 root UID/GID `10001`） | `${AURALIS_SERVER_BIND_IP:-0.0.0.0}:8080` | 默认 `prod` profile；`/actuator/health/readiness` |

- **可选叠加配置**：
  - **HTTPS 网关**：`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile`（`caddy:2.9-alpine`，80/443；须配置 `AURALIS_API_DOMAIN`、`AURALIS_STORAGE_DOMAIN` 与 `AURALIS_MINIO_PUBLIC_ENDPOINT=https://<存储域名>`；关闭响应压缩、`flush_interval -1`、360s 读写超时、存储 `max_size 64MB`）。
  - **Overview 诊断**：`docker-compose.overview-trace.yml`（挂载 `AURALIS_OVERVIEW_TRACE_HOST_DIR` 到 `/app/overview-traces`，设 `AURALIS_AI_LIMITS_OVERVIEW_MAX_CALLS=0`）。
- **低内存/预构建后端镜像**：设置 `AURALIS_BACKEND_DOCKERFILE=Dockerfile.prebuilt` 并先本地打包 `target/auralis-server-0.1.0-SNAPSHOT.jar`。

## 2. 环境变量分组（对齐 `.env.example`）

从 `.env.example` 复制创建 `.env`（**禁止提交或打印 `.env`**），核心分组如下：

| 分组 | 关键变量 |
| --- | --- |
| 数据库 | `AURALIS_DB_USER`、`AURALIS_DB_PASSWORD`、`AURALIS_DB_NAME`、`AURALIS_DB_BIND_IP`、`AURALIS_DB_PORT` |
| MinIO 与上传 | `AURALIS_MINIO_ROOT_USER`、`AURALIS_MINIO_ROOT_PASSWORD`、`AURALIS_MINIO_BUCKET`、`AURALIS_MINIO_PUBLIC_ENDPOINT`、`AURALIS_UPLOAD_MAX_FILE_SIZE_BYTES`（默认 50 MiB）、`AURALIS_UPLOAD_ASSET_RETENTION_DAYS`（默认 30） |
| 身份与安全 | `AURALIS_JWT_SECRET`、`AURALIS_AI_ENCRYPTION_KEY`、`AURALIS_CORS_ALLOWED_ORIGINS`（须含客户端 origin）、`AURALIS_MAIL_*`（默认 587 + STARTTLS + 60/min） |
| 构建与运行 | `AURALIS_BACKEND_DOCKERFILE`、`AURALIS_BACKEND_JAVA_OPTS`、`AURALIS_SERVER_BIND_IP`、`AURALIS_SERVER_PORT` |
| AI 平台端点与 BYOK | `AURALIS_AI_GENERATION_*`、`AURALIS_AI_EMBEDDING_*`（1024 维）、`AURALIS_AI_OVERVIEWMODELCAPACITIES_0_*`（`DEEPSEEK`/`OPENAI_COMPATIBLE`/`SILICONFLOW`）、`AURALIS_AI_ALLOWED_PROVIDER_HOSTS` |
| 思考、超时与限额 | `AURALIS_AI_*_THINKING_ENABLED`、`AURALIS_AI_OVERVIEW_*`、`VITE_OVERVIEW_SSE_DEADLINE_MS`、`AURALIS_AI_CHAT_AGENT_MAX_ITERATIONS`（20/帽30）、`MAX_TOOL_CALLS`（40/帽60）、`ATTEMPT_DEADLINE_SECONDS`（300）、`AURALIS_AI_LIMITS_*` |
| 诊断开关 | `AURALIS_AI_SHADOW_TOKEN_ESTIMATE_ENABLED`、`AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED`（生产务必 `false`） |

配置语法核验：`docker compose --env-file .env config --quiet`。

## 3. 启动与更新 Compose

```powershell
# 启动或更新全部基础服务
docker compose --env-file .env up -d --build

# 仅更新 backend（严禁把 down -v 当作常规更新）
docker compose --env-file .env build backend
docker compose --env-file .env up -d --no-deps --force-recreate backend

# 启用 Caddy HTTPS 叠加配置
docker compose --env-file .env -f docker-compose.yml -f deploy/docker-compose.caddy.yml up -d
```

- **离线/受限网络后端重打包**：若直连 `docker.io` 解析 `dockerfile:1.7` 超时，可在 `Auralis-Server/` 以本机 JDK 21 运行 `.\mvnw.cmd -B -ntp -DskipTests package`，再基于缓存的 `auralis-backend:runtime-base` 以 `DOCKER_BUILDKIT=0` 在临时构建上下文替换 `/app/app.jar` 并重标 `auralis-backend:latest`，随后执行 `docker compose up -d --no-build --force-recreate --no-deps backend`。

## 4. 三端构建与正式发布入口

| 目标 | 命令（仓库根目录或对应目录） | 说明 |
| --- | --- | --- |
| **Server** | `cd Auralis-Server && .\mvnw.cmd -B -ntp -DskipTests package` | 产出 Spring Boot 可执行 JAR |
| **PC Windows MSI** | `pwsh -File scripts/build-pc-release.ps1 -ApiBaseUrl <url> -WsBaseUrl <ws-url> [-OverviewSseDeadlineMs 300000] [-AllowHttp]` | 要求存在 `src-tauri/binaries/auralis-ocr-x86_64-pc-windows-msvc.exe`；自动备份/恢复 `.env.local`；串联 `type-check` → `check:r4-pc` → `tauri build --bundles msi`；扫描 `dist` 防 `localhost:8080` 泄漏并输出 SHA-256 |
| **PC OCR Sidecar** | `cd Auralis-PC && pwsh -File scripts/build-ocr-sidecar.ps1` + `node scripts/verify-ocr-bundle.mjs` | 生成并核验离线 OCR 二进制与模型清单 |
| **Android 双包** | `pwsh -File scripts/build-mobile-release.ps1 -Target phone\|tablet\|all -ApiBaseUrl <url> -WsBaseUrl <ws-url> [-Abi aarch64] [-DebugBuild -AllowHttp \| -AllowUnsigned]` | 正式包须 HTTPS/WSS + `AURALIS_ANDROID_KEYSTORE_*`（或 `keystore.properties`） |
| **OpenAPI 契约** | `pwsh -File scripts/check-openapi.ps1` | CI `.github/workflows/openapi-contract.yml` 自动守护 |

## 5. 上线冒烟、SSE/WS 验收与回滚

1. **基础健康**：`docker compose ps` 确认 `db`/`minio`/`backend` 均为 `healthy`、`minio-init` 为 `Exited (0)`；`GET /actuator/health/readiness` 返回 `{"status":"UP"}`。
2. **SSE 与 WS**：验证 Overview SSE 持续收到 `:heartbeat` 并完整收尾；通过 `POST /api/realtime/ticket` 获取一次性 ticket 握手 `/ws/events?ticket=...`，确认业务变更触发对应通知且吊销会话后立即断连。
3. **发布门禁**：候选发布前须逐项满足 [Roadmap.md](../current/Roadmap.md#部署测试前门禁r0r6) 中的 `R0–R6` 与 `G0–G6`。
4. **回滚原则**：保留发布前镜像 tag 与数据库 `pg_dump --format=custom` 备份；异常时切回旧镜像 tag 并核对 Flyway schema 兼容性，禁止未经确认清空数据卷。
