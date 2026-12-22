# Auralis 排障、恢复与测试数据手册

更新时间：2026-12-22

文档状态：现行

权威范围：日常故障取证诊断、组件恢复判据、备份恢复门禁及可重复执行的本机测试库重置造数流程

事实来源：`docker-compose.yml`、`scripts/*.ps1`、`scripts/seed-*.mjs` 与各端现行实现

## 1. 快速取证与使用原则

先取证再变更；未经明确授权禁止 `down -v`、删除数据卷、修改凭据或覆盖用户本地文件。

```powershell
docker compose --env-file .env ps
docker compose --env-file .env logs --tail 100 backend db minio minio-init
curl.exe --silent --fail http://127.0.0.1:8080/actuator/health/readiness
```

## 2. 常见故障排障速查

| 场景 | 排查重点与恢复判据 |
| --- | --- |
| **Server 启动失败** | 核查 `.env` 必填变量（`docker compose --env-file .env config --quiet`）、PG 连通性、Flyway 校验日志（查最新迁移用 `SELECT version, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;`）、端口 8080 占用。 |
| **Server 全量测试** | 仓库根目录执行 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1`（可选 `-Tests <Class>`），会自动拉起隔离 PG17 + TLS keystore 并在退出时销毁。 |
| **验证码邮件失败** | 核查 `AURALIS_MAIL_*` SMTP 宿主、587 STARTTLS 与授权码；检查 `auth_email_codes` 发送冷却（1m）与每小时上限（5 次）。 |
| **PostgreSQL 异常** | 检查磁盘空间、`auralis-db` 健康探针、锁等待与连接池耗时；禁止直接手工改写 Flyway 历史行。 |
| **MinIO 上传 / 孤儿对账** | 核查 `AURALIS_MINIO_PUBLIC_ENDPOINT` 可达性与 CORS；上传失败后执行 `pwsh -File scripts/audit-minio-assets.ps1` 核对数据库与 bucket 孤儿对象；`FILE` 来源卡在 `AWAITING_CLIENT` 须确认 PC 端 OCR/上传队列是否在线。 |
| **AI 连接 / 模型探测失败** | 核查 `AURALIS_AI_ALLOWED_PROVIDER_HOSTS` 白名单、HTTPS/443 端口、公网 DNS 解析（禁止私网/重定向）与用户 BYOK 密钥是否有效；Embedding 始终走服务端配置。 |
| **Overview 超时、容量与取消** | 核对 `AURALIS_AI_OVERVIEW_*` 与 PC 端 `VITE_OVERVIEW_SSE_DEADLINE_MS`；检查 Caddy/反代是否关闭缓冲与压缩（`flush_interval -1`）；`502 OVERVIEW_*` 为模型输出截断/超限，按 `retryOfRequestId` 重试。 |
| **配额、UNKNOWN 与摄入等待** | `429 AI_*_QUOTA_EXCEEDED` 核查 `GET /api/ai/usage` 的 UTC 重置时间（`INGESTION_EMBEDDING`/`RETRIEVAL_EMBEDDING` 不计小时/日窗口）；Chat `UNKNOWN` 须在 UI 由用户显式调用 `recover` 结算释放槽位，不会自动重发。 |
| **HTTP 401 / 403 与登录** | `JwtAuthenticationFilter` 会即时拦截已吊销设备/会话与过期 Access JWT；确认时钟偏差、refresh 轮换是否触发重放吊销、请求体 `serverDeviceId` 是否匹配 JWT。 |
| **同步不一致 / 排期失败** | 检查 `GET /api/sync/pull` 是否返回 `resetRequired=true`（30 天日志窗口过期），以及本地 `local_mutations`/`local_review_intents` 中是否存在 `conflict` 或 `rejected`；任务排期确认结束时间不晚于 `dueAt`。 |
| **WebSocket `/ws/events` 异常** | 确认先 `POST /api/realtime/ticket` 获取 5 分钟一次性 ticket 再升级握手；检查 `AURALIS_CORS_ALLOWED_ORIGINS` 与反代 WebSocket Upgrade 转发。 |
| **PC 本地 `.bin` / 数据库损坏** | 若本地 schema `< v18` 报 `LOCAL_SCHEMA_REBUILD_REQUIRED` 或加密缓存损坏，先备份 `%APPDATA%\com.auralis.app\`，确认后重置离线数据重新同步；涉及目录清理操作时严格校验目标 `-LiteralPath` 归属。 |
| **Mobile / Tablet 异常** | 使用 `npm run build:phone` / `build:tablet` 或 `scripts/build-mobile-release.ps1` 核查产物；排查 `network_security_config.xml` 明文域、`http://tauri.localhost` CORS 与 `VITE_TABLET_HANDWRITING_NOTES_ENABLED` 开关。 |

## 3. 诊断导出与备份恢复

- **本地诊断导出**：
  - Overview 轨迹：叠加 `docker-compose.overview-trace.yml` 将运行轨迹落盘至 `AURALIS_OVERVIEW_TRACE_HOST_DIR`。
  - Chat 原文抓包：仅排查时设 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED=true`（落盘 `/tmp/auralis-chat-diagnostics`），排查完毕立即关闭并清理（该目录不随账号/来源删除自动清除）。
- **一致性备份**：同时备份 PostgreSQL（`pg_dump --format=custom` + `pg_restore --list` 校验 + `Get-FileHash`）、MinIO bucket 数据与 `.env` 中的加密密钥（`AURALIS_AI_ENCRYPTION_KEY`/`AURALIS_JWT_SECRET`）。个人中心导出的 JSON 仅作可读数据导出，不是完整灾难恢复备份。
- **P0/P1/P2 事件升级**：出现数据泄露、不可逆损失或凭据异常按 `P0` 立即止血；核心主流程/外部依赖阻断按 `P1` 登记 [Issues.md](../current/Issues.md)；体验与非阻塞边缘按 `P2` 排期。

## 4. 本机测试库重置与数据注入（仅限开发环境）

> 以下流程会清空本机 PostgreSQL `public` schema 与 MinIO bucket，**严禁对生产/共享环境执行**。

### 4.1 前置检查与备份
```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "SELECT current_database(), current_user;"
docker compose --env-file .env stop backend
docker compose --env-file .env exec -T db pg_dump -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" --format=custom --file=/tmp/auralis-backup.dump
docker compose --env-file .env exec -T db pg_restore --list /tmp/auralis-backup.dump | Select-Object -First 20
docker cp auralis-db:/tmp/auralis-backup.dump .\auralis-backup.dump
Get-FileHash .\auralis-backup.dump -Algorithm SHA256
```

### 4.2 清空 MinIO Bucket、重建 Schema 并跑迁移
```powershell
# 清空 bucket 内容（保留 bucket）
docker compose --env-file .env run --rm --entrypoint /bin/sh minio-init -lc 'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc rm --recursive --force "local/$MINIO_BUCKET"'

# 重建 public schema
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION CURRENT_USER;"

# 启动后端自动执行 Flyway V1–V55
docker compose --env-file .env up -d --no-deps backend
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;"
```

### 4.3 幂等注入测试数据
两个脚本均默认目标账号 `auralis_dev` / `auralis_dev@example.com`（可通过环境变量 `AURALIS_SEED_BASE_URL`、`AURALIS_SEED_USERNAME`、`AURALIS_SEED_EMAIL`、`AURALIS_SEED_PASSWORD`、`AURALIS_SEED_DISPLAY_NAME`、`AURALIS_SEED_DEVICE_KEY`、`AURALIS_DB_CONTAINER`、`AURALIS_SEED_BOOTSTRAP_DB` 覆盖），经 `/api/sync/push` 与 `POST /api/focus-sessions` 幂等补齐（按名称/标题跳过已存在项，可重复执行）：

```powershell
# 1) 建号（若不存在）并注入：12 学科、240 任务（48 未来排期/144 未排期/24 DONE/24 CANCELLED）、12 篇独立笔记、10 条已完成专注
node scripts/seed-test-account.mjs

# 2) 为 12 个学科各补足至 30 个（总 360 个）活动知识块
node scripts/seed-knowledge-blocks.mjs
```

### 4.4 SQL 核对期望与客户端同步提醒
```sql
SELECT 'users' AS t, count(*) FROM users WHERE username = 'auralis_dev'
UNION ALL SELECT 'subjects', count(*) FROM subjects WHERE deleted_at IS NULL
UNION ALL SELECT 'tasks', count(*) FROM tasks WHERE deleted_at IS NULL
UNION ALL SELECT 'notes', count(*) FROM notes WHERE deleted_at IS NULL
UNION ALL SELECT 'knowledge_blocks', count(*) FROM knowledge_blocks WHERE deleted_at IS NULL
UNION ALL SELECT 'focus_sessions', count(*) FROM focus_sessions
UNION ALL SELECT 'sources', count(*) FROM sources WHERE deleted_at IS NULL
UNION ALL SELECT 'assets', count(*) FROM assets;
```
期望结果：`users=1`、`subjects=12`、`tasks=240`、`notes=12`、`knowledge_blocks=360`、`focus_sessions=10`、`sources=0`、`assets=0`。

> 重建服务端库会变更用户 UUID 且不自动清空 PC 本地 SQLite；联调前请在 PC 端重新登录或通过「重置离线数据」拉取全新快照。
