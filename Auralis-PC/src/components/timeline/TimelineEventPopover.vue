<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElDatePicker } from 'element-plus'
import 'element-plus/theme-chalk/el-date-picker.css'
import 'element-plus/theme-chalk/el-date-picker-panel.css'
import {
  IconCheck,
  IconChevronDown,
  IconClock,
  IconCornerUpLeft,
  IconMapPin,
  IconMinus,
  IconPlayerPlay,
  IconPlus,
  IconRotate2,
  IconTrash,
  IconX,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import {
  dateKeyFromLocalDate,
  findNextFreeSlot,
  formatMinutesAsClock,
  localIsoFromDateAndMinutes,
  parseDateKeyToLocalDate,
} from '@/services/taskSchedulePlanner'
import {
  isCompletedTask,
  isScheduledAtInPast,
  isScheduledCompletionLocked,
  isScheduledIntervalEnded,
  localDateEndOfDay,
} from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'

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

const POPOVER_WIDTH = 408
const ESTIMATED_POPOVER_HEIGHT = 492
const VIEWPORT_PADDING = 16
const ANCHOR_GAP = 10
const POPOVER_DATE_POPPER_SELECTOR = '.timeline-popover-date-popper'
const UNSCHEDULED_DURATION_PRESETS = [15, 25, 30, 45, 60, 90] as const
const DEFAULT_UNSCHEDULED_DURATION_MINUTES = 30
const MIN_DURATION_MINUTES = 5
const MAX_DURATION_MINUTES = 480
const DURATION_STEP_MINUTES = 5

const popoverRef = ref<HTMLElement | null>(null)
const titleInputRef = ref<HTMLInputElement | null>(null)
const subjectSelectRef = ref<HTMLElement | null>(null)
const subjectMenuOpen = ref(false)
const validationError = ref('')
const confirmingDelete = ref(false)
const initialDueDate = ref('')
let isHydratingForm = false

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
  Boolean(props.task && isScheduledCompletionLocked(props.task, props.currentNow ?? new Date())),
)
const isPastEnded = computed(() =>
  Boolean(props.task && isScheduledIntervalEnded(props.task, props.currentNow ?? new Date())),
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
  const endMin = parseClockMinutes(form.endTime)
  if (startMin === null || endMin === null || endMin <= startMin) return null
  return endMin - startMin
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

function parseClockMinutes(clock: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(clock.trim())
  if (!match) return null
  const hours = Number(match[1])
  const mins = Number(match[2])
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null
  return hours * 60 + mins
}

function clampDurationMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_UNSCHEDULED_DURATION_MINUTES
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

function adjustDuration(delta: number): void {
  const current = Number.isFinite(Number(form.durationMinutes))
    ? Math.round(Number(form.durationMinutes))
    : DEFAULT_UNSCHEDULED_DURATION_MINUTES
  form.durationMinutes = clampDurationMinutes(current + delta)
  validationError.value = ''
}

function setScheduleMode(scheduled: boolean): void {
  if (isScheduleLocked.value) return
  form.isScheduled = scheduled
  validationError.value = ''
}

function selectSubject(subjectId: string): void {
  form.subjectId = subjectId
  subjectMenuOpen.value = false
}

function hydrateForm(): void {
  isHydratingForm = true
  try {
    validationError.value = ''
    confirmingDelete.value = false
    subjectMenuOpen.value = false
    const now = props.currentNow ?? new Date()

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
        const durMin = clampDurationMinutes(Number(task.durationMinutes) || 60)
        form.isScheduled = true
        form.scheduledDate = dateKeyFromLocalDate(start)
        form.startTime = formatMinutesAsClock(startMin)
        form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, startMin + durMin))
        form.durationMinutes = durMin
      } else {
        const slot = findNextFreeSlot(props.allTasks, DEFAULT_UNSCHEDULED_DURATION_MINUTES, now)
        const slotStart = new Date(slot.scheduledAt)
        const slotStartMin = slotStart.getHours() * 60 + slotStart.getMinutes()
        const durMin = clampDurationMinutes(Number(task.durationMinutes) || DEFAULT_UNSCHEDULED_DURATION_MINUTES)
        form.isScheduled = false
        form.scheduledDate = dateKeyFromLocalDate(slotStart)
        form.startTime = formatMinutesAsClock(slotStartMin)
        form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, slotStartMin + durMin))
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
        form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, props.prefillStartMinutes + defaultDuration))
      } else {
        const slot = findNextFreeSlot(props.allTasks, defaultDuration, now)
        const slotStart = new Date(slot.scheduledAt)
        const slotStartMin = slotStart.getHours() * 60 + slotStart.getMinutes()
        form.scheduledDate = props.prefillDateKey || dateKeyFromLocalDate(slotStart)
        form.startTime = formatMinutesAsClock(slotStartMin)
        form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, slotStartMin + defaultDuration))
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
      subjectMenuOpen.value = false
      confirmingDelete.value = false
      return
    }
    hydrateForm()
    void nextTick(() => {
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
      if (!form.scheduledDate) {
        form.scheduledDate = props.prefillDateKey || dateKeyFromLocalDate(props.currentNow ?? new Date())
      }
      const startMin = parseClockMinutes(form.startTime) ?? (props.prefillStartMinutes ?? 9 * 60)
      const durationMin = clampDurationMinutes(Number(form.durationMinutes))
      form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, startMin + durationMin))
      return
    }
    const startMin = parseClockMinutes(form.startTime)
    const endMin = parseClockMinutes(form.endTime)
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
    return { top: `${top}px`, left: `${left}px`, width: `${width}px` }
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
  }
})

function handleViewportResize(): void {
  if (typeof window === 'undefined') return
  viewportSize.value = { width: window.innerWidth, height: window.innerHeight }
}

function handleDocumentMouseDown(event: MouseEvent): void {
  if (!props.modelValue || typeof Element === 'undefined') return
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest(POPOVER_DATE_POPPER_SELECTOR)) return

  if (popoverRef.value?.contains(target)) {
    if (subjectMenuOpen.value && !subjectSelectRef.value?.contains(target)) {
      subjectMenuOpen.value = false
    }
    return
  }

  subjectMenuOpen.value = false
  emit('update:modelValue', false)
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!props.modelValue || event.key !== 'Escape') return
  if (subjectMenuOpen.value) {
    subjectMenuOpen.value = false
    return
  }
  emit('update:modelValue', false)
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('mousedown', handleDocumentMouseDown)
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('resize', handleViewportResize)
}

onBeforeUnmount(() => {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.removeEventListener('mousedown', handleDocumentMouseDown)
    window.removeEventListener('keydown', handleKeyDown)
    window.removeEventListener('resize', handleViewportResize)
  }
})

function handleSubmit(): void {
  const trimmedTitle = form.title.trim()
  if (!trimmedTitle) {
    validationError.value = t({ 'zh-CN': '请输入任务标题', en: 'Title is required', ja: 'タイトルを入力してください' })
    return
  }

  const trimmedLocation = form.location.trim()
  if (trimmedLocation.length > 200) {
    validationError.value = t({ 'zh-CN': '地点长度不能超过 200 字', en: 'Location must be 200 characters or fewer', ja: '場所は200文字以内で入力してください' })
    return
  }

  const snap = initialScheduleSnapshot.value
  const scheduleChanged = !isEditMode.value
    || form.isScheduled !== snap.isScheduled
    || (form.isScheduled
      ? (form.scheduledDate !== snap.scheduledDate
        || form.startTime !== snap.startTime
        || form.endTime !== snap.endTime)
      : Number(form.durationMinutes) !== snap.durationMinutes)

  let scheduledAt: string | null = null
  let durationMinutes = DEFAULT_UNSCHEDULED_DURATION_MINUTES

  if (form.isScheduled) {
    const trimmedScheduledDate = normalizePickerDate(form.scheduledDate)
    if (!parseDateKeyToLocalDate(trimmedScheduledDate)) {
      validationError.value = t({ 'zh-CN': '请选择有效的排期日期', en: 'Choose a valid date', ja: '有効な日付を選択してください' })
      return
    }
    const startMin = parseClockMinutes(form.startTime)
    const endMin = parseClockMinutes(form.endTime)
    if (startMin === null || endMin === null || endMin <= startMin) {
      validationError.value = t({ 'zh-CN': '结束时间必须晚于开始时间', en: 'End time must be after start time', ja: '終了時刻は開始時刻より後にしてください' })
      return
    }

    const candidateIso = localIsoFromDateAndMinutes(trimmedScheduledDate, startMin)
    const startOrDateChanged = !isEditMode.value
      || !snap.isScheduled
      || trimmedScheduledDate !== snap.scheduledDate
      || form.startTime !== snap.startTime

    if (!isScheduleLocked.value && startOrDateChanged && isScheduledAtInPast(candidateIso, props.currentNow ?? new Date())) {
      validationError.value = t({ 'zh-CN': '不能排期到过去的时间', en: 'Cannot schedule in the past', ja: '過去の時刻には設定できません' })
      return
    }

    scheduledAt = candidateIso
    durationMinutes = Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, endMin - startMin))
  } else {
    const rawDuration = Number(form.durationMinutes)
    if (!Number.isInteger(rawDuration) || rawDuration < MIN_DURATION_MINUTES || rawDuration > MAX_DURATION_MINUTES) {
      validationError.value = t({
        'zh-CN': '预计时长需为 5 到 480 分钟的整数',
        en: 'Estimated duration must be an integer between 5 and 480 minutes',
        ja: '予定時間は5〜480分の整数で入力してください',
      })
      return
    }
    durationMinutes = rawDuration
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

function handleDeleteClick(): void {
  if (!props.task) return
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
    >
      <div class="popover-header">
        <div v-if="!isScheduleLocked" class="mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ 'is-active': !form.isScheduled }"
            :aria-selected="!form.isScheduled"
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
          :aria-label="t({ 'zh-CN': '关闭', en: 'Close', ja: '閉じる' })"
          @click="emit('update:modelValue', false)"
        >
          <IconX :size="15" />
        </button>
      </div>

      <form class="popover-form" novalidate @submit.prevent="handleSubmit">
        <input
          ref="titleInputRef"
          v-model="form.title"
          type="text"
          class="popover-title-input"
          :placeholder="t({ 'zh-CN': '输入任务标题...', en: 'Add task or event title...', ja: 'タイトルを入力...' })"
        />

        <div class="schedule-card">
          <div class="schedule-card-head">
            <span class="schedule-card-label">
              <IconClock :size="14" />
              {{
                form.isScheduled
                  ? t({ 'zh-CN': '排期时段', en: 'Time slot', ja: '時間帯' })
                  : t({ 'zh-CN': '预计时长', en: 'Estimated duration', ja: '予定時間' })
              }}
            </span>
            <span v-if="form.isScheduled && scheduledDurationMinutes !== null" class="schedule-summary-pill">
              {{ formatDurationLabel(scheduledDurationMinutes) }}
            </span>
            <span v-else-if="!form.isScheduled" class="schedule-summary-pill">
              {{ form.durationMinutes }} {{ t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }}
            </span>
          </div>

          <div v-if="form.isScheduled" class="time-inputs-grid">
            <el-date-picker
              :model-value="form.scheduledDate || undefined"
              type="date"
              format="YYYY-MM-DD"
              value-format="YYYY-MM-DD"
              :editable="false"
              :clearable="false"
              :disabled="isScheduleLocked"
              :placeholder="t({ 'zh-CN': '选择日期', en: 'Select date', ja: '日付を選択' })"
              class="zen-date-picker popover-date-picker"
              popper-class="zen-date-popper timeline-popover-date-popper"
              @update:model-value="form.scheduledDate = normalizePickerDate($event)"
            />
            <div class="time-range-row">
              <input
                v-model="form.startTime"
                type="time"
                class="time-range-input"
                :disabled="isScheduleLocked"
              />
              <span class="time-arrow" aria-hidden="true">→</span>
              <input
                v-model="form.endTime"
                type="time"
                class="time-range-input"
                :disabled="isScheduleLocked"
              />
            </div>
          </div>

          <div v-else class="unscheduled-duration-block">
            <div class="duration-presets-grid">
              <button
                v-for="preset in UNSCHEDULED_DURATION_PRESETS"
                :key="preset"
                type="button"
                class="duration-preset-chip"
                :class="{ 'is-active': Number(form.durationMinutes) === preset }"
                @click="form.durationMinutes = preset"
              >
                {{ preset }}m
              </button>
            </div>
            <div class="duration-custom-row">
              <span class="duration-custom-label">
                {{ t({ 'zh-CN': '自定义', en: 'Custom', ja: 'カスタム' }) }}
              </span>
              <div class="duration-stepper-wrap">
                <div class="duration-stepper">
                  <button
                    type="button"
                    class="duration-step-btn"
                    :disabled="Number(form.durationMinutes) <= MIN_DURATION_MINUTES"
                    :aria-label="t({ 'zh-CN': '减少5分钟', en: 'Decrease 5 minutes', ja: '5分減らす' })"
                    @click="adjustDuration(-DURATION_STEP_MINUTES)"
                  >
                    <IconMinus :size="13" />
                  </button>
                  <input
                    v-model.number="form.durationMinutes"
                    type="number"
                    min="5"
                    max="480"
                    step="1"
                    class="duration-number-input"
                    :aria-label="t({ 'zh-CN': '预计时长（分钟）', en: 'Estimated duration in minutes', ja: '予定時間（分）' })"
                  />
                  <button
                    type="button"
                    class="duration-step-btn"
                    :disabled="Number(form.durationMinutes) >= MAX_DURATION_MINUTES"
                    :aria-label="t({ 'zh-CN': '增加5分钟', en: 'Increase 5 minutes', ja: '5分増やす' })"
                    @click="adjustDuration(DURATION_STEP_MINUTES)"
                  >
                    <IconPlus :size="13" />
                  </button>
                </div>
                <span class="duration-unit-label">{{ t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="popover-input-shell">
          <IconMapPin :size="15" class="popover-input-icon" />
          <input
            v-model="form.location"
            type="text"
            class="popover-shell-input"
            :placeholder="t({ 'zh-CN': '地点（可选，如 图书馆 3F）', en: 'Location (optional, e.g. Library 3F)', ja: '場所（任意、例：図書館 3F）' })"
          />
        </div>

        <div class="popover-two-col">
          <div ref="subjectSelectRef" class="popover-col-field">
            <span class="popover-col-label">{{ t({ 'zh-CN': '学科', en: 'Subject', ja: '科目' }) }}</span>
            <div class="subject-dropdown">
              <button
                type="button"
                class="subject-trigger"
                :class="{ 'is-open': subjectMenuOpen, 'is-placeholder': !form.subjectId }"
                aria-haspopup="listbox"
                :aria-expanded="subjectMenuOpen"
                @click="subjectMenuOpen = !subjectMenuOpen"
              >
                <span class="subject-trigger-text">{{ selectedSubjectLabel }}</span>
                <IconChevronDown :size="14" class="subject-trigger-chevron" />
              </button>

              <div v-if="subjectMenuOpen" class="subject-menu" role="listbox">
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
              :placeholder="t({ 'zh-CN': '设置 DDL', en: 'Optional DDL', ja: '任意' })"
              class="zen-date-picker popover-date-picker"
              popper-class="zen-date-popper timeline-popover-date-popper"
              @update:model-value="form.dueDate = normalizePickerDate($event)"
            />
          </div>
        </div>

        <textarea
          v-model="form.description"
          rows="2"
          class="popover-control popover-notes"
          :placeholder="t({ 'zh-CN': '备注或学习要点（可选）', en: 'Notes or study outline (optional)', ja: 'メモ（任意）' })"
        />

        <p v-if="validationError" class="popover-error">{{ validationError }}</p>

        <div v-if="isEditMode && task" class="popover-quick-actions">
          <div class="quick-actions-left">
            <button
              v-if="!isCancelled"
              type="button"
              class="quick-action-btn"
              :disabled="isCompletionLocked"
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
              @click="emit('start-pomodoro', task)"
            >
              <IconPlayerPlay :size="14" />
              {{ t({ 'zh-CN': '进入专注', en: 'Focus', ja: '集中へ' }) }}
            </button>

            <button
              v-if="hasExistingSchedule && !isScheduleLocked"
              type="button"
              class="quick-action-btn"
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
            @click="emit('update:modelValue', false)"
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
  </Teleport>
</template>

<style scoped>
.timeline-popover {
  position: fixed;
  z-index: 2600;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--modal-bg, var(--color-bg-card, #FAF7F2));
  border: 1px solid var(--modal-border, var(--border-subtle, #ECE4D7));
  border-radius: 18px;
  box-shadow: var(--modal-shadow, 0 24px 48px -12px rgba(45, 38, 30, 0.16), 0 8px 18px -6px rgba(45, 38, 30, 0.08));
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

.mode-tab:hover {
  color: var(--text-primary);
}

.mode-tab.is-active {
  color: var(--text-primary);
  font-weight: 600;
  border-bottom-color: var(--color-zen-sage, #8B9A6E);
}

.popover-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: var(--radius-full, 9999px);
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
  width: 28px;
  height: 28px;
  border-radius: var(--radius-full, 9999px);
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

.popover-close-btn:hover {
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
}

.popover-form {
  display: flex;
  flex-direction: column;
  gap: 11px;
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

.schedule-card {
  background: var(--modal-inset-bg, rgba(242, 236, 226, 0.56));
  border: 1px solid var(--border-subtle, #ECE4D7);
  border-radius: 13px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.schedule-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.schedule-card-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.schedule-summary-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-full, 9999px);
  background: rgba(139, 154, 110, 0.14);
  color: var(--color-sage-dark, #76855B);
  font-variant-numeric: tabular-nums;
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

.time-range-input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  height: 36px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  padding: 0 10px;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.time-range-input:focus {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.16);
}

.time-range-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.time-arrow {
  font-size: 12px;
  color: var(--text-muted);
  user-select: none;
}

.unscheduled-duration-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.duration-presets-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
}

.duration-preset-chip {
  height: 30px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  color: var(--text-secondary);
  border-radius: 9px;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.duration-preset-chip:hover {
  border-color: var(--color-zen-sage, #8B9A6E);
  color: var(--text-primary);
}

.duration-preset-chip.is-active {
  background: rgba(139, 154, 110, 0.16);
  border-color: var(--color-zen-sage, #8B9A6E);
  color: var(--color-sage-dark, #76855B);
  font-weight: 600;
}

.duration-custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.duration-custom-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
}

.duration-stepper-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.duration-stepper {
  display: inline-flex;
  align-items: center;
  height: 32px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.duration-stepper:focus-within {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.15);
}

.duration-step-btn {
  width: 28px;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.duration-step-btn:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
}

.duration-step-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.duration-number-input {
  width: 50px;
  height: 100%;
  border: none;
  border-left: 1px solid var(--border-subtle, #ECE4D7);
  border-right: 1px solid var(--border-subtle, #ECE4D7);
  background: transparent;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  outline: none;
  appearance: textfield;
  -moz-appearance: textfield;
}

.duration-number-input::-webkit-inner-spin-button,
.duration-number-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.duration-unit-label {
  font-size: 12px;
  color: var(--text-muted);
}

.popover-input-shell {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 11px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.popover-input-shell:focus-within {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.16);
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
  border-radius: 10px;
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
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.16);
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
  position: absolute;
  top: calc(100% + 5px);
  left: 0;
  right: 0;
  z-index: 20;
  max-height: 184px;
  overflow-y: auto;
  padding: 4px;
  border-radius: 12px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--modal-bg, var(--color-bg-card, #FAF7F2));
  box-shadow: 0 14px 28px -8px rgba(45, 38, 30, 0.16);
}

.subject-option {
  width: 100%;
  border: none;
  background: transparent;
  border-radius: 8px;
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
  border-radius: 10px;
  background-color: var(--color-bg-tertiary, #FAF7F2);
  box-shadow: 0 0 0 1px var(--border-subtle, #ECE4D7) inset;
  padding: 0 10px;
  transition: box-shadow 0.15s ease;
}

:deep(.zen-date-picker.popover-date-picker .el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px var(--border-default, #D8CDBB) inset;
}

:deep(.zen-date-picker.popover-date-picker .el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1.5px var(--color-zen-sage, #8B9A6E) inset, 0 0 0 2px rgba(139, 154, 110, 0.16);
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
  border-radius: 10px;
  padding: 8px 11px;
  font-size: 13px;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.popover-control:focus {
  border-color: var(--color-zen-sage, #8B9A6E);
  box-shadow: 0 0 0 2px rgba(139, 154, 110, 0.16);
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
  color: var(--color-danger, #C25E5E);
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
  border-radius: var(--radius-full, 9999px);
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
  color: var(--color-danger, #C25E5E);
  border-color: rgba(194, 94, 94, 0.28);
}

.quick-action-btn.is-danger:hover:not(:disabled) {
  background: rgba(194, 94, 94, 0.1);
  border-color: rgba(194, 94, 94, 0.45);
  color: var(--color-danger, #C25E5E);
}

.quick-action-cancel {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  padding: 4px 6px;
  cursor: pointer;
}

.quick-action-cancel:hover {
  color: var(--text-primary);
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
  border-radius: var(--radius-full, 9999px);
  padding: 0 18px;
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

.popover-btn.is-secondary:hover {
  background: rgba(139, 154, 110, 0.08);
  color: var(--text-primary);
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

:global(html.dark) .schedule-card {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(242, 236, 226, 0.1);
}

:global(html.dark) .time-range-input,
:global(html.dark) .duration-preset-chip,
:global(html.dark) .duration-stepper,
:global(html.dark) .popover-input-shell,
:global(html.dark) .subject-trigger,
:global(html.dark) .popover-control {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .duration-number-input {
  border-color: rgba(242, 236, 226, 0.12);
}

:global(html.dark) .subject-menu {
  background: #28241E;
  border-color: rgba(242, 236, 226, 0.14);
}

:global(html.dark) :deep(.zen-date-picker.popover-date-picker .el-input__wrapper) {
  background-color: rgba(255, 255, 255, 0.05);
  box-shadow: 0 0 0 1px rgba(242, 236, 226, 0.12) inset;
}

:global(html.dark) .quick-action-btn,
:global(html.dark) .popover-btn.is-secondary {
  border-color: rgba(242, 236, 226, 0.14);
}

:global(.timeline-popover-date-popper.el-popper) {
  z-index: 2700 !important;
  border-radius: 14px;
  border: 1px solid var(--border-subtle, #ECE4D7);
  background: var(--color-bg-tertiary, #FAF7F2);
  box-shadow: 0 18px 36px -10px rgba(45, 38, 30, 0.18);
  color: var(--text-primary);
}

:global(.timeline-popover-date-popper .el-popper__arrow::before) {
  background: var(--color-bg-tertiary, #FAF7F2);
  border-color: var(--border-subtle, #ECE4D7);
}

:global(.timeline-popover-date-popper .el-date-picker__header-label),
:global(.timeline-popover-date-popper .el-picker-panel__icon-btn),
:global(.timeline-popover-date-popper .el-date-table th) {
  color: var(--text-secondary);
}

:global(.timeline-popover-date-popper .el-date-table td.today .el-date-table-cell__text) {
  color: var(--color-sage-dark, #76855B);
  font-weight: 700;
}

:global(.timeline-popover-date-popper .el-date-table td.current:not(.disabled) .el-date-table-cell__text) {
  background-color: var(--color-zen-sage, #8B9A6E);
  color: #FFFFFF;
}

:global(.timeline-popover-date-popper .el-date-table td.available:hover) {
  color: var(--color-sage-dark, #76855B);
}

:global(html.dark .timeline-popover-date-popper.el-popper) {
  background: #24211C;
  border-color: rgba(242, 236, 226, 0.14);
}

:global(html.dark .timeline-popover-date-popper .el-popper__arrow::before) {
  background: #24211C;
  border-color: rgba(242, 236, 226, 0.14);
}
</style>
