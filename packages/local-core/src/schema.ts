import type { LocalSqlDatabase } from './types.ts'

export const LOCAL_CORE_SCHEMA_VERSION = 16

export const DOCUMENT_JOB_PHASES = [
  'QUEUED',
  'DOWNLOADING_SOURCE',
  'EXTRACTING',
  'OCR_RUNNING',
  'PACKAGING',
  'UPLOADING',
  'SERVER_VALIDATING',
  'SERVER_INDEXING',
  'READY',
  'FAILED_LOCAL',
  'FAILED_SERVER',
  'PAUSED_NETWORK',
] as const

export const LOCAL_ASSET_STATES = [
  'STAGING',
  'READY_LOCAL',
  'SYNCING',
  'SYNCED',
  'SYNC_FAILED',
  'CORRUPT',
  'DELETING',
] as const

export const LOCAL_ASSET_SYNC_PHASES = [
  'PENDING',
  'CREATING_REMOTE_ASSET',
  'UPLOADING',
  'COMPLETING_REMOTE_ASSET',
  'BINDING_SOURCE',
  'SYNCED',
  'FAILED',
] as const

export const LOCAL_SOURCE_DRAFT_STATES = [
  'DRAFT',
  'SYNCING',
  'SYNCED',
  'DELETED',
] as const

export const LOCAL_PARSED_DOCUMENT_PHASES = [
  'QUEUED',
  'EXTRACTING',
  'OCR_RUNNING',
  'LOCAL_PARSED_READY',
  'WAITING_SERVER_REVISION',
  'REPACKAGING',
  'UPLOADING',
  'SERVER_VALIDATING',
  'SERVER_INDEXING',
  'READY',
  'FAILED_LOCAL',
  'PAUSED_NETWORK',
  'SUPERSEDED',
  'CORRUPT',
] as const

const LEGACY_V14_TABLES = [
  'local_resource_records',
  'local_review_records',
  'pomodoro_focus_sessions',
] as const

const STRUCTURED_V16_TABLES = [
  'sync_metadata',
  'subjects',
  'sources',
  'knowledge_blocks',
  'tasks',
  'notes',
  'relations',
  'assets',
  'review_states',
  'review_lifecycle_reviews',
  'review_lifecycle_commands',
  'focus_sessions',
] as const

const CLEAN_BREAK_WIPE_TABLES = [
  'local_mutations',
  'local_review_intents',
  'local_source_drafts',
  'local_asset_sync_jobs',
  'local_parsed_documents',
  'document_processing_jobs',
  'pomodoro_timer_state',
  'ai_overview_cache',
  'overview_sync_states',
  'overview_sync_outbox',
] as const

export const LOCAL_CORE_SCHEMA_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS local_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_metadata (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    cursor TEXT,
    focus_sync_seq INTEGER,
    review_sync_seq INTEGER,
    reset_required INTEGER NOT NULL DEFAULT 0,
    schema_version INTEGER NOT NULL DEFAULT ${LOCAL_CORE_SCHEMA_VERSION},
    PRIMARY KEY (user_id, device_id)
  )`,
  `CREATE TABLE IF NOT EXISTS subjects (
    user_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    description TEXT,
    icon_key TEXT,
    sort_key TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, subject_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_subjects_active
    ON subjects (user_id, deleted_at, sort_key, updated_at, subject_id)`,
  `CREATE TABLE IF NOT EXISTS sources (
    user_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    subject_id TEXT,
    type TEXT,
    title TEXT NOT NULL DEFAULT '',
    asset_id TEXT,
    local_asset_id TEXT,
    server_source_id TEXT,
    local_source_id TEXT,
    ingestion_status TEXT,
    ingestion_revision TEXT,
    parsed_cache_status TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, source_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sources_subject
    ON sources (user_id, subject_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_sources_asset
    ON sources (user_id, asset_id, local_asset_id, deleted_at)`,
  `CREATE TABLE IF NOT EXISTS knowledge_blocks (
    user_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    subject_id TEXT,
    source_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    content TEXT,
    color_override TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, knowledge_block_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_blocks_subject
    ON knowledge_blocks (user_id, subject_id, deleted_at)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    user_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    subject_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    description TEXT,
    status TEXT,
    scheduled_at TEXT,
    due_at TEXT,
    duration_minutes INTEGER,
    location TEXT,
    completed_at TEXT,
    sort_key TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, task_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_subject
    ON tasks (user_id, subject_id, deleted_at, status)`,
  `CREATE TABLE IF NOT EXISTS notes (
    user_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    subject_id TEXT,
    source_id TEXT,
    note_kind TEXT,
    source_ingestion_revision TEXT,
    title TEXT NOT NULL DEFAULT '',
    content_markdown TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, note_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notes_subject
    ON notes (user_id, subject_id, deleted_at)`,
  `CREATE TABLE IF NOT EXISTS relations (
    user_id TEXT NOT NULL,
    relation_id TEXT NOT NULL,
    source_type TEXT,
    source_id TEXT,
    target_type TEXT,
    target_id TEXT,
    relation_type TEXT,
    label TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, relation_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_relations_endpoints
    ON relations (user_id, deleted_at, source_type, source_id, target_type, target_id)`,
  `CREATE TABLE IF NOT EXISTS assets (
    user_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    original_name TEXT,
    mime_type TEXT,
    size_bytes INTEGER,
    sha256 TEXT,
    status TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL DEFAULT 'synced',
    deleted_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    payload TEXT NOT NULL,
    PRIMARY KEY (user_id, asset_id)
  )`,
  `CREATE TABLE IF NOT EXISTS local_mutations (
    client_mutation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    mutation_type TEXT NOT NULL,
    base_version INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    error TEXT,
    in_flight_at TEXT,
    remote_payload TEXT,
    remote_version INTEGER,
    PRIMARY KEY (user_id, client_mutation_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_mutations_user_status
    ON local_mutations (user_id, status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_local_mutations_resource_status
    ON local_mutations (user_id, resource_type, resource_id, status)`,
  `CREATE TABLE IF NOT EXISTS document_processing_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    ingestion_revision TEXT NOT NULL CHECK (length(trim(ingestion_revision)) > 0),
    phase TEXT NOT NULL CHECK (phase IN (${DOCUMENT_JOB_PHASES.map((phase) => `'${phase}'`).join(', ')})),
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    checkpoint_page INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_page >= 0),
    checkpoint_ordinal INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_ordinal >= 0),
    checkpoint_json TEXT,
    payload_cache_id TEXT,
    payload_receipt_json TEXT,
    error_code TEXT,
    error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, device_id, source_id, ingestion_revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_document_jobs_user_device_phase
    ON document_processing_jobs (user_id, device_id, phase, updated_at)`,
  `CREATE TABLE IF NOT EXISTS ai_overview_cache (
    user_id TEXT NOT NULL, device_id TEXT NOT NULL,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('FILE', 'SUBJECT')),
    scope_id TEXT NOT NULL, revision_key TEXT NOT NULL CHECK (length(trim(revision_key)) > 0),
    schema_version INTEGER NOT NULL DEFAULT 2 CHECK (schema_version = 2), title TEXT NOT NULL,
    outline_markdown TEXT, summary_markdown TEXT, outline_generated_at TEXT, summary_generated_at TEXT,
    input_fingerprint TEXT, status TEXT NOT NULL CHECK (status IN ('READY', 'FAILED')),
    error_code TEXT, error_detail TEXT, updated_at TEXT NOT NULL,
    CHECK ((scope_type = 'SUBJECT' AND revision_key = 'subject-v1') OR (scope_type = 'FILE' AND revision_key <> 'subject-v1')),
    PRIMARY KEY (user_id, device_id, scope_type, scope_id, revision_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_overview_cache_scope
    ON ai_overview_cache (user_id, device_id, scope_type, scope_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS pomodoro_timer_state (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    state_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id)
  )`,
  `CREATE TABLE IF NOT EXISTS focus_sessions (
    user_id TEXT NOT NULL,
    client_session_id TEXT NOT NULL,
    origin_device_id TEXT NOT NULL,
    server_id TEXT,
    user_seq INTEGER,
    task_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
    completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
    sync_status TEXT NOT NULL CHECK (sync_status IN ('pending', 'synced')),
    created_at TEXT NOT NULL,
    synced_at TEXT,
    PRIMARY KEY (user_id, client_session_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_focus_sessions_pending
    ON focus_sessions (user_id, origin_device_id, sync_status, created_at, client_session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_focus_sessions_ended_at
    ON focus_sessions (user_id, ended_at, completed)`,
  `CREATE TABLE IF NOT EXISTS overview_sync_states (
    user_id TEXT NOT NULL, device_id TEXT NOT NULL,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('FILE', 'SUBJECT')),
    scope_id TEXT NOT NULL, revision_key TEXT NOT NULL,
    state_json TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, scope_type, scope_id, revision_key)
  )`,
  `CREATE TABLE IF NOT EXISTS overview_sync_outbox (
    user_id TEXT NOT NULL, device_id TEXT NOT NULL,
    client_write_id TEXT NOT NULL, scope_type TEXT NOT NULL CHECK (scope_type IN ('FILE', 'SUBJECT')),
    scope_id TEXT NOT NULL, revision_key TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('PREPARED', 'PENDING', 'INFLIGHT', 'CONFLICT', 'ERROR', 'STALE')),
    intent_json TEXT NOT NULL, request_json TEXT,
    error_code TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, client_write_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_overview_sync_outbox_scope
    ON overview_sync_outbox (user_id, device_id, scope_type, scope_id, revision_key, state, created_at, client_write_id)`,
  `CREATE TABLE IF NOT EXISTS review_states (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    local_revision INTEGER NOT NULL DEFAULT 0,
    server_knowledge_block_version INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    state_version INTEGER NOT NULL DEFAULT 0,
    knowledge_block_version INTEGER NOT NULL DEFAULT 0,
    last_review_id TEXT,
    pending_review_id TEXT,
    pending_has_valid_selection INTEGER NOT NULL DEFAULT 0 CHECK (pending_has_valid_selection IN (0, 1)),
    due_at TEXT,
    state_due_at TEXT,
    interval_seconds INTEGER NOT NULL DEFAULT 0,
    next_review_stage TEXT,
    stable_success_count INTEGER NOT NULL DEFAULT 0,
    last_practice_at TEXT,
    mastered INTEGER NOT NULL DEFAULT 0 CHECK (mastered IN (0, 1)),
    needs_learning INTEGER NOT NULL DEFAULT 1 CHECK (needs_learning IN (0, 1)),
    state_content_hash TEXT,
    canonical_version INTEGER,
    state_extra_json TEXT,
    history_imported INTEGER NOT NULL DEFAULT 0 CHECK (history_imported IN (0, 1)),
    is_presence_marker INTEGER NOT NULL DEFAULT 0 CHECK (is_presence_marker IN (0, 1)),
    has_state INTEGER NOT NULL DEFAULT 0 CHECK (has_state IN (0, 1)),
    canonical_anchor_json TEXT,
    state_updated_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, knowledge_block_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_review_states_subject
    ON review_states (user_id, device_id, subject_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS review_lifecycle_reviews (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    review_id TEXT NOT NULL,
    knowledge_block_version INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT,
    selected_rating TEXT CHECK (selected_rating IS NULL OR selected_rating IN ('AGAIN', 'HARD', 'GOOD', 'EASY')),
    selected_at TEXT NOT NULL,
    effective_rating TEXT CHECK (effective_rating IS NULL OR effective_rating IN ('AGAIN', 'HARD', 'GOOD', 'EASY')),
    resolution TEXT,
    scheduling_baseline_json TEXT,
    resolved_at TEXT,
    is_pending INTEGER NOT NULL DEFAULT 0 CHECK (is_pending IN (0, 1)),
    extra_json TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, device_id, knowledge_block_id, review_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_review_lifecycle_reviews_kb
    ON review_lifecycle_reviews (user_id, device_id, knowledge_block_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS review_lifecycle_commands (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    command_id TEXT NOT NULL DEFAULT '',
    client_command_id TEXT NOT NULL,
    action TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    base_version INTEGER NOT NULL DEFAULT 0,
    knowledge_block_version INTEGER NOT NULL DEFAULT 0,
    review_id TEXT,
    rating TEXT,
    duration_seconds INTEGER,
    base_updated_at TEXT,
    content_hash TEXT,
    extra_json TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, device_id, knowledge_block_id, client_command_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_review_lifecycle_commands_kb
    ON review_lifecycle_commands (user_id, device_id, knowledge_block_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS local_review_intents (
    client_command_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    action TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    prepared INTEGER NOT NULL DEFAULT 1 CHECK (prepared IN (0, 1)),
    preparation_json TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (user_id, device_id, client_command_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_review_intents_kb
    ON local_review_intents (user_id, device_id, knowledge_block_id, created_at, status)`,
  `CREATE TABLE IF NOT EXISTS local_asset_files (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_asset_id TEXT NOT NULL,
    server_asset_id TEXT,
    relative_path TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    state TEXT NOT NULL CHECK (state IN (${LOCAL_ASSET_STATES.map((s) => `'${s}'`).join(', ')})),
    created_at TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    last_accessed_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (user_id, device_id, local_asset_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_local_asset_files_server_asset
    ON local_asset_files (user_id, device_id, server_asset_id)
    WHERE server_asset_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_local_asset_files_user_device_state
    ON local_asset_files (user_id, device_id, state, last_accessed_at)`,
  `CREATE TABLE IF NOT EXISTS local_asset_sync_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_asset_id TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN (${LOCAL_ASSET_SYNC_PHASES.map((p) => `'${p}'`).join(', ')})),
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    next_retry_at TEXT,
    server_asset_id TEXT,
    safe_error_code TEXT,
    safe_error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_local_asset_sync_jobs_active
    ON local_asset_sync_jobs (user_id, device_id, local_asset_id)
    WHERE phase <> 'SYNCED'`,
  `CREATE INDEX IF NOT EXISTS idx_local_asset_sync_jobs_claim
    ON local_asset_sync_jobs (user_id, device_id, phase, next_retry_at, created_at)`,
  `CREATE TABLE IF NOT EXISTS local_source_drafts (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_source_id TEXT NOT NULL,
    server_source_id TEXT,
    local_asset_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    title TEXT NOT NULL,
    local_content_revision TEXT NOT NULL,
    server_ingestion_revision TEXT,
    state TEXT NOT NULL CHECK (state IN (${LOCAL_SOURCE_DRAFT_STATES.map((s) => `'${s}'`).join(', ')})),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, local_source_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_source_drafts_asset
    ON local_source_drafts (user_id, device_id, local_asset_id)`,
  `CREATE TABLE IF NOT EXISTS local_parsed_documents (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_source_id TEXT NOT NULL CHECK (length(trim(local_source_id)) > 0),
    local_content_revision TEXT NOT NULL CHECK (length(trim(local_content_revision)) > 0),
    local_asset_id TEXT NOT NULL CHECK (length(trim(local_asset_id)) > 0),
    source_asset_sha256 TEXT NOT NULL CHECK (length(source_asset_sha256) = 64 AND source_asset_sha256 NOT GLOB '*[^a-f0-9]*'),
    parser_id TEXT NOT NULL CHECK (length(trim(parser_id)) > 0),
    parser_version TEXT NOT NULL CHECK (length(trim(parser_version)) > 0),
    normalization_version TEXT NOT NULL CHECK (length(trim(normalization_version)) > 0),
    ocr_model_version TEXT,
    local_cache_id TEXT CHECK (local_cache_id IS NULL OR length(trim(local_cache_id)) > 0),
    local_receipt_json TEXT,
    phase TEXT NOT NULL CHECK (phase IN (${LOCAL_PARSED_DOCUMENT_PHASES.map((p) => `'${p}'`).join(', ')})),
    server_source_id TEXT CHECK (server_source_id IS NULL OR length(trim(server_source_id)) > 0),
    server_ingestion_revision TEXT CHECK (server_ingestion_revision IS NULL OR length(trim(server_ingestion_revision)) > 0),
    server_cache_id TEXT CHECK (server_cache_id IS NULL OR length(trim(server_cache_id)) > 0),
    server_receipt_json TEXT,
    safe_error_code TEXT,
    safe_error_detail TEXT,
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    checkpoint_page INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_page >= 0),
    checkpoint_ordinal INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_ordinal >= 0),
    checkpoint_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, local_source_id, local_content_revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_scope_phase
    ON local_parsed_documents (user_id, device_id, phase, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_asset
    ON local_parsed_documents (user_id, device_id, local_asset_id)`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_server
    ON local_parsed_documents (user_id, device_id, server_source_id, server_ingestion_revision)
    WHERE server_source_id IS NOT NULL AND server_ingestion_revision IS NOT NULL`,
]

async function tableHasColumn(db: LocalSqlDatabase, table: string, column: string): Promise<boolean> {
  const columns = await db.select<{ name: string }>(`PRAGMA table_info(${table})`)
  return columns.some((entry) => entry.name === column)
}

export async function createStructuredLocalSchema(db: LocalSqlDatabase): Promise<void> {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS local_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`,
  )

  const [appliedRows, tableRows] = await Promise.all([
    db.select<{ version: number }>('SELECT version FROM local_schema_migrations ORDER BY version'),
    db.select<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'"),
  ])
  const existingVersions = appliedRows.map((row) => Number(row.version)).filter(Number.isFinite)
  const existingTables = new Set(tableRows.map((row) => row.name))
  const hasCurrentVersion = existingVersions.some((version) => version >= LOCAL_CORE_SCHEMA_VERSION)
  const hasOlderVersion = existingVersions.some((version) => version < LOCAL_CORE_SCHEMA_VERSION)
  const hasLegacyTables = LEGACY_V14_TABLES.some((table) => existingTables.has(table))

  // Clean-break reset when upgrading from < v16 or encountering pre-v15 tables.
  if (!hasCurrentVersion && (hasOlderVersion || hasLegacyTables)) {
    for (const legacyTable of LEGACY_V14_TABLES) {
      if (existingTables.has(legacyTable)) {
        await db.execute(`DROP TABLE IF EXISTS ${legacyTable}`)
      }
    }
    for (const table of STRUCTURED_V16_TABLES) {
      if (existingTables.has(table)) {
        await db.execute(`DROP TABLE IF EXISTS ${table}`)
      }
    }
    for (const table of CLEAN_BREAK_WIPE_TABLES) {
      if (existingTables.has(table)) {
        await db.execute(`DELETE FROM ${table}`)
      }
    }
  } else {
    if (existingTables.has('sync_metadata')) {
      const hasFocusSeq = await tableHasColumn(db, 'sync_metadata', 'focus_sync_seq')
      const hasReviewSeq = await tableHasColumn(db, 'sync_metadata', 'review_sync_seq')
      if (!hasFocusSeq || !hasReviewSeq) {
        await db.execute('DROP TABLE IF EXISTS sync_metadata')
      }
    }
    if (existingTables.has('subjects') && !(await tableHasColumn(db, 'subjects', 'sort_key'))) {
      await db.execute('DROP TABLE IF EXISTS subjects')
    }
  }

  for (const statement of LOCAL_CORE_SCHEMA_SQL) {
    await db.execute(statement)
  }

  await db.execute(
    'INSERT OR IGNORE INTO local_schema_migrations (version, applied_at) VALUES ($1, $2)',
    [LOCAL_CORE_SCHEMA_VERSION, new Date().toISOString()],
  )
}
