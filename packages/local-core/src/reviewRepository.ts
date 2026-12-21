import type {
  LocalReviewIntentRecord,
  LocalSqlDatabase,
  ReviewAction,
  ReviewCardState,
  ReviewEventRecord,
  ReviewIntentKind,
  ReviewIntentStatus,
  ReviewRating,
  ReviewStateRecord,
  ReviewSubjectSetting,
} from './types.ts'

interface ReviewStateRow {
  user_id: string
  device_id: string
  knowledge_block_id: string
  subject_id: string
  state: string
  difficulty: number
  stability: number
  due_at: string | null
  last_reviewed_at: string | null
  reps: number
  lapses: number
  last_event_id: string | null
  last_client_event_id: string | null
  content_hash: string
  knowledge_block_version: number
  sync_seq: number
  version: number
  updated_at: string
}

interface ReviewSubjectSettingRow {
  user_id: string
  device_id: string
  subject_id: string
  course_end_date: string | null
  concluded: number
  concluded_at: string | null
  sync_seq: number
  version: number
  updated_at: string
}

interface ReviewEventRow {
  user_id: string
  device_id: string
  client_event_id: string
  event_id: string | null
  knowledge_block_id: string
  action: string
  rating: string | null
  reviewed_at: string
  client_local_date: string | null
  elapsed_days: number
  scheduled_days: number
  duration_seconds: number
  content_hash: string
  before_state_json: string | null
  undone_at: string | null
  undo_client_event_id: string | null
  sync_seq: number
}

interface LocalReviewIntentRow {
  intent_id: string
  user_id: string
  device_id: string
  kind: string
  target_id: string
  payload_json: string
  status: string
  error_code: string | null
  created_at: string
}

function mapStateRow(row: ReviewStateRow): ReviewStateRecord {
  return {
    userId: row.user_id,
    deviceId: row.device_id,
    knowledgeBlockId: row.knowledge_block_id,
    subjectId: row.subject_id,
    state: row.state as ReviewCardState,
    difficulty: Number(row.difficulty),
    stability: Number(row.stability),
    dueAt: row.due_at ?? null,
    lastReviewedAt: row.last_reviewed_at ?? null,
    reps: Number(row.reps ?? 0),
    lapses: Number(row.lapses ?? 0),
    lastEventId: row.last_event_id ?? null,
    lastClientEventId: row.last_client_event_id ?? null,
    contentHash: row.content_hash,
    knowledgeBlockVersion: Number(row.knowledge_block_version ?? 0),
    syncSeq: Number(row.sync_seq ?? 0),
    version: Number(row.version ?? 0),
    updatedAt: row.updated_at,
  }
}

function mapSettingRow(row: ReviewSubjectSettingRow): ReviewSubjectSetting {
  return {
    userId: row.user_id,
    deviceId: row.device_id,
    subjectId: row.subject_id,
    courseEndDate: row.course_end_date ?? null,
    concluded: Number(row.concluded ?? 0) === 1,
    concludedAt: row.concluded_at ?? null,
    syncSeq: Number(row.sync_seq ?? 0),
    version: Number(row.version ?? 0),
    updatedAt: row.updated_at,
  }
}

function mapEventRow(row: ReviewEventRow): ReviewEventRecord {
  return {
    userId: row.user_id,
    deviceId: row.device_id,
    clientEventId: row.client_event_id,
    eventId: row.event_id ?? null,
    knowledgeBlockId: row.knowledge_block_id,
    action: row.action as ReviewAction,
    rating: (row.rating ?? null) as ReviewRating | null,
    reviewedAt: row.reviewed_at,
    clientLocalDate: row.client_local_date ?? null,
    elapsedDays: Number(row.elapsed_days ?? 0),
    scheduledDays: Number(row.scheduled_days ?? 0),
    durationSeconds: Number(row.duration_seconds ?? 0),
    contentHash: row.content_hash,
    beforeStateJson: row.before_state_json ?? null,
    undoneAt: row.undone_at ?? null,
    undoClientEventId: row.undo_client_event_id ?? null,
    syncSeq: Number(row.sync_seq ?? 0),
  }
}

function mapIntentRow(row: LocalReviewIntentRow): LocalReviewIntentRecord {
  let payload: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(row.payload_json) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>
    }
  } catch {
    payload = {}
  }
  return {
    intentId: row.intent_id,
    userId: row.user_id,
    deviceId: row.device_id,
    kind: row.kind as ReviewIntentKind,
    targetId: row.target_id,
    payload,
    status: row.status as ReviewIntentStatus,
    errorCode: row.error_code ?? null,
    createdAt: row.created_at,
  }
}

export class ReviewRepository {
  private readonly db: LocalSqlDatabase

  constructor(db: LocalSqlDatabase) {
    this.db = db
  }

  async getState(userId: string, deviceId: string, knowledgeBlockId: string): Promise<ReviewStateRecord | null> {
    const rows = await this.db.select<ReviewStateRow>(
      `SELECT * FROM review_states
       WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3`,
      [userId, deviceId, knowledgeBlockId],
    )
    return rows[0] ? mapStateRow(rows[0]) : null
  }

  async getSubjectStates(userId: string, deviceId: string, subjectId: string): Promise<ReviewStateRecord[]> {
    const rows = await this.db.select<ReviewStateRow & { resolved_subject_id?: string | null }>(
       `SELECT rs.*, COALESCE(kb.subject_id, rs.subject_id) AS resolved_subject_id
        FROM review_states rs
        LEFT JOIN knowledge_blocks kb
          ON kb.user_id = rs.user_id
         AND kb.knowledge_block_id = rs.knowledge_block_id
        WHERE rs.user_id = $1 AND rs.device_id = $2
          AND (
            (kb.knowledge_block_id IS NOT NULL AND kb.deleted_at IS NULL AND kb.subject_id = $3)
            OR (kb.knowledge_block_id IS NULL AND rs.subject_id = $3)
          )`,
      [userId, deviceId, subjectId],
    )
    return rows.map((row) => ({
      ...mapStateRow(row),
      subjectId: row.resolved_subject_id ?? row.subject_id,
    }))
  }

  async upsertState(record: ReviewStateRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO review_states (
         user_id, device_id, knowledge_block_id, subject_id, state, difficulty, stability,
         due_at, last_reviewed_at, reps, lapses, last_event_id, last_client_event_id,
         content_hash, knowledge_block_version, sync_seq, version, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (user_id, device_id, knowledge_block_id) DO UPDATE SET
         subject_id = excluded.subject_id,
         state = excluded.state,
         difficulty = excluded.difficulty,
         stability = excluded.stability,
         due_at = excluded.due_at,
         last_reviewed_at = excluded.last_reviewed_at,
         reps = excluded.reps,
         lapses = excluded.lapses,
         last_event_id = excluded.last_event_id,
         last_client_event_id = CASE
           WHEN excluded.last_client_event_id IS NOT NULL THEN excluded.last_client_event_id
           WHEN excluded.last_event_id IS NOT NULL AND excluded.last_event_id = review_states.last_event_id THEN review_states.last_client_event_id
           ELSE NULL
         END,
         content_hash = excluded.content_hash,
         knowledge_block_version = excluded.knowledge_block_version,
         sync_seq = excluded.sync_seq,
         version = excluded.version,
         updated_at = excluded.updated_at`,
      [
        record.userId,
        record.deviceId,
        record.knowledgeBlockId,
        record.subjectId,
        record.state,
        record.difficulty,
        record.stability,
        record.dueAt,
        record.lastReviewedAt,
        record.reps,
        record.lapses,
        record.lastEventId,
        record.lastClientEventId,
        record.contentHash,
        record.knowledgeBlockVersion,
        record.syncSeq,
        record.version,
        record.updatedAt,
      ],
    )
  }

  async getSubjectSetting(userId: string, deviceId: string, subjectId: string): Promise<ReviewSubjectSetting | null> {
    const rows = await this.db.select<ReviewSubjectSettingRow>(
      `SELECT * FROM review_subject_settings
       WHERE user_id = $1 AND device_id = $2 AND subject_id = $3`,
      [userId, deviceId, subjectId],
    )
    return rows[0] ? mapSettingRow(rows[0]) : null
  }

  async listSubjectSettings(userId: string, deviceId: string): Promise<ReviewSubjectSetting[]> {
    const rows = await this.db.select<ReviewSubjectSettingRow>(
      `SELECT * FROM review_subject_settings
       WHERE user_id = $1 AND device_id = $2`,
      [userId, deviceId],
    )
    return rows.map(mapSettingRow)
  }

  async upsertSubjectSetting(setting: ReviewSubjectSetting): Promise<void> {
    await this.db.execute(
      `INSERT INTO review_subject_settings (
         user_id, device_id, subject_id, course_end_date, concluded, concluded_at, sync_seq, version, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id, device_id, subject_id) DO UPDATE SET
         course_end_date = excluded.course_end_date,
         concluded = excluded.concluded,
         concluded_at = excluded.concluded_at,
         sync_seq = excluded.sync_seq,
         version = excluded.version,
         updated_at = excluded.updated_at`,
      [
        setting.userId,
        setting.deviceId,
        setting.subjectId,
        setting.courseEndDate,
        setting.concluded ? 1 : 0,
        setting.concludedAt,
        setting.syncSeq,
        setting.version,
        setting.updatedAt,
      ],
    )
  }

  async getEventByClientId(
    userId: string,
    deviceId: string,
    clientEventId: string,
  ): Promise<ReviewEventRecord | null> {
    const rows = await this.db.select<ReviewEventRow>(
      `SELECT * FROM review_events
       WHERE user_id = $1 AND device_id = $2 AND client_event_id = $3`,
      [userId, deviceId, clientEventId],
    )
    return rows[0] ? mapEventRow(rows[0]) : null
  }

  async insertEvent(event: ReviewEventRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO review_events (
         user_id, device_id, client_event_id, event_id, knowledge_block_id, action, rating,
         reviewed_at, client_local_date, elapsed_days, scheduled_days, duration_seconds,
         content_hash, before_state_json, undone_at, undo_client_event_id, sync_seq
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (user_id, device_id, client_event_id) DO UPDATE SET
         event_id = COALESCE(excluded.event_id, review_events.event_id),
         elapsed_days = excluded.elapsed_days,
         scheduled_days = excluded.scheduled_days,
         undone_at = COALESCE(excluded.undone_at, review_events.undone_at),
         undo_client_event_id = COALESCE(excluded.undo_client_event_id, review_events.undo_client_event_id),
         sync_seq = CASE WHEN excluded.sync_seq > review_events.sync_seq THEN excluded.sync_seq ELSE review_events.sync_seq END`,
      [
        event.userId,
        event.deviceId,
        event.clientEventId,
        event.eventId,
        event.knowledgeBlockId,
        event.action,
        event.rating,
        event.reviewedAt,
        event.clientLocalDate,
        event.elapsedDays,
        event.scheduledDays,
        event.durationSeconds,
        event.contentHash,
        event.beforeStateJson,
        event.undoneAt,
        event.undoClientEventId,
        event.syncSeq,
      ],
    )
  }

  async markEventUndone(
    userId: string,
    deviceId: string,
    clientEventId: string,
    undoneAt: string,
    undoClientEventId: string,
    syncSeq = 0,
  ): Promise<void> {
    await this.db.execute(
      `UPDATE review_events
       SET undone_at = $4,
           undo_client_event_id = $5,
           sync_seq = CASE WHEN $6 > sync_seq THEN $6 ELSE sync_seq END
       WHERE user_id = $1 AND device_id = $2 AND client_event_id = $3`,
      [userId, deviceId, clientEventId, undoneAt, undoClientEventId, syncSeq],
    )
  }

  async enqueueIntent(intent: LocalReviewIntentRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO local_review_intents (
         intent_id, user_id, device_id, kind, target_id, payload_json, status, error_code, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id, device_id, intent_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         status = excluded.status,
         error_code = excluded.error_code`,
      [
        intent.intentId,
        intent.userId,
        intent.deviceId,
        intent.kind,
        intent.targetId,
        JSON.stringify(intent.payload),
        intent.status,
        intent.errorCode,
        intent.createdAt,
      ],
    )
  }

  async getIntent(userId: string, deviceId: string, intentId: string): Promise<LocalReviewIntentRecord | null> {
    const rows = await this.db.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND intent_id = $3`,
      [userId, deviceId, intentId],
    )
    return rows[0] ? mapIntentRow(rows[0]) : null
  }

  async deleteIntent(userId: string, deviceId: string, intentId: string): Promise<void> {
    await this.db.execute(
      `DELETE FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND intent_id = $3`,
      [userId, deviceId, intentId],
    )
  }

  async deleteState(userId: string, deviceId: string, knowledgeBlockId: string): Promise<void> {
    await this.db.execute(
      `DELETE FROM review_states
       WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3`,
      [userId, deviceId, knowledgeBlockId],
    )
  }

  async claimIntentForSync(
    userId: string,
    deviceId: string,
    intentId: string,
  ): Promise<LocalReviewIntentRecord | null> {
    await this.db.execute(
      `UPDATE local_review_intents
       SET status = 'inflight', error_code = NULL
       WHERE user_id = $1 AND device_id = $2 AND intent_id = $3
         AND status IN ('pending', 'inflight')`,
      [userId, deviceId, intentId],
    )
    const rows = await this.db.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND intent_id = $3 AND status = 'inflight'`,
      [userId, deviceId, intentId],
    )
    return rows[0] ? mapIntentRow(rows[0]) : null
  }

  async listPendingIntents(userId: string, deviceId: string): Promise<LocalReviewIntentRecord[]> {
    const rows = await this.db.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND status IN ('pending', 'inflight')
       ORDER BY created_at ASC, intent_id ASC`,
      [userId, deviceId],
    )
    return rows.map(mapIntentRow)
  }

  async hasActiveIntentForTarget(
    userId: string,
    deviceId: string,
    targetId: string,
    excludeIntentId?: string,
  ): Promise<boolean> {
    const rows = excludeIntentId
      ? await this.db.select<{ intent_id: string }>(
          `SELECT intent_id FROM local_review_intents
           WHERE user_id = $1 AND device_id = $2 AND target_id = $3
             AND intent_id <> $4
             AND status IN ('pending', 'inflight', 'conflict')
           LIMIT 1`,
          [userId, deviceId, targetId, excludeIntentId],
        )
      : await this.db.select<{ intent_id: string }>(
          `SELECT intent_id FROM local_review_intents
           WHERE user_id = $1 AND device_id = $2 AND target_id = $3
             AND status IN ('pending', 'inflight', 'conflict')
           LIMIT 1`,
          [userId, deviceId, targetId],
        )
    return rows.length > 0
  }

  async listConflictTargetIds(userId: string, deviceId: string, kind?: ReviewIntentKind): Promise<string[]> {
    const rows = kind
      ? await this.db.select<{ target_id: string }>(
          `SELECT DISTINCT target_id FROM local_review_intents
           WHERE user_id = $1 AND device_id = $2 AND status = 'conflict' AND kind = $3`,
          [userId, deviceId, kind],
        )
      : await this.db.select<{ target_id: string }>(
          `SELECT DISTINCT target_id FROM local_review_intents
           WHERE user_id = $1 AND device_id = $2 AND status = 'conflict'`,
          [userId, deviceId],
        )
    return rows.map((row) => row.target_id)
  }

  async markIntentStatus(
    userId: string,
    deviceId: string,
    intentId: string,
    status: ReviewIntentStatus,
    errorCode: string | null = null,
  ): Promise<void> {
    await this.db.execute(
      `UPDATE local_review_intents
       SET status = $4, error_code = $5
       WHERE user_id = $1 AND device_id = $2 AND intent_id = $3`,
      [userId, deviceId, intentId, status, errorCode],
    )
  }

  async archiveConflictsForTarget(userId: string, deviceId: string, targetId: string): Promise<void> {
    await this.db.execute(
      `UPDATE local_review_intents
       SET status = 'archived', error_code = NULL
       WHERE user_id = $1 AND device_id = $2 AND target_id = $3 AND status = 'conflict'`,
      [userId, deviceId, targetId],
    )
  }

  async lookupBlockSubjectMap(userId: string, blockIds: readonly string[]): Promise<Map<string, string>> {
    const uniqueIds = Array.from(new Set(blockIds.filter(Boolean)))
    if (uniqueIds.length === 0) return new Map()
    const placeholders = uniqueIds.map((_, index) => `$${index + 2}`).join(', ')
    const rows = await this.db.select<{ knowledge_block_id: string; subject_id: string }>(
      `SELECT knowledge_block_id, subject_id
       FROM knowledge_blocks
       WHERE user_id = $1 AND knowledge_block_id IN (${placeholders})`,
      [userId, ...uniqueIds],
    )
    const map = new Map<string, string>()
    for (const row of rows) {
      map.set(row.knowledge_block_id, row.subject_id)
    }
    return map
  }

  async getReviewSyncSeq(userId: string, deviceId: string): Promise<number> {
    const rows = await this.db.select<{ review_sync_seq: number | null }>(
      `SELECT review_sync_seq FROM sync_metadata WHERE user_id = $1 AND device_id = $2`,
      [userId, deviceId],
    )
    const value = Number(rows[0]?.review_sync_seq ?? 0)
    return Number.isFinite(value) && value > 0 ? value : 0
  }

  async setReviewSyncSeq(userId: string, deviceId: string, seq: number): Promise<void> {
    await this.db.execute(
      `INSERT INTO sync_metadata (user_id, device_id, review_sync_seq, reset_required)
       VALUES ($1, $2, $3, 0)
       ON CONFLICT (user_id, device_id) DO UPDATE SET
         review_sync_seq = excluded.review_sync_seq`,
      [userId, deviceId, Math.max(0, Math.floor(seq))],
    )
  }
}
