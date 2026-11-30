<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { locale, t } from '@/i18n'
import {
  dateKeyFromLocalDate,
  formatMinutesAsClock,
  getMonthGridCells,
  timelineDateKey,
  type MonthGridCell,
} from '@/services/taskSchedulePlanner'
import { isCompletedTask, isScheduledTaskPast } from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'

const props = withDefaults(defineProps<{
  anchorDate: Date
  selectedDateKey: string
  currentNow: Date
  tasks: Task[]
  readonly?: boolean
  compact?: boolean
  dragPendingTask?: Task | null
}>(), {
  readonly: false,
  compact: false,
  dragPendingTask: null,
})

const emit = defineEmits<{
  'select-day': [dateKey: string]
  'select-task': [task: Task, anchorEl: HTMLElement | null]
  'create-day': [dateKey: string]
  'drop-pending-day': [dateKey: string]
}>()

const dragOverDateKey = ref<string | null>(null)

watch(
  () => props.dragPendingTask,
  (next) => {
    if (!next) {
      dragOverDateKey.value = null
    }
  },
)

const weekdayHeaders = computed(() => {
  if (locale.value === 'en') {
    return props.compact ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  }
  if (locale.value === 'ja') return ['月', '火', '水', '木', '金', '土', '日']
  return ['一', '二', '三', '四', '五', '六', '日']
})

const todayKey = computed(() => dateKeyFromLocalDate(props.currentNow))
const cells = computed(() => getMonthGridCells(props.anchorDate, props.currentNow))
const weekRowCount = computed(() => Math.max(1, Math.round(cells.value.length / 7)))
const maxVisible = computed(() => (props.compact ? 2 : 3))
const minRowHeightPx = computed(() => (props.compact ? 64 : 112))

const tasksByDateKey = computed(() => {
  const buckets = new Map<string, Task[]>()
  for (const task of props.tasks) {
    if (task.deletedAt || !task.scheduledAt) continue
    const dateKey = timelineDateKey(task.scheduledAt)
    if (!dateKey) continue
    const existing = buckets.get(dateKey)
    if (existing) {
      existing.push(task)
      continue
    }
    buckets.set(dateKey, [task])
  }
  for (const list of buckets.values()) {
    list.sort((left, right) => {
      const leftMs = left.scheduledAt ? Date.parse(left.scheduledAt) : 0
      const rightMs = right.scheduledAt ? Date.parse(right.scheduledAt) : 0
      return leftMs - rightMs || left.id.localeCompare(right.id)
    })
  }
  return buckets
})

function visibleTasksForDay(dateKey: string): Task[] {
  return (tasksByDateKey.value.get(dateKey) ?? []).slice(0, maxVisible.value)
}

function hiddenCountForDay(dateKey: string): number {
  const total = tasksByDateKey.value.get(dateKey)?.length ?? 0
  return Math.max(0, total - maxVisible.value)
}

function formatCellDateLabel(cell: MonthGridCell): string {
  if (props.compact || cell.dayNum !== 1) return String(cell.dayNum)
  if (locale.value === 'en') {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(cell.date)
  }
  return `${cell.monthNum}月1日`
}

function formatPillStartTime(task: Task): string {
  if (!task.scheduledAt) return ''
  const date = new Date(task.scheduledAt)
  if (Number.isNaN(date.getTime())) return ''
  return formatMinutesAsClock(date.getHours() * 60 + date.getMinutes())
}

function handleCellClick(dateKey: string): void {
  if (!props.readonly) return
  emit('select-day', dateKey)
}

function handleDayNumberClick(dateKey: string, event: MouseEvent): void {
  event.stopPropagation()
  emit('select-day', dateKey)
}

function handleTaskPillClick(task: Task, event: MouseEvent, dateKey: string): void {
  if (props.readonly) {
    emit('select-day', dateKey)
    return
  }
  event.stopPropagation()
  emit('select-task', task, event.currentTarget as HTMLElement | null)
}

function handleCellDblClick(dateKey: string, event?: MouseEvent): void {
  if (props.readonly) return
  const target = event?.target as { closest?: (selector: string) => unknown } | null | undefined
  if (target?.closest?.('.month-event-pill, .month-day-number, .month-more-btn')) return
  emit('create-day', dateKey)
}

function handleCellDragOver(event: DragEvent, dateKey: string): void {
  if (props.readonly || !props.dragPendingTask) return
  event.preventDefault()
  dragOverDateKey.value = dateKey
}

function handleCellDragLeave(event: DragEvent, dateKey: string): void {
  const currentEl = event.currentTarget as { contains?: (node: unknown) => boolean } | null
  if (currentEl && event.relatedTarget && currentEl.contains?.(event.relatedTarget)) return
  if (dragOverDateKey.value === dateKey) {
    dragOverDateKey.value = null
  }
}

function handleGridDragLeave(event: DragEvent): void {
  const gridEl = event.currentTarget as { contains?: (node: unknown) => boolean } | null
  if (gridEl && event.relatedTarget && gridEl.contains?.(event.relatedTarget)) return
  dragOverDateKey.value = null
}

function handleCellDrop(event: DragEvent, dateKey: string): void {
  if (props.readonly || !props.dragPendingTask) return
  event.preventDefault()
  dragOverDateKey.value = null
  emit('drop-pending-day', dateKey)
}
</script>

<template>
  <section class="month-grid-root" :class="{ 'is-compact': compact, 'is-readonly': readonly }">
    <div class="month-weekdays-row">
      <div v-for="(label, index) in weekdayHeaders" :key="index" class="month-weekday-head">
        {{ label }}
      </div>
    </div>

    <div
      class="month-grid-cells"
      :style="{ gridTemplateRows: `repeat(${weekRowCount}, minmax(${minRowHeightPx}px, 1fr))` }"
      @dragleave="handleGridDragLeave($event)"
    >
      <div
        v-for="cell in cells"
        :key="cell.dateKey"
        class="month-day-cell"
        :class="{
          'is-outside': cell.isOutsideMonth,
          'is-today': cell.isToday,
          'is-selected': cell.dateKey === selectedDateKey,
          'is-drop-target': dragOverDateKey === cell.dateKey && cell.dateKey >= todayKey,
          'is-drop-blocked': dragOverDateKey === cell.dateKey && cell.dateKey < todayKey,
        }"
        @click="handleCellClick(cell.dateKey)"
        @dblclick="handleCellDblClick(cell.dateKey, $event)"
        @dragover="handleCellDragOver($event, cell.dateKey)"
        @dragleave="handleCellDragLeave($event, cell.dateKey)"
        @drop="handleCellDrop($event, cell.dateKey)"
      >
        <div class="month-cell-head">
          <button
            type="button"
            class="month-day-number"
            :class="{ 'is-today': cell.isToday, 'is-month-start': !compact && cell.dayNum === 1 }"
            @click="handleDayNumberClick(cell.dateKey, $event)"
            @dblclick.stop
          >
            {{ formatCellDateLabel(cell) }}
          </button>
        </div>

        <div class="month-cell-events">
          <button
            v-for="task in visibleTasksForDay(cell.dateKey)"
            :key="task.id"
            type="button"
            class="month-event-pill"
            :class="{
              'is-completed': isCompletedTask(task),
              'is-cancelled': task.status === 'cancelled',
              'is-past': isScheduledTaskPast(task, currentNow) && !isCompletedTask(task),
            }"
            :title="`${task.title} ${formatPillStartTime(task)}`"
            @click="handleTaskPillClick(task, $event, cell.dateKey)"
            @dblclick.stop
          >
            <span class="month-pill-title">{{ task.title }}</span>
            <span v-if="!compact" class="month-pill-time">{{ formatPillStartTime(task) }}</span>
          </button>

          <button
            v-if="hiddenCountForDay(cell.dateKey) > 0"
            type="button"
            class="month-more-btn"
            @click.stop="emit('select-day', cell.dateKey)"
            @dblclick.stop
          >
            {{ compact
              ? `+${hiddenCountForDay(cell.dateKey)}`
              : t({ 'zh-CN': '+{count} 更多', en: '+{count} more', ja: '他{count}件' }, { count: hiddenCountForDay(cell.dateKey) }) }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.month-grid-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--border-subtle, var(--hairline-divider));
}

.month-weekdays-row {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-bottom: 1px solid var(--border-subtle, var(--hairline-divider));
  flex-shrink: 0;
}

.month-weekday-head {
  padding: 7px 6px;
  text-align: right;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-muted, var(--ink-muted));
  line-height: 1.2;
}

.month-grid-root.is-compact .month-weekday-head {
  padding: 5px 4px;
  text-align: center;
  font-size: 11px;
}

.month-grid-cells {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  overflow-y: auto;
  overflow-x: hidden;
}

.month-day-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  min-height: 0;
  padding: 5px 5px 4px;
  border-right: 1px solid var(--border-subtle, var(--hairline-divider));
  border-bottom: 1px solid var(--border-subtle, var(--hairline-divider));
  background: transparent;
  overflow: hidden;
  transition: background-color 0.14s ease;
}

.month-day-cell:nth-child(7n) {
  border-right: none;
}

.month-day-cell:nth-last-child(-n + 7) {
  border-bottom: none;
}

.month-grid-root.is-compact .month-day-cell {
  gap: 1px;
  padding: 2px 3px;
}

.month-grid-root.is-readonly .month-day-cell {
  cursor: pointer;
}

.month-grid-root.is-readonly .month-day-cell:hover {
  background: rgba(139, 154, 110, 0.08);
}

.month-day-cell.is-outside {
  opacity: 0.45;
}

.month-day-cell.is-selected:not(.is-today) {
  background: rgba(139, 154, 110, 0.08);
}

.month-day-cell.is-today {
  background: rgba(139, 154, 110, 0.05);
}

.month-day-cell.is-drop-target {
  background: rgba(139, 154, 110, 0.16);
  box-shadow: inset 0 0 0 1.5px var(--color-zen-sage);
}

.month-day-cell.is-drop-blocked {
  background: rgba(220, 38, 38, 0.08);
  box-shadow: inset 0 0 0 1.5px rgba(220, 38, 38, 0.45);
}

.month-cell-head {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  flex-shrink: 0;
}

.month-day-number {
  min-width: 22px;
  height: 22px;
  padding: 0 5px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-primary, var(--ink-primary));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.month-day-number:hover:not(.is-today) {
  background: rgba(139, 154, 110, 0.16);
}

.month-day-number.is-month-start {
  font-weight: 600;
}

.month-day-number.is-today {
  background: var(--olive-solid-bg, var(--color-zen-sage));
  color: #ffffff;
  font-weight: 700;
}

.month-grid-root.is-compact .month-day-number {
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  font-size: 11px;
}

.month-cell-events {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.month-grid-root.is-compact .month-cell-events {
  gap: 1.5px;
}

.month-event-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  min-width: 0;
  padding: 2px 5px;
  border-radius: 4px;
  background: rgba(139, 154, 110, 0.14);
  border: 1px solid rgba(139, 154, 110, 0.28);
  border-left: 2.5px solid #8b9a6e;
  color: var(--text-primary, var(--ink-primary));
  font-family: inherit;
  font-size: 11px;
  line-height: 1.25;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.month-event-pill:hover {
  background: rgba(139, 154, 110, 0.24);
}

html.dark .month-event-pill {
  background: rgba(143, 158, 120, 0.18);
  border-color: rgba(143, 158, 120, 0.34);
  border-left-color: var(--color-zen-sage);
}

html.dark .month-event-pill:hover {
  background: rgba(143, 158, 120, 0.28);
}

.month-grid-root.is-compact .month-event-pill {
  padding: 0.5px 4px;
  font-size: 10px;
  line-height: 1.25;
  border-top: none;
  border-right: none;
  border-bottom: none;
}

.month-pill-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.month-pill-time {
  flex-shrink: 0;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--color-sage-dark, var(--olive-accent));
}

html.dark .month-pill-time {
  color: var(--color-zen-sage);
}

.month-event-pill.is-completed {
  opacity: 0.65;
  background: rgba(139, 154, 110, 0.08);
  border-color: var(--border-subtle, var(--hairline-divider));
}

.month-event-pill.is-past,
.month-event-pill.is-cancelled {
  opacity: 0.72;
}

.month-event-pill.is-completed .month-pill-title,
.month-event-pill.is-past .month-pill-title,
.month-event-pill.is-cancelled .month-pill-title {
  text-decoration: line-through;
}

.month-more-btn {
  align-self: flex-start;
  padding: 0 4px;
  border: none;
  background: transparent;
  color: var(--text-muted, var(--ink-muted));
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
}

.month-more-btn:hover {
  color: var(--text-primary, var(--ink-primary));
}

.month-grid-root.is-compact .month-more-btn {
  font-size: 10px;
  line-height: 1.1;
}
</style>
