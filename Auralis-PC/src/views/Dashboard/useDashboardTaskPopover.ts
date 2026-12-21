import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { ElMessageBox, ElNotification } from 'element-plus'
import type { PopoverAnchor, PopoverSavePayload } from '@/components/timeline/TimelineEventPopover.vue'
import { t } from '@/i18n'
import {
  comparePendingTasks,
  isCompletedScheduledTask,
  isCompletedTask,
  isOverdueTask,
  isScheduledCompletionLocked,
  isScheduledIntervalEnded,
  parseDueTimestamp,
} from '@/services/taskViewRules'
import { useAuthStore } from '@/store/useAuthStore'
import { useTaskStore, type Task, type TaskPresentationStatus } from '@/store/useTaskStore'

export function useDashboardTaskPopover(options: { isUnmounted: () => boolean }) {
  const router = useRouter()
  const authStore = useAuthStore()
  const taskStore = useTaskStore()
  const { pendingTasks, allTasks } = storeToRefs(taskStore)

  const getLiveNow = (): Date => {
    const synced = taskStore.syncCurrentNow?.()
    return synced && typeof synced.getTime === 'function' ? synced : (taskStore.currentNow ?? new Date())
  }

  const isTaskOverdue = (task: Task): boolean => {
    if (!task.dueAt || isCompletedTask(task) || task.status === 'cancelled') return false
    const due = parseDueTimestamp(task.dueAt)
    return Number.isFinite(due) && due <= taskStore.currentNow.getTime()
  }

  const isFocusBlockedTask = (task: Task): boolean => (
    isCompletedTask(task) || task.status === 'cancelled' || isOverdueTask(task, taskStore.currentNow)
  )

  const taskPopoverVisible = ref(false)
  const taskPopoverMode = ref<'create' | 'edit'>('create')
  const taskPopoverAnchor = ref<PopoverAnchor | null>(null)
  const taskPopoverDefaultScheduled = ref(false)
  const taskPopoverPrefillDateKey = ref<string | undefined>(undefined)
  const editingTask = ref<Task | null>(null)
  const isSavingTaskPopover = ref(false)
  let savePopoverSeq = 0

  const sessionCompletedTaskIds = ref(new Set<string>())
  const deletingTaskIds = ref(new Set<string>())
  const unschedulingTaskIds = ref(new Set<string>())
  const savingTaskCompletions = ref(new Set<string>())

  const activePopoverTask = computed(() => {
    const id = editingTask.value?.id
    if (!id) return null
    return allTasks.value.find((candidate) => candidate.id === id && !candidate.deletedAt) ?? null
  })

  const isTaskPopoverBusy = computed(() => {
    if (isSavingTaskPopover.value) return true
    const id = activePopoverTask.value?.id
    if (!id) return false
    return deletingTaskIds.value.has(id)
      || savingTaskCompletions.value.has(id)
      || unschedulingTaskIds.value.has(id)
  })

  watch(taskPopoverVisible, (visible) => {
    if (!visible) {
      editingTask.value = null
    }
  })

  watch([activePopoverTask, taskPopoverVisible], ([task, visible]) => {
    if (visible && taskPopoverMode.value === 'edit' && !task) {
      taskPopoverVisible.value = false
      editingTask.value = null
    }
  })

  const resolvePopoverAnchor = (event?: Event): PopoverAnchor | null => {
    const el = event?.currentTarget
    if (!el || typeof (el as HTMLElement).getBoundingClientRect !== 'function') return null
    const rect = (el as HTMLElement).getBoundingClientRect()
    return {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      placement: 'left',
    }
  }

  const openCreateTaskDialog = (event?: Event) => {
    if (taskPopoverVisible.value && isTaskPopoverBusy.value) return
    if (taskPopoverVisible.value && taskPopoverMode.value === 'create') {
      taskPopoverVisible.value = false
      return
    }
    editingTask.value = null
    taskPopoverMode.value = 'create'
    taskPopoverDefaultScheduled.value = false
    taskPopoverPrefillDateKey.value = undefined
    taskPopoverAnchor.value = resolvePopoverAnchor(event)
    taskPopoverVisible.value = true
  }

  const openEditTaskDialog = (task: Task, anchorTarget?: HTMLElement | null) => {
    if (taskPopoverVisible.value && isTaskPopoverBusy.value) return
    editingTask.value = task
    taskPopoverMode.value = 'edit'
    taskPopoverDefaultScheduled.value = Boolean(task.scheduledAt)
    taskPopoverPrefillDateKey.value = undefined
    if (anchorTarget && typeof anchorTarget.getBoundingClientRect === 'function') {
      const rect = anchorTarget.getBoundingClientRect()
      taskPopoverAnchor.value = {
        top: rect.top,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        placement: 'left',
      }
    } else {
      taskPopoverAnchor.value = null
    }
    taskPopoverVisible.value = true
  }

  const handleAddTask = async (taskData: {
    title: string
    description?: string
    subjectId?: string | null
    location?: string | null
    scheduledAt?: string | null
    durationMinutes?: number
    dueAt?: string
  }) => {
    await taskStore.addTask({
      title: taskData.title,
      description: taskData.description || '',
      subjectId: taskData.subjectId ?? undefined,
      location: taskData.location ?? undefined,
      scheduledAt: taskData.scheduledAt ?? undefined,
      durationMinutes: taskData.durationMinutes ?? 30,
      dueAt: taskData.dueAt,
    })
  }

  const handleSavePopover = async (payload: PopoverSavePayload) => {
    if (isTaskPopoverBusy.value || !taskPopoverVisible.value) return
    const loginGeneration = authStore.loginGeneration
    const seq = ++savePopoverSeq
    isSavingTaskPopover.value = true
    try {
      if (payload.mode === 'create') {
        await handleAddTask({
          title: payload.title,
          description: payload.description,
          subjectId: payload.subjectId,
          location: payload.location,
          scheduledAt: payload.scheduledAt,
          durationMinutes: payload.durationMinutes,
          dueAt: payload.dueAt ?? undefined,
        })
        if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration || seq !== savePopoverSeq) return
        taskPopoverVisible.value = false
        ElNotification({
          title: t({ 'zh-CN': '🎯 任务已创建', en: '🎯 Task created', ja: '🎯 タスクを作成しました' }),
          message: payload.title,
          type: 'success',
          position: 'top-right',
          duration: 2200,
        })
        return
      }

      const targetId = payload.taskId ?? editingTask.value?.id
      if (!targetId) return
      await taskStore.updateTaskDetails(targetId, {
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
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration || seq !== savePopoverSeq) return
      taskPopoverVisible.value = false
      editingTask.value = null
      ElNotification({
        title: t({ 'zh-CN': '任务已更新', en: 'Task updated', ja: 'タスクを更新しました' }),
        message: payload.title,
        type: 'success',
        position: 'top-right',
        duration: 2200,
      })
    } catch (error: unknown) {
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration || seq !== savePopoverSeq) return
      console.error('保存任务失败', error)
      ElNotification({
        title: t({ 'zh-CN': '保存失败', en: 'Save failed', ja: '保存に失敗しました' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '任务保存失败，请重试', en: 'Could not save the task. Try again.', ja: 'タスクを保存できませんでした。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration && seq === savePopoverSeq) {
        isSavingTaskPopover.value = false
      }
    }
  }

  const filteredPendingTasks = computed(() => {
    const visibleById = new Map<string, Task>()
    for (const task of pendingTasks.value) {
      visibleById.set(task.id, task)
    }
    if (sessionCompletedTaskIds.value.size > 0) {
      for (const task of allTasks.value) {
        if (
          sessionCompletedTaskIds.value.has(task.id)
          && !visibleById.has(task.id)
          && !task.deletedAt
          && !task.scheduledAt
          && isCompletedTask(task)
        ) {
          visibleById.set(task.id, task)
        }
      }
    }
    return Array.from(visibleById.values()).sort(comparePendingTasks)
  })

  const handlePopoverUnscheduleTask = async (task: Task) => {
    if (
      !task.id
      || unschedulingTaskIds.value.has(task.id)
      || isCompletedTask(task)
      || task.status === 'cancelled'
      || isScheduledIntervalEnded(task, taskStore.currentNow)
    ) {
      return
    }
    const loginGeneration = authStore.loginGeneration
    unschedulingTaskIds.value.add(task.id)
    try {
      await taskStore.unscheduleTask(task.id)
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      if (editingTask.value?.id === task.id) {
        taskPopoverVisible.value = false
        editingTask.value = null
      }
      ElNotification({
        title: t({ 'zh-CN': '已移回待办', en: 'Moved to to-do', ja: '未配置へ戻しました' }),
        type: 'success',
        position: 'top-right',
        duration: 2000,
      })
    } catch (error: unknown) {
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      ElNotification({
        title: t({ 'zh-CN': '移回待办失败', en: 'Unschedule failed', ja: '未配置への移動失敗' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '无法移回待办，请重试', en: 'Could not unschedule task. Try again.', ja: '未配置へ戻せませんでした。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration) {
        unschedulingTaskIds.value.delete(task.id)
      }
    }
  }

  const handlePopoverDeleteTask = async (task: Task) => {
    if (!task.id || deletingTaskIds.value.has(task.id)) return
    const loginGeneration = authStore.loginGeneration
    deletingTaskIds.value.add(task.id)
    try {
      await taskStore.deleteTask(task.id)
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      sessionCompletedTaskIds.value.delete(task.id)
      if (editingTask.value?.id === task.id) {
        taskPopoverVisible.value = false
        editingTask.value = null
      }
      ElNotification({
        title: t({ 'zh-CN': '任务已删除', en: 'Task deleted', ja: 'タスクを削除しました' }),
        type: 'success',
        position: 'top-right',
        duration: 2000,
      })
    } catch (error: unknown) {
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      ElNotification({
        title: t({ 'zh-CN': '删除任务失败', en: 'Could not delete task', ja: 'タスクを削除できませんでした' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '任务删除失败，请重试', en: 'Could not delete task. Try again.', ja: 'タスクを削除できませんでした。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration) {
        deletingTaskIds.value.delete(task.id)
      }
    }
  }

  const handleDeleteTask = async (task: Task) => {
    if (!task.id || deletingTaskIds.value.has(task.id)) return
    const loginGeneration = authStore.loginGeneration
    deletingTaskIds.value.add(task.id)
    try {
      await ElMessageBox.confirm(
        t({ 'zh-CN': '确认删除待办任务“{name}”吗？此操作无法撤销。', en: 'Delete task “{name}”? This cannot be undone.', ja: 'タスク「{name}」を削除しますか？この操作は取り消せません。' }, { name: task.title }),
        t({ 'zh-CN': '删除任务', en: 'Delete task', ja: 'タスクを削除' }),
        {
          confirmButtonText: t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }),
          cancelButtonText: t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }),
          type: 'warning',
        },
      )
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      await taskStore.deleteTask(task.id)
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      sessionCompletedTaskIds.value.delete(task.id)
      if (editingTask.value?.id === task.id) {
        taskPopoverVisible.value = false
        editingTask.value = null
      }
      ElNotification({
        title: t({ 'zh-CN': '任务已删除', en: 'Task deleted', ja: 'タスクを削除しました' }),
        type: 'success',
        position: 'top-right',
        duration: 2000,
      })
    } catch (error: unknown) {
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration || error === 'cancel' || error === 'close') return
      console.error('删除任务失败', error)
      ElNotification({
        title: t({ 'zh-CN': '删除任务失败', en: 'Could not delete task', ja: 'タスクを削除できませんでした' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '任务删除失败，请重试', en: 'Could not delete task. Try again.', ja: 'タスクを削除できませんでした。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration) {
        deletingTaskIds.value.delete(task.id)
      }
    }
  }

  const startFocusForTask = (task: Task) => {
    const liveNow = getLiveNow()
    if (!task.id || isCompletedTask(task) || task.status === 'cancelled' || isOverdueTask(task, liveNow)) return
    taskPopoverVisible.value = false
    void router.push({ path: '/pomodoro', query: { taskId: task.id } })
  }

  const isTaskChecked = (target: Task): boolean => (
    target.scheduledAt ? isCompletedScheduledTask(target) : isCompletedTask(target)
  )

  const toggleTaskCompletion = async (task: Task, event?: Event) => {
    const checkbox = event?.currentTarget as HTMLInputElement | null | undefined
    const loginGeneration = authStore.loginGeneration
    const currentTask = allTasks.value.find((candidate) => candidate.id === task.id) ?? task
    if (!task.id || savingTaskCompletions.value.has(task.id) || isScheduledCompletionLocked(currentTask, taskStore.currentNow)) {
      if (checkbox) checkbox.checked = isTaskChecked(currentTask)
      return
    }
    const newStatus: TaskPresentationStatus = isCompletedTask(currentTask)
      ? (currentTask.scheduledAt ? 'scheduled' : 'pending')
      : 'completed'
    savingTaskCompletions.value.add(task.id)
    if (newStatus === 'completed' && !currentTask.scheduledAt) {
      sessionCompletedTaskIds.value.add(task.id)
    }
    try {
      await taskStore.updateTaskStatus(task.id, newStatus)
    } catch (error: unknown) {
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration) return
      console.error('更新任务状态失败', error)
      ElNotification({
        title: t({ 'zh-CN': '更新任务状态失败', en: 'Could not update task status', ja: 'タスクの状態を更新できませんでした' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '更新状态失败，请重试', en: 'Could not update status. Try again.', ja: '状態を更新できませんでした。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration) {
        const latestTask = allTasks.value.find((candidate) => candidate.id === task.id) ?? currentTask
        if (checkbox) {
          checkbox.checked = isTaskChecked(latestTask)
        }
        if (latestTask.deletedAt || latestTask.scheduledAt || !isCompletedTask(latestTask)) {
          sessionCompletedTaskIds.value.delete(task.id)
        }
        savingTaskCompletions.value.delete(task.id)
      }
    }
  }

  const clearSessionCompleted = () => {
    sessionCompletedTaskIds.value.clear()
  }

  const resetTaskPopover = () => {
    savePopoverSeq += 1
    isSavingTaskPopover.value = false
    taskPopoverVisible.value = false
    editingTask.value = null
    savingTaskCompletions.value.clear()
    deletingTaskIds.value.clear()
    unschedulingTaskIds.value.clear()
    sessionCompletedTaskIds.value.clear()
  }

  return {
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
    unschedulingTaskIds,
    filteredPendingTasks,
    isTaskOverdue,
    isFocusBlockedTask,
    openCreateTaskDialog,
    openEditTaskDialog,
    handleAddTask,
    handleSavePopover,
    handlePopoverUnscheduleTask,
    handlePopoverDeleteTask,
    handleDeleteTask,
    startFocusForTask,
    toggleTaskCompletion,
    clearSessionCompleted,
    resetTaskPopover,
  }
}
