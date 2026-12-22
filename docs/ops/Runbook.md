---
updated: 2026-12-22
status: active
scope: 故障取证诊断、组件恢复判据、备份恢复与本机测试数据初始化
---

# Auralis 排障、恢复与测试数据手册

本手册提供日常故障取证、常见异常恢复判据及本机开发环境可重复执行的测试库重置与测试数据初始化步骤。

> [!WARNING]
> 未经明确授权，禁止执行 `docker compose down -v`、删除数据卷、修改凭据或覆盖用户本地文件。

## 快速取证

发生故障时先收集容器状态、日志与就绪探针结果：

```powershell
docker compose --env-file .env ps
docker compose --env-file .env logs --tail 100 backend db minio minio-init
curl.exe --silent --fail http://127.0.0.1:8080/actuator/health/readiness
```

## 常见故障排查

### Server 启动与测试

- **启动失败**：运行 `docker compose --env-file .env config --quiet` 核查必填项，检查 PostgreSQL 连通性、8080 端口占用，并核查最新迁移记录：

```sql
SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;
```

- **隔离后端测试**：在仓库根目录运行 `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/test-server.ps1`（支持 `-Tests <Class>`）；脚本依赖 Docker 与 JDK 21 `keytool`，会自动拉起临时 PG17 容器并生成测试 TLS 证书（不包含需 `-Dauralis.minio.it=true` 才启用的 MinIO 集成测试）。

### 邮件、数据库与 MinIO

- **验证码邮件**：核查 `AURALIS_MAIL_*` SMTP、587 STARTTLS 与授权码；检查 `auth_email_codes` 限流规则（验证码 10 分钟有效、1 分钟发送冷却间隔、最多 5 次输错、每小时最多 5 次，以及全局每分钟上限 `AURALIS_MAIL_MAX_SENDS_PER_MINUTE`，默认 60 次/分）。
- **PostgreSQL 异常**：检查磁盘空间、`auralis-db` 健康探针与锁等待；禁止手工改写 `flyway_schema_history`。
- **MinIO 与孤儿对象**：核查 `AURALIS_MINIO_PUBLIC_ENDPOINT` 与 CORS；若来源停在 `AWAITING_CLIENT`（文件来源等待 PC 端完成本地解析/OCR 并上传解析包），须确认 PC 解析队列在线。
- **运行孤儿对账脚本**：`pwsh -File scripts/audit-minio-assets.ps1` 不会自动读取 `.env`，须确保宿主机 `PATH` 已安装 `psql` 与 `mc`，并在当前 Shell 手动设置 `AURALIS_DB_PASSWORD`、`AURALIS_MINIO_ROOT_USER` 与 `AURALIS_MINIO_ROOT_PASSWORD`（或通过命令行参数传入）。

### AI、Overview 与配额

- **连接与探测失败**：核查 `AURALIS_AI_ALLOWED_PROVIDER_HOSTS`、HTTPS/443、公网 IP 的 DNS 钉扎校验（禁止解析至内网或回环地址）与 BYOK 密钥；向量化（Embedding）固定使用服务端托管配置，不走用户 BYOK 凭据。
- **Overview 超时与超限**：保持四层递增超时链——单次响应超时（默认 `120s`）< 后端整任务超时（默认 `240s`）< 前端 SSE 等待上限（`VITE_OVERVIEW_SSE_DEADLINE_MS`，默认 `300s`）< 反向代理读写超时（Caddy 默认 `360s`）；同时确认反代已设 `flush_interval -1` 禁用缓冲，`502 OVERVIEW_*` 按 `retryOfRequestId` 重试。
- **配额与 `UNKNOWN`**：`429` 时查看 `GET /api/ai/usage` 的 UTC 重置时间；Chat `UNKNOWN`（模型调用超时或中断导致结果不确定）不会自动释放并发槽位或重发请求，须由用户在界面显式触发恢复结算。

### 鉴权、同步与实时通信

- **401 / 403**：`JwtAuthenticationFilter` 会即时拦截已吊销设备/会话；核对时钟偏差、旧刷新令牌被重复提交（重放）触发的令牌家族连带吊销，以及 `serverDeviceId` 是否与 JWT 一致。
- **同步不一致与排期校验**：检查 `GET /api/sync/pull` 是否返回 `resetRequired = true`（服务端同步游标已过期，客户端需拉取分页快照重建），以及本地 `local_mutations` / `local_review_intents` 中的 `conflict` 行；任务排期重点核查 `durationMinutes >= 0`、乐观锁 `baseVersion` 冲突与不含非法 `\0` 字符。
- **WebSocket 异常**：确认先经 `POST /api/realtime/ticket` 获取 5 分钟一次性票据再握手 `/ws/events`，并核查 CORS 及反向代理正确转发 `Upgrade`/`Connection` 头。

### 客户端本地数据与移动端

- **PC 本地库或缓存损坏**：若报 `LOCAL_SCHEMA_REBUILD_REQUIRED`（本地 SQLite 结构版本落后于客户端要求的 `v18`），先备份 `%APPDATA%\com.auralis.app\` 再重置离线数据重同步；清理目录前务必用 `-LiteralPath` 防止路径通配符误删。
- **Mobile / Tablet**：排查 `network_security_config.xml` 明文 HTTP 放行项、`http://tauri.localhost` CORS 与 `VITE_TABLET_HANDWRITING_NOTES_ENABLED` 开关。

## 诊断导出与备份恢复

- **诊断开关**：Overview 轨迹使用 `docker-compose.overview-trace.yml`；开启 `AURALIS_AI_CHAT_DIAGNOSTIC_RAW_CONTENT_ENABLED=true` 后，聊天原始正文会写入 `backend` 容器内的 `/tmp/auralis-chat-diagnostics`（默认关闭），排查结束后必须关闭开关并清理文件。
- **一致性备份**：同时备份 PostgreSQL（`pg_dump --format=custom` + `pg_restore --list` + SHA-256）、MinIO bucket 与 `.env` 密钥。个人中心导出的 JSON 仅作可读数据导出，不是完整灾难恢复备份。
- **事件分级**：数据泄露或不可逆损失按 `P0` 立即隔离风险并阻断扩散；主流程阻断按 `P1` 登记 [Issues.md](../current/Issues.md)；边缘体验按 `P2` 排期。

## 本机测试库重置与测试数据初始化

> [!WARNING]
> 以下操作会清空本机 PostgreSQL `public` schema 与 MinIO bucket，严禁对生产或共享环境执行。

### 备份并确认目标库

命令通过容器内 Shell 读取 `$POSTGRES_USER` 与 `$POSTGRES_DB`（避免宿主机 PowerShell 展开为空），并将备份保存至 `$env:TEMP` 以免污染仓库目录：

```powershell
docker compose --env-file .env config --quiet
docker compose --env-file .env exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT current_database(), current_user;"'
docker compose --env-file .env stop backend
docker compose --env-file .env exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --file=/tmp/auralis-backup.dump && pg_restore --list /tmp/auralis-backup.dump | head -n 20'
docker cp auralis-db:/tmp/auralis-backup.dump "$env:TEMP\auralis-backup.dump"
Get-FileHash "$env:TEMP\auralis-backup.dump" -Algorithm SHA256
```

### 清空 Bucket、重建 Schema 并等待就绪

```powershell
docker compose --env-file .env run --rm --entrypoint /bin/sh minio-init -lc 'mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc rm --recursive --force "local/$MINIO_BUCKET"'
docker compose --env-file .env exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION CURRENT_USER;"'
docker compose --env-file .env up -d --no-deps backend
```

等待 `backend` 启动并完成 Flyway 自动迁移（确认 `/actuator/health/readiness` 返回 `{"status":"UP"}` 后再执行下一步查询）：

```powershell
curl.exe --silent --fail http://127.0.0.1:8080/actuator/health/readiness
docker compose --env-file .env exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version, description, success FROM flyway_schema_history ORDER BY installed_rank DESC LIMIT 5;"'
```

### 幂等注入测试数据

以下脚本默认测试账号为 `auralis_dev` / `auralis_dev@example.com`，默认密码为 `AuralisDev#2026`（均可通过 `AURALIS_SEED_*` 环境变量覆盖）。账号不存在时，`seed-test-account.mjs` 会通过 `docker exec -i auralis-db` 在本地容器内创建已验证账号（如需禁用直连容器可设 `AURALIS_SEED_BOOTSTRAP_DB=0`）：

```powershell
node scripts/seed-test-account.mjs
node scripts/seed-knowledge-blocks.mjs
```

- `seed-test-account.mjs`：创建（或复用）测试账号，经 `/api/sync/push` 与 `POST /api/focus-sessions` 幂等补齐 **12 个学科、240 条任务**（48 条已排期，从今天起连续 8 天分布；144 条未排期；24 条 `DONE`；24 条 `CANCELLED`）、**12 篇独立笔记与 10 条已完成专注记录**。
- `seed-knowledge-blocks.mjs`：为 12 个学科各补足至 30 个（共 **360 个**）未删除知识块。

### 核对测试数据初始化结果

通过管道将以下 SQL 交给容器内 `psql` 执行，核对期望计数：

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

> [!NOTE]
> 重建服务端库会改变用户 UUID 且不会清空 PC 本地 SQLite，联调前请在 PC 端重新登录或执行「重置离线数据」。
