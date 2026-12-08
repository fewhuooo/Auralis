import type {
  DashboardSummary,
  LocalSearchQuery,
  LocalSearchResourceType,
  LocalSearchResult,
  LocalSearchResultItem,
  LocalSqlDatabase,
  SubjectDueSummaryCounts,
  SubjectOverviewStaleness,
  SubjectResourceCounts,
  SubjectReviewSummaryCounts,
  SubjectStatsDaily,
  SubjectStatsOverview,
  SubjectStatsRatingCounts,
  SubjectStatsView,
  TodayFocusStats,
  WeeklyStatsDay,
} from './types.ts'
import {
  computeSubjectInputFingerprintSync,
  type SubjectFingerprintFileInput,
} from './contentHash.ts'

interface SubjectReviewAggregateRow {
  subject_id: string
  pending_learning_count: number
  due_count: number
  scheduled_count: number
  mastered_count: number
  total_count: number
}

interface SubjectBlockStatsRow {
  knowledge_block_id: string
  content_hash: string | null
  created_at: string | null
  rs_subject_id: string | null
  rs_content_hash: string | null
  has_state: number | null
  needs_learning: number | null
  mastered: number | null
  due_at: string | null
  pending_has_valid_selection: number | null
  history_imported: number | null
  has_local_create: number
}

interface SourceRow {
  source_id: string
  subject_id: string | null
  type: string | null
  server_source_id: string | null
  local_source_id: string | null
  ingestion_status: string | null
  ingestion_revision: string | null
  payload: string
}

interface TaskRow {
  task_id: string
  status: string | null
  completed_at: string | null
  payload: string
}

interface ReviewLifecycleReviewStatsRow {
  knowledge_block_id: string
  selected_at: string
  effective_rating: string | null
  resolution: string | null
  resolved_at: string | null
}

interface ReviewLifecycleCommandStatsRow {
  knowledge_block_id: string
  client_command_id: string
  action: string
  occurred_at: string
}

interface FocusSessionWindowRow {
  ended_at: string
  duration_seconds: number
  completed: number
}

interface CountRow {
  count: number
}

interface DayBucket {
  date: string
  nonSkipReviewEventCount: number
  firstLearningKnowledgeBlockCount: number
  subsequentReviewKnowledgeBlockCount: number
  createdKnowledgeBlockCount: number
  completedTaskCount: number
  learningCompletionCount: number
  studiedIds: Set<string>
  reviewedIds: Set<string>
}

interface WeeklyBucket {
  date: string
  reviewedCount: number
  focusSeconds: number
  focusCompletedCount: number
  completedTaskCount: number
  createdKnowledgeCount: number
}

const VALID_SEARCH_TYPES: readonly LocalSearchResourceType[] = [
  'SUBJECT',
  'SOURCE',
  'KNOWLEDGE_BLOCK',
  'TASK',
  'NOTE',
]

function sqlDueAtIsDueExpression(alias: string, nowParam: string): string {
  return `(${alias}.due_at IS NOT NULL AND CASE
    WHEN ${alias}.due_at LIKE '%Z' THEN ${alias}.due_at <= ${nowParam}
    ELSE julianday(${alias}.due_at) IS NOT NULL AND julianday(${alias}.due_at) <= julianday(${nowParam})
  END)`
}

function sqlUnlearnedCondition(kbAlias: string, rsAlias: string): string {
  return `(${rsAlias}.knowledge_block_id IS NULL
    OR COALESCE(${rsAlias}.has_state, 0) = 0
    OR ${rsAlias}.needs_learning = 1
    OR ${kbAlias}.content_hash IS NULL
    OR ${kbAlias}.content_hash = ''
    OR COALESCE(${rsAlias}.content_hash, '') <> ${kbAlias}.content_hash)`
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function safeParseObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function normalizeSourceType(rawType: unknown): 'FILE' | 'TEXT' | 'URL' | null {
  if (typeof rawType !== 'string' || !rawType.trim()) return 'FILE'
  const upper = rawType.trim().toUpperCase()
  if (upper === 'FILE' || upper === 'TEXT' || upper === 'URL') return upper
  return null
}

interface DedupeSourceCandidateRow {
  source_id: string
  type: string | null
  server_source_id: string | null
  local_source_id: string | null
  payload?: string | null
  payload_server_source_id?: string | null
  payload_local_source_id?: string | null
  raw_id?: string | null
}

function dedupeSources<T extends DedupeSourceCandidateRow>(rows: readonly T[]): T[] {
  const seen = new Set<string>()
  const result: T[] = []
  for (const row of rows) {
    if (normalizeSourceType(row.type) === null) continue
    const payload = row.payload ? safeParseObject(row.payload) : null
    const aliases = [
      nonEmptyString(row.source_id),
      nonEmptyString(row.server_source_id) ?? (payload ? nonEmptyString(payload.serverSourceId) : nonEmptyString(row.payload_server_source_id)),
      nonEmptyString(row.local_source_id) ?? (payload ? nonEmptyString(payload.localSourceId) : nonEmptyString(row.payload_local_source_id)),
      payload ? nonEmptyString(payload.id) : nonEmptyString(row.raw_id),
    ].filter((alias): alias is string => Boolean(alias))
    if (aliases.some((alias) => seen.has(alias))) continue
    for (const alias of aliases) seen.add(alias)
    result.push(row)
  }
  return result
}

function normalizeTaskStatus(rawStatus: unknown): 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED' | null {
  if (rawStatus === 'TODO' || rawStatus === 'pending' || rawStatus === 'scheduled') return 'TODO'
  if (rawStatus === 'IN_PROGRESS' || rawStatus === 'learning') return 'IN_PROGRESS'
  if (rawStatus === 'DONE' || rawStatus === 'completed') return 'DONE'
  if (rawStatus === 'CANCELLED' || rawStatus === 'cancelled') return 'CANCELLED'
  return null
}

function dateOnlyInZone(instant: string | number, timeZone: string): string | null {
  const timestamp = typeof instant === 'number' ? instant : Date.parse(instant)
  if (!Number.isFinite(timestamp)) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp))
  const lookup = (partType: string): string | undefined => parts.find((item) => item.type === partType)?.value
  const year = lookup('year')
  const month = lookup('month')
  const day = lookup('day')
  return year && month && day ? `${year}-${month}-${day}` : null
}

function resolveTimeZone(timeZone?: string): string {
  const candidate = timeZone?.trim()
  if (candidate) {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(0)
    return candidate
  }
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim()
    if (detected) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: detected }).format(0)
        return detected
      } catch {
        return 'UTC'
      }
    }
  }
  return 'UTC'
}

function enumerateDateRange(fromDate: string, toDate: string): string[] {
  const startMs = Date.parse(`${fromDate}T00:00:00.000Z`)
  const endMs = Date.parse(`${toDate}T00:00:00.000Z`)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return []
  const dates: string[] = []
  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    dates.push(new Date(ms).toISOString().slice(0, 10))
  }
  return dates
}

function recentDateRange(days: number, timeZone: string, nowMs: number): string[] {
  const today = dateOnlyInZone(nowMs, timeZone)!
  const endCursor = new Date(`${today}T00:00:00.000Z`)
  return Array.from({ length: days }, (_, index) => {
    const cursor = new Date(endCursor)
    cursor.setUTCDate(endCursor.getUTCDate() - (days - index - 1))
    return cursor.toISOString().slice(0, 10)
  })
}

function currentMondaySundayRange(timeZone: string, nowMs: number): { from: string; to: string } {
  const today = dateOnlyInZone(nowMs, timeZone)!
  const todayDate = new Date(`${today}T00:00:00.000Z`)
  const isoWeekday = todayDate.getUTCDay() || 7
  const monday = new Date(todayDate)
  monday.setUTCDate(todayDate.getUTCDate() - isoWeekday + 1)
  const sunday = new Date(monday)
  sunday.setUTCDate(monday.getUTCDate() + 6)
  return {
    from: monday.toISOString().slice(0, 10),
    to: sunday.toISOString().slice(0, 10),
  }
}

function utcPaddingWindow(fromDate: string, toDate: string): { fromUtc: string; toUtc: string } {
  const startMs = Date.parse(`${fromDate}T00:00:00.000Z`) - 36 * 3_600_000
  const endMs = Date.parse(`${toDate}T23:59:59.999Z`) + 36 * 3_600_000
  return {
    fromUtc: new Date(startMs).toISOString(),
    toUtc: new Date(endMs).toISOString(),
  }
}

function escapeSqlLike(pattern: string): string {
  return pattern.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function isDueInstant(dueAt: string | null, nowMs: number): boolean {
  if (!dueAt) return false
  const parsed = Date.parse(dueAt)
  return Number.isFinite(parsed) && parsed <= nowMs
}

function computeActiveRunningFocusSecondsFromJson(stateJson: string, nowMs: number): number {
  const parsed = safeParseObject(stateJson)
  if (parsed.phase !== 'focus' || !parsed.activeSession || typeof parsed.activeSession !== 'object') {
    return 0
  }
  const durationSeconds = typeof parsed.phaseDurationSeconds === 'number' && Number.isFinite(parsed.phaseDurationSeconds)
    ? Math.max(0, parsed.phaseDurationSeconds)
    : 0
  const elapsedBeforeRunMs = typeof parsed.elapsedBeforeRunMs === 'number' && Number.isFinite(parsed.elapsedBeforeRunMs)
    ? Math.max(0, parsed.elapsedBeforeRunMs)
    : 0
  const runStartedAtMs = typeof parsed.runStartedAtMs === 'number' && Number.isFinite(parsed.runStartedAtMs)
    ? parsed.runStartedAtMs
    : null
  const totalElapsedMs = elapsedBeforeRunMs + (runStartedAtMs !== null ? Math.max(0, nowMs - runStartedAtMs) : 0)
  const clampedMs = Math.min(durationSeconds * 1000, Math.max(0, totalElapsedMs))
  return Math.floor(clampedMs / 1000)
}

export class LocalQueryService {
  private readonly db: LocalSqlDatabase

  constructor(db: LocalSqlDatabase) {
    this.db = db
  }

  async getAllSubjectsReviewSummary(
    userId: string,
    deviceId: string,
    nowMs = Date.now(),
  ): Promise<Record<string, SubjectReviewSummaryCounts>> {
    const nowIso = new Date(nowMs).toISOString()
    const unlearned = sqlUnlearnedCondition('kb', 'rs')
    const dueExpr = sqlDueAtIsDueExpression('rs', '$3')
    const dueReviewCond = `NOT ${unlearned} AND rs.mastered = 0 AND ((rs.pending_has_valid_selection = 1 AND rs.subject_id = kb.subject_id) OR ${dueExpr})`

    const rows = await this.db.select<SubjectReviewAggregateRow>(
      `SELECT kb.subject_id AS subject_id,
         SUM(CASE WHEN ${unlearned} THEN 1 ELSE 0 END) AS pending_learning_count,
         SUM(CASE WHEN ${dueReviewCond} THEN 1 ELSE 0 END) AS due_count,
         SUM(CASE WHEN NOT ${unlearned} AND rs.mastered = 0 AND NOT (${dueReviewCond}) THEN 1 ELSE 0 END) AS scheduled_count,
         SUM(CASE WHEN NOT ${unlearned} AND rs.mastered = 1 THEN 1 ELSE 0 END) AS mastered_count,
         COUNT(*) AS total_count
       FROM knowledge_blocks kb
       INNER JOIN subjects s
         ON s.user_id = kb.user_id AND s.subject_id = kb.subject_id AND s.deleted_at IS NULL
       LEFT JOIN review_states rs
         ON rs.user_id = kb.user_id AND rs.device_id = $2 AND rs.knowledge_block_id = kb.knowledge_block_id
       WHERE kb.user_id = $1 AND kb.deleted_at IS NULL
       GROUP BY kb.subject_id`,
      [userId, deviceId, nowIso],
    )

    const result: Record<string, SubjectReviewSummaryCounts> = {}
    for (const row of rows) {
      const pendingLearningCount = Number(row.pending_learning_count ?? 0)
      const dueCount = Number(row.due_count ?? 0)
      const scheduledCount = Number(row.scheduled_count ?? 0)
      const masteredCount = Number(row.mastered_count ?? 0)
      result[row.subject_id] = {
        dueCount,
        pendingLearningCount,
        reviewingCount: dueCount + scheduledCount,
        masteredCount,
        totalCount: Number(row.total_count ?? 0),
      }
    }
    return result
  }

  async getAllSubjectsDueSummary(
    userId: string,
    deviceId: string,
    nowMs = Date.now(),
  ): Promise<Record<string, SubjectDueSummaryCounts>> {
    const summary = await this.getAllSubjectsReviewSummary(userId, deviceId, nowMs)
    const dueSummary: Record<string, SubjectDueSummaryCounts> = {}
    for (const [subjectId, counts] of Object.entries(summary)) {
      if (counts.dueCount > 0 || counts.pendingLearningCount > 0) {
        dueSummary[subjectId] = {
          dueCount: counts.dueCount,
          pendingLearningCount: counts.pendingLearningCount,
        }
      }
    }
    return dueSummary
  }

  async getSubjectStats(
    userId: string,
    deviceId: string,
    subjectId: string,
    days: 7 | 30,
    timeZone: string,
    nowMs = Date.now(),
  ): Promise<SubjectStatsView> {
    const resolvedZone = resolveTimeZone(timeZone)
    const activeSubjectRows = await this.db.select<{ subject_id: string }>(
      'SELECT subject_id FROM subjects WHERE user_id = $1 AND subject_id = $2 AND deleted_at IS NULL',
      [userId, subjectId],
    )
    if (activeSubjectRows.length === 0) {
      throw new Error('本地学科资料暂不可用。')
    }

    const [
      allBlockRows,
      allSourceRows,
      allTaskRows,
      reviewRows,
      commandRows,
      pendingIntentCountRows,
    ] = await Promise.all([
      this.db.select<{
        knowledge_block_id: string
        deleted_at: string | null
        content_hash: string | null
        created_at: string | null
        rs_subject_id: string | null
        rs_content_hash: string | null
        has_state: number | null
        needs_learning: number | null
        mastered: number | null
        due_at: string | null
        pending_has_valid_selection: number | null
        history_imported: number | null
        has_local_create: number
      }>(
        `SELECT kb.knowledge_block_id,
           kb.deleted_at,
           kb.content_hash,
           kb.created_at,
           rs.subject_id AS rs_subject_id,
           rs.content_hash AS rs_content_hash,
           rs.has_state,
           rs.needs_learning,
           rs.mastered,
           rs.due_at,
           rs.pending_has_valid_selection,
           rs.history_imported,
           CASE WHEN EXISTS (
             SELECT 1 FROM local_mutations lm
             WHERE lm.user_id = kb.user_id
               AND lm.resource_type = 'KNOWLEDGE_BLOCK'
               AND lm.resource_id = kb.knowledge_block_id
               AND lm.mutation_type = 'CREATE'
               AND lm.status IN ('pending', 'inflight', 'conflict', 'error')
           ) THEN 1 ELSE 0 END AS has_local_create
         FROM knowledge_blocks kb
         LEFT JOIN review_states rs
           ON rs.user_id = kb.user_id AND rs.device_id = $2 AND rs.knowledge_block_id = kb.knowledge_block_id
         WHERE kb.user_id = $1 AND kb.subject_id = $3`,
        [userId, deviceId, subjectId],
      ),
      this.db.select<SourceRow>(
        `SELECT source_id, subject_id, type, server_source_id, local_source_id,
           ingestion_status, ingestion_revision, payload
         FROM sources
         WHERE user_id = $1 AND subject_id = $2 AND deleted_at IS NULL`,
        [userId, subjectId],
      ),
      this.db.select<TaskRow>(
        `SELECT task_id, status, completed_at, payload
         FROM tasks
         WHERE user_id = $1 AND subject_id = $2 AND deleted_at IS NULL`,
        [userId, subjectId],
      ),
      this.db.select<ReviewLifecycleReviewStatsRow>(
        `SELECT r.knowledge_block_id, r.selected_at, r.effective_rating, r.resolution, r.resolved_at
         FROM review_lifecycle_reviews r
         INNER JOIN review_states rs
           ON rs.user_id = r.user_id AND rs.device_id = r.device_id AND rs.knowledge_block_id = r.knowledge_block_id
         WHERE r.user_id = $1 AND r.device_id = $2 AND rs.subject_id = $3`,
        [userId, deviceId, subjectId],
      ),
      this.db.select<ReviewLifecycleCommandStatsRow>(
        `SELECT c.knowledge_block_id, c.client_command_id, c.action, c.occurred_at
         FROM review_lifecycle_commands c
         INNER JOIN review_states rs
           ON rs.user_id = c.user_id AND rs.device_id = c.device_id AND rs.knowledge_block_id = c.knowledge_block_id
         WHERE c.user_id = $1 AND c.device_id = $2 AND rs.subject_id = $3 AND c.action = 'LEARNING_COMPLETED'`,
        [userId, deviceId, subjectId],
      ),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM local_review_intents i
         INNER JOIN knowledge_blocks kb
           ON kb.user_id = i.user_id AND kb.knowledge_block_id = i.knowledge_block_id
         WHERE i.user_id = $1
           AND i.device_id = $2
           AND kb.subject_id = $3
           AND kb.deleted_at IS NULL
           AND i.status IN ('pending', 'inflight', 'conflict', 'error')`,
        [userId, deviceId, subjectId],
      ),
    ])

    const activeBlocks: SubjectBlockStatsRow[] = allBlockRows.filter((row) => !row.deleted_at)

    const canonicalSources = dedupeSources(allSourceRows)
    let fileSourceCount = 0
    let textSourceCount = 0
    let urlSourceCount = 0
    for (const source of canonicalSources) {
      const canonicalType = normalizeSourceType(source.type)
      if (canonicalType === 'FILE') fileSourceCount += 1
      else if (canonicalType === 'TEXT') textSourceCount += 1
      else if (canonicalType === 'URL') urlSourceCount += 1
    }

    let pendingLearningCount = 0
    let reviewingCount = 0
    let masteredCount = 0
    let dueReviewCount = 0
    let scheduledReviewCount = 0
    let newLearningCount = 0

    for (const block of activeBlocks) {
      const unlearned = Number(block.has_state ?? 0) === 0
        || Number(block.needs_learning ?? 1) === 1
        || !block.content_hash
        || block.rs_content_hash !== block.content_hash
      if (unlearned) {
        pendingLearningCount += 1
        const persistedPresent = Number(block.has_state ?? 0) === 1
        const statePresenceKnown = Number(block.history_imported ?? 0) === 1 || Number(block.has_local_create) === 1
        if (!persistedPresent && statePresenceKnown) {
          newLearningCount += 1
        }
        continue
      }
      if (Number(block.mastered ?? 0) === 1) {
        masteredCount += 1
        continue
      }
      reviewingCount += 1
      const hasPendingSelection = Number(block.pending_has_valid_selection ?? 0) === 1 && block.rs_subject_id === subjectId
      if (hasPendingSelection || isDueInstant(block.due_at, nowMs)) {
        dueReviewCount += 1
      } else {
        scheduledReviewCount += 1
      }
    }

    let todoTaskCount = 0
    let inProgressTaskCount = 0
    let doneTaskCount = 0
    let cancelledTaskCount = 0
    let historyComplete = activeBlocks.every((block) => Number(block.history_imported ?? 0) === 1)

    for (const task of allTaskRows) {
      const payload = safeParseObject(task.payload)
      const status = normalizeTaskStatus(task.status ?? payload.status)
      if (status === 'TODO') todoTaskCount += 1
      else if (status === 'IN_PROGRESS') inProgressTaskCount += 1
      else if (status === 'DONE') doneTaskCount += 1
      else if (status === 'CANCELLED') cancelledTaskCount += 1
    }

    // Also inspect completed tasks across all rows (even soft-deleted) matching previous LocalSubjectStats behavior.
    const completedTaskRows = await this.db.select<{ completed_at: string | null; status: string | null; payload: string }>(
      `SELECT completed_at, status, payload
       FROM tasks
       WHERE user_id = $1 AND subject_id = $2`,
      [userId, subjectId],
    )

    const dateRange = recentDateRange(days, resolvedZone, nowMs)
    const dailyByDate = new Map<string, DayBucket>(
      dateRange.map((date) => [
        date,
        {
          date,
          nonSkipReviewEventCount: 0,
          firstLearningKnowledgeBlockCount: 0,
          subsequentReviewKnowledgeBlockCount: 0,
          createdKnowledgeBlockCount: 0,
          completedTaskCount: 0,
          learningCompletionCount: 0,
          studiedIds: new Set<string>(),
          reviewedIds: new Set<string>(),
        },
      ]),
    )

    for (const block of allBlockRows) {
      if (!block.created_at) continue
      const date = dateOnlyInZone(block.created_at, resolvedZone)
      const day = date ? dailyByDate.get(date) : null
      if (day) day.createdKnowledgeBlockCount += 1
    }

    for (const task of completedTaskRows) {
      const payload = safeParseObject(task.payload)
      if (normalizeTaskStatus(task.status ?? payload.status) !== 'DONE') continue
      const completedAt = nonEmptyString(task.completed_at) ?? nonEmptyString(payload.completedAt)
      if (!completedAt) {
        historyComplete = false
        continue
      }
      const date = dateOnlyInZone(completedAt, resolvedZone)
      const day = date ? dailyByDate.get(date) : null
      if (day) day.completedTaskCount += 1
    }

    const seenLearningCommands = new Set<string>()
    for (const command of commandRows) {
      const dedupeKey = `${command.knowledge_block_id}:${command.client_command_id}`
      if (seenLearningCommands.has(dedupeKey)) continue
      seenLearningCommands.add(dedupeKey)
      const date = dateOnlyInZone(command.occurred_at, resolvedZone)
      const day = date ? dailyByDate.get(date) : null
      if (!day) continue
      day.learningCompletionCount += 1
      day.studiedIds.add(command.knowledge_block_id)
    }

    const ratingCounts: SubjectStatsRatingCounts = {
      againCount: 0,
      hardCount: 0,
      goodCount: 0,
      easyCount: 0,
    }
    for (const review of reviewRows) {
      if (!review.resolved_at || !review.effective_rating || review.resolution === 'SUPERSEDED') continue
      const date = dateOnlyInZone(review.selected_at, resolvedZone)
      const day = date ? dailyByDate.get(date) : null
      if (!day) continue
      day.nonSkipReviewEventCount += 1
      if (review.effective_rating === 'AGAIN') ratingCounts.againCount += 1
      else if (review.effective_rating === 'HARD') ratingCounts.hardCount += 1
      else if (review.effective_rating === 'GOOD') ratingCounts.goodCount += 1
      else if (review.effective_rating === 'EASY') ratingCounts.easyCount += 1
      day.studiedIds.add(review.knowledge_block_id)
      day.reviewedIds.add(review.knowledge_block_id)
    }

    const daily: SubjectStatsDaily[] = [...dailyByDate.values()].map((bucket) => ({
      date: bucket.date,
      nonSkipReviewEventCount: bucket.nonSkipReviewEventCount,
      distinctReviewedKnowledgeBlockCount: bucket.reviewedIds.size,
      firstLearningKnowledgeBlockCount: bucket.firstLearningKnowledgeBlockCount,
      subsequentReviewKnowledgeBlockCount: bucket.subsequentReviewKnowledgeBlockCount,
      createdKnowledgeBlockCount: bucket.createdKnowledgeBlockCount,
      completedTaskCount: bucket.completedTaskCount,
      learningCompletionCount: bucket.learningCompletionCount,
      distinctStudiedKnowledgeBlockCount: bucket.studiedIds.size,
    }))

    const overview: SubjectStatsOverview = {
      fileSourceCount,
      textSourceCount,
      urlSourceCount,
      activeKnowledgeBlockCount: activeBlocks.length,
      activeTaskCount: todoTaskCount + inProgressTaskCount + doneTaskCount,
      todoTaskCount,
      inProgressTaskCount,
      doneTaskCount,
      cancelledTaskCount,
      newLearningCount,
      dueReviewCount,
      scheduledReviewCount,
      pendingLearningCount,
      reviewingCount,
      masteredCount,
    }

    return {
      subjectId,
      generatedAt: new Date(nowMs).toISOString(),
      timeZone: resolvedZone,
      from: dateRange[0],
      to: dateRange[dateRange.length - 1],
      overview,
      daily,
      ratingCounts,
      historyCoverage: historyComplete ? 'COMPLETE' : 'INCOMPLETE',
      pendingReviewCommandCount: Number(pendingIntentCountRows[0]?.count ?? 0),
    }
  }

  async getTodayFocusStats(
    userId: string,
    deviceId: string,
    timeZone?: string,
    options: { nowMs?: number; activeRunningSeconds?: number } = {},
  ): Promise<TodayFocusStats> {
    const nowMs = options.nowMs ?? Date.now()
    const resolvedZone = resolveTimeZone(timeZone)
    const todayDate = dateOnlyInZone(nowMs, resolvedZone)!
    const { fromUtc, toUtc } = utcPaddingWindow(todayDate, todayDate)

    const sessionRows = await this.db.select<FocusSessionWindowRow>(
      `SELECT ended_at, duration_seconds, completed
       FROM focus_sessions
       WHERE user_id = $1 AND ended_at >= $2 AND ended_at <= $3`,
      [userId, fromUtc, toUtc],
    )

    let completedCount = 0
    let completedSeconds = 0
    for (const row of sessionRows) {
      if (dateOnlyInZone(row.ended_at, resolvedZone) !== todayDate) continue
      completedSeconds += Math.max(0, Number(row.duration_seconds) || 0)
      if (Number(row.completed) === 1) {
        completedCount += 1
      }
    }

    let activeRunningSeconds = 0
    if (options.activeRunningSeconds !== undefined) {
      activeRunningSeconds = Math.max(0, Math.floor(Number(options.activeRunningSeconds) || 0))
    } else {
      const runtimeRows = await this.db.select<{ state_json: string }>(
        'SELECT state_json FROM pomodoro_timer_state WHERE user_id = $1 AND device_id = $2',
        [userId, deviceId],
      )
      if (runtimeRows[0]?.state_json) {
        activeRunningSeconds = computeActiveRunningFocusSecondsFromJson(runtimeRows[0].state_json, nowMs)
      }
    }

    return {
      date: todayDate,
      timeZone: resolvedZone,
      completedCount,
      completedSeconds,
      activeRunningSeconds,
      totalSeconds: completedSeconds + activeRunningSeconds,
    }
  }

  async getWeeklyStats(
    userId: string,
    deviceId: string,
    fromDate: string,
    toDate: string,
    timeZone?: string,
  ): Promise<{ from: string; to: string; timeZone: string; days: WeeklyStatsDay[] }> {
    const resolvedZone = resolveTimeZone(timeZone)
    const dates = enumerateDateRange(fromDate, toDate)
    if (dates.length === 0) {
      return { from: fromDate, to: toDate, timeZone: resolvedZone, days: [] }
    }

    const { fromUtc, toUtc } = utcPaddingWindow(fromDate, toDate)
    const buckets = new Map<string, WeeklyBucket>(
      dates.map((date) => [
        date,
        {
          date,
          reviewedCount: 0,
          focusSeconds: 0,
          focusCompletedCount: 0,
          completedTaskCount: 0,
          createdKnowledgeCount: 0,
        },
      ]),
    )

    const [focusRows, reviewRows, taskRows, blockRows] = await Promise.all([
      this.db.select<FocusSessionWindowRow>(
        `SELECT ended_at, duration_seconds, completed
         FROM focus_sessions
         WHERE user_id = $1 AND ended_at >= $2 AND ended_at <= $3`,
        [userId, fromUtc, toUtc],
      ),
      this.db.select<{ selected_at: string; resolved_at: string | null; effective_rating: string | null; resolution: string | null }>(
        `SELECT r.selected_at, r.resolved_at, r.effective_rating, r.resolution
         FROM review_lifecycle_reviews r
         WHERE r.user_id = $1 AND r.device_id = $2
           AND r.resolved_at IS NOT NULL
           AND r.effective_rating IS NOT NULL
           AND (r.resolution IS NULL OR r.resolution <> 'SUPERSEDED')
           AND r.selected_at >= $3 AND r.selected_at <= $4`,
        [userId, deviceId, fromUtc, toUtc],
      ),
      this.db.select<{ completed_at: string | null; status: string | null; payload: string }>(
        `SELECT completed_at, status, payload
         FROM tasks
         WHERE user_id = $1 AND completed_at >= $2 AND completed_at <= $3`,
        [userId, fromUtc, toUtc],
      ),
      this.db.select<{ created_at: string | null }>(
        `SELECT kb.created_at
         FROM knowledge_blocks kb
         INNER JOIN subjects s
           ON s.user_id = kb.user_id AND s.subject_id = kb.subject_id AND s.deleted_at IS NULL
         WHERE kb.user_id = $1 AND kb.deleted_at IS NULL AND kb.created_at >= $2 AND kb.created_at <= $3`,
        [userId, fromUtc, toUtc],
      ),
    ])

    for (const row of focusRows) {
      const date = dateOnlyInZone(row.ended_at, resolvedZone)
      const bucket = date ? buckets.get(date) : null
      if (!bucket) continue
      bucket.focusSeconds += Math.max(0, Number(row.duration_seconds) || 0)
      if (Number(row.completed) === 1) bucket.focusCompletedCount += 1
    }

    for (const row of reviewRows) {
      const date = dateOnlyInZone(row.selected_at, resolvedZone)
      const bucket = date ? buckets.get(date) : null
      if (!bucket) continue
      bucket.reviewedCount += 1
    }

    for (const row of taskRows) {
      const payload = safeParseObject(row.payload)
      if (normalizeTaskStatus(row.status ?? payload.status) !== 'DONE') continue
      const completedAt = nonEmptyString(row.completed_at) ?? nonEmptyString(payload.completedAt)
      const date = completedAt ? dateOnlyInZone(completedAt, resolvedZone) : null
      const bucket = date ? buckets.get(date) : null
      if (!bucket) continue
      bucket.completedTaskCount += 1
    }

    for (const row of blockRows) {
      if (!row.created_at) continue
      const date = dateOnlyInZone(row.created_at, resolvedZone)
      const bucket = date ? buckets.get(date) : null
      if (!bucket) continue
      bucket.createdKnowledgeCount += 1
    }

    return {
      from: fromDate,
      to: toDate,
      timeZone: resolvedZone,
      days: [...buckets.values()].map((bucket) => ({
        date: bucket.date,
        reviewedCount: bucket.reviewedCount,
        studySeconds: bucket.focusSeconds,
        focusSeconds: bucket.focusSeconds,
        focusCompletedCount: bucket.focusCompletedCount,
        completedTaskCount: bucket.completedTaskCount,
        createdKnowledgeCount: bucket.createdKnowledgeCount,
      })),
    }
  }

  async getDashboardSummary(
    userId: string,
    deviceId: string,
    options: {
      timeZone?: string
      nowMs?: number
      activeRunningSeconds?: number
      weekFrom?: string
      weekTo?: string
    } = {},
  ): Promise<DashboardSummary> {
    const nowMs = options.nowMs ?? Date.now()
    const resolvedZone = resolveTimeZone(options.timeZone)
    const weekRange = options.weekFrom && options.weekTo
      ? { from: options.weekFrom, to: options.weekTo }
      : currentMondaySundayRange(resolvedZone, nowMs)

    const [
      reviewSummaryBySubject,
      todayFocus,
      allTimeFocusRows,
      weekly,
      activeTaskRows,
      activeSourceRows,
      completedReviewCountRows,
      pendingMutationRows,
      pendingReviewIntentRows,
      pendingFocusRows,
    ] = await Promise.all([
      this.getAllSubjectsReviewSummary(userId, deviceId, nowMs),
      this.getTodayFocusStats(userId, deviceId, resolvedZone, {
        nowMs,
        ...(options.activeRunningSeconds !== undefined ? { activeRunningSeconds: options.activeRunningSeconds } : {}),
      }),
      this.db.select<{ total_seconds: number; completed_count: number }>(
        `SELECT COALESCE(SUM(duration_seconds), 0) AS total_seconds,
                COALESCE(SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END), 0) AS completed_count
         FROM focus_sessions
         WHERE user_id = $1`,
        [userId],
      ),
      this.getWeeklyStats(userId, deviceId, weekRange.from, weekRange.to, resolvedZone),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM tasks t
         LEFT JOIN subjects s
           ON s.user_id = t.user_id AND s.subject_id = t.subject_id
         WHERE t.user_id = $1 AND t.deleted_at IS NULL
           AND (t.subject_id IS NULL OR t.subject_id = '' OR (s.subject_id IS NOT NULL AND s.deleted_at IS NULL))
           AND t.status IN ('TODO', 'IN_PROGRESS', 'pending', 'scheduled', 'learning')`,
        [userId],
      ),
      this.db.select<SourceRow>(
        `SELECT src.source_id, src.subject_id, src.type, src.server_source_id,
           src.local_source_id, src.ingestion_status, src.ingestion_revision, src.payload
         FROM sources src
         INNER JOIN subjects s
           ON s.user_id = src.user_id AND s.subject_id = src.subject_id AND s.deleted_at IS NULL
         WHERE src.user_id = $1 AND src.deleted_at IS NULL`,
        [userId],
      ),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM review_lifecycle_reviews r
         WHERE r.user_id = $1 AND r.device_id = $2
           AND r.resolved_at IS NOT NULL
           AND r.effective_rating IS NOT NULL
           AND (r.resolution IS NULL OR r.resolution <> 'SUPERSEDED')`,
        [userId, deviceId],
      ),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM local_mutations
         WHERE user_id = $1 AND status IN ('pending', 'inflight', 'conflict', 'error')`,
        [userId],
      ),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM local_review_intents
         WHERE user_id = $1 AND device_id = $2 AND status IN ('pending', 'inflight', 'conflict', 'error')`,
        [userId, deviceId],
      ),
      this.db.select<CountRow>(
        `SELECT COUNT(*) AS count
         FROM focus_sessions
         WHERE user_id = $1 AND origin_device_id = $2 AND sync_status = 'pending'`,
        [userId, deviceId],
      ),
    ])

    let activeKnowledgeBlocks = 0
    let dueReviews = 0
    const dueBySubject: Record<string, SubjectDueSummaryCounts> = {}
    for (const [subjectId, counts] of Object.entries(reviewSummaryBySubject)) {
      activeKnowledgeBlocks += counts.totalCount
      dueReviews += counts.dueCount
      if (counts.dueCount > 0 || counts.pendingLearningCount > 0) {
        dueBySubject[subjectId] = {
          dueCount: counts.dueCount,
          pendingLearningCount: counts.pendingLearningCount,
        }
      }
    }

    const activeSources = dedupeSources(activeSourceRows).length
    const pendingSyncCount = Number(pendingMutationRows[0]?.count ?? 0)
      + Number(pendingReviewIntentRows[0]?.count ?? 0)
      + Number(pendingFocusRows[0]?.count ?? 0)

    return {
      overview: {
        activeKnowledgeBlocks,
        activeTasks: Number(activeTaskRows[0]?.count ?? 0),
        dueReviews,
        completedReviewEvents: Number(completedReviewCountRows[0]?.count ?? 0),
        activeSources,
        focusSeconds: Number(allTimeFocusRows[0]?.total_seconds ?? 0),
        focusCompletedCount: Number(allTimeFocusRows[0]?.completed_count ?? 0),
      },
      weekly,
      todayFocus,
      dueBySubject,
      pendingSyncCount,
    }
  }

  async searchLocal(userId: string, query: LocalSearchQuery): Promise<LocalSearchResult> {
    const normalized = query.query.trim()
    if (!normalized) {
      return { query: normalized, items: [] }
    }

    const pattern = `%${escapeSqlLike(normalized.toLowerCase())}%`
    const targetTypes = query.types?.length ? query.types : VALID_SEARCH_TYPES
    const limit = Math.max(1, Math.min(200, Math.floor(query.limit ?? 50)))
    const subjectFilter = query.subjectId?.trim() || null
    const items: LocalSearchResultItem[] = []

    const pushRow = (
      resourceType: LocalSearchResourceType,
      id: string,
      subjectId: string | null,
      title: string,
      snippet: string | null,
      updatedAt: string | null,
    ): void => {
      items.push({ resourceType, id, subjectId, title, snippet, updatedAt })
    }

    if (targetTypes.includes('SUBJECT')) {
      const clauses = [
        'user_id = $1',
        'deleted_at IS NULL',
        `(LOWER(name) LIKE $2 ESCAPE '\\' OR LOWER(COALESCE(description, '')) LIKE $2 ESCAPE '\\')`,
      ]
      const params: unknown[] = [userId, pattern]
      if (subjectFilter) {
        clauses.push('subject_id = $3')
        params.push(subjectFilter)
      }
      const rows = await this.db.select<{ subject_id: string; name: string; description: string | null; updated_at: string | null }>(
        `SELECT subject_id, name, description, updated_at
         FROM subjects
         WHERE ${clauses.join(' AND ')}
         ORDER BY CASE WHEN sort_key IS NULL OR sort_key = '' THEN 1 ELSE 0 END ASC, sort_key ASC, name ASC
         LIMIT $${params.length + 1}`,
        [...params, limit],
      )
      for (const row of rows) {
        pushRow('SUBJECT', row.subject_id, row.subject_id, row.name, row.description, row.updated_at)
      }
    }

    if (targetTypes.includes('SOURCE')) {
      const clauses = [
        'src.user_id = $1',
        'src.deleted_at IS NULL',
        `LOWER(src.title) LIKE $2 ESCAPE '\\'`,
      ]
      const params: unknown[] = [userId, pattern]
      if (subjectFilter) {
        clauses.push('src.subject_id = $3')
        params.push(subjectFilter)
      }
      const rows = await this.db.select<{
        source_id: string
        subject_id: string | null
        title: string
        type: string | null
        server_source_id: string | null
        local_source_id: string | null
        payload_server_source_id: string | null
        payload_local_source_id: string | null
        raw_id: string | null
        created_at: string | null
        updated_at: string | null
      }>(
        `SELECT src.source_id, src.subject_id, src.title, src.type,
                src.server_source_id, src.local_source_id,
                json_extract(src.payload, '$.serverSourceId') AS payload_server_source_id,
                json_extract(src.payload, '$.localSourceId') AS payload_local_source_id,
                json_extract(src.payload, '$.id') AS raw_id,
                COALESCE(src.created_at, json_extract(src.payload, '$.createdAt')) AS created_at,
                src.updated_at
         FROM sources src
         INNER JOIN subjects s
           ON s.user_id = src.user_id AND s.subject_id = src.subject_id AND s.deleted_at IS NULL
         WHERE ${clauses.join(' AND ')}`,
        params,
      )
      const sortedForDedupe = [...rows].sort((a, b) => {
        const aTime = a.created_at ? Date.parse(a.created_at) : 0
        const bTime = b.created_at ? Date.parse(b.created_at) : 0
        const diff = (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0)
        if (diff !== 0) return diff
        return b.source_id.localeCompare(a.source_id)
      })
      const dedupedRows = dedupeSources(sortedForDedupe)
        .sort((a, b) => {
          const aUpdated = a.updated_at ?? ''
          const bUpdated = b.updated_at ?? ''
          if (aUpdated !== bUpdated) return bUpdated.localeCompare(aUpdated)
          return a.source_id.localeCompare(b.source_id)
        })
        .slice(0, limit)
      for (const row of dedupedRows) {
        pushRow('SOURCE', row.source_id, row.subject_id, row.title, normalizeSourceType(row.type), row.updated_at)
      }
    }

    if (targetTypes.includes('KNOWLEDGE_BLOCK')) {
      const clauses = [
        'kb.user_id = $1',
        'kb.deleted_at IS NULL',
        `(LOWER(kb.title) LIKE $2 ESCAPE '\\'
          OR LOWER(COALESCE(kb.content, '')) LIKE $2 ESCAPE '\\')`,
      ]
      const params: unknown[] = [userId, pattern]
      if (subjectFilter) {
        clauses.push('kb.subject_id = $3')
        params.push(subjectFilter)
      }
      const rows = await this.db.select<{ knowledge_block_id: string; subject_id: string | null; title: string; content: string | null; updated_at: string | null }>(
        `SELECT kb.knowledge_block_id, kb.subject_id, kb.title, kb.content, kb.updated_at
         FROM knowledge_blocks kb
         INNER JOIN subjects s
           ON s.user_id = kb.user_id AND s.subject_id = kb.subject_id AND s.deleted_at IS NULL
         WHERE ${clauses.join(' AND ')}
         ORDER BY kb.updated_at DESC, kb.knowledge_block_id ASC
         LIMIT $${params.length + 1}`,
        [...params, limit],
      )
      for (const row of rows) {
        const snippet = row.content ? row.content.slice(0, 120) : null
        pushRow('KNOWLEDGE_BLOCK', row.knowledge_block_id, row.subject_id, row.title, snippet, row.updated_at)
      }
    }

    if (targetTypes.includes('TASK')) {
      const clauses = [
        't.user_id = $1',
        't.deleted_at IS NULL',
        `(t.subject_id IS NULL OR t.subject_id = '' OR (s.subject_id IS NOT NULL AND s.deleted_at IS NULL))`,
        `(LOWER(t.title) LIKE $2 ESCAPE '\\' OR LOWER(COALESCE(t.description, '')) LIKE $2 ESCAPE '\\')`,
      ]
      const params: unknown[] = [userId, pattern]
      if (subjectFilter) {
        clauses.push('t.subject_id = $3')
        params.push(subjectFilter)
      }
      const rows = await this.db.select<{ task_id: string; subject_id: string | null; title: string; status: string | null; updated_at: string | null }>(
        `SELECT t.task_id, t.subject_id, t.title, t.status, t.updated_at
         FROM tasks t
         LEFT JOIN subjects s
           ON s.user_id = t.user_id AND s.subject_id = t.subject_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY t.updated_at DESC, t.task_id ASC
         LIMIT $${params.length + 1}`,
        [...params, limit],
      )
      for (const row of rows) {
        pushRow('TASK', row.task_id, row.subject_id, row.title, row.status, row.updated_at)
      }
    }

    if (targetTypes.includes('NOTE')) {
      const clauses = [
        'n.user_id = $1',
        'n.deleted_at IS NULL',
        `(LOWER(n.title) LIKE $2 ESCAPE '\\' OR LOWER(COALESCE(n.content_markdown, '')) LIKE $2 ESCAPE '\\')`,
      ]
      const params: unknown[] = [userId, pattern]
      if (subjectFilter) {
        clauses.push('n.subject_id = $3')
        params.push(subjectFilter)
      }
      const rows = await this.db.select<{ note_id: string; subject_id: string | null; title: string; content_markdown: string | null; updated_at: string | null }>(
        `SELECT n.note_id, n.subject_id, n.title, n.content_markdown, n.updated_at
         FROM notes n
         INNER JOIN subjects s
           ON s.user_id = n.user_id AND s.subject_id = n.subject_id AND s.deleted_at IS NULL
         WHERE ${clauses.join(' AND ')}
         ORDER BY n.updated_at DESC, n.note_id ASC
         LIMIT $${params.length + 1}`,
        [...params, limit],
      )
      for (const row of rows) {
        const snippet = row.content_markdown ? row.content_markdown.slice(0, 120) : null
        pushRow('NOTE', row.note_id, row.subject_id, row.title, snippet, row.updated_at)
      }
    }

    if (!(targetTypes.length === 1 && targetTypes[0] === 'SUBJECT')) {
      items.sort((left, right) => {
        const leftTime = left.updatedAt ?? ''
        const rightTime = right.updatedAt ?? ''
        if (leftTime !== rightTime) return rightTime.localeCompare(leftTime)
        return left.id.localeCompare(right.id)
      })
    }

    return {
      query: normalized,
      items: items.slice(0, limit),
    }
  }

  async getSubjectOverviewStaleness(
    userId: string,
    deviceId: string,
    subjectId: string,
  ): Promise<SubjectOverviewStaleness> {
    const [sourceRows, cachedSubjectRows] = await Promise.all([
      this.db.select<SourceRow>(
        `SELECT source_id, subject_id, type, server_source_id, local_source_id,
           ingestion_status, ingestion_revision, payload
         FROM sources
         WHERE user_id = $1 AND subject_id = $2 AND deleted_at IS NULL`,
        [userId, subjectId],
      ),
      this.db.select<{ input_fingerprint: string | null; status: string }>(
        `SELECT input_fingerprint, status
         FROM ai_overview_cache
         WHERE user_id = $1 AND device_id = $2 AND scope_type = 'SUBJECT' AND scope_id = $3 AND revision_key = 'subject-v1'`,
        [userId, deviceId, subjectId],
      ),
    ])

    const cachedSubject = cachedSubjectRows[0] ?? null
    const cachedFingerprint = cachedSubject?.input_fingerprint ?? null

    const readyFileSources = dedupeSources(sourceRows).filter((source) => {
      const payload = safeParseObject(source.payload)
      const status = source.ingestion_status ?? nonEmptyString(payload.ingestionStatus)
      const revision = source.ingestion_revision ?? nonEmptyString(payload.ingestionRevision)
      return normalizeSourceType(source.type ?? payload.type) === 'FILE'
        && status === 'READY'
        && Boolean(revision)
    })

    if (readyFileSources.length === 0) {
      return {
        subjectId,
        isStale: cachedSubject?.status === 'READY',
        reason: 'NO_READY_SOURCES',
        readyFileCount: 0,
        currentFingerprint: null,
        cachedFingerprint,
      }
    }

    const fileCacheRows = await this.db.select<{
      scope_id: string
      revision_key: string
      outline_markdown: string | null
      summary_markdown: string | null
      status: string
    }>(
      `SELECT scope_id, revision_key, outline_markdown, summary_markdown, status
       FROM ai_overview_cache
       WHERE user_id = $1 AND device_id = $2 AND scope_type = 'FILE'`,
      [userId, deviceId],
    )

    const fileCacheByKey = new Map<string, { outlineMarkdown: string | null; summaryMarkdown: string | null }>()
    for (const row of fileCacheRows) {
      const outline = row.outline_markdown ?? null
      const summary = row.summary_markdown ?? null
      if ((outline ?? '').trim().length > 0 || (summary ?? '').trim().length > 0) {
        fileCacheByKey.set(`${row.scope_id}:${row.revision_key}`, {
          outlineMarkdown: outline,
          summaryMarkdown: summary,
        })
      }
    }

    const usableFiles: SubjectFingerprintFileInput[] = []
    for (const source of readyFileSources) {
      const payload = safeParseObject(source.payload)
      const revision = (source.ingestion_revision ?? nonEmptyString(payload.ingestionRevision))!
      const cachedPart = fileCacheByKey.get(`${source.source_id}:${revision}`)
      if (!cachedPart) continue
      usableFiles.push({
        sourceId: source.source_id,
        ingestionRevision: revision,
        outlineMarkdown: cachedPart.outlineMarkdown,
        summaryMarkdown: cachedPart.summaryMarkdown,
      })
    }

    const currentFingerprint = usableFiles.length > 0
      ? computeSubjectInputFingerprintSync(usableFiles)
      : null

    if (!cachedSubject || cachedSubject.status !== 'READY' || !cachedFingerprint) {
      return {
        subjectId,
        isStale: false,
        reason: 'NOT_GENERATED',
        readyFileCount: readyFileSources.length,
        currentFingerprint,
        cachedFingerprint,
      }
    }

    const matches = usableFiles.length === readyFileSources.length
      && Boolean(currentFingerprint)
      && currentFingerprint === cachedFingerprint
    return {
      subjectId,
      isStale: !matches,
      reason: matches ? 'CURRENT' : 'MANIFEST_CHANGED',
      readyFileCount: readyFileSources.length,
      currentFingerprint,
      cachedFingerprint,
    }
  }

  async getSubjectResourceCounts(userId: string): Promise<Record<string, SubjectResourceCounts>> {
    const [blockRows, taskRows, noteRows, sourceRows] = await Promise.all([
      this.db.select<{ subject_id: string; count: number }>(
        `SELECT subject_id, COUNT(*) AS count
         FROM knowledge_blocks
         WHERE user_id = $1 AND deleted_at IS NULL AND subject_id IS NOT NULL AND subject_id <> ''
         GROUP BY subject_id`,
        [userId],
      ),
      this.db.select<{ subject_id: string; count: number }>(
        `SELECT subject_id, COUNT(*) AS count
         FROM tasks
         WHERE user_id = $1 AND deleted_at IS NULL AND subject_id IS NOT NULL AND subject_id <> ''
           AND UPPER(COALESCE(status, '')) <> 'CANCELLED'
         GROUP BY subject_id`,
        [userId],
      ),
      this.db.select<{ subject_id: string; count: number }>(
        `SELECT subject_id, COUNT(*) AS count
         FROM notes
         WHERE user_id = $1 AND deleted_at IS NULL AND subject_id IS NOT NULL AND subject_id <> ''
         GROUP BY subject_id`,
        [userId],
      ),
      this.db.select<{
        source_id: string
        subject_id: string
        type: string | null
        server_source_id: string | null
        local_source_id: string | null
        payload_server_source_id: string | null
        payload_local_source_id: string | null
        raw_id: string | null
      }>(
        `SELECT source_id, subject_id, type, server_source_id, local_source_id,
                json_extract(payload, '$.serverSourceId') AS payload_server_source_id,
                json_extract(payload, '$.localSourceId') AS payload_local_source_id,
                json_extract(payload, '$.id') AS raw_id
         FROM sources
         WHERE user_id = $1 AND deleted_at IS NULL AND subject_id IS NOT NULL AND subject_id <> ''`,
        [userId],
      ),
    ])

    const counts: Record<string, SubjectResourceCounts> = {}
    const ensureEntry = (subjectId: string): SubjectResourceCounts => {
      let entry = counts[subjectId]
      if (!entry) {
        entry = { blockCount: 0, fileCount: 0, taskCount: 0, noteCount: 0 }
        counts[subjectId] = entry
      }
      return entry
    }
    for (const row of blockRows) ensureEntry(row.subject_id).blockCount = Number(row.count ?? 0)
    for (const row of taskRows) ensureEntry(row.subject_id).taskCount = Number(row.count ?? 0)
    for (const row of noteRows) ensureEntry(row.subject_id).noteCount = Number(row.count ?? 0)
    for (const source of dedupeSources(sourceRows)) {
      ensureEntry(source.subject_id).fileCount += 1
    }
    return counts
  }
}
