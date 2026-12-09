import {
  sanitizePomodoroRuntime,
  type FocusSessionEvent,
  type PomodoroRuntimeState,
} from './pomodoroSessionRuntime.ts'
import { normalizeIsoTimestamp } from './contentHash.ts'
import {
  createStructuredLocalSchema,
  LOCAL_CORE_SCHEMA_VERSION,
} from './schema.ts'
import type {
  FocusSessionRecord as SharedFocusSessionRecord,
  LocalSqlDatabase,
} from './types.ts'

export type FocusSessionSqlDatabase = LocalSqlDatabase

export interface FocusSessionRepositoryOptions {
  sql: FocusSessionSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
}

export interface FocusSessionOutboxRecord extends FocusSessionEvent {
  syncStatus: 'pending' | 'synced'
}

export interface RemoteFocusSessionItem {
  id?: string
  userSeq?: number | null
  clientSessionId: string
  taskId?: string | null
  startedAt: string
  endedAt: string
  durationSeconds: number
  completed: boolean
  createdAt?: string
}

interface FocusOutboxRow {
  client_session_id: string
  origin_device_id: string
  server_id: string | null
  user_seq: number | null
  task_id: string | null
  started_at: string
  ended_at: string
  duration_seconds: number
  completed: number | boolean
  sync_status: 'pending' | 'synced'
  created_at: string
  synced_at: string | null
}

function sameEvent(left: FocusSessionEvent, right: FocusSessionEvent): boolean {
  const leftStart = normalizeIsoTimestamp(left.startedAt) ?? left.startedAt
  const rightStart = normalizeIsoTimestamp(right.startedAt) ?? right.startedAt
  const leftEnd = normalizeIsoTimestamp(left.endedAt) ?? left.endedAt
  const rightEnd = normalizeIsoTimestamp(right.endedAt) ?? right.endedAt
  return left.clientSessionId === right.clientSessionId
    && left.taskId === right.taskId
    && leftStart === rightStart
    && leftEnd === rightEnd
    && left.durationSeconds === right.durationSeconds
    && left.completed === right.completed
}

function validateEvent(event: FocusSessionEvent): void {
  if (!event.clientSessionId.trim()) throw new Error('FOCUS_SESSION_ID_REQUIRED')
  if (event.taskId !== null && !event.taskId.trim()) throw new Error('FOCUS_SESSION_TASK_ID_INVALID')
  if (!Number.isInteger(event.durationSeconds) || event.durationSeconds < 0) throw new Error('FOCUS_SESSION_DURATION_INVALID')
  const startedAtMs = Date.parse(event.startedAt)
  const endedAtMs = Date.parse(event.endedAt)
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) {
    throw new Error('FOCUS_SESSION_TIME_INVALID')
  }
  if (endedAtMs < startedAtMs) throw new Error('FOCUS_SESSION_TIME_RANGE_INVALID')
  if (event.durationSeconds > Math.floor((endedAtMs - startedAtMs) / 1000)) {
    throw new Error('FOCUS_SESSION_DURATION_EXCEEDS_RANGE')
  }
}

function eventFromRow(row: FocusOutboxRow): FocusSessionEvent {
  return {
    clientSessionId: row.client_session_id,
    taskId: row.task_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: Number(row.duration_seconds),
    completed: Boolean(row.completed),
  }
}

export class FocusSessionRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly sql: FocusSessionSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: FocusSessionRepositoryOptions) {
    if (!userId.trim()) throw new Error('FocusSessionRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('FocusSessionRepository requires a serverDeviceId')
    if (!options?.sql) throw new Error('FocusSessionRepository requires an initialized SQLite database')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private async ensureSql(): Promise<void> {
    if (!this.sqlReady) {
      this.sqlReady = this.schemaReady ?? createStructuredLocalSchema(this.sql).then(() => undefined)
    }
    await this.sqlReady
  }

  async loadRuntime(): Promise<PomodoroRuntimeState | null> {
    await this.ensureSql()
    const rows = await this.sql.select<{ state_json: string }>(
      'SELECT state_json FROM pomodoro_timer_state WHERE user_id = $1 AND device_id = $2',
      [this.userId, this.serverDeviceId],
    )
    if (!rows[0]) return null
    try {
      return sanitizePomodoroRuntime(JSON.parse(rows[0].state_json))
    } catch {
      return null
    }
  }

  async saveRuntime(runtime: PomodoroRuntimeState): Promise<void> {
    await this.ensureSql()
    await this.sql.execute(
      `INSERT INTO pomodoro_timer_state (user_id, device_id, state_json, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, device_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
      [this.userId, this.serverDeviceId, JSON.stringify(runtime), this.now()],
    )
  }

  async finalize(runtime: PomodoroRuntimeState, event: FocusSessionEvent): Promise<void> {
    validateEvent(event)
    await this.ensureSql()
    const startedAt = normalizeIsoTimestamp(event.startedAt) ?? event.startedAt
    const endedAt = normalizeIsoTimestamp(event.endedAt) ?? event.endedAt
    const persist = async (database: FocusSessionSqlDatabase) => {
      const rows = await database.select<FocusOutboxRow>(
        `SELECT client_session_id, origin_device_id, server_id, user_seq, task_id, started_at, ended_at,
                duration_seconds, completed, sync_status, created_at, synced_at
         FROM focus_sessions WHERE user_id = $1 AND client_session_id = $2`,
        [this.userId, event.clientSessionId],
      )
      if (rows[0] && !sameEvent(eventFromRow(rows[0]), event)) throw new Error('FOCUS_SESSION_ID_CONFLICT')
      if (!rows[0]) {
        await database.execute(
          `INSERT INTO focus_sessions
            (user_id, client_session_id, origin_device_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
          [this.userId, event.clientSessionId, this.serverDeviceId, event.taskId, startedAt,
            endedAt, event.durationSeconds, event.completed ? 1 : 0, this.now()],
        )
      }
      await database.execute(
        `INSERT INTO pomodoro_timer_state (user_id, device_id, state_json, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, device_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
        [this.userId, this.serverDeviceId, JSON.stringify(runtime), this.now()],
      )
    }
    if (this.sql.transaction) await this.sql.transaction(persist)
    else await persist(this.sql)
  }

  async listPending(): Promise<FocusSessionEvent[]> {
    await this.ensureSql()
    const rows = await this.sql.select<FocusOutboxRow>(
      `SELECT client_session_id, origin_device_id, server_id, user_seq, task_id, started_at, ended_at,
              duration_seconds, completed, sync_status, created_at, synced_at
       FROM focus_sessions
       WHERE user_id = $1 AND origin_device_id = $2 AND sync_status = 'pending'
       ORDER BY created_at, client_session_id`,
      [this.userId, this.serverDeviceId],
    )
    return rows.map(eventFromRow)
  }

  async hasPendingTaskDependency(): Promise<boolean> {
    await this.ensureSql()
    const rows = await this.sql.select<{ hit: number }>(
      `SELECT 1 AS hit
       FROM focus_sessions fs
       WHERE fs.user_id = $1
         AND fs.origin_device_id = $2
         AND fs.sync_status = 'pending'
         AND fs.task_id IS NOT NULL
         AND (
           EXISTS (
             SELECT 1 FROM local_mutations lm
             WHERE lm.user_id = fs.user_id
               AND lm.resource_type = 'TASK'
               AND lm.resource_id = fs.task_id
               AND lm.mutation_type = 'CREATE'
               AND lm.status IN ('pending', 'inflight')
           )
           OR NOT EXISTS (
             SELECT 1 FROM tasks t
             WHERE t.user_id = fs.user_id
               AND t.task_id = fs.task_id
               AND t.deleted_at IS NULL
               AND t.sync_status = 'synced'
           )
         )
       LIMIT 1`,
      [this.userId, this.serverDeviceId],
    )
    return rows.length > 0
  }

  async listSessions(): Promise<FocusSessionOutboxRecord[]> {
    await this.ensureSql()
    const rows = await this.sql.select<FocusOutboxRow>(
      `SELECT client_session_id, origin_device_id, server_id, user_seq, task_id, started_at, ended_at,
              duration_seconds, completed, sync_status, created_at, synced_at
       FROM focus_sessions
       WHERE user_id = $1 AND origin_device_id = $2
       ORDER BY ended_at, client_session_id`,
      [this.userId, this.serverDeviceId],
    )
    return rows.map((row) => ({ ...eventFromRow(row), syncStatus: row.sync_status }))
  }

  async listAllAccountSessions(): Promise<SharedFocusSessionRecord[]> {
    await this.ensureSql()
    const rows = await this.sql.select<FocusOutboxRow>(
      `SELECT client_session_id, origin_device_id, server_id, user_seq, task_id, started_at, ended_at,
              duration_seconds, completed, sync_status, created_at, synced_at
       FROM focus_sessions
       WHERE user_id = $1
       ORDER BY ended_at, client_session_id`,
      [this.userId],
    )
    return rows.map((row) => ({
      userId: this.userId,
      clientSessionId: row.client_session_id,
      originDeviceId: row.origin_device_id,
      serverId: row.server_id ?? null,
      userSeq: row.user_seq == null ? null : Number(row.user_seq),
      taskId: row.task_id ?? null,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationSeconds: Number(row.duration_seconds),
      completed: Boolean(row.completed),
      syncStatus: row.sync_status,
      createdAt: row.created_at,
      syncedAt: row.synced_at ?? null,
    }))
  }

  async upsertFromServer(items: readonly RemoteFocusSessionItem[]): Promise<void> {
    if (items.length === 0) return
    await this.ensureSql()
    const persist = async (database: FocusSessionSqlDatabase) => {
      const nowIso = this.now()
      for (const item of items) {
        const startedAt = normalizeIsoTimestamp(item.startedAt) ?? item.startedAt
        const endedAt = normalizeIsoTimestamp(item.endedAt) ?? item.endedAt
        const createdAt = normalizeIsoTimestamp(item.createdAt) ?? item.createdAt ?? nowIso
        await database.execute(
          `INSERT INTO focus_sessions
            (user_id, client_session_id, origin_device_id, server_id, user_seq, task_id,
             started_at, ended_at, duration_seconds, completed, sync_status, created_at, synced_at)
           VALUES ($1, $2, 'remote', $3, $4, $5, $6, $7, $8, $9, 'synced', $10, $11)
           ON CONFLICT (user_id, client_session_id) DO UPDATE SET
             server_id = COALESCE(excluded.server_id, focus_sessions.server_id),
             user_seq = COALESCE(excluded.user_seq, focus_sessions.user_seq),
             task_id = excluded.task_id,
             started_at = excluded.started_at,
             ended_at = excluded.ended_at,
             duration_seconds = excluded.duration_seconds,
             completed = excluded.completed,
             sync_status = 'synced',
             synced_at = COALESCE(focus_sessions.synced_at, excluded.synced_at)`,
          [
            this.userId,
            item.clientSessionId,
            item.id ?? null,
            item.userSeq ?? null,
            item.taskId ?? null,
            startedAt,
            endedAt,
            item.durationSeconds,
            item.completed ? 1 : 0,
            createdAt,
            nowIso,
          ],
        )
      }
    }
    if (this.sql.transaction) await this.sql.transaction(persist)
    else await persist(this.sql)
  }

  async acknowledge(clientSessionId: string): Promise<void> {
    await this.ensureSql()
    await this.sql.execute(
      `UPDATE focus_sessions SET sync_status = 'synced', synced_at = $1
       WHERE user_id = $2 AND origin_device_id = $3 AND client_session_id = $4`,
      [this.now(), this.userId, this.serverDeviceId, clientSessionId],
    )
  }

  async isTaskPermanentlyMissing(taskId: string): Promise<boolean> {
    await this.ensureSql()
    const createMutations = await this.sql.select<{ status: string }>(
      `SELECT status
       FROM local_mutations
       WHERE user_id = $1 AND resource_type = 'TASK' AND resource_id = $2
         AND mutation_type = 'CREATE'
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'inflight' THEN 1 ELSE 2 END ASC, created_at DESC, rowid DESC
       LIMIT 1`,
      [this.userId, taskId],
    )
    const createStatus = createMutations[0]?.status
    if (createStatus === 'pending' || createStatus === 'inflight') return false
    if (createStatus === 'rejected' || createStatus === 'error' || createStatus === 'conflict') return true

    const taskRows = await this.sql.select<{ deleted_at: string | null }>(
      `SELECT deleted_at FROM tasks WHERE user_id = $1 AND task_id = $2 LIMIT 1`,
      [this.userId, taskId],
    )
    if (taskRows[0]) return taskRows[0].deleted_at !== null

    const syncMetaRows = await this.sql.select<{ cursor: string | null }>(
      `SELECT cursor FROM sync_metadata WHERE user_id = $1 AND device_id = $2 LIMIT 1`,
      [this.userId, this.serverDeviceId],
    )
    return Boolean(syncMetaRows[0]?.cursor?.trim())
  }

  async detachTask(clientSessionId: string): Promise<void> {
    await this.ensureSql()
    await this.sql.execute(
      `UPDATE focus_sessions SET task_id = NULL
       WHERE user_id = $1 AND origin_device_id = $2 AND client_session_id = $3 AND sync_status = 'pending'`,
      [this.userId, this.serverDeviceId, clientSessionId],
    )
  }

  async getFocusSyncSeq(): Promise<number | null> {
    await this.ensureSql()
    const rows = await this.sql.select<{ focus_sync_seq: number | null }>(
      'SELECT focus_sync_seq FROM sync_metadata WHERE user_id = $1 AND device_id = $2',
      [this.userId, this.serverDeviceId],
    )
    const raw = rows[0]?.focus_sync_seq
    return raw == null ? null : Number(raw)
  }

  async saveFocusSyncSeq(seq: number): Promise<void> {
    await this.ensureSql()
    await this.sql.execute(
      `INSERT INTO sync_metadata (user_id, device_id, focus_sync_seq, reset_required, schema_version)
       VALUES ($1, $2, $3, 0, $4)
       ON CONFLICT (user_id, device_id) DO UPDATE SET
         focus_sync_seq = excluded.focus_sync_seq,
         schema_version = excluded.schema_version`,
      [this.userId, this.serverDeviceId, seq, LOCAL_CORE_SCHEMA_VERSION],
    )
  }
}
