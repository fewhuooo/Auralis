<template>
  <div
    class="dashboard-container"
    :class="{ 'is-drag-over': pageDragDepth > 0 }"
    @dragenter="handlePageDragEnter"
    @dragover="handlePageDragOver"
    @dragleave="handlePageDragLeave"
    @drop="handlePageDrop"
  >
    <!-- Whole-Page File Drop Overlay -->
    <div v-if="pageDragDepth > 0" class="dashboard-drop-overlay" aria-live="polite">
      <div class="drop-overlay-card">
        <div class="drop-overlay-icon">
          <IconUpload :size="28" :stroke-width="1.8" />
        </div>
        <div class="drop-overlay-title">{{ t({ 'zh-CN': '松开即可导入学习资料', en: 'Drop files to import', ja: 'ドロップして学習資料を取り込む' }) }}</div>
        <div class="drop-overlay-sub">{{ t({ 'zh-CN': '支持 PDF / Word / PPT，多份文件将逐个确认归属学科', en: 'Supports PDF, Word, and PPT. Multiple files confirm subjects one by one.', ja: 'PDF / Word / PPT に対応。複数ファイルは1件ずつ科目を確認します。' }) }}</div>
      </div>
    </div>

    <div class="dashboard-stage">
      <!-- LEFT COLUMN: Minimalist Date Anchor + Compact Quick Grid + Original Month/Day Showcase -->
      <aside class="zen-anchor-column">
        <DashboardHeroHeader
          :greeting-text="greetingText"
          :today-date-chip="todayDateChip"
          :hero-month-day="heroMonthDay"
          :hero-full-date-label="heroFullDateLabel"
          :hero-calm-greeting="heroCalmGreeting"
          :today-scheduled-summary="todayScheduledSummary"
          :total-due-only-count="totalDueOnlyCount"
          :total-due-review-count="totalDueReviewCount"
          :urgent-deadline-count="urgentDeadlineCount"
          :is-pomodoro-running="isPomodoroRunning"
          :is-pomodoro-focus-running="isPomodoroFocusRunning"
          :is-pomodoro-break-running="isPomodoroBreakRunning"
          :today-focus-label="todayFocusLabel"
          :active-tooltip-key="zenTooltip?.key ?? null"
          @open-import="openQuickImportDialog"
          @open-create-task="openCreateTaskDialog"
          @navigate="router.push"
          @show-tooltip="showZenTooltip"
          @hide-tooltip="hideZenTooltip"
        />

        <DashboardScheduleCard
          :dashboard-view-mode="dashboardViewMode"
          :view-mode-slide-direction="viewModeSlideDirection"
          :timeline-slide-direction="timelineSlideDirection"
          :schedule-month-heading="scheduleMonthHeading"
          :schedule-month-anchor="scheduleMonthAnchor"
          :selected-date-key="selectedDateKey"
          :selected-day-heading="selectedDayHeading"
          :is-selected-day-today="isSelectedDayToday"
          :selected-week-days="selectedWeekDays"
          :day-scheduled-tasks="dayScheduledTasks"
          :overlapping-day-task-ids="overlappingDayTaskIds"
          :all-tasks="allTasks"
          :current-now="taskStore.currentNow"
          :format-timeline-date="formatTimelineDate"
          :format-task-time-range="formatTaskTimeRange"
          :resolve-task-subject-name="resolveTaskSubjectName"
          @shift-month="shiftScheduleMonth"
          @reset-today="resetToToday"
          @return-month="returnToDashboardMonthView"
          @shift-day="shiftSelectedDay"
          @set-view-mode="setDashboardViewMode"
          @open-day="openDashboardDayView"
          @open-timeline="openTimelineForSelectedDate"
        />
      </aside>

      <!-- Subtle Vertical Hairline Divider -->
      <div class="zen-column-divider" aria-hidden="true"></div>

      <!-- RIGHT COLUMN: Main Content Canvas -->
      <main class="zen-main-canvas" @scroll.passive="hideZenTooltip">
        <!-- Row 1: Continue Studying -->
        <DashboardContinueSection
          :is-initial-loading="isInitialLoading"
          :has-subjects="subjectStore.subjects.length > 0"
          :continue-items="continueItems"
          :active-tooltip-key="zenTooltip?.key ?? null"
          @navigate="router.push"
          @open-create-task="openCreateTaskDialog"
          @open-item="openContinueItem"
          @show-tooltip="showZenTooltip"
          @hide-tooltip="hideZenTooltip"
        />

        <div class="zen-canvas-divider" aria-hidden="true"></div>

        <!-- Row 2: Twin Balanced Cards -->
        <div class="zen-bottom-grid">
          <DashboardDueReviewsCard
            :is-loading="isLoadingDueReviews"
            :review-subjects="reviewSubjects"
            :due-review-subjects="dueReviewSubjects"
            :zero-due-review-subjects="zeroDueReviewSubjects"
            :show-zero-due-subjects="showZeroDueSubjects"
            :get-review-due-bar-percent="getReviewDueBarPercent"
            :active-tooltip-key="zenTooltip?.key ?? null"
            @update:show-zero-due-subjects="showZeroDueSubjects = $event"
            @navigate-subjects="router.push('/subjects')"
            @open-review="openSubjectReview"
            @show-tooltip="showZenTooltip"
            @hide-tooltip="hideZenTooltip"
          />

          <DashboardTodoCard
            :tasks="filteredPendingTasks"
            :saving-task-completions="savingTaskCompletions"
            :deleting-task-ids="deletingTaskIds"
            :is-task-overdue="isTaskOverdue"
            :is-focus-blocked-task="isFocusBlockedTask"
            :resolve-task-subject-name="resolveTaskSubjectName"
            @open-create-task="openCreateTaskDialog"
            @navigate-timeline="router.push('/timeline')"
            @toggle-complete="toggleTaskCompletion"
            @open-edit-task="openEditTaskDialog"
            @start-focus="startFocusForTask"
            @delete-task="handleDeleteTask"
          />
        </div>
      </main>
    </div>

    <!-- Block Detail Modal (Preserved for SearchPalette ?openBlock) -->
    <KnowledgeBlockViewDialog
      v-model="blockDialogVisible"
      :block="selectedBlock"
    />

    <!-- Task Creation / Edit Popover (Left Launchpad Quick Task + Bottom Todo List) -->
    <TimelineEventPopover
      v-model="taskPopoverVisible"
      :mode="taskPopoverMode"
      :task="activePopoverTask"
      :anchor="taskPopoverAnchor"
      :default-scheduled="taskPopoverDefaultScheduled"
      :prefill-date-key="taskPopoverPrefillDateKey"
      :subjects="subjectOptions"
      :all-tasks="allTasks"
      :current-now="taskStore.currentNow"
      :saving="isTaskPopoverBusy"
      @save="handleSavePopover"
      @toggle-complete="toggleTaskCompletion"
      @start-pomodoro="startFocusForTask"
      @unschedule="handlePopoverUnscheduleTask"
      @delete="handlePopoverDeleteTask"
    />

    <!-- File Import Modal (Supports Sequential Drop Confirmation) -->
    <FileRegisterDialog
      v-model="showFileImportModal"
      :title="fileImportModalTitle"
      :initial-file="activeImportFile"
      :is-uploading="isImportingFile"
      :upload-progress="importProgress"
      :upload-stage="importStage"
      @submit="handleImportFileSubmit"
      @cancel="handleImportFileCancel"
    />

    <!-- Shared Light Tooltip (Viewport-Clamped, Outside Button Accessible Names) -->
    <div
      v-if="zenTooltip"
      id="dashboard-zen-tooltip"
      role="tooltip"
      class="zen-light-tooltip"
      :class="`is-${zenTooltip.placement}`"
      :style="zenTooltipStyle"
    >
      {{ zenTooltip.text }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { locale, t } from '@/i18n'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message-box.css'
import { IconUpload } from '@tabler/icons-vue'

import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useTaskStore, type Task } from '@/store/useTaskStore'
import { useSourceStore } from '@/store/useSourceStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import type { KnowledgeBlockModel } from '@/services/domainMappers'
import { isCompletedScheduledTask, isCompletedTask, parseDueTimestamp } from '@/services/taskViewRules'
import { dateKeyFromLocalDate, timelineDateKey } from '@/services/taskSchedulePlanner'
import {
  RECENT_LEARNING_EVENT,
  readRecentLearningEntries,
  resolveContinueLearningItems,
  type ContinueLearningCard,
  type RecentLearningEntry,
} from '@/services/recentLearningTracker'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { useZenTooltip } from '@/composables/useZenTooltip'
import { formatCompactFocusDuration } from '@/utils/statsMetrics'
import TimelineEventPopover from '@/components/timeline/TimelineEventPopover.vue'
import KnowledgeBlockViewDialog from '@/components/knowledge/KnowledgeBlockViewDialog.vue'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'
import { useDashboardSchedule } from './useDashboardSchedule'
import { useDashboardReviewSummary } from './useDashboardReviewSummary'
import { useDashboardFileImport } from './useDashboardFileImport'
import { useDashboardTaskPopover } from './useDashboardTaskPopover'
import DashboardHeroHeader from './components/DashboardHeroHeader.vue'
import DashboardScheduleCard from './components/DashboardScheduleCard.vue'
import DashboardContinueSection from './components/DashboardContinueSection.vue'
import DashboardDueReviewsCard from './components/DashboardDueReviewsCard.vue'
import DashboardTodoCard from './components/DashboardTodoCard.vue'
import './dashboardShared.css'

const router = useRouter()
const route = useRoute()
const knowledgeStore = useKnowledgeStore()
const { recentBlocks } = storeToRefs(knowledgeStore)
const subjectStore = useSubjectStore()
const taskStore = useTaskStore()
const { allTasks } = storeToRefs(taskStore)
const authStore = useAuthStore()
const sourceStore = useSourceStore()
const pomodoroStore = usePomodoroStore()

const isInitialLoading = ref(false)
let isDashboardMounted = false
let isDashboardUnmounted = false
const isUnmounted = () => isDashboardUnmounted


const {
  dashboardViewMode,
  viewModeSlideDirection,
  timelineSlideDirection,
  selectedDateKey,
  scheduleMonthAnchor,
  scheduleMonthHeading,
  selectedDayHeading,
  isSelectedDayToday,
  selectedWeekDays,
  dayScheduledTasks,
  overlappingDayTaskIds,
  resetToToday,
  setDashboardViewMode,
  shiftScheduleMonth,
  shiftSelectedDay,
  openDashboardDayView,
  returnToDashboardMonthView,
  openTimelineForSelectedDate,
  formatTimelineDate,
  formatTaskTimeRange,
} = useDashboardSchedule()

const {
  isLoadingDueReviews,
  showZeroDueSubjects,
  reviewSubjects,
  dueReviewSubjects,
  zeroDueReviewSubjects,
  totalDueOnlyCount,
  totalDueReviewCount,
  getReviewDueBarPercent,
  loadDueReviewsSummary,
  openSubjectReview,
  resetReviewSummary,
} = useDashboardReviewSummary({ isUnmounted })

const resolveGreetingName = (displayName?: string | null, rawUsername?: string | null): string => {
  const display = displayName?.trim() ?? ''
  if (display && !display.includes('@')) return display
  const uname = rawUsername?.trim() ?? ''
  if (uname && !uname.includes('@')) return uname
  return ''
}

const greetingName = computed(() => resolveGreetingName(authStore.user?.displayName, authStore.username))

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return t({ 'zh-CN': '夜深了', en: 'Hello', ja: 'こんばんは' })
  if (h < 12) return t({ 'zh-CN': '早上好', en: 'Good morning', ja: 'おはようございます' })
  if (h < 14) return t({ 'zh-CN': '中午好', en: 'Hello', ja: 'こんにちは' })
  if (h < 18) return t({ 'zh-CN': '下午好', en: 'Good afternoon', ja: 'こんにちは' })
  return t({ 'zh-CN': '晚上好', en: 'Good evening', ja: 'こんばんは' })
})

const greetingText = computed(() => (
  greetingName.value
    ? t({ 'zh-CN': '{greeting}，{name}', en: '{greeting}, {name}', ja: '{name}さん、{greeting}' }, { greeting: greeting.value, name: greetingName.value })
    : greeting.value
))

const { zenTooltip, zenTooltipStyle, hideZenTooltip, showZenTooltip } = useZenTooltip({ maxWidth: 250 })

const todayDateChip = computed(() => {
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  }).format(taskStore.currentNow)
})

const heroMonthDay = computed(() => {
  const now = taskStore.currentNow
  return `${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`
})

const heroFullDateLabel = computed(() => {
  const now = taskStore.currentNow
  if (locale.value === 'en') {
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(now)
    const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(now)
    return `${weekday} · ${monthYear}`
  }
  const weekday = new Intl.DateTimeFormat(locale.value === 'ja' ? 'ja-JP' : 'zh-CN', { weekday: 'long' }).format(now)
  return `${now.getFullYear()}年${now.getMonth() + 1}月 · ${weekday}`
})

const isPomodoroRunning = computed(() => Boolean(pomodoroStore.isRunning))
const isPomodoroBreakRunning = computed(() => Boolean(pomodoroStore.isRunning && pomodoroStore.isBreakPhase))
const isPomodoroFocusRunning = computed(() => Boolean(pomodoroStore.isRunning && !pomodoroStore.isBreakPhase))

const heroCalmGreeting = computed(() => {
  if (isPomodoroFocusRunning.value) {
    return t({ 'zh-CN': '专注进行中，保持节奏', en: 'In focus · Stay steady', ja: '集中中 · ペースを保って' })
  }
  if (isPomodoroBreakRunning.value) {
    return t({ 'zh-CN': '短暂休息中，放松片刻', en: 'On a break · Recharge briefly', ja: '休憩中 · 少しリフレッシュ' })
  }
  const h = taskStore.currentNow.getHours()
  if (h < 12) return t({ 'zh-CN': '早上好，从容开启今天', en: 'Good morning · Fresh start', ja: 'おはようございます · 穏やかに' })
  if (h < 14) return t({ 'zh-CN': '中午好，劳逸结合片刻', en: 'Hello · Take a calm pause', ja: 'こんにちは · 少しひと息' })
  if (h < 18) return t({ 'zh-CN': '下午好，稳步推进即可', en: 'Good afternoon · Steady pace', ja: 'こんにちは · 落ち着いて' })
  return t({ 'zh-CN': '晚上好，沉淀今日所学', en: 'Good evening · Calm review', ja: 'こんばんは · 今日の振り返り' })
})

const todayScheduledSummary = computed(() => {
  const todayKey = dateKeyFromLocalDate(taskStore.currentNow)
  const todayTasks = allTasks.value.filter((task) => {
    if (task.deletedAt || !task.scheduledAt || task.status === 'cancelled') return false
    return timelineDateKey(task.scheduledAt) === todayKey
  })
  return {
    total: todayTasks.length,
    completed: todayTasks.filter((task) => isCompletedScheduledTask(task)).length,
  }
})

const urgentDeadlineCount = computed(() => {
  const nowMs = taskStore.currentNow.getTime()
  const horizonMs = nowMs + 48 * 3600_000
  return allTasks.value.filter((task) => {
    if (task.deletedAt || !task.dueAt || isCompletedTask(task) || task.status === 'cancelled') return false
    const dueMs = parseDueTimestamp(task.dueAt)
    return Number.isFinite(dueMs) && dueMs > nowMs && dueMs <= horizonMs
  }).length
})

const todayFocusLabel = computed(() => {
  const persisted = Number(pomodoroStore.focusSecondsToday) || 0
  const activeElapsed = typeof pomodoroStore.getCurrentElapsedFocusSeconds === 'function'
    ? pomodoroStore.getCurrentElapsedFocusSeconds()
    : 0
  return formatCompactFocusDuration(persisted + activeElapsed)
})

// ===== Continue Studying (Account-Scoped Recent Activity + Local Fallback) =====
const recentEntries = ref<RecentLearningEntry[]>([])

const refreshRecentEntries = () => {
  const scope = authStore.user?.id && authStore.serverDeviceId
    ? { userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
    : null
  recentEntries.value = readRecentLearningEntries(scope)
}

const handleRecentLearningUpdated = (event: Event) => {
  const detail = (event as CustomEvent<{ userId?: string; serverDeviceId?: string } | undefined>).detail
  if (detail && (detail.userId !== authStore.user?.id || detail.serverDeviceId !== authStore.serverDeviceId)) {
    return
  }
  refreshRecentEntries()
}

const continueItems = computed(() => {
  return resolveContinueLearningItems({
    entries: recentEntries.value,
    subjects: subjectStore.subjects,
    sources: sourceStore.sources ?? [],
    limit: 2,
  })
})

const openContinueItem = (item: ContinueLearningCard) => {
  const path = `/subject/${encodeURIComponent(item.subjectId)}`
  if (item.kind === 'file' && item.sourceId) {
    void router.push({ path, query: { sourceId: item.sourceId } })
    return
  }
  void router.push(path)
}

const {
  pageDragDepth,
  showFileImportModal,
  importFileQueue,
  activeImportFile,
  isImportingFile,
  importProgress,
  importStage,
  fileImportModalTitle,
  resetPageDragDepth,
  openQuickImportDialog,
  handlePageDragEnter,
  handlePageDragOver,
  handlePageDragLeave,
  handlePageDrop,
  handleImportFileCancel,
  handleImportFileSubmit,
  resetFileImport,
} = useDashboardFileImport({
  isUnmounted,
  onImported: refreshRecentEntries,
})

const subjectOptions = computed(() =>
  subjectStore.subjects
    .filter((subj) => !subj.deletedAt)
    .map((subj) => ({ id: subj.id, name: subj.name })),
)

const subjectNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const subj of subjectStore.subjects ?? []) {
    if (subj.id && subj.name) map.set(subj.id, subj.name)
  }
  return map
})

const resolveTaskSubjectName = (task?: Task | null): string => {
  if (!task) return ''
  if (task.subjectId) {
    const found = subjectNameMap.value.get(task.subjectId)
    if (found) return found
  }
  const fallback = task.subject?.trim() || ''
  if (task.subjectId && fallback === task.subjectId) return ''
  return fallback
}

const {
  taskPopoverVisible,
  taskPopoverMode,
  editingTask,
  activePopoverTask,
  taskPopoverAnchor,
  taskPopoverDefaultScheduled,
  taskPopoverPrefillDateKey,
  isSavingTaskPopover,
  isTaskPopoverBusy,
  savingTaskCompletions,
  deletingTaskIds,
  filteredPendingTasks,
  isTaskOverdue,
  isFocusBlockedTask,
  openCreateTaskDialog,
  openEditTaskDialog,
  handleSavePopover,
  handlePopoverUnscheduleTask,
  handlePopoverDeleteTask,
  handleDeleteTask,
  startFocusForTask,
  toggleTaskCompletion,
  clearSessionCompleted,
  resetTaskPopover,
} = useDashboardTaskPopover({ isUnmounted })

// Keep internal bindings exposed on setup() for existing dashboard unit harnesses.
void importFileQueue
void editingTask
void isSavingTaskPopover

// ===== Block Detail (SearchPalette Integration) =====
const blockDialogVisible = ref(false)
const selectedBlock = ref<KnowledgeBlockModel | null>(null)

const openBlockDetail = (block: KnowledgeBlockModel) => {
  selectedBlock.value = block
  blockDialogVisible.value = true
}

let routeBlockIntentGeneration = 0
watch(
  () => route.query.openBlock,
  async (value) => {
    if (isDashboardUnmounted || route.path !== '/') return
    const blockId = typeof value === 'string' ? value.trim() : ''
    if (!blockId) return
    const generation = ++routeBlockIntentGeneration
    const loginGeneration = authStore.loginGeneration
    try {
      await knowledgeStore.loadLocalBlocks()
    } catch (error) {
      console.warn('[Dashboard] Could not load the requested knowledge block', error)
      return
    }
    if (
      isDashboardUnmounted
      || route.path !== '/'
      || loginGeneration !== authStore.loginGeneration
      || generation !== routeBlockIntentGeneration
      || route.query.openBlock !== blockId
    ) {
      return
    }
    const block = recentBlocks.value.find((candidate) => candidate.id === blockId)
    if (block) openBlockDetail(block)
    const query = { ...route.query }
    delete query.openBlock
    await router.replace({ path: route.path, query, hash: route.hash })
  },
  { immediate: true },
)

onUnmounted(() => {
  isDashboardUnmounted = true
  isDashboardMounted = false
  routeBlockIntentGeneration += 1
  if (dueReviewRefreshTimer !== null && typeof window.clearInterval === 'function') {
    window.clearInterval(dueReviewRefreshTimer)
    dueReviewRefreshTimer = null
  }
  hideZenTooltip()
  clearSessionCompleted()
  unsubscribeProjectionChange?.()
  unsubscribeProjectionChange = null
  if (typeof window.removeEventListener === 'function') {
    window.removeEventListener('focus', handleWindowFocusDueRefresh)
    window.removeEventListener('dragend', resetPageDragDepth)
    window.removeEventListener('blur', resetPageDragDepth)
  }
  window.removeEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
})

let isHydratingDashboard = false
let dashboardHydrationGeneration = 0

const hydrateDashboardData = async () => {
  const loginGeneration = authStore.loginGeneration
  const hydrationGeneration = ++dashboardHydrationGeneration
  isHydratingDashboard = true
  isInitialLoading.value = true
  try {
    await Promise.allSettled([
      knowledgeStore.fetchBlocks(),
      taskStore.fetchTasks(),
      subjectStore.loadSubjects(),
      sourceStore.loadSources?.() ?? Promise.resolve([]),
      pomodoroStore.initialize?.() ?? Promise.resolve(),
      loadDueReviewsSummary(),
    ])
    if (loginGeneration !== authStore.loginGeneration) return
    refreshRecentEntries()
  } finally {
    if (loginGeneration === authStore.loginGeneration) {
      isInitialLoading.value = false
    }
    await nextTick()
    if (hydrationGeneration === dashboardHydrationGeneration) {
      isHydratingDashboard = false
    }
  }
}

const resetDashboardTransientState = () => {
  dashboardHydrationGeneration += 1
  routeBlockIntentGeneration += 1
  isHydratingDashboard = false
  resetReviewSummary()
  resetFileImport()
  resetTaskPopover()
  blockDialogVisible.value = false
  selectedBlock.value = null
  hideZenTooltip()
}

watch(
  () => authStore.loginGeneration,
  () => {
    resetDashboardTransientState()
    refreshRecentEntries()
  },
  { flush: 'sync' },
)

watch(
  () => subjectStore.subjects,
  () => {
    refreshRecentEntries()
  },
)

watch(
  [() => authStore.loginGeneration, () => recentBlocks.value],
  () => {
    refreshRecentEntries()
    if (!isHydratingDashboard) {
      void loadDueReviewsSummary()
    }
  },
)

let unsubscribeProjectionChange: (() => void) | null = null
let dueReviewRefreshTimer: number | null = null

const handleWindowFocusDueRefresh = () => {
  if (!isDashboardMounted || !authStore.isAuthenticated) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  void loadDueReviewsSummary()
}

onMounted(async () => {
  isDashboardMounted = true
  window.addEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('focus', handleWindowFocusDueRefresh)
    window.addEventListener('dragend', resetPageDragDepth)
    window.addEventListener('blur', resetPageDragDepth)
  }
  if (typeof window.setInterval === 'function') {
    dueReviewRefreshTimer = window.setInterval(handleWindowFocusDueRefresh, 60_000)
  }
  unsubscribeProjectionChange = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      resetDashboardTransientState()
      refreshRecentEntries()
      return
    }
    if (change.resourceTypes.has('REVIEW_STATE')) {
      void loadDueReviewsSummary()
    }
  })
  resetToToday()
  refreshRecentEntries()
  await hydrateDashboardData()
})
</script>

<style scoped>
/* ===== Root Layout (Japanese Zen Minimalism — Editorial Paper & Gallery Breath) ===== */
.dashboard-container {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: #F7F6F3;
  padding-block: calc(clamp(22px, 3.2vh, 38px) - var(--card-padding-reduction));
  padding-inline: calc(clamp(24px, 3.4vw, 52px) - var(--card-padding-reduction));
  box-sizing: border-box;

  --color-primary-accent: #6B7B5C;
  --color-primary-accent-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --review-bar-new-bg: #E5E3DB;
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --todo-row-hover: #FAF9F7;
}

html.dark .dashboard-container {
  background: #181816;
  --color-primary-accent: #8B9A6E;
  --color-primary-accent-hover: #9CAB80;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --review-bar-new-bg: rgba(255, 255, 255, 0.14);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --todo-row-hover: #292826;
}

/* Custom Subtle Light Tooltip (Viewport-Clamped, Replaces Native Black Title Popups) */
.zen-light-tooltip {
  position: fixed;
  max-width: 250px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--surface-card);
  color: var(--ink-primary);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: normal;
  word-break: break-word;
  text-align: left;
  pointer-events: none;
  z-index: 60;
}

html.dark .zen-light-tooltip {
  background: #2C2B28;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
}

.zen-light-tooltip.is-top {
  transform: translate(-50%, -100%);
}

.zen-light-tooltip.is-bottom {
  transform: translate(-50%, 0);
}

/* ===== Page Drag Overlay ===== */
.dashboard-drop-overlay {
  position: absolute;
  inset: calc(14px - var(--card-padding-reduction));
  z-index: 40;
  border-radius: 16px;
  border: 1.5px dashed var(--olive-accent);
  background: rgba(247, 246, 243, 0.92);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

html.dark .dashboard-drop-overlay {
  background: rgba(24, 24, 22, 0.92);
}

.drop-overlay-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  padding: 28px 36px;
}

.drop-overlay-icon {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--color-primary-light);
  color: var(--olive-accent);
  display: flex;
  align-items: center;
  justify-content: center;
}

.drop-overlay-title {
  font-size: var(--font-size-body-lg, 18px);
  font-weight: 600;
  color: var(--ink-primary);
}

.drop-overlay-sub {
  font-size: var(--font-size-body-sm, 13px);
  color: var(--ink-muted);
}

/* ===== Stage Grid ===== */
.dashboard-stage {
  display: grid;
  grid-template-columns: clamp(340px, 34vw, 456px) 1px minmax(0, 1fr);
  gap: calc(clamp(28px, 3.2vw, 52px) - var(--layout-gap-reduction));
  width: 100%;
  max-width: 1520px;
  height: 100%;
  max-height: 780px;
  min-height: 0;
}

.zen-column-divider {
  width: 1px;
  height: 100%;
  align-self: stretch;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    var(--card-border-subtle) 8%,
    var(--card-border-subtle) 92%,
    transparent 100%
  );
}

html.dark .zen-column-divider {
  background: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(255, 255, 255, 0.08) 8%,
    rgba(255, 255, 255, 0.08) 92%,
    transparent 100%
  );
}

.zen-anchor-column {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 18px;
  min-width: 0;
  min-height: 0;
  padding-top: 4px;
}

.zen-main-canvas {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.zen-canvas-divider {
  height: 1px;
  background: var(--hairline-divider);
  margin: 22px 0;
  flex-shrink: 0;
}

.zen-bottom-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  flex: 1;
  min-height: 0;
}

/* ===== Responsive Adaptation ===== */
@media (max-width: 1120px) {
  .dashboard-container {
    padding: 16px 20px;
  }

  .dashboard-stage {
    grid-template-columns: clamp(300px, 35vw, 360px) 1px minmax(0, 1fr);
    gap: 20px;
  }

  .zen-bottom-grid {
    gap: 14px;
  }
}

@media (max-width: 900px) {
  .dashboard-container {
    overflow-y: auto;
    align-items: flex-start;
  }

  .dashboard-stage {
    grid-template-columns: 1fr;
    height: auto;
    max-height: none;
    gap: 22px;
  }

  .zen-column-divider {
    display: none;
  }

  .zen-bottom-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-height: 660px) {
  .dashboard-container {
    overflow-y: auto;
    align-items: flex-start;
    padding-block: 16px;
  }

  .dashboard-stage {
    height: auto;
    min-height: 100%;
    max-height: none;
  }
}
</style>
