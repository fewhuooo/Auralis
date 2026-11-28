<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  IconCheck,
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
  dateKeyFromLocalDate,
  findNextFreeSlot,
  formatMinutesAsClock,
} from '@/services/taskSchedulePlanner'
import {
  isCompletedTask,
  isScheduledCompletionLocked,
  isScheduledIntervalEnded,
} from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'

export interface PopoverAnchor {
  top: number
  left: number
  right: number
  bottom: number
  placement?: 'right' | 'left' | 'center'
}

export interface PopoverSavePayload {
  mode: 'create' | 'edit'
  taskId?: string
  title: string
  description: string
  subjectId: string | null
  location: string | null
  dueAt: string | null
  scheduledAt: string | null
  durationMinutes: number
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
  'update:modelValue': [value: boolean]
  save: [payload: PopoverSavePayload]
  'toggle-complete': [task: Task]
  unschedule: [task: Task]
  'start-pomodoro': [task: Task]
  delete: [task: Task]
}>()

const UNSCHEDULED_DURATION_PRESETS = [15, 25, 30, 45, 60, 90] as const
const DEFAULT_UNSCHEDULED_DURATION_MINUTES = 30
const MIN_DURATION_MINUTES = 5
const MAX_DURATION_MINUTES = 480

const popoverRef = ref<HTMLElement | null>(null)
const titleInputRef = ref<HTMLInputElement | null>(null)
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

const isCompleted = computed(() => (props.task ? isCompletedTask(props.task) : false))
const isCancelled = computed(() => props.task?.status === 'cancelled')
const isCompletionLocked = computed(() =>
  props.task ? isScheduledCompletionLocked(props.task, props.currentNow ?? new Date()) : false,
)
const isPastEnded = computed(() =>
  props.task ? isScheduledIntervalEnded(props.task, props.currentNow ?? new Date()) : false,
)
const isScheduleLocked = computed(
  () => props.mode === 'edit' && (isCompleted.value || isCancelled.value || isCompletionLocked.value || isPastEnded.value),
)
const hasExistingSchedule = computed(() => Boolean(props.task?.scheduledAt))

function parseClockMinutes(clock: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(clock)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null
  }
  return hours * 60 + minutes
}

function hydrateForm(): void {
  isHydratingForm = true
  try {
    validationError.value = ''
    confirmingDelete.value = false
    const now = props.currentNow ?? new Date()

    if (props.mode === 'edit' && props.task) {
      const task = props.task
      const scheduledDateObj = task.scheduledAt ? new Date(task.scheduledAt) : null
      const validScheduled = Boolean(scheduledDateObj && !Number.isNaN(scheduledDateObj.getTime()))
      const duration = task.durationMinutes && task.durationMinutes > 0
        ? task.durationMinutes
        : DEFAULT_UNSCHEDULED_DURATION_MINUTES
      const slotDuration = Math.max(15, duration)

      let scheduledDate = ''
      let startTime = '09:00'
      let endTime = '10:00'

      if (validScheduled && scheduledDateObj) {
        scheduledDate = dateKeyFromLocalDate(scheduledDateObj)
        const startMins = scheduledDateObj.getHours() * 60 + scheduledDateObj.getMinutes()
        const endMins = Math.min(23 * 60 + 59, startMins + duration)
        startTime = formatMinutesAsClock(startMins)
        endTime = formatMinutesAsClock(endMins)
      } else {
        const nextFree = findNextFreeSlot(props.allTasks, slotDuration, now)
        const fallbackDate = new Date(nextFree.scheduledAt)
        scheduledDate = dateKeyFromLocalDate(fallbackDate)
        const startMins = fallbackDate.getHours() * 60 + fallbackDate.getMinutes()
        startTime = formatMinutesAsClock(startMins)
        endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, startMins + Math.max(MIN_DURATION_MINUTES, duration)))
      }

      form.title = task.title
      form.isScheduled = validScheduled
      form.scheduledDate = scheduledDate
      form.startTime = startTime
      form.endTime = endTime
      form.durationMinutes = duration
      form.location = task.location ?? ''
      form.subjectId = task.subjectId ?? ''
      form.description = task.description ?? ''
      if (task.dueAt) {
        const dueDateObj = new Date(task.dueAt)
        form.dueDate = !Number.isNaN(dueDateObj.getTime()) ? dateKeyFromLocalDate(dueDateObj) : ''
      } else {
        form.dueDate = ''
      }
      initialDueDate.value = form.dueDate
      initialScheduleSnapshot.value = {
        isScheduled: validScheduled,
        scheduledDate,
        startTime,
        endTime,
        durationMinutes: duration,
      }
      return
    }

    let dateKey = props.prefillDateKey
    let startMins = props.prefillStartMinutes
    const slotDuration = Math.max(15, props.prefillDurationMinutes ?? 60)
    const initialDuration = props.prefillDurationMinutes ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES

    if (!dateKey || startMins === undefined) {
      const nextFree = findNextFreeSlot(props.allTasks, slotDuration, now)
      const fallbackDate = new Date(nextFree.scheduledAt)
      dateKey = dateKey ?? dateKeyFromLocalDate(fallbackDate)
      startMins = startMins ?? (fallbackDate.getHours() * 60 + fallbackDate.getMinutes())
    }

    const endMins = Math.min(23 * 60 + 59, startMins + slotDuration)
    form.title = ''
    form.isScheduled = props.defaultScheduled
    form.scheduledDate = dateKey
    form.startTime = formatMinutesAsClock(startMins)
    form.endTime = formatMinutesAsClock(endMins)
    form.durationMinutes = initialDuration
    form.location = ''
    form.subjectId = ''
    form.description = ''
    form.dueDate = ''
    initialDueDate.value = ''
    initialScheduleSnapshot.value = {
      isScheduled: props.defaultScheduled,
      scheduledDate: form.scheduledDate,
      startTime: form.startTime,
      endTime: form.endTime,
      durationMinutes: initialDuration,
    }
  } finally {
    isHydratingForm = false
  }
}

watch(
  () => [props.modelValue, props.mode, props.task?.id, props.prefillDateKey, props.prefillStartMinutes, props.defaultScheduled] as const,
  ([open]) => {
    if (!open) {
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
  (scheduled) => {
    if (isHydratingForm) return
    const startMins = parseClockMinutes(form.startTime)
    const endMins = parseClockMinutes(form.endTime)
    if (scheduled) {
      const parsedDuration = Number(form.durationMinutes)
      if (
        startMins !== null
        && Number.isInteger(parsedDuration)
        && parsedDuration >= MIN_DURATION_MINUTES
        && parsedDuration <= MAX_DURATION_MINUTES
      ) {
        form.endTime = formatMinutesAsClock(Math.min(23 * 60 + 59, startMins + parsedDuration))
      }
      return
    }
    if (startMins !== null && endMins !== null && endMins > startMins) {
      form.durationMinutes = Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, endMins - startMins))
    }
  },
  { flush: 'sync' },
)

const popoverStyle = computed(() => {
  const width = 344
  const estimatedHeight = 472
  const padding = 16
  const vw = viewportSize.value.width
  const vh = viewportSize.value.height

  if (!props.anchor) {
    const left = Math.max(padding, Math.round((vw - width) / 2))
    const top = Math.max(padding, Math.round((vh - estimatedHeight) / 2.2))
    return {
      width: `${width}px`,
      left: `${left}px`,
      top: `${top}px`,
    }
  }

  const gap = 12
  let left = props.anchor.right + gap
  if (props.anchor.placement === 'left' || left + width + padding > vw) {
    const candidateLeft = props.anchor.left - width - gap
    left = candidateLeft >= padding ? candidateLeft : Math.max(padding, vw - width - padding)
  }

  let top = props.anchor.top - 16
  if (top + estimatedHeight + padding > vh) {
    top = Math.max(padding, vh - estimatedHeight - padding)
  }
  top = Math.max(padding, top)

  return {
    width: `${width}px`,
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
  }
})

function closePopover(): void {
  if (props.saving) return
  emit('update:modelValue', false)
}

function handleDocumentMouseDown(event: MouseEvent): void {
  if (!props.modelValue || props.saving) return
  const target = event.target as Node | null
  if (!target || popoverRef.value?.contains(target)) return
  closePopover()
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!props.modelValue || props.saving) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    closePopover()
  }
}

function handleViewportResize(): void {
  if (typeof window === 'undefined') return
  viewportSize.value = { width: window.innerWidth, height: window.innerHeight }
}

watch(
  () => props.modelValue,
  (open) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    if (open) {
      window.addEventListener('resize', handleViewportResize)
      document.addEventListener('keydown', handleKeyDown)
      void nextTick(() => {
        if (props.modelValue) document.addEventListener('mousedown', handleDocumentMouseDown)
      })
      return
    }
    window.removeEventListener('resize', handleViewportResize)
    document.removeEventListener('keydown', handleKeyDown)
    document.removeEventListener('mousedown', handleDocumentMouseDown)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  window.removeEventListener('resize', handleViewportResize)
  document.removeEventListener('keydown', handleKeyDown)
  document.removeEventListener('mousedown', handleDocumentMouseDown)
})

function handleSubmit(): void {
  if (props.saving) return
  validationError.value = ''

  const title = form.title.trim()
  if (!title) {
    validationError.value = t({ 'zh-CN': '请输入任务标题', en: 'Please enter a task title', ja: 'タスク名を入力してください' })
    return
  }

  const trimmedLocation = form.location.trim()
  if (trimmedLocation.length > 200) {
    validationError.value = t({ 'zh-CN': '地点长度不能超过 200 个字符', en: 'Location must be at most 200 characters', ja: '場所は200文字以内にしてください' })
    return
  }

  const scheduleChanged = !isScheduleLocked.value && (
    props.mode === 'create'
    || form.isScheduled !== initialScheduleSnapshot.value.isScheduled
    || (form.isScheduled && (
      form.scheduledDate !== initialScheduleSnapshot.value.scheduledDate
      || form.startTime !== initialScheduleSnapshot.value.startTime
      || form.endTime !== initialScheduleSnapshot.value.endTime
    ))
    || (!form.isScheduled && Number(form.durationMinutes) !== initialScheduleSnapshot.value.durationMinutes)
  )

  let scheduledAt: string | null = props.task?.scheduledAt ?? null
  let durationMinutes = props.task?.durationMinutes ?? DEFAULT_UNSCHEDULED_DURATION_MINUTES

  if (form.isScheduled && (!isScheduleLocked.value && scheduleChanged || props.mode === 'create')) {
    const startMins = parseClockMinutes(form.startTime)
    const endMins = parseClockMinutes(form.endTime)
    if (!form.scheduledDate || startMins === null || endMins === null) {
      validationError.value = t({ 'zh-CN': '请填写有效的日期与起止时间', en: 'Please enter a valid date and start/end time', ja: '有効な日付と時刻を入力してください' })
      return
    }
    if (endMins <= startMins) {
      validationError.value = t({ 'zh-CN': '结束时间必须晚于开始时间', en: 'End time must be after start time', ja: '終了時刻は開始時刻より後に設定してください' })
      return
    }

    const [yearStr, monthStr, dayStr] = form.scheduledDate.split('-')
    const startDate = new Date(
      Number(yearStr),
      Number(monthStr) - 1,
      Number(dayStr),
      Math.floor(startMins / 60),
      startMins % 60,
      0,
      0,
    )
    if (Number.isNaN(startDate.getTime())) {
      validationError.value = t({ 'zh-CN': '排期日期格式无效', en: 'Invalid scheduled date', ja: '日付の形式が正しくありません' })
      return
    }
    const now = props.currentNow ?? new Date()
    if (!isCompleted.value && !isCancelled.value && startDate.getTime() < now.getTime()) {
      validationError.value = t({ 'zh-CN': '不能将任务排期到过去的时间', en: 'Cannot schedule a task in the past', ja: '過去の時間にはスケジュールできません' })
      return
    }
    scheduledAt = startDate.toISOString()
    durationMinutes = endMins - startMins
  } else if (!form.isScheduled) {
    scheduledAt = null
    if (!isScheduleLocked.value) {
      const parsedDuration = Number(form.durationMinutes)
      if (!Number.isInteger(parsedDuration) || parsedDuration < MIN_DURATION_MINUTES || parsedDuration > MAX_DURATION_MINUTES) {
        validationError.value = t({
          'zh-CN': '预计时长需为 5–480 分钟的整数',
          en: 'Duration must be a whole number between 5 and 480 minutes',
          ja: '予定時間は5〜480分の整数で入力してください',
        })
        return
      }
      durationMinutes = parsedDuration
    }
  }

  emit('save', {
    mode: props.mode,
    taskId: props.task?.id,
    title,
    description: form.description.trim(),
    subjectId: form.subjectId ? form.subjectId : null,
    location: trimmedLocation ? trimmedLocation : null,
    dueAt: props.mode === 'edit' && form.dueDate === initialDueDate.value
      ? (props.task?.dueAt ?? null)
      : (form.dueDate ? form.dueDate : null),
    scheduledAt,
    durationMinutes,
    scheduleChanged,
  })
}

function handleDeleteClick(): void {
  if (!props.task || props.saving) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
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
        <span class="popover-badge">
          {{ mode === 'create'
            ? (form.isScheduled
              ? t({ 'zh-CN': '新建日程', en: 'New Event', ja: '新規予定' })
              : t({ 'zh-CN': '新建待办', en: 'New To-Do', ja: '新規タスク' }))
            : (form.isScheduled
              ? t({ 'zh-CN': '编辑日程', en: 'Edit Event', ja: '予定編集' })
              : t({ 'zh-CN': '编辑待办', en: 'Edit To-Do', ja: 'タスク編集' })) }}
        </span>
        <button type="button" class="popover-close-btn" :disabled="saving" @click="closePopover">
          <IconX :size="15" />
        </button>
      </div>

      <form class="popover-form" novalidate @submit.prevent="handleSubmit">
        <input
          ref="titleInputRef"
          v-model="form.title"
          type="text"
          class="popover-title-input"
          :placeholder="t({ 'zh-CN': '输入任务标题…', en: 'Task title…', ja: 'タスク名を入力…' })"
          :disabled="saving"
        />

        <!-- Schedule toggle & precise date/time -->
        <div class="popover-section">
          <div class="section-row-head">
            <span class="section-label">
              <IconClock :size="14" />
              {{ t({ 'zh-CN': '排期时段', en: 'Schedule', ja: '予定時刻' }) }}
            </span>
            <label v-if="!isScheduleLocked" class="schedule-toggle">
              <input v-model="form.isScheduled" type="checkbox" :disabled="saving" />
              <span>{{ form.isScheduled ? t({ 'zh-CN': '已安排日期', en: 'Scheduled', ja: 'スケジュール済み' }) : t({ 'zh-CN': '放入待办池', en: 'Unscheduled', ja: '未配置' }) }}</span>
            </label>
          </div>

          <div v-if="form.isScheduled" class="time-inputs-grid">
            <input
              v-model="form.scheduledDate"
              type="date"
              class="popover-control date-control"
              :disabled="saving || isScheduleLocked"
            />
            <div class="time-range-row">
              <input
                v-model="form.startTime"
                type="time"
                step="60"
                class="popover-control time-control"
                :disabled="saving || isScheduleLocked"
              />
              <span class="time-sep">–</span>
              <input
                v-model="form.endTime"
                type="time"
                step="60"
                class="popover-control time-control"
                :disabled="saving || isScheduleLocked"
              />
            </div>
          </div>

          <div v-else class="unscheduled-duration-block">
            <div class="duration-preset-list" role="group" :aria-label="t({ 'zh-CN': '预计时长预设', en: 'Estimated duration presets', ja: '予定時間プリセット' })">
              <button
                v-for="preset in UNSCHEDULED_DURATION_PRESETS"
                :key="preset"
                type="button"
                class="duration-preset-chip"
                :class="{ 'is-active': form.durationMinutes === preset }"
                :disabled="saving || isScheduleLocked"
                @click="form.durationMinutes = preset"
              >
                {{ preset }}m
              </button>
            </div>
            <label class="duration-custom-row">
              <span class="duration-custom-label">{{ t({ 'zh-CN': '预计时长', en: 'Duration', ja: '予定時間' }) }}</span>
              <input
                v-model.number="form.durationMinutes"
                type="number"
                :min="MIN_DURATION_MINUTES"
                :max="MAX_DURATION_MINUTES"
                step="1"
                class="popover-control duration-number-input"
                :disabled="saving || isScheduleLocked"
              />
              <span class="duration-unit">{{ t({ 'zh-CN': '分钟', en: 'min', ja: '分' }) }}</span>
            </label>
          </div>

          <div v-if="isScheduleLocked" class="locked-hint">
            {{ isCompletionLocked
              ? t({ 'zh-CN': '时段已结束，完成状态与排期已锁定', en: 'Slot ended; status & schedule locked', ja: '期間終了のためロック済み' })
              : isPastEnded
                ? t({ 'zh-CN': '时段已结束，排期不可再修改', en: 'Slot ended; schedule is fixed', ja: '期間終了のため予定は固定' })
                : t({ 'zh-CN': '已完成/已取消任务的排期不可修改', en: 'Completed or cancelled schedules are fixed', ja: '完了/キャンセル済みタスクは固定' }) }}
          </div>
        </div>

        <!-- Location -->
        <div class="popover-field-row">
          <IconMapPin :size="14" class="field-icon" />
          <input
            v-model="form.location"
            type="text"
            maxlength="200"
            class="popover-control"
            :placeholder="t({ 'zh-CN': '地点（可选，如 图书馆 3F）', en: 'Location (optional)', ja: '場所（任意）' })"
            :disabled="saving"
          />
        </div>

        <!-- Optional Subject + Optional DDL -->
        <div class="popover-two-col">
          <div class="popover-col">
            <label class="micro-label">{{ t({ 'zh-CN': '学科（可选）', en: 'Subject', ja: '科目' }) }}</label>
            <select v-model="form.subjectId" class="popover-control" :disabled="saving">
              <option value="">{{ t({ 'zh-CN': '不关联学科', en: 'No subject', ja: '科目なし' }) }}</option>
              <option v-for="subj in subjects" :key="subj.id" :value="subj.id">
                {{ subj.name }}
              </option>
            </select>
          </div>
          <div class="popover-col">
            <label class="micro-label">{{ t({ 'zh-CN': '截止日期 DDL', en: 'Deadline', ja: '締切' }) }}</label>
            <input
              v-model="form.dueDate"
              type="date"
              class="popover-control"
              :disabled="saving"
            />
          </div>
        </div>

        <!-- Notes -->
        <textarea
          v-model="form.description"
          rows="2"
          class="popover-control popover-notes"
          :placeholder="t({ 'zh-CN': '备注（可选）', en: 'Notes (optional)', ja: 'メモ（任意）' })"
          :disabled="saving"
        />

        <div v-if="validationError" class="popover-error">{{ validationError }}</div>

        <!-- Quick actions in edit mode -->
        <div v-if="mode === 'edit' && task" class="popover-quick-actions">
          <button
            v-if="!isCompleted && !isCancelled"
            type="button"
            class="quick-action-btn is-focus"
            :disabled="saving"
            @click="emit('start-pomodoro', task)"
          >
            <IconPlayerPlay :size="13" />
            <span>{{ t({ 'zh-CN': '番茄专注', en: 'Focus', ja: '集中開始' }) }}</span>
          </button>

          <button
            v-if="!isCancelled && !isCompletionLocked"
            type="button"
            class="quick-action-btn"
            :disabled="saving"
            @click="emit('toggle-complete', task)"
          >
            <IconRotate2 v-if="isCompleted" :size="13" />
            <IconCheck v-else :size="13" />
            <span>{{ isCompleted ? t({ 'zh-CN': '取消完成', en: 'Reopen', ja: '未完了に戻す' }) : t({ 'zh-CN': '标记完成', en: 'Complete', ja: '完了' }) }}</span>
          </button>

          <button
            v-if="hasExistingSchedule && !isScheduleLocked"
            type="button"
            class="quick-action-btn"
            :disabled="saving"
            @click="emit('unschedule', task)"
          >
            <IconCornerUpLeft :size="13" />
            <span>{{ t({ 'zh-CN': '移回待办', en: 'Unschedule', ja: '未配置へ' }) }}</span>
          </button>

          <button
            type="button"
            class="quick-action-btn is-danger"
            :class="{ 'is-confirming': confirmingDelete }"
            :disabled="saving"
            @click="handleDeleteClick"
          >
            <IconTrash :size="13" />
            <span>{{ confirmingDelete ? t({ 'zh-CN': '确认删除?', en: 'Confirm?', ja: '削除する?' }) : t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }) }}</span>
          </button>
        </div>

        <div class="popover-footer">
          <button type="button" class="footer-btn is-cancel" :disabled="saving" @click="closePopover">
            {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
          </button>
          <button type="submit" class="footer-btn is-save" :disabled="saving">
            {{ saving
              ? t({ 'zh-CN': '保存中…', en: 'Saving…', ja: '保存中…' })
              : mode === 'create'
                ? t({ 'zh-CN': '创建任务', en: 'Create', ja: '作成' })
                : t({ 'zh-CN': '保存', en: 'Save', ja: '保存' }) }}
          </button>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.timeline-popover {
  position: fixed;
  z-index: var(--z-index-popover, 1060);
  background: var(--color-bg-card);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xl);
  padding: 14px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--text-primary);
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.popover-badge {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-sage-dark);
  background: rgba(139, 154, 110, 0.14);
  padding: 2px 8px;
  border-radius: var(--radius-full);
}

html.dark .popover-badge {
  color: var(--color-zen-sage);
}

.popover-close-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.popover-close-btn:hover {
  background: var(--border-subtle);
  color: var(--text-primary);
}

.popover-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.popover-title-input {
  width: 100%;
  border: none;
  border-bottom: 1.5px solid var(--border-default);
  background: transparent;
  padding: 4px 2px 7px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
  outline: none;
  transition: border-color var(--transition-fast);
}

.popover-title-input:focus {
  border-bottom-color: var(--color-zen-sage);
}

.popover-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: var(--radius-md);
  background: var(--color-bg-primary);
  border: 1px solid var(--border-subtle);
}

.section-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.schedule-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text-muted);
  cursor: pointer;
}

.schedule-toggle input {
  accent-color: var(--color-zen-sage);
}

.time-inputs-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.time-range-row {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 6px;
}

.time-sep {
  color: var(--text-muted);
  font-size: 12px;
}

.unscheduled-duration-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.duration-preset-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.duration-preset-chip {
  height: 25px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--color-bg-card);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.duration-preset-chip:hover:not(:disabled) {
  border-color: var(--color-zen-sage);
  color: var(--text-primary);
}

.duration-preset-chip.is-active {
  border-color: var(--color-zen-sage);
  background: rgba(139, 154, 110, 0.16);
  color: var(--color-sage-dark);
  font-weight: 600;
}

html.dark .duration-preset-chip.is-active {
  color: var(--color-zen-sage);
}

.duration-preset-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.duration-custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.duration-custom-label,
.duration-unit {
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
}

.duration-number-input {
  width: 84px;
  height: 29px;
}

.popover-control {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--color-bg-card);
  color: var(--text-primary);
  font-size: 12.5px;
  outline: none;
  transition: border-color var(--transition-fast);
}

.popover-control:focus {
  border-color: var(--color-zen-sage);
}

.popover-control:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

html.dark .popover-control {
  color-scheme: dark;
}

.popover-notes {
  height: auto;
  min-height: 52px;
  padding: 7px 9px;
  resize: vertical;
  line-height: 1.45;
}

.popover-field-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.field-icon {
  color: var(--text-muted);
  flex-shrink: 0;
}

.popover-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.popover-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.micro-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
}

.locked-hint {
  font-size: 11px;
  color: var(--text-muted);
}

.popover-error {
  font-size: 12px;
  color: #b84242;
  background: rgba(212, 83, 83, 0.1);
  border-radius: var(--radius-sm);
  padding: 6px 9px;
}

html.dark .popover-error {
  color: #f08a8a;
}

.popover-quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 2px;
}

.quick-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 27px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.quick-action-btn:hover:not(:disabled) {
  background: var(--border-subtle);
  color: var(--text-primary);
}

.quick-action-btn.is-focus {
  border-color: rgba(139, 154, 110, 0.45);
  color: var(--color-sage-dark);
  background: rgba(139, 154, 110, 0.1);
}

html.dark .quick-action-btn.is-focus {
  color: var(--color-zen-sage);
}

.quick-action-btn.is-danger:hover:not(:disabled),
.quick-action-btn.is-danger.is-confirming {
  border-color: rgba(212, 83, 83, 0.45);
  background: rgba(212, 83, 83, 0.12);
  color: #b84242;
}

html.dark .quick-action-btn.is-danger:hover:not(:disabled),
html.dark .quick-action-btn.is-danger.is-confirming {
  color: #f08a8a;
}

.popover-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
}

.footer-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.footer-btn.is-cancel {
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
}

.footer-btn.is-save {
  border: none;
  background: var(--color-zen-sage);
  color: var(--text-inverse);
}

.footer-btn.is-save:hover:not(:disabled) {
  background: var(--color-sage-dark);
}

.footer-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
