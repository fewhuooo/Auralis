<template>
  <section class="zen-panel todo-panel">
    <div class="zen-panel-header">
      <div class="zen-panel-title-wrap">
        <h2 class="zen-panel-title">{{ t({ 'zh-CN': '今日待办', en: "Today's to-do", ja: '今日のタスク' }) }}</h2>
      </div>
      <div class="zen-panel-actions">
        <button
          type="button"
          class="zen-panel-icon-btn"
          data-timeline-popover-trigger
          :title="t({ 'zh-CN': '速记待办', en: 'Quick to-do', ja: 'タスクを追加' })"
          :aria-label="t({ 'zh-CN': '速记待办', en: 'Quick to-do', ja: 'タスクを追加' })"
          @click="emit('openCreateTask', $event)"
        >
          <IconPlus :size="14" :stroke-width="2" />
        </button>
        <button
          type="button"
          class="zen-panel-link"
          :aria-label="t({ 'zh-CN': '前往任务排期', en: 'Go to task scheduling', ja: 'タスクの予定を開く' })"
          @click="emit('navigateTimeline')"
        >
          <span>{{ t({ 'zh-CN': '排期', en: 'Schedule', ja: '予定' }) }}</span>
          <IconChevronRight :size="12" :stroke-width="2" />
        </button>
      </div>
    </div>

    <div class="todo-list">
      <div
        v-for="task in tasks"
        :key="task.id"
        class="todo-item"
        :class="{ 'is-completed': isCompletedTask(task) }"
      >
        <input
          type="checkbox"
          :checked="isCompletedTask(task)"
          :disabled="savingTaskCompletions.has(task.id)"
          :aria-label="isCompletedTask(task)
            ? t({ 'zh-CN': '取消完成', en: 'Mark incomplete', ja: '未完了に戻す' })
            : t({ 'zh-CN': '标记完成', en: 'Mark complete', ja: '完了にする' })"
          class="task-checkbox"
          @change="emit('toggleComplete', task, $event)"
          @click.stop
        />
        <div class="todo-main" @click="emit('openEditTask', task, $event.currentTarget as HTMLElement)">
          <span class="todo-name">{{ formatTodoDisplayTitle(task.title, resolveTaskSubjectName(task)) }}</span>
          <div v-if="task.location || task.dueAt || resolveTaskSubjectName(task)" class="todo-meta">
            <span v-if="task.location" class="todo-location">
              <IconMapPin :size="11" />
              <span>{{ task.location }}</span>
            </span>
            <span v-if="task.dueAt" class="todo-due-badge" :class="{ 'is-overdue': isTaskOverdue(task) }">
              {{ formatTaskDue(task.dueAt) }}
            </span>
            <span v-if="resolveTaskSubjectName(task)" class="todo-subject">{{ resolveTaskSubjectName(task) }}</span>
          </div>
        </div>
        <div class="todo-item-actions">
          <button
            type="button"
            class="task-icon-btn is-focus"
            :disabled="isFocusBlockedTask(task)"
            :title="isCompletedTask(task)
              ? t({ 'zh-CN': '已完成任务不可专注', en: 'Completed task cannot be focused', ja: '完了済みタスクは集中開始できません' })
              : isTaskOverdue(task)
                ? t({ 'zh-CN': '已逾期任务不可专注', en: 'Overdue task cannot be focused', ja: '期限切れタスクは集中開始できません' })
                : t({ 'zh-CN': '立即专注该任务', en: 'Focus on this task', ja: 'このタスクで集中' })"
            :aria-label="isCompletedTask(task)
              ? t({ 'zh-CN': '已完成任务不可专注', en: 'Completed task cannot be focused', ja: '完了済みタスクは集中開始できません' })
              : isTaskOverdue(task)
                ? t({ 'zh-CN': '已逾期任务不可专注', en: 'Overdue task cannot be focused', ja: '期限切れタスクは集中開始できません' })
                : t({ 'zh-CN': '立即专注该任务', en: 'Focus on this task', ja: 'このタスクで集中' })"
            @click.stop="emit('startFocus', task)"
          >
            <IconPlayerPlay :size="12" :stroke-width="2.1" />
          </button>
          <button
            type="button"
            class="task-icon-btn"
            :aria-label="t({ 'zh-CN': '编辑任务', en: 'Edit task', ja: 'タスクを編集' })"
            @click.stop="emit('openEditTask', task, $event.currentTarget as HTMLElement)"
          >
            <IconPencil :size="12" :stroke-width="2" />
          </button>
          <button
            type="button"
            class="task-icon-btn is-danger"
            :disabled="deletingTaskIds.has(task.id)"
            :aria-label="t({ 'zh-CN': '删除任务', en: 'Delete task', ja: 'タスクを削除' })"
            @click.stop="emit('deleteTask', task)"
          >
            <IconTrash :size="12" :stroke-width="2" />
          </button>
        </div>
      </div>
      <div v-if="tasks.length === 0" class="empty-pending">
        <span class="empty-pending-content">
          <IconCircleCheck :size="15" :stroke-width="1.8" class="empty-pending-icon" />
          {{ t({ 'zh-CN': '待办清单已清空', en: 'All tasks are complete', ja: 'すべてのタスクが完了しました' }) }}
        </span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  IconChevronRight,
  IconCircleCheck,
  IconMapPin,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconTrash,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import { isCompletedTask } from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'
import { formatTaskDue, formatTodoDisplayTitle } from '../dashboardFormatters'

defineProps<{
  tasks: Task[]
  savingTaskCompletions: Set<string>
  deletingTaskIds: Set<string>
  isTaskOverdue: (task: Task) => boolean
  isFocusBlockedTask: (task: Task) => boolean
  resolveTaskSubjectName: (task?: Task | null) => string
}>()

const emit = defineEmits<{
  openCreateTask: [event: MouseEvent]
  navigateTimeline: []
  toggleComplete: [task: Task, event: Event]
  openEditTask: [task: Task, anchorEl: HTMLElement | null]
  startFocus: [task: Task]
  deleteTask: [task: Task]
}>()
</script>

<style scoped>
.task-icon-btn {
  background: none;
  border: none;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
  padding: 5px;
  border-radius: 6px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.task-icon-btn:hover:not(:disabled) {
  color: var(--ink-primary);
  background: var(--surface-subtle);
}

.task-icon-btn.is-focus:hover:not(:disabled) {
  color: var(--olive-accent);
  background: var(--color-primary-light);
}

.task-icon-btn.is-danger:hover:not(:disabled) {
  color: #DC2626;
  background: rgba(220, 38, 38, 0.08);
}

html.dark .task-icon-btn.is-danger:hover:not(:disabled) {
  color: #F87171;
  background: rgba(239, 68, 68, 0.18);
}

.task-icon-btn:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}

.todo-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.todo-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 8px 4px;
  border-radius: 6px;
  border-bottom: 1px solid var(--hairline-divider);
  transition: background-color 0.15s ease;
  box-sizing: border-box;
}

.todo-item:last-child {
  border-bottom: none;
}

.todo-item:hover {
  background: var(--todo-row-hover);
}

.todo-item.is-completed {
  opacity: 0.52;
}

.todo-item.is-completed .todo-name {
  text-decoration: line-through;
  color: var(--ink-muted);
}

.task-checkbox {
  margin: 0;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
  accent-color: var(--olive-solid-bg);
}

.task-checkbox:disabled {
  cursor: not-allowed;
}

.todo-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
}

.todo-name {
  font-size: calc(14px + var(--ui-font-size-adjustment));
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-primary);
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.todo-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 1;
  min-width: 0;
  transition: opacity 0.14s ease;
}

.todo-location {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  color: var(--ink-muted);
  max-width: 80px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
}

.todo-subject {
  background: #F2F1EC;
  color: var(--ink-muted);
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

html.dark .todo-subject {
  background: rgba(255, 255, 255, 0.08);
}

.todo-due-badge {
  font-size: 11.5px;
  color: var(--ink-muted);
  white-space: nowrap;
  flex-shrink: 0;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.todo-due-badge.is-overdue {
  color: #DC2626;
  font-weight: 600;
}

html.dark .todo-due-badge.is-overdue {
  color: #F87171;
}

.todo-item:hover .todo-meta,
.todo-item:focus-within .todo-meta {
  opacity: 0;
  pointer-events: none;
}

.todo-item-actions {
  position: absolute;
  right: 0;
  background: linear-gradient(to right, transparent 0%, var(--surface-card) 12px);
  border-radius: 6px;
  padding: 2px 0 2px 14px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}

.todo-item:hover .todo-item-actions {
  background: linear-gradient(to right, transparent 0%, var(--todo-row-hover) 12px);
}

.todo-item:hover .todo-item-actions,
.todo-item:focus-within .todo-item-actions {
  opacity: 1;
  pointer-events: auto;
}

.empty-pending {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  color: var(--ink-muted);
  text-align: center;
  padding: 24px 0;
}

.empty-pending-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-weight: 500;
}

.empty-pending-icon {
  color: var(--olive-accent);
  flex-shrink: 0;
}

@media (hover: none) {
  .todo-item:hover .todo-meta,
  .todo-item:focus-within .todo-meta {
    opacity: 1;
    pointer-events: auto;
  }

  .todo-item-actions,
  .todo-item:hover .todo-item-actions {
    position: static;
    background: transparent;
    padding: 0;
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
