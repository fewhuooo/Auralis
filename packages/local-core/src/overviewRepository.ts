import { computeSubjectInputFingerprintSync } from './contentHash.ts'
import { createStructuredLocalSchema } from './schema.ts'
import type { LocalSqlDatabase } from './types.ts'
import type {
  FileFingerprintInput,
  FileOverviewRecord,
  OverviewCacheRecord,
  OverviewCacheUpdatedDetail,
  OverviewIntentCreatedDetail,
  OverviewMode,
  OverviewOutboxRecord,
  OverviewResponse,
  OverviewResultCommand,
  OverviewSyncState,
  SubjectOverviewRecord,
} from './overviewTypes.ts'

export interface OverviewRepositoryOptions {
  sql: LocalSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
  onIntentCreated?: (detail: OverviewIntentCreatedDetail) => void
  onCacheUpdated?: (detail: OverviewCacheUpdatedDetail) => void
}

interface Row {
  scope_type: 'FILE' | 'SUBJECT'
  scope_id: string
  revision_key: string
  schema_version: number
  title: string
  outline_markdown: string | null
  summary_markdown: string | null
  outline_generated_at: string | null
  summary_generated_at: string | null
  input_fingerprint: string | null
  status: 'READY' | 'FAILED'
  error_code: string | null
  error_detail: string | null
  updated_at: string
}

interface OutboxRow {
  client_write_id: string
  scope_type: 'FILE' | 'SUBJECT'
  scope_id: string
  revision_key: string
  state: OverviewOutboxRecord['state']
  intent_json: string
  request_json: string | null
  error_code: string | null
  created_at: string
  updated_at: string
}

interface StateRow {
  state_json: string
}

export interface SaveFileOverviewPartInput {
  sourceId: string
  ingestionRevision: string
  mode: OverviewMode
  response: OverviewResponse
  generationBaseline?: string
  isStillCurrent?: () => boolean
}

export interface SaveSubjectOverviewPartInput {
  subjectId: string
  mode: OverviewMode
  response: OverviewResponse
  inputFingerprint: string
  generationBaseline?: string
  isStillCurrent?: () => boolean
}

export type OverviewScopeType = 'FILE' | 'SUBJECT'

export interface OverviewScopeFenceToken {
  userId: string
  serverDeviceId: string
  scopeType: OverviewScopeType
  scopeId: string
  generation: number
}

export type OverviewScopeDeletionTicket = OverviewScopeFenceToken

export type GenerationEditConflictResolution = {
  status: 'KEPT' | 'APPLIED' | 'CHANGED'
  generationConflicts?: OverviewCacheRecord['generationConflicts']
}

const SUBJECT_REVISION_KEY = 'subject-v1'
const sqlWriteQueues = new WeakMap<object, Promise<void>>()
const scopeLifecycle = new Map<string, { generation: number; state: 'DELETING' | 'DELETED' | 'ACTIVE' }>()
const accountResetEpoch = new Map<string, number>()
const SCOPE_FENCE_REJECTED = Symbol('OVERVIEW_SCOPE_FENCE_REJECTED')
const SAVE_NOT_CURRENT = Symbol('OVERVIEW_SAVE_NOT_CURRENT')
const GENERATION_EDIT_CONFLICT = 'OVERVIEW_GENERATION_EDIT_CONFLICT'
const isGenerationEditConflict = (item: OverviewOutboxRecord): boolean => item.errorCode === GENERATION_EDIT_CONFLICT
export const isOverviewGenerationEditConflict = isGenerationEditConflict

export function isOverviewSaveNotCurrent(error: unknown): boolean {
  return error === SAVE_NOT_CURRENT
}

function assertSaveCurrent(isStillCurrent?: () => boolean): void {
  if (isStillCurrent && !isStillCurrent()) throw SAVE_NOT_CURRENT
}

const accountScopeKey = (userId: string, serverDeviceId: string): string =>
  JSON.stringify([userId, serverDeviceId])

const scopeLifecycleKey = (userId: string, serverDeviceId: string, scopeType: OverviewScopeType, scopeId: string): string =>
  JSON.stringify([userId, serverDeviceId, scopeType, scopeId])

function currentScopeLifecycle(userId: string, serverDeviceId: string, scopeType: OverviewScopeType, scopeId: string) {
  const baseline = accountResetEpoch.get(accountScopeKey(userId, serverDeviceId)) ?? 0
  return scopeLifecycle.get(scopeLifecycleKey(userId, serverDeviceId, scopeType, scopeId))
    ?? { generation: baseline, state: 'ACTIVE' as const }
}

function tokenAllowsScopeWrite(token: OverviewScopeFenceToken): boolean {
  const current = currentScopeLifecycle(token.userId, token.serverDeviceId, token.scopeType, token.scopeId)
  return current.state === 'ACTIVE' && current.generation === token.generation
}

export function beginOverviewScopeDeletion(
  userId: string,
  serverDeviceId: string,
  scopeType: OverviewScopeType,
  scopeId: string,
): OverviewScopeDeletionTicket {
  const id = requireValue(scopeId, 'OVERVIEW_SCOPE_INVALID')
  const key = scopeLifecycleKey(userId, serverDeviceId, scopeType, id)
  const generation = currentScopeLifecycle(userId, serverDeviceId, scopeType, id).generation + 1
  scopeLifecycle.set(key, { generation, state: 'DELETING' })
  return { userId, serverDeviceId, scopeType, scopeId: id, generation }
}

export function completeOverviewScopeDeletion(ticket: OverviewScopeDeletionTicket): void {
  const key = scopeLifecycleKey(ticket.userId, ticket.serverDeviceId, ticket.scopeType, ticket.scopeId)
  const current = scopeLifecycle.get(key)
  if (current?.generation === ticket.generation && current.state === 'DELETING') {
    scopeLifecycle.set(key, { ...current, state: 'DELETED' })
  }
}

export function cancelOverviewScopeDeletion(ticket: OverviewScopeDeletionTicket): boolean {
  const key = scopeLifecycleKey(ticket.userId, ticket.serverDeviceId, ticket.scopeType, ticket.scopeId)
  const current = scopeLifecycle.get(key)
  if (current?.generation === ticket.generation && current.state === 'DELETING') {
    scopeLifecycle.set(key, { generation: current.generation + 1, state: 'ACTIVE' })
    return true
  }
  return false
}

export function reactivateRestoredOverviewScope(
  userId: string,
  serverDeviceId: string,
  scopeType: OverviewScopeType,
  scopeId: string,
): boolean {
  const id = requireValue(scopeId, 'OVERVIEW_SCOPE_INVALID')
  const key = scopeLifecycleKey(userId, serverDeviceId, scopeType, id)
  const current = scopeLifecycle.get(key)
  if (!current || current.state !== 'DELETED') return false
  scopeLifecycle.set(key, { generation: current.generation + 1, state: 'ACTIVE' })
  return true
}

export function resetOverviewScopeLifecycle(userId: string, serverDeviceId: string): void {
  const accountKey = accountScopeKey(userId, serverDeviceId)
  let maxGeneration = accountResetEpoch.get(accountKey) ?? 0
  for (const [key, entry] of scopeLifecycle.entries()) {
    try {
      const parsed = JSON.parse(key) as unknown
      if (Array.isArray(parsed) && parsed[0] === userId && parsed[1] === serverDeviceId) {
        maxGeneration = Math.max(maxGeneration, entry.generation)
        scopeLifecycle.delete(key)
      }
    } catch {
      // Ignore malformed keys
    }
  }
  accountResetEpoch.set(accountKey, maxGeneration + 1)
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const parse = <T>(value: string | null): T | null => {
  if (value === null) return null
  try { return JSON.parse(value) as T } catch { throw new Error('OVERVIEW_CACHE_CORRUPT') }
}
const requireValue = (value: string, code: string): string => {
  const normalized = value.trim()
  if (!normalized) throw new Error(code)
  return normalized
}
const requireFileRevision = (value: string): string => {
  const revision = requireValue(value, 'OVERVIEW_REVISION_INVALID')
  if (revision === SUBJECT_REVISION_KEY) throw new Error('OVERVIEW_REVISION_INVALID')
  return revision
}
const safeErrorCode = (value: string): string => /^[A-Z0-9_]{1,64}$/.test(value) ? value : 'OVERVIEW_GENERATION_FAILED'
const safeErrorDetail = (value: string): string => value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 500)

const canonicalize = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function newWriteId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const cryptoApi = globalThis.crypto
  if (!cryptoApi?.getRandomValues) throw new Error('OVERVIEW_CRYPTO_UNAVAILABLE')
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function isComplete(record: OverviewCacheRecord): boolean {
  return record.status === 'READY'
    && record.schemaVersion === 2
    && typeof record.outlineMarkdown === 'string' && record.outlineMarkdown.trim().length > 0
    && typeof record.summaryMarkdown === 'string' && record.summaryMarkdown.trim().length > 0
}

function editablePartBaseline(record: OverviewCacheRecord | null, mode: OverviewMode): string {
  if (!record || record.schemaVersion !== 2) return 'null'
  return canonicalize({
    ...(mode !== 'SUMMARY' ? { outlineMarkdown: record.outlineMarkdown } : {}),
    ...(mode !== 'OUTLINE' ? { summaryMarkdown: record.summaryMarkdown } : {}),
  })
}

function outboxFromRow(row: OutboxRow): OverviewOutboxRecord {
  const intent = parse<OverviewOutboxRecord>(row.intent_json)
  if (!intent || intent.clientWriteId !== row.client_write_id || intent.scopeType !== row.scope_type
    || intent.scopeId !== row.scope_id || intent.revisionKey !== row.revision_key
    || intent.state !== row.state || intent.errorCode !== row.error_code) throw new Error('OVERVIEW_OUTBOX_CORRUPT')
  intent.requestBody = parse<OverviewResultCommand>(row.request_json)
  return intent
}

export async function computeSubjectInputFingerprint(files: FileFingerprintInput[]): Promise<string> {
  return computeSubjectInputFingerprintSync(files)
}

function fromRow(row: Row): OverviewCacheRecord | null {
  if (row.schema_version !== 2) throw new Error('OVERVIEW_CACHE_CORRUPT')
  return {
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    revisionKey: row.revision_key,
    schemaVersion: 2,
    title: row.title,
    outlineMarkdown: row.outline_markdown ?? null,
    summaryMarkdown: row.summary_markdown ?? null,
    outlineGeneratedAt: row.outline_generated_at,
    summaryGeneratedAt: row.summary_generated_at,
    inputFingerprint: row.input_fingerprint,
    status: row.status,
    errorCode: row.error_code,
    errorDetail: row.error_detail,
    updatedAt: row.updated_at,
  }
}

export class CoreOverviewRepository {
  readonly userId: string
  readonly serverDeviceId: string
  private readonly sql: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private readonly onIntentCreated?: (detail: OverviewIntentCreatedDetail) => void
  private readonly onCacheUpdated?: (detail: OverviewCacheUpdatedDetail) => void
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: OverviewRepositoryOptions) {
    if (!userId.trim() || !serverDeviceId.trim()) throw new Error('OVERVIEW_SCOPE_INVALID')
    if (!options?.sql) throw new Error('OverviewRepository requires sql')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.now = options.now ?? (() => new Date().toISOString())
    this.onIntentCreated = options.onIntentCreated
    this.onCacheUpdated = options.onCacheUpdated
  }

  private emitIntentCreated(record: OverviewCacheRecord): void {
    this.onIntentCreated?.({
      userId: this.userId,
      serverDeviceId: this.serverDeviceId,
      scopeType: record.scopeType,
      scopeId: record.scopeId,
    })
  }

  private emitCacheUpdated(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    removed?: true,
  ): void {
    this.onCacheUpdated?.({
      userId: this.userId,
      serverDeviceId: this.serverDeviceId,
      scopeType,
      scopeId,
      revisionKey,
      ...(removed ? { removed: true } : {}),
    })
  }

  captureScopeFenceToken(scopeType: OverviewScopeType, scopeId: string): OverviewScopeFenceToken {
    const id = requireValue(scopeId, 'OVERVIEW_SCOPE_INVALID')
    const current = currentScopeLifecycle(this.userId, this.serverDeviceId, scopeType, id)
    return { userId: this.userId, serverDeviceId: this.serverDeviceId, scopeType, scopeId: id, generation: current.generation }
  }

  beginScopeDeletion(scopeType: OverviewScopeType, scopeId: string): OverviewScopeDeletionTicket {
    return beginOverviewScopeDeletion(this.userId, this.serverDeviceId, scopeType, scopeId)
  }

  completeScopeDeletion(ticket: OverviewScopeDeletionTicket): void {
    completeOverviewScopeDeletion(ticket)
  }

  cancelScopeDeletion(ticket: OverviewScopeDeletionTicket): boolean {
    return cancelOverviewScopeDeletion(ticket)
  }

  reactivateRestoredScope(scopeType: OverviewScopeType, scopeId: string): boolean {
    return reactivateRestoredOverviewScope(this.userId, this.serverDeviceId, scopeType, scopeId)
  }

  isScopeFenceTokenCurrent(token: OverviewScopeFenceToken): boolean {
    return token.userId === this.userId && token.serverDeviceId === this.serverDeviceId && tokenAllowsScopeWrite(token)
  }

  private captureAndValidateToken(
    scopeType: OverviewScopeType,
    scopeId: string,
    expected?: OverviewScopeFenceToken,
  ): OverviewScopeFenceToken {
    const token = this.captureScopeFenceToken(scopeType, scopeId)
    if (!tokenAllowsScopeWrite(token)) throw SCOPE_FENCE_REJECTED
    if (expected && (expected.userId !== token.userId || expected.serverDeviceId !== token.serverDeviceId
      || expected.scopeType !== token.scopeType || expected.scopeId !== token.scopeId || expected.generation !== token.generation)) {
      throw SCOPE_FENCE_REJECTED
    }
    return token
  }

  private async ensureSql(): Promise<void> {
    if (!this.sqlReady) {
      this.sqlReady = (this.schemaReady ?? createStructuredLocalSchema(this.sql)).then(() => undefined)
    }
    await this.sqlReady
  }

  private async get(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    database?: LocalSqlDatabase,
  ): Promise<OverviewCacheRecord | null> {
    if (!database) await this.ensureSql()
    const rows = await (database ?? this.sql).select<Row>(`SELECT scope_type,scope_id,revision_key,schema_version,title,
      outline_markdown,summary_markdown,outline_generated_at,summary_generated_at,
      input_fingerprint,status,error_code,error_detail,updated_at
      FROM ai_overview_cache WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4 AND revision_key=$5`,
    [this.userId, this.serverDeviceId, scopeType, scopeId, revisionKey])
    return rows[0] ? fromRow(rows[0]) : null
  }

  private async getLatest(scopeType: 'FILE' | 'SUBJECT', scopeId: string, database?: LocalSqlDatabase): Promise<OverviewCacheRecord | null> {
    if (!database) await this.ensureSql()
    const rows = await (database ?? this.sql).select<Row>(`SELECT scope_type,scope_id,revision_key,schema_version,title,
      outline_markdown,summary_markdown,outline_generated_at,summary_generated_at,
      input_fingerprint,status,error_code,error_detail,updated_at
      FROM ai_overview_cache WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4
      ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
    [this.userId, this.serverDeviceId, scopeType, scopeId])
    return rows[0] ? fromRow(rows[0]) : null
  }

  private serializeWrite<T>(operation: () => Promise<T>): Promise<T> {
    const previous = sqlWriteQueues.get(this.sql) ?? Promise.resolve()
    const result = previous.then(operation, operation)
    const settled = result.then(() => undefined, () => undefined)
    sqlWriteQueues.set(this.sql, settled)
    return result
  }

  private async transaction<T>(operation: (database: LocalSqlDatabase) => Promise<T>): Promise<T> {
    await this.ensureSql()
    if (this.sql.transaction) return this.sql.transaction(database => operation(database))
    await this.sql.execute('BEGIN IMMEDIATE')
    try {
      const result = await operation(this.sql)
      await this.sql.execute('COMMIT')
      return result
    } catch (error) {
      await this.sql.execute('ROLLBACK').catch(() => undefined)
      throw error
    }
  }

  private merge(
    current: OverviewCacheRecord | null,
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    mode: OverviewMode,
    response: OverviewResponse,
    inputFingerprint: string | null,
  ): OverviewCacheRecord {
    const now = this.now()
    const replaceOutline = mode !== 'SUMMARY'
    const replaceSummary = mode !== 'OUTLINE'
    if (replaceOutline && (response.outlineMarkdown == null || response.outlineMarkdown.trim().length === 0)) throw new Error('OVERVIEW_OUTLINE_MISSING')
    if (replaceSummary && (response.summaryMarkdown == null || response.summaryMarkdown.trim().length === 0)) throw new Error('OVERVIEW_SUMMARY_MISSING')
    return {
      scopeType,
      scopeId,
      revisionKey,
      schemaVersion: 2,
      title: response.title,
      outlineMarkdown: replaceOutline ? response.outlineMarkdown : current?.outlineMarkdown ?? null,
      summaryMarkdown: replaceSummary ? response.summaryMarkdown : current?.summaryMarkdown ?? null,
      outlineGeneratedAt: replaceOutline ? now : current?.outlineGeneratedAt ?? null,
      summaryGeneratedAt: replaceSummary ? now : current?.summaryGeneratedAt ?? null,
      inputFingerprint: inputFingerprint ?? current?.inputFingerprint ?? null,
      status: 'READY',
      errorCode: null,
      errorDetail: null,
      updatedAt: now,
    }
  }

  private async persist(record: OverviewCacheRecord, database?: LocalSqlDatabase): Promise<void> {
    if (!database) await this.ensureSql()
    await (database ?? this.sql).execute(`INSERT INTO ai_overview_cache
      (user_id,device_id,scope_type,scope_id,revision_key,schema_version,title,
       outline_markdown,summary_markdown,outline_generated_at,summary_generated_at,
       input_fingerprint,status,error_code,error_detail,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT(user_id,device_id,scope_type,scope_id,revision_key) DO UPDATE SET
      schema_version=excluded.schema_version,title=excluded.title,
      outline_markdown=excluded.outline_markdown,summary_markdown=excluded.summary_markdown,
      outline_generated_at=excluded.outline_generated_at,
      summary_generated_at=excluded.summary_generated_at,input_fingerprint=excluded.input_fingerprint,
      status=excluded.status,error_code=excluded.error_code,error_detail=excluded.error_detail,updated_at=excluded.updated_at`,
    [this.userId, this.serverDeviceId, record.scopeType, record.scopeId, record.revisionKey, 2, record.title,
      record.outlineMarkdown, record.summaryMarkdown, record.outlineGeneratedAt, record.summaryGeneratedAt,
      record.inputFingerprint, record.status, record.errorCode, record.errorDetail, record.updatedAt])
  }

  private makeIntent(record: OverviewCacheRecord, mode: OverviewMode, origin: OverviewOutboxRecord['origin']): OverviewOutboxRecord {
    const now = this.now()
    return {
      clientWriteId: newWriteId(),
      scopeType: record.scopeType,
      scopeId: record.scopeId,
      revisionKey: record.revisionKey,
      mode,
      origin,
      result: {
        schemaVersion: 2,
        title: record.title,
        outlineMarkdown: record.outlineMarkdown,
        summaryMarkdown: record.summaryMarkdown,
      },
      inputFingerprint: record.inputFingerprint,
      outlineGeneratedAt: record.outlineGeneratedAt,
      summaryGeneratedAt: record.summaryGeneratedAt,
      state: 'PREPARED',
      requestBody: null,
      errorCode: null,
      createdAt: now,
      updatedAt: now,
    }
  }

  private makeGenerationConflictIntent(
    record: OverviewCacheRecord,
    mode: OverviewMode,
    response: OverviewResponse,
    generationBaseline: string,
    inputFingerprint: string | null,
  ): OverviewOutboxRecord {
    const intent = this.makeIntent(record, mode, 'LOCAL_WRITE')
    intent.result = {
      schemaVersion: 2,
      title: response.title,
      outlineMarkdown: mode === 'SUMMARY' ? null : response.outlineMarkdown,
      summaryMarkdown: mode === 'OUTLINE' ? null : response.summaryMarkdown,
    }
    intent.inputFingerprint = inputFingerprint
    intent.generationBaseline = generationBaseline
    intent.state = 'CONFLICT'
    intent.errorCode = GENERATION_EDIT_CONFLICT
    return intent
  }

  private async insertOutbox(intent: OverviewOutboxRecord, database?: LocalSqlDatabase): Promise<void> {
    if (!database) await this.ensureSql()
    await (database ?? this.sql).execute(`INSERT INTO overview_sync_outbox
      (user_id,device_id,client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [this.userId, this.serverDeviceId, intent.clientWriteId, intent.scopeType, intent.scopeId, intent.revisionKey, intent.state,
      JSON.stringify(intent), null, intent.errorCode, intent.createdAt, intent.updatedAt])
  }

  private async persistSuccessful(
    record: OverviewCacheRecord,
    mode: OverviewMode,
    database?: LocalSqlDatabase,
    isStillCurrent?: () => boolean,
  ): Promise<boolean> {
    const complete = isComplete(record)
    assertSaveCurrent(isStillCurrent)
    await this.persist(record, database)
    assertSaveCurrent(isStillCurrent)
    if (!complete) return false
    const existing = await this.getOutboxForScope(record.scopeType, record.scopeId, record.revisionKey, database)
    assertSaveCurrent(isStillCurrent)
    const requiresConflictResolution = existing.some(
      item => item.state === 'CONFLICT'
        && !isGenerationEditConflict(item)
        && item.errorCode !== 'OVERVIEW_INPUT_CHANGED',
    )
    await this.staleSupersededIntents(record.scopeType, record.scopeId, record.revisionKey, database)
    assertSaveCurrent(isStillCurrent)
    const next = this.makeIntent(record, mode, 'LOCAL_WRITE')
    if (requiresConflictResolution) {
      next.state = 'CONFLICT'
      next.errorCode = 'OVERVIEW_CONFLICT_REQUIRES_RESOLUTION'
    }
    await this.insertOutbox(next, database)
    assertSaveCurrent(isStillCurrent)
    return true
  }

  private async staleSupersededIntents(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    database?: LocalSqlDatabase,
  ): Promise<void> {
    const intents = await this.getOutboxForScope(scopeType, scopeId, revisionKey, database)
    for (const item of intents) if (!isGenerationEditConflict(item) && (item.state === 'CONFLICT' || item.state === 'ERROR')) {
      const next = {
        ...item,
        state: 'STALE' as const,
        errorCode: item.state === 'CONFLICT' ? 'OVERVIEW_CONFLICT_SUPERSEDED' : 'OVERVIEW_ERROR_SUPERSEDED',
        updatedAt: this.now(),
      }
      await (database ?? this.sql).execute(`UPDATE overview_sync_outbox SET state=$1,intent_json=$2,error_code=$3,updated_at=$4
        WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7`,
      [next.state, JSON.stringify(next), next.errorCode, next.updatedAt, this.userId, this.serverDeviceId, item.clientWriteId])
    }
  }

  private async getOutboxForScope(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    database?: LocalSqlDatabase,
  ): Promise<OverviewOutboxRecord[]> {
    if (!database) await this.ensureSql()
    const rows = await (database ?? this.sql).select<OutboxRow>(`SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
      FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4 AND revision_key=$5
      ORDER BY created_at ASC, rowid ASC`, [this.userId, this.serverDeviceId, scopeType, scopeId, revisionKey])
    return rows.map(outboxFromRow)
  }

  private attachSyncStatus(
    record: OverviewCacheRecord,
    intents: OverviewOutboxRecord[],
    syncState: OverviewSyncState | null,
  ): OverviewCacheRecord {
    const active = intents.filter(item => item.state !== 'STALE' && !isGenerationEditConflict(item))
    let syncStatus: OverviewCacheRecord['syncStatus'] = syncState ? 'SYNCED' : 'LOCAL'
    let syncError: string | null = null
    const error = active.find(item => item.state === 'ERROR')
    const conflict = active.find(item => item.state === 'CONFLICT')
    if (conflict) { syncStatus = 'CONFLICT'; syncError = conflict.errorCode }
    else if (error) { syncStatus = 'ERROR'; syncError = error.errorCode }
    else if (active.some(item => item.state === 'PENDING' || item.state === 'INFLIGHT' || item.state === 'PREPARED')) syncStatus = 'PENDING'
    const generationConflicts = intents.filter(isGenerationEditConflict).map(item => ({
      clientWriteId: item.clientWriteId,
      mode: item.mode,
      result: item.result,
    }))
    return {
      ...record,
      syncStatus,
      syncError,
      ...(generationConflicts.length ? { generationConflicts } : {}),
    }
  }

  private async hydrateSyncStatus(record: OverviewCacheRecord, database?: LocalSqlDatabase): Promise<OverviewCacheRecord> {
    const [intents, syncState] = await Promise.all([
      this.getOutboxForScope(record.scopeType, record.scopeId, record.revisionKey, database),
      this.getOverviewSyncState(record.scopeType, record.scopeId, record.revisionKey, database),
    ])
    return this.attachSyncStatus(record, intents, syncState)
  }

  async listCachedOverviews(scopeType?: 'FILE' | 'SUBJECT'): Promise<OverviewCacheRecord[]> {
    await this.ensureSql()
    const params = scopeType ? [this.userId, this.serverDeviceId, scopeType] : [this.userId, this.serverDeviceId]
    const scopeClause = scopeType ? 'AND scope_type=$3' : ''
    const [cacheRows, outboxRows, stateRows] = await Promise.all([
      this.sql.select<Row>(`SELECT scope_type,scope_id,revision_key,schema_version,title,
        outline_markdown,summary_markdown,outline_generated_at,summary_generated_at,
        input_fingerprint,status,error_code,error_detail,updated_at
        FROM ai_overview_cache WHERE user_id=$1 AND device_id=$2 ${scopeClause}`, params),
      this.sql.select<OutboxRow>(`SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
        FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 ${scopeClause}
        ORDER BY created_at ASC, rowid ASC`, params),
      this.sql.select<StateRow & { scope_type: 'FILE' | 'SUBJECT'; scope_id: string; revision_key: string }>(
        `SELECT scope_type,scope_id,revision_key,state_json
        FROM overview_sync_states WHERE user_id=$1 AND device_id=$2 ${scopeClause}`, params),
    ])

    const records = cacheRows.map(fromRow).filter((r): r is OverviewCacheRecord => r !== null)
    if (records.length === 0) return []

    const outboxByKey = new Map<string, OverviewOutboxRecord[]>()
    for (const row of outboxRows) {
      const intent = outboxFromRow(row)
      const key = `${row.scope_type}\0${row.scope_id}\0${row.revision_key}`
      const list = outboxByKey.get(key)
      if (list) list.push(intent)
      else outboxByKey.set(key, [intent])
    }

    const stateByKey = new Map<string, OverviewSyncState>()
    for (const row of stateRows) {
      const state = parse<OverviewSyncState>(row.state_json)
      if (state) stateByKey.set(`${row.scope_type}\0${row.scope_id}\0${row.revision_key}`, state)
    }

    return records.map((record) => {
      const key = `${record.scopeType}\0${record.scopeId}\0${record.revisionKey}`
      return this.attachSyncStatus(record, outboxByKey.get(key) ?? [], stateByKey.get(key) ?? null)
    })
  }

  async listOverviewOutbox(): Promise<OverviewOutboxRecord[]> {
    await this.ensureSql()
    const rows = await this.sql.select<OutboxRow>(`SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
      FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 ORDER BY created_at ASC, rowid ASC`, [this.userId, this.serverDeviceId])
    return rows.map(outboxFromRow)
  }

  async getOverviewSyncState(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    database?: LocalSqlDatabase,
  ): Promise<OverviewSyncState | null> {
    if (!database) await this.ensureSql()
    const rows = await (database ?? this.sql).select<StateRow>(`SELECT state_json FROM overview_sync_states
      WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4 AND revision_key=$5`,
    [this.userId, this.serverDeviceId, scopeType, scopeId, revisionKey])
    return rows[0] ? parse<OverviewSyncState>(rows[0].state_json) : null
  }

  async clearOverviewSyncState(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    expectedToken?: OverviewScopeFenceToken,
  ): Promise<boolean> {
    try {
      const token = this.captureAndValidateToken(scopeType, scopeId, expectedToken)
      return await this.serializeWrite(async () => {
        if (!this.isScopeFenceTokenCurrent(token)) return false
        return this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          await database.execute(`DELETE FROM overview_sync_states WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4 AND revision_key=$5`,
            [this.userId, this.serverDeviceId, scopeType, scopeId, revisionKey])
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return true
        })
      })
    } catch (error) {
      if (error === SCOPE_FENCE_REJECTED) return false
      throw error
    }
  }

  async enqueueLocalCacheSeed(record: OverviewCacheRecord): Promise<OverviewOutboxRecord | null> {
    if (!isComplete(record)) return null
    const token = this.captureScopeFenceToken(record.scopeType, record.scopeId)
    return this.serializeWrite(async () => {
      if (!this.isScopeFenceTokenCurrent(token)) return null
      try {
        return await this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const queued = await this.getOutboxForScope(record.scopeType, record.scopeId, record.revisionKey, database)
          const syncable = queued.filter(item => item.state !== 'STALE' && !isGenerationEditConflict(item))
          if (syncable.length) return syncable[0]
          const intent = this.makeIntent(record, 'ALL', 'LOCAL_CACHE_SEED')
          await this.insertOutbox(intent, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return intent
        })
      } catch (error) {
        if (error === SCOPE_FENCE_REJECTED) return null
        throw error
      }
    })
  }

  async materializeOverviewIntent(clientWriteId: string, requestBody: OverviewResultCommand): Promise<OverviewOutboxRecord | null> {
    return this.serializeWrite(() => this.transaction(async database => {
      const rows = await database.select<OutboxRow>(`SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
        FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 AND client_write_id=$3`, [this.userId, this.serverDeviceId, clientWriteId])
      const current = rows[0] ? outboxFromRow(rows[0]) : null
      if (!current || current.state !== 'PREPARED' || current.requestBody !== null) return current ? clone(current) : null
      const token = this.captureScopeFenceToken(current.scopeType, current.scopeId)
      if (!this.isScopeFenceTokenCurrent(token)) return null
      const next: OverviewOutboxRecord = { ...current, state: 'PENDING', requestBody: clone(requestBody), errorCode: null, updatedAt: this.now() }
      await database.execute(`UPDATE overview_sync_outbox SET state=$1,intent_json=$2,request_json=$3,error_code=NULL,updated_at=$4
        WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7 AND state='PREPARED' AND request_json IS NULL`,
      [next.state, JSON.stringify(next), JSON.stringify(requestBody), next.updatedAt, this.userId, this.serverDeviceId, clientWriteId])
      if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
      return next
    }).catch(error => { if (error === SCOPE_FENCE_REJECTED) return null; throw error }))
  }

  async setOverviewIntentState(clientWriteId: string, nextState: OverviewOutboxRecord['state'], errorCode: string | null = null): Promise<void> {
    let updatedScope: { scopeType: 'FILE' | 'SUBJECT'; scopeId: string; revisionKey: string } | null = null
    await this.serializeWrite(async () => {
      try {
        await this.transaction(async database => {
          const rows = await database.select<OutboxRow>(`SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
            FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 AND client_write_id=$3`, [this.userId, this.serverDeviceId, clientWriteId])
          const current = rows[0] ? outboxFromRow(rows[0]) : null
          if (!current) return
          const token = this.captureScopeFenceToken(current.scopeType, current.scopeId)
          if (!this.isScopeFenceTokenCurrent(token)) return
          const next = { ...current, state: nextState, errorCode, updatedAt: this.now() }
          await database.execute(`UPDATE overview_sync_outbox SET state=$1,intent_json=$2,error_code=$3,updated_at=$4
            WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7`,
          [next.state, JSON.stringify(next), errorCode, next.updatedAt, this.userId, this.serverDeviceId, clientWriteId])
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          updatedScope = { scopeType: current.scopeType, scopeId: current.scopeId, revisionKey: current.revisionKey }
        })
      } catch (error) {
        if (error !== SCOPE_FENCE_REJECTED) throw error
      }
    })
    if (updatedScope && (nextState === 'CONFLICT' || nextState === 'ERROR' || nextState === 'STALE')) {
      const target = updatedScope as { scopeType: 'FILE' | 'SUBJECT'; scopeId: string; revisionKey: string }
      this.emitCacheUpdated(target.scopeType, target.scopeId, target.revisionKey)
    }
  }

  async installRemoteOverview(
    record: OverviewCacheRecord,
    remoteState: OverviewSyncState,
    discardLocalCacheSeed = false,
    expectedToken?: OverviewScopeFenceToken,
  ): Promise<boolean> {
    try {
      const token = this.captureAndValidateToken(record.scopeType, record.scopeId, expectedToken)
      const installed = await this.serializeWrite(async () => {
        if (!this.isScopeFenceTokenCurrent(token)) return false
        return this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const intents = await this.getOutboxForScope(remoteState.scopeType, remoteState.scopeId, remoteState.revisionKey, database)
          const keepCandidate = intents.some(item => item.origin === 'LOCAL_WRITE' && item.state !== 'STALE')
          if (discardLocalCacheSeed) {
            const seeds = intents.filter(item => item.origin === 'LOCAL_CACHE_SEED')
            for (const seed of seeds) await this.removeIntent(seed.clientWriteId, database)
          }
          await this.saveSyncState(remoteState, database)
          if (!keepCandidate) await this.persist(record, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return true
        })
      })
      if (installed) this.emitCacheUpdated(record.scopeType, record.scopeId, record.revisionKey)
      return installed
    } catch (error) {
      if (error === SCOPE_FENCE_REJECTED) return false
      throw error
    }
  }

  private async removeIntent(clientWriteId: string, database?: LocalSqlDatabase): Promise<void> {
    if (!database) await this.ensureSql()
    await (database ?? this.sql).execute('DELETE FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 AND client_write_id=$3',
      [this.userId, this.serverDeviceId, clientWriteId])
  }

  async completeOverviewIntent(
    clientWriteId: string,
    record: OverviewCacheRecord,
    remoteState: OverviewSyncState,
    expectedToken?: OverviewScopeFenceToken,
  ): Promise<boolean> {
    try {
      const token = this.captureAndValidateToken(record.scopeType, record.scopeId, expectedToken)
      const completed = await this.serializeWrite(async () => {
        if (!this.isScopeFenceTokenCurrent(token)) return false
        return this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const intents = await this.getOutboxForScope(remoteState.scopeType, remoteState.scopeId, remoteState.revisionKey, database)
          const target = intents.find(item => item.clientWriteId === clientWriteId)
          if (!target || target.state === 'STALE' || target.scopeType !== record.scopeType
            || target.scopeId !== record.scopeId || target.revisionKey !== record.revisionKey) return false
          await this.removeIntent(clientWriteId, database)
          await this.saveSyncState(remoteState, database)
          const remainder = await this.getOutboxForScope(record.scopeType, record.scopeId, record.revisionKey, database)
          if (!remainder.some(item => item.state !== 'STALE')) await this.persist(record, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return true
        })
      })
      if (completed) this.emitCacheUpdated(record.scopeType, record.scopeId, record.revisionKey)
      return completed
    } catch (error) {
      if (error === SCOPE_FENCE_REJECTED) return false
      throw error
    }
  }

  async retryOverviewConflictLocally(scopeType: 'FILE' | 'SUBJECT', scopeId: string, revisionKey: string): Promise<OverviewOutboxRecord | null> {
    const token = this.captureScopeFenceToken(scopeType, scopeId)
    return this.serializeWrite(async () => {
      if (!this.isScopeFenceTokenCurrent(token)) return null
      try {
        return await this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const record = await this.get(scopeType, scopeId, revisionKey, database)
          if (!record || !isComplete(record)) return null
          const intents = await this.getOutboxForScope(scopeType, scopeId, revisionKey, database)
          if (!intents.some(item => item.state === 'CONFLICT' && !isGenerationEditConflict(item))) return null
          await this.staleSupersededIntents(scopeType, scopeId, revisionKey, database)
          const next = this.makeIntent(record, 'ALL', 'LOCAL_WRITE')
          await this.insertOutbox(next, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return next
        })
      } catch (error) {
        if (error === SCOPE_FENCE_REJECTED) return null
        throw error
      }
    })
  }

  async resolveGenerationEditConflict(
    clientWriteId: string,
    choice: 'KEEP_LOCAL' | 'USE_AI',
    isStillCurrent?: () => boolean,
    validateInputs?: (database?: LocalSqlDatabase) => Promise<boolean>,
  ): Promise<GenerationEditConflictResolution> {
    const all = await this.listOverviewOutbox()
    const candidate = all.find(item => item.clientWriteId === clientWriteId && item.state === 'CONFLICT' && isGenerationEditConflict(item))
    if (!candidate) throw new Error('OVERVIEW_GENERATION_CONFLICT_MISSING')
    if (validateInputs && !await validateInputs()) throw new Error('OVERVIEW_INPUT_CHANGED')
    const token = this.captureScopeFenceToken(candidate.scopeType, candidate.scopeId)
    let result: GenerationEditConflictResolution = { status: 'KEPT' }
    let intentRecord: OverviewCacheRecord | null = null
    await this.serializeWrite(() => this.transaction(async database => {
      assertSaveCurrent(isStillCurrent)
      if (!this.isScopeFenceTokenCurrent(token)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      const currentIntents = await this.getOutboxForScope(candidate.scopeType, candidate.scopeId, candidate.revisionKey, database)
      const exact = currentIntents.find(item => item.clientWriteId === clientWriteId && item.state === 'CONFLICT' && isGenerationEditConflict(item))
      if (!exact) throw new Error('OVERVIEW_GENERATION_CONFLICT_MISSING')
      const current = await this.get(candidate.scopeType, candidate.scopeId, candidate.revisionKey, database)
      if (!current) throw new Error('OVERVIEW_SCOPE_CHANGED')
      const updateExact = async (next: OverviewOutboxRecord) => {
        await database.execute(`UPDATE overview_sync_outbox SET state=$1,intent_json=$2,error_code=$3,updated_at=$4
          WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7`,
        [next.state, JSON.stringify(next), next.errorCode, next.updatedAt, this.userId, this.serverDeviceId, clientWriteId])
      }
      if (choice === 'KEEP_LOCAL') {
        await updateExact({ ...exact, state: 'STALE', errorCode: 'OVERVIEW_GENERATION_EDIT_CONFLICT_DISMISSED', updatedAt: this.now() })
        result = { status: 'KEPT' }
      } else {
        const currentBaseline = editablePartBaseline(current, exact.mode)
        if (currentBaseline !== exact.generationBaseline) {
          const refreshed = { ...exact, generationBaseline: currentBaseline, updatedAt: this.now() }
          await updateExact(refreshed)
          result = { status: 'CHANGED', generationConflicts: [{ clientWriteId, mode: refreshed.mode, result: refreshed.result }] }
        } else {
          assertSaveCurrent(isStillCurrent)
          if (validateInputs && !await validateInputs(database)) throw new Error('OVERVIEW_INPUT_CHANGED')
          const next = this.merge(current, candidate.scopeType, candidate.scopeId, candidate.revisionKey, exact.mode, exact.result,
            exact.inputFingerprint)
          const created = await this.persistSuccessful(next, exact.mode, database, isStillCurrent)
          assertSaveCurrent(isStillCurrent)
          await updateExact({ ...exact, state: 'STALE', errorCode: 'OVERVIEW_GENERATION_EDIT_CONFLICT_APPLIED', updatedAt: this.now() })
          if (created) intentRecord = next
          result = { status: 'APPLIED' }
        }
      }
      if (!this.isScopeFenceTokenCurrent(token)) throw new Error('OVERVIEW_SCOPE_CHANGED')
    }))
    if (result.status !== 'CHANGED') {
      this.emitCacheUpdated(candidate.scopeType, candidate.scopeId, candidate.revisionKey)
    }
    if (intentRecord) this.emitIntentCreated(intentRecord)
    return result
  }

  async useRemoteOverview(
    record: OverviewCacheRecord,
    remoteState: OverviewSyncState,
    expectedToken?: OverviewScopeFenceToken,
  ): Promise<boolean> {
    try {
      const token = this.captureAndValidateToken(record.scopeType, record.scopeId, expectedToken)
      const applied = await this.serializeWrite(async () => {
        if (!this.isScopeFenceTokenCurrent(token)) return false
        return this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const intents = await this.getOutboxForScope(remoteState.scopeType, remoteState.scopeId, remoteState.revisionKey, database)
          for (const item of intents) if (item.state !== 'STALE' && !isGenerationEditConflict(item)) {
            const next = { ...item, state: 'STALE' as const, errorCode: 'OVERVIEW_LOCAL_DISCARDED', updatedAt: this.now() }
            await database.execute(`UPDATE overview_sync_outbox SET state=$1,intent_json=$2,error_code=$3,updated_at=$4
              WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7`,
            [next.state, JSON.stringify(next), next.errorCode, next.updatedAt, this.userId, this.serverDeviceId, item.clientWriteId])
          }
          await this.saveSyncState(remoteState, database)
          await this.persist(record, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return true
        })
      })
      if (applied) this.emitCacheUpdated(record.scopeType, record.scopeId, record.revisionKey)
      return applied
    } catch (error) {
      if (error === SCOPE_FENCE_REJECTED) return false
      throw error
    }
  }

  async getFileOverview(sourceId: string, ingestionRevision: string, database?: LocalSqlDatabase): Promise<FileOverviewRecord | null> {
    requireValue(sourceId, 'OVERVIEW_SCOPE_INVALID')
    requireFileRevision(ingestionRevision)
    const record = await this.get('FILE', sourceId, ingestionRevision, database)
    return record ? { ...await this.hydrateSyncStatus(record, database), scopeType: 'FILE', sourceId, ingestionRevision } : null
  }

  async captureGenerationBaseline(scopeType: 'FILE' | 'SUBJECT', scopeId: string, revisionKey: string, mode: OverviewMode): Promise<string> {
    const record = await this.get(scopeType, scopeId, revisionKey)
    return editablePartBaseline(record, mode)
  }

  async getLatestFileOverview(sourceId: string): Promise<FileOverviewRecord | null> {
    requireValue(sourceId, 'OVERVIEW_SCOPE_INVALID')
    const record = await this.getLatest('FILE', sourceId)
    return record ? { ...await this.hydrateSyncStatus(record), scopeType: 'FILE', sourceId, ingestionRevision: record.revisionKey } : null
  }

  async saveFileOverviewPart(input: SaveFileOverviewPartInput): Promise<FileOverviewRecord> {
    requireValue(input.sourceId, 'OVERVIEW_SCOPE_INVALID')
    requireFileRevision(input.ingestionRevision)
    const token = this.captureScopeFenceToken('FILE', input.sourceId)
    const saved = await this.serializeWrite(async () => {
      assertSaveCurrent(input.isStillCurrent)
      if (!this.isScopeFenceTokenCurrent(token)) throw new Error('OVERVIEW_SCOPE_DELETED')
      try {
        return await this.transaction(async database => {
          assertSaveCurrent(input.isStillCurrent)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const current = await this.get('FILE', input.sourceId, input.ingestionRevision, database)
          const next = this.merge(current, 'FILE', input.sourceId,
            input.ingestionRevision, input.mode, input.response, null)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          assertSaveCurrent(input.isStillCurrent)
          if (input.generationBaseline !== undefined && editablePartBaseline(current, input.mode) !== input.generationBaseline) {
            const conflict = this.makeGenerationConflictIntent(next, input.mode, input.response, editablePartBaseline(current, input.mode), null)
            await this.insertOutbox(conflict, database)
            return {
              record: {
                ...(current ?? next),
                generationConflicts: [{ clientWriteId: conflict.clientWriteId, mode: conflict.mode, result: conflict.result }],
                scopeType: 'FILE' as const,
                sourceId: input.sourceId,
                ingestionRevision: input.ingestionRevision,
              },
              intentCreated: false,
            }
          }
          const intentCreated = await this.persistSuccessful(next, input.mode, database, input.isStillCurrent)
          assertSaveCurrent(input.isStillCurrent)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return {
            record: {
              ...next,
              syncStatus: intentCreated ? 'PENDING' as const : undefined,
              scopeType: 'FILE' as const,
              sourceId: input.sourceId,
              ingestionRevision: input.ingestionRevision,
            },
            intentCreated,
          }
        })
      } catch (error) {
        if (error === SCOPE_FENCE_REJECTED) throw new Error('OVERVIEW_SCOPE_DELETED')
        throw error
      }
    })
    if (saved.intentCreated) this.emitIntentCreated(saved.record)
    this.emitCacheUpdated('FILE', input.sourceId, input.ingestionRevision)
    return saved.record
  }

  async getSubjectOverview(subjectId: string): Promise<SubjectOverviewRecord | null> {
    requireValue(subjectId, 'OVERVIEW_SCOPE_INVALID')
    const record = await this.get('SUBJECT', subjectId, SUBJECT_REVISION_KEY)
    return record ? { ...await this.hydrateSyncStatus(record), scopeType: 'SUBJECT', subjectId } : null
  }

  async saveSubjectOverviewPart(input: SaveSubjectOverviewPartInput): Promise<SubjectOverviewRecord> {
    requireValue(input.subjectId, 'OVERVIEW_SCOPE_INVALID')
    const token = this.captureScopeFenceToken('SUBJECT', input.subjectId)
    const saved = await this.serializeWrite(async () => {
      assertSaveCurrent(input.isStillCurrent)
      if (!this.isScopeFenceTokenCurrent(token)) throw new Error('OVERVIEW_SCOPE_DELETED')
      try {
        return await this.transaction(async database => {
          assertSaveCurrent(input.isStillCurrent)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const current = await this.get('SUBJECT', input.subjectId, SUBJECT_REVISION_KEY, database)
          const next = this.merge(current, 'SUBJECT', input.subjectId,
            SUBJECT_REVISION_KEY, input.mode, input.response, input.inputFingerprint)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          assertSaveCurrent(input.isStillCurrent)
          if (input.generationBaseline !== undefined && editablePartBaseline(current, input.mode) !== input.generationBaseline) {
            const conflict = this.makeGenerationConflictIntent(next, input.mode, input.response, editablePartBaseline(current, input.mode), input.inputFingerprint)
            await this.insertOutbox(conflict, database)
            return {
              record: {
                ...(current ?? next),
                generationConflicts: [{ clientWriteId: conflict.clientWriteId, mode: conflict.mode, result: conflict.result }],
                scopeType: 'SUBJECT' as const,
                subjectId: input.subjectId,
              },
              intentCreated: false,
            }
          }
          const intentCreated = await this.persistSuccessful(next, input.mode, database, input.isStillCurrent)
          assertSaveCurrent(input.isStillCurrent)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          return {
            record: {
              ...next,
              syncStatus: intentCreated ? 'PENDING' as const : undefined,
              scopeType: 'SUBJECT' as const,
              subjectId: input.subjectId,
            },
            intentCreated,
          }
        })
      } catch (error) {
        if (error === SCOPE_FENCE_REJECTED) throw new Error('OVERVIEW_SCOPE_DELETED')
        throw error
      }
    })
    if (saved.intentCreated) this.emitIntentCreated(saved.record)
    this.emitCacheUpdated('SUBJECT', input.subjectId, SUBJECT_REVISION_KEY)
    return saved.record
  }

  async markSubjectOverviewFailed(subjectId: string, _mode: OverviewMode, errorCode: string, errorDetail: string): Promise<void> {
    requireValue(subjectId, 'OVERVIEW_SCOPE_INVALID')
    await this.markFailed('SUBJECT', subjectId, SUBJECT_REVISION_KEY, errorCode, errorDetail)
  }

  async markFileOverviewFailed(sourceId: string, ingestionRevision: string, _mode: OverviewMode, errorCode: string, errorDetail: string): Promise<void> {
    requireValue(sourceId, 'OVERVIEW_SCOPE_INVALID')
    requireFileRevision(ingestionRevision)
    await this.markFailed('FILE', sourceId, ingestionRevision, errorCode, errorDetail)
  }

  private async markFailed(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    errorCode: string,
    errorDetail: string,
  ): Promise<void> {
    const token = this.captureScopeFenceToken(scopeType, scopeId)
    let committed = false
    await this.serializeWrite(async () => {
      if (!this.isScopeFenceTokenCurrent(token)) return
      try {
        await this.transaction(async database => {
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          const current = await this.get(scopeType, scopeId, revisionKey, database)
          const now = this.now()
          await this.persist(current
            ? { ...current, status: 'FAILED', errorCode: safeErrorCode(errorCode), errorDetail: safeErrorDetail(errorDetail), updatedAt: now }
            : {
                scopeType,
                scopeId,
                revisionKey,
                schemaVersion: 2,
                title: '',
                outlineMarkdown: null,
                summaryMarkdown: null,
                outlineGeneratedAt: null,
                summaryGeneratedAt: null,
                inputFingerprint: null,
                status: 'FAILED',
                errorCode: safeErrorCode(errorCode),
                errorDetail: safeErrorDetail(errorDetail),
                updatedAt: now,
              }, database)
          if (!this.isScopeFenceTokenCurrent(token)) throw SCOPE_FENCE_REJECTED
          committed = true
        })
      } catch (error) {
        if (error !== SCOPE_FENCE_REJECTED) throw error
      }
    })
    if (committed) this.emitCacheUpdated(scopeType, scopeId, revisionKey)
  }

  async saveOverviewSyncState(state: OverviewSyncState): Promise<void> {
    return this.saveSyncState(state)
  }

  private async saveSyncState(state: OverviewSyncState, database?: LocalSqlDatabase): Promise<void> {
    if (!database) await this.ensureSql()
    await (database ?? this.sql).execute(`INSERT INTO overview_sync_states
      (user_id,device_id,scope_type,scope_id,revision_key,state_json,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(user_id,device_id,scope_type,scope_id,revision_key) DO UPDATE SET
      state_json=excluded.state_json,updated_at=excluded.updated_at`,
    [this.userId, this.serverDeviceId, state.scopeType, state.scopeId, state.revisionKey, JSON.stringify(state), state.updatedAt])
  }

  async removeFileOverviews(sourceId: string): Promise<void> {
    requireValue(sourceId, 'OVERVIEW_SCOPE_INVALID')
    await this.serializeWrite(() => this.transaction(database => this.removeScope('FILE', sourceId, database)))
  }

  async removeSubjectOverview(subjectId: string): Promise<void> {
    requireValue(subjectId, 'OVERVIEW_SCOPE_INVALID')
    const token = this.captureScopeFenceToken('SUBJECT', subjectId)
    await this.serializeWrite(() => this.transaction(database => this.removeScope('SUBJECT', subjectId, database)))
    if (this.isScopeFenceTokenCurrent(token)) {
      this.emitCacheUpdated('SUBJECT', subjectId, SUBJECT_REVISION_KEY, true)
    }
  }

  private async removeScope(scopeType: 'FILE' | 'SUBJECT', scopeId: string, database?: LocalSqlDatabase): Promise<void> {
    if (!database) await this.ensureSql()
    const targetDb = database ?? this.sql
    await targetDb.execute('DELETE FROM ai_overview_cache WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4', [this.userId, this.serverDeviceId, scopeType, scopeId])
    await targetDb.execute('DELETE FROM overview_sync_states WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4', [this.userId, this.serverDeviceId, scopeType, scopeId])
    const rows = await targetDb.select<OutboxRow>(
      `SELECT client_write_id,scope_type,scope_id,revision_key,state,intent_json,request_json,error_code,created_at,updated_at
       FROM overview_sync_outbox WHERE user_id=$1 AND device_id=$2 AND scope_type=$3 AND scope_id=$4 AND state <> 'STALE'`,
      [this.userId, this.serverDeviceId, scopeType, scopeId],
    )
    for (const row of rows) {
      const next = { ...outboxFromRow(row), state: 'STALE' as const, errorCode: 'OVERVIEW_SCOPE_DELETED', updatedAt: this.now() }
      await targetDb.execute(
        `UPDATE overview_sync_outbox SET state=$1,intent_json=$2,error_code=$3,updated_at=$4
         WHERE user_id=$5 AND device_id=$6 AND client_write_id=$7`,
        [next.state, JSON.stringify(next), next.errorCode, next.updatedAt, this.userId, this.serverDeviceId, row.client_write_id],
      )
    }
  }
}
