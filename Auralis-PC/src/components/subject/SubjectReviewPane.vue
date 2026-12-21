<template>
  <section class="subject-review-pane">
    <ReviewSessionView
      v-if="session.active.value && !session.showSummary.value && currentMeta && currentItem"
      :subject-name="currentSubjectName"
      :meta="currentMeta"
      :source-name="currentSourceName"
      :is-retry="currentItem.isRetry"
      :practice-only="session.practiceOnly.value"
      :revealed="session.revealed.value"
      :passed-count="session.passedCount.value"
      :remaining-count="session.queue.value.length"
      :previews="currentPreviews"
      :can-undo="session.canUndo.value"
      :is-submitting="session.isSubmitting.value"
      :milestone-visible="session.milestoneVisible.value"
      :milestone-count="session.passedCount.value"
      :action-error="session.actionError.value"
      @reveal="session.reveal()"
      @rate="handleRate"
      @undo="handleUndo"
      @archive="handleArchive"
      @reopen="handleReopen"
      @finish="session.finishToSummary()"
      @dismiss-milestone="session.milestoneVisible.value = false"
      @dismiss-error="session.actionError.value = null"
    />

    <ReviewSessionSummary
      v-else-if="session.active.value && session.showSummary.value"
      :history="session.history.value"
      :rating-counts="session.ratingCounts.value"
      :newly-mastered-count="session.newlyMasteredCount.value"
      :practice-only="session.practiceOnly.value"
      :can-continue-weak="canContinueWeak"
      @continue-weak="handleContinueWeak"
      @back="session.exitToDashboard()"
    />

    <ReviewDashboard
      v-else
      :subject-name="currentSubjectName"
      :total-count="metas.length"
      :learning-count="counts.learning"
      :reviewing-count="counts.reviewing"
      :due-count="counts.due"
      :mastered-count="counts.mastered"
      :concluded="isConcluded"
      :course-end-date="courseEndDate"
      :course-end-remaining-days="courseEndRemainingDays"
      :course-end-expired="courseEndExpired"
      :is-updating-setting="isUpdatingSetting"
      :scope-filter="session.scopeFilter.value"
      :source-filter-id="session.sourceFilterId.value"
      :practice-only="session.practiceOnly.value"
      :source-options="sourceOptions"
      :scope-counts="scopeCounts"
      :matched-count="matchedCount"
      :preview-items="previewItems"
      :conflict-blocks="conflictBlocks"
      :adopting-conflict-ids="adoptingConflictIds"
      :sync-error="syncStore.reviewSyncError"
      :state-error="combinedError"
      :is-loading="isLoading"
      @update:scope-filter="session.scopeFilter.value = $event"
      @update:source-filter-id="session.sourceFilterId.value = $event"
      @update:practice-only="session.practiceOnly.value = $event"
      @start="handleStart"
      @start-from-card="handleStartFromCard"
      @toggle-conclude="handleToggleConclude"
      @adopt-conflict="handleAdoptConflict"
      @retry="loadAllData"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { t } from '@/i18n'
import {
  formatLocalDate,
  isSubjectConcluded,
  SyncScopeChangedError,
  type ReviewRating,
} from '@/services/localCore'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import { useAuthStore } from '@/store/useAuthStore'
import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useReviewStore } from '@/store/useReviewStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useSyncStore } from '@/store/useSyncStore'
import ReviewDashboard from './review/ReviewDashboard.vue'
import ReviewSessionSummary from './review/ReviewSessionSummary.vue'
import ReviewSessionView from './review/ReviewSessionView.vue'
import { reviewMessages, type ReviewScopeFilter } from './review/reviewMessages'
import { buildReviewBlockMetas, buildReviewQueue, useReviewSession, type ReviewBlockMeta } from './review/useReviewSession'

const props = defineProps<{
  subjectId: string
  initialReviewState?: 'learning' | 'reviewing' | 'due' | 'mastered' | null
}>()

const authStore = useAuthStore()
const knowledgeStore = useKnowledgeStore()
const sourceStore = useSourceStore()
const reviewStore = useReviewStore()
const subjectStore = useSubjectStore()
const syncStore = useSyncStore()
const session = useReviewSession()

const nowMs = ref(Date.now())
const isLoadingBlocks = ref(false)
const localBlocksError = ref<string | null>(null)
const isUpdatingSetting = ref(false)
const adoptingConflictIds = ref<Set<string>>(new Set())
const localError = ref<string | null>(null)

let isMounted = true
let loadSeq = 0
let clockTimer: ReturnType<typeof setInterval> | null = null

function mapInitialScope(value?: 'learning' | 'reviewing' | 'due' | 'mastered' | null): ReviewScopeFilter {
  if (value === 'learning') return 'learning'
  if (value === 'due' || value === 'reviewing') return 'due'
  if (value === 'mastered') return 'mastered'
  return 'smart'
}

function parseUtcDayNumber(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`)
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null
}

function sameScope(subjectId: string, loginGeneration: symbol): boolean {
  return isMounted
    && props.subjectId === subjectId
    && authStore.loginGeneration === loginGeneration
}

const currentSubject = computed(() =>
  subjectStore.subjects.find((subject) => subject.id === props.subjectId) ?? null,
)
const currentSubjectName = computed(() =>
  currentSubject.value?.name || t(reviewMessages.title),
)
const activeBlocks = computed(() =>
  knowledgeStore.blocksForSubject(props.subjectId),
)
const subjectSources = computed(() =>
  sourceStore.sources.filter((source) => source.subjectId === props.subjectId),
)
const sourceNameById = computed(() =>
  new Map(subjectSources.value.map((source) => [source.id, source.name])),
)
const sourceOptions = computed(() => {
  const referencedIds = new Set(
    activeBlocks.value
      .map((block) => block.sourceFileId)
      .filter((id): id is string => Boolean(id)),
  )
  return subjectSources.value
    .filter((source) => referencedIds.has(source.id))
    .map((source) => ({ id: source.id, name: source.name }))
})

const currentSetting = computed(() =>
  reviewStore.subjectSettingsBySubjectId[props.subjectId] ?? null,
)
const courseEndDate = computed(() => currentSetting.value?.courseEndDate ?? null)
const todayLocalDate = computed(() => formatLocalDate(nowMs.value))
const isConcluded = computed(() =>
  isSubjectConcluded(currentSetting.value, todayLocalDate.value),
)
const courseEndRemainingDays = computed<number | null>(() => {
  if (!courseEndDate.value) return null
  const today = parseUtcDayNumber(todayLocalDate.value)
  const end = parseUtcDayNumber(courseEndDate.value)
  if (today === null || end === null || today > end) return null
  return end - today
})
const courseEndExpired = computed(() => {
  if (!courseEndDate.value) return false
  return todayLocalDate.value > courseEndDate.value
})

const subjectStates = computed(() =>
  reviewStore.subjectStatesBySubjectId[props.subjectId] ?? [],
)
const metas = computed<ReviewBlockMeta[]>(() =>
  buildReviewBlockMetas(activeBlocks.value, subjectStates.value, currentSetting.value, nowMs.value),
)
const metaById = computed(() =>
  new Map(metas.value.map((meta) => [meta.block.id, meta])),
)

const counts = computed(() => {
  let learning = 0
  let reviewing = 0
  let due = 0
  let mastered = 0
  for (const meta of metas.value) {
    if (meta.bucket === 'learning') learning += 1
    else if (meta.bucket === 'due') {
      due += 1
      reviewing += 1
    } else if (meta.bucket === 'reviewing') reviewing += 1
    else mastered += 1
  }
  return { learning, reviewing, due, mastered }
})

const filteredBySource = computed(() => {
  const sourceId = session.sourceFilterId.value
  return sourceId ? metas.value.filter((meta) => meta.block.sourceFileId === sourceId) : metas.value
})

const scopeCounts = computed<Record<ReviewScopeFilter, number>>(() => {
  const scoped = filteredBySource.value
  let learning = 0
  let dueOrReviewing = 0
  let mastered = 0
  for (const meta of scoped) {
    if (meta.bucket === 'learning') learning += 1
    else if (meta.bucket === 'due' || meta.bucket === 'reviewing') dueOrReviewing += 1
    else mastered += 1
  }
  return {
    smart: learning + dueOrReviewing,
    learning,
    due: dueOrReviewing,
    mastered,
    all: scoped.length,
  }
})

const matchedCount = computed(() => scopeCounts.value[session.scopeFilter.value])

const previewItems = computed(() => {
  const ordered = buildReviewQueue(metas.value, session.scopeFilter.value, session.sourceFilterId.value)
  return ordered.flatMap((item) => {
    const meta = metaById.value.get(item.blockId)
    if (!meta) return []
    const sourceId = meta.block.sourceFileId
    const sourceName = (sourceId && sourceNameById.value.get(sourceId))
      || meta.block.source
      || t(reviewMessages.unclassifiedSource)
    return [{
      id: meta.block.id,
      title: meta.block.title,
      sourceName,
      bucket: meta.bucket,
      retrievability: meta.retrievability,
    }]
  })
})

const conflictBlocks = computed(() => {
  const blockMap = new Map(activeBlocks.value.map((block) => [block.id, block]))
  return reviewStore.conflictBlockIds
    .map((id) => blockMap.get(id))
    .filter((block): block is NonNullable<typeof block> => Boolean(block))
    .map((block) => ({ id: block.id, title: block.title }))
})

const currentItem = computed(() => session.currentItem.value)
const currentMeta = computed<ReviewBlockMeta | null>(() => {
  const item = currentItem.value
  return item ? metaById.value.get(item.blockId) ?? null : null
})
const currentSourceName = computed(() => {
  const sourceId = currentMeta.value?.block.sourceFileId
  if (sourceId && sourceNameById.value.has(sourceId)) {
    return sourceNameById.value.get(sourceId) ?? t(reviewMessages.unclassifiedSource)
  }
  return currentMeta.value?.block.source || t(reviewMessages.unclassifiedSource)
})
const currentPreviews = computed(() =>
  session.computePreviews(currentMeta.value, courseEndDate.value, nowMs.value),
)
const canContinueWeak = computed(() => {
  const sourceId = session.sourceFilterId.value
  const scoped = sourceId
    ? metas.value.filter((meta) => meta.block.sourceFileId === sourceId)
    : metas.value
  return scoped.length > 0
})

const isLoading = computed(() =>
  isLoadingBlocks.value || reviewStore.subjectStatesLoadingBySubjectId[props.subjectId] === true,
)
const combinedError = computed(() =>
  localError.value
  || localBlocksError.value
  || reviewStore.subjectStatesErrorBySubjectId[props.subjectId]
  || null,
)

async function loadAllData(): Promise<void> {
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration
  if (!targetSubjectId || !authStore.isAuthenticated) return
  const seq = ++loadSeq
  isLoadingBlocks.value = true
  localBlocksError.value = null
  localError.value = null
  try {
    const needsSources = !sourceStore.sources.some((source) => source.subjectId === targetSubjectId)
    await Promise.all([
      reviewStore.loadSubjectStates(targetSubjectId),
      knowledgeStore.loadLocalBlocks(targetSubjectId),
      needsSources ? sourceStore.loadLocalSourceFiles(targetSubjectId) : Promise.resolve([]),
    ])
  } catch (error) {
    if (error instanceof SyncScopeChangedError) return
    if (!sameScope(targetSubjectId, loginGeneration) || seq !== loadSeq) return
    localBlocksError.value = error instanceof Error ? error.message : t(reviewMessages.actionFailed)
  } finally {
    if (sameScope(targetSubjectId, loginGeneration) && seq === loadSeq) {
      isLoadingBlocks.value = false
    }
  }
}

function handleStart(): void {
  nowMs.value = Date.now()
  session.startSession(metas.value, {
    scope: session.scopeFilter.value,
    sourceId: session.sourceFilterId.value,
    practiceOnly: session.practiceOnly.value,
  })
}

function handleStartFromCard(blockId: string): void {
  nowMs.value = Date.now()
  session.startSession(metas.value, {
    scope: session.scopeFilter.value,
    sourceId: session.sourceFilterId.value,
    practiceOnly: session.practiceOnly.value,
    startBlockId: blockId,
  })
}

function handleContinueWeak(): void {
  nowMs.value = Date.now()
  session.appendWeakCards(metas.value)
}

async function handleRate(rating: ReviewRating): Promise<void> {
  const item = currentItem.value
  const meta = currentMeta.value
  if (!item || !meta || session.isSubmitting.value) return
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration
  const durationSeconds = session.elapsedDurationSeconds()

  if (session.practiceOnly.value) {
    const previewDays = currentPreviews.value?.[rating]?.scheduledDays ?? 0
    session.advanceAfterAction({
      item,
      meta,
      rating,
      eventId: null,
      scheduledDays: previewDays,
      nextState: meta.state,
    })
    return
  }

  session.isSubmitting.value = true
  session.actionError.value = null
  try {
    const result = await reviewStore.submitReviewAction({
      subjectId: targetSubjectId,
      knowledgeBlockId: meta.block.id,
      knowledgeBlockVersion: meta.block.version,
      contentHash: meta.contentHash,
      action: 'REVIEW',
      rating,
      durationSeconds,
    })
    if (!sameScope(targetSubjectId, loginGeneration)) return
    nowMs.value = Date.now()
    session.advanceAfterAction({
      item,
      meta,
      rating,
      eventId: result.eventId,
      scheduledDays: result.scheduledDays,
      nextState: result.state,
    })
  } catch (error) {
    if (error instanceof SyncScopeChangedError || !sameScope(targetSubjectId, loginGeneration)) return
    session.actionError.value = error instanceof Error ? error.message : t(reviewMessages.actionFailed)
  } finally {
    session.isSubmitting.value = false
  }
}

async function handleArchiveOrReopen(action: 'ARCHIVE' | 'REOPEN'): Promise<void> {
  const item = currentItem.value
  const meta = currentMeta.value
  if (!item || !meta || session.isSubmitting.value) return
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration
  const durationSeconds = session.elapsedDurationSeconds()

  if (session.practiceOnly.value) {
    session.advanceAfterAction({
      item,
      meta,
      rating: action,
      eventId: null,
      scheduledDays: 0,
      nextState: meta.state,
    })
    return
  }

  session.isSubmitting.value = true
  session.actionError.value = null
  try {
    const result = await reviewStore.submitReviewAction({
      subjectId: targetSubjectId,
      knowledgeBlockId: meta.block.id,
      knowledgeBlockVersion: meta.block.version,
      contentHash: meta.contentHash,
      action,
      rating: null,
      durationSeconds,
    })
    if (!sameScope(targetSubjectId, loginGeneration)) return
    nowMs.value = Date.now()
    session.advanceAfterAction({
      item,
      meta,
      rating: action,
      eventId: result.eventId,
      scheduledDays: result.scheduledDays,
      nextState: result.state,
    })
  } catch (error) {
    if (error instanceof SyncScopeChangedError || !sameScope(targetSubjectId, loginGeneration)) return
    session.actionError.value = error instanceof Error ? error.message : t(reviewMessages.actionFailed)
  } finally {
    session.isSubmitting.value = false
  }
}

const handleArchive = () => handleArchiveOrReopen('ARCHIVE')
const handleReopen = () => handleArchiveOrReopen('REOPEN')

async function handleUndo(): Promise<void> {
  if (!session.canUndo.value) return
  const entry = session.history.value[session.history.value.length - 1]
  if (!entry) return
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration

  if (!entry.eventId) {
    session.popUndoEntry()
    session.actionError.value = null
    return
  }

  session.isSubmitting.value = true
  session.actionError.value = null
  try {
    await reviewStore.undoReviewAction({
      subjectId: targetSubjectId,
      knowledgeBlockId: entry.blockId,
      targetClientEventId: entry.eventId,
    })
    if (!sameScope(targetSubjectId, loginGeneration)) return
    nowMs.value = Date.now()
    session.popUndoEntry()
  } catch (error) {
    if (error instanceof SyncScopeChangedError || !sameScope(targetSubjectId, loginGeneration)) return
    session.actionError.value = error instanceof Error ? error.message : t(reviewMessages.undoFailed)
  } finally {
    session.isSubmitting.value = false
  }
}

async function handleToggleConclude(): Promise<void> {
  if (isUpdatingSetting.value) return
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration
  const today = formatLocalDate(Date.now())
  const existingEndDate = courseEndDate.value
  const nextConcluded = !isConcluded.value
  const nextCourseEndDate = nextConcluded
    ? existingEndDate
    : (existingEndDate && today > existingEndDate ? null : existingEndDate)
  isUpdatingSetting.value = true
  localError.value = null
  try {
    await reviewStore.updateSubjectSettings(targetSubjectId, {
      courseEndDate: nextCourseEndDate,
      concluded: nextConcluded,
    })
    if (!sameScope(targetSubjectId, loginGeneration)) return
    nowMs.value = Date.now()
  } catch (error) {
    if (error instanceof SyncScopeChangedError || !sameScope(targetSubjectId, loginGeneration)) return
    localError.value = error instanceof Error ? error.message : t(reviewMessages.actionFailed)
  } finally {
    if (isMounted) isUpdatingSetting.value = false
  }
}

async function handleAdoptConflict(blockId: string): Promise<void> {
  if (adoptingConflictIds.value.has(blockId)) return
  const targetSubjectId = props.subjectId
  const loginGeneration = authStore.loginGeneration
  const nextSet = new Set(adoptingConflictIds.value)
  nextSet.add(blockId)
  adoptingConflictIds.value = nextSet
  localError.value = null
  try {
    await reviewStore.adoptCloudReviewProgress(targetSubjectId, blockId)
  } catch (error) {
    if (error instanceof SyncScopeChangedError || !sameScope(targetSubjectId, loginGeneration)) return
    localError.value = error instanceof Error ? error.message : t(reviewMessages.actionFailed)
  } finally {
    if (isMounted) {
      const updated = new Set(adoptingConflictIds.value)
      updated.delete(blockId)
      adoptingConflictIds.value = updated
    }
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const candidate = target as { tagName?: unknown; isContentEditable?: unknown }
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : ''
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || candidate.isContentEditable === true
}

function handleKeydown(event: KeyboardEvent): void {
  if (!session.active.value || session.showSummary.value || session.isSubmitting.value) return
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  if (isEditableTarget(event.target) || hasOpenModals() || hasVisibleExternalOverlay()) return

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    if (session.canUndo.value) {
      event.preventDefault()
      void handleUndo()
    }
    return
  }

  if (event.ctrlKey || event.metaKey || event.altKey) return

  if (event.key === 'Escape') {
    event.preventDefault()
    session.finishToSummary()
    return
  }

  if (event.code === 'Space' || event.key === ' ') {
    if (!session.revealed.value) {
      event.preventDefault()
      session.reveal()
    }
    return
  }

  if (!session.revealed.value) return
  const ratingMap: Record<string, ReviewRating> = {
    '1': 'AGAIN',
    '2': 'HARD',
    '3': 'GOOD',
    '4': 'EASY',
  }
  const rating = ratingMap[event.key]
  if (rating) {
    event.preventDefault()
    void handleRate(rating)
  }
}

watch(
  () => props.subjectId,
  () => {
    session.exitToDashboard()
    session.sourceFilterId.value = null
    session.scopeFilter.value = mapInitialScope(props.initialReviewState)
    localError.value = null
    void loadAllData()
  },
  { immediate: true },
)

watch(
  () => props.initialReviewState,
  (next) => {
    if (!session.active.value) {
      session.scopeFilter.value = mapInitialScope(next)
    }
  },
)

watch(
  () => activeBlocks.value.map((block) => block.id),
  (ids) => {
    session.pruneMissingBlocks(new Set(ids))
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  clockTimer = setInterval(() => {
    if (!document.hidden) {
      nowMs.value = Date.now()
    }
  }, 60_000)
})

onUnmounted(() => {
  isMounted = false
  window.removeEventListener('keydown', handleKeydown)
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = null
  }
})
</script>

<style scoped>
.subject-review-pane {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  background: var(--canvas-bg);
  color: var(--ink-primary);

  --canvas-bg: #F7F6F3;
  --surface-card: #FFFFFF;
  --surface-subtle: #F3F1EC;
  --surface-hover: #EDEAE3;
  --card-border-subtle: #E8E4DC;
  --hairline-divider: #EFECE5;
  --ink-primary: #242622;
  --ink-secondary: #585752;
  --ink-muted: #86847D;
  --olive-accent: #6B7B5C;
  --olive-accent-hover: #5A694C;
  --accent-text-emphasis: #4A5D39;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --due-accent: #A9753E;
  --due-tint: rgba(169, 117, 62, 0.12);
  --mastery-new-fill: #CFCBC0;
  --tone-again: #B84A45;
  --tone-again-bg: rgba(184, 74, 69, 0.09);
  --tone-hard: #B07635;
  --tone-hard-bg: rgba(176, 118, 53, 0.10);
  --tone-good: #5A6E49;
  --tone-good-bg: rgba(107, 123, 92, 0.12);
  --tone-easy: #3E7B6B;
  --tone-easy-bg: rgba(62, 123, 107, 0.11);
  --shadow-card: 0 2px 8px -2px rgba(40, 44, 34, 0.04), 0 10px 28px -8px rgba(40, 44, 34, 0.06);
  --shadow-paper: 0 4px 14px -4px rgba(40, 44, 34, 0.06), 0 18px 42px -12px rgba(40, 44, 34, 0.09);
}

:global(html.dark) .subject-review-pane {
  --canvas-bg: #171715;
  --surface-card: #21201E;
  --surface-subtle: #2A2926;
  --surface-hover: #32302C;
  --card-border-subtle: rgba(255, 255, 255, 0.08);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --ink-primary: #ECEAE3;
  --ink-secondary: #C0BDB4;
  --ink-muted: #8B8880;
  --olive-accent: #85966A;
  --olive-accent-hover: #94A678;
  --accent-text-emphasis: #C3D4AC;
  --color-primary-light: rgba(133, 150, 106, 0.16);
  --due-accent: #D9A76E;
  --due-tint: rgba(217, 167, 110, 0.16);
  --mastery-new-fill: rgba(255, 255, 255, 0.22);
  --tone-again: #E07A74;
  --tone-again-bg: rgba(224, 122, 116, 0.14);
  --tone-hard: #DCA360;
  --tone-hard-bg: rgba(220, 163, 96, 0.14);
  --tone-good: #9CB27F;
  --tone-good-bg: rgba(156, 178, 127, 0.16);
  --tone-easy: #6DB8A4;
  --tone-easy-bg: rgba(109, 184, 164, 0.15);
  --shadow-card: 0 2px 10px rgba(0, 0, 0, 0.25);
  --shadow-paper: 0 8px 32px rgba(0, 0, 0, 0.42);
}
</style>
