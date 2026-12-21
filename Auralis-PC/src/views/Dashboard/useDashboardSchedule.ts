import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { locale } from '@/i18n'
import {
  MIN_TASK_DURATION_MINUTES,
  dateKeyFromLocalDate,
  findOverlappingActiveTasks,
  formatMinutesAsClock,
  getWeekDays,
  parseDateKeyToLocalDate,
  timelineDateKey,
} from '@/services/taskSchedulePlanner'
import { useTaskStore, type Task } from '@/store/useTaskStore'

export function useDashboardSchedule() {
  const router = useRouter()
  const taskStore = useTaskStore()
  const { allTasks } = storeToRefs(taskStore)

  const dashboardViewMode = ref<'month' | 'day'>('month')
  const scheduleMonthAnchor = ref<Date>(new Date(taskStore.currentNow.getTime()))
  const selectedDateKey = ref<string>(dateKeyFromLocalDate(taskStore.currentNow))
  const viewModeSlideDirection = ref<'forward' | 'backward'>('forward')
  const timelineSlideDirection = ref<'forward' | 'backward'>('forward')

  const isSelectedDayToday = computed(
    () => selectedDateKey.value === dateKeyFromLocalDate(taskStore.currentNow),
  )

  const selectedWeekDays = computed(() =>
    getWeekDays(
      parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow,
      taskStore.currentNow,
      locale.value,
    ),
  )

  const scheduleMonthHeading = computed(() => {
    if (locale.value === 'en') {
      return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(scheduleMonthAnchor.value)
    }
    return `${scheduleMonthAnchor.value.getFullYear()}年${scheduleMonthAnchor.value.getMonth() + 1}月`
  })

  const selectedDayHeading = computed(() => {
    const date = parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow
    return new Intl.DateTimeFormat(locale.value, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    }).format(date)
  })

  function formatTimelineDate(dateKey: string, options: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(locale.value, options).format(new Date(`${dateKey}T12:00:00`))
  }

  const resetToToday = () => {
    const now = taskStore.currentNow
    scheduleMonthAnchor.value = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0)
    selectedDateKey.value = dateKeyFromLocalDate(now)
  }

  const setDashboardViewMode = (mode: 'month' | 'day', shouldResetToToday = false) => {
    if (dashboardViewMode.value !== mode) {
      viewModeSlideDirection.value = mode === 'day' ? 'forward' : 'backward'
      dashboardViewMode.value = mode
    }
    if (shouldResetToToday) {
      resetToToday()
    }
  }

  const shiftScheduleMonth = (delta: number) => {
    const base = scheduleMonthAnchor.value
    scheduleMonthAnchor.value = new Date(base.getFullYear(), base.getMonth() + delta, 1, 12, 0, 0, 0)
  }

  const shiftSelectedDay = (delta: number) => {
    const base = parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow
    const shifted = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta, 12, 0, 0, 0)
    timelineSlideDirection.value = delta >= 0 ? 'forward' : 'backward'
    selectedDateKey.value = dateKeyFromLocalDate(shifted)
    scheduleMonthAnchor.value = shifted
  }

  const openDashboardDayView = (dateKey: string) => {
    const parsed = parseDateKeyToLocalDate(dateKey)
    if (!parsed) return
    if (dateKey !== selectedDateKey.value) {
      timelineSlideDirection.value = dateKey >= selectedDateKey.value ? 'forward' : 'backward'
    }
    selectedDateKey.value = dateKey
    scheduleMonthAnchor.value = parsed
    setDashboardViewMode('day', false)
  }

  const returnToDashboardMonthView = () => {
    setDashboardViewMode('month', false)
  }

  const openTimelineForSelectedDate = () => {
    void router.push({
      path: '/timeline',
      query: dashboardViewMode.value === 'day'
        ? { date: selectedDateKey.value, view: 'day' }
        : { date: dateKeyFromLocalDate(scheduleMonthAnchor.value), view: 'month' },
    })
  }

  const getScheduledTasksForDateKey = (dateKey: string) => {
    return allTasks.value
      .filter((task) =>
        !task.deletedAt
        && task.status !== 'cancelled'
        && Boolean(task.scheduledAt)
        && timelineDateKey(task.scheduledAt) === dateKey,
      )
      .sort((left, right) => {
        const leftMs = left.scheduledAt ? Date.parse(left.scheduledAt) : 0
        const rightMs = right.scheduledAt ? Date.parse(right.scheduledAt) : 0
        return leftMs - rightMs || left.id.localeCompare(right.id)
      })
  }

  const getTaskTimeStr = (startTime?: string) => {
    if (!startTime) return ''
    return startTime.split(' ').pop() || startTime
  }

  const formatTaskTimeRange = (task: Task): string => {
    if (task.scheduledAt) {
      const start = new Date(task.scheduledAt)
      if (!Number.isNaN(start.getTime())) {
        const duration = Math.max(MIN_TASK_DURATION_MINUTES, task.durationMinutes || 30)
        const startMins = start.getHours() * 60 + start.getMinutes()
        const endMins = Math.min(24 * 60, startMins + duration)
        return `${formatMinutesAsClock(startMins)}–${formatMinutesAsClock(endMins)}`
      }
    }
    return getTaskTimeStr(task.startTime)
  }

  const dayScheduledTasks = computed(() => getScheduledTasksForDateKey(selectedDateKey.value))

  const overlappingDayTaskIds = computed(() => {
    const active = dayScheduledTasks.value.filter((task) => task.status !== 'cancelled' && task.scheduledAt)
    const ids = new Set<string>()
    for (const task of active) {
      const overlaps = findOverlappingActiveTasks(
        active,
        task.scheduledAt!,
        Math.max(MIN_TASK_DURATION_MINUTES, task.durationMinutes || 30),
        task.id,
      )
      if (overlaps.length > 0) ids.add(task.id)
    }
    return ids
  })

  return {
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
  }
}
