import { ref, type ComputedRef, type Ref } from 'vue'
import { ElMessage, ElNotification } from 'element-plus'
import { useAuthStore } from '@/store/useAuthStore'
import { useTaskStore } from '@/store/useTaskStore'
import { SyncScopeChangedError } from '@/api/request'

interface ActiveSubjectSummary {
  id: string
  name: string
}

interface UseWorkspaceTaskCreationOptions {
  subjectId: ComputedRef<string>
  activeSubject: Ref<ActiveSubjectSummary | null | undefined>
  selectedText: Ref<string>
  selectionPosition: Ref<{ top: number; left: number; showBelow: boolean } | null>
  getIsComponentMounted: () => boolean
}

export function useWorkspaceTaskCreation(options: UseWorkspaceTaskCreationOptions) {
  const authStore = useAuthStore()
  const taskStore = useTaskStore()

  const showTaskModal = ref(false)
  const isSavingTask = ref(false)
  const taskDraftTitle = ref('')
  const taskDraftDesc = ref('')

  const summarizeTaskTitle = (raw: string, fallback = '跟进学习任务') => {
    const firstLine = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^[#>*\-\d.\s`]+/, '').trim())
      .find(Boolean)
    if (!firstLine) return fallback
    return firstLine.length > 48 ? `${firstLine.slice(0, 48).trimEnd()}…` : firstLine
  }

  const openTaskModalWithDraft = (title: string, desc = '') => {
    taskDraftTitle.value = title.trim().slice(0, 80)
    taskDraftDesc.value = desc.trim().slice(0, 500)
    showTaskModal.value = true
  }

  const createTaskFromSelection = () => {
    const clean = options.selectedText.value.trim()
    if (!clean) return
    options.selectedText.value = ''
    options.selectionPosition.value = null
    openTaskModalWithDraft(summarizeTaskTitle(clean, '选中内容学习任务'), clean.slice(0, 400))
  }

  const createTaskFromAssistantReply = (content: string) => {
    const clean = content.trim()
    if (!clean) return
    openTaskModalWithDraft(summarizeTaskTitle(clean, 'AI 对话学习任务'), clean.slice(0, 400))
  }

  const handleAddTask = async (taskData: { name: string; duration: number; due?: string; dueAt?: string; desc?: string }) => {
    if (isSavingTask.value || !taskData.name.trim() || !options.activeSubject.value) return
    const s = options.activeSubject.value
    const targetSubjectId = s.id
    const loginGeneration = authStore.loginGeneration
    const description = taskData.desc?.trim() || taskDraftDesc.value.trim() || '从学科工作区'
    isSavingTask.value = true
    try {
      await taskStore.addTask({
        title: taskData.name.trim(),
        subject: s.name,
        description,
        durationMinutes: taskData.duration,
        status: 'pending',
        subjectId: s.id,
        dueAt: taskData.dueAt,
      })
      if (!options.getIsComponentMounted() || options.subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
      showTaskModal.value = false
      taskDraftTitle.value = ''
      taskDraftDesc.value = ''
      ElNotification({ title: '已生成', type: 'success', position: 'top-right' })
    } catch (error) {
      if (error instanceof SyncScopeChangedError
        || !options.getIsComponentMounted() || options.subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
        return
      }
      ElMessage.error(error instanceof Error ? error.message : '创建任务失败，请重试')
    } finally {
      isSavingTask.value = false
    }
  }

  return {
    showTaskModal,
    isSavingTask,
    taskDraftTitle,
    taskDraftDesc,
    createTaskFromSelection,
    createTaskFromAssistantReply,
    handleAddTask,
  }
}
