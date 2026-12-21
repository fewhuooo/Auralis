<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { ElNotification } from 'element-plus'
import {
  IconCalendarPlus,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconMapPin,
  IconPlayerPlay,
  IconPlus,
} from '@tabler/icons-vue'
import TimelineMiniCalendar from '@/components/timeline/TimelineMiniCalendar.vue'
import TimelineMonthView from '@/components/timeline/TimelineMonthView.vue'
import TimelineEventPopover, {
  type PopoverAnchor,
  type PopoverSavePayload,
} from '@/components/timeline/TimelineEventPopover.vue'
import TimelineDragConfirmModal from '@/components/timeline/TimelineDragConfirmModal.vue'
import { locale, t } from '@/i18n'
import {
  MAX_TASK_DURATION_MINUTES,
  MIN_TASK_DURATION_MINUTES,
  WEEK_DAY_END_MINUTES,
  WEEK_HOUR_HEIGHT,
  WEEK_SNAP_MINUTES,
  dateKeyFromLocalDate,
  findFirstFreeSlotOnDate,
  findNextFreeSlot,
  findOverlappingActiveTasks,
  formatDateTimeRangeSummary,
  formatMinutesAsClock,
  getSingleDayInfo,
  getWeekDays,
  layoutDayEvents,
  localIsoFromDateAndMinutes,
  parseDateKeyToLocalDate,
  snapMinutes,
  timelineDateKey,
  trimTaskText,
  type PositionedDayEvent,
} from '@/services/taskSchedulePlanner'
import {
  comparePendingTasks,
  isCompletedTask,
  isOverdueTask,
  isScheduledCompletionLocked,
  isScheduledIntervalEnded,
  isScheduledTaskPast,
} from '@/services/taskViewRules'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useTaskStore, type Task } from '@/store/useTaskStore'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'

interface WeekCardEvent {
  id: string
  task: Task
  startMin: number
  endMin: number
  isPast: boolean
  isImmutable: boolean
}

interface GridGhost {
  dateKey: string
  startMin: number
  endMin: number
  title: string
  isBlocked: boolean
}

interface PendingDragState {
  task: Task
}

interface PointerActionState {
  mode: 'move' | 'resize-top' | 'resize-bottom' | 'create'
  task?: Task
  originDateKey: string
  originStartMin: number
  originEndMin: number
  pointerStartX: number
  pointerStartY: number
  pointerOffsetMin: number
  hasMoved: boolean
  activeDateKey: string
  previewStartMin: number
  previewEndMin: number
  sourceEl?: HTMLElement
}

interface DragConfirmState {
  visible: boolean
  actionLabel: string
  task: Task | null
  operation: 'schedule' | 'unschedule' | 'resize'
  targetScheduledAt: string | null
  targetDurationMinutes: number
  beforeSummary: string
  afterSummary: string
  overlappingTitles: string[]
  saving: boolean
  errorMessage: string
}

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const taskStore = useTaskStore()
const subjectStore = useSubjectStore()
const { allTasks, pendingTasks, currentNow, isLoading } = storeToRefs(taskStore)

const viewMode = ref<'day' | 'week' | 'month'>('week')
const selectedAnchorDate = ref<Date>(new Date(currentNow.value.getTime()))

let routeTaskIntentGeneration = 0
let pendingTimelineFetch: Promise<Task[]> | null = null
let pendingTimelineFetchGeneration: symbol | null = null

function ensureTimelineTasksLoaded(): Promise<Task[]> {
  const generation = authStore.loginGeneration
  if (pendingTimelineFetch && pendingTimelineFetchGeneration === generation) {
    return pendingTimelineFetch
  }
  const run = taskStore.fetchTasks().finally(() => {
    if (pendingTimelineFetch === run) {
      pendingTimelineFetch = null
      pendingTimelineFetchGeneration = null
    }
  })
  pendingTimelineFetch = run
  pendingTimelineFetchGeneration = generation
  return run
}

watch(
  () => [route.query.date, route.query.view] as const,
  ([dateParam, viewParam]) => {
    if (typeof dateParam === 'string') {
      const parsed = parseDateKeyToLocalDate(dateParam)
      if (parsed) {
        selectedAnchorDate.value = parsed
      }
    }
    if (viewParam === 'day' || viewParam === 'week' || viewParam === 'month') {
      viewMode.value = viewParam
    }
  },
  { immediate: true },
)

const quickAddTitle = ref('')
const isQuickAdding = ref(false)
const unschedulingTaskIds = ref(new Set<string>())
const pendingPoolRef = ref<HTMLElement | null>(null)
const gridScrollRef = ref<HTMLElement | null>(null)
const columnsContainerRef = ref<HTMLElement | null>(null)

const pendingDrag = ref<PendingDragState | null>(null)
const pendingPoolDropHover = ref(false)
const gridGhost = ref<GridGhost | null>(null)
const pointerAction = ref<PointerActionState | null>(null)

const popoverVisible = ref(false)
const popoverMode = ref<'create' | 'edit'>('create')
const popoverTaskId = ref<string | null>(null)
const popoverTask = computed<Task | null>({
  get() {
    const id = popoverTaskId.value
    if (!id) return null
    return allTasks.value.find((task) => task.id === id && !task.deletedAt) ?? null
  },
  set(next) {
    popoverTaskId.value = next?.id ?? null
  },
})
const popoverAnchor = ref<PopoverAnchor | null>(null)
const popoverPrefillDateKey = ref<string | undefined>(undefined)
const popoverPrefillStartMin = ref<number | undefined>(undefined)
const popoverPrefillDurationMin = ref<number | undefined>(undefined)
const popoverDefaultScheduled = ref(true)
const isSavingPopover = ref(false)
const togglingTaskIds = ref(new Set<string>())
const deletingTaskIds = ref(new Set<string>())
const isPopoverBusy = computed(() => {
  if (isSavingPopover.value) return true
  const taskId = popoverTaskId.value
  if (!taskId) return false
  return (
    togglingTaskIds.value.has(taskId)
    || unschedulingTaskIds.value.has(taskId)
    || deletingTaskIds.value.has(taskId)
  )
})

let isUnmounted = false
let quickAddSeq = 0
let savePopoverSeq = 0
let dragConfirmSeq = 0
let currentNowSyncedAtMs = Date.now()

watch(
  () => currentNow.value.getTime(),
  () => {
    currentNowSyncedAtMs = Date.now()
  },
  { flush: 'sync' },
)

function getLiveNow(): Date {
  const syncFn = (taskStore as { syncCurrentNow?: () => Date }).syncCurrentNow
  if (typeof syncFn === 'function') {
    return syncFn()
  }
  return new Date(currentNow.value.getTime() + Math.max(0, Date.now() - currentNowSyncedAtMs))
}

const dragConfirm = ref<DragConfirmState>({
  visible: false,
  actionLabel: '',
  task: null,
  operation: 'schedule',
  targetScheduledAt: null,
  targetDurationMinutes: 30,
  beforeSummary: '',
  afterSummary: '',
  overlappingTitles: [],
  saving: false,
  errorMessage: '',
})

function resetTransientState(): void {
  routeTaskIntentGeneration += 1
  pendingTimelineFetch = null
  pendingTimelineFetchGeneration = null
  quickAddSeq += 1
  savePopoverSeq += 1
  dragConfirmSeq += 1
  quickAddTitle.value = ''
  isQuickAdding.value = false
  isSavingPopover.value = false
  togglingTaskIds.value.clear()
  unschedulingTaskIds.value.clear()
  deletingTaskIds.value.clear()
  popoverVisible.value = false
  popoverTask.value = null
  popoverAnchor.value = null
  popoverPrefillDateKey.value = undefined
  popoverPrefillStartMin.value = undefined
  popoverPrefillDurationMin.value = undefined
  cancelPointerAction()
  clearDragState()
  dragConfirm.value = {
    visible: false,
    actionLabel: '',
    task: null,
    operation: 'schedule',
    targetScheduledAt: null,
    targetDurationMinutes: 30,
    beforeSummary: '',
    afterSummary: '',
    overlappingTitles: [],
    saving: false,
    errorMessage: '',
  }
}

watch(
  () => authStore.loginGeneration,
  () => {
    resetTransientState()
  },
  { flush: 'sync' },
)

watch(popoverVisible, (visible) => {
  if (!visible) {
    popoverTaskId.value = null
  }
})

watch(
  [popoverVisible, popoverMode, popoverTask, isPopoverBusy],
  ([visible, mode, task, busy]) => {
    if (visible && mode === 'edit' && !task && !busy) {
      popoverVisible.value = false
      popoverTaskId.value = null
    }
  },
)

watch(
  pendingTasks,
  (tasks) => {
    const activeDrag = pendingDrag.value
    if (!activeDrag) return
    if (!tasks.some((task) => task.id === activeDrag.task.id && !isImmutableTask(task))) {
      clearDragState()
    }
  },
)

const hours = Array.from({ length: 24 }, (_, hour) => ({
  hour,
  label: `${String(hour).padStart(2, '0')}:00`,
}))

const weekDays = computed(() => getWeekDays(selectedAnchorDate.value, currentNow.value, locale.value))
const visibleGridDays = computed(() =>
  viewMode.value === 'day'
    ? [getSingleDayInfo(selectedAnchorDate.value, currentNow.value, locale.value)]
    : weekDays.value,
)

const weekMonthHeading = computed(() => {
  const days = weekDays.value
  const first = days[0]?.date ?? selectedAnchorDate.value
  const last = days[days.length - 1]?.date ?? first
  if (locale.value === 'en') {
    const fmt = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
    if (first.getMonth() === last.getMonth()) return fmt.format(first)
    return `${fmt.format(first)} – ${new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(last)}`
  }
  const firstLabel = `${first.getFullYear()}年${first.getMonth() + 1}月`
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) return firstLabel
  if (first.getFullYear() === last.getFullYear()) return `${firstLabel} – ${last.getMonth() + 1}月`
  return `${firstLabel} – ${last.getFullYear()}年${last.getMonth() + 1}月`
})

const calendarHeading = computed(() => {
  if (viewMode.value === 'day') {
    const day = getSingleDayInfo(selectedAnchorDate.value, currentNow.value, locale.value)
    if (locale.value === 'en') {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(day.date)
    }
    if (locale.value === 'ja') {
      return `${day.date.getFullYear()}年${day.monthNum}月${day.dayNum}日 (${day.weekdayLabel})`
    }
    return `${day.date.getFullYear()}年${day.monthNum}月${day.dayNum}日 ${day.weekdayLabel}`
  }
  if (viewMode.value === 'month') {
    if (locale.value === 'en') {
      return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(selectedAnchorDate.value)
    }
    return `${selectedAnchorDate.value.getFullYear()}年${selectedAnchorDate.value.getMonth() + 1}月`
  }
  return weekMonthHeading.value
})

const viewModeOptions = [
  { key: 'day' as const, label: { 'zh-CN': '日', en: 'Day', ja: '日' } },
  { key: 'week' as const, label: { 'zh-CN': '周', en: 'Week', ja: '週' } },
  { key: 'month' as const, label: { 'zh-CN': '月', en: 'Month', ja: '月' } },
]

const sortedPendingTasks = computed(() => [...pendingTasks.value].sort(comparePendingTasks))

const subjectOptions = computed(() =>
  subjectStore.subjects.map((subj) => ({ id: subj.id, name: subj.name })),
)

const subjectNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const subj of subjectStore.subjects) {
    map.set(subj.id, subj.name)
  }
  return map
})

const todayDateKey = computed(() => dateKeyFromLocalDate(currentNow.value))
const currentMinutesOfDay = computed(
  () => currentNow.value.getHours() * 60 + currentNow.value.getMinutes(),
)
const currentTimeLabel = computed(() => formatMinutesAsClock(currentMinutesOfDay.value))
const isCurrentWeekVisible = computed(() =>
  visibleGridDays.value.some((day) => day.dateKey === todayDateKey.value),
)

const positionedEventsByDay = computed(() => {
  const buckets = new Map<string, WeekCardEvent[]>()
  for (const day of visibleGridDays.value) {
    buckets.set(day.dateKey, [])
  }

  for (const task of allTasks.value) {
    if (!task.scheduledAt || task.deletedAt || isCancelledTask(task)) continue
    const dateKey = timelineDateKey(task.scheduledAt)
    const list = dateKey ? buckets.get(dateKey) : undefined
    if (!list) continue

    const start = new Date(task.scheduledAt)
    if (Number.isNaN(start.getTime())) continue
    const startMin = start.getHours() * 60 + start.getMinutes()
    const rawDuration = Math.max(MIN_TASK_DURATION_MINUTES, task.durationMinutes || 30)
    const endMin = Math.min(WEEK_DAY_END_MINUTES, startMin + rawDuration)

    list.push({
      id: task.id,
      task,
      startMin,
      endMin,
      isPast: isScheduledTaskPast(task, currentNow.value),
      isImmutable: isImmutableTask(task),
    })
  }

  const layoutMap: Record<string, Array<PositionedDayEvent<WeekCardEvent>>> = {}
  for (const [dateKey, dayEvents] of buckets.entries()) {
    layoutMap[dateKey] = layoutDayEvents(dayEvents)
  }
  return layoutMap
})

function isCancelledTask(task: Task): boolean {
  return task.status === 'cancelled'
}

function isImmutableTask(task: Task, now = currentNow.value): boolean {
  return (
    isCompletedTask(task)
    || isCancelledTask(task)
    || isScheduledIntervalEnded(task, now)
  )
}

function formatDueBadge(dueAt?: string): string {
  if (!dueAt) return ''
  const parsed = new Date(dueAt)
  if (Number.isNaN(parsed.getTime())) return ''
  return `DDL ${parsed.getMonth() + 1}/${parsed.getDate()}`
}

function scrollGridNearCurrentTime(): void {
  const container = gridScrollRef.value
  if (!container) return
  const focusMinutes = Math.max(0, currentNow.value.getHours() * 60 - 90)
  container.scrollTop = focusMinutes * (WEEK_HOUR_HEIGHT / 60)
}

function handleSelectMiniCalendarDate(date: Date): void {
  selectedAnchorDate.value = new Date(date.getTime())
}

function handleGoToday(): void {
  const now = getLiveNow()
  selectedAnchorDate.value = new Date(now.getTime())
  if (viewMode.value !== 'month') {
    void nextTick(() => scrollGridNearCurrentTime())
  }
}

function shiftAnchor(delta: number): void {
  if (isPopoverBusy.value) return
  popoverVisible.value = false
  const base = selectedAnchorDate.value
  if (viewMode.value === 'day') {
    selectedAnchorDate.value = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta, 12, 0, 0, 0)
    return
  }
  if (viewMode.value === 'week') {
    selectedAnchorDate.value = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta * 7, 12, 0, 0, 0)
    return
  }
  selectedAnchorDate.value = new Date(base.getFullYear(), base.getMonth() + delta, 1, 12, 0, 0, 0)
}

function setViewMode(mode: 'day' | 'week' | 'month'): void {
  if (isPopoverBusy.value) return
  popoverVisible.value = false
  viewMode.value = mode
  if (mode !== 'month') {
    void nextTick(() => scrollGridNearCurrentTime())
  }
}

function openTimelineDayView(dateKey: string): void {
  const parsed = parseDateKeyToLocalDate(dateKey)
  if (!parsed) return
  selectedAnchorDate.value = parsed
  setViewMode('day')
}

function handleMonthCreateDay(dateKey: string): void {
  if (isPopoverBusy.value) return
  const liveNow = getLiveNow()
  const liveTodayKey = dateKeyFromLocalDate(liveNow)
  if (dateKey < liveTodayKey) {
    notifyPastTimeBlocked()
    return
  }
  if (dateKey === liveTodayKey) {
    const liveMinutes = liveNow.getHours() * 60 + liveNow.getMinutes()
    const nextMin = Math.ceil((liveMinutes + 1) / WEEK_SNAP_MINUTES) * WEEK_SNAP_MINUTES
    if (nextMin > WEEK_DAY_END_MINUTES - WEEK_SNAP_MINUTES) {
      notifyPastTimeBlocked()
      return
    }
    openCreatePopover({
      dateKey,
      startMin: nextMin,
      durationMin: Math.min(60, WEEK_DAY_END_MINUTES - nextMin),
    })
    return
  }
  openCreatePopover({
    dateKey,
    startMin: 9 * 60,
    durationMin: 60,
  })
}

function handleMonthDropPending(dateKey: string): void {
  const dragged = pendingDrag.value?.task
  clearDragState()
  const liveNow = getLiveNow()
  if (!dragged || isImmutableTask(dragged, liveNow)) return
  const duration = Math.max(MIN_TASK_DURATION_MINUTES, dragged.durationMinutes || 30)
  const slot = findFirstFreeSlotOnDate(allTasks.value, dateKey, duration, liveNow)
  if (!slot) {
    notifyPastTimeBlocked()
    return
  }
  openScheduleConfirmModal({
    task: dragged,
    actionLabel: t({ 'zh-CN': '确认排入日程', en: 'Schedule task', ja: '予定に配置' }),
    operation: 'schedule',
    targetScheduledAt: slot.scheduledAt,
    targetDurationMinutes: slot.durationMinutes,
  })
}

function openCreatePopover(prefill?: {
  dateKey?: string
  startMin?: number
  durationMin?: number
  anchorEl?: HTMLElement | null
  placement?: 'right' | 'left'
  toggleIfOpen?: boolean
}): void {
  if (isPopoverBusy.value) return
  if (prefill?.toggleIfOpen && popoverVisible.value && popoverMode.value === 'create') {
    popoverVisible.value = false
    return
  }
  getLiveNow()
  popoverMode.value = 'create'
  popoverTask.value = null
  popoverDefaultScheduled.value = true
  popoverPrefillDateKey.value = prefill?.dateKey
  popoverPrefillStartMin.value = prefill?.startMin
  popoverPrefillDurationMin.value = prefill?.durationMin
  popoverAnchor.value = prefill?.anchorEl ? toAnchorRect(prefill.anchorEl, prefill.placement ?? 'right') : null
  popoverVisible.value = true
}

function openEditPopover(task: Task, anchorEl?: HTMLElement | null, placement: 'right' | 'left' = 'right'): void {
  if (isPopoverBusy.value) return
  getLiveNow()
  popoverMode.value = 'edit'
  popoverTask.value = task
  popoverDefaultScheduled.value = Boolean(task.scheduledAt)
  popoverPrefillDateKey.value = undefined
  popoverPrefillStartMin.value = undefined
  popoverPrefillDurationMin.value = undefined
  popoverAnchor.value = anchorEl ? toAnchorRect(anchorEl, placement) : null
  popoverVisible.value = true
}

watch(
  () => route.query.taskId,
  async (rawTaskId) => {
    if (isUnmounted || route.path !== '/timeline') return
    const taskId = typeof rawTaskId === 'string' ? rawTaskId.trim() : ''
    if (!taskId) return

    const expectedGeneration = authStore.loginGeneration
    const intentGeneration = ++routeTaskIntentGeneration
    let target = allTasks.value.find((candidate) => candidate.id === taskId)
    if (!target) {
      await ensureTimelineTasksLoaded()
      if (
        isUnmounted
        || route.path !== '/timeline'
        || authStore.loginGeneration !== expectedGeneration
        || routeTaskIntentGeneration !== intentGeneration
        || route.query.taskId !== taskId
      ) {
        return
      }
      target = allTasks.value.find((candidate) => candidate.id === taskId)
    }

    if (target) {
      if (target.scheduledAt) {
        const scheduledDate = new Date(target.scheduledAt)
        if (Number.isFinite(scheduledDate.getTime())) {
          selectedAnchorDate.value = scheduledDate
        }
      }
      openEditPopover(target)
    }

    if (
      isUnmounted
      || route.path !== '/timeline'
      || authStore.loginGeneration !== expectedGeneration
      || routeTaskIntentGeneration !== intentGeneration
      || route.query.taskId !== taskId
    ) {
      return
    }
    const query = { ...route.query }
    delete query.taskId
    await router.replace({ path: route.path, query, hash: route.hash })
  },
  { immediate: true },
)

function toAnchorRect(el: HTMLElement, placement: 'right' | 'left' = 'right'): PopoverAnchor {
  const rect = el.getBoundingClientRect()
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    placement,
  }
}

async function handleQuickAdd(): Promise<void> {
  const rawTitle = quickAddTitle.value
  const title = trimTaskText(rawTitle)
  if (!title || isQuickAdding.value) return
  if (rawTitle.includes('\0') || title.length > 240) {
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '创建待办失败', en: 'Failed to create task', ja: 'タスク作成に失敗しました' }),
      message: rawTitle.includes('\0')
        ? t({
            'zh-CN': '任务标题不能包含非法空字符',
            en: 'Task title cannot contain NUL characters',
            ja: 'タイトルに不正な制御文字は使用できません',
          })
        : t({
            'zh-CN': '任务标题不能超过 240 字',
            en: 'Task title must be 240 characters or fewer',
            ja: 'タイトルは240文字以内で入力してください',
          }),
    })
    return
  }

  const expectedGeneration = authStore.loginGeneration
  const expectedSeq = ++quickAddSeq
  isQuickAdding.value = true
  try {
    await taskStore.addTask({
      title,
      durationMinutes: 30,
    })
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || quickAddSeq !== expectedSeq) return
    quickAddTitle.value = ''
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || quickAddSeq !== expectedSeq) return
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '创建待办失败', en: 'Failed to create task', ja: 'タスク作成に失敗しました' }),
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (!isUnmounted && quickAddSeq === expectedSeq) {
      isQuickAdding.value = false
    }
  }
}

function handleQuickAddKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  void handleQuickAdd()
}

const handleCreateTask = async (taskData: {
  title: string
  description?: string
  subjectId?: string | null
  location?: string | null
  scheduledAt?: string | null
  durationMinutes?: number
  dueAt?: string
}): Promise<void> => {
  await taskStore.addTask({
    title: taskData.title,
    description: taskData.description,
    subjectId: taskData.subjectId ?? undefined,
    location: taskData.location ?? undefined,
    scheduledAt: taskData.scheduledAt ?? undefined,
    durationMinutes: taskData.durationMinutes || 60,
    dueAt: taskData.dueAt,
  })
}

async function handleSavePopover(payload: PopoverSavePayload): Promise<void> {
  if (isPopoverBusy.value) return
  const expectedGeneration = authStore.loginGeneration
  const expectedSeq = ++savePopoverSeq
  isSavingPopover.value = true
  try {
    if (payload.mode === 'create') {
      await handleCreateTask({
        title: payload.title,
        description: payload.description,
        subjectId: payload.subjectId,
        location: payload.location,
        scheduledAt: payload.scheduledAt,
        durationMinutes: payload.durationMinutes,
        dueAt: payload.dueAt ?? undefined,
      })
      if (isUnmounted || authStore.loginGeneration !== expectedGeneration || savePopoverSeq !== expectedSeq) return
      popoverVisible.value = false
      ElNotification({
        type: 'success',
        title: t({ 'zh-CN': '已创建任务', en: 'Task created', ja: 'タスクを作成しました' }),
        message: payload.title,
      })
      return
    }

    if (!payload.taskId) return
    await taskStore.updateTaskDetails(payload.taskId, {
      title: payload.title,
      description: payload.description,
      subjectId: payload.subjectId,
      location: payload.location,
      dueAt: payload.dueAt,
      ...(payload.scheduleChanged
        ? {
            scheduledAt: payload.scheduledAt,
            durationMinutes: payload.durationMinutes,
          }
        : {}),
    })
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || savePopoverSeq !== expectedSeq) return
    popoverVisible.value = false
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || savePopoverSeq !== expectedSeq) return
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '保存失败', en: 'Save failed', ja: '保存に失敗しました' }),
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (!isUnmounted && savePopoverSeq === expectedSeq) {
      isSavingPopover.value = false
    }
  }
}

async function handleToggleComplete(task: Task): Promise<void> {
  if (togglingTaskIds.value.has(task.id)) return
  const expectedGeneration = authStore.loginGeneration
  togglingTaskIds.value.add(task.id)
  const nextStatus = isCompletedTask(task) ? 'pending' : 'completed'
  try {
    await taskStore.updateTaskStatus(task.id, nextStatus)
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    if (popoverTaskId.value === task.id) {
      popoverVisible.value = false
    }
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '状态更新失败', en: 'Status update failed', ja: 'ステータス更新失敗' }),
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (!isUnmounted && authStore.loginGeneration === expectedGeneration) {
      togglingTaskIds.value.delete(task.id)
    }
  }
}

async function handleUnscheduleTask(task: Task): Promise<void> {
  if (isImmutableTask(task, getLiveNow())) return
  if (unschedulingTaskIds.value.has(task.id)) return
  const expectedGeneration = authStore.loginGeneration
  unschedulingTaskIds.value.add(task.id)
  try {
    await taskStore.unscheduleTask(task.id)
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    if (popoverTaskId.value === task.id) {
      popoverVisible.value = false
    }
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '移回待办失败', en: 'Unschedule failed', ja: '未配置への移動失敗' }),
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (!isUnmounted && authStore.loginGeneration === expectedGeneration) {
      unschedulingTaskIds.value.delete(task.id)
    }
  }
}

async function handleDeleteTask(task: Task): Promise<void> {
  if (deletingTaskIds.value.has(task.id)) return
  const expectedGeneration = authStore.loginGeneration
  deletingTaskIds.value.add(task.id)
  try {
    await taskStore.deleteTask(task.id)
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    if (popoverTaskId.value === task.id) {
      popoverVisible.value = false
    }
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration) return
    ElNotification({
      type: 'error',
      title: t({ 'zh-CN': '删除失败', en: 'Delete failed', ja: '削除に失敗しました' }),
      message: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (!isUnmounted && authStore.loginGeneration === expectedGeneration) {
      deletingTaskIds.value.delete(task.id)
    }
  }
}

function handleStartPomodoro(task: Task): void {
  const liveNow = getLiveNow()
  if (isPopoverBusy.value || isCompletedTask(task) || task.status === 'cancelled' || isOverdueTask(task, liveNow)) return
  popoverVisible.value = false
  void router.push({ path: '/pomodoro', query: { taskId: task.id } })
}

function openScheduleConfirmModal(input: {
  task: Task
  actionLabel: string
  operation: 'schedule' | 'unschedule' | 'resize'
  targetScheduledAt: string | null
  targetDurationMinutes: number
}): void {
  if (isPopoverBusy.value) return
  popoverVisible.value = false
  const beforeSummary = input.task.scheduledAt
    ? formatDateTimeRangeSummary(input.task.scheduledAt, input.task.durationMinutes || 30, locale.value)
    : t({ 'zh-CN': '未排期', en: 'Unscheduled', ja: '未配置' })

  const afterSummary = input.targetScheduledAt
    ? formatDateTimeRangeSummary(input.targetScheduledAt, input.targetDurationMinutes, locale.value)
    : t({ 'zh-CN': '移回待办池', en: 'Pending pool', ja: '未配置へ戻す' })

  const overlaps = input.targetScheduledAt
    ? findOverlappingActiveTasks(
        allTasks.value,
        input.targetScheduledAt,
        input.targetDurationMinutes,
        input.task.id,
      ).map((item) => item.title)
    : []

  dragConfirm.value = {
    visible: true,
    actionLabel: input.actionLabel,
    task: input.task,
    operation: input.operation,
    targetScheduledAt: input.targetScheduledAt,
    targetDurationMinutes: input.targetDurationMinutes,
    beforeSummary,
    afterSummary,
    overlappingTitles: overlaps,
    saving: false,
    errorMessage: '',
  }
}

function handleQuickPlacePending(task: Task): void {
  const liveNow = getLiveNow()
  if (isImmutableTask(task, liveNow)) return
  const duration = Math.max(MIN_TASK_DURATION_MINUTES, task.durationMinutes || 30)
  const slot = findNextFreeSlot(allTasks.value, duration, liveNow)
  openScheduleConfirmModal({
    task,
    actionLabel: t({ 'zh-CN': '快速排入空闲时段', en: 'Quick-place to free slot', ja: '空き時間に配置' }),
    operation: 'schedule',
    targetScheduledAt: slot.scheduledAt,
    targetDurationMinutes: slot.durationMinutes,
  })
}

async function handleConfirmScheduleChange(): Promise<void> {
  const initialState = dragConfirm.value
  const targetTask = initialState.task
  if (!targetTask || initialState.saving) return
  const latestTask = allTasks.value.find((item) => item.id === targetTask.id)
  if (!latestTask || latestTask.deletedAt) {
    dragConfirm.value.errorMessage = t({
      'zh-CN': '任务已不存在或已被删除',
      en: 'Task no longer exists or was deleted',
      ja: 'タスクは存在しないか削除されています',
    })
    return
  }
  if (isImmutableTask(latestTask, getLiveNow())) {
    dragConfirm.value.errorMessage = t({
      'zh-CN': '任务时段已结束或已锁定，无法修改排期',
      en: 'Task slot has ended or is locked; schedule cannot be changed',
      ja: '期間終了またはロック済みのため予定を変更できません',
    })
    return
  }

  const expectedGeneration = authStore.loginGeneration
  const expectedSeq = ++dragConfirmSeq
  const operation = initialState.operation
  const targetScheduledAt = initialState.targetScheduledAt
  const targetDurationMinutes = initialState.targetDurationMinutes
  const originScheduledAt = targetTask.scheduledAt

  dragConfirm.value.saving = true
  dragConfirm.value.errorMessage = ''
  try {
    if (operation === 'unschedule') {
      await taskStore.unscheduleTask(targetTask.id)
    } else if (operation === 'resize') {
      await taskStore.updateTaskDetails(targetTask.id, {
        ...(targetScheduledAt && targetScheduledAt !== originScheduledAt
          ? { scheduledAt: targetScheduledAt }
          : {}),
        durationMinutes: targetDurationMinutes,
      })
    } else if (targetScheduledAt) {
      await taskStore.scheduleTask(targetTask.id, targetScheduledAt, targetDurationMinutes)
    }
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || dragConfirmSeq !== expectedSeq) return
    dragConfirm.value.visible = false
  } catch (error) {
    if (isUnmounted || authStore.loginGeneration !== expectedGeneration || dragConfirmSeq !== expectedSeq) return
    dragConfirm.value.errorMessage = error instanceof Error ? error.message : String(error)
  } finally {
    if (!isUnmounted && dragConfirmSeq === expectedSeq) {
      dragConfirm.value.saving = false
    }
  }
}

function handleCancelScheduleChange(): void {
  if (dragConfirm.value.saving) return
  dragConfirm.value.visible = false
  dragConfirm.value.errorMessage = ''
}

function attachGlobalDragListeners(): void {
  if (typeof window === 'undefined') return
  window.addEventListener('dragend', clearDragState)
  window.addEventListener('drop', clearDragState)
}

function detachGlobalDragListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('dragend', clearDragState)
  window.removeEventListener('drop', clearDragState)
}

function clearDragState(): void {
  detachGlobalDragListeners()
  pendingDrag.value = null
  pendingPoolDropHover.value = false
  gridGhost.value = null
}

function handlePendingDragStart(event: DragEvent, task: Task): void {
  if (isImmutableTask(task, getLiveNow())) {
    event.preventDefault()
    return
  }
  pendingDrag.value = { task }
  attachGlobalDragListeners()
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-auralis-pending-task', task.id)
  }
}

function computeSnappedStartFromEvent(event: DragEvent | MouseEvent, columnEl: HTMLElement, durationMinutes: number): number {
  const rect = columnEl.getBoundingClientRect()
  const rawMinutes = ((event.clientY - rect.top) / WEEK_HOUR_HEIGHT) * 60
  const maxStart = Math.max(0, WEEK_DAY_END_MINUTES - Math.max(WEEK_SNAP_MINUTES, durationMinutes))
  return snapMinutes(rawMinutes, WEEK_SNAP_MINUTES, maxStart)
}

function isCandidateStartInPast(dateKey: string, startMin: number, now = getLiveNow()): boolean {
  const candidateMs = Date.parse(localIsoFromDateAndMinutes(dateKey, startMin))
  return Number.isFinite(candidateMs) && candidateMs < now.getTime()
}

function notifyPastTimeBlocked(): void {
  ElNotification({
    type: 'warning',
    title: t({ 'zh-CN': '不可排到过去时间', en: 'Past time blocked', ja: '過去の時間は指定できません' }),
    message: t({ 'zh-CN': '不能将任务安排或移动到过去的时间', en: 'Cannot schedule or move tasks into the past', ja: '過去の日時にはタスクを配置できません' }),
  })
}

function handleColumnDragOver(event: DragEvent, dateKey: string): void {
  const dragged = pendingDrag.value?.task
  if (!dragged) return
  event.preventDefault()
  const colEl = event.currentTarget as HTMLElement | null
  if (!colEl) return
  const duration = Math.max(MIN_TASK_DURATION_MINUTES, dragged.durationMinutes || 30)
  const startMin = computeSnappedStartFromEvent(event, colEl, duration)
  gridGhost.value = {
    dateKey,
    startMin,
    endMin: Math.min(WEEK_DAY_END_MINUTES, startMin + duration),
    title: dragged.title,
    isBlocked: isCandidateStartInPast(dateKey, startMin, getLiveNow()),
  }
}

function handleColumnsDragLeave(event: DragEvent): void {
  if (!pendingDrag.value) return
  const container = columnsContainerRef.value
  if (container && event.relatedTarget && container.contains?.(event.relatedTarget as Node)) {
    return
  }
  gridGhost.value = null
}

function handleColumnDrop(event: DragEvent, dateKey: string): void {
  event.preventDefault()
  const dragged = pendingDrag.value?.task
  const colEl = event.currentTarget as HTMLElement | null
  clearDragState()
  const liveNow = getLiveNow()
  if (!dragged || !colEl) return
  if (isImmutableTask(dragged, liveNow)) return

  const duration = Math.max(MIN_TASK_DURATION_MINUTES, dragged.durationMinutes || 30)
  const startMin = computeSnappedStartFromEvent(event, colEl, duration)
  if (isCandidateStartInPast(dateKey, startMin, liveNow)) {
    notifyPastTimeBlocked()
    return
  }

  openScheduleConfirmModal({
    task: dragged,
    actionLabel: t({ 'zh-CN': '确认排入日程', en: 'Schedule task', ja: '予定に配置' }),
    operation: 'schedule',
    targetScheduledAt: localIsoFromDateAndMinutes(dateKey, startMin),
    targetDurationMinutes: duration,
  })
}

function handleColumnDblClick(event: MouseEvent, dateKey: string): void {
  if (isPopoverBusy.value) return
  const target = event.target as { closest?: (selector: string) => unknown } | null
  if (target?.closest?.('.event-card')) return
  const colEl = event.currentTarget as HTMLElement | null
  if (!colEl) return
  const startMin = computeSnappedStartFromEvent(event, colEl, 60)
  if (isCandidateStartInPast(dateKey, startMin, getLiveNow())) {
    notifyPastTimeBlocked()
    return
  }
  openCreatePopover({
    dateKey,
    startMin,
    durationMin: 60,
  })
}

function resolveDayKeyFromPointerX(clientX: number, fallbackDateKey: string): string {
  const container = columnsContainerRef.value
  const days = visibleGridDays.value
  if (!container || days.length === 0) return fallbackDateKey
  const rect = container.getBoundingClientRect()
  if (rect.width <= 0) return fallbackDateKey
  const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width))
  const dayIndex = Math.floor(ratio * days.length)
  return days[dayIndex]?.dateKey ?? fallbackDateKey
}

function resolveMinutesFromPointerY(clientY: number): number {
  const container = columnsContainerRef.value
  if (!container) return 0
  const rect = container.getBoundingClientRect()
  return ((clientY - rect.top) / WEEK_HOUR_HEIGHT) * 60
}

function beginCardPointerAction(
  event: MouseEvent,
  mode: 'move' | 'resize-top' | 'resize-bottom',
  ev: PositionedDayEvent<WeekCardEvent>,
  dateKey: string,
): void {
  if (event.button !== 0 || isPopoverBusy.value) return
  const sourceEl = event.currentTarget as HTMLElement
  if (ev.isImmutable || isImmutableTask(ev.task, getLiveNow())) {
    if (mode === 'move') openEditPopover(ev.task, sourceEl)
    return
  }
  if (mode !== 'move') {
    popoverVisible.value = false
  }

  const pointerMinutes = resolveMinutesFromPointerY(event.clientY)
  pointerAction.value = {
    mode,
    task: ev.task,
    originDateKey: dateKey,
    originStartMin: ev.startMin,
    originEndMin: ev.endMin,
    pointerStartX: event.clientX,
    pointerStartY: event.clientY,
    pointerOffsetMin: mode === 'move' ? pointerMinutes - ev.startMin : 0,
    hasMoved: false,
    activeDateKey: dateKey,
    previewStartMin: ev.startMin,
    previewEndMin: ev.endMin,
    sourceEl: mode === 'move' ? sourceEl : (sourceEl.closest('.event-card') as HTMLElement | undefined) ?? sourceEl,
  }
  attachGlobalPointerListeners()
}

function beginBlankDragCreate(event: MouseEvent, dateKey: string): void {
  if (event.button !== 0 || isPopoverBusy.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest?.('.event-card')) return
  popoverVisible.value = false
  const rawMin = resolveMinutesFromPointerY(event.clientY)
  const startMin = snapMinutes(rawMin, WEEK_SNAP_MINUTES, WEEK_DAY_END_MINUTES - WEEK_SNAP_MINUTES)
  pointerAction.value = {
    mode: 'create',
    originDateKey: dateKey,
    originStartMin: startMin,
    originEndMin: Math.min(WEEK_DAY_END_MINUTES, startMin + 30),
    pointerStartX: event.clientX,
    pointerStartY: event.clientY,
    pointerOffsetMin: 0,
    hasMoved: false,
    activeDateKey: dateKey,
    previewStartMin: startMin,
    previewEndMin: Math.min(WEEK_DAY_END_MINUTES, startMin + 30),
  }
  attachGlobalPointerListeners()
}

function cancelPointerAction(): void {
  detachGlobalPointerListeners()
  pointerAction.value = null
  gridGhost.value = null
  pendingPoolDropHover.value = false
}

function handleGlobalPointerKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
  if (event.key === 'Escape' && pointerAction.value) {
    cancelPointerAction()
  }
}

function handleGlobalMouseMove(event: MouseEvent): void {
  const action = pointerAction.value
  if (!action) return
  if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
    cancelPointerAction()
    return
  }

  const distance = Math.hypot(event.clientX - action.pointerStartX, event.clientY - action.pointerStartY)
  if (!action.hasMoved && distance < 5) return
  if (!action.hasMoved) {
    popoverVisible.value = false
    action.hasMoved = true
  }

  const rawMin = resolveMinutesFromPointerY(event.clientY)
  const liveNow = getLiveNow()

  if (action.mode === 'move') {
    const poolRect = pendingPoolRef.value?.getBoundingClientRect()
    const overPool = Boolean(
      poolRect
      && event.clientX >= poolRect.left
      && event.clientX <= poolRect.right
      && event.clientY >= poolRect.top
      && event.clientY <= poolRect.bottom,
    )
    if (overPool) {
      pendingPoolDropHover.value = true
      gridGhost.value = null
      return
    }
    pendingPoolDropHover.value = false

    const canonicalDuration = Math.max(MIN_TASK_DURATION_MINUTES, action.task?.durationMinutes || 30)
    const dayLimitMaxStart = Math.max(0, WEEK_DAY_END_MINUTES - Math.min(WEEK_DAY_END_MINUTES, canonicalDuration))
    const effectiveMaxStart = action.originStartMin > dayLimitMaxStart
      ? WEEK_DAY_END_MINUTES - WEEK_SNAP_MINUTES
      : dayLimitMaxStart
    const targetDateKey = resolveDayKeyFromPointerX(event.clientX, action.originDateKey)
    const snappedStart = snapMinutes(rawMin - action.pointerOffsetMin, WEEK_SNAP_MINUTES, effectiveMaxStart)
    action.activeDateKey = targetDateKey
    action.previewStartMin = snappedStart
    action.previewEndMin = Math.min(WEEK_DAY_END_MINUTES, snappedStart + canonicalDuration)
    gridGhost.value = {
      dateKey: targetDateKey,
      startMin: snappedStart,
      endMin: action.previewEndMin,
      title: action.task?.title ?? '',
      isBlocked: isCandidateStartInPast(targetDateKey, snappedStart, liveNow),
    }
    return
  }

  if (action.mode === 'resize-top') {
    const minStart = Math.max(0, action.originEndMin - MAX_TASK_DURATION_MINUTES)
    const maxStart = action.originEndMin - WEEK_SNAP_MINUTES
    const snappedStart = Math.max(minStart, snapMinutes(rawMin, WEEK_SNAP_MINUTES, maxStart))
    action.previewStartMin = snappedStart
    action.previewEndMin = action.originEndMin
    gridGhost.value = {
      dateKey: action.originDateKey,
      startMin: snappedStart,
      endMin: action.originEndMin,
      title: action.task?.title ?? '',
      isBlocked: isCandidateStartInPast(action.originDateKey, snappedStart, liveNow),
    }
    return
  }

  if (action.mode === 'resize-bottom') {
    const minEnd = action.originStartMin + WEEK_SNAP_MINUTES
    const maxEnd = Math.min(WEEK_DAY_END_MINUTES, action.originStartMin + MAX_TASK_DURATION_MINUTES)
    const snappedEnd = Math.max(minEnd, snapMinutes(rawMin, WEEK_SNAP_MINUTES, maxEnd))
    const candidateEndMs = Date.parse(localIsoFromDateAndMinutes(action.originDateKey, snappedEnd))
    action.previewStartMin = action.originStartMin
    action.previewEndMin = snappedEnd
    gridGhost.value = {
      dateKey: action.originDateKey,
      startMin: action.originStartMin,
      endMin: snappedEnd,
      title: action.task?.title ?? '',
      isBlocked: Number.isFinite(candidateEndMs) && candidateEndMs <= liveNow.getTime(),
    }
    return
  }

  // mode === 'create'
  const snappedCursor = snapMinutes(rawMin, WEEK_SNAP_MINUTES, WEEK_DAY_END_MINUTES)
  const draggingUp = snappedCursor < action.originStartMin
  const rawEndMin = draggingUp
    ? Math.max(snappedCursor + 30, action.originStartMin)
    : Math.max(action.originStartMin + 30, snappedCursor)
  const clampedEndMin = Math.min(WEEK_DAY_END_MINUTES, rawEndMin)
  const startMin = draggingUp
    ? Math.max(snappedCursor, clampedEndMin - MAX_TASK_DURATION_MINUTES)
    : action.originStartMin
  action.previewStartMin = startMin
  action.previewEndMin = draggingUp
    ? clampedEndMin
    : Math.min(clampedEndMin, startMin + MAX_TASK_DURATION_MINUTES)
  gridGhost.value = {
    dateKey: action.originDateKey,
    startMin: action.previewStartMin,
    endMin: action.previewEndMin,
    title: t({ 'zh-CN': '新建日程', en: 'New Event', ja: '新規予定' }),
    isBlocked: isCandidateStartInPast(action.originDateKey, action.previewStartMin, liveNow),
  }
}

function handleGlobalMouseUp(): void {
  detachGlobalPointerListeners()
  const action = pointerAction.value
  const currentGhost = gridGhost.value
  const dropToPool = pendingPoolDropHover.value
  pointerAction.value = null
  gridGhost.value = null
  pendingPoolDropHover.value = false
  if (!action) return

  if (!action.hasMoved) {
    if (action.mode === 'move' && action.task) {
      openEditPopover(action.task, action.sourceEl ?? null)
    }
    return
  }

  const liveNow = getLiveNow()

  if (action.mode === 'move' && dropToPool && action.task && !isImmutableTask(action.task, liveNow)) {
    openScheduleConfirmModal({
      task: action.task,
      actionLabel: t({ 'zh-CN': '移回未排期列表', en: 'Move to unscheduled', ja: '未配置へ戻す' }),
      operation: 'unschedule',
      targetScheduledAt: null,
      targetDurationMinutes: action.task.durationMinutes || 30,
    })
    return
  }

  if (action.mode === 'create') {
    if (isCandidateStartInPast(action.originDateKey, action.previewStartMin, liveNow)) {
      notifyPastTimeBlocked()
      return
    }
    openCreatePopover({
      dateKey: action.originDateKey,
      startMin: action.previewStartMin,
      durationMin: Math.max(30, action.previewEndMin - action.previewStartMin),
    })
    return
  }

  if (!action.task || isImmutableTask(action.task, liveNow)) return

  const unchanged = action.mode === 'move'
    ? (action.activeDateKey === action.originDateKey && action.previewStartMin === action.originStartMin)
    : (action.activeDateKey === action.originDateKey
      && action.previewStartMin === action.originStartMin
      && action.previewEndMin === action.originEndMin)
  if (unchanged) return

  const isTargetInPastNow = action.mode === 'resize-bottom'
    ? (() => {
        const candidateEndMs = Date.parse(localIsoFromDateAndMinutes(action.originDateKey, action.previewEndMin))
        return Number.isFinite(candidateEndMs) && candidateEndMs <= liveNow.getTime()
      })()
    : isCandidateStartInPast(action.activeDateKey, action.previewStartMin, liveNow)

  if (currentGhost?.isBlocked || isTargetInPastNow) {
    notifyPastTimeBlocked()
    return
  }

  const newDuration = action.mode === 'move'
    ? Math.max(MIN_TASK_DURATION_MINUTES, action.task.durationMinutes || 30)
    : Math.min(MAX_TASK_DURATION_MINUTES, Math.max(WEEK_SNAP_MINUTES, action.previewEndMin - action.previewStartMin))
  const newScheduledAt = localIsoFromDateAndMinutes(action.activeDateKey, action.previewStartMin)
  const isResizeOnly = action.mode === 'resize-bottom'
    || (action.mode === 'resize-top' && action.previewStartMin === action.originStartMin)

  openScheduleConfirmModal({
    task: action.task,
    actionLabel: isResizeOnly || action.mode === 'resize-top'
      ? t({ 'zh-CN': '确认调整时长', en: 'Confirm resize', ja: '時間幅の変更を確認' })
      : t({ 'zh-CN': '确认移动日程', en: 'Confirm reschedule', ja: '時間変更の確認' }),
    operation: isResizeOnly ? 'resize' : 'schedule',
    targetScheduledAt: action.mode === 'resize-bottom'
      ? (action.task.scheduledAt ?? newScheduledAt)
      : newScheduledAt,
    targetDurationMinutes: newDuration,
  })
}

function attachGlobalPointerListeners(): void {
  if (typeof window === 'undefined') return
  window.addEventListener('mousemove', handleGlobalMouseMove)
  window.addEventListener('mouseup', handleGlobalMouseUp)
  window.addEventListener('blur', cancelPointerAction)
  window.addEventListener('keydown', handleGlobalPointerKeyDown)
}

function detachGlobalPointerListeners(): void {
  if (typeof window === 'undefined') return
  window.removeEventListener('mousemove', handleGlobalMouseMove)
  window.removeEventListener('mouseup', handleGlobalMouseUp)
  window.removeEventListener('blur', cancelPointerAction)
  window.removeEventListener('keydown', handleGlobalPointerKeyDown)
}

function eventCardStyle(ev: PositionedDayEvent<WeekCardEvent>): Record<string, string> {
  const pxPerMin = WEEK_HOUR_HEIGHT / 60
  const height = Math.max(24, (ev.endMin - ev.startMin) * pxPerMin - 3)
  const top = Math.max(0, Math.min(WEEK_DAY_END_MINUTES * pxPerMin - height, ev.startMin * pxPerMin + 1))
  const widthPct = 100 / Math.max(1, ev.colCount)
  const leftPct = ev.colIndex * widthPct
  return {
    top: `${top}px`,
    height: `${height}px`,
    left: `calc(${leftPct}% + 3px)`,
    width: `calc(${widthPct}% - 6px)`,
  }
}

function ghostBlockStyle(ghost: GridGhost): Record<string, string> {
  const pxPerMin = WEEK_HOUR_HEIGHT / 60
  const height = Math.max(24, (ghost.endMin - ghost.startMin) * pxPerMin - 3)
  const top = Math.max(0, Math.min(WEEK_DAY_END_MINUTES * pxPerMin - height, ghost.startMin * pxPerMin + 1))
  return {
    top: `${top}px`,
    height: `${height}px`,
  }
}

let unsubscribeTimelineProjection: (() => void) | null = null

onMounted(() => {
  unsubscribeTimelineProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      resetTransientState()
    }
  })
  void ensureTimelineTasksLoaded()
  if (subjectStore.subjects.length === 0) {
    void subjectStore.loadSubjects?.().catch(() => undefined)
  }
  void nextTick(() => scrollGridNearCurrentTime())
})

onBeforeUnmount(() => {
  isUnmounted = true
  routeTaskIntentGeneration += 1
  unsubscribeTimelineProjection?.()
  unsubscribeTimelineProjection = null
  cancelPointerAction()
  clearDragState()
})
</script>

<template>
  <div class="timeline-shell">
    <!-- Left Rail: Mini Calendar + Pending Tasks Pool -->
    <aside class="timeline-left-rail">
      <TimelineMiniCalendar
        :model-value="selectedAnchorDate"
        :current-now="currentNow"
        @select-date="handleSelectMiniCalendarDate"
      />

      <section
        ref="pendingPoolRef"
        class="pending-pool-section"
        :class="{ 'is-drop-hover': pendingPoolDropHover }"
      >
        <header class="pending-pool-header">
          <h2 class="pending-pool-title">
            {{ t({ 'zh-CN': '未排期任务', en: 'Unscheduled', ja: '未配置タスク' }) }}
          </h2>
          <span class="pending-count">{{ sortedPendingTasks.length }}</span>
        </header>

        <div class="pending-quick-add">
          <IconPlus :size="14" class="quick-add-icon" />
          <input
            v-model="quickAddTitle"
            type="text"
            maxlength="240"
            class="quick-add-input"
            :placeholder="t({ 'zh-CN': '添加待办，Enter 创建…', en: 'Quick task, press Enter…', ja: 'タスクを追加 (Enter)…' })"
            :disabled="isQuickAdding"
            @keydown.enter="handleQuickAddKeydown"
          />
        </div>

        <div class="pending-list-scroll">
          <div v-if="sortedPendingTasks.length === 0" class="pending-empty">
            {{ isLoading
              ? t({ 'zh-CN': '加载任务中…', en: 'Loading…', ja: '読み込み中…' })
              : t({ 'zh-CN': '全部任务均已排期，可点击右侧空白格子新建', en: 'All tasks scheduled', ja: '未配置タスクはありません' }) }}
          </div>

          <div
            v-for="task in sortedPendingTasks"
            :key="task.id"
            class="pending-item"
            draggable="true"
            @dragstart.stop="handlePendingDragStart($event, task)"
            @dragend.stop="clearDragState"
            @click="openEditPopover(task, $event.currentTarget as HTMLElement)"
          >
            <div class="pending-item-main">
              <div class="pending-item-title">{{ task.title }}</div>
              <div class="pending-item-meta">
                <span class="meta-chip">
                  <IconClock :size="11" />
                  {{ task.durationMinutes || 30 }}m
                </span>
                <span v-if="task.subjectId && subjectNameMap.get(task.subjectId)" class="meta-subject">
                  {{ subjectNameMap.get(task.subjectId) }}
                </span>
                <span v-if="formatDueBadge(task.dueAt)" class="meta-ddl">
                  {{ formatDueBadge(task.dueAt) }}
                </span>
              </div>
            </div>

            <div class="pending-item-actions" @click.stop>
              <button
                type="button"
                class="pending-icon-btn"
                :title="t({ 'zh-CN': '排入最近空闲时段', en: 'Quick schedule', ja: '空き時間に配置' })"
                @click="handleQuickPlacePending(task)"
              >
                <IconCalendarPlus :size="14" />
              </button>
              <button
                type="button"
                class="pending-icon-btn is-focus"
                :disabled="isCompletedTask(task) || task.status === 'cancelled' || isOverdueTask(task, currentNow)"
                :title="isCompletedTask(task)
                  ? t({ 'zh-CN': '已完成任务不可专注', en: 'Completed task cannot be focused', ja: '完了済みタスクは集中開始できません' })
                  : isOverdueTask(task, currentNow)
                    ? t({ 'zh-CN': '已逾期任务不可专注', en: 'Overdue task cannot be focused', ja: '期限切れタスクは集中開始できません' })
                    : t({ 'zh-CN': '开始番茄专注', en: 'Start Pomodoro', ja: '集中を開始' })"
                @click="handleStartPomodoro(task)"
              >
                <IconPlayerPlay :size="13" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </aside>

    <!-- Right Main Area: Weekly Editorial Time Grid -->
    <main class="timeline-week-main">
      <header class="week-topbar">
        <div class="week-topbar-left">
          <h1 class="week-month-title">{{ calendarHeading }}</h1>
          <div class="cal-nav-group">
            <button
              type="button"
              class="cal-nav-btn"
              :aria-label="t({ 'zh-CN': '上一页', en: 'Previous period', ja: '前へ' })"
              @click="shiftAnchor(-1)"
            >
              <IconChevronLeft :size="14" />
            </button>
            <button type="button" class="today-pill-btn" @click="handleGoToday">
              {{ t({ 'zh-CN': '今天', en: 'Today', ja: '今日' }) }}
            </button>
            <button
              type="button"
              class="cal-nav-btn"
              :aria-label="t({ 'zh-CN': '下一页', en: 'Next period', ja: '次へ' })"
              @click="shiftAnchor(1)"
            >
              <IconChevronRight :size="14" />
            </button>
          </div>
        </div>

        <div class="week-topbar-right">
          <div class="view-mode-switcher" role="tablist">
            <button
              v-for="opt in viewModeOptions"
              :key="opt.key"
              type="button"
              class="view-mode-btn"
              :class="{ 'is-active': viewMode === opt.key }"
              @click="setViewMode(opt.key)"
            >
              {{ t(opt.label) }}
            </button>
          </div>

          <button
            type="button"
            class="new-event-btn"
            data-timeline-popover-trigger
            @click="openCreatePopover({ anchorEl: $event.currentTarget as HTMLElement, placement: 'left', toggleIfOpen: true })"
          >
            <IconPlus :size="15" />
            <span>{{ t({ 'zh-CN': '新建', en: 'New Event', ja: '新規予定' }) }}</span>
          </button>
        </div>
      </header>

      <TimelineMonthView
        v-if="viewMode === 'month'"
        :anchor-date="selectedAnchorDate"
        :selected-date-key="dateKeyFromLocalDate(selectedAnchorDate)"
        :current-now="currentNow"
        :tasks="allTasks"
        :drag-pending-task="pendingDrag?.task ?? null"
        @select-day="openTimelineDayView"
        @select-task="openEditPopover"
        @create-day="handleMonthCreateDay"
        @drop-pending-day="handleMonthDropPending"
      />

      <template v-else>
        <!-- Sticky Day / Week Header -->
        <div class="week-days-header">
          <div class="time-gutter-corner" />
          <div
            class="week-days-columns-head"
            :style="{ gridTemplateColumns: `repeat(${visibleGridDays.length}, minmax(0, 1fr))` }"
          >
            <button
              v-for="day in visibleGridDays"
              :key="day.dateKey"
              type="button"
              class="week-day-head-cell"
              :class="{
                'is-today': day.isToday,
                'is-selected': day.dateKey === dateKeyFromLocalDate(selectedAnchorDate),
              }"
              @click="handleSelectMiniCalendarDate(day.date)"
            >
              <span class="day-head-weekday">{{ day.weekdayLabel }}</span>
              <span class="day-head-number">{{ day.dayNum }}</span>
            </button>
          </div>
        </div>

        <!-- Continuous 00:00 - 24:00 Scrollable Day / Week Grid -->
        <div ref="gridScrollRef" class="week-grid-scroll">
          <div class="week-grid-canvas" :style="{ height: `${24 * WEEK_HOUR_HEIGHT}px` }">
            <!-- Left Time Gutter -->
            <div class="week-time-gutter">
              <div
                v-for="item in hours"
                :key="item.hour"
                class="hour-label"
                :style="{ top: `${item.hour * WEEK_HOUR_HEIGHT}px` }"
              >
                <span v-if="item.hour > 0">{{ item.label }}</span>
              </div>

              <div
                v-if="isCurrentWeekVisible"
                class="now-time-pill"
                :style="{ top: `${currentMinutesOfDay * (WEEK_HOUR_HEIGHT / 60)}px` }"
              >
                {{ currentTimeLabel }}
              </div>
            </div>

            <!-- Day Columns -->
            <div
              ref="columnsContainerRef"
              class="week-columns-body"
              :style="{ gridTemplateColumns: `repeat(${visibleGridDays.length}, minmax(0, 1fr))` }"
              @dragleave="handleColumnsDragLeave"
            >
              <div
                v-for="day in visibleGridDays"
              :key="day.dateKey"
              class="week-day-column"
              :class="{ 'is-today-col': day.isToday }"
              @mousedown="beginBlankDragCreate($event, day.dateKey)"
              @dblclick="handleColumnDblClick($event, day.dateKey)"
              @dragover="handleColumnDragOver($event, day.dateKey)"
              @drop="handleColumnDrop($event, day.dateKey)"
            >
              <!-- Hour + Half-Hour Background Lines -->
              <div
                v-for="item in hours"
                :key="item.hour"
                class="hour-slot-line"
                :style="{ height: `${WEEK_HOUR_HEIGHT}px` }"
              >
                <div class="half-hour-hairline" />
              </div>

              <!-- Live Red Current-Time Line across Today Column -->
              <div
                v-if="day.isToday"
                class="now-indicator-line"
                :style="{ top: `${currentMinutesOfDay * (WEEK_HOUR_HEIGHT / 60)}px` }"
              >
                <span class="now-indicator-dot" />
              </div>

              <!-- Scheduled Cards (Side-by-Side Overlap Columns) -->
              <article
                v-for="ev in positionedEventsByDay[day.dateKey] ?? []"
                :key="ev.id"
                class="event-card"
                :class="{
                  'is-completed': isCompletedTask(ev.task),
                  'is-past': ev.isPast && !isCompletedTask(ev.task),
                  'is-locked': ev.isImmutable,
                  'is-compact': ev.endMin - ev.startMin < 45,
                  'is-medium': ev.endMin - ev.startMin >= 45 && ev.endMin - ev.startMin < 60,
                }"
                :style="eventCardStyle(ev)"
                :title="`${ev.task.title} (${formatMinutesAsClock(ev.startMin)}–${formatMinutesAsClock(ev.endMin)})`"
                @mousedown.stop="beginCardPointerAction($event, 'move', ev, day.dateKey)"
                @dblclick.stop
              >
                <div
                  v-if="!ev.isImmutable"
                  class="resize-handle is-top"
                  @mousedown.stop="beginCardPointerAction($event, 'resize-top', ev, day.dateKey)"
                />

                <div v-if="ev.endMin - ev.startMin < 45" class="event-card-compact-row">
                  <span class="event-card-title">{{ ev.task.title }}</span>
                  <span v-if="ev.colCount === 1" class="event-time-range">
                    {{ formatMinutesAsClock(ev.startMin) }}–{{ formatMinutesAsClock(ev.endMin) }}
                  </span>
                  <span v-else-if="ev.colCount === 2" class="event-time-range">
                    {{ formatMinutesAsClock(ev.startMin) }}
                  </span>
                  <button
                    v-if="isCompletedTask(ev.task)"
                    type="button"
                    class="event-done-check"
                    :disabled="isScheduledCompletionLocked(ev.task, currentNow)"
                    :title="isScheduledCompletionLocked(ev.task, currentNow)
                      ? t({ 'zh-CN': '任务时段已结束，完成状态已锁定', en: 'Slot ended; status locked', ja: '期間終了のためロック済み' })
                      : t({ 'zh-CN': '已完成（点击取消完成）', en: 'Completed (click to reopen)', ja: '完了（クリックで戻す）' })"
                    @mousedown.stop
                    @click.stop="handleToggleComplete(ev.task)"
                  >
                    <IconCheck :size="10" />
                  </button>
                </div>

                <div v-else class="event-card-content">
                  <div class="event-card-head">
                    <div class="event-card-title">{{ ev.task.title }}</div>
                    <button
                      v-if="isCompletedTask(ev.task)"
                      type="button"
                      class="event-done-check"
                      :disabled="isScheduledCompletionLocked(ev.task, currentNow)"
                      :title="isScheduledCompletionLocked(ev.task, currentNow)
                        ? t({ 'zh-CN': '任务时段已结束，完成状态已锁定', en: 'Slot ended; status locked', ja: '期間終了のためロック済み' })
                        : t({ 'zh-CN': '已完成（点击取消完成）', en: 'Completed (click to reopen)', ja: '完了（クリックで戻す）' })"
                      @mousedown.stop
                      @click.stop="handleToggleComplete(ev.task)"
                    >
                      <IconCheck :size="11" />
                    </button>
                  </div>

                  <div class="event-time-range">
                    {{ formatMinutesAsClock(ev.startMin) }}–{{ formatMinutesAsClock(ev.endMin) }}
                  </div>

                  <div
                    v-if="ev.endMin - ev.startMin >= 75 && (ev.task.location || (ev.task.subjectId && subjectNameMap.get(ev.task.subjectId)))"
                    class="event-card-meta"
                  >
                    <span v-if="ev.task.subjectId && subjectNameMap.get(ev.task.subjectId)" class="event-subject-tag">
                      {{ subjectNameMap.get(ev.task.subjectId) }}
                    </span>
                    <span v-if="ev.task.location" class="event-location-tag">
                      <IconMapPin :size="10" />
                      {{ ev.task.location }}
                    </span>
                  </div>

                  <p v-if="ev.endMin - ev.startMin >= 105 && ev.task.description?.trim()" class="event-card-note">
                    {{ ev.task.description.trim() }}
                  </p>
                </div>

                <div
                  v-if="!ev.isImmutable"
                  class="resize-handle is-bottom"
                  @mousedown.stop="beginCardPointerAction($event, 'resize-bottom', ev, day.dateKey)"
                />
              </article>

              <!-- Translucent 15-min Snapped Drag / Resize / Create Ghost -->
              <div
                v-if="gridGhost && gridGhost.dateKey === day.dateKey"
                class="grid-ghost"
                :class="{
                  'is-blocked': gridGhost.isBlocked,
                  'is-compact': gridGhost.endMin - gridGhost.startMin < 45,
                }"
                :style="ghostBlockStyle(gridGhost)"
              >
                <span class="ghost-title">
                  {{ gridGhost.isBlocked
                    ? t({ 'zh-CN': '不可排到过去时间', en: 'Past time blocked', ja: '過去不可' })
                    : gridGhost.title }}
                </span>
                <span class="ghost-time">
                  {{ formatMinutesAsClock(gridGhost.startMin) }}–{{ formatMinutesAsClock(gridGhost.endMin) }}
                </span>
              </div>
            </div>
          </div>
        </div>
        </div>
      </template>
    </main>

    <!-- Floating Event Details / Creation Popover -->
    <TimelineEventPopover
      v-model="popoverVisible"
      :mode="popoverMode"
      :task="popoverTask"
      :anchor="popoverAnchor"
      :prefill-date-key="popoverPrefillDateKey"
      :prefill-start-minutes="popoverPrefillStartMin"
      :prefill-duration-minutes="popoverPrefillDurationMin"
      :default-scheduled="popoverDefaultScheduled"
      :subjects="subjectOptions"
      :all-tasks="allTasks"
      :current-now="currentNow"
      :saving="isPopoverBusy"
      @save="handleSavePopover"
      @toggle-complete="handleToggleComplete"
      @unschedule="handleUnscheduleTask"
      @start-pomodoro="handleStartPomodoro"
      @delete="handleDeleteTask"
    />

    <!-- Lightweight Drag / Drop / Resize Confirmation Modal -->
    <TimelineDragConfirmModal
      v-model="dragConfirm.visible"
      :task-title="dragConfirm.task?.title ?? ''"
      :action-label="dragConfirm.actionLabel"
      :before-summary="dragConfirm.beforeSummary"
      :after-summary="dragConfirm.afterSummary"
      :overlapping-titles="dragConfirm.overlappingTitles"
      :saving="dragConfirm.saving"
      :error-message="dragConfirm.errorMessage"
      @confirm="handleConfirmScheduleChange"
      @cancel="handleCancelScheduleChange"
    />
  </div>
</template>

<style scoped>
.timeline-shell {
  display: grid;
  grid-template-columns: 268px 1fr;
  height: 100%;
  min-height: 0;
  background: var(--color-bg-primary);
  color: var(--text-primary);
  overflow: hidden;
  user-select: none;
}

/* ===== Left Rail ===== */
.timeline-left-rail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 16px 14px;
  background: var(--color-bg-card);
  border-right: 1px solid var(--border-subtle);
  min-height: 0;
  overflow: hidden;
}

.pending-pool-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
  min-height: 0;
  border-radius: var(--radius-md);
  transition: background var(--transition-fast), outline var(--transition-fast);
}

.pending-pool-section.is-drop-hover {
  background: rgba(139, 154, 110, 0.1);
  outline: 1.5px dashed var(--color-zen-sage);
  outline-offset: 4px;
}

.pending-pool-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pending-pool-title {
  font-size: var(--font-size-body-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.pending-count {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  background: var(--border-subtle);
  padding: 1px 7px;
  border-radius: var(--radius-full);
}

.pending-quick-add {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--color-bg-primary);
  transition: border-color var(--transition-fast);
}

.pending-quick-add:focus-within {
  border-color: var(--color-zen-sage);
}

.quick-add-icon {
  color: var(--text-muted);
  flex-shrink: 0;
}

.quick-add-input {
  width: 100%;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 12.5px;
  outline: none;
}

.quick-add-input::placeholder {
  color: var(--text-muted);
}

.pending-list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-right: 2px;
}

.pending-empty {
  padding: 20px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
}

.pending-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  padding: 9px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--color-bg-primary);
  cursor: grab;
  transition: border-color var(--transition-fast), background var(--transition-fast), transform var(--transition-fast);
}

.pending-item:hover {
  border-color: var(--border-accent);
  background: var(--color-bg-card);
}

.pending-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pending-item-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  line-height: 1.35;
  word-break: break-word;
}

.pending-item-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-muted);
}

.meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}

.meta-subject {
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-sage-dark);
  background: rgba(139, 154, 110, 0.14);
  padding: 0 6px;
  border-radius: var(--radius-sm);
}

html.dark .meta-subject {
  color: var(--color-zen-sage);
}

.meta-ddl {
  font-variant-numeric: tabular-nums;
}

.pending-item-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--transition-fast);
}

.pending-item:hover .pending-item-actions {
  opacity: 1;
}

.pending-icon-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.pending-icon-btn:hover {
  background: var(--border-subtle);
  color: var(--text-primary);
}

.pending-icon-btn.is-focus:hover {
  color: var(--color-zen-sage);
}

/* ===== Right Main Week Grid ===== */
.timeline-week-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--color-bg-card);
}

.week-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 22px 10px;
  flex-shrink: 0;
}

.week-topbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.week-topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.cal-nav-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.cal-nav-btn {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.cal-nav-btn:hover {
  border-color: var(--border-accent);
  color: var(--text-primary);
}

.view-mode-switcher {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  background: var(--color-bg-primary);
  gap: 2px;
}

.view-mode-btn {
  height: 26px;
  padding: 0 11px;
  border: none;
  border-radius: calc(var(--radius-md) - 2px);
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.view-mode-btn:hover {
  color: var(--text-primary);
}

.view-mode-btn.is-active {
  background: rgba(139, 154, 110, 0.2);
  color: var(--text-primary);
  font-weight: 600;
}

.week-month-title {
  font-size: var(--font-size-title);
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.02em;
}

.today-pill-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.today-pill-btn:hover {
  border-color: var(--border-accent);
  color: var(--text-primary);
}

.new-event-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-zen-sage);
  color: var(--text-inverse);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.new-event-btn:hover {
  background: var(--color-sage-dark);
}

/* Sticky 7-Day Header */
.week-days-header {
  display: grid;
  grid-template-columns: 56px 1fr;
  border-top: 1px solid var(--border-subtle);
  border-bottom: 1px solid var(--border-default);
  background: var(--color-bg-card);
  flex-shrink: 0;
}

.time-gutter-corner {
  border-right: 1px solid var(--border-subtle);
}

.week-days-columns-head {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.week-day-head-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 44px;
  border: none;
  border-right: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background var(--transition-fast);
}

.week-day-head-cell:last-child {
  border-right: none;
}

.week-day-head-cell:hover {
  background: rgba(139, 154, 110, 0.06);
}

.day-head-weekday {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
}

.day-head-number {
  width: 26px;
  height: 26px;
  border-radius: var(--radius-full);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}

.week-day-head-cell.is-selected:not(.is-today) .day-head-number {
  background: rgba(139, 154, 110, 0.22);
}

.week-day-head-cell.is-today .day-head-weekday {
  color: var(--color-sage-dark);
  font-weight: 600;
}

html.dark .week-day-head-cell.is-today .day-head-weekday {
  color: var(--color-zen-sage);
}

.week-day-head-cell.is-today .day-head-number {
  background: var(--color-zen-sage);
  color: var(--text-inverse);
}

/* Scrollable Grid */
.week-grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
}

.week-grid-canvas {
  display: grid;
  grid-template-columns: 56px 1fr;
  position: relative;
}

.week-time-gutter {
  position: relative;
  border-right: 1px solid var(--border-subtle);
  background: var(--color-bg-card);
}

.hour-label {
  position: absolute;
  right: 8px;
  transform: translateY(-50%);
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.now-time-pill {
  position: absolute;
  right: 4px;
  transform: translateY(-50%);
  z-index: 6;
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: #e05252;
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.week-columns-body {
  position: relative;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.week-day-column {
  position: relative;
  border-right: 1px solid var(--border-subtle);
  cursor: crosshair;
}

.week-day-column:last-child {
  border-right: none;
}

.week-day-column.is-today-col {
  background: rgba(139, 154, 110, 0.035);
}

.hour-slot-line {
  position: relative;
  border-bottom: 1px solid var(--border-subtle);
  pointer-events: none;
}

.half-hour-hairline {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  border-top: 1px dashed rgba(128, 128, 120, 0.14);
}

.now-indicator-line {
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: #e05252;
  z-index: 5;
  pointer-events: none;
  transform: translateY(-1px);
}

.now-indicator-dot {
  position: absolute;
  left: -4px;
  top: 50%;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #e05252;
  transform: translateY(-50%);
}

/* Scheduled Event Cards */
.event-card {
  position: absolute;
  z-index: 3;
  border-radius: var(--radius-sm);
  background: rgba(139, 154, 110, 0.16);
  border: 1px solid rgba(139, 154, 110, 0.34);
  border-left: 3px solid var(--color-zen-sage);
  padding: 5px 8px;
  box-shadow: none;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  cursor: grab;
  transition: box-shadow var(--transition-fast), background var(--transition-fast);
}

.event-card:hover {
  z-index: 4;
  background: rgba(139, 154, 110, 0.24);
  box-shadow: var(--shadow-md);
}

.event-card.is-locked {
  cursor: pointer;
}

.event-card.is-past {
  opacity: 0.78;
}

.event-card.is-completed {
  background: rgba(139, 154, 110, 0.08);
  border-color: var(--border-subtle);
  border-left-color: rgba(139, 154, 110, 0.5);
  box-shadow: none;
  opacity: 0.72;
}

.event-card.is-completed:hover {
  background: rgba(139, 154, 110, 0.12);
}

.event-card.is-completed .event-card-title,
.event-card.is-past .event-card-title {
  text-decoration: line-through;
}

.event-card-content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
}

.event-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.event-card-head .event-card-title {
  flex: 1;
  min-width: 0;
}

.event-card.is-compact {
  padding: 0 8px;
  border-radius: var(--radius-sm);
  justify-content: center;
}

.event-card-compact-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  height: 100%;
}

.event-time-range {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--color-sage-dark);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  white-space: nowrap;
}

html.dark .event-time-range {
  color: var(--color-zen-sage);
}

.event-done-check {
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 50%;
  background: var(--color-zen-sage);
  color: var(--text-inverse);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.event-done-check:disabled {
  cursor: not-allowed;
  opacity: 0.72;
}

.event-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.3;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
}

.event-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 10.5px;
  color: var(--text-muted);
  margin-top: 2px;
}

.event-subject-tag,
.event-location-tag {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.event-card-note {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.35;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.event-card.is-compact .event-card-title {
  display: block;
  flex: 1;
  min-width: 0;
  font-size: 12px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: unset;
}

.event-card.is-compact .event-time-range {
  font-size: 11px;
  line-height: 1.2;
  flex-shrink: 0;
}

.event-card.is-compact .event-done-check {
  width: 14px;
  height: 14px;
}

.event-card.is-compact .resize-handle {
  height: 4px;
}

.event-card.is-medium .event-card-title {
  -webkit-line-clamp: 1;
}

.resize-handle {
  position: absolute;
  left: 0;
  right: 0;
  height: 6px;
  cursor: ns-resize;
  z-index: 4;
}

.resize-handle.is-top {
  top: 0;
}

.resize-handle.is-bottom {
  bottom: 0;
}

/* Translucent Ghost Preview */
.grid-ghost {
  position: absolute;
  left: 3px;
  right: 3px;
  z-index: 8;
  border-radius: var(--radius-sm);
  border: 1.5px dashed var(--color-zen-sage);
  background: rgba(139, 154, 110, 0.22);
  padding: 5px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  pointer-events: none;
}

.grid-ghost.is-blocked {
  border-color: #d9534f;
  background: rgba(217, 83, 79, 0.18);
}

.grid-ghost.is-compact {
  padding: 0 8px;
  border-radius: var(--radius-sm);
  flex-direction: row;
  align-items: center;
  gap: 6px;
}

.grid-ghost.is-compact .ghost-time {
  flex-shrink: 0;
  font-size: 10.5px;
}

.grid-ghost.is-compact .ghost-title {
  flex: 1;
  min-width: 0;
}

.ghost-time {
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--color-sage-dark);
  white-space: nowrap;
}

html.dark .ghost-time {
  color: var(--color-zen-sage);
}

.ghost-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grid-ghost.is-blocked .ghost-time,
.grid-ghost.is-blocked .ghost-title {
  color: #b84242;
}

html.dark .grid-ghost.is-blocked .ghost-time,
html.dark .grid-ghost.is-blocked .ghost-title {
  color: #f39a9a;
}

html.dark .event-card {
  background: rgba(139, 154, 110, 0.2);
}

html.dark .event-card:hover {
  background: rgba(139, 154, 110, 0.28);
}
</style>
