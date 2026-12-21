import { computed, ref } from 'vue'
import {
  classifyReviewCard,
  computeKnowledgeBlockContentHashSync,
  computeRetrievability,
  elapsedDaysBetween,
  formatLocalDate,
  FSRS6_MASTERED_STABILITY_DAYS,
  isSubjectConcluded,
  previewFsrs6Intervals,
  type Fsrs6IntervalPreview,
  type ReviewCardBucket,
  type ReviewRating,
  type ReviewStateRecord,
  type ReviewSubjectSetting,
} from '@/services/localCore'
import type { KnowledgeBlockModel } from '@/services/domainMappers'
import type { ReviewScopeFilter } from './reviewMessages'

export interface ReviewSessionItem {
  blockId: string
  isRetry: boolean
}

export interface ReviewSessionHistoryEntry {
  blockId: string
  blockTitle: string
  rating: ReviewRating | 'ARCHIVE' | 'REOPEN'
  eventId: string | null
  scheduledDays: number
  practiceOnly: boolean
  wasMasteredBefore: boolean
  isMasteredAfter: boolean
  previousState: ReviewStateRecord | null
  previousQueue: ReviewSessionItem[]
  previousPassedCount: number
}

export interface ReviewBlockMeta {
  block: KnowledgeBlockModel
  contentHash: string
  state: ReviewStateRecord | null
  bucket: ReviewCardBucket
  retrievability: number | null
}

export function buildReviewQueue(
  metas: readonly ReviewBlockMeta[],
  scope: ReviewScopeFilter,
  sourceId: string | null,
): ReviewSessionItem[] {
  const scoped = sourceId
    ? metas.filter((meta) => meta.block.sourceFileId === sourceId)
    : metas

  const byLowestR = (left: ReviewBlockMeta, right: ReviewBlockMeta) =>
    (left.retrievability ?? 0) - (right.retrievability ?? 0)

  if (scope === 'learning') {
    return scoped
      .filter((meta) => meta.bucket === 'learning')
      .map((meta) => ({ blockId: meta.block.id, isRetry: false }))
  }
  if (scope === 'due') {
    const due = scoped.filter((meta) => meta.bucket === 'due').sort(byLowestR)
    const reviewing = scoped.filter((meta) => meta.bucket === 'reviewing').sort(byLowestR)
    return [...due, ...reviewing]
      .map((meta) => ({ blockId: meta.block.id, isRetry: false }))
  }
  if (scope === 'mastered') {
    return scoped
      .filter((meta) => meta.bucket === 'mastered')
      .sort(byLowestR)
      .map((meta) => ({ blockId: meta.block.id, isRetry: false }))
  }
  if (scope === 'all') {
    const due = scoped.filter((meta) => meta.bucket === 'due').sort(byLowestR)
    const learning = scoped.filter((meta) => meta.bucket === 'learning')
    const reviewing = scoped.filter((meta) => meta.bucket === 'reviewing').sort(byLowestR)
    const mastered = scoped.filter((meta) => meta.bucket === 'mastered').sort(byLowestR)
    return [...due, ...learning, ...reviewing, ...mastered]
      .map((meta) => ({ blockId: meta.block.id, isRetry: false }))
  }
  // smart stream: due (lowest R) -> new learning -> reviewing (lowest R)
  const due = scoped.filter((meta) => meta.bucket === 'due').sort(byLowestR)
  const learning = scoped.filter((meta) => meta.bucket === 'learning')
  const reviewing = scoped.filter((meta) => meta.bucket === 'reviewing').sort(byLowestR)
  return [...due, ...learning, ...reviewing]
    .map((meta) => ({ blockId: meta.block.id, isRetry: false }))
}

export function buildReviewBlockMetas(
  blocks: readonly KnowledgeBlockModel[],
  states: readonly ReviewStateRecord[],
  setting: ReviewSubjectSetting | null | undefined,
  nowMs: number,
): ReviewBlockMeta[] {
  const stateMap = new Map(states.map((state) => [state.knowledgeBlockId, state]))
  const todayLocalDate = formatLocalDate(nowMs)
  const concluded = isSubjectConcluded(setting, todayLocalDate)

  return blocks.map((block) => {
    const contentHash = computeKnowledgeBlockContentHashSync({ content: block.content ?? '' }) ?? ''
    const rawState = stateMap.get(block.id) ?? null
    const validState = rawState && rawState.contentHash === contentHash ? rawState : null
    const bucket = classifyReviewCard(validState, contentHash, nowMs, concluded)
    const retrievability = validState && validState.state !== 'NEW' && validState.lastReviewedAt
      ? computeRetrievability(validState.stability, elapsedDaysBetween(validState.lastReviewedAt, nowMs))
      : null
    return {
      block,
      contentHash,
      state: validState,
      bucket,
      retrievability,
    }
  })
}

export function useReviewSession() {
  const active = ref(false)
  const showSummary = ref(false)
  const practiceOnly = ref(false)
  const scopeFilter = ref<ReviewScopeFilter>('smart')
  const sourceFilterId = ref<string | null>(null)
  const queue = ref<ReviewSessionItem[]>([])
  const revealed = ref(false)
  const cardShownAtMs = ref(0)
  const history = ref<ReviewSessionHistoryEntry[]>([])
  const passedCount = ref(0)
  const milestoneVisible = ref(false)
  const isSubmitting = ref(false)
  const actionError = ref<string | null>(null)

  const currentItem = computed<ReviewSessionItem | null>(() => queue.value[0] ?? null)
  const ratingCounts = computed(() => {
    const counts: Record<ReviewRating, number> = { AGAIN: 0, HARD: 0, GOOD: 0, EASY: 0 }
    for (const entry of history.value) {
      if (entry.rating === 'AGAIN' || entry.rating === 'HARD' || entry.rating === 'GOOD' || entry.rating === 'EASY') {
        counts[entry.rating] += 1
      }
    }
    return counts
  })
  const newlyMasteredCount = computed(() =>
    history.value.filter((entry) => !entry.practiceOnly && !entry.wasMasteredBefore && entry.isMasteredAfter).length,
  )
  const canUndo = computed(() => history.value.length > 0 && !isSubmitting.value)

  function startSession(
    metas: readonly ReviewBlockMeta[],
    options: { scope: ReviewScopeFilter; sourceId: string | null; practiceOnly: boolean; startBlockId?: string },
  ): boolean {
    const ordered = buildReviewQueue(metas, options.scope, options.sourceId)
    if (ordered.length === 0) return false
    const startIdx = options.startBlockId
      ? ordered.findIndex((item) => item.blockId === options.startBlockId)
      : -1
    const nextQueue = startIdx > 0
      ? [ordered[startIdx], ...ordered.slice(0, startIdx), ...ordered.slice(startIdx + 1)]
      : ordered
    scopeFilter.value = options.scope
    sourceFilterId.value = options.sourceId
    practiceOnly.value = options.practiceOnly
    queue.value = nextQueue
    revealed.value = false
    cardShownAtMs.value = Date.now()
    history.value = []
    passedCount.value = 0
    milestoneVisible.value = false
    actionError.value = null
    showSummary.value = false
    active.value = true
    return true
  }

  function appendWeakCards(metas: readonly ReviewBlockMeta[]): boolean {
    const scoped = sourceFilterId.value
      ? metas.filter((meta) => meta.block.sourceFileId === sourceFilterId.value)
      : metas
    const existingIds = new Set(queue.value.map((item) => item.blockId))
    const byLowestR = (left: ReviewBlockMeta, right: ReviewBlockMeta) =>
      (left.retrievability ?? 0) - (right.retrievability ?? 0)
    const candidates = scoped
      .filter((meta) => !existingIds.has(meta.block.id) && meta.bucket !== 'mastered')
      .sort(byLowestR)
    const fallback = candidates.length > 0
      ? candidates
      : scoped.filter((meta) => !existingIds.has(meta.block.id)).sort(byLowestR)
    if (fallback.length === 0) return false
    queue.value = [
      ...queue.value,
      ...fallback.map((meta) => ({ blockId: meta.block.id, isRetry: false })),
    ]
    showSummary.value = false
    revealed.value = false
    cardShownAtMs.value = Date.now()
    milestoneVisible.value = false
    return true
  }

  function pruneMissingBlocks(validBlockIds: ReadonlySet<string>): void {
    if (!active.value || showSummary.value) return
    const nextQueue = queue.value.filter((item) => validBlockIds.has(item.blockId))
    if (nextQueue.length === queue.value.length) return
    const currentChanged = queue.value[0]?.blockId !== nextQueue[0]?.blockId
    queue.value = nextQueue
    if (nextQueue.length === 0) {
      if (history.value.length > 0) {
        showSummary.value = true
        milestoneVisible.value = false
      } else {
        exitToDashboard()
      }
      return
    }
    if (currentChanged) {
      revealed.value = false
      cardShownAtMs.value = Date.now()
    }
  }

  function reveal(): void {
    if (!currentItem.value) return
    revealed.value = true
  }

  function computePreviews(
    meta: ReviewBlockMeta | null,
    courseEndDate: string | null,
    nowMs = Date.now(),
  ): Record<ReviewRating, Fsrs6IntervalPreview> | null {
    if (!meta) return null
    const nowIso = new Date(nowMs).toISOString()
    const snapshot = meta.state
      ? {
          state: meta.state.state,
          difficulty: meta.state.difficulty,
          stability: meta.state.stability,
          dueAt: meta.state.dueAt,
          lastReviewedAt: meta.state.lastReviewedAt,
          reps: meta.state.reps,
          lapses: meta.state.lapses,
        }
      : null
    return previewFsrs6Intervals(snapshot, nowIso, formatLocalDate(nowMs), courseEndDate)
  }

  function advanceAfterAction(params: {
    item: ReviewSessionItem
    meta: ReviewBlockMeta
    rating: ReviewRating | 'ARCHIVE' | 'REOPEN'
    eventId: string | null
    scheduledDays: number
    nextState: ReviewStateRecord | null
  }): void {
    const previousQueue = [...queue.value]
    const previousPassedCount = passedCount.value
    const rest = queue.value.slice(1)
    const shouldRequeue = params.rating === 'AGAIN' || params.rating === 'HARD'
    if (shouldRequeue) {
      const insertAt = Math.min(rest.length, params.rating === 'AGAIN' ? 2 : 4)
      rest.splice(insertAt, 0, { blockId: params.item.blockId, isRetry: true })
    } else {
      passedCount.value += 1
    }

    const wasMasteredBefore = params.meta.bucket === 'mastered'
    const isMasteredAfter = Boolean(
      params.nextState
      && (params.nextState.state === 'ARCHIVED'
        || (params.nextState.state === 'REVIEW' && params.nextState.stability >= FSRS6_MASTERED_STABILITY_DAYS)),
    )

    history.value = [
      ...history.value,
      {
        blockId: params.item.blockId,
        blockTitle: params.meta.block.title,
        rating: params.rating,
        eventId: params.eventId,
        scheduledDays: params.scheduledDays,
        practiceOnly: practiceOnly.value,
        wasMasteredBefore,
        isMasteredAfter,
        previousState: params.meta.state,
        previousQueue,
        previousPassedCount,
      },
    ]

    queue.value = rest
    revealed.value = false
    cardShownAtMs.value = Date.now()

    if (!shouldRequeue && passedCount.value > 0 && passedCount.value % 10 === 0 && rest.length > 0) {
      milestoneVisible.value = true
    } else if (shouldRequeue) {
      milestoneVisible.value = false
    }

    if (rest.length === 0) {
      showSummary.value = true
      milestoneVisible.value = false
    }
  }

  function popUndoEntry(): ReviewSessionHistoryEntry | null {
    if (history.value.length === 0) return null
    const entry = history.value[history.value.length - 1]
    history.value = history.value.slice(0, -1)
    queue.value = entry.previousQueue
    passedCount.value = entry.previousPassedCount
    revealed.value = true
    showSummary.value = false
    milestoneVisible.value = false
    cardShownAtMs.value = Date.now()
    return entry
  }

  function finishToSummary(): void {
    if (history.value.length > 0) {
      showSummary.value = true
      milestoneVisible.value = false
      return
    }
    exitToDashboard()
  }

  function exitToDashboard(): void {
    active.value = false
    showSummary.value = false
    queue.value = []
    revealed.value = false
    milestoneVisible.value = false
    actionError.value = null
  }

  function elapsedDurationSeconds(nowMs = Date.now()): number {
    if (cardShownAtMs.value <= 0) return 0
    return Math.min(86400, Math.max(0, Math.round((nowMs - cardShownAtMs.value) / 1000)))
  }

  return {
    active,
    showSummary,
    practiceOnly,
    scopeFilter,
    sourceFilterId,
    queue,
    revealed,
    history,
    passedCount,
    milestoneVisible,
    isSubmitting,
    actionError,
    currentItem,
    ratingCounts,
    newlyMasteredCount,
    canUndo,
    startSession,
    appendWeakCards,
    pruneMissingBlocks,
    reveal,
    computePreviews,
    advanceAfterAction,
    popUndoEntry,
    finishToSummary,
    exitToDashboard,
    elapsedDurationSeconds,
  }
}
