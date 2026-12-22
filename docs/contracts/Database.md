# Auralis 数据库契约（PostgreSQL V55 / SQLite v18）

更新时间：2026-12-22

文档状态：现行

权威范围：服务端 PostgreSQL 17（Flyway `V55`）全部 39 张活跃表、本地 `@auralis/local-core` SQLite（`v18`）18 张核心表及 PC 5 张扩展表

事实来源：`Auralis-Server/src/main/resources/db/migration/`、`Auralis-Server` JPA 实体与 JDBC 仓储、`packages/local-core/src/schema.ts`、`Auralis-PC/src/services/localSchema.ts`

## 一、PostgreSQL 17（Flyway `V55`）

### 跨表约束与并发规则
- **账号级联删除**：用户所属表对 `users(id)` 配置 `ON DELETE CASCADE`（例外：`ai_usage_reservations.user_id`、`knowledge_blocks.source_id`、`notes.source_id`、`messages.reply_to_message_id`、`refresh_sessions.replaced_by_session_id` 使用 `ON DELETE SET NULL`）。
- **悲观锁与快照**：PostgreSQL 用户行锁使用 `FOR NO KEY UPDATE`；跨表只读快照使用 `Isolation.REPEATABLE_READ`。全局锁序为 `users → subjects (UUID asc) → 具体资源 → review_sync_high_water → sync_cursor_high_water`；AI 用量锁序为 `users → ai_usage_locks (GLOBAL → USER:<id> → TASK:<hash>)`。
- **Core Sync 通用列**：5 张核心同步表（`subjects`、`sources`、`knowledge_blocks`、`tasks`、`notes`）均含 `id UUID PK`、`user_id UUID NOT NULL`、`version BIGINT NOT NULL DEFAULT 0`（`@Version`）、`created_at`/`updated_at TIMESTAMPTZ` 及软删除列 `deleted_at TIMESTAMPTZ NULL`。

### 1.1 身份与账号（7 张活跃表）
| 表名 | 访问 | 主键 | 关键列与语义 | 关键约束 / 索引 |
| --- | --- | --- | --- | --- |
| `users` | JPA | `id` | `username`, `normalized_username`, `email`, `credential_generation`, `password_hash`, `display_name`, `status`(`ACTIVE\|DISABLED`), `version` | `uq_users_normalized_username`, `uq_users_email`, `ix_users_status` |
| `devices` | JPA | `id` | `user_id`, `device_id`(`clientDeviceKey`), `name`, `platform`, `last_active_at`, `last_pull_cursor`, `revoked_at`, `version` | `uq_devices_user_device`, `ix_devices_user_active` |
| `refresh_sessions` | JPA | `id` | `user_id`, `device_id`, `rotation_family_id`, `token_hash`, `expires_at`, `last_used_at`, `rotated_at`, `revoked_at`, `replaced_by_session_id` | `uq_refresh_sessions_token_hash`, `ix_refresh_sessions_user/expiry/family` |
| `auth_email_codes` | JDBC | `(email_key, purpose)` | HMAC-SHA256 `email_key`, `purpose`(`REGISTRATION\|PASSWORD_RESET`), `code_hash`, `expires_at`, `last_sent_at`, `send_window_at`, `sends`, `failed_attempts` | `ix_auth_email_codes_send_window`（10m TTL、1m 冷却、5 次/时、错 5 次失效） |
| `user_avatars` | JDBC | `user_id` | `content_type`(`image/png`), `image_bytes BYTEA`(1B–5MiB), `updated_at` | `ck_user_avatars_content_type`, `ck_user_avatars_image_size` |
| `account_deletion_jobs` | JDBC | `id` | `user_id`, `status`(`PENDING\|CLEANING\|FAILED\|COMPLETED`), `requested_at`, `not_before`, `next_object_scan_at`, `object_scan_after_key`, `lease_until`, `completed_at`, `last_error` | `uq_account_deletion_jobs_user`, `ix_account_deletion_jobs_status/object_scan` |
| `account_deletion_objects` | JDBC | `(job_id, object_key)` | `deleted_at` | FK 级联 `account_deletion_jobs(id)` |

### 1.2 核心同步域（5 张活跃表）
| 表名 | 访问 | 主键 | 关键列与语义 | 关键约束 / 索引 |
| --- | --- | --- | --- | --- |
| `subjects` | JPA | `id` | `name(120)`, `description(2000)`, `icon_key(64)`, `sort_key(128)`, `version`, `deleted_at` | `ck_subjects_name_not_blank`, PG 部分唯一 `uq_subjects_user_active_lower_name WHERE deleted_at IS NULL` |
| `sources` | JPA | `id` | `subject_id`, `type`(`FILE\|TEXT\|URL`), `title(240)`, `asset_id`, `origin_url`, `raw_text`, `outline`, `ingestion_status`(`AWAITING_CLIENT\|VALIDATING\|PENDING\|PARSING\|INDEXING\|READY\|FAILED`), `ingestion_revision UUID`, `safe_error_code/detail`, `version`, `deleted_at` | FK `asset_id` 级联，`ix_sources_user_ingestion_revision`, `ix_sources_user/subject_active`, `ix_sources_status` |
| `knowledge_blocks` | JPA | `id` | `subject_id`, `source_id NULL`, `title(240)`, `content TEXT`, `version`, `deleted_at` | FK `source_id` `SET NULL`, `ck_knowledge_blocks_title_not_blank`, `ix_knowledge_blocks_user/subject/source_active` |
| `tasks` | JPA | `id` | `subject_id NULL`, `title(240)`, `description(4000)`, `status`(`TODO\|IN_PROGRESS\|DONE\|CANCELLED`), `scheduled_at`, `due_at`, `duration_minutes`, `location(200)`, `completed_at`, `sort_key`, `version`, `deleted_at` | `ck_tasks_status`, `ck_tasks_duration(>=0)`, `ix_tasks_user/subject_active` |
| `notes` | JPA | `id` | `subject_id`, `source_id NULL`, `note_kind`(`FILE_AI\|SUBJECT_AI\|STANDALONE`), `title(240)`, `content_markdown TEXT`, `source_ingestion_revision UUID`, `version`, `deleted_at` | FK `source_id` `SET NULL`, `ck_notes_kind`, `ck_notes_title_not_blank`, `ix_notes_source_kind_active` |

### 1.3 同步账本与实时通知（4 张活跃表）
| 表名 | 访问 | 主键 | 关键列与语义 | 关键约束 / 索引 |
| --- | --- | --- | --- | --- |
| `change_log` | JPA | `id` | `user_id`, `cursor BIGINT(>0)`, `resource_type`(5 核心类型), `resource_id`, `mutation_type`(`CREATE\|UPDATE\|DELETE\|RESTORE`), `version`, `deleted_at`, `payload TEXT`, `created_at` | `uq_change_log_user_cursor`, `ix_change_log_retention`（30 天保留期） |
| `inbound_mutations` | JPA | `id` | `user_id`, `device_id`(`serverDeviceId`), `client_mutation_id`, `request_hash(64)`, `decision`(`PROCESSING\|APPLIED\|CONFLICT\|REJECTED`), `resource_type`, `resource_id`, `mutation_type`, `change_cursor`, `current_payload`, `error_code` | `uq_inbound_mutations_identity(user_id, device_id, client_mutation_id)`, `ix_inbound_mutations_retention/user_updated` |
| `sync_cursor_high_water` | JDBC | `user_id` | `cursor BIGINT >= 0`（行锁分配每用户单调游标） | PK `user_id` |
| `realtime_tickets` | JPA | `id` | `user_id`, `device_id`, `ticket_hash(128)`, `expires_at`, `consumed_at`, `created_at` | `uq_realtime_tickets_hash`, `ix_realtime_tickets_user_expiry` |

### 1.4 FSRS-6 复习（4 张活跃表）
| 表名 | 访问 | 主键 | 关键列与语义 | 关键约束 / 索引 |
| --- | --- | --- | --- | --- |
| `review_sync_high_water` | JDBC | `user_id` | `seq BIGINT >= 0`（跨下述三表共享单调序列） | 行锁 `FOR UPDATE` |
| `review_subject_settings` | JPA | `subject_id` | `user_id`, `course_end_date DATE NULL`, `concluded BOOLEAN`, `concluded_at`, `sync_seq(>0)`, `version` | `ux_review_subject_settings_user_seq`, `ix_review_subject_settings_user` |
| `review_states` | JPA | `id` | `user_id`, `knowledge_block_id`, `state`(`NEW\|LEARNING\|REVIEW\|ARCHIVED`), `difficulty DOUBLE[1..10]`, `stability DOUBLE(>=0)`, `due_at`, `last_reviewed_at`, `reps`, `lapses`, `last_event_id`, `content_hash(64)`, `sync_seq(>0)`, `version` | `ux_review_states_knowledge_block`, `ux_review_states_user_seq`, `ix_review_states_user_due/seq`（`knowledgeBlockVersion` 读时联查不落列） |
| `review_events` | JPA | `id` | `user_id`, `knowledge_block_id`, `client_event_id`, `action`(`REVIEW\|ARCHIVE\|REOPEN`), `rating`(`AGAIN\|HARD\|GOOD\|EASY\|NULL`), `reviewed_at`, `client_local_date`, `elapsed_days`, `scheduled_days`, `duration_seconds`, `content_hash`, `before_state_json`, `after_state_json`, `response_payload`, `undone_at`, `undo_client_event_id`, `sync_seq(>0)` | `ux_review_events_user_client_event`, `ux_review_events_user_undo_client`, `ux_review_events_user_seq`, `ix_review_events_user_reviewed/kb` |

### 1.5 专注（1 张活跃表）
- `focus_sessions`（JPA，PK `id`）：`user_id`, `user_seq(>0)`, `client_session_id`, `task_id NULL`（无 FK）, `started_at`, `ended_at`, `duration_seconds[0..86400]`, `completed`, `created_at`；约束 `uq_focus_sessions_owner_client_id`、`uq_focus_sessions_user_seq`、`ck_focus_sessions_time(ended_at >= started_at)`、`ix_focus_sessions_user_ended`。

### 1.6 资产、解析包、摄入与向量检索（4 张活跃表）
| 表名 | 访问 | 主键 | 关键列与语义 | 关键约束 / 索引 |
| --- | --- | --- | --- | --- |
| `assets` | JPA | `id` | `user_id`, `client_import_id`, `object_key(512)`, `original_name(255)`, `size_bytes(>0)`, `mime_type`, `sha256(64)`, `upload_status`(`UPLOADING\|READY\|FAILED\|ORPHANED`), `completed_at`, `object_deleted_at` | `uq_assets_user_object_key`, `uq_assets_user_client_import_id`, `ix_assets_user_status`, `ix_assets_object_deleted_status_updated` |
| `parsed_documents` | JPA | `id` | `user_id`, `source_id`, `ingestion_revision`, `schema_version`, `parser_id/version`, `normalization_version`, `ocr_model_version`, `source_asset_sha256`, `plain_text_sha256`, `payload_sha256`, `size_bytes`, `object_key(1024)`, `status`(`UPLOADING\|VALIDATING\|ACCEPTED\|REJECTED\|SUPERSEDED\|FAILED`), `generation`, `object_deleted_at` | `ix_parsed_documents_user_source_revision/status`, `ix_parsed_documents_status_updated`, `ix_parsed_documents_object_deleted_status_updated` |
| `ingestion_jobs` | JPA | `id` | `user_id`, `source_id`, `generation`, `parsed_document_id NULL`, `ingestion_revision`, `status`(`PENDING\|PARSING\|INDEXING\|READY\|FAILED`), `attempt_count`, `failure_count`, `lease_until`, `next_attempt_at`, `error_code/detail` | FK `parsed_document_id` `SET NULL`, `ix_ingestion_jobs_pending/claim_due/user_source/parsed_document` |
| `source_chunks` | JPA + JDBC | `id` | `user_id`, `source_id`, `generation`, `active BOOLEAN`, `ordinal`, `content TEXT`, `content_hash(64)`, `char_start/end`, `embedding_json`, `embedding vector(1024)`（PG 专有）, `provenance_json` | `uq_source_chunks_user_source_generation_ordinal`, `ix_source_chunks_active_user_source`, PG HNSW 余弦索引 `ix_source_chunks_embedding_user` |

### 1.7 Overview（6 张活跃表）
| 表名 | 访问 | 主键 | 关键列与约束 |
| --- | --- | --- | --- |
| `overview_results` | JPA | `id` | `user_id`, `scope_type`(`SOURCE\|SUBJECT`), `scope_id`, `subject_id`, `source_id`, `ingestion_revision`, `version`, `outline_version`, `summary_version`, `title`, `schema_version`(`2`), `outline`, `summary`, `outline/summary_source_manifest`, `outline/summary_input_fingerprint`, `outline/summary_input_origin`, `outline/summary_input_snapshot_json`, `outline/summary_generated_at`；唯一 `(user_id, scope_type, scope_id)`、`ck_overview_results_full` |
| `overview_write_receipts` | JPA | `id` | `user_id`, `client_write_id`, `scope_type`, `scope_id`, `base_version`, `payload_hash(64)`, `response_snapshot`；唯一 `(user_id, client_write_id)` |
| `overview_generations` | JDBC | `id` | `user_id`, `scope_type`, `scope_id`, `source_revision`, 多类 fingerprint, `algorithm_version`, `budget_task_id`(唯一), `retry_of_generation_id`, `status`(`ACTIVE\|FAILED\|SUCCESS`), `owner_id`, `fence`, `lease_until`, `result_json/sha256/expires_at`；唯一 `(user_id, scope_type, scope_id, active_fingerprint)` 与 `uq_overview_generations_retry_successor` |
| `overview_generation_requests` | JDBC | `id` | `user_id`, `request_id`(唯一 `(user_id, request_id)`), `generation_id`, `retry_of_request_id`, fingerprints, `algorithm_version` |
| `overview_generation_invocations` | JDBC | `id` | `generation_id`, `task_id`, `reservation_id`(唯一), `user_id`, `purpose`, `stage`(`INTERMEDIATE\|FINAL`), `owner_id`, `generation_fence` |
| `overview_cache_capacity_guard` | JDBC | `id` (`1`) | 单行锁表，串行化可复用结果缓存驱逐 |

> 注：DDL 中仍保留 6 张零运行时调用的历史表（`overview_generation_checkpoints`、`overview_execution_plans`、`overview_execution_nodes`、`overview_execution_calls`、`overview_generation_jobs`、`overview_publication_intents`），仅维持迁移脚本连续性，无业务逻辑读写。

### 1.8 Chat 运行时（5 张活跃表）
| 表名 | 访问 | 主键 | 关键列与关键约束 |
| --- | --- | --- | --- |
| `conversations` | JPA | `id` | `user_id`, `title(240)`, `client_request_id`, `version`, `next_message_sequence`, `chat_protocol_version`(`1`), `active_chat_run_id`, `chat_fence`, `chat_scope_state`(`UNBOUND\|BOUND`), `chat_scope_json`, `deleted_at`；唯一 `(user_id, client_request_id)` |
| `messages` | JPA | `id` | `conversation_id`, `user_id`, `message_sequence`, `role`(`USER\|ASSISTANT\|SYSTEM`), `status`(`COMPLETED\|INTERRUPTED\|FAILED`), `content`, `model`, `error_code`, `usage_json`, `client_request_id`, `reply_to_message_id`(`SET NULL`), `chat_protocol_version`；唯一 `(conversation_id, message_sequence)`、`(user_id, client_request_id)` |
| `chat_runs` | JPA | `id` | `user_id`, `conversation_id`, `request_id`, `request_hash`, `request_context_json`, `action`(`turn\|activity_submission`), `user_message_id`(唯一), `current_attempt_id`, `current_reply_message_id`, `budget_task_id`, `status`(`PENDING\|RUNNING\|COMPLETED\|FAILED\|CANCELLED\|UNKNOWN`), `fence_version`；唯一 `(user_id, request_id)` |
| `chat_attempts` | JPA | `id` | `run_id`, `user_id`, `request_id`, `request_hash`, `attempt_no`, `status`(含 `CANCEL_REQUESTED`), `worker_instance_id`, `fence_version`, `allocated_reply_message_id`, `reply_message_id`, `public_parts_json`, `tool_trace_json`, `private_tool_evidence_json`, `last_sequence`, `cancel_requested_at`, `safe_error_code`, `heartbeat_at/deadline_at`；唯一 `(user_id, request_id)`、`(run_id, attempt_no)` |
| `chat_activities` | JPA | `id` | `run_id`, `user_id`, `attempt_id`, `message_id`, `block_id`, `question_version`, `question_type`(`single\|multi\|open`), `state`(`READY\|SUBMITTED\|INVALID`), `public_payload_json`, `private_reference_json`(永不下发), `submission_id`, `answer_hash`, `answer_json`, `submission_user_message_id`, `reply_run_id`, `submitted_at`；唯一 `(attempt_id, block_id)`、`submission_id`、`reply_run_id` |

### 1.9 AI 凭据与用量守卫（3 张活跃表）
| 表名 | 访问 | 主键 | 关键列与关键约束 |
| --- | --- | --- | --- |
| `ai_credentials` | JPA | `id` | `user_id`, `provider`(`DEEPSEEK\|OPENAI_COMPATIBLE\|SILICONFLOW`), `base_url`, `chat_model`, `embedding_model`, `api_key_ciphertext`, `key_version`；唯一 `(user_id, provider)` |
| `ai_usage_locks` | JDBC | `scope_key` | `scope_type`(`GLOBAL\|USER\|TASK`), `user_id`, `feature`, `task_key_hash`, `current_task_id`, `owner_id`, `lease_until`（预置 `'GLOBAL'` 单行） |
| `ai_usage_reservations` | JDBC | `id` | `task_id`, `user_id NULL`(`SET NULL`), `feature`, `stage`, `operation_kind`, `credential_source`(`PLATFORM\|USER_SUPPLIED`), `provider`, `model`, `state`(`RESERVED\|COMPLETED\|FAILED\|RELEASED\|EXPIRED`), `estimated_input_tokens`, `reserved_output_tokens`, `actual_input/output_tokens`, `charged_tokens`, `request_dispatched`, `error_code`, `owner_id`, `lease_until`, `created_at/settled_at` |

---

## 二、本地 SQLite v18（`@auralis/local-core` + PC 扩展）

### 版本策略与运行约束
- `LOCAL_CORE_SCHEMA_VERSION = 18`；启动检测到 `MAX(version) < 18` 时直接抛出 `LOCAL_SCHEMA_REBUILD_REQUIRED`（无运行期自动迁移，重建本地库后从云端同步恢复）。
- 桌面端 SQLite 以单连接池（`max_connections = 1`、`WAL`、`synchronous = NORMAL`、`busy_timeout = 5000ms`）加 JS `LocalSqlQueue` 串行化访问。

### 2.1 `@auralis/local-core` 18 张核心表
| # | 表名 | 主键 | 核心用途与关键列 |
| --- | --- | --- | --- |
| 1 | `local_schema_migrations` | `version` | 本地 schema 版本账本（当前 `18`） |
| 2 | `sync_metadata` | `(user_id, device_id)` | `cursor`、`focus_sync_seq`、`review_sync_seq`、`reset_required`、`schema_version` |
| 3 | `subjects` | `(user_id, subject_id)` | 学科镜像（`name`, `description`, `icon_key`, `sort_key`, `version`, `sync_status`, `deleted_at`, `payload`） |
| 4 | `sources` | `(user_id, source_id)` | 来源镜像（`subject_id`, `type`, `title`, `asset_id`, `local_asset_id`, `server/local_source_id`, `ingestion_status/revision`, `parsed_cache_status`, `version`, `deleted_at`, `payload`） |
| 5 | `knowledge_blocks` | `(user_id, knowledge_block_id)` | 知识块镜像（`subject_id`, `source_id`, `title`, `content`, `version`, `content_hash`, `sync_status`, `deleted_at`, `payload`） |
| 6 | `tasks` | `(user_id, task_id)` | 任务镜像（`subject_id`, `title`, `description`, `status`, `scheduled_at`, `due_at`, `duration_minutes`, `location`, `completed_at`, `sort_key`, `version`, `deleted_at`, `payload`） |
| 7 | `notes` | `(user_id, note_id)` | 笔记镜像（`subject_id`, `source_id`, `note_kind`, `source_ingestion_revision`, `title`, `content_markdown`, `version`, `deleted_at`, `payload`） |
| 8 | `assets` | `(user_id, asset_id)` | 资产元数据镜像（`original_name`, `mime_type`, `size_bytes`, `sha256`, `status`, `version`, `deleted_at`, `payload`） |
| 9 | `local_mutations` | `(user_id, client_mutation_id)` | Core Sync 离线出箱（`resource_type/id`, `mutation_type`, `base_version`, `payload`, `status`, `error`, `in_flight_at`, `remote_payload/version`） |
| 10 | `ai_overview_cache` | `(user_id, device_id, scope_type, scope_id, revision_key)` | Overview v2 本地缓存（`scope_type` ∈ `FILE`/`SUBJECT`, `title`, `outline_markdown`, `summary_markdown`, `input_fingerprint`, `status`） |
| 11 | `pomodoro_timer_state` | `(user_id, device_id)` | 当前运行/暂停的番茄计时状态 `state_json` |
| 12 | `focus_sessions` | `(user_id, client_session_id)` | 专注记录与拉取镜像（`origin_device_id`, `server_id`, `user_seq`, `task_id`, `started_at/ended_at`, `duration_seconds`, `completed`, `sync_status`） |
| 13 | `overview_sync_states` | `(user_id, device_id, scope_type, scope_id, revision_key)` | Overview 云端同步锚点 `state_json` |
| 14 | `overview_sync_outbox` | `(user_id, device_id, client_write_id)` | Overview 写操作出箱（`state`：`PREPARED/PENDING/INFLIGHT/CONFLICT/ERROR/STALE`） |
| 15 | `review_subject_settings` | `(user_id, device_id, subject_id)` | FSRS-6 学科设置镜像（`course_end_date`, `concluded`, `concluded_at`, `sync_seq`, `version`） |
| 16 | `review_states` | `(user_id, device_id, knowledge_block_id)` | FSRS-6 知识块状态镜像（`subject_id`, `state`, `difficulty`, `stability`, `due_at`, `last_reviewed_at`, `reps`, `lapses`, `last_event_id`, `last_client_event_id`, `content_hash`, `knowledge_block_version`, `sync_seq`, `version`） |
| 17 | `review_events` | `(user_id, device_id, client_event_id)` | FSRS-6 评分历史与本地撤销快照（`event_id`, `knowledge_block_id`, `action`, `rating`, `reviewed_at`, `client_local_date`, `elapsed/scheduled_days`, `before_state_json`, `undone_at`, `undo_client_event_id`, `sync_seq`） |
| 18 | `local_review_intents` | `(user_id, device_id, intent_id)` | FSRS-6 离线意图与冲突队列（`kind`：`RECORD`/`UNDO`/`SUBJECT_SETTINGS`，`status`：`pending`/`inflight`/`synced`/`conflict`/`archived`；同步冲突存为 `status = 'conflict'` 行） |

### 2.2 PC 专用 5 张扩展表（`Auralis-PC/src/services/localSchema.ts`）
| # | 表名 | 主键 | 核心用途与状态枚举 |
| --- | --- | --- | --- |
| 1 | `document_processing_jobs` | `job_id` | 服务端绑定文档解析/上传任务（12 阶段：`QUEUED`..`READY`/`FAILED_LOCAL`/`FAILED_SERVER`/`PAUSED_NETWORK`；唯一 `(user_id, device_id, source_id, ingestion_revision)`） |
| 2 | `local_asset_files` | `(user_id, device_id, local_asset_id)` | 本机原始资产目录（7 状态：`STAGING`..`SYNCED`/`SYNC_FAILED`/`CORRUPT`/`DELETING`；非空 `server_asset_id` 唯一） |
| 3 | `local_asset_sync_jobs` | `job_id` | 资产上传与来源绑定队列（7 阶段：`PENDING`..`SYNCED`/`FAILED`；非 `SYNCED` 按 `local_asset_id` 唯一） |
| 4 | `local_source_drafts` | `(user_id, device_id, local_source_id)` | 离线新建 `FILE` 来源草稿（`DRAFT`/`SYNCING`/`SYNCED`/`DELETED`） |
| 5 | `local_parsed_documents` | `(user_id, device_id, local_source_id, local_content_revision)` | 本地优先解析文档生命周期（14 阶段：`QUEUED`..`LOCAL_PARSED_READY`..`WAITING_SERVER_REVISION`..`READY`/`SUPERSEDED`/`CORRUPT`） |
