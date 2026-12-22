---
updated: 2026-12-22
status: active
scope: 故障取证诊断、组件恢复判据、备份恢复与本机造数流程
---

# Auralis 排障、恢复与测试数据手册

本手册提供日常故障取证、常见异常恢复判据及本机开发环境可重复执行的测试库重置造数步骤。

> [!WARNING]
> 未经明确授权，禁止执行 `down -v`、删除数据卷、修改凭据或覆盖用户本地文件。

## 快速取证

发生故障时先收集容器状态、日志与就绪探针结果：

```powershell
docker compose --env-file .env ps
docker compose --env-file .env logs --tail 100 backend db minio minio-init
curl.exe --silent --fail http://127.0.0.1:8080/actuator/health/readiness
```

## 常见故障排查

### Server 启动与测试

- **启动失败**：运行 `docker compose --env-file .env config --quiet` 核查必填项，检查 PG 连通性、8080 端口与 Flyway 最新迁移记录（`ORDER BY installed_rank DESC LIMIT 5`）。
- **隔离全量测试**：在仓库根目录执行 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1`（支持 `-Tests <Class>`），退出时自动清理容器。

### 邮件、数据库与 MinIO

- **验证码邮件**：核查 `AURALIS_MAIL_*` SMTP/587 STARTTLS 与授权码；检查 `auth_email_codes` 的 1m 冷却与 5 次/时上限。
- **PostgreSQL 异常**：检查磁盘空间、`auralis-db` 健康探针与锁等待；禁止手工改写 `flyway_schema_history`。
- **MinIO 与孤儿对象**：核查 `AURALIS_MINIO_PUBLIC_ENDPOINT` 与 CORS；运行 `pwsh -File scripts/audit-minio-assets.ps1` 对账；`AWAITING_CLIENT` 须确认 PC 解析队列在线。

### AI、Overview 与配额

- **连接与探测失败**：核查 `AURALIS_AI_ALLOWED_PROVIDER_HOSTS`、HTTPS/443、公网 DNS 钉扎与 BYOK 密钥；Embedding 恒走服务端端点。
- **Overview 超时/超限**：对齐 `AURALIS_AI_OVERVIEW_*` 与 `VITE_OVERVIEW_SSE_DEADLINE_MS`，确认反代已设 `flush_interval -1`。
  - `502 OVERVIEW_*` 异常按 `retryOfRequestId` 重试。
- **配额与 `UNKNOWN`**：`429` 查看 `GET /api/ai/usage` 的 UTC 重置时间；Chat `UNKNOWN` 须由用户在 UI 显式调用 `recover` 结算释放槽位。

### 鉴权、同步与实时通信

- **401 / 403**：`JwtAuthenticationFilter` 会即时拦截已吊销设备/会话；核对时钟偏差、refresh 重放吊销与 `serverDeviceId` 一致性。
- **同步不一致**：检查 `GET /api/sync/pull` 的 `resetRequired` 与本地 `local_mutations` / `local_review_intents` 中的 `conflict` 行；任务排期确认结束时间不晚于 `dueAt`。
- **WebSocket 异常**：确认经 `POST /api/realtime/ticket` 获取 5 分钟一次性 ticket 后再握手 `/ws/events`，并核查 CORS 与反代 Upgrade 转发。

### 客户端本地数据与移动端

- **PC 本地库或缓存损坏**：若报 `LOCAL_SCHEMA_REBUILD_REQUIRED`，先备份 `%APPDATA%\com.auralis.app\` 再重置离线数据重同步；清理目录前严格核对 `-LiteralPath`。
- **Mobile / Tablet**：排查 `network_security_config.xml` 明文域、`http://tauri.localhost` CORS 与 `VITE_TABLET_HANDWRITING_NOTES_ENABLED` 开关。

## 诊断导出与备份恢复

- **诊断开关**：Overview 轨迹使用 `docker-compose.overview-trace.yml`；Chat 原文抓包落盘 `/tmp/auralis-chat-diagnostics`。
  - 排查完毕务必关闭 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED` 并清理。
- **一致性备份**：同时备份 PG（`pg_dump --format=custom` + `pg_restore --list` + SHA-256）、MinIO bucket 与 `.env` 密钥。个人中心导出的 JSON 不是完整灾难恢复备份。
- **事件分级**：数据泄露/不可逆损失按 `P0` 立即止血；主流程阻断按 `P1` 登记 [Issues.md](../current/Issues.md)；边缘体验按 `P2` 排期。

## 本机测试库重置与造数

> [!WARNING]
> 以下操作会清空本机 PostgreSQL `public` schema 与 MinIO bucket，严禁对生产或共享环境执行。

### 备份并确认目标库

```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "SELECT current_database(), current_user;"
docker compose --env-file .env stop backend
docker compose --env-file .env exec -T db pg_dump -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" --format=custom --file=/tmp/auralis-backup.dump
docker compose --env-file .env exec -T db pg_restore --list /tmp/auralis-backup.dump | Select-Object -First 20
docker cp auralis-db:/tmp/auralis-backup.dump .\auralis-backup.dump
Get-FileHash .\auralis-backup.dump -Algorithm SHA256
```

### 清空 Bucket 并重建 Schema

```powershell
docker compose --env-file .env run --rm --entrypoint /bin/sh minio-init -lc 'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc rm --recursive --force "local/$MINIO_BUCKET"'
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION CURRENT_USER;"
docker compose --env-file .env up -d --no-deps backend
docker compose --env-file .env exec -T db psql -U "$env:AURALIS_DB_USER" -d "$env:AURALIS_DB_NAME" -c "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;"
```

### 幂等注入测试数据

以下脚本默认账号 `auralis_dev` / `auralis_dev@example.com`（支持 `AURALIS_SEED_*` 环境变量覆盖），经 `/api/sync/push` 与 `POST /api/focus-sessions` 幂等补齐：

```powershell
node scripts/seed-test-account.mjs
node scripts/seed-knowledge-blocks.mjs
```

- `seed-test-account.mjs`：建号并补齐 **12 学科、240 任务**（48 未来排期 / 144 未排期 / 24 `DONE` / 24 `CANCELLED`）、**12 篇独立笔记、10 条专注记录**。
- `seed-knowledge-blocks.mjs`：为 12 个学科各补足至 30 个（总 **360 个**）活动知识块。

### 核对期望计数

运行以下 SQL 核验灌库结果：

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

期望：`users=1`、`subjects=12`、`tasks=240`、`notes=12`、`knowledge_blocks=360`、`focus_sessions=10`、`sources=0`、`assets=0`。

> [!NOTE]
> 重建服务端库会改变用户 UUID 且不清空 PC 本地 SQLite，联调前请在 PC 端重新登录或执行「重置离线数据」。
