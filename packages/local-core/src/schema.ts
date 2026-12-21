import type { LocalSqlDatabase } from './types.ts'

export const LOCAL_CORE_SCHEMA_VERSION = 18

const LOCAL_CORE_SCHEMA_SQL: readonly string[] = [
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
  `CREATE TABLE IF NOT EXISTS review_subject_settings (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    course_end_date TEXT,
    concluded INTEGER NOT NULL DEFAULT 0 CHECK (concluded IN (0, 1)),
    concluded_at TEXT,
    sync_seq INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, subject_id)
  )`,
  `CREATE TABLE IF NOT EXISTS review_states (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    knowledge_block_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'NEW' CHECK (state IN ('NEW', 'LEARNING', 'REVIEW', 'ARCHIVED')),
    difficulty REAL NOT NULL DEFAULT 5.0,
    stability REAL NOT NULL DEFAULT 0.0,
    due_at TEXT,
    last_reviewed_at TEXT,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_event_id TEXT,
    last_client_event_id TEXT,
    content_hash TEXT NOT NULL,
    knowledge_block_version INTEGER NOT NULL DEFAULT 0,
    sync_seq INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, knowledge_block_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_review_states_subject
    ON review_states (user_id, device_id, subject_id, state, due_at)`,
  `CREATE TABLE IF NOT EXISTS review_events (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    client_event_id TEXT NOT NULL,
    event_id TEXT,
    knowledge_block_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('REVIEW', 'ARCHIVE', 'REOPEN')),
    rating TEXT CHECK (rating IS NULL OR rating IN ('AGAIN', 'HARD', 'GOOD', 'EASY')),
    reviewed_at TEXT NOT NULL,
    client_local_date TEXT,
    elapsed_days REAL NOT NULL DEFAULT 0.0,
    scheduled_days INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT NOT NULL,
    before_state_json TEXT,
    undone_at TEXT,
    undo_client_event_id TEXT,
    sync_seq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, device_id, client_event_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_review_events_kb
    ON review_events (user_id, device_id, knowledge_block_id, reviewed_at)`,
  `CREATE INDEX IF NOT EXISTS idx_review_events_reviewed
    ON review_events (user_id, device_id, reviewed_at)`,
  `CREATE TABLE IF NOT EXISTS local_review_intents (
    intent_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('RECORD', 'UNDO', 'SUBJECT_SETTINGS')),
    target_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'inflight', 'synced', 'conflict', 'archived')),
    error_code TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, intent_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_review_intents_status
    ON local_review_intents (user_id, device_id, status, created_at)`,
]

export async function createStructuredLocalSchema(
  db: LocalSqlDatabase,
  options?: { extraStatements?: readonly string[] },
): Promise<void> {
  await db.execute(LOCAL_CORE_SCHEMA_SQL[0])
  const versionRows = await db.select<{ max_version: number | string | null }>(
    'SELECT MAX(version) AS max_version FROM local_schema_migrations',
  )
  const rawMaxVersion = versionRows[0]?.max_version
  const maxVersion = rawMaxVersion !== null && rawMaxVersion !== undefined && rawMaxVersion !== ''
    ? Number(rawMaxVersion)
    : null
  if (maxVersion !== null && Number.isFinite(maxVersion) && maxVersion < LOCAL_CORE_SCHEMA_VERSION) {
    throw new Error(
      `LOCAL_SCHEMA_REBUILD_REQUIRED: local schema version ${maxVersion} is incompatible with v${LOCAL_CORE_SCHEMA_VERSION}; rebuild local database`,
    )
  }

  for (const statement of LOCAL_CORE_SCHEMA_SQL.slice(1)) {
    await db.execute(statement)
  }
  for (const statement of options?.extraStatements ?? []) {
    await db.execute(statement)
  }

  await db.execute(
    'INSERT OR IGNORE INTO local_schema_migrations (version, applied_at) VALUES ($1, $2)',
    [LOCAL_CORE_SCHEMA_VERSION, new Date().toISOString()],
  )
}
