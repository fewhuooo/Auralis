import {
  sanitizePomodoroRuntime,
  type FocusSessionEvent,
  type PomodoroRuntimeState,
} from '@/services/pomodoroSessionRuntime'
import { createVersionedLocalSchema, type LocalSqlDatabase } from '@/services/localSchema'

export type FocusSessionSqlDatabase = LocalSqlDatabase

export interface FocusSessionRepositoryOptions {
  sql: FocusSessionSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
}

export interface FocusSessionRecord extends FocusSessionEvent {
  syncStatus: 'pending' | 'synced'
}

interface FocusOutboxRow {
  client_session_id: string
  task_id: string | null
  started_at: string
  ended_at: string
  duration_seconds: number
  completed: number | boolean
  sync_status: 'pending' | 'synced'
}

function sameEvent(left: FocusSessionEvent, right: FocusSessionEvent): boolean {
  return left.clientSessionId === right.clientSessionId
    && left.taskId === right.taskId
    && left.startedAt === right.startedAt
    && left.endedAt === right.endedAt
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
      this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql).then(() => undefined)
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
    const persist = async (database: FocusSessionSqlDatabase) => {
      const rows = await database.select<FocusOutboxRow>(
        `SELECT client_session_id, task_id, started_at, ended_at, duration_seconds, completed
         FROM pomodoro_focus_sessions WHERE user_id = $1 AND device_id = $2 AND client_session_id = $3`,
        [this.userId, this.serverDeviceId, event.clientSessionId],
      )
      if (rows[0] && !sameEvent(eventFromRow(rows[0]), event)) throw new Error('FOCUS_SESSION_ID_CONFLICT')
      if (!rows[0]) {
        await database.execute(
          `INSERT INTO pomodoro_focus_sessions
            (user_id, device_id, client_session_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
          [this.userId, this.serverDeviceId, event.clientSessionId, event.taskId, event.startedAt,
            event.endedAt, event.durationSeconds, event.completed ? 1 : 0, this.now()],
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
      `SELECT client_session_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status
       FROM pomodoro_focus_sessions WHERE user_id = $1 AND device_id = $2 AND sync_status = 'pending' ORDER BY created_at, client_session_id`,
      [this.userId, this.serverDeviceId],
    )
    return rows.map(eventFromRow)
  }

  async listSessions(): Promise<FocusSessionRecord[]> {
    await this.ensureSql()
    const rows = await this.sql.select<FocusOutboxRow>(
      `SELECT client_session_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status
       FROM pomodoro_focus_sessions WHERE user_id = $1 AND device_id = $2 ORDER BY ended_at, client_session_id`,
      [this.userId, this.serverDeviceId],
    )
    return rows.map((row) => ({ ...eventFromRow(row), syncStatus: row.sync_status }))
  }

  async acknowledge(clientSessionId: string): Promise<void> {
    await this.ensureSql()
    await this.sql.execute(
      `UPDATE pomodoro_focus_sessions SET sync_status = 'synced', synced_at = $1
       WHERE user_id = $2 AND device_id = $3 AND client_session_id = $4`,
      [this.now(), this.userId, this.serverDeviceId, clientSessionId],
    )
  }
}
