---
updated: 2026-12-22
status: active
scope: 服务端 PG17 V55 与本地 SQLite v18 现行表结构契约
---

# Auralis 数据库契约

本页定义服务端 PostgreSQL 17（Flyway `V55`，39 张活跃表）与本地 `@auralis/local-core` SQLite（`v18`，18 张核心表 + 5 张 PC 扩展表）的现行表结构。

## PostgreSQL 跨表约束

- **账号级联**：用户所属表对 `users(id)` 默认 `ON DELETE CASCADE`。
  - `ON DELETE SET NULL` 例外：`ai_usage_reservations.user_id`、`knowledge_blocks.source_id`、`notes.source_id`、`messages.reply_to_message_id`、`refresh_sessions.replaced_by_session_id`。
- **锁与快照**：用户行锁在 PG 上使用 `FOR NO KEY UPDATE`（防止并发写冲突且不阻塞外键并发插入）；跨表只读快照使用 `Isolation.REPEATABLE_READ`（可重复读避免前后数据撕裂）。
- **Core Sync 公共列**：5 张核心同步表（`subjects`、`sources`、`knowledge_blocks`、`tasks`、`notes`）均含统一元数据列：`id`、`user_id`、`version`（`@Version`）、`created_at`、`updated_at` 与软删除列 `deleted_at`。

## 身份与账号

下表列出 7 张身份与账号相关活跃表：

| 表名 | 访问 / 主键 | 核心列 | 关键约束 |
| :--- | :--- | :--- | :--- |
| `users` | JPA / `id` | `username`, `normalized_username`, `display_name`, `email`, `credential_generation`, `password_hash`, `status`, `version` | 唯一 `normalized_username`、`email` |
| `devices` | JPA / `id` | `user_id`, `device_id`, `name`, `platform`, `last_pull_cursor`, `revoked_at` | 唯一 `(user_id, device_id)` |
| `refresh_sessions` | JPA / `id` | `user_id`, `device_id`, `rotation_family_id`, `token_hash`, `revoked_at`, `replaced_by_session_id` | 唯一 `token_hash` |
| `auth_email_codes` | JDBC / `(email_key, purpose)` | `code_hash`, `expires_at`, `last_sent_at`, `send_window_at`, `sends`, `failed_attempts` | 10 分钟有效，1 分钟冷却，5 次/时 |
| `user_avatars` | JDBC / `user_id` | `content_type`(`image/png`), `image_bytes BYTEA`, `updated_at` | 大小限制 1 B–5 MiB |
| `account_deletion_jobs` | JDBC / `id` | `user_id`, `status`, `not_before`, `next_object_scan_at`, `lease_until` | 唯一 `user_id` |
| `account_deletion_objects` | JDBC / `(job_id, object_key)` | `deleted_at` | 级联 `account_deletion_jobs` |

## 核心同步域

下表列出 5 张 Core Sync 活跃资源表（所有表均含前述公共列）：

| 表名 | 主键 | 核心业务列 | 关键约束与索引 |
| :--- | :--- | :--- | :--- |
| `subjects` | `id` | `name(120)`, `description`, `icon_key`, `sort_key` | 未删除时 `(user_id, LOWER(name))` 唯一 |
| `sources` | `id` | `subject_id`, `type`, `title`, `asset_id`, `origin_url`, `raw_text`, `outline`, `ingestion_status`, `ingestion_revision`, `safe_error_code`, `safe_error_detail` | FK `asset_id` 级联，`user/subject_active` 索引 |
| `knowledge_blocks` | `id` | `subject_id`, `source_id`, `title`, `content TEXT` | FK `source_id` `SET NULL`，标题非空 |
| `tasks` | `id` | `subject_id`, `title`, `description`, `status`, `scheduled_at`, `due_at`, `duration_minutes`, `location`, `completed_at`, `sort_key` | `status` 枚举、`duration >= 0` |
| `notes` | `id` | `subject_id`, `source_id`, `note_kind`, `title`, `content_markdown`, `source_ingestion_revision` | `note_kind` 枚举、`source_kind_active` 索引 |

> [!NOTE]
> 服务端 PG 的 `knowledge_blocks` 表不冗余存储 `content_hash`（由业务层动态计算 SHA-256 并记录在 `review_states.content_hash`）；本地 SQLite 的 `knowledge_blocks` 则包含 `content_hash` 列以加速离线比对。

## 同步账本与实时通知

下表列出 4 张同步账本与实时票据活跃表：

| 表名 | 访问 / 主键 | 核心列 | 关键约束 |
| :--- | :--- | :--- | :--- |
| `change_log` | JPA / `id` | `user_id`, `cursor`, `resource_type`, `resource_id`, `mutation_type`, `version`, `payload` | 唯一 `(user_id, cursor)`，30 天清理 |
| `inbound_mutations` | JPA / `id` | `user_id`, `device_id`, `client_mutation_id`, `request_hash`, `decision`, `change_cursor` | 唯一 `(user_id, device_id, client_mutation_id)` |
| `sync_cursor_high_water` | JDBC / `user_id` | `cursor BIGINT >= 0` | 行锁分配单调游标 |
| `realtime_tickets` | JPA / `id` | `user_id`, `device_id`, `ticket_hash`, `expires_at`, `consumed_at` | 唯一 `ticket_hash` |

## FSRS-6 复习与专注

下表列出 4 张复习活跃表与 1 张专注活跃表：

| 表名 | 访问 / 主键 | 核心列 | 关键约束 |
| :--- | :--- | :--- | :--- |
| `review_sync_high_water` | JDBC / `user_id` | `seq BIGINT >= 0` | 行锁 `FOR UPDATE` |
| `review_subject_settings` | JPA / `subject_id` | `user_id`, `course_end_date`, `concluded`, `concluded_at`, `sync_seq`, `version` | 唯一 `(user_id, sync_seq)` |
| `review_states` | JPA / `id` | `user_id`, `knowledge_block_id`, `state`, `difficulty`, `stability`, `due_at`, `last_reviewed_at`, `reps`, `lapses`, `last_event_id`, `content_hash`, `sync_seq`, `version` | 唯一 `(user_id, knowledge_block_id)`、`(user_id, sync_seq)`；`state` ∈ `NEW/LEARNING/REVIEW/ARCHIVED` |
| `review_events` | JPA / `id` | `user_id`, `knowledge_block_id`, `client_event_id`, `action`, `rating`, `reviewed_at`, `elapsed_days`, `scheduled_days`, `duration_seconds`, `content_hash`, `before_state_json`, `after_state_json`, `undone_at`, `undo_client_event_id`, `sync_seq` | 唯一 `(user_id, client_event_id)`、`(user_id, undo_client_event_id)`、`(user_id, sync_seq)` |
| `focus_sessions` | JPA / `id` | `user_id`, `user_seq`, `client_session_id`, `task_id`, `started_at`, `ended_at`, `duration_seconds`, `completed` | 唯一 `(user_id, client_session_id)`、`(user_id, user_seq)` |

- `knowledge_block_version` 不在本表冗余存储，而在调用 `GET /api/reviews/changes` 时实时关联 `knowledge_blocks` 表查询返回。
- `focus_sessions.task_id` 无外键约束，允许关联已软删除或已完成的任务。

## 资产、摄入与向量检索

下表列出 4 张资料处理与 `pgvector` 活跃表：

| 表名 | 访问 / 主键 | 核心列 | 关键约束 |
| :--- | :--- | :--- | :--- |
| `assets` | JPA / `id` | `user_id`, `client_import_id`, `object_key`, `original_name`, `mime_type`, `size_bytes`, `sha256`, `upload_status`, `completed_at`, `object_deleted_at` | 唯一 `(user_id, object_key)`、`(user_id, client_import_id)` |
| `parsed_documents` | JPA / `id` | `user_id`, `source_id`, `ingestion_revision`, `schema_version`, `parser_id`, `parser_version`, `source_asset_sha256`, `plain_text_sha256`, `payload_sha256`, `size_bytes`, `object_key`, `status`, `generation` | `user_source_revision/status` 索引 |
| `ingestion_jobs` | JPA / `id` | `source_id`, `generation`, `parsed_document_id`, `status`, `attempt_count`, `lease_until`, `next_attempt_at` | FK `parsed_document_id` `SET NULL` |
| `source_chunks` | JPA + JDBC / `id` | `user_id`, `source_id`, `generation`, `active`, `ordinal`, `content`, `embedding vector(1024)` | 唯一 `(user_id, source_id, generation, ordinal)` + HNSW 向量索引 |

## Overview、Chat 与 AI 用量

下表列出 Overview（6 张活跃表）、Chat（5 张活跃表）与 AI 凭据/用量（3 张活跃表）：

| 表名 | 访问 / 主键 | 核心列 | 关键约束 |
| :--- | :--- | :--- | :--- |
| `overview_results` | JPA / `id` | `user_id`, `scope_type`, `scope_id`, `subject_id`, `source_id`, `ingestion_revision`, `version`, `outline_version`, `summary_version`, `title`, `schema_version(2)`, `outline`, `summary`, `manifest`, `fingerprint` | 唯一 `(user_id, scope_type, scope_id)` |
| `overview_write_receipts` | JPA / `id` | `user_id`, `client_write_id`, `scope_type`, `scope_id`, `base_version`, `payload_hash` | 唯一 `(user_id, client_write_id)` |
| `overview_generations` | JDBC / `id` | `user_id`, `scope_type`, `scope_id`, `active_fingerprint`, `budget_task_id`, `status`, `fence`, `lease_until` | 唯一 `budget_task_id`、`(user_id, scope_type, scope_id, active_fingerprint)` |
| `overview_generation_requests` | JDBC / `id` | `user_id`, `request_id`, `generation_id`, `retry_of_request_id` | 唯一 `(user_id, request_id)` |
| `overview_generation_invocations` | JDBC / `id` | `generation_id`, `task_id`, `reservation_id`, `purpose`, `stage`, `generation_fence` | 唯一 `reservation_id` |
| `overview_cache_capacity_guard` | JDBC / `id(1)` | 固定单行锁表（仅 `id = 1` 一行） | 用数据库行锁串行化 Overview 缓存容量清理 |
| `conversations` | JPA / `id` | `user_id`, `title`, `client_request_id`, `version`, `next_message_sequence`, `chat_protocol_version`, `active_chat_run_id`, `chat_fence`, `chat_scope_state`, `chat_scope_json` | 唯一 `(user_id, client_request_id)` |
| `messages` | JPA / `id` | `conversation_id`, `user_id`, `message_sequence`, `role`, `status`, `content`, `model`, `error_code`, `usage_json`, `client_request_id`, `reply_to_message_id` | 唯一 `(conversation_id, message_sequence)`、`(user_id, client_request_id)` |
| `chat_runs` | JPA / `id` | `user_id`, `conversation_id`, `request_id`, `request_hash`, `action`, `user_message_id`, `current_attempt_id`, `current_reply_message_id`, `budget_task_id`, `status`, `fence_version` | 唯一 `(user_id, request_id)`、`user_message_id` |
| `chat_attempts` | JPA / `id` | `user_id`, `run_id`, `request_id`, `attempt_no`, `status`, `fence_version`, `reply_message_id`, `public_parts_json`, `tool_trace_json`, `private_tool_evidence_json`, `safe_error_code`, `deadline_at` | 唯一 `(user_id, request_id)`、`(run_id, attempt_no)` |
| `chat_activities` | JPA / `id` | `user_id`, `run_id`, `attempt_id`, `message_id`, `block_id`, `question_type`, `state`, `public_payload_json`, `private_reference_json`, `submission_id`, `answer_json` | 唯一 `(attempt_id, block_id)`、`submission_id`、`reply_run_id` |
| `ai_credentials` | JPA / `id` | `user_id`, `provider`, `base_url`, `chat_model`, `api_key_ciphertext`, `key_version` | 唯一 `(user_id, provider)` |
| `ai_usage_locks` | JDBC / `scope_key` | `scope_type`, `user_id`, `task_key_hash`, `current_task_id`, `lease_until` | 预置 `'GLOBAL'` 单行 |
| `ai_usage_reservations` | JDBC / `id` | `task_id`, `user_id`, `operation_kind`, `credential_source`, `state`, `charged_tokens`, `lease_until` | `user_id` 删除时置 `NULL` 以保留全局账本 |

> [!NOTE]
> DDL 中仍留存 6 张零运行时调用的历史 Overview 表（`overview_generation_checkpoints`、`overview_execution_plans`、`overview_execution_nodes`、`overview_execution_calls`、`overview_generation_jobs`、`overview_publication_intents`），仅维持 Flyway 迁移连续性。

## 本地 SQLite 核心表

`@auralis/local-core` 当前 `LOCAL_CORE_SCHEMA_VERSION = 18`；启动检测到 `MAX(version) < 18` 时直接抛出 `LOCAL_SCHEMA_REBUILD_REQUIRED`（需重建本地库后从云端同步恢复）。桌面端使用单连接池（`WAL`、`synchronous = NORMAL`、`busy_timeout = 5000ms`）加 JS `LocalSqlQueue` 串行化访问。

下表列出 `@auralis/local-core` 的 18 张核心表：

| 表名 | 主键 | 核心用途 |
| :--- | :--- | :--- |
| `local_schema_migrations` | `version` | 本地 schema 版本账本（当前 `18`） |
| `sync_metadata` | `(user_id, device_id)` | 游标（`cursor`、`focus_sync_seq`、`review_sync_seq`）与重置标志 |
| `subjects` | `(user_id, subject_id)` | 学科投影镜像 |
| `sources` | `(user_id, source_id)` | 来源投影镜像（含本地资产/修订关联列） |
| `knowledge_blocks` | `(user_id, knowledge_block_id)` | 知识块投影镜像（含本地 `content_hash` 列） |
| `tasks` | `(user_id, task_id)` | 任务投影镜像（含 `location`） |
| `notes` | `(user_id, note_id)` | 三类笔记投影镜像 |
| `assets` | `(user_id, asset_id)` | 资产元数据镜像 |
| `local_mutations` | `(user_id, client_mutation_id)` | 离线待同步写操作队列（Outbox）与冲突载荷 |
| `ai_overview_cache` | `(user_id, device_id, scope_type, scope_id, revision_key)` | Overview Markdown v2 本地缓存 |
| `pomodoro_timer_state` | `(user_id, device_id)` | 运行或暂停的番茄计时状态 |
| `focus_sessions` | `(user_id, client_session_id)` | 本地与拉取的专注记录 |
| `overview_sync_states` | `(user_id, device_id, scope_type, scope_id, revision_key)` | 记录已与云端对齐的版本号与指纹锚点，判断本地总览是否过期或冲突 |
| `overview_sync_outbox` | `(user_id, device_id, client_write_id)` | Overview 待同步写操作队列（Outbox） |
| `review_subject_settings` | `(user_id, device_id, subject_id)` | FSRS-6 学科结课日期与静音状态 |
| `review_states` | `(user_id, device_id, knowledge_block_id)` | FSRS-6 知识块调度状态镜像 |
| `review_events` | `(user_id, device_id, client_event_id)` | FSRS-6 评分历史与本地撤销快照 |
| `local_review_intents` | `(user_id, device_id, intent_id)` | FSRS-6 离线意图队列（冲突存为 `status = 'conflict'`） |

## PC 专用本地扩展表

`Auralis-PC/src/services/localSchema.ts` 在核心表之外附加 5 张表：

| 表名 | 主键 | 核心用途与关键阶段里程碑 |
| :--- | :--- | :--- |
| `document_processing_jobs` | `job_id` | 服务端绑定解析/上传任务（12 阶段：`QUEUED → EXTRACTING/OCR_RUNNING → PACKAGING/UPLOADING → READY / FAILED_*`） |
| `local_asset_files` | `(user_id, device_id, local_asset_id)` | 本机原始资产目录（7 状态：`STAGING → READY_LOCAL → SYNCED / SYNC_FAILED / CORRUPT / DELETING`） |
| `local_asset_sync_jobs` | `job_id` | 资产上传绑定队列（7 阶段：`PENDING → UPLOADING → BINDING_SOURCE → SYNCED / FAILED`） |
| `local_source_drafts` | `(user_id, device_id, local_source_id)` | 离线新建 `FILE` 来源草稿（4 状态：`DRAFT / SYNCING / SYNCED / DELETED`） |
| `local_parsed_documents` | `(user_id, device_id, local_source_id, local_content_revision)` | 本地优先解析生命周期（14 阶段：`QUEUED → LOCAL_PARSED_READY → WAITING_SERVER_REVISION → READY / SUPERSEDED / CORRUPT`） |
