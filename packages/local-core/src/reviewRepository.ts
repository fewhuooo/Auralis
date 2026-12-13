import { normalizeIsoTimestamp } from './contentHash.ts'
import { LOCAL_CORE_SCHEMA_VERSION } from './schema.ts'
import type {
  EffectiveReviewView,
  LifecycleAction,
  LifecycleHistoryCommandView,
  LifecycleRating,
  LifecycleStateView,
  LocalReviewCanonicalAnchor,
  LocalReviewIntent,
  LocalReviewIntentRow,
  LocalReviewPreparation,
  LocalReviewRecord,
  LocalReviewStateSummary,
  LocalSqlDatabase,
} from './types.ts'

export type {
  LocalReviewCanonicalAnchor,
  LocalReviewIntent,
  LocalReviewPreparation,
  LocalReviewRecord,
  LocalReviewStateSummary,
}

export function shouldSupersedeUnresolvedReviews(
  action: LifecycleAction,
  reviewId: string | null | undefined,
): boolean {
  if (action === 'LEARNING_COMPLETED' || action === 'REVIEW_SELECTED' || action === 'REVIEW_CORRECTED') {
    return true
  }
  return action === 'LEARNING_REOPENED' && !reviewId
}

export function supersedeUnresolvedEffectiveReviews(
  reviews: LocalReviewRecord['effectiveReviews'],
  excludeReviewId?: string | null,
  onlyIds?: ReadonlySet<string>,
): LocalReviewRecord['effectiveReviews'] {
  return reviews.map((item) =>
    item.effectiveRating == null
      && item.reviewId !== excludeReviewId
      && item.resolution !== 'SUPERSEDED'
      && (!onlyIds || onlyIds.has(item.reviewId))
      ? { ...item, resolution: 'SUPERSEDED' }
      : item,
  )
}

export interface ReviewKbResourceRow {
  version: number
  deleted_at: string | null
  payload: string
}

export interface ReviewSubjectResourceRow {
  version: number
  deleted_at: string | null
}

interface ReviewStateRow {
  user_id: string
  device_id: string
  knowledge_block_id: string
  subject_id: string
  local_revision: number
  server_knowledge_block_version: number
  content_hash: string
  state_version: number
  knowledge_block_version: number
  last_review_id: string | null
  pending_review_id: string | null
  pending_has_valid_selection: number
  due_at: string | null
  state_due_at: string | null
  interval_seconds: number
  next_review_stage: string | null
  stable_success_count: number
  last_practice_at: string | null
  mastered: number
  needs_learning: number
  state_content_hash: string | null
  canonical_version: number | null
  state_extra_json: string | null
  history_imported: number
  is_presence_marker: number
  has_state: number
  canonical_anchor_json: string | null
  state_updated_at: string | null
  updated_at: string
}

interface ReviewLifecycleReviewRow {
  user_id: string
  device_id: string
  knowledge_block_id: string
  review_id: string
  knowledge_block_version: number
  content_hash: string | null
  selected_rating: string | null
  selected_at: string
  effective_rating: string | null
  resolution: string | null
  scheduling_baseline_json: string | null
  resolved_at: string | null
  is_pending: number
  extra_json: string | null
  sort_order: number
}

interface ReviewLifecycleCommandRow {
  user_id: string
  device_id: string
  knowledge_block_id: string
  command_id: string
  client_command_id: string
  action: string
  occurred_at: string
  base_version: number
  knowledge_block_version: number
  review_id: string | null
  rating: string | null
  duration_seconds: number | null
  base_updated_at: string | null
  content_hash: string | null
  extra_json: string | null
  sort_order: number
}

function invalidLocalReviewData(detail: string): never {
  throw new Error(`LOCAL_REVIEW_STORE_CORRUPT: ${detail}`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isSafeVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
}

function validateState(value: unknown, knowledgeBlockId: string): void {
  if (value === null) return
  if (!isObject(value)
    || value.knowledgeBlockId !== knowledgeBlockId
    || !isSafeVersion(value.version)
    || !isSafeVersion(value.knowledgeBlockVersion)
    || !isInstant(value.dueAt)
    || typeof value.needsLearning !== 'boolean'
    || typeof value.mastered !== 'boolean'
    || !isSafeVersion(value.stableSuccessCount)
    || !(value.nextReviewStage === null || ['EARLY_RECALL', 'CROSS_DAY', 'FINAL_VERIFICATION'].includes(String(value.nextReviewStage)))
    || !(value.lastPracticeAt === null || isInstant(value.lastPracticeAt))
    || !(value.lastReviewId === null || (typeof value.lastReviewId === 'string' && value.lastReviewId.length > 0))
    || !(value.pendingReviewId === null || (typeof value.pendingReviewId === 'string' && value.pendingReviewId.length > 0))
    || !(value.contentHash === null || (typeof value.contentHash === 'string' && /^[a-f0-9]{64}$/i.test(value.contentHash)))) {
    invalidLocalReviewData(`invalid state for ${knowledgeBlockId}`)
  }
  if (value.canonicalVersion !== undefined && !isSafeVersion(value.canonicalVersion)) {
    invalidLocalReviewData(`invalid canonical version for ${knowledgeBlockId}`)
  }
}

const STATE_KNOWN_KEYS = new Set([
  'knowledgeBlockId',
  'version',
  'knowledgeBlockVersion',
  'dueAt',
  'needsLearning',
  'mastered',
  'stableSuccessCount',
  'nextReviewStage',
  'lastPracticeAt',
  'lastReviewId',
  'pendingReviewId',
  'contentHash',
  'canonicalVersion',
  'updatedAt',
])

const REVIEW_KNOWN_KEYS = new Set([
  'reviewId',
  'knowledgeBlockVersion',
  'contentHash',
  'selectedRating',
  'selectedAt',
  'effectiveRating',
  'resolution',
  'schedulingBaseline',
  'resolvedAt',
])

const COMMAND_KNOWN_KEYS = new Set([
  'commandId',
  'clientCommandId',
  'action',
  'occurredAt',
  'baseVersion',
  'knowledgeBlockVersion',
  'reviewId',
  'rating',
  'durationSeconds',
  'baseUpdatedAt',
  'contentHash',
])

function pickExtraJson(source: object, knownKeys: ReadonlySet<string>): string | null {
  const extra: Record<string, unknown> = {}
  let hasExtra = false
  for (const [key, value] of Object.entries(source)) {
    if (knownKeys.has(key) || value === undefined) continue
    extra[key] = value
    hasExtra = true
  }
  return hasExtra ? JSON.stringify(extra) : null
}

function parseExtraJson(raw: string | null, detail: string): Record<string, unknown> {
  if (raw === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    invalidLocalReviewData(detail)
  }
  if (!isObject(parsed)) invalidLocalReviewData(detail)
  return parsed
}

interface RawTimestampRecord {
  lastPracticeAt?: string
  updatedAt?: string
  recordUpdatedAt?: string
  selectedAt?: string
  resolvedAt?: string
  occurredAt?: string
  baseUpdatedAt?: string
}

function normalizeTimestampForSql(value: string | null | undefined): { normalized: string | null; rawIfDifferent?: string } {
  if (value == null) return { normalized: null }
  const normalized = normalizeIsoTimestamp(value) ?? value
  return normalized !== value ? { normalized, rawIfDifferent: value } : { normalized }
}

function takeRawTimestamps(extra: Record<string, unknown>): RawTimestampRecord {
  const raw = isObject(extra.__rawTimestamps) ? (extra.__rawTimestamps as RawTimestampRecord) : {}
  delete extra.__rawTimestamps
  return raw
}

function mapStateFromRow(row: ReviewStateRow): LifecycleStateView | null {
  if (Number(row.has_state) === 0) return null
  const extra = parseExtraJson(row.state_extra_json, `invalid state extra payload for ${row.knowledge_block_id}`)
  const rawTimestamps = takeRawTimestamps(extra)
  const candidate: Record<string, unknown> = {
    ...extra,
    knowledgeBlockId: row.knowledge_block_id,
    version: Number(row.state_version),
    knowledgeBlockVersion: Number(row.knowledge_block_version),
    dueAt: row.state_due_at ?? row.due_at,
    needsLearning: row.needs_learning === 1,
    mastered: row.mastered === 1,
    stableSuccessCount: Number(row.stable_success_count),
    nextReviewStage: row.next_review_stage ?? null,
    lastPracticeAt: rawTimestamps.lastPracticeAt ?? row.last_practice_at ?? null,
    lastReviewId: row.last_review_id ?? null,
    pendingReviewId: row.pending_review_id ?? null,
    contentHash: row.state_content_hash ?? null,
    ...((rawTimestamps.updatedAt ?? row.state_updated_at) !== null ? { updatedAt: rawTimestamps.updatedAt ?? row.state_updated_at } : {}),
    ...(row.canonical_version != null ? { canonicalVersion: Number(row.canonical_version) } : {}),
  }
  validateState(candidate, row.knowledge_block_id)
  return candidate as unknown as LifecycleStateView
}

function mapCanonicalAnchorFromRow(row: ReviewStateRow): LocalReviewCanonicalAnchor | null {
  if (row.canonical_anchor_json === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(row.canonical_anchor_json)
  } catch {
    invalidLocalReviewData(`invalid canonical anchor JSON for ${row.knowledge_block_id}`)
  }
  validateCanonicalAnchor(parsed, row.knowledge_block_id)
  return parsed as LocalReviewCanonicalAnchor
}

function mapReviewFromRow(row: ReviewLifecycleReviewRow): EffectiveReviewView {
  if (typeof row.review_id !== 'string' || !row.review_id || !isInstant(row.selected_at)) {
    invalidLocalReviewData('invalid SQL effective review history')
  }
  if (row.resolved_at !== null && !isInstant(row.resolved_at)) {
    invalidLocalReviewData('invalid SQL effective review resolvedAt')
  }
  const extra = parseExtraJson(row.extra_json, `invalid review extra payload for ${row.review_id}`)
  const rawTimestamps = takeRawTimestamps(extra)
  const omitKeys = new Set(Array.isArray(extra.__omitKeys) ? extra.__omitKeys.map(String) : [])
  delete extra.__omitKeys
  let schedulingBaseline: unknown
  if (row.scheduling_baseline_json !== null) {
    try {
      schedulingBaseline = JSON.parse(row.scheduling_baseline_json)
    } catch {
      invalidLocalReviewData(`invalid scheduling baseline for ${row.review_id}`)
    }
  }
  const candidate: Record<string, unknown> = {
    ...extra,
    reviewId: row.review_id,
    selectedRating: row.selected_rating,
    selectedAt: rawTimestamps.selectedAt ?? row.selected_at,
  }
  if (!omitKeys.has('effectiveRating')) candidate.effectiveRating = row.effective_rating ?? null
  if (!omitKeys.has('resolvedAt')) candidate.resolvedAt = rawTimestamps.resolvedAt ?? row.resolved_at ?? null
  if (!omitKeys.has('resolution')) candidate.resolution = row.resolution ?? null
  if (!omitKeys.has('knowledgeBlockVersion')) candidate.knowledgeBlockVersion = Number(row.knowledge_block_version)
  if (!omitKeys.has('contentHash')) candidate.contentHash = row.content_hash ?? null
  if (!omitKeys.has('schedulingBaseline') && row.scheduling_baseline_json !== null) {
    candidate.schedulingBaseline = schedulingBaseline
  }
  return candidate as unknown as EffectiveReviewView
}

function mapCommandFromRow(row: ReviewLifecycleCommandRow): LifecycleHistoryCommandView {
  if (typeof row.command_id !== 'string' || !row.command_id
    || typeof row.client_command_id !== 'string' || !row.client_command_id
    || !['LEARNING_COMPLETED', 'REVIEW_SELECTED', 'REVIEW_CONFIRMED', 'REVIEW_CORRECTED', 'LEARNING_REOPENED'].includes(String(row.action))
    || !isInstant(row.occurred_at)
    || !isSafeVersion(row.base_version)
    || !isSafeVersion(row.knowledge_block_version)) {
    invalidLocalReviewData('invalid SQL command history')
  }
  const extra = parseExtraJson(row.extra_json, `invalid command extra payload for ${row.client_command_id}`)
  const rawTimestamps = takeRawTimestamps(extra)
  const nullKeys = new Set(Array.isArray(extra.__nullKeys) ? extra.__nullKeys.map(String) : [])
  delete extra.__nullKeys
  const command: Record<string, unknown> = {
    ...extra,
    commandId: row.command_id,
    clientCommandId: row.client_command_id,
    action: row.action as LifecycleAction,
    occurredAt: rawTimestamps.occurredAt ?? row.occurred_at,
    baseVersion: Number(row.base_version),
    knowledgeBlockVersion: Number(row.knowledge_block_version),
  }
  if (row.review_id !== null) command.reviewId = row.review_id
  else if (nullKeys.has('reviewId')) command.reviewId = null
  if (row.rating !== null) command.rating = row.rating as LifecycleRating
  else if (nullKeys.has('rating')) command.rating = null
  if (row.duration_seconds !== null) command.durationSeconds = Number(row.duration_seconds)
  else if (nullKeys.has('durationSeconds')) command.durationSeconds = null
  const baseUpdatedAt = rawTimestamps.baseUpdatedAt ?? row.base_updated_at
  if (baseUpdatedAt !== null) command.baseUpdatedAt = baseUpdatedAt
  else if (nullKeys.has('baseUpdatedAt')) command.baseUpdatedAt = null
  if (row.content_hash !== null) command.contentHash = row.content_hash
  else if (nullKeys.has('contentHash')) command.contentHash = null
  return command as unknown as LifecycleHistoryCommandView
}

export function parseLocalReviewIntentRow(row: LocalReviewIntentRow): LocalReviewIntent {
  let preparation: unknown
  let payload: unknown
  try {
    preparation = JSON.parse(row.preparation_json)
    payload = JSON.parse(row.payload_json)
  } catch {
    invalidLocalReviewData('invalid SQL review intent JSON')
  }
  const intent: LocalReviewIntent = {
    clientCommandId: row.client_command_id,
    userId: row.user_id,
    deviceId: row.device_id,
    knowledgeBlockId: row.knowledge_block_id,
    action: row.action as LifecycleAction,
    occurredAt: row.occurred_at,
    payload: payload as Record<string, unknown>,
    status: row.status as LocalReviewIntent['status'],
    createdAt: row.created_at,
    prepared: row.prepared === 1,
    preparation: preparation as LocalReviewPreparation,
  }
  validateIntent(intent, row.user_id, row.device_id)
  return intent
}

function validateIntent(value: unknown, userId: string, deviceId: string): asserts value is LocalReviewIntent {
  const row = value as Record<string, unknown>
  const payload = row && typeof row === 'object' ? row.payload : null
  const actions = ['LEARNING_COMPLETED', 'REVIEW_SELECTED', 'REVIEW_CONFIRMED', 'REVIEW_CORRECTED', 'LEARNING_REOPENED']
  const statuses = ['pending', 'inflight', 'applied', 'conflict', 'error', 'archived']
  if (!isObject(row) || !isObject(payload)
    || typeof row.clientCommandId !== 'string' || !row.clientCommandId
    || row.userId !== userId || row.deviceId !== deviceId
    || typeof row.knowledgeBlockId !== 'string' || !row.knowledgeBlockId
    || !actions.includes(String(row.action))
    || !isInstant(row.occurredAt) || row.occurredAt !== payload.occurredAt
    || !isInstant(row.createdAt) || !statuses.includes(String(row.status))
    || typeof row.prepared !== 'boolean'
    || !isObject(row.preparation)
    || !(row.preparation.anchorFingerprint === null || typeof row.preparation.anchorFingerprint === 'string')
    || !(row.preparation.anchorSubjectId === null || typeof row.preparation.anchorSubjectId === 'string')
    || !(row.preparation.anchorContentHash === null || typeof row.preparation.anchorContentHash === 'string')
    || !Array.isArray(row.preparation.anchorCommandIds)
    || !row.preparation.anchorCommandIds.every((item: unknown) => typeof item === 'string' && item.length > 0)
    || !Array.isArray(row.preparation.predecessorClientCommandIds)
    || !row.preparation.predecessorClientCommandIds.every((item: unknown) => typeof item === 'string' && item.length > 0)
    || typeof row.preparation.knownLocalCreate !== 'boolean'
    || typeof row.preparation.allowContentInvalidation !== 'boolean'
    || !isSafeVersion(row.preparation.sequence)
    || payload.clientCommandId !== row.clientCommandId
    || payload.knowledgeBlockId !== row.knowledgeBlockId
    || !isSafeVersion(payload.baseVersion) || !isSafeVersion(payload.knowledgeBlockVersion)
    || typeof payload.expectedStateAbsent !== 'boolean'
    || typeof payload.contentHash !== 'string' || !/^[a-f0-9]{64}$/i.test(payload.contentHash)) {
    invalidLocalReviewData('invalid immutable review intent')
  }
  if ((row.action === 'REVIEW_CONFIRMED' || row.action === 'REVIEW_CORRECTED')
    && (typeof payload.reviewId !== 'string' || !payload.reviewId)) {
    invalidLocalReviewData(`missing review id for ${String(row.action)}`)
  }
}

function validateRecord(value: unknown): asserts value is LocalReviewRecord {
  const row = value as Record<string, unknown>
  if (!isObject(row)
    || typeof row.knowledgeBlockId !== 'string' || !row.knowledgeBlockId
    || typeof row.subjectId !== 'string'
    || !isSafeVersion(row.localRevision) || !isSafeVersion(row.serverKnowledgeBlockVersion)
    || typeof row.contentHash !== 'string' || !(row.contentHash === '' || /^[a-f0-9]{64}$/i.test(row.contentHash))
    || !Array.isArray(row.history) || !Array.isArray(row.effectiveReviews)
    || typeof row.historyImported !== 'boolean'
    || typeof row.isPresenceMarker !== 'boolean' || !isInstant(row.updatedAt)) {
    invalidLocalReviewData('invalid review record')
  }
  validateState(row.state, row.knowledgeBlockId)
  validateCanonicalAnchor(row.canonicalAnchor, row.knowledgeBlockId)
  for (const command of row.history) {
    if (!isObject(command) || typeof command.commandId !== 'string' || !command.commandId
      || typeof command.clientCommandId !== 'string' || !command.clientCommandId
      || !['LEARNING_COMPLETED', 'REVIEW_SELECTED', 'REVIEW_CONFIRMED', 'REVIEW_CORRECTED', 'LEARNING_REOPENED'].includes(String(command.action))
      || !isInstant(command.occurredAt) || !isSafeVersion(command.baseVersion)
      || !isSafeVersion(command.knowledgeBlockVersion)) invalidLocalReviewData('invalid review command history')
  }
  for (const review of row.effectiveReviews) {
    if (!isObject(review) || typeof review.reviewId !== 'string' || !review.reviewId
      || !isInstant(review.selectedAt)
      || !(review.resolvedAt === null || isInstant(review.resolvedAt))) invalidLocalReviewData('invalid effective review history')
  }
}

function validateCanonicalAnchor(value: unknown, knowledgeBlockId: string): void {
  if (value === null) return
  if (!isObject(value)
    || !isSafeVersion(value.knowledgeBlockVersion)
    || typeof value.subjectId !== 'string' || !value.subjectId
    || typeof value.contentHash !== 'string' || !/^[a-f0-9]{64}$/i.test(value.contentHash)
    || !Array.isArray(value.commands) || !Array.isArray(value.effectiveReviews)) {
    invalidLocalReviewData(`invalid canonical anchor for ${knowledgeBlockId}`)
  }
  const state = value.state as LifecycleStateView | null
  validateState(state, knowledgeBlockId)
  if (!value.commands.every(isObject) || !value.effectiveReviews.every(isObject)) {
    invalidLocalReviewData(`invalid canonical history for ${knowledgeBlockId}`)
  }
}

function compareIntentOrder(left: LocalReviewIntent, right: LocalReviewIntent): number {
  // baseVersion is a server concurrency token, not a local queue sequence:
  // absent-state insert and its next command can both legitimately use 0.
  return left.preparation.sequence - right.preparation.sequence
    || left.createdAt.localeCompare(right.createdAt)
    || left.clientCommandId.localeCompare(right.clientCommandId)
}

function assembleReviewRecord(
  row: ReviewStateRow,
  effectiveReviews: EffectiveReviewView[],
  commands: LifecycleHistoryCommandView[],
): LocalReviewRecord {
  const extra = row.state_extra_json
    ? parseExtraJson(row.state_extra_json, `invalid state extra payload for ${row.knowledge_block_id}`)
    : {}
  const rawTimestamps = takeRawTimestamps(extra)
  return {
    knowledgeBlockId: row.knowledge_block_id,
    subjectId: row.subject_id,
    localRevision: Number(row.local_revision),
    serverKnowledgeBlockVersion: Number(row.server_knowledge_block_version),
    contentHash: row.content_hash,
    state: mapStateFromRow(row),
    history: commands,
    effectiveReviews,
    historyImported: Number(row.history_imported) === 1,
    canonicalAnchor: mapCanonicalAnchorFromRow(row),
    isPresenceMarker: Number(row.is_presence_marker) === 1,
    updatedAt: rawTimestamps.recordUpdatedAt ?? row.updated_at,
  }
}

export class ReviewRepository {
  private readonly db: LocalSqlDatabase

  constructor(db: LocalSqlDatabase) {
    this.db = db
  }

  private async assembleRecordsFromStateRows(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    stateRows: readonly ReviewStateRow[],
  ): Promise<LocalReviewRecord[]> {
    if (stateRows.length === 0) return []
    const reviewsByKb = new Map<string, EffectiveReviewView[]>()
    const commandsByKb = new Map<string, LifecycleHistoryCommandView[]>()
    const kbIds = [...new Set(stateRows.map((row) => row.knowledge_block_id))]
    const chunkSize = 400
    for (let index = 0; index < kbIds.length; index += chunkSize) {
      const chunk = kbIds.slice(index, index + chunkSize)
      const placeholders = chunk.map((_, idx) => `$${idx + 3}`).join(', ')
      const [reviewRows, commandRows] = await Promise.all([
        tx.select<ReviewLifecycleReviewRow>(
          `SELECT * FROM review_lifecycle_reviews
           WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id IN (${placeholders})
           ORDER BY sort_order ASC, review_id ASC`,
          [userId, deviceId, ...chunk],
        ),
        tx.select<ReviewLifecycleCommandRow>(
          `SELECT * FROM review_lifecycle_commands
           WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id IN (${placeholders})
           ORDER BY sort_order ASC, client_command_id ASC`,
          [userId, deviceId, ...chunk],
        ),
      ])
      for (const row of reviewRows) {
        const list = reviewsByKb.get(row.knowledge_block_id) ?? []
        list.push(mapReviewFromRow(row))
        reviewsByKb.set(row.knowledge_block_id, list)
      }
      for (const row of commandRows) {
        const list = commandsByKb.get(row.knowledge_block_id) ?? []
        list.push(mapCommandFromRow(row))
        commandsByKb.set(row.knowledge_block_id, list)
      }
    }
    return stateRows.map((row) => assembleReviewRecord(
      row,
      reviewsByKb.get(row.knowledge_block_id) ?? [],
      commandsByKb.get(row.knowledge_block_id) ?? [],
    ))
  }

  async getReviewRecord(userId: string, deviceId: string, knowledgeBlockId: string): Promise<LocalReviewRecord | null> {
    const rows = await this.db.select<ReviewStateRow>(
      'SELECT * FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3',
      [userId, deviceId, knowledgeBlockId],
    )
    const records = await this.assembleRecordsFromStateRows(this.db, userId, deviceId, rows)
    return records[0] ?? null
  }

  async getReviewRecordsByBlockIds(
    userId: string,
    deviceId: string,
    knowledgeBlockIds: string[],
  ): Promise<Map<string, LocalReviewRecord>> {
    const uniqueIds = [...new Set(knowledgeBlockIds.filter(Boolean))]
    const result = new Map<string, LocalReviewRecord>()
    if (uniqueIds.length === 0) return result

    const chunkSize = 400
    for (let index = 0; index < uniqueIds.length; index += chunkSize) {
      const chunk = uniqueIds.slice(index, index + chunkSize)
      const placeholders = chunk.map((_, idx) => `$${idx + 3}`).join(', ')
      const rows = await this.db.select<ReviewStateRow>(
        `SELECT * FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id IN (${placeholders})`,
        [userId, deviceId, ...chunk],
      )
      const records = await this.assembleRecordsFromStateRows(this.db, userId, deviceId, rows)
      for (const record of records) {
        result.set(record.knowledgeBlockId, record)
      }
    }
    return result
  }

  async getAllReviewStateSummaries(
    userId: string,
    deviceId: string,
  ): Promise<Map<string, LocalReviewStateSummary>> {
    const summaries = new Map<string, LocalReviewStateSummary>()
    const rows = await this.db.select<ReviewStateRow>(
      'SELECT * FROM review_states WHERE user_id = $1 AND device_id = $2',
      [userId, deviceId],
    )
    for (const row of rows) {
      const state = mapStateFromRow(row)
      summaries.set(row.knowledge_block_id, {
        knowledgeBlockId: row.knowledge_block_id,
        subjectId: row.subject_id,
        contentHash: row.content_hash,
        state,
        hasValidPendingSelection: Boolean(
          state && !state.needsLearning && !state.mastered && state.pendingReviewId
          && Number(row.pending_has_valid_selection) === 1,
        ),
      })
    }
    return summaries
  }

  async getSubjectRecords(userId: string, deviceId: string, subjectId: string): Promise<LocalReviewRecord[]> {
    const rows = await this.db.select<ReviewStateRow>(
      'SELECT * FROM review_states WHERE user_id = $1 AND device_id = $2 AND subject_id = $3',
      [userId, deviceId, subjectId],
    )
    return this.assembleRecordsFromStateRows(this.db, userId, deviceId, rows)
  }

  async getPendingIntents(userId: string, deviceId: string, knowledgeBlockId: string): Promise<LocalReviewIntent[]> {
    const rows = await this.db.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3 AND status IN ('pending', 'inflight', 'error') ORDER BY created_at ASC, client_command_id ASC`,
      [userId, deviceId, knowledgeBlockId],
    )
    return rows.map(parseLocalReviewIntentRow).sort(compareIntentOrder)
  }

  async getIntent(tx: LocalSqlDatabase, userId: string, deviceId: string, clientCommandId: string): Promise<LocalReviewIntent | null> {
    const rows = await tx.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents WHERE user_id = $1 AND device_id = $2 AND client_command_id = $3`,
      [userId, deviceId, clientCommandId],
    )
    const row = rows[0]
    return row ? parseLocalReviewIntentRow(row) : null
  }

  async hasOtherUnresolvedIntent(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    knowledgeBlockId: string,
    excludeClientCommandId: string,
  ): Promise<boolean> {
    const rows = await tx.select<Record<string, unknown>>(
      `SELECT 1 FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3
         AND client_command_id <> $4
         AND status IN ('pending', 'inflight', 'conflict', 'error')
       LIMIT 1`,
      [userId, deviceId, knowledgeBlockId, excludeClientCommandId],
    )
    return rows.length > 0
  }

  async getUnresolvedIntents(userId: string, deviceId: string, knowledgeBlockIds?: string[]): Promise<LocalReviewIntent[]> {
    if (knowledgeBlockIds && knowledgeBlockIds.length === 0) return []
    const idsClause = knowledgeBlockIds
      ? ` AND knowledge_block_id IN (${knowledgeBlockIds.map((_, idx) => `$${idx + 3}`).join(', ')})`
      : ''
    const rows = await this.db.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents WHERE user_id = $1 AND device_id = $2
       AND status IN ('pending', 'inflight', 'error', 'conflict')${idsClause}`,
      [userId, deviceId, ...(knowledgeBlockIds ?? [])],
    )
    return rows.map(parseLocalReviewIntentRow).sort(compareIntentOrder)
  }

  async getKbResource(tx: LocalSqlDatabase, userId: string, kbId: string): Promise<ReviewKbResourceRow | null> {
    const rows = await tx.select<ReviewKbResourceRow>(
      'SELECT version, deleted_at, payload FROM knowledge_blocks WHERE user_id = $1 AND knowledge_block_id = $2',
      [userId, kbId],
    )
    return rows[0] || null
  }

  async getSubjectResource(tx: LocalSqlDatabase, userId: string, subjectId: string): Promise<ReviewSubjectResourceRow | null> {
    const rows = await tx.select<ReviewSubjectResourceRow>(
      'SELECT version, deleted_at FROM subjects WHERE user_id = $1 AND subject_id = $2',
      [userId, subjectId],
    )
    return rows[0] || null
  }

  async getReviewSyncSeq(userId: string, deviceId: string): Promise<number | null> {
    const rows = await this.db.select<{ review_sync_seq: number | null }>(
      'SELECT review_sync_seq FROM sync_metadata WHERE user_id = $1 AND device_id = $2',
      [userId, deviceId],
    )
    const raw = rows[0]?.review_sync_seq
    return raw == null ? null : Number(raw)
  }

  async saveReviewSyncSeq(userId: string, deviceId: string, seq: number): Promise<void> {
    await this.db.execute(
      `INSERT INTO sync_metadata (user_id, device_id, review_sync_seq, reset_required, schema_version)
       VALUES ($1, $2, $3, 0, $4)
       ON CONFLICT(user_id, device_id) DO UPDATE SET
         review_sync_seq = excluded.review_sync_seq,
         schema_version = excluded.schema_version`,
      [userId, deviceId, seq, LOCAL_CORE_SCHEMA_VERSION],
    )
  }

  async markRemotePresenceFlag(
    userId: string,
    deviceId: string,
    kbId: string,
    subjectId: string,
    serverKbVersion: number,
  ): Promise<void> {
    const nowIso = new Date().toISOString()
    await this.db.execute(
      `INSERT INTO review_states (
         user_id, device_id, knowledge_block_id, subject_id,
         local_revision, server_knowledge_block_version, content_hash,
         history_imported, is_presence_marker, has_state, updated_at
       ) VALUES ($1, $2, $3, $4, 0, $5, '', 0, 1, 0, $6)
       ON CONFLICT(user_id, device_id, knowledge_block_id) DO UPDATE SET
         is_presence_marker = 1,
         server_knowledge_block_version = MAX(review_states.server_knowledge_block_version, excluded.server_knowledge_block_version)`,
      [userId, deviceId, kbId, subjectId, serverKbVersion, nowIso],
    )
  }

  async clearRemotePresenceFlag(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    kbId: string,
  ): Promise<void> {
    await tx.execute(
      `UPDATE review_states SET is_presence_marker = 0
       WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3 AND is_presence_marker = 1`,
      [userId, deviceId, kbId],
    )
  }

  async listActiveBlocksNeedingPresenceSync(
    userId: string,
    deviceId: string,
    candidateBlockIds: string[],
  ): Promise<Array<{ id: string; subjectId: string; version: number }>> {
    const uniqueIds = [...new Set(candidateBlockIds)]
    if (!uniqueIds.length) return []
    const results: Array<{ id: string; subjectId: string; version: number }> = []
    const chunkSize = 400
    for (let index = 0; index < uniqueIds.length; index += chunkSize) {
      const chunk = uniqueIds.slice(index, index + chunkSize)
      const placeholders = chunk.map((_, idx) => `$${idx + 3}`).join(', ')
      const rows = await this.db.select<{ knowledge_block_id: string; subject_id: string | null; version: number }>(
        `SELECT kb.knowledge_block_id, kb.subject_id, kb.version
         FROM knowledge_blocks kb
         INNER JOIN subjects s
           ON s.user_id = kb.user_id AND s.subject_id = kb.subject_id AND s.deleted_at IS NULL
         INNER JOIN review_states rs
           ON rs.user_id = kb.user_id AND rs.device_id = $1 AND rs.knowledge_block_id = kb.knowledge_block_id
         WHERE kb.user_id = $2
           AND kb.deleted_at IS NULL
           AND kb.knowledge_block_id IN (${placeholders})
           AND rs.is_presence_marker = 1`,
        [deviceId, userId, ...chunk],
      )
      for (const row of rows) {
        if (typeof row.subject_id === 'string' && row.subject_id) {
          results.push({ id: row.knowledge_block_id, subjectId: row.subject_id, version: Number(row.version ?? 0) })
        }
      }
    }
    return results
  }

  async listActiveBlocksWithoutReviewState(
    userId: string,
    deviceId: string,
    candidateBlockIds: string[],
  ): Promise<Array<{ id: string; subjectId: string; version: number }>> {
    const uniqueIds = [...new Set(candidateBlockIds)]
    if (!uniqueIds.length) return []
    const results: Array<{ id: string; subjectId: string; version: number }> = []
    const chunkSize = 400
    for (let index = 0; index < uniqueIds.length; index += chunkSize) {
      const chunk = uniqueIds.slice(index, index + chunkSize)
      const placeholders = chunk.map((_, idx) => `$${idx + 3}`).join(', ')
      const rows = await this.db.select<{ knowledge_block_id: string; subject_id: string | null; version: number }>(
        `SELECT kb.knowledge_block_id, kb.subject_id, kb.version
         FROM knowledge_blocks kb
         INNER JOIN subjects s
           ON s.user_id = kb.user_id AND s.subject_id = kb.subject_id AND s.deleted_at IS NULL
         LEFT JOIN review_states rs
           ON rs.user_id = kb.user_id AND rs.device_id = $1 AND rs.knowledge_block_id = kb.knowledge_block_id
         WHERE kb.user_id = $2
           AND kb.deleted_at IS NULL
           AND kb.knowledge_block_id IN (${placeholders})
           AND (
             rs.knowledge_block_id IS NULL
             OR (
               COALESCE(rs.history_imported, 0) = 0
               AND COALESCE(rs.has_state, 0) = 0
               AND COALESCE(rs.is_presence_marker, 0) = 0
               AND NOT EXISTS (
                 SELECT 1 FROM review_lifecycle_commands c
                 WHERE c.user_id = rs.user_id AND c.device_id = rs.device_id AND c.knowledge_block_id = rs.knowledge_block_id
               )
             )
           )`,
        [deviceId, userId, ...chunk],
      )
      for (const row of rows) {
        if (typeof row.subject_id === 'string' && row.subject_id) {
          results.push({ id: row.knowledge_block_id, subjectId: row.subject_id, version: Number(row.version ?? 0) })
        }
      }
    }
    return results
  }

  async hasUnresolvedCoreMutation(
    tx: LocalSqlDatabase,
    userId: string,
    knowledgeBlockId: string,
  ): Promise<boolean> {
    // Use the transaction handle directly. Calling LocalRepository here would
    // enqueue a second operation behind the active SQLite transaction.
    const rows = await tx.select<{ client_mutation_id: string }>(
      `SELECT client_mutation_id FROM local_mutations
       WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
         AND status IN ('pending', 'inflight', 'conflict', 'error')
       LIMIT 1`,
      [userId, knowledgeBlockId],
    )
    return rows.length > 0
  }

  async getUnresolvedCoreMutationType(
    tx: LocalSqlDatabase,
    userId: string,
    knowledgeBlockId: string,
  ): Promise<string | null> {
    const rows = await tx.select<{ mutation_type: string }>(
      `SELECT mutation_type FROM local_mutations
       WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
         AND status IN ('pending', 'inflight', 'conflict', 'error')
       ORDER BY created_at ASC, rowid ASC LIMIT 1`,
      [userId, knowledgeBlockId],
    )
    return rows[0]?.mutation_type ?? null
  }

  async executeAtomicReviewCommit<T>(
    userId: string,
    deviceId: string,
    kbId: string,
    operation: (
      tx: LocalSqlDatabase,
      currentRecord: LocalReviewRecord | null,
      kbResource: ReviewKbResourceRow | null,
      subjectResource: ReviewSubjectResourceRow | null,
    ) => Promise<T>,
  ): Promise<T> {
    if (!this.db.transaction) {
      await this.db.execute('BEGIN IMMEDIATE')
      try {
        const result = await this.executeSqlReviewCommit(this.db, userId, deviceId, kbId, operation)
        await this.db.execute('COMMIT')
        return result
      } catch (error) {
        await this.db.execute('ROLLBACK').catch(() => undefined)
        throw error
      }
    }

    return this.db.transaction(async (tx: LocalSqlDatabase) =>
      this.executeSqlReviewCommit(tx, userId, deviceId, kbId, operation))
  }

  private async executeSqlReviewCommit<T>(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    kbId: string,
    operation: (
      tx: LocalSqlDatabase,
      currentRecord: LocalReviewRecord | null,
      kbResource: ReviewKbResourceRow | null,
      subjectResource: ReviewSubjectResourceRow | null,
    ) => Promise<T>,
  ): Promise<T> {
    // Note: for transaction isolation, we must re-read inside the transaction.
    const rows = await tx.select<ReviewStateRow>(
      'SELECT * FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3',
      [userId, deviceId, kbId],
    )
    const records = await this.assembleRecordsFromStateRows(tx, userId, deviceId, rows)
    const currentRecord = records[0] ?? null

    const kbResource = await this.getKbResource(tx, userId, kbId)
    let subjectResource: ReviewSubjectResourceRow | null = null
    if (kbResource) {
      const payload = JSON.parse(kbResource.payload) as Record<string, unknown>
      const subjectId = typeof payload.subjectId === 'string' ? payload.subjectId : ''
      if (subjectId) {
        subjectResource = await this.getSubjectResource(tx, userId, subjectId)
      }
    }

    return operation(tx, currentRecord, kbResource, subjectResource)
  }

  async saveReviewRecord(tx: LocalSqlDatabase, userId: string, deviceId: string, record: LocalReviewRecord): Promise<void> {
    validateRecord(record)
    const state = record.state
    const stateRecord = state ? (state as unknown as Record<string, unknown>) : null
    const pendingReview = state?.pendingReviewId
      ? record.effectiveReviews.find((item) => item.reviewId === state.pendingReviewId) ?? null
      : null
    const pendingBaseline = pendingReview?.schedulingBaseline
    const pendingHasValidSelection = Boolean(pendingReview?.selectedRating && pendingBaseline)
    const normalizedDueAt = state ? (normalizeIsoTimestamp(state.dueAt) ?? state.dueAt) : null
    const normalizedLastPractice = normalizeTimestampForSql(state?.lastPracticeAt ?? null)
    const normalizedStateUpdatedAt = normalizeTimestampForSql(typeof stateRecord?.updatedAt === 'string' ? stateRecord.updatedAt : null)
    const normalizedRecordUpdatedAt = normalizeTimestampForSql(record.updatedAt)
    const rawStateJson = stateRecord ? pickExtraJson(stateRecord, STATE_KNOWN_KEYS) : null
    const stateExtraObject: Record<string, unknown> = rawStateJson ? JSON.parse(rawStateJson) as Record<string, unknown> : {}
    const stateRawTimestamps: RawTimestampRecord = {
      ...(normalizedLastPractice.rawIfDifferent ? { lastPracticeAt: normalizedLastPractice.rawIfDifferent } : {}),
      ...(normalizedStateUpdatedAt.rawIfDifferent ? { updatedAt: normalizedStateUpdatedAt.rawIfDifferent } : {}),
      ...(normalizedRecordUpdatedAt.rawIfDifferent ? { recordUpdatedAt: normalizedRecordUpdatedAt.rawIfDifferent } : {}),
    }
    if (Object.keys(stateRawTimestamps).length > 0) {
      stateExtraObject.__rawTimestamps = stateRawTimestamps
    }
    const stateExtraJson = Object.keys(stateExtraObject).length > 0 ? JSON.stringify(stateExtraObject) : null
    const canonicalAnchorJson = record.canonicalAnchor ? JSON.stringify(record.canonicalAnchor) : null
    const intervalSeconds = typeof stateRecord?.intervalSeconds === 'number' && Number.isFinite(stateRecord.intervalSeconds)
      ? Math.max(0, Math.floor(stateRecord.intervalSeconds))
      : 0

    await tx.execute(
      `INSERT INTO review_states (
        user_id, device_id, knowledge_block_id, subject_id,
        local_revision, server_knowledge_block_version, content_hash,
        state_version, knowledge_block_version, last_review_id, pending_review_id,
        pending_has_valid_selection, due_at, state_due_at, interval_seconds,
        next_review_stage, stable_success_count, last_practice_at,
        mastered, needs_learning, state_content_hash, canonical_version,
        state_extra_json, history_imported, is_presence_marker, has_state,
        canonical_anchor_json, state_updated_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)
      ON CONFLICT(user_id, device_id, knowledge_block_id) DO UPDATE SET
        subject_id = excluded.subject_id,
        local_revision = excluded.local_revision,
        server_knowledge_block_version = excluded.server_knowledge_block_version,
        content_hash = excluded.content_hash,
        state_version = excluded.state_version,
        knowledge_block_version = excluded.knowledge_block_version,
        last_review_id = excluded.last_review_id,
        pending_review_id = excluded.pending_review_id,
        pending_has_valid_selection = excluded.pending_has_valid_selection,
        due_at = excluded.due_at,
        state_due_at = excluded.state_due_at,
        interval_seconds = excluded.interval_seconds,
        next_review_stage = excluded.next_review_stage,
        stable_success_count = excluded.stable_success_count,
        last_practice_at = excluded.last_practice_at,
        mastered = excluded.mastered,
        needs_learning = excluded.needs_learning,
        state_content_hash = excluded.state_content_hash,
        canonical_version = excluded.canonical_version,
        state_extra_json = excluded.state_extra_json,
        history_imported = excluded.history_imported,
        is_presence_marker = excluded.is_presence_marker,
        has_state = excluded.has_state,
        canonical_anchor_json = excluded.canonical_anchor_json,
        state_updated_at = excluded.state_updated_at,
        updated_at = excluded.updated_at`,
      [
        userId,
        deviceId,
        record.knowledgeBlockId,
        record.subjectId,
        record.localRevision,
        record.serverKnowledgeBlockVersion,
        record.contentHash,
        state?.version ?? 0,
        state?.knowledgeBlockVersion ?? 0,
        state?.lastReviewId ?? null,
        state?.pendingReviewId ?? null,
        pendingHasValidSelection ? 1 : 0,
        normalizedDueAt,
        state?.dueAt ?? null,
        intervalSeconds,
        state?.nextReviewStage ?? null,
        state?.stableSuccessCount ?? 0,
        normalizedLastPractice.normalized,
        state?.mastered ? 1 : 0,
        state ? (state.needsLearning ? 1 : 0) : 1,
        state?.contentHash ?? null,
        stateRecord && isSafeVersion(stateRecord.canonicalVersion) ? Number(stateRecord.canonicalVersion) : null,
        stateExtraJson,
        record.historyImported ? 1 : 0,
        record.isPresenceMarker ? 1 : 0,
        state ? 1 : 0,
        canonicalAnchorJson,
        normalizedStateUpdatedAt.normalized,
        normalizedRecordUpdatedAt.normalized ?? record.updatedAt,
      ],
    )

    await tx.execute(
      'DELETE FROM review_lifecycle_reviews WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3',
      [userId, deviceId, record.knowledgeBlockId],
    )
    const reviewNullableKeys = [
      'effectiveRating',
      'resolvedAt',
      'resolution',
      'knowledgeBlockVersion',
      'contentHash',
      'schedulingBaseline',
    ] as const
    for (let index = 0; index < (record.effectiveReviews?.length ?? 0); index += 1) {
      const review = record.effectiveReviews[index] as EffectiveReviewView & Record<string, unknown>
      const extraObject: Record<string, unknown> = {}
      const rawExtra = pickExtraJson(review, REVIEW_KNOWN_KEYS)
      if (rawExtra) Object.assign(extraObject, JSON.parse(rawExtra) as Record<string, unknown>)
      const omitKeys = reviewNullableKeys.filter(
        (key) => !Object.prototype.hasOwnProperty.call(review, key) || review[key] === undefined,
      )
      if (omitKeys.length > 0) extraObject.__omitKeys = omitKeys
      const normalizedSelectedAt = normalizeTimestampForSql(review.selectedAt)
      const normalizedResolvedAt = normalizeTimestampForSql(review.resolvedAt ?? null)
      const reviewRawTimestamps: RawTimestampRecord = {
        ...(normalizedSelectedAt.rawIfDifferent ? { selectedAt: normalizedSelectedAt.rawIfDifferent } : {}),
        ...(normalizedResolvedAt.rawIfDifferent ? { resolvedAt: normalizedResolvedAt.rawIfDifferent } : {}),
      }
      if (Object.keys(reviewRawTimestamps).length > 0) {
        extraObject.__rawTimestamps = reviewRawTimestamps
      }
      const reviewExtraJson = Object.keys(extraObject).length > 0 ? JSON.stringify(extraObject) : null
      await tx.execute(
        `INSERT INTO review_lifecycle_reviews (
          user_id, device_id, knowledge_block_id, review_id,
          knowledge_block_version, content_hash, selected_rating, selected_at,
          effective_rating, resolution, scheduling_baseline_json, resolved_at,
          is_pending, extra_json, sort_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          userId,
          deviceId,
          record.knowledgeBlockId,
          review.reviewId,
          typeof review.knowledgeBlockVersion === 'number' ? review.knowledgeBlockVersion : 0,
          typeof review.contentHash === 'string' ? review.contentHash : null,
          review.selectedRating ?? null,
          normalizedSelectedAt.normalized ?? review.selectedAt,
          review.effectiveRating ?? null,
          review.resolution ?? null,
          review.schedulingBaseline !== undefined ? JSON.stringify(review.schedulingBaseline) : null,
          normalizedResolvedAt.normalized,
          review.pending === true ? 1 : 0,
          reviewExtraJson,
          index,
        ],
      )
    }

    await tx.execute(
      'DELETE FROM review_lifecycle_commands WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3',
      [userId, deviceId, record.knowledgeBlockId],
    )
    const commandNullKeys = ['reviewId', 'rating', 'durationSeconds', 'baseUpdatedAt', 'contentHash'] as const
    const commands = record.history ?? []
    for (let index = 0; index < commands.length; index += 1) {
      const command = commands[index] as LifecycleHistoryCommandView & Record<string, unknown>
      const commandExtraObject: Record<string, unknown> = {}
      const rawCommandExtra = pickExtraJson(command, COMMAND_KNOWN_KEYS)
      if (rawCommandExtra) Object.assign(commandExtraObject, JSON.parse(rawCommandExtra) as Record<string, unknown>)
      const nullKeys = commandNullKeys.filter(
        (key) => Object.prototype.hasOwnProperty.call(command, key) && command[key] === null,
      )
      if (nullKeys.length > 0) commandExtraObject.__nullKeys = nullKeys
      const normalizedOccurredAt = normalizeTimestampForSql(command.occurredAt)
      const normalizedBaseUpdatedAt = normalizeTimestampForSql(typeof command.baseUpdatedAt === 'string' ? command.baseUpdatedAt : null)
      const commandRawTimestamps: RawTimestampRecord = {
        ...(normalizedOccurredAt.rawIfDifferent ? { occurredAt: normalizedOccurredAt.rawIfDifferent } : {}),
        ...(normalizedBaseUpdatedAt.rawIfDifferent ? { baseUpdatedAt: normalizedBaseUpdatedAt.rawIfDifferent } : {}),
      }
      if (Object.keys(commandRawTimestamps).length > 0) {
        commandExtraObject.__rawTimestamps = commandRawTimestamps
      }
      const commandExtraJson = Object.keys(commandExtraObject).length > 0 ? JSON.stringify(commandExtraObject) : null
      await tx.execute(
        `INSERT INTO review_lifecycle_commands (
          user_id, device_id, knowledge_block_id, command_id, client_command_id,
          action, occurred_at, base_version, knowledge_block_version,
          review_id, rating, duration_seconds, base_updated_at, content_hash,
          extra_json, sort_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          userId,
          deviceId,
          record.knowledgeBlockId,
          command.commandId,
          command.clientCommandId,
          command.action,
          normalizedOccurredAt.normalized ?? command.occurredAt,
          command.baseVersion,
          command.knowledgeBlockVersion,
          typeof command.reviewId === 'string' ? command.reviewId : null,
          typeof command.rating === 'string' ? command.rating : null,
          typeof command.durationSeconds === 'number' ? command.durationSeconds : null,
          normalizedBaseUpdatedAt.normalized,
          typeof command.contentHash === 'string' ? command.contentHash : null,
          commandExtraJson,
          index,
        ],
      )
    }
  }

  async saveReviewCommit(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    record: LocalReviewRecord,
    intent: LocalReviewIntent,
  ): Promise<void> {
    await this.saveIntent(tx, userId, deviceId, intent)
    await this.saveReviewRecord(tx, userId, deviceId, record)
  }

  async saveReceiptAndAcknowledge(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    record: LocalReviewRecord,
    clientCommandId: string,
  ): Promise<void> {
    await this.saveReviewRecord(tx, userId, deviceId, record)
    await this.deleteIntent(tx, userId, deviceId, clientCommandId)
  }

  async saveInvalidationCommit(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    kbId: string,
    record: LocalReviewRecord,
  ): Promise<void> {
    await this.archivePendingIntents(tx, userId, deviceId, kbId)
    await this.saveReviewRecord(tx, userId, deviceId, record)
  }

  async saveSubjectMoveCommit(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    kbId: string,
    record: LocalReviewRecord,
  ): Promise<void> {
    await tx.execute(
      `UPDATE local_review_intents SET status = 'conflict'
       WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3
         AND status IN ('pending', 'inflight', 'error')`,
      [userId, deviceId, kbId],
    )
    await this.saveReviewRecord(tx, userId, deviceId, record)
  }

  async saveCloudAdoption(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    kbId: string,
    record: LocalReviewRecord,
    acceptedCommandIds: Set<string>,
  ): Promise<void> {
    for (const clientCommandId of acceptedCommandIds) {
      await tx.execute(
        `UPDATE local_review_intents SET status = 'applied' WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3 AND client_command_id = $4`,
        [userId, deviceId, kbId, clientCommandId],
      )
    }
    await this.archivePendingIntents(tx, userId, deviceId, kbId)
    await this.saveReviewRecord(tx, userId, deviceId, record)
  }

  async updateIntentStatus(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    clientCommandId: string,
    status: LocalReviewIntent['status'],
  ): Promise<void> {
    await tx.execute(
      `UPDATE local_review_intents SET status = $1 WHERE user_id = $2 AND device_id = $3 AND client_command_id = $4`,
      [status, userId, deviceId, clientCommandId],
    )
  }

  async archivePendingIntents(tx: LocalSqlDatabase, userId: string, deviceId: string, kbId: string): Promise<void> {
    await tx.execute(
      `UPDATE local_review_intents SET status = 'archived' WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3 AND status IN ('pending', 'inflight', 'error', 'conflict')`,
      [userId, deviceId, kbId],
    )
  }

  async saveIntent(tx: LocalSqlDatabase, userId: string, deviceId: string, intent: LocalReviewIntent): Promise<void> {
    validateIntent(intent, userId, deviceId)
    await tx.execute(
      `INSERT INTO local_review_intents (
        client_command_id, user_id, device_id, knowledge_block_id,
        action, occurred_at, payload_json, status, created_at, prepared, preparation_json
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT(user_id, device_id, client_command_id) DO NOTHING`,
      [
        intent.clientCommandId, userId, deviceId, intent.knowledgeBlockId,
        intent.action, intent.occurredAt, JSON.stringify(intent.payload),
        intent.status, intent.createdAt, intent.prepared ? 1 : 0,
        JSON.stringify(intent.preparation),
      ],
    )
  }

  async freezePreparedIntent(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    clientCommandId: string,
    originalPayload: Record<string, unknown>,
    preparedPayload: Record<string, unknown>,
  ): Promise<boolean> {
    const rows = await tx.select<LocalReviewIntentRow>(
      `SELECT payload_json, prepared, status FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND client_command_id = $3`,
      [userId, deviceId, clientCommandId],
    )
    const row = rows[0]
    if (!row || row.prepared !== 0 || row.status !== 'pending'
      || row.payload_json !== JSON.stringify(originalPayload)) return false
    const result = await tx.execute(
      `UPDATE local_review_intents SET payload_json = $1, prepared = 1
       WHERE user_id = $2 AND device_id = $3 AND client_command_id = $4
         AND prepared = 0 AND status = 'pending' AND payload_json = $5`,
      [JSON.stringify(preparedPayload), userId, deviceId, clientCommandId, JSON.stringify(originalPayload)],
    )
    // Some SQLite facades don't return affected row counts. The transaction is
    // serialized; a matching pre-read and successful update is the commit proof.
    return result !== false
  }

  async recoverConflictIntentToPending(
    tx: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    clientCommandId: string,
    expectedPayload: Record<string, unknown>,
    expectedPreparation: Record<string, unknown> | LocalReviewPreparation,
  ): Promise<boolean> {
    const rows = await tx.select<LocalReviewIntentRow>(
      `SELECT payload_json, preparation_json, prepared, status FROM local_review_intents
       WHERE user_id = $1 AND device_id = $2 AND client_command_id = $3`,
      [userId, deviceId, clientCommandId],
    )
    const row = rows[0]
    if (!row || row.prepared !== 0 || row.status !== 'conflict'
      || row.payload_json !== JSON.stringify(expectedPayload)
      || row.preparation_json !== JSON.stringify(expectedPreparation)) {
      return false
    }
    const result = await tx.execute(
      `UPDATE local_review_intents SET status = 'pending'
       WHERE user_id = $1 AND device_id = $2 AND client_command_id = $3
         AND prepared = 0 AND status = 'conflict'
         AND payload_json = $4 AND preparation_json = $5`,
      [userId, deviceId, clientCommandId, JSON.stringify(expectedPayload), JSON.stringify(expectedPreparation)],
    )
    return result !== false
  }

  async deleteIntent(tx: LocalSqlDatabase, userId: string, deviceId: string, clientCommandId: string): Promise<void> {
    await tx.execute(
      `DELETE FROM local_review_intents WHERE user_id = $1 AND device_id = $2 AND client_command_id = $3`,
      [userId, deviceId, clientCommandId],
    )
  }
}
