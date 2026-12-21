<template>
  <div class="pomodoro-page">
    <div class="main-content">
      <div class="left-column">
        <TimerCore
          :task-id="displayedTask.isFreeStudy ? null : displayedTask.id"
          :target-duration-seconds="targetFocusDurationSeconds"
          :before-start="validateFocusStartTarget"
        />
      </div>

      <div class="right-column">
        <!-- Card 1: Current Focus Task -->
        <section class="panel-card task-card">
          <div class="card-header">
            <h2 class="card-title">{{ t({ 'zh-CN': '当前专注', en: 'Current focus', ja: '現在の集中' }) }}</h2>
            <button
              v-if="canCompleteSelectedTask"
              type="button"
              class="card-action-link"
              :disabled="Boolean(completingTaskId)"
              @click="markSelectedTaskComplete"
            >
              <IconCheck :size="13" :stroke-width="2.1" />
              <span>{{ t({ 'zh-CN': '标记完成', en: 'Mark done', ja: '完了にする' }) }}</span>
            </button>
          </div>

          <div ref="taskPickerRef" class="task-picker">
            <button
              type="button"
              class="task-picker-trigger"
              :class="{ 'is-open': taskPickerOpen }"
              :disabled="Boolean(activeSession)"
              :aria-expanded="taskPickerOpen"
              :aria-label="t({ 'zh-CN': '选择专注任务', en: 'Choose focus task', ja: '集中タスクを選択' })"
              @click="toggleTaskPicker"
            >
              <span class="trigger-text">{{ displayedTask.displayName }}</span>
              <IconChevronDown :size="15" :stroke-width="1.8" class="trigger-chevron" />
            </button>

            <div v-if="taskPickerOpen && !activeSession" class="task-picker-menu" role="listbox">
              <div v-if="availableTasks.length > 6" class="task-picker-search">
                <IconSearch :size="13" :stroke-width="1.8" class="search-icon" />
                <input
                  ref="pickerSearchInputRef"
                  v-model="taskPickerQuery"
                  type="text"
                  class="picker-search-input"
                  :placeholder="t({ 'zh-CN': '搜索任务或学科…', en: 'Search tasks or subjects…', ja: 'タスクや科目を検索…' })"
                />
              </div>

              <div class="task-picker-list">
                <button
                  v-if="showFreeStudyOption"
                  type="button"
                  role="option"
                  :aria-selected="displayedTask.id === 'free-study'"
                  class="picker-option"
                  :class="{ 'is-selected': displayedTask.id === 'free-study' }"
                  @click="selectTaskOption('free-study')"
                >
                  <span class="picker-option-title">{{ freeStudyTask.displayName }}</span>
                  <span class="picker-option-aside">
                    <span class="picker-option-duration">25m</span>
                    <IconCheck v-if="displayedTask.id === 'free-study'" :size="13" :stroke-width="2.2" class="picker-check-icon" />
                  </span>
                </button>

                <template v-if="filteredTimelineTasks.length > 0">
                  <div class="picker-group-label">{{ t({ 'zh-CN': '已排期任务', en: 'Scheduled tasks', ja: '予定済みタスク' }) }}</div>
                  <button
                    v-for="task in filteredTimelineTasks"
                    :key="task.id"
                    type="button"
                    role="option"
                    :aria-selected="displayedTask.id === task.id"
                    class="picker-option"
                    :class="{ 'is-selected': displayedTask.id === task.id }"
                    @click="selectTaskOption(task.id)"
                  >
                    <span class="picker-option-title">{{ task.displayName }}</span>
                    <span class="picker-option-aside">
                      <span v-if="task.subjectName" class="picker-option-subject">{{ task.subjectName }}</span>
                      <span v-if="task.durationMinutes" class="picker-option-duration">{{ task.durationMinutes }}m</span>
                      <IconCheck v-if="displayedTask.id === task.id" :size="13" :stroke-width="2.2" class="picker-check-icon" />
                    </span>
                  </button>
                </template>

                <template v-if="filteredPendingTasks.length > 0">
                  <div class="picker-group-label">{{ t({ 'zh-CN': '待办清单', en: 'To-do list', ja: 'やることリスト' }) }}</div>
                  <button
                    v-for="task in filteredPendingTasks"
                    :key="task.id"
                    type="button"
                    role="option"
                    :aria-selected="displayedTask.id === task.id"
                    class="picker-option"
                    :class="{ 'is-selected': displayedTask.id === task.id }"
                    @click="selectTaskOption(task.id)"
                  >
                    <span class="picker-option-title">{{ task.displayName }}</span>
                    <span class="picker-option-aside">
                      <span v-if="task.subjectName" class="picker-option-subject">{{ task.subjectName }}</span>
                      <span v-if="task.durationMinutes" class="picker-option-duration">{{ task.durationMinutes }}m</span>
                      <IconCheck v-if="displayedTask.id === task.id" :size="13" :stroke-width="2.2" class="picker-check-icon" />
                    </span>
                  </button>
                </template>

                <div
                  v-if="!showFreeStudyOption && filteredTimelineTasks.length === 0 && filteredPendingTasks.length === 0"
                  class="picker-empty"
                >
                  {{ t({ 'zh-CN': '未找到匹配任务', en: 'No matching tasks', ja: '該当するタスクがありません' }) }}
                </div>
              </div>
            </div>
          </div>

          <div v-if="!displayedTask.isFreeStudy || activeSession" class="task-meta-strip">
            <span v-if="!displayedTask.isFreeStudy && displayedTask.subjectName" class="meta-subject-pill">
              {{ displayedTask.subjectName }}
            </span>
            <span v-if="!displayedTask.isFreeStudy && displayedTask.isScheduled && displayedTask.timeStr" class="meta-text">
              {{ displayedTask.timeStr }}
            </span>
            <span v-else-if="!displayedTask.isFreeStudy && displayedTask.durationMinutes" class="meta-text">
              {{ t({ 'zh-CN': '预计 {minutes} 分钟', en: '{minutes}m est.', ja: '予定 {minutes}分' }, { minutes: displayedTask.durationMinutes }) }}
            </span>
            <span v-if="!displayedTask.isFreeStudy && displayedTask.location" class="meta-location">
              <IconMapPin :size="12" :stroke-width="1.8" />
              <span>{{ displayedTask.location }}</span>
            </span>
            <span v-if="activeSession" class="meta-lock-note">
              {{ t({ 'zh-CN': '专注进行中，本轮结束后可切换任务', en: 'Locked during active session', ja: '進行中はタスクを変更できません' }) }}
            </span>
          </div>
        </section>

        <!-- Card 2: Today's Focus Totals -->
        <section class="panel-card stats-card">
          <div class="card-header">
            <h2 class="card-title">{{ t({ 'zh-CN': '今日专注', en: 'Today\'s focus', ja: '今日の集中' }) }}</h2>
            <span class="card-header-meta">
              {{ t({ 'zh-CN': '暂停与休息不计入时长', en: 'Excludes pauses & breaks', ja: '一時停止と休憩を除く' }) }}
            </span>
          </div>

          <div class="stats-row">
            <div class="stat-item">
              <div class="stat-val-group">
                <span class="stat-val">{{ completedToday }}</span>
              </div>
              <span class="stat-label">{{ t({ 'zh-CN': '专注次数', en: 'Focus sessions', ja: '集中回数' }) }}</span>
            </div>

            <div class="stat-divider" aria-hidden="true"></div>

            <div class="stat-item">
              <div class="stat-val-group">
                <span class="stat-val">{{ focusTotalParts.primary }}</span>
                <span class="stat-unit">{{ focusTotalParts.unit }}</span>
                <template v-if="focusTotalParts.secondary">
                  <span class="stat-val">{{ focusTotalParts.secondary }}</span>
                  <span class="stat-unit">{{ focusTotalParts.secondaryUnit }}</span>
                </template>
              </div>
              <span class="stat-label">{{ t({ 'zh-CN': '专注时长', en: 'Focus time', ja: '集中時間' }) }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { IconCheck, IconChevronDown, IconMapPin, IconSearch } from '@tabler/icons-vue'
import { ElNotification } from 'element-plus'
import { locale, t } from '@/i18n'
import TimerCore from '@/components/pomodoro/TimerCore.vue'
import { DEFAULT_FOCUS_DURATION_SECONDS } from '@/services/pomodoroSessionRuntime'
import { summarizeFocusDuration } from '@/utils/statsMetrics'
import { useAuthStore } from '@/store/useAuthStore'
import { useTaskStore } from '@/store/useTaskStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { comparePendingTasks, isCompletedTask, isOverdueTask } from '@/services/taskViewRules'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import type { Task } from '@/store/useTaskStore'

interface FocusTaskOption {
  id: string
  name: string
  displayName: string
  scheduledAt?: string
  durationMinutes?: number
  subjectName: string
  location: string
  timeStr: string
  isFreeStudy: boolean
  isScheduled: boolean
}

interface FocusTotalParts {
  primary: string
  unit: string
  secondary?: string
  secondaryUnit?: string
}

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const taskStore = useTaskStore()
const subjectStore = useSubjectStore()
const pomodoroStore = usePomodoroStore()

const currentTaskId = ref<string>('free-study')
const completingTaskId = ref<string | null>(null)
const taskPickerOpen = ref(false)
const taskPickerQuery = ref('')
const taskPickerRef = ref<HTMLElement | null>(null)
const pickerSearchInputRef = ref<HTMLInputElement | null>(null)

let userManuallySelected = false
let hydrateGeneration = 0
let isUnmounted = false
const hasCompletedRouteTaskHydration = ref(false)
let lastNotifiedUnavailableTaskId = ''

function formatDisplayTaskTitle(title: string, subjectName?: string): string {
  const cleanTitle = title.trim()
  const cleanSubject = subjectName?.trim()
  if (!cleanTitle || !cleanSubject) return cleanTitle
  const escaped = cleanSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const stripped = cleanTitle
    .replace(new RegExp(`^(?:\\[${escaped}\\]|【${escaped}】|${escaped}\\s*[:：\\-|·])\\s*`), '')
    .trim()
  return stripped || cleanTitle
}

const freeStudyTask = computed<FocusTaskOption>(() => {
  const label = t({ 'zh-CN': '自由学习', en: 'Free study', ja: '自由学習' })
  return {
    id: 'free-study',
    name: label,
    displayName: label,
    durationMinutes: undefined,
    subjectName: '',
    location: '',
    timeStr: t({ 'zh-CN': '随时开启专注', en: 'Start whenever you\'re ready', ja: 'いつでも集中を開始' }),
    isFreeStudy: true,
    isScheduled: false,
  }
})

const subjectNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const subj of subjectStore.subjects ?? []) {
    if (subj.id && subj.name) map.set(subj.id, subj.name)
  }
  return map
})

function resolveTaskSubjectName(task?: Task | null): string {
  if (!task) return ''
  if (task.subjectId) {
    const found = subjectNameMap.value.get(task.subjectId)
    if (found) return found
  }
  const fallback = task.subject?.trim() || ''
  if (task.subjectId && fallback === task.subjectId) return ''
  return fallback
}

function formatScheduledTime(scheduledAt?: string): string {
  if (!scheduledAt) return ''
  const date = new Date(scheduledAt)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function toTaskOption(task: Task, scheduled: boolean): FocusTaskOption {
  const subjectName = resolveTaskSubjectName(task)
  const rawTitle = task.title || t({ 'zh-CN': '未命名任务', en: 'Untitled task', ja: '無題のタスク' })
  return {
    id: task.id,
    name: rawTitle,
    displayName: formatDisplayTaskTitle(rawTitle, subjectName),
    scheduledAt: task.scheduledAt,
    durationMinutes: task.durationMinutes,
    subjectName,
    location: task.location?.trim() || '',
    timeStr: scheduled
      ? formatScheduledTime(task.scheduledAt)
      : t({ 'zh-CN': '待办任务', en: 'To-do task', ja: '未予定タスク' }),
    isFreeStudy: false,
    isScheduled: scheduled,
  }
}

const currentNow = computed(() => taskStore.currentNow ?? new Date())

function isSelectableFocusTask(task: Task, now: Date): boolean {
  return !isCompletedTask(task)
    && task.status !== 'cancelled'
    && !isOverdueTask(task, now)
}

const timelineTasks = computed<FocusTaskOption[]>(() =>
  (taskStore.allTasks ?? [])
    .filter((task) => Boolean(task.scheduledAt) && isSelectableFocusTask(task, currentNow.value))
    .sort((a, b) => (Date.parse(a.scheduledAt || '') || 0) - (Date.parse(b.scheduledAt || '') || 0))
    .map((task) => toTaskOption(task, true)),
)

const pendingFocusTasks = computed<FocusTaskOption[]>(() =>
  [...(taskStore.allTasks ?? [])]
    .filter((task) => !task.scheduledAt && isSelectableFocusTask(task, currentNow.value))
    .sort(comparePendingTasks)
    .map((task) => toTaskOption(task, false)),
)

const availableTasks = computed<FocusTaskOption[]>(() => [
  freeStudyTask.value,
  ...timelineTasks.value,
  ...pendingFocusTasks.value,
])

function matchesPickerQuery(option: FocusTaskOption, query: string): boolean {
  if (!query) return true
  return (
    option.displayName.toLowerCase().includes(query)
    || option.name.toLowerCase().includes(query)
    || option.subjectName.toLowerCase().includes(query)
  )
}

const normalizedPickerQuery = computed(() => taskPickerQuery.value.trim().toLowerCase())
const showFreeStudyOption = computed(() => matchesPickerQuery(freeStudyTask.value, normalizedPickerQuery.value))
const filteredTimelineTasks = computed(() =>
  timelineTasks.value.filter((task) => matchesPickerQuery(task, normalizedPickerQuery.value)),
)
const filteredPendingTasks = computed(() =>
  pendingFocusTasks.value.filter((task) => matchesPickerQuery(task, normalizedPickerQuery.value)),
)

const selectedTask = computed<FocusTaskOption>(() => {
  if (currentTaskId.value === 'free-study') return freeStudyTask.value
  return availableTasks.value.find((item) => item.id === currentTaskId.value) ?? freeStudyTask.value
})

const activeSession = computed(() => pomodoroStore.runtime.activeSession)

const displayedTask = computed<FocusTaskOption>(() => {
  const session = activeSession.value
  if (!session) return selectedTask.value
  if (session.taskId === null) return freeStudyTask.value

  const task = (taskStore.allTasks ?? []).find((item) => item.id === session.taskId)
  if (!task) {
    const label = t({ 'zh-CN': '关联任务暂不可见', en: 'Linked task unavailable', ja: '関連タスクを表示できません' })
    return {
      id: session.taskId,
      name: label,
      displayName: label,
      durationMinutes: undefined,
      subjectName: '',
      location: '',
      timeStr: '',
      isFreeStudy: false,
      isScheduled: false,
    }
  }
  return toTaskOption(task, Boolean(task.scheduledAt))
})

const requestedRouteTaskId = computed(() =>
  typeof route.query.taskId === 'string' ? route.query.taskId.trim() : '',
)

const waitingForRouteTaskHydration = computed(() =>
  Boolean(
    requestedRouteTaskId.value
    && !activeSession.value
    && !availableTasks.value.some((item) => !item.isFreeStudy && item.id === requestedRouteTaskId.value)
    && !hasCompletedRouteTaskHydration.value,
  ),
)

const targetFocusDurationSeconds = computed(() => {
  const task = displayedTask.value
  if (task.isFreeStudy || !task.durationMinutes || task.durationMinutes <= 0) {
    return DEFAULT_FOCUS_DURATION_SECONDS
  }
  return Math.min(240 * 60, Math.max(60, Math.round(task.durationMinutes) * 60))
})

const canSyncFocusDuration = computed(() =>
  pomodoroStore.isReady !== false
  && !waitingForRouteTaskHydration.value
  && !activeSession.value
  && !pomodoroStore.isRunning
  && pomodoroStore.runtime.phase !== 'break'
  && (pomodoroStore.runtime.elapsedBeforeRunMs ?? 0) === 0,
)

const selectedTaskRecord = computed(() => {
  if (displayedTask.value.isFreeStudy) return null
  return (taskStore.allTasks ?? []).find((item) => item.id === displayedTask.value.id) ?? null
})

const canCompleteSelectedTask = computed(() =>
  Boolean(
    !displayedTask.value.isFreeStudy
    && !activeSession.value
    && selectedTaskRecord.value
    && !isCompletedTask(selectedTaskRecord.value)
    && !isOverdueTask(selectedTaskRecord.value, currentNow.value)
    && typeof taskStore.updateTaskStatus === 'function',
  ),
)

const completedToday = computed(() => pomodoroStore.completedToday)
const focusSecondsToday = computed(() => {
  const liveElapsed = typeof pomodoroStore.getCurrentElapsedFocusSeconds === 'function'
    ? pomodoroStore.getCurrentElapsedFocusSeconds()
    : 0
  return pomodoroStore.focusSecondsToday + Math.max(0, liveElapsed)
})

const focusTotalParts = computed<FocusTotalParts>(() => {
  const parts = summarizeFocusDuration(focusSecondsToday.value)
  switch (parts.kind) {
    case 'zero':
      return { primary: '0', unit: t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }
    case 'under_minute':
      return { primary: '<1', unit: t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }
    case 'minutes':
      return { primary: String(parts.minutes), unit: t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }
    case 'hours_only':
      return { primary: String(parts.hours), unit: t({ 'zh-CN': '小时', en: 'h', ja: '時間' }) }
    case 'hours_minutes':
      return {
        primary: String(parts.hours),
        unit: t({ 'zh-CN': '小时', en: 'h', ja: '時間' }),
        secondary: String(parts.minutes),
        secondaryUnit: t({ 'zh-CN': '分', en: 'm', ja: '分' }),
      }
  }
})

function closeTaskPicker(): void {
  taskPickerOpen.value = false
  taskPickerQuery.value = ''
}

function toggleTaskPicker(): void {
  if (activeSession.value) return
  if (taskPickerOpen.value) {
    closeTaskPicker()
    return
  }
  taskStore.syncCurrentNow?.()
  taskPickerOpen.value = true
  void nextTick(() => {
    pickerSearchInputRef.value?.focus()
  })
}

function handleDocumentMouseDown(event: MouseEvent): void {
  const rootEl = taskPickerRef.value
  const target = event.target as Node | null
  if (rootEl && target && rootEl.contains(target)) return
  closeTaskPicker()
}

function handleDocumentKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
  if (event.key === 'Escape') closeTaskPicker()
}

function detachPickerListeners(): void {
  if (typeof document === 'undefined') return
  document.removeEventListener('mousedown', handleDocumentMouseDown)
  document.removeEventListener('keydown', handleDocumentKeyDown)
}

function clearTaskIdQuery(): void {
  if (isUnmounted || route.path !== '/pomodoro' || !route.query.taskId) return
  const query = { ...route.query }
  delete query.taskId
  void router.replace({ path: route.path, query, hash: route.hash })
}

function applyRequestedTaskFromRoute(): boolean {
  if (isUnmounted || route.path !== '/pomodoro') return false
  const requestedTaskId = requestedRouteTaskId.value
  if (!requestedTaskId || pomodoroStore.isReady === false || activeSession.value) return false
  const matched = availableTasks.value.find((item) => !item.isFreeStudy && item.id === requestedTaskId)
  if (!matched) return false
  userManuallySelected = true
  currentTaskId.value = matched.id
  clearTaskIdQuery()
  return true
}

function notifyUnavailableRouteTaskAndClear(): void {
  const taskId = requestedRouteTaskId.value
  if (
    isUnmounted
    || route.path !== '/pomodoro'
    || !taskId
    || pomodoroStore.isReady === false
    || lastNotifiedUnavailableTaskId === taskId
  ) {
    return
  }
  lastNotifiedUnavailableTaskId = taskId
  ElNotification({
    title: activeSession.value
      ? t({ 'zh-CN': '已有专注进行中', en: 'Focus session already active', ja: '進行中の集中セッションがあります' })
      : t({ 'zh-CN': '指定任务已不可专注', en: 'Task unavailable for focus', ja: '指定タスクは集中対象にできません' }),
    message: activeSession.value
      ? t({ 'zh-CN': '当前轮次结束后可切换到新任务', en: 'Switch tasks after the current round finishes', ja: '現在のセッション終了後にタスクを切り替えられます' })
      : t({ 'zh-CN': '该任务已完成、已逾期或不存在，已为你保留当前专注对象', en: 'The task is completed, overdue, or missing. Keeping current focus target.', ja: '完了・期限切れ・または存在しないため、現在の集中対象を維持します。' }),
    type: 'info',
    position: 'top-right',
  })
  clearTaskIdQuery()
}

function validateFocusStartTarget(): { taskId: string | null; focusDurationSeconds: number } | false {
  const targetBeforeSync = displayedTask.value
  const synced = taskStore.syncCurrentNow?.()
  const liveNow = synced && typeof synced.getTime === 'function' ? synced : currentNow.value
  if (targetBeforeSync.isFreeStudy) {
    return { taskId: null, focusDurationSeconds: targetFocusDurationSeconds.value }
  }
  const task = (taskStore.allTasks ?? []).find((item) => item.id === targetBeforeSync.id)
  if (!task || task.deletedAt || !isSelectableFocusTask(task, liveNow)) {
    userManuallySelected = false
    resolveDefaultTask()
    ElNotification({
      title: t({ 'zh-CN': '指定任务已不可专注', en: 'Task unavailable for focus', ja: '指定タスクは集中対象にできません' }),
      message: t({ 'zh-CN': '该任务已完成、已逾期或不存在，已为你切换专注对象', en: 'The task is completed, overdue, or missing. Switched focus target.', ja: '完了・期限切れ・または存在しないため、集中対象を切り替えました。' }),
      type: 'info',
      position: 'top-right',
    })
    return false
  }
  return { taskId: task.id, focusDurationSeconds: targetFocusDurationSeconds.value }
}

function reconcileStaleManualSelection(): void {
  if (!userManuallySelected || currentTaskId.value === 'free-study' || activeSession.value) return
  const stillAvailable = availableTasks.value.some((item) => item.id === currentTaskId.value)
  if (stillAvailable) return
  userManuallySelected = false
  resolveDefaultTask()
}

function resolveDefaultTask(): void {
  if (userManuallySelected) return

  const now = currentNow.value.getTime()
  const ongoingTask = timelineTasks.value.find((item) => {
    if (!item.scheduledAt) return false
    const start = Date.parse(item.scheduledAt)
    if (!Number.isFinite(start)) return false
    const end = start + (item.durationMinutes ?? 30) * 60_000
    return now >= start && now < end
  })
  if (ongoingTask) {
    currentTaskId.value = ongoingTask.id
    return
  }

  const imminentTask = timelineTasks.value.find((item) => {
    if (!item.scheduledAt) return false
    const start = Date.parse(item.scheduledAt)
    if (!Number.isFinite(start)) return false
    return start >= now && start <= now + 10 * 60_000
  })
  if (imminentTask) {
    currentTaskId.value = imminentTask.id
    return
  }

  currentTaskId.value = 'free-study'
}

function onTaskChange(val: string): void {
  userManuallySelected = true
  currentTaskId.value = val
}

function selectTaskOption(taskId: string): void {
  onTaskChange(taskId)
  closeTaskPicker()
}

async function markSelectedTaskComplete(): Promise<void> {
  const task = selectedTaskRecord.value
  if (!task || activeSession.value || completingTaskId.value || typeof taskStore.updateTaskStatus !== 'function') return
  const generation = authStore.loginGeneration
  completingTaskId.value = task.id
  try {
    await taskStore.updateTaskStatus(task.id, 'completed')
    if (isUnmounted || generation !== authStore.loginGeneration) return
    userManuallySelected = false
    closeTaskPicker()
    resolveDefaultTask()
    ElNotification({
      title: t({ 'zh-CN': '任务已完成', en: 'Task completed', ja: 'タスクを完了しました' }),
      message: task.title,
      type: 'success',
      position: 'top-right',
      duration: 2000,
    })
  } catch (error) {
    if (isUnmounted || generation !== authStore.loginGeneration) return
    ElNotification({
      title: t({ 'zh-CN': '标记完成失败', en: 'Could not complete task', ja: '完了にできませんでした' }),
      message: error instanceof Error ? error.message : String(error),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (generation === authStore.loginGeneration && completingTaskId.value === task.id) {
      completingTaskId.value = null
    }
  }
}

watch(
  [() => route.query.taskId, availableTasks, () => pomodoroStore.isReady],
  () => {
    if (isUnmounted || route.path !== '/pomodoro') return
    if (!requestedRouteTaskId.value) {
      lastNotifiedUnavailableTaskId = ''
    }
    if (applyRequestedTaskFromRoute()) return
    reconcileStaleManualSelection()
    if (!userManuallySelected) resolveDefaultTask()
    if (requestedRouteTaskId.value && pomodoroStore.isReady !== false && hasCompletedRouteTaskHydration.value) {
      notifyUnavailableRouteTaskAndClear()
    }
  },
  { immediate: true },
)

watch(
  [canSyncFocusDuration, targetFocusDurationSeconds],
  ([canSync, targetSeconds]) => {
    if (!canSync || typeof pomodoroStore.setFocusDurationSeconds !== 'function') return
    void Promise.resolve(pomodoroStore.setFocusDurationSeconds(targetSeconds)).catch((error) => {
      if (!isUnmounted) {
        console.error('Failed to sync Pomodoro focus duration:', error)
      }
    })
  },
  { immediate: true },
)

watch(taskPickerOpen, (isOpen) => {
  detachPickerListeners()
  if (!isOpen || typeof document === 'undefined') return
  document.addEventListener('mousedown', handleDocumentMouseDown)
  document.addEventListener('keydown', handleDocumentKeyDown)
})

watch(activeSession, (session) => {
  if (session) {
    closeTaskPicker()
    return
  }
  reconcileStaleManualSelection()
})

watch(
  () => authStore.loginGeneration,
  () => {
    hydrateGeneration += 1
    hasCompletedRouteTaskHydration.value = false
    lastNotifiedUnavailableTaskId = ''
    userManuallySelected = false
    currentTaskId.value = 'free-study'
    completingTaskId.value = null
    closeTaskPicker()
  },
  { flush: 'sync' },
)

onMounted(async () => {
  const generation = authStore.loginGeneration
  const currentHydration = hydrateGeneration
  await Promise.allSettled([
    (pomodoroStore.initialize?.() ?? Promise.resolve()).catch((error) => {
      console.error('Failed to initialize Pomodoro store:', error)
    }),
    Promise.resolve(taskStore.fetchTasks?.() ?? taskStore.loadLocalTasks?.() ?? Promise.resolve()).catch((error) => {
      console.error('Failed to load Pomodoro tasks:', error)
    }),
    Promise.resolve(subjectStore.loadSubjects?.() ?? Promise.resolve()).catch((error) => {
      console.error('Failed to load Pomodoro subjects:', error)
    }),
  ])
  if (isUnmounted || generation !== authStore.loginGeneration || currentHydration !== hydrateGeneration) return
  hasCompletedRouteTaskHydration.value = true
  taskStore.syncCurrentNow?.()
  if (!applyRequestedTaskFromRoute()) {
    resolveDefaultTask()
    notifyUnavailableRouteTaskAndClear()
  }
})

onUnmounted(() => {
  isUnmounted = true
  detachPickerListeners()
})
</script>

<style scoped>
.pomodoro-page {
  display: flex;
  width: 100%;
  height: 100%;
  background: #F7F6F3;
  position: relative;
  overflow: hidden;

  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-popover: 0 10px 28px rgba(0, 0, 0, 0.08), 0 2px 6px rgba(0, 0, 0, 0.03);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --color-primary-light: rgba(107, 123, 92, 0.12);
}

html.dark .pomodoro-page {
  background: #181816;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --card-border-subtle: rgba(255, 255, 255, 0.08);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-popover: 0 12px 32px rgba(0, 0, 0, 0.42), 0 2px 8px rgba(0, 0, 0, 0.24);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --color-primary-light: rgba(139, 154, 110, 0.16);
}

.main-content {
  width: 100%;
  max-width: 1160px;
  margin: 0 auto;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  padding-block: calc(clamp(20px, 2vh, 28px) - var(--card-padding-reduction));
  padding-inline: calc(clamp(24px, 2.8vw, 44px) - var(--card-padding-reduction));
  gap: calc(clamp(28px, 3.5vw, 56px) - var(--layout-gap-reduction));
  box-sizing: border-box;
}

.left-column {
  flex: 1.3 1 0;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.right-column {
  flex: 1 1 0;
  min-width: 340px;
  max-width: 440px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: calc(18px - var(--layout-gap-reduction));
}

.panel-card {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: calc(20px - var(--card-padding-reduction)) calc(22px - var(--card-padding-reduction));
  display: flex;
  flex-direction: column;
}

.task-card {
  position: relative;
  z-index: 10;
  overflow: visible;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  flex-shrink: 0;
}

.card-title {
  margin: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
}

.card-header-meta {
  font-size: 11.5px;
  color: var(--ink-muted);
  white-space: nowrap;
}

.card-action-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.card-action-link:hover:not(:disabled) {
  border-color: var(--olive-accent);
  color: var(--olive-accent);
}

.card-action-link:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.task-picker {
  position: relative;
  width: 100%;
}

.task-picker-trigger {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-primary);
  font-size: 13.5px;
  font-weight: 500;
  font-family: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.task-picker-trigger:hover:not(:disabled),
.task-picker-trigger.is-open:not(:disabled) {
  border-color: var(--olive-accent);
  background: var(--surface-card);
}

.task-picker-trigger:disabled {
  opacity: 0.72;
  cursor: not-allowed;
}

.trigger-text {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.trigger-chevron {
  flex-shrink: 0;
  color: var(--ink-muted);
  transition: transform 0.18s ease;
}

.task-picker-trigger.is-open .trigger-chevron {
  transform: rotate(180deg);
}

.task-picker-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 40;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 12px;
  box-shadow: var(--card-shadow-popover);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.task-picker-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
}

.search-icon {
  color: var(--ink-muted);
  flex-shrink: 0;
}

.picker-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--ink-primary);
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
}

.picker-search-input::placeholder {
  color: var(--ink-muted);
}

.task-picker-list {
  max-height: 256px;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.picker-group-label {
  padding: 8px 8px 3px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-muted);
}

.picker-option {
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-primary);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease;
}

.picker-option:hover {
  background: var(--surface-subtle);
}

.picker-option.is-selected {
  background: var(--color-primary-light);
  color: var(--olive-accent);
  font-weight: 600;
}

.picker-option-title {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.picker-option-aside {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  max-width: 46%;
}

.picker-option-subject {
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(139, 154, 110, 0.1);
  color: var(--ink-muted);
  font-size: 11px;
  font-weight: 500;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-option-duration {
  font-size: 11px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.picker-check-icon {
  color: var(--olive-accent);
  flex-shrink: 0;
}

.picker-empty {
  padding: 18px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--ink-muted);
}

.task-meta-strip {
  margin-top: 10px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.meta-subject-pill {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-primary-light);
  color: var(--olive-accent);
  font-size: 11.5px;
  font-weight: 500;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta-text,
.meta-location {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.meta-lock-note {
  width: 100%;
  font-size: 11.5px;
  color: var(--ink-muted);
}

.stats-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 6px 4px;
}

.stat-item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.stat-divider {
  width: 1px;
  height: 38px;
  background: var(--hairline-divider);
  flex-shrink: 0;
}

.stat-val-group {
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
}

.stat-val {
  font-size: 32px;
  font-weight: 700;
  line-height: 1.05;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.6px;
}

.stat-unit {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-muted);
}

.stat-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-muted);
}

@media (max-width: 960px) {
  .pomodoro-page {
    overflow-y: auto;
  }

  .main-content {
    padding: 16px;
    gap: 16px;
    height: auto;
    min-height: 100%;
    flex-direction: column;
  }

  .left-column {
    flex: none;
    height: auto;
    min-height: 380px;
  }

  .right-column {
    flex: none;
    min-width: 0;
    max-width: none;
    width: 100%;
    height: auto;
    justify-content: flex-start;
  }
}
</style>
