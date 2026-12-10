<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import 'element-plus/theme-chalk/el-date-picker.css'
import 'element-plus/theme-chalk/el-date-picker-panel.css'
import {
  IconCheck,
  IconChevronDown,
  IconClock,
  IconCornerUpLeft,
  IconMapPin,
  IconPlayerPlay,
  IconRotate2,
  IconTrash,
  IconX,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import {
  WEEK_DAY_END_MINUTES,
  dateKeyFromLocalDate,
  findNextFreeSlot,
  formatMinutesAsClock,
  localIsoFromDateAndMinutes,
  parseDateKeyToLocalDate,
  trimTaskText,
} from '@/services/taskSchedulePlanner'
import {
  isCompletedTask,
  isOverdueTask,
  isScheduledAtInPast,
  isScheduledCompletionLocked,
  isScheduledIntervalEnded,
  localDateEndOfDay,
} from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'
import { isTopModal, registerModal, unregisterModal, updateModalContainer } from '@/components/modal/modalManager'

const POPOVER_MODAL_ID = 'timeline-event-popover'
const allocatedZIndex = ref(1100)

export interface PopoverAnchor {
  top: number
  left: number
  right: number
  bottom: number
  width?: number
  height?: number
  placement?: 'left' | 'right'
}

export interface PopoverSavePayload {
  mode: 'create' | 'edit'
  taskId?: string
  title: string
  description: string
  subjectId: string | null
  location: string | null
  scheduledAt: string | null
  durationMinutes: number
  dueAt: string | null
  scheduleChanged: boolean
}

const props = withDefaults(defineProps<{
  modelValue: boolean
  mode: 'create' | 'edit'
  task?: Task | null
  anchor?: PopoverAnchor | null
  prefillDateKey?: string
  prefillStartMinutes?: number
  prefillDurationMinutes?: number
  defaultScheduled?: boolean
  subjects: Array<{ id: string; name: string }>
  allTasks: Task[]
  currentNow?: Date
  saving?: boolean
}>(), {
  task: null,
  anchor: null,
  prefillDateKey: undefined,
  prefillStartMinutes: undefined,
  prefillDurationMinutes: undefined,
  defaultScheduled: true,
  currentNow: undefined,
  saving: false,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', payload: PopoverSavePayload): void
  (e: 'toggle-complete', task: Task): void
  (e: 'unschedule', task: Task): void
  (e: 'start-pomodoro', task: Task): void
  (e: 'delete', task: Task): void
}>()

const POPOVER_WIDTH = 400
const ESTIMATED_POPOVER_HEIGHT = 436
const VIEWPORT_PADDING = 16
const ANCHOR_GAP = 10
const POPOVER_DATE_POPPER_SELECTOR = '.timeline-popover-date-popper'
const POPOVER_SUBJECT_MENU_SELECTOR = '.timeline-popover-subject-menu'
const POPOVER_TIME_PANEL_SELECTOR = '.timeline-popover-time-panel'
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'))
const END_HOUR_OPTIONS = [...HOUR_OPTIONS, '24']
const BASE_MINUTE_OPTIONS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const
const DURATION_STOPS = [
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 45, label: '45m' },
  { minutes: 60, label: '1h' },
  { minutes: 90, label: '1.5h' },
  { minutes: 120, label: '2h' },
  { minutes: 180, label: '3h' },
] as const
const DEFAULT_UNSCHEDULED_DURATION_MINUTES = 30
const MIN_DURATION_MINUTES = 5
const MAX_DURATION_MINUTES = 480
const TRACK_INSET_PX = 3

const popoverRef = ref<HTMLElement | null>(null)
const titleInputRef = ref<HTMLInputElement | null>(null)
const subjectSelectRef = ref<HTMLElement | null>(null)
const subjectTriggerRef = ref<HTMLElement | null>(null)
const subjectMenuRef = ref<HTMLElement | null>(null)
const startTimeFieldRef = ref<HTMLElement | null>(null)
const endTimeFieldRef = ref<HTMLElement | null>(null)
const timePanelRef = ref<HTMLElement | null>(null)
const sliderTrackRef = ref<HTMLElement | null>(null)
const subjectMenuOpen = ref(false)
const activeTimePicker = ref<'start' | 'end' | null>(null)
const subjectMenuStyle = ref<Record<string, string>>({})
const timePanelStyle = ref<Record<string, string>>({})
const isDraggingDuration = ref(false)
const dragThumbLeftPx = ref<number | null>(null)
const validationError = ref('')
const confirmingDelete = ref(false)
const initialDueDate = ref('')
let isHydratingForm = false
let clockSyncedAtMs = Date.now()

watch(
  () => props.currentNow?.getTime(),
  () => {
    clockSyncedAtMs = Date.now()
  },
  { flush: 'sync' },
)

function getEffectiveNow(): Date {
  if (!props.currentNow) return new Date()
  return new Date(props.currentNow.getTime() + Math.max(0, Date.now() - clockSyncedAtMs))
}

const viewportSize = ref({
  width: typeof window !== 'undefined' ? window.innerWidth : 1280,
  height: typeof window !== 'undefined' ? window.innerHeight : 800,
})

const form = reactive({
  title: '',
  isScheduled: true,
  scheduledDate: '',
  startTime: '09:00',
  endTime: '10:00',
  durationMinutes: DEFAULT_UNSCHEDULED_DURATION_MINUTES,
  location: '',
  subjectId: '',
  description: '',
  dueDate: '',
})

const initialScheduleSnapshot = ref<{
  isScheduled: boolean
  scheduledDate: string
  startTime: string
  endTime: string
  durationMinutes: number
}>({
  isScheduled: true,
  scheduledDate: '',
  startTime: '09:00',
  endTime: '10:00',
  durationMinutes: DEFAULT_UNSCHEDULED_DURATION_MINUTES,
})

const isEditMode = computed(() => props.mode === 'edit' && Boolean(props.task))
const isCompleted = computed(() => Boolean(props.task && isCompletedTask(props.task)))
const isCancelled = computed(() => props.task?.status === 'cancelled')
const isCompletionLocked = computed(() =>
  Boolean(props.task && isScheduledCompletionLocked(props.task, (props.modelValue, getEffectiveNow()))),
)
const isPastEnded = computed(() =>
  Boolean(props.task && isScheduledIntervalEnded(props.task, (props.modelValue, getEffectiveNow()))),
)
const isFocusBlocked = computed(() =>
  Boolean(props.task && (isCompleted.value || isCancelled.value || isOverdueTask(props.task, (props.modelValue, getEffectiveNow())))),
)
const isScheduleLocked = computed(() => isEditMode.value && (isCompleted.value || isCancelled.value || isPastEnded.value))
const hasExistingSchedule = computed(() => Boolean(props.task?.scheduledAt))

const selectedSubjectLabel = computed(() => {
  const matched = props.subjects.find((subject) => subject.id === form.subjectId)
  if (matched) return matched.name
  return t({ 'zh-CN': '不关联学科', en: 'No subject', ja: '科目なし' })
})

const scheduledDurationMinutes = computed(() => {
  const startMin = parseClockMinutes(form.startTime)
  const endMin = parseClockMinutes(form.endTime, { allowEndOfDay: true })
  if (startMin === null || endMin === null || endMin <= startMin) return null
  return endMin - startMin
})

const activeHourOptions = computed(() =>
  activeTimePicker.value === 'end' ? END_HOUR_OPTIONS : HOUR_OPTIONS,
)

const activeTimeParts = computed(() => {
  const isEnd = activeTimePicker.value === 'end'
  const raw = isEnd ? form.endTime : form.startTime
  const parsed = parseClockMinutes(raw, { allowEndOfDay: isEnd })
  if (parsed === null) return { hour: '09', minute: '00' }
  return {
    hour: String(Math.floor(parsed / 60)).padStart(2, '0'),
    minute: String(parsed % 60).padStart(2, '0'),
  }
})

const activeMinuteOptions = computed(() => {
  if (activeTimePicker.value === 'end' && activeTimeParts.value.hour === '24') {
    return ['00']
  }
  const mins = new Set<number>(BASE_MINUTE_OPTIONS)
  const currentMin = Number(activeTimeParts.value.minute)
  if (Number.isInteger(currentMin) && currentMin >= 0 && currentMin <= 59) {
    mins.add(currentMin)
  }
  return Array.from(mins)
    .sort((a, b) => a - b)
    .map((minute) => String(minute).padStart(2, '0'))
})

const lockedBadgeLabel = computed(() => {
  if (isCompleted.value) return t({ 'zh-CN': '已完成', en: 'Completed', ja: '完了' })
  if (isCancelled.value) return t({ 'zh-CN': '已取消', en: 'Cancelled', ja: 'キャンセル' })
  return t({ 'zh-CN': '已结束 · 只读时段', en: 'Ended · Read-only', ja: '終了済み' })
})

const primarySubmitLabel = computed(() => {
  if (props.saving) return t({ 'zh-CN': '保存中...', en: 'Saving...', ja: '保存中...' })
  if (isEditMode.value) return t({ 'zh-CN': '保存修改', en: 'Save changes', ja: '変更を保存' })
  if (form.isScheduled) return t({ 'zh-CN': '创建日程', en: 'Create event', ja: '予定を作成' })
  return t({ 'zh-CN': '创建待办', en: 'Create todo', ja: 'タスクを作成' })
})

const parsedFormDuration = computed(() => parseDurationMinutesInput(form.durationMinutes))

const durationThumbLabel = computed(() => {
  const rawMinutes = parsedFormDuration.value
  const matched = rawMinutes !== null ? DURATION_STOPS.find((stop) => stop.minutes === rawMinutes) : undefined
  if (matched) return matched.label
  return formatDurationLabel(clampDurationMinutes(rawMinutes ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES))
})

const durationThumbStyle = computed(() => {
  const stopCount = DURATION_STOPS.length
  const stepPercent = 100 / stopCount
  if (isDraggingDuration.value && dragThumbLeftPx.value !== null && sliderTrackRef.value) {
    return {
      left: `${dragThumbLeftPx.value}px`,
      width: `calc(${stepPercent}% - ${TRACK_INSET_PX * 2}px)`,
      transition: 'none',
    }
  }
  const trackIndex = resolveDurationTrackIndex(parsedFormDuration.value ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES)
  return {
    left: `calc(${trackIndex * stepPercent}% + ${TRACK_INSET_PX}px)`,
    width: `calc(${stepPercent}% - ${TRACK_INSET_PX * 2}px)`,
  }
})

function parseClockMinutes(clock: string, options: { allowEndOfDay?: boolean } = {}): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim())
  if (!match) return null
  const hours = Number(match[1])
  const mins = Number(match[2])
  if (options.allowEndOfDay && hours === 24 && mins === 0) return WEEK_DAY_END_MINUTES
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null
  return hours * 60 + mins
}

function parseDurationMinutesInput(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const parsed = typeof value === 'number' ? value : Number(String(value).trim())
  return Number.isFinite(parsed) ? parsed : null
}

function clampDurationMinutes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_UNSCHEDULED_DURATION_MINUTES
  return Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, Math.round(value)))
}

function formatDurationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  if (hours === 0) return `${minutes}m`
  if (mins === 0) return `${hours}h`
  return `${hours}h ${mins}m`
}

function normalizePickerDate(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function resolveDurationTrackIndex(minutes: number): number {
  const value = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_UNSCHEDULED_DURATION_MINUTES
  const lastIndex = DURATION_STOPS.length - 1
  if (value <= DURATION_STOPS[0].minutes) return 0
  if (value >= DURATION_STOPS[lastIndex].minutes) return lastIndex

  for (let i = 0; i < lastIndex; i += 1) {
    const left = DURATION_STOPS[i].minutes
    const right = DURATION_STOPS[i + 1].minutes
    if (value === left) return i
    if (value < right) {
      return i + (value - left) / (right - left)
    }
  }
  return lastIndex
}

function closePopover(): void {
  if (props.saving) return
  stopDurationDrag()
  subjectMenuOpen.value = false
  activeTimePicker.value = null
  confirmingDelete.value = false
  emit('update:modelValue', false)
}

function selectDurationStop(index: number): void {
  if (props.saving || isScheduleLocked.value) return
  const clampedIndex = Math.min(DURATION_STOPS.length - 1, Math.max(0, index))
  form.durationMinutes = DURATION_STOPS[clampedIndex].minutes
  validationError.value = ''
}

function resolveStopIndexFromPointer(clientX: number): { index: number; leftPx: number } | null {
  const trackEl = sliderTrackRef.value
  if (!trackEl) return null
  const rect = trackEl.getBoundingClientRect()
  if (rect.width <= 0) return null

  const stopCount = DURATION_STOPS.length
  const offsetX = Math.min(rect.width, Math.max(0, clientX - rect.left))
  const index = Math.min(stopCount - 1, Math.max(0, Math.floor((offsetX / rect.width) * stopCount)))
  const thumbWidth = rect.width / stopCount - TRACK_INSET_PX * 2
  const maxLeft = Math.max(TRACK_INSET_PX, rect.width - thumbWidth - TRACK_INSET_PX)
  const leftPx = Math.min(maxLeft, Math.max(TRACK_INSET_PX, offsetX - thumbWidth / 2))
  return { index, leftPx }
}

function handleDurationTrackMouseMove(event: MouseEvent): void {
  if (!isDraggingDuration.value || props.saving || isScheduleLocked.value) return
  const resolved = resolveStopIndexFromPointer(event.clientX)
  if (!resolved) return
  dragThumbLeftPx.value = resolved.leftPx
  form.durationMinutes = DURATION_STOPS[resolved.index].minutes
  validationError.value = ''
}

function stopDurationDrag(): void {
  if (!isDraggingDuration.value && dragThumbLeftPx.value === null) return
  isDraggingDuration.value = false
  dragThumbLeftPx.value = null
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', handleDurationTrackMouseMove)
    window.removeEventListener('mouseup', stopDurationDrag)
    window.removeEventListener('blur', stopDurationDrag)
  }
}

function handleDurationTrackMouseDown(event: MouseEvent): void {
  if (props.saving || isScheduleLocked.value || event.button !== 0) return
  const resolved = resolveStopIndexFromPointer(event.clientX)
  if (resolved) {
    dragThumbLeftPx.value = resolved.leftPx
    form.durationMinutes = DURATION_STOPS[resolved.index].minutes
    validationError.value = ''
  }
  isDraggingDuration.value = true
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', handleDurationTrackMouseMove)
    window.addEventListener('mouseup', stopDurationDrag)
    window.addEventListener('blur', stopDurationDrag)
  }
}

function handleDurationTrackKeyDown(event: KeyboardEvent): void {
  if (props.saving || isScheduleLocked.value) return
  const lastIndex = DURATION_STOPS.length - 1
  const currentPos = resolveDurationTrackIndex(parsedFormDuration.value ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES)
  const isExactStop = Math.abs(currentPos - Math.round(currentPos)) < 1e-6

  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    event.preventDefault()
    const nextIndex = isExactStop ? Math.round(currentPos) + 1 : Math.ceil(currentPos)
    selectDurationStop(Math.min(lastIndex, nextIndex))
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    event.preventDefault()
    const prevIndex = isExactStop ? Math.round(currentPos) - 1 : Math.floor(currentPos)
    selectDurationStop(Math.max(0, prevIndex))
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    selectDurationStop(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    selectDurationStop(lastIndex)
  }
}

function setScheduleMode(scheduled: boolean): void {
  if (props.saving || isScheduleLocked.value) return
  form.isScheduled = scheduled
  validationError.value = ''
}

function updateSubjectMenuPosition(): void {
  const triggerEl = subjectTriggerRef.value
  if (!triggerEl) return
  const rect = triggerEl.getBoundingClientRect()
  const viewportHeight = viewportSize.value.height
  const viewportWidth = viewportSize.value.width
  const gap = 5
  const edgePad = 12
  const spaceBelow = viewportHeight - rect.bottom - gap - edgePad
  const spaceAbove = rect.top - gap - edgePad
  const width = Math.min(rect.width, Math.max(160, viewportWidth - edgePad * 2))
  const left = Math.min(
    Math.max(edgePad, rect.left),
    Math.max(edgePad, viewportWidth - width - edgePad),
  )

  if (spaceBelow >= 170 || spaceBelow >= spaceAbove) {
    const maxHeight = Math.max(112, Math.min(220, Math.floor(spaceBelow)))
    subjectMenuStyle.value = {
      position: 'fixed',
      top: `${Math.round(rect.bottom + gap)}px`,
      left: `${Math.round(left)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${maxHeight}px`,
      zIndex: String(allocatedZIndex.value + 2),
    }
    return
  }

  const maxHeight = Math.max(112, Math.min(220, Math.floor(spaceAbove)))
  subjectMenuStyle.value = {
    position: 'fixed',
    bottom: `${Math.round(viewportHeight - rect.top + gap)}px`,
    left: `${Math.round(left)}px`,
    width: `${Math.round(width)}px`,
    maxHeight: `${maxHeight}px`,
    zIndex: String(allocatedZIndex.value + 2),
  }
}

function toggleSubjectMenu(): void {
  if (props.saving) return
  subjectMenuOpen.value = !subjectMenuOpen.value
  if (!subjectMenuOpen.value) return
  activeTimePicker.value = null
  updateSubjectMenuPosition()
  void nextTick(() => {
    if (subjectMenuOpen.value) {
      updateSubjectMenuPosition()
    }
  })
}

function updateTimePickerPosition(): void {
  const field = activeTimePicker.value
  if (!field) return
  const anchorEl = field === 'start' ? startTimeFieldRef.value : endTimeFieldRef.value
  if (!anchorEl) return

  const rect = anchorEl.getBoundingClientRect()
  const viewportHeight = viewportSize.value.height
  const viewportWidth = viewportSize.value.width
  const panelWidth = Math.max(156, Math.min(184, Math.round(rect.width)))
  const panelHeight = 224
  const gap = 5
  const edgePad = 12
  const left = Math.min(
    Math.max(edgePad, rect.left),
    Math.max(edgePad, viewportWidth - panelWidth - edgePad),
  )
  const spaceBelow = viewportHeight - rect.bottom - gap - edgePad
  const spaceAbove = rect.top - gap - edgePad

  if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
    const maxHeight = Math.max(140, Math.min(panelHeight, Math.floor(spaceBelow)))
    timePanelStyle.value = {
      position: 'fixed',
      top: `${Math.round(rect.bottom + gap)}px`,
      left: `${Math.round(left)}px`,
      width: `${panelWidth}px`,
      height: `${maxHeight}px`,
      maxHeight: `${maxHeight}px`,
      zIndex: String(allocatedZIndex.value + 2),
    }
    return
  }

  const maxHeight = Math.max(140, Math.min(panelHeight, Math.floor(spaceAbove)))
  timePanelStyle.value = {
    position: 'fixed',
    bottom: `${Math.round(viewportHeight - rect.top + gap)}px`,
    left: `${Math.round(left)}px`,
    width: `${panelWidth}px`,
    height: `${maxHeight}px`,
    maxHeight: `${maxHeight}px`,
    zIndex: String(allocatedZIndex.value + 2),
  }
}

function openTimePicker(field: 'start' | 'end'): void {
  if (props.saving || isScheduleLocked.value) return
  subjectMenuOpen.value = false
  activeTimePicker.value = field
  updateTimePickerPosition()
  void nextTick(() => {
    if (activeTimePicker.value !== field) return
    updateTimePickerPosition()
    timePanelRef.value?.querySelectorAll?.('.time-panel-option.is-selected')?.forEach((node) => {
      const optionEl = node as { scrollIntoView?: (options?: ScrollIntoViewOptions) => void }
      optionEl.scrollIntoView?.({ block: 'center' })
    })
  })
}

function toggleTimePicker(field: 'start' | 'end'): void {
  if (props.saving || isScheduleLocked.value) return
  if (activeTimePicker.value === field) {
    activeTimePicker.value = null
    return
  }
  openTimePicker(field)
}

function selectTimePart(part: 'hour' | 'minute', value: string): void {
  if (props.saving || isScheduleLocked.value || !activeTimePicker.value) return
  const nextHour = part === 'hour' ? value : activeTimeParts.value.hour
  let nextMinute = part === 'minute' ? value : activeTimeParts.value.minute
  if (activeTimePicker.value === 'end' && nextHour === '24') {
    nextMinute = '00'
  }
  const nextClock = `${nextHour}:${nextMinute}`
  if (activeTimePicker.value === 'start') {
    form.startTime = nextClock
  } else {
    form.endTime = nextClock
  }
  validationError.value = ''
}

function normalizeTimeField(field: 'start' | 'end'): void {
  const isEnd = field === 'end'
  const current = isEnd ? form.endTime : form.startTime
  const parsed = parseClockMinutes(current, { allowEndOfDay: isEnd })
  if (parsed === null) return
  const formatted = formatMinutesAsClock(parsed)
  if (!isEnd) {
    form.startTime = formatted
    return
  }
  form.endTime = formatted
}

function handlePopoverScroll(): void {
  if (subjectMenuOpen.value) {
    subjectMenuOpen.value = false
  }
  if (activeTimePicker.value) {
    activeTimePicker.value = null
  }
}

function selectSubject(subjectId: string): void {
  if (props.saving) return
  form.subjectId = subjectId
  subjectMenuOpen.value = false
}

function hydrateForm(): void {
  isHydratingForm = true
  try {
    validationError.value = ''
    confirmingDelete.value = false
    subjectMenuOpen.value = false
    activeTimePicker.value = null
    const now = getEffectiveNow()

    if (props.mode === 'edit' && props.task) {
      const task = props.task
      form.title = task.title
      form.description = task.description ?? ''
      form.location = task.location ?? ''
      form.subjectId = task.subjectId ?? ''

      const dueMs = task.dueAt ? Date.parse(task.dueAt) : Number.NaN
      const parsedDueKey = Number.isFinite(dueMs) ? dateKeyFromLocalDate(new Date(dueMs)) : ''
      form.dueDate = parsedDueKey
      initialDueDate.value = parsedDueKey

      const startMs = task.scheduledAt ? Date.parse(task.scheduledAt) : Number.NaN
      if (task.scheduledAt && Number.isFinite(startMs)) {
        const start = new Date(startMs)
        const startMin = start.getHours() * 60 + start.getMinutes()
        const rawDur = Number(task.durationMinutes)
        const durMin = Number.isFinite(rawDur) && rawDur >= MIN_DURATION_MINUTES
          ? Math.round(rawDur)
          : 60
        form.isScheduled = true
        form.scheduledDate = dateKeyFromLocalDate(start)
        form.startTime = formatMinutesAsClock(startMin)
        form.endTime = formatMinutesAsClock(Math.min(WEEK_DAY_END_MINUTES, startMin + durMin))
        form.durationMinutes = durMin
      } else {
        const rawDur = Number(task.durationMinutes)
        const durMin = Number.isFinite(rawDur) && rawDur >= MIN_DURATION_MINUTES
          ? Math.round(rawDur)
          : DEFAULT_UNSCHEDULED_DURATION_MINUTES
        const slot = findNextFreeSlot(props.allTasks, durMin, now)
        const slotStart = new Date(slot.scheduledAt)
        const slotStartMin = slotStart.getHours() * 60 + slotStart.getMinutes()
        form.isScheduled = false
        form.scheduledDate = dateKeyFromLocalDate(slotStart)
        form.startTime = formatMinutesAsClock(slotStartMin)
        form.endTime = formatMinutesAsClock(Math.min(WEEK_DAY_END_MINUTES, slotStartMin + durMin))
        form.durationMinutes = durMin
      }
    } else {
      const shouldSchedule = props.defaultScheduled !== false
      const defaultDuration = clampDurationMinutes(
        props.prefillDurationMinutes ?? (shouldSchedule ? 60 : DEFAULT_UNSCHEDULED_DURATION_MINUTES),
      )

      if (props.prefillDateKey && props.prefillStartMinutes !== undefined) {
        form.scheduledDate = props.prefillDateKey
        form.startTime = formatMinutesAsClock(props.prefillStartMinutes)
        form.endTime = formatMinutesAsClock(Math.min(WEEK_DAY_END_MINUTES, props.prefillStartMinutes + defaultDuration))
      } else {
        const slot = findNextFreeSlot(props.allTasks, defaultDuration, now)
        const slotStart = new Date(slot.scheduledAt)
        const slotStartMin = slotStart.getHours() * 60 + slotStart.getMinutes()
        form.scheduledDate = props.prefillDateKey || dateKeyFromLocalDate(slotStart)
        form.startTime = formatMinutesAsClock(slotStartMin)
        form.endTime = formatMinutesAsClock(Math.min(WEEK_DAY_END_MINUTES, slotStartMin + defaultDuration))
      }

      form.title = ''
      form.description = ''
      form.location = ''
      form.subjectId = ''
      form.dueDate = ''
      initialDueDate.value = ''
      form.isScheduled = shouldSchedule
      form.durationMinutes = defaultDuration
    }

    initialScheduleSnapshot.value = {
      isScheduled: form.isScheduled,
      scheduledDate: form.scheduledDate,
      startTime: form.startTime,
      endTime: form.endTime,
      durationMinutes: form.durationMinutes,
    }
  } finally {
    isHydratingForm = false
  }
}

watch(
  () => [
    props.modelValue,
    props.mode,
    props.task?.id,
    props.prefillDateKey,
    props.prefillStartMinutes,
    props.prefillDurationMinutes,
    props.defaultScheduled,
  ],
  ([visible]) => {
    if (!visible) {
      unregisterModal(POPOVER_MODAL_ID)
      stopDurationDrag()
      subjectMenuOpen.value = false
      activeTimePicker.value = null
      confirmingDelete.value = false
      return
    }
    allocatedZIndex.value = registerModal(POPOVER_MODAL_ID, handleEscapeKey, popoverRef.value, {
      preventClose: () => props.saving,
    }) ?? 1100
    hydrateForm()
    void nextTick(() => {
      updateModalContainer(POPOVER_MODAL_ID, popoverRef.value)
      titleInputRef.value?.focus()
    })
  },
  { immediate: true },
)

watch(
  () => form.isScheduled,
  (scheduled, previous) => {
    if (isHydratingForm || scheduled === previous) return
    if (scheduled) {
      stopDurationDrag()
      if (!form.scheduledDate) {
        form.scheduledDate = props.prefillDateKey || dateKeyFromLocalDate(getEffectiveNow())
      }
      const startMin = parseClockMinutes(form.startTime) ?? (props.prefillStartMinutes ?? 9 * 60)
      const parsedDuration = parseDurationMinutesInput(form.durationMinutes)
      const durationMin = parsedDuration !== null
        && Number.isInteger(parsedDuration)
        && parsedDuration >= MIN_DURATION_MINUTES
        && parsedDuration <= MAX_DURATION_MINUTES
        ? parsedDuration
        : DEFAULT_UNSCHEDULED_DURATION_MINUTES
      form.endTime = formatMinutesAsClock(Math.min(WEEK_DAY_END_MINUTES, startMin + durationMin))
      return
    }
    const startMin = parseClockMinutes(form.startTime)
    const endMin = parseClockMinutes(form.endTime, { allowEndOfDay: true })
    activeTimePicker.value = null
    if (startMin !== null && endMin !== null && endMin > startMin) {
      form.durationMinutes = clampDurationMinutes(endMin - startMin)
    }
  },
  { flush: 'sync' },
)

const popoverStyle = computed(() => {
  const viewportWidth = viewportSize.value.width
  const viewportHeight = viewportSize.value.height
  const width = Math.min(POPOVER_WIDTH, Math.max(280, viewportWidth - VIEWPORT_PADDING * 2))

  if (!props.anchor) {
    const left = Math.max(VIEWPORT_PADDING, Math.round((viewportWidth - width) / 2))
    const top = Math.max(VIEWPORT_PADDING, Math.round((viewportHeight - ESTIMATED_POPOVER_HEIGHT) / 2))
    return { top: `${top}px`, left: `${left}px`, width: `${width}px`, zIndex: String(allocatedZIndex.value) }
  }

  const anchorRight = props.anchor.right
  let left = props.anchor.placement === 'left'
    ? props.anchor.left - width - ANCHOR_GAP
    : anchorRight + ANCHOR_GAP

  if (left + width > viewportWidth - VIEWPORT_PADDING) {
    left = props.anchor.left - width - ANCHOR_GAP
  }
  if (left < VIEWPORT_PADDING) {
    left = Math.min(
      Math.max(VIEWPORT_PADDING, props.anchor.left),
      Math.max(VIEWPORT_PADDING, viewportWidth - width - VIEWPORT_PADDING),
    )
  }

  let top = props.anchor.top - 12
  if (top + ESTIMATED_POPOVER_HEIGHT > viewportHeight - VIEWPORT_PADDING) {
    top = viewportHeight - ESTIMATED_POPOVER_HEIGHT - VIEWPORT_PADDING
  }
  if (top < VIEWPORT_PADDING) {
    top = VIEWPORT_PADDING
  }

  return {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    width: `${width}px`,
    zIndex: String(allocatedZIndex.value),
  }
})

function handleViewportResize(): void {
  if (typeof window === 'undefined') return
  viewportSize.value = { width: window.innerWidth, height: window.innerHeight }
  if (subjectMenuOpen.value) {
    updateSubjectMenuPosition()
  }
  if (activeTimePicker.value) {
    updateTimePickerPosition()
  }
}

function handleDocumentMouseDown(event: MouseEvent): void {
  if (!props.modelValue || props.saving || !isTopModal(POPOVER_MODAL_ID) || typeof Element === 'undefined') return
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest(POPOVER_DATE_POPPER_SELECTOR)) return
  if (target.closest('[data-timeline-popover-trigger]')) return
  if (subjectMenuRef.value?.contains(target) || target.closest(POPOVER_SUBJECT_MENU_SELECTOR)) return
  if (timePanelRef.value?.contains(target) || target.closest(POPOVER_TIME_PANEL_SELECTOR)) return

  if (popoverRef.value?.contains(target)) {
    if (subjectMenuOpen.value && !subjectSelectRef.value?.contains(target)) {
      subjectMenuOpen.value = false
    }
    if (
      activeTimePicker.value
      && !startTimeFieldRef.value?.contains(target)
      && !endTimeFieldRef.value?.contains(target)
    ) {
      activeTimePicker.value = null
    }
    return
  }

  closePopover()
}

function handleEscapeKey(): void {
  if (!props.modelValue || props.saving) return
  if (subjectMenuOpen.value || activeTimePicker.value) {
    subjectMenuOpen.value = false
    activeTimePicker.value = null
    return
  }
  closePopover()
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('mousedown', handleDocumentMouseDown)
  window.addEventListener('resize', handleViewportResize)
}

onBeforeUnmount(() => {
  unregisterModal(POPOVER_MODAL_ID)
  stopDurationDrag()
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.removeEventListener('mousedown', handleDocumentMouseDown)
    window.removeEventListener('resize', handleViewportResize)
  }
})

function handleSubmit(): void {
  if (props.saving) return

  if (form.title.includes('\0') || form.location.includes('\0') || form.description.includes('\0')) {
    validationError.value = t({
      'zh-CN': '输入内容不能包含非法空字符',
      en: 'Fields cannot contain NUL characters',
      ja: '不正な制御文字は入力できません',
    })
    return
  }

  const trimmedTitle = trimTaskText(form.title)
  if (!trimmedTitle) {
    validationError.value = t({ 'zh-CN': '请输入任务标题', en: 'Title is required', ja: 'タイトルを入力してください' })
    return
  }
  if (trimmedTitle.length > 240) {
    validationError.value = t({
      'zh-CN': '标题长度不能超过 240 字',
      en: 'Title must be 240 characters or fewer',
      ja: 'タイトルは240文字以内で入力してください',
    })
    return
  }

  const trimmedLocation = trimTaskText(form.location)
  if (trimmedLocation.length > 200) {
    validationError.value = t({ 'zh-CN': '地点长度不能超过 200 字', en: 'Location must be 200 characters or fewer', ja: '場所は200文字以内で入力してください' })
    return
  }
  if (form.description.length > 4000) {
    validationError.value = t({
      'zh-CN': '备注长度不能超过 4000 字',
      en: 'Notes must be 4000 characters or fewer',
      ja: 'メモは4000文字以内で入力してください',
    })
    return
  }

  const effectiveNow = getEffectiveNow()
  const currentTask = props.task
  const isLockedEdit = isEditMode.value && Boolean(
    currentTask && (isCompleted.value || isCancelled.value || isScheduledIntervalEnded(currentTask, effectiveNow)),
  )
  if (!isLockedEdit && form.isScheduled) {
    normalizeTimeField('start')
    normalizeTimeField('end')
  }

  const snap = initialScheduleSnapshot.value
  const scheduleChanged = isLockedEdit
    ? false
    : (!isEditMode.value
      || form.isScheduled !== snap.isScheduled
      || (form.isScheduled
        ? (form.scheduledDate !== snap.scheduledDate
          || form.startTime !== snap.startTime
          || form.endTime !== snap.endTime)
        : parseDurationMinutesInput(form.durationMinutes) !== snap.durationMinutes))

  let scheduledAt: string | null = null
  let durationMinutes = DEFAULT_UNSCHEDULED_DURATION_MINUTES

  if (isLockedEdit && props.task) {
    scheduledAt = props.task.scheduledAt ?? null
    const preservedDuration = Number(props.task.durationMinutes)
    durationMinutes = Number.isFinite(preservedDuration) && preservedDuration > 0
      ? Math.round(preservedDuration)
      : (props.task.scheduledAt ? 60 : DEFAULT_UNSCHEDULED_DURATION_MINUTES)
  } else if (form.isScheduled) {
    const trimmedScheduledDate = normalizePickerDate(form.scheduledDate)
    if (!parseDateKeyToLocalDate(trimmedScheduledDate)) {
      validationError.value = t({ 'zh-CN': '请选择有效的排期日期', en: 'Choose a valid date', ja: '有効な日付を選択してください' })
      return
    }
    const startMin = parseClockMinutes(form.startTime)
    const endMin = parseClockMinutes(form.endTime, { allowEndOfDay: true })
    if (startMin === null || endMin === null || endMin <= startMin) {
      validationError.value = t({ 'zh-CN': '结束时间必须晚于开始时间', en: 'End time must be after start time', ja: '終了時刻は開始時刻より後にしてください' })
      return
    }

    const rawScheduledDuration = endMin - startMin
    if (scheduleChanged && (rawScheduledDuration < MIN_DURATION_MINUTES || rawScheduledDuration > MAX_DURATION_MINUTES)) {
      validationError.value = t({
        'zh-CN': '排期时长需在 5 到 480 分钟之间',
        en: 'Scheduled duration must be between 5 and 480 minutes',
        ja: '予定時間は5〜480分の範囲で入力してください',
      })
      return
    }

    const startOrDateChanged = !isEditMode.value
      || !snap.isScheduled
      || trimmedScheduledDate !== snap.scheduledDate
      || form.startTime !== snap.startTime
    const candidateIso = !startOrDateChanged && props.task?.scheduledAt
      ? props.task.scheduledAt
      : localIsoFromDateAndMinutes(trimmedScheduledDate, startMin)

    if (startOrDateChanged && isScheduledAtInPast(candidateIso, effectiveNow)) {
      validationError.value = t({ 'zh-CN': '不能排期到过去的时间', en: 'Cannot schedule in the past', ja: '過去の時刻には設定できません' })
      return
    }
    if (scheduleChanged && !startOrDateChanged && isScheduledIntervalEnded({ scheduledAt: candidateIso, durationMinutes: rawScheduledDuration }, effectiveNow)) {
      validationError.value = t({ 'zh-CN': '结束时间不能早于当前时间', en: 'End time cannot be in the past', ja: '終了時刻を現在より前に設定できません' })
      return
    }

    scheduledAt = candidateIso
    durationMinutes = !scheduleChanged && isEditMode.value && props.task
      ? Math.round(Number(props.task.durationMinutes) || rawScheduledDuration)
      : rawScheduledDuration
  } else {
    const rawDuration = parseDurationMinutesInput(form.durationMinutes)
    if (scheduleChanged) {
      if (rawDuration === null || !Number.isInteger(rawDuration) || rawDuration < MIN_DURATION_MINUTES || rawDuration > MAX_DURATION_MINUTES) {
        validationError.value = t({
          'zh-CN': '预计时长需为 5 到 480 分钟的整数',
          en: 'Estimated duration must be an integer between 5 and 480 minutes',
          ja: '予定時間は5〜480分の整数で入力してください',
        })
        return
      }
      durationMinutes = rawDuration
    } else if (isEditMode.value && props.task) {
      const preservedDuration = Number(props.task.durationMinutes)
      durationMinutes = Number.isFinite(preservedDuration) && preservedDuration > 0
        ? Math.round(preservedDuration)
        : DEFAULT_UNSCHEDULED_DURATION_MINUTES
    } else {
      durationMinutes = rawDuration ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES
    }
  }

  const rawDueDate = normalizePickerDate(form.dueDate)
  let dueAt: string | null = null
  if (rawDueDate) {
    if (!localDateEndOfDay(rawDueDate)) {
      validationError.value = t({ 'zh-CN': '请输入有效的截止日期', en: 'Enter a valid due date', ja: '有効な期限日を入力してください' })
      return
    }
    dueAt = isEditMode.value && rawDueDate === initialDueDate.value && props.task?.dueAt
      ? props.task.dueAt
      : rawDueDate
  }

  validationError.value = ''
  emit('save', {
    mode: isEditMode.value ? 'edit' : 'create',
    taskId: props.task?.id,
    title: trimmedTitle,
    description: form.description.trim(),
    subjectId: form.subjectId.trim() || null,
    location: trimmedLocation || null,
    scheduledAt,
    durationMinutes,
    dueAt,
    scheduleChanged,
  })
}

function handleStartPomodoroClick(): void {
  if (props.saving || !props.task) return
  const effectiveNow = getEffectiveNow()
  if (isCompletedTask(props.task) || props.task.status === 'cancelled' || isOverdueTask(props.task, effectiveNow)) return
  emit('start-pomodoro', props.task)
}

function handleDeleteClick(): void {
  if (props.saving || !props.task) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  confirmingDelete.value = false
  emit('delete', props.task)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      ref="popoverRef"
      class="timeline-popover"
      :style="popoverStyle"
      role="dialog"
      aria-modal="false"
      @scroll="handlePopoverScroll"
    >
      <div class="popover-header">
        <div v-if="!isScheduleLocked" class="mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ 'is-active': !form.isScheduled }"
            :aria-selected="!form.isScheduled"
            :disabled="saving"
            @click="setScheduleMode(false)"
          >
            {{ t({ 'zh-CN': '待办任务', en: 'To-do', ja: 'タスク' }) }}
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ 'is-active': form.isScheduled }"
            :aria-selected="form.isScheduled"
            :disabled="saving"
            @click="setScheduleMode(true)"
          >
            {{ t({ 'zh-CN': '排期日程', en: 'Scheduled', ja: '予定' }) }}
          </button>
        </div>
        <span
          v-else
          class="popover-badge"
          :class="{
            'is-completed': isCompleted,
            'is-cancelled': isCancelled,
            'is-ended': !isCompleted && !isCancelled && isPastEnded,
          }"
        >
          {{ lockedBadgeLabel }}
        </span>

        <button
          type="button"
          class="popover-close-btn"
          :disabled="saving"
          :aria-label="t({ 'zh-CN': '关闭', en: 'Close', ja: '閉じる' })"
          @click="closePopover"
        >
          <IconX :size="15" />
        </button>
      </div>

      <form class="popover-form" novalidate @submit.prevent="handleSubmit">
        <input
          ref="titleInputRef"
          v-model="form.title"
          type="text"
          maxlength="240"
          class="popover-title-input"
          :disabled="saving"
          :placeholder="t({ 'zh-CN': '输入任务标题...', en: 'Add task or event title...', ja: 'タイトルを入力...' })"
        />

        <div class="schedule-section">
          <div class="schedule-section-head">
            <span class="schedule-section-label">
              <IconClock :size="14" />
              {{
                form.isScheduled
                  ? t({ 'zh-CN': '排期时段', en: 'Time slot', ja: '時間帯' })
                  : t({ 'zh-CN': '预计时长', en: 'Estimated duration', ja: '予定時間' })
              }}
            </span>
            <span v-if="form.isScheduled && scheduledDurationMinutes !== null" class="schedule-summary-text">
              {{ formatDurationLabel(scheduledDurationMinutes) }}
            </span>
            <label v-else-if="!form.isScheduled" class="duration-inline-edit">
              <input
                v-model.number="form.durationMinutes"
                type="number"
                min="5"
                max="480"
                step="1"
                class="duration-number-input"
                :disabled="saving || isScheduleLocked"
                :aria-label="t({ 'zh-CN': '预计时长（分钟）', en: 'Estimated duration in minutes', ja: '予定時間（分）' })"
              />
              <span class="duration-unit-label">{{ t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }}</span>
            </label>
          </div>

          <div v-if="form.isScheduled" class="time-inputs-grid">
            <el-date-picker
              :model-value="form.scheduledDate || undefined"
              type="date"
              format="YYYY-MM-DD"
              value-format="YYYY-MM-DD"
              :editable="false"
              :clearable="false"
              :disabled="saving || isScheduleLocked"
              :placeholder="t({ 'zh-CN': '选择日期', en: 'Select date', ja: '日付を選択' })"
              class="zen-date-picker popover-date-picker"
              popper-class="timeline-popover-date-popper"
              @update:model-value="form.scheduledDate = normalizePickerDate($event)"
            />
            <div class="time-range-row">
              <div
                ref="startTimeFieldRef"
                class="time-picker-field"
                :class="{ 'is-open': activeTimePicker === 'start', 'is-disabled': saving || isScheduleLocked }"
              >
                <input
                  v-model="form.startTime"
                  type="text"
                  inputmode="numeric"
                  maxlength="5"
                  placeholder="HH:mm"
                  class="time-field-input"
                  :disabled="saving || isScheduleLocked"
                  :aria-label="t({ 'zh-CN': '开始时间', en: 'Start time', ja: '開始時刻' })"
                  @focus="openTimePicker('start')"
                  @click="openTimePicker('start')"
                  @blur="normalizeTimeField('start')"
                />
                <button
                  type="button"
                  class="time-field-btn"
                  tabindex="-1"
                  :disabled="saving || isScheduleLocked"
                  :aria-label="t({ 'zh-CN': '选择开始时间', en: 'Choose start time', ja: '開始時刻を選択' })"
                  @mousedown.prevent
                  @click="toggleTimePicker('start')"
                >
                  <IconClock :size="14" />
                </button>
              </div>

              <span class="time-arrow" aria-hidden="true">→</span>

              <div
                ref="endTimeFieldRef"
                class="time-picker-field"
                :class="{ 'is-open': activeTimePicker === 'end', 'is-disabled': saving || isScheduleLocked }"
              >
                <input
                  v-model="form.endTime"
                  type="text"
                  inputmode="numeric"
                  maxlength="5"
                  placeholder="HH:mm"
                  class="time-field-input"
                  :disabled="saving || isScheduleLocked"
                  :aria-label="t({ 'zh-CN': '结束时间', en: 'End time', ja: '終了時刻' })"
                  @focus="openTimePicker('end')"
                  @click="openTimePicker('end')"
                  @blur="normalizeTimeField('end')"
                />
                <button
                  type="button"
                  class="time-field-btn"
                  tabindex="-1"
                  :disabled="saving || isScheduleLocked"
                  :aria-label="t({ 'zh-CN': '选择结束时间', en: 'Choose end time', ja: '終了時刻を選択' })"
                  @mousedown.prevent
                  @click="toggleTimePicker('end')"
                >
                  <IconClock :size="14" />
                </button>
              </div>
            </div>
          </div>

          <div
            v-else
            ref="sliderTrackRef"
            class="duration-slider-track"
            :class="{ 'is-disabled': saving || isScheduleLocked }"
            role="slider"
            :tabindex="saving || isScheduleLocked ? -1 : 0"
            :aria-label="t({ 'zh-CN': '预计时长', en: 'Estimated duration', ja: '予定時間' })"
            :aria-disabled="saving || isScheduleLocked"
            :aria-valuemin="MIN_DURATION_MINUTES"
            :aria-valuemax="MAX_DURATION_MINUTES"
            :aria-valuenow="clampDurationMinutes(parsedFormDuration ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES)"
            @mousedown="handleDurationTrackMouseDown"
            @keydown="handleDurationTrackKeyDown"
          >
            <div
              class="duration-slider-thumb"
              :class="{ 'is-dragging': isDraggingDuration }"
              :style="durationThumbStyle"
            >
              <span class="duration-thumb-text">{{ durationThumbLabel }}</span>
            </div>

            <div class="duration-track-stops">
              <div
                v-for="(stop, idx) in DURATION_STOPS"
                :key="stop.minutes"
                class="duration-track-stop"
                :class="{ 'is-active': parsedFormDuration === stop.minutes }"
                @click.stop="selectDurationStop(idx)"
              >
                <span class="duration-stop-label">{{ stop.label }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="popover-input-shell">
          <IconMapPin :size="15" class="popover-input-icon" />
          <input
            v-model="form.location"
            type="text"
            maxlength="200"
            class="popover-shell-input"
            :disabled="saving"
            :placeholder="t({ 'zh-CN': '地点（可选，如 图书馆 3F）', en: 'Location (optional, e.g. Library 3F)', ja: '場所（任意、例：図書館 3F）' })"
          />
        </div>

        <div class="popover-two-col">
          <div ref="subjectSelectRef" class="popover-col-field">
            <span class="popover-col-label">{{ t({ 'zh-CN': '学科', en: 'Subject', ja: '科目' }) }}</span>
            <div class="subject-dropdown">
              <button
                ref="subjectTriggerRef"
                type="button"
                class="subject-trigger"
                :class="{ 'is-open': subjectMenuOpen, 'is-placeholder': !form.subjectId }"
                :disabled="saving"
                aria-haspopup="listbox"
                :aria-expanded="subjectMenuOpen"
                @click="toggleSubjectMenu"
              >
                <span class="subject-trigger-text">{{ selectedSubjectLabel }}</span>
                <IconChevronDown :size="14" class="subject-trigger-chevron" />
              </button>
            </div>
          </div>

          <div class="popover-col-field">
            <span class="popover-col-label">{{ t({ 'zh-CN': '截止日期', en: 'Due Date', ja: '期限日' }) }}</span>
            <el-date-picker
              :model-value="form.dueDate || undefined"
              type="date"
              format="YYYY-MM-DD"
              value-format="YYYY-MM-DD"
              :editable="false"
              :clearable="true"
              :disabled="saving"
              :placeholder="t({ 'zh-CN': '设置 DDL', en: 'Optional DDL', ja: '任意' })"
              class="zen-date-picker popover-date-picker"
              popper-class="timeline-popover-date-popper"
              @update:model-value="form.dueDate = normalizePickerDate($event)"
            />
          </div>
        </div>

        <textarea
          v-model="form.description"
          rows="2"
          maxlength="4000"
          class="popover-control popover-notes"
          :disabled="saving"
          :placeholder="t({ 'zh-CN': '备注或学习要点（可选）', en: 'Notes or study outline (optional)', ja: 'メモ（任意）' })"
        />

        <p v-if="validationError" class="popover-error">{{ validationError }}</p>

        <div v-if="isEditMode && task" class="popover-quick-actions">
          <div class="quick-actions-left">
            <button
              v-if="!isCancelled"
              type="button"
              class="quick-action-btn"
              :disabled="saving || isCompletionLocked"
              :title="isCompletionLocked ? t({ 'zh-CN': '已结束且已完成的日程不可撤销完成状态', en: 'Ended completed schedules cannot be reopened', ja: '終了済みの完了予定は取り消せません' }) : undefined"
              @click="emit('toggle-complete', task)"
            >
              <IconRotate2 v-if="isCompleted" :size="14" />
              <IconCheck v-else :size="14" />
              {{
                isCompleted
                  ? t({ 'zh-CN': '恢复未完成', en: 'Reopen', ja: '未完了に戻す' })
                  : t({ 'zh-CN': '完成', en: 'Complete', ja: '完了' })
              }}
            </button>

            <button
              v-if="!isCompleted && !isCancelled"
              type="button"
              class="quick-action-btn is-accent"
              :disabled="saving || isFocusBlocked"
              :title="isFocusBlocked ? t({ 'zh-CN': '已结束或已逾期任务不可专注', en: 'Ended or overdue tasks cannot be focused', ja: '終了済みまたは期限切れタスクは集中開始できません' }) : undefined"
              @click="handleStartPomodoroClick"
            >
              <IconPlayerPlay :size="14" />
              {{ t({ 'zh-CN': '进入专注', en: 'Focus', ja: '集中へ' }) }}
            </button>

            <button
              v-if="hasExistingSchedule && !isScheduleLocked"
              type="button"
              class="quick-action-btn"
              :disabled="saving"
              @click="emit('unschedule', task)"
            >
              <IconCornerUpLeft :size="14" />
              {{ t({ 'zh-CN': '移回待办', en: 'Unschedule', ja: '未配置へ' }) }}
            </button>
          </div>

          <div class="quick-actions-right">
            <button
              type="button"
              class="quick-action-btn is-danger"
              :disabled="saving"
              @click="handleDeleteClick"
            >
              <IconTrash :size="14" />
              {{
                confirmingDelete
                  ? t({ 'zh-CN': '确定删除', en: 'Confirm', ja: '削除する' })
                  : t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' })
              }}
            </button>
            <button
              v-if="confirmingDelete"
              type="button"
              class="quick-action-cancel"
              :disabled="saving"
              @click="confirmingDelete = false"
            >
              {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: '戻る' }) }}
            </button>
          </div>
        </div>

        <div class="popover-footer">
          <button
            type="button"
            class="popover-btn is-secondary"
            :disabled="saving"
            @click="closePopover"
          >
            {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
          </button>
          <button
            type="submit"
            class="popover-btn is-primary"
            :disabled="saving"
          >
            {{ primarySubmitLabel }}
          </button>
        </div>
      </form>
    </div>

    <div
      v-if="modelValue && subjectMenuOpen"
      ref="subjectMenuRef"
      class="subject-menu timeline-popover-subject-menu"
      :style="subjectMenuStyle"
      role="listbox"
    >
      <button
        type="button"
        role="option"
        class="subject-option"
        :class="{ 'is-selected': form.subjectId === '' }"
        :aria-selected="form.subjectId === ''"
        @click="selectSubject('')"
      >
        <span>{{ t({ 'zh-CN': '不关联学科', en: 'No subject', ja: '科目なし' }) }}</span>
        <IconCheck v-if="form.subjectId === ''" :size="13" class="subject-option-check" />
      </button>
      <button
        v-for="subject in subjects"
        :key="subject.id"
        type="button"
        role="option"
        class="subject-option"
        :class="{ 'is-selected': form.subjectId === subject.id }"
        :aria-selected="form.subjectId === subject.id"
        @click="selectSubject(subject.id)"
      >
        <span>{{ subject.name }}</span>
        <IconCheck v-if="form.subjectId === subject.id" :size="13" class="subject-option-check" />
      </button>
    </div>

    <div
      v-if="modelValue && form.isScheduled && activeTimePicker"
      ref="timePanelRef"
      class="time-picker-panel timeline-popover-time-panel"
      :style="timePanelStyle"
      role="dialog"
      :aria-label="
        activeTimePicker === 'start'
          ? t({ 'zh-CN': '选择开始时间', en: 'Select start time', ja: '開始時刻を選択' })
          : t({ 'zh-CN': '选择结束时间', en: 'Select end time', ja: '終了時刻を選択' })
      "
    >
      <div class="time-panel-header">
        <span>{{ t({ 'zh-CN': '时', en: 'Hr', ja: '時' }) }}</span>
        <span>{{ t({ 'zh-CN': '分', en: 'Min', ja: '分' }) }}</span>
      </div>
      <div class="time-panel-columns">
        <div class="time-panel-col">
          <button
            v-for="hour in activeHourOptions"
            :key="hour"
            type="button"
            class="time-panel-option"
            :class="{ 'is-selected': activeTimeParts.hour === hour }"
            @mousedown.prevent
            @click="selectTimePart('hour', hour)"
          >
            {{ hour }}
          </button>
        </div>
        <div class="time-panel-col">
          <button
            v-for="minute in activeMinuteOptions"
            :key="minute"
            type="button"
            class="time-panel-option"
            :class="{ 'is-selected': activeTimeParts.minute === minute }"
            @mousedown.prevent
            @click="selectTimePart('minute', minute)"
          >
            {{ minute }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.timeline-popover {
  position: fixed;
  z-index: 1100;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--modal-bg, var(--color-bg-card, #FAF7F2));
  border: 1px solid var(--modal-border, var(--border-subtle, #ECE4D7));
  border-radius: 12px;
  box-shadow: var(--modal-shadow, 0 20px 42px -12px rgba(45, 38, 30, 0.16), 0 6px 16px -6px rgba(45, 38, 30, 0.08));
  padding: 12px 18px 16px;
  color: var(--text-primary);
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb, rgba(139, 154, 110, 0.3)) transparent;
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-bottom: 1px solid var(--border-subtle, #ECE4D7);
  padding-bottom: 8px;
  margin-bottom: 12px;
}

.mode-tabs {
  display: flex;
  align-items: center;
  gap: 18px;
}

.mode-tab {
  position: relative;
  border: none;
  background: transparent;
  padding: 4px 2px 6px;
  margin-bottom: -9px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
  cursor: pointer;
  transition: color 0.15s ease;
  border-bottom: 2px solid transparent;
}

.mode-tab:hover:not(:disabled) {
  color: var(--text-primary);
}

.mode-tab.is-active {
  color: var(--text-primary);
  font-weight: 600;
  border-bottom-color: var(--color-zen-sage, #8B9A6E);
}

.mode-tab:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.popover-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(139, 154, 110, 0.14);
  color: var(--color-sage-dark, #76855B);
}

.popover-badge.is-completed {
  background: rgba(91, 140, 90, 0.14);
  color: #467846;
}

.popover-badge.is-cancelled {
  background: rgba(158, 146, 132, 0.16);
  color: var(--text-muted);
}

.popover-badge.is-ended {
  background: rgba(196, 144, 72, 0.16);
  color: #966424;
}

.popover-close-btn {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.popover-close-btn:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
}

.popover-close-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.popover-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.popover-title-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-bottom: 1.5px solid var(--border-subtle, #ECE4D7);
  background: transparent;
  padding: 2px 2px 9px;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s ease;
}

.popover-title-input::placeholder {
  color: var(--text-muted);
  font-weight: 500;
}

.popover-title-input:focus {
  border-bottom-color: var(--color-zen-sage, #8B9A6E);
}

.popover-title-input:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.schedule-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.schedule-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.schedule-section-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.schedule-summary-text {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-sage-dark, #76855B);
  font-variant-numeric: tabular-nums;
}

.duration-inline-edit {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.duration-number-input {
  width: 44px;
  border: none;
  border-bottom: 1px solid transparent;
  background: transparent;
  padding: 1px 2px;
  text-align: right;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s ease;
  appearance: textfield;
  -moz-appearance: textfield;
}

.duration-number-input:hover:not(:disabled) {
  border-bottom-color: var(--border-default, #D8CDBB);
}

.duration-number-input:focus {
  border-bottom-color: var(--color-zen-sage, #8B9A6E);
}

.duration-number-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.duration-number-input::-webkit-inner-spin-button,
.duration-number-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.duration-unit-label {
  font-size: 12px;
  color: var(--text-muted);
  user-select: none;
}

.duration-slider-track {
  position: relative;
  height: 34px;
  border-radius: 8px;
  background: rgba(235, 228, 216, 0.72);
  border: 1px solid var(--border-subtle, #ECE4D7);
  user-select: none;
  cursor: pointer;
  overflow: hidden;
  box-sizing: border-box;
  outline: none;
  transition: border-color 0.15s ease, opacity 0.15s ease;
}

.duration-slider-track:hover:not(.is-disabled),
.duration-slider-track:focus-visible:not(.is-disabled) {
  border-color: var(--color-zen-sage, #8B9A6E);
}

.duration-slider-track.is-disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.duration-slider-thumb {
  position: absolute;
  top: 3px;
  bottom: 3px;
  border-radius: 6px;
  background: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 2px 6px rgba(118, 133, 91, 0.28);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  z-index: 2;
  transition: left 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.duration-slider-track.is-disabled .duration-slider-thumb {
  cursor: not-allowed;
}

.duration-slider-thumb.is-dragging {
  cursor: grabbing;
}

.duration-thumb-text {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-inverse, #FFFFFF);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.duration-track-stops {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  z-index: 1;
}

.duration-track-stop {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  cursor: pointer;
}

.duration-slider-track.is-disabled .duration-track-stop {
  cursor: not-allowed;
}

.duration-track-stop.is-active {
  opacity: 0;
}

.duration-stop-label {
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  transition: color 0.14s ease;
}

.duration-track-stop:hover .duration-stop-label {
  color: var(--text-primary);
}

.time-inputs-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.time-range-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.time-picker-field {
  display: flex;
  align-items: center;
  height: 36px;
  min-width: 0;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  padding: 0 8px 0 11px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.time-picker-field:hover:not(.is-disabled) {
  border-color: var(--border-default, #D8CDBB);
}

.time-picker-field.is-open,
.time-picker-field:focus-within:not(.is-disabled) {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.15);
}

.time-picker-field.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.time-field-input {
  width: 100%;
  min-width: 0;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  outline: none;
}

.time-field-input::placeholder {
  color: var(--text-muted);
}

.time-field-input:disabled {
  cursor: not-allowed;
}

.time-field-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  flex-shrink: 0;
  cursor: pointer;
  transition: color 0.14s ease;
}

.time-field-btn:hover:not(:disabled),
.time-picker-field.is-open .time-field-btn {
  color: var(--color-sage-dark, #76855B);
}

.time-field-btn:disabled {
  cursor: not-allowed;
}

.time-arrow {
  font-size: 12px;
  color: var(--text-muted);
  user-select: none;
}

.time-picker-panel {
  position: fixed;
  z-index: 1102;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  border-radius: 10px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--modal-bg, var(--color-bg-card, #FAF7F2));
  box-shadow: 0 16px 32px -8px rgba(45, 38, 30, 0.18), 0 4px 12px -4px rgba(45, 38, 30, 0.08);
  overflow: hidden;
  color: var(--text-primary);
}

.time-panel-header {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle, #ECE4D7);
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-align: center;
}

.time-panel-columns {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.time-panel-col {
  height: 100%;
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb, rgba(139, 154, 110, 0.3)) transparent;
}

.time-panel-col:first-child {
  border-right: 1px solid var(--border-subtle, #ECE4D7);
}

.time-panel-option {
  width: 100%;
  flex-shrink: 0;
  border: none;
  background: transparent;
  border-radius: 6px;
  height: 28px;
  font-size: 12.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.time-panel-option:hover {
  background: rgba(139, 154, 110, 0.1);
}

.time-panel-option.is-selected {
  background: rgba(139, 154, 110, 0.18);
  color: var(--color-sage-dark, #76855B);
  font-weight: 700;
}

.popover-input-shell {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.popover-input-shell:focus-within {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.15);
}

.popover-input-icon {
  color: var(--text-muted);
  flex-shrink: 0;
}

.popover-shell-input {
  width: 100%;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: 13px;
  color: var(--text-primary);
  outline: none;
}

.popover-shell-input::placeholder {
  color: var(--text-muted);
}

.popover-shell-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.popover-two-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}

.popover-col-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.popover-col-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  padding-left: 2px;
}

.subject-dropdown {
  position: relative;
}

.subject-trigger {
  width: 100%;
  height: 36px;
  padding: 0 10px 0 11px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  color: var(--text-primary);
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.subject-trigger.is-placeholder {
  color: var(--text-muted);
}

.subject-trigger.is-open,
.subject-trigger:focus-visible {
  outline: none;
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.15);
}

.subject-trigger:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.subject-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subject-trigger-chevron {
  color: var(--text-muted);
  flex-shrink: 0;
  transition: transform 0.16s ease;
}

.subject-trigger.is-open .subject-trigger-chevron {
  transform: rotate(180deg);
}

.subject-menu {
  position: fixed;
  z-index: 1102;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--modal-bg, var(--color-bg-card, #FAF7F2));
  box-shadow: 0 14px 28px -8px rgba(45, 38, 30, 0.16);
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb, rgba(139, 154, 110, 0.3)) transparent;
}

.subject-option {
  width: 100%;
  border: none;
  background: transparent;
  border-radius: 6px;
  padding: 7px 9px;
  font-size: 12.5px;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.subject-option:hover {
  background: rgba(139, 154, 110, 0.1);
}

.subject-option.is-selected {
  background: rgba(139, 154, 110, 0.16);
  color: var(--color-sage-dark, #76855B);
  font-weight: 600;
}

.subject-option-check {
  flex-shrink: 0;
}

:deep(.zen-date-picker.popover-date-picker) {
  width: 100%;
  height: 36px;
}

:deep(.zen-date-picker.popover-date-picker .el-input__wrapper) {
  width: 100%;
  height: 36px;
  border-radius: 8px;
  background-color: var(--color-bg-tertiary, #FAF7F2);
  box-shadow: 0 0 0 1px var(--border-subtle, #ECE4D7) inset;
  padding: 0 10px;
  transition: box-shadow 0.15s ease;
}

:deep(.zen-date-picker.popover-date-picker .el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px var(--border-default, #D8CDBB) inset;
}

:deep(.zen-date-picker.popover-date-picker .el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1.5px var(--color-zen-sage, #8B9A6E) inset, 0 0 0 2px rgba(139, 154, 110, 0.15);
}

:deep(.zen-date-picker.popover-date-picker .el-input__inner) {
  color: var(--text-primary);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

:deep(.zen-date-picker.popover-date-picker .el-input__inner::placeholder) {
  color: var(--text-muted);
}

:deep(.zen-date-picker.popover-date-picker .el-input__prefix),
:deep(.zen-date-picker.popover-date-picker .el-input__suffix) {
  color: var(--text-muted);
}

.popover-control {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  border-radius: 8px;
  padding: 8px 11px;
  font-size: 13px;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.popover-control:focus {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.15);
}

.popover-control:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.popover-notes {
  resize: none;
  line-height: 1.45;
  min-height: 54px;
}

.popover-notes::placeholder {
  color: var(--text-muted);
}

.popover-error {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  color: #b84242;
}

.popover-quick-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.quick-actions-left,
.quick-actions-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.quick-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: transparent;
  color: var(--text-secondary);
  border-radius: 6px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.quick-action-btn:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.1);
  border-color: var(--border-default, #D8CDBB);
  color: var(--text-primary);
}

.quick-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.quick-action-btn.is-accent {
  color: var(--color-sage-dark, #76855B);
  border-color: rgba(139, 154, 110, 0.35);
}

.quick-action-btn.is-danger {
  color: #b84242;
  border-color: rgba(184, 66, 66, 0.32);
}

.quick-action-btn.is-danger:hover:not(:disabled) {
  background: rgba(184, 66, 66, 0.08);
  border-color: rgba(184, 66, 66, 0.5);
  color: #9f3232;
}

.quick-action-cancel {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  padding: 4px 6px;
  cursor: pointer;
}

.quick-action-cancel:hover:not(:disabled) {
  color: var(--text-primary);
}

.quick-action-cancel:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.popover-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle, #ECE4D7);
}

.popover-btn {
  height: 34px;
  border-radius: 8px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
}

.popover-btn.is-secondary {
  border: 1px solid var(--border-default, #D8CDBB);
  background: transparent;
  color: var(--text-secondary);
}

.popover-btn.is-secondary:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.08);
  color: var(--text-primary);
}

.popover-btn.is-secondary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.popover-btn.is-primary {
  border: 1px solid var(--color-zen-sage, #8B9A6E);
  background: var(--color-zen-sage, #8B9A6E);
  color: var(--text-inverse, #FFFFFF);
}

.popover-btn.is-primary:hover:not(:disabled) {
  background: var(--color-sage-dark, #76855B);
  border-color: var(--color-sage-dark, #76855B);
}

.popover-btn.is-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

:global(html.dark) .timeline-popover {
  background: var(--modal-bg, #221F1A);
  border-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .popover-header,
:global(html.dark) .popover-footer {
  border-color: rgba(242, 236, 226, 0.08);
}

:global(html.dark) .popover-title-input {
  border-bottom-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .duration-slider-track {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .time-picker-field,
:global(html.dark) .popover-input-shell,
:global(html.dark) .subject-trigger,
:global(html.dark) .popover-control {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .subject-menu,
:global(html.dark) .time-picker-panel {
  background: #24211C;
  border-color: rgba(242, 236, 226, 0.14);
}

:global(html.dark) .time-panel-header,
:global(html.dark) .time-panel-col:first-child {
  border-color: rgba(242, 236, 226, 0.08);
}

:global(html.dark) .time-panel-option:hover {
  background: rgba(154, 176, 143, 0.14);
}

:global(html.dark) .time-panel-option.is-selected {
  background: rgba(154, 176, 143, 0.22);
  color: #9AB08F;
}

:global(html.dark) :deep(.zen-date-picker.popover-date-picker .el-input__wrapper) {
  background-color: rgba(255, 255, 255, 0.05);
  box-shadow: 0 0 0 1px rgba(242, 236, 226, 0.12) inset;
}

:global(html.dark) .popover-error,
:global(html.dark) .quick-action-btn.is-danger {
  color: #f08a8a;
}

:global(html.dark) .quick-action-btn.is-danger {
  border-color: rgba(240, 138, 138, 0.32);
}

:global(html.dark) .quick-action-btn.is-danger:hover:not(:disabled) {
  background: rgba(240, 138, 138, 0.12);
  border-color: rgba(240, 138, 138, 0.5);
  color: #f7a6a6;
}

:global(html.dark) .quick-action-btn,
:global(html.dark) .popover-btn.is-secondary {
  border-color: rgba(242, 236, 226, 0.14);
}

:global(.timeline-popover-date-popper.el-popper) {
  z-index: 2700 !important;
  border-radius: 10px !important;
  border: 1px solid var(--border-subtle, #ECE4D7) !important;
  background: var(--color-bg-tertiary, #FAF7F2) !important;
  box-shadow: 0 18px 36px -10px rgba(45, 38, 30, 0.18) !important;
  color: var(--text-primary, #1C1C1A) !important;
}

:global(.timeline-popover-date-popper .el-picker-panel) {
  border: none !important;
  border-radius: 10px !important;
  background: var(--color-bg-tertiary, #FAF7F2) !important;
  color: var(--text-primary, #1C1C1A) !important;
}

:global(.timeline-popover-date-popper .el-popper__arrow::before) {
  background: var(--color-bg-tertiary, #FAF7F2) !important;
  border-color: var(--border-subtle, #ECE4D7) !important;
}

:global(.timeline-popover-date-popper .el-date-picker__header),
:global(.timeline-popover-date-popper .el-date-picker__header-label) {
  color: var(--text-primary, #1C1C1A) !important;
  font-weight: 600;
}

:global(.timeline-popover-date-popper .el-picker-panel__icon-btn) {
  color: var(--color-zen-sage, #8B9A6E) !important;
}

:global(.timeline-popover-date-popper .el-date-picker__header-label:hover),
:global(.timeline-popover-date-popper .el-picker-panel__icon-btn:hover) {
  color: var(--color-sage-dark, #76855B) !important;
}

:global(.timeline-popover-date-popper .el-date-table th) {
  color: var(--text-muted, #7A7A75) !important;
  border-bottom: 1px solid rgba(139, 154, 110, 0.15) !important;
}

:global(.timeline-popover-date-popper .el-date-table td.available .el-date-table-cell),
:global(.timeline-popover-date-popper .el-date-table td.available .el-date-table-cell__text),
:global(.timeline-popover-date-popper .el-month-table td .cell),
:global(.timeline-popover-date-popper .el-year-table td .cell) {
  color: var(--text-primary, #1C1C1A) !important;
}

:global(.timeline-popover-date-popper .el-date-table td.today .el-date-table-cell__text),
:global(.timeline-popover-date-popper .el-month-table td.today .cell),
:global(.timeline-popover-date-popper .el-year-table td.today .cell) {
  color: var(--color-sage-dark, #76855B) !important;
  font-weight: 700 !important;
}

:global(.timeline-popover-date-popper .el-date-table td.current:not(.disabled) .el-date-table-cell__text) {
  background-color: var(--color-zen-sage, #8B9A6E) !important;
  color: #FFFFFF !important;
  border-radius: 6px !important;
}

:global(.timeline-popover-date-popper .el-date-table td:hover .el-date-table-cell__text) {
  background-color: rgba(139, 154, 110, 0.14) !important;
  border-radius: 6px !important;
}

:global(html.dark .timeline-popover-date-popper),
:global(html.dark .timeline-popover-date-popper.el-popper),
:global(html.dark .timeline-popover-date-popper .el-picker-panel) {
  background: #24211C !important;
  border-color: rgba(242, 236, 226, 0.14) !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5) !important;
  color: #e6dfd8 !important;
}

:global(html.dark .timeline-popover-date-popper .el-popper__arrow::before) {
  background: #24211C !important;
  border-color: rgba(242, 236, 226, 0.14) !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-picker__header-label) {
  color: #e6dfd8 !important;
}

:global(html.dark .timeline-popover-date-popper .el-picker-panel__icon-btn) {
  color: #9E9B95 !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-picker__header-label:hover),
:global(html.dark .timeline-popover-date-popper .el-picker-panel__icon-btn:hover) {
  color: #9AB08F !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table th) {
  color: #8a867e !important;
  border-color: rgba(255, 255, 255, 0.08) !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table td.available .el-date-table-cell),
:global(html.dark .timeline-popover-date-popper .el-date-table td .el-date-table-cell__text),
:global(html.dark .timeline-popover-date-popper .el-month-table td .cell),
:global(html.dark .timeline-popover-date-popper .el-year-table td .cell) {
  color: #e6dfd8 !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table td.prev-month .el-date-table-cell__text),
:global(html.dark .timeline-popover-date-popper .el-date-table td.next-month .el-date-table-cell__text),
:global(html.dark .timeline-popover-date-popper .el-date-table td.disabled .el-date-table-cell__text) {
  color: #6e6a63 !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table td.today .el-date-table-cell__text),
:global(html.dark .timeline-popover-date-popper .el-month-table td.today .cell),
:global(html.dark .timeline-popover-date-popper .el-year-table td.today .cell) {
  color: #9AB08F !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table td.current:not(.disabled) .el-date-table-cell__text) {
  background: #9AB08F !important;
  color: #111411 !important;
  font-weight: 700 !important;
}

:global(html.dark .timeline-popover-date-popper .el-date-table td:not(.current):not(.disabled) .el-date-table-cell__text:hover),
:global(html.dark .timeline-popover-date-popper .el-month-table td:hover .cell),
:global(html.dark .timeline-popover-date-popper .el-year-table td:hover .cell) {
  background: rgba(154, 176, 143, 0.2) !important;
  color: #9AB08F !important;
}
</style>
