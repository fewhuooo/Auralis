import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@/i18n'
import {
  type TaskCreateRequest,
  type TaskUpdateRequest,
  type TaskView,
} from '@/api/useTaskApi'
import { useAuthStore } from '@/store/useAuthStore'
import { getLocalRepository } from '@/services/localDb'
import { SessionDatabaseFrozenError, SyncScopeChangedError } from '@/services/localCore'
import { LocalConflictError, type LocalCommitInput, type LocalRepository } from '@/services/localRepository'
import { isCanonicalTaskStatus, mapTaskView, type TaskModel, type TaskStatus } from '@/services/domainMappers'
import { uuidv7 } from '@/utils/uuid'
import { useSyncStore } from '@/store/useSyncStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { createStableMutation } from '@/services/offlineWritePolicy'
import { getTasksForTimeline, isCompletedTask, isSchedulableTask, isScheduledAtInPast, isScheduledCompletionLocked, isScheduledIntervalEnded, isOverdueTask, taskStatusToPresentation, parseDueTimestamp, localDateEndOfDay } from '@/services/taskViewRules'
import {
  MIN_TASK_DURATION_MINUTES,
  timelineDateKey,
  TIMELINE_START_MINUTES,
  TIMELINE_END_MINUTES,
  TIMELINE_SLOT_MINUTES,
  trimTaskText,
} from '@/services/taskSchedulePlanner'
import { publishProjectionChange, subscribeProjectionChange } from '@/services/localProjectionEvents'

const MAX_TASK_TITLE_LENGTH = 240
const MAX_TASK_DESCRIPTION_LENGTH = 4000
const MAX_TASK_LOCATION_LENGTH = 200
const MAX_TASK_SORT_KEY_LENGTH = 128

function validateTaskFields(
  fields: {
    title?: string
    description?: string
    location?: string | null
    sortKey?: string
  },
  requireNonEmptyTitle = false,
): void {
  if (
    fields.title?.includes('\0')
    || fields.description?.includes('\0')
    || fields.location?.includes('\0')
    || fields.sortKey?.includes('\0')
  ) {
    throw new Error(t({
      'zh-CN': '任务内容不能包含非法空字符',
      en: 'Task fields cannot contain NUL characters',
      ja: 'タスクに不正な制御文字を含めることはできません',
    }))
  }
  if (fields.title !== undefined) {
    const trimmed = trimTaskText(fields.title)
    if (requireNonEmptyTitle && !trimmed) {
      throw new Error(t({ 'zh-CN': '请输入任务标题', en: 'Title is required', ja: 'タイトルを入力してください' }))
    }
    if (trimmed.length > MAX_TASK_TITLE_LENGTH) {
      throw new Error(t({
        'zh-CN': '任务标题不能超过 240 字',
        en: 'Task title must be 240 characters or fewer',
        ja: 'タイトルは240文字以内で入力してください',
      }))
    }
  }
  if (fields.description !== undefined && fields.description.length > MAX_TASK_DESCRIPTION_LENGTH) {
    throw new Error(t({
      'zh-CN': '任务备注不能超过 4000 字',
      en: 'Task notes must be 4000 characters or fewer',
      ja: 'メモは4000文字以内で入力してください',
    }))
  }
  if (fields.location !== undefined && fields.location !== null && trimTaskText(fields.location).length > MAX_TASK_LOCATION_LENGTH) {
    throw new Error(t({
      'zh-CN': '地点长度不能超过 200 字',
      en: 'Location must be 200 characters or fewer',
      ja: '場所は200文字以内で入力してください',
    }))
  }
  if (fields.sortKey !== undefined && fields.sortKey.length > MAX_TASK_SORT_KEY_LENGTH) {
    throw new Error(t({
      'zh-CN': '排序键不能超过 128 字',
      en: 'Sort key must be 128 characters or fewer',
      ja: 'ソートキーは128文字以内で入力してください',
    }))
  }
}

export const DAY_CODES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export type DayCode = typeof DAY_CODES[number]

export const getTodayDayCode = (): DayCode => DAY_CODES[new Date().getDay()] || 'Mon'

export type TaskPresentationStatus = 'pending' | 'scheduled' | 'completed' | 'learning' | 'cancelled'

type TaskWritePreconditions = Pick<LocalCommitInput,
  'expectedLocalVersion' | 'rejectIfNonPendingMutation' | 'requireActiveResource'>

export interface Task {
  id: string
  subjectId: string
  title: string
  description: string
  status: TaskPresentationStatus
  scheduledAt?: string
  dueAt?: string
  durationMinutes: number
  location?: string
  sortKey?: string
  version: number
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  deletedAt: string | null
  subject: string
  startTime?: string
  position?: string
  sync_status?: 'synced' | 'pending_create' | 'pending_update' | 'pending_delete' | 'conflict'
}

export interface TaskInput {
  id?: string
  subjectId?: string
  title?: string
  description?: string
  status?: TaskPresentationStatus | TaskStatus
  scheduledAt?: string
  dueAt?: string
  durationMinutes?: number
  location?: string
  sortKey?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  subject?: string
  position?: string
}

interface AuthScopeSnapshot {
  loginGeneration: symbol
  userId: string
  serverDeviceId: string
}

function tryCaptureAuthScope(): AuthScopeSnapshot | null {
  const authStore = useAuthStore()
  if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) return null
  return {
    loginGeneration: authStore.loginGeneration,
    userId: authStore.user.id,
    serverDeviceId: authStore.serverDeviceId,
  }
}

function captureAuthScope(): AuthScopeSnapshot {
  const scope = tryCaptureAuthScope()
  if (!scope) {
    throw new Error('Tasks require an authenticated user and device')
  }
  return scope
}

function isCurrentAuthScope(scope: AuthScopeSnapshot): boolean {
  const authStore = useAuthStore()
  return authStore.isAuthenticated
    && authStore.loginGeneration === scope.loginGeneration
    && authStore.user?.id === scope.userId
    && authStore.serverDeviceId === scope.serverDeviceId
}

function parseTimestampMs(value?: string | null): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function isSameScheduledInstant(left?: string | null, right?: string | null): boolean {
  const normalizedLeft = left?.trim() || undefined
  const normalizedRight = right?.trim() || undefined
  if (Object.is(normalizedLeft, normalizedRight)) return true
  const leftMs = parseTimestampMs(normalizedLeft)
  const rightMs = parseTimestampMs(normalizedRight)
  return leftMs !== null && rightMs !== null && leftMs === rightMs
}

export interface TimeSlot {
  time: string
  task: Task | null
  isCurrent: boolean
}

function toTaskStatus(value: TaskInput['status']): TaskStatus {
  if (value === 'TODO' || value === 'IN_PROGRESS' || value === 'DONE' || value === 'CANCELLED') return value
  if (value === 'completed') return 'DONE'
  if (value === 'learning') return 'IN_PROGRESS'
  if (value === 'cancelled') return 'CANCELLED'
  return 'TODO'
}

function dayCodeForScheduledAt(value?: string): DayCode | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : DAY_CODES[date.getDay()]
}

function timeForScheduledAt(value?: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function timelineSlotTimeForScheduledAt(value?: string): string | undefined {
  const scheduledTime = timeForScheduledAt(value)
  if (!scheduledTime) return undefined
  const [hours, minutes] = scheduledTime.split(':').map(Number)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return undefined
  const totalMinutes = hours * 60 + minutes
  return timeStringFromMinutes(Math.floor(totalMinutes / TIMELINE_SLOT_MINUTES) * TIMELINE_SLOT_MINUTES)
}



function normalizeDueAtForUserInput(value?: string | null): string | undefined {
  if (value == null) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const localEndOfDay = localDateEndOfDay(trimmed)
    if (!localEndOfDay) throw new Error('截止日期格式无效')
    return localEndOfDay.toISOString()
  }
  const timestamp = parseDueTimestamp(trimmed)
  if (!Number.isFinite(timestamp)) throw new Error('截止时间格式无效')
  return new Date(timestamp).toISOString()
}

function toTaskModel(input: TaskInput): TaskModel {
  const scheduledAt = input.scheduledAt
  const status = toTaskStatus(input.status)
  const completedAt = status === 'DONE'
    ? (input.completedAt || new Date().toISOString())
    : undefined
  const rawDueAt = input.dueAt
  const normalizedTitle = (input.title !== undefined ? trimTaskText(input.title) : '') || '未命名任务'
  return {
    id: input.id || uuidv7(),
    subjectId: input.subjectId?.trim() || '',
    title: normalizedTitle,
    description: input.description ?? '',
    status,
    scheduledAt,
    // Preserve persisted values exactly. Date-only conversion belongs to
    // explicit user-input paths, never to reading or rescheduling old tasks.
    dueAt: rawDueAt || undefined,
    durationMinutes: input.durationMinutes ?? 30,
    location: (input.location !== undefined ? trimTaskText(input.location) : '') || undefined,
    sortKey: input.sortKey ?? input.position,
    version: input.version ?? 0,
    ...(input.createdAt !== undefined ? { createdAt: input.createdAt } : {}),
    ...(input.updatedAt !== undefined ? { updatedAt: input.updatedAt } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
    deletedAt: null,
  }
}

function toPresentationTask(model: TaskModel, syncStatus: Task['sync_status'] = 'synced', subjectName?: string): Task {
  const task: Partial<Task> = {
    ...model,
    status: taskStatusToPresentation(model.status, model.scheduledAt),
    startTime: timeForScheduledAt(model.scheduledAt),
    position: model.sortKey,
    sync_status: syncStatus,
  }
  Object.defineProperty(task, 'subject', {
    get() {
      if (subjectName) return subjectName
      if (!model.subjectId) return ''
      const subjStore = useSubjectStore()
      const subj = subjStore.subjects.find((s) => s.id === model.subjectId)
      return subj ? subj.name : model.subjectId
    },
    enumerable: true,
  })
  return task as Task
}

function taskDto(model: TaskModel): TaskView {
  return {
    id: model.id,
    subjectId: model.subjectId || undefined,
    title: model.title,
    description: model.description,
    status: model.status,
    scheduledAt: model.scheduledAt,
    dueAt: model.dueAt,
    durationMinutes: model.durationMinutes,
    location: (model.location !== undefined ? trimTaskText(model.location) : '') || undefined,
    sortKey: model.sortKey,
    version: model.version,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    ...(model.completedAt !== undefined ? { completedAt: model.completedAt } : {}),
    deletedAt: model.deletedAt || undefined,
  }
}

function createPayload(model: TaskModel): TaskCreateRequest {
  return {
    baseVersion: 0,
    subjectId: model.subjectId || undefined,
    title: model.title,
    description: model.description || undefined,
    status: model.status,
    scheduledAt: model.scheduledAt,
    dueAt: model.dueAt,
    durationMinutes: model.durationMinutes,
    location: (model.location !== undefined ? trimTaskText(model.location) : '') || undefined,
    sortKey: model.sortKey,
  }
}

function updatePayload(model: TaskModel): TaskUpdateRequest {
  return {
    ...createPayload(model),
    baseVersion: model.version,
    subjectId: model.subjectId || null,
    scheduledAt: model.scheduledAt ?? null,
    dueAt: model.dueAt ?? null,
    location: (model.location !== undefined ? trimTaskText(model.location) : '') || null,
  }
}

function dtoFromLocal(value: unknown): TaskModel | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as TaskView & TaskInput
  if (typeof candidate.id !== 'string') return null
  if (!isCanonicalTaskStatus(candidate.status)) return null
  return mapTaskView(candidate)
}

function timeStringFromMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function generateTimeSlots(): TimeSlot[] {
  const slotCount = Math.floor((TIMELINE_END_MINUTES - TIMELINE_START_MINUTES) / TIMELINE_SLOT_MINUTES) + 1
  return Array.from({ length: slotCount }, (_, index) => ({
    time: timeStringFromMinutes(TIMELINE_START_MINUTES + index * TIMELINE_SLOT_MINUTES),
    task: null,
    isCurrent: false,
  }))
}

function clientMutation(resourceId: string, mutationType: 'CREATE' | 'UPDATE' | 'DELETE', baseVersion: number, payload: Record<string, unknown>) {
  return createStableMutation({
    clientMutationId: uuidv7(),
    resourceType: 'TASK' as const,
    resourceId,
    mutationType,
    baseVersion,
    payload,
  })
}

function scheduleSync(): void {
  useSyncStore().requestBackgroundSync('write')
}

export const useTaskStore = defineStore('task', () => {
  const pendingTasks = ref<Task[]>([])
  const allTasks = ref<Task[]>([])
  const isLoading = ref(false)
  const lastError = ref<string | null>(null)
  const selectedDay = ref<string>(getTodayDayCode())
  const timeSlots = ref<TimeSlot[]>(generateTimeSlots())
  const currentNow = ref<Date>(new Date())
  let scheduleMutationQueue: Promise<void> = Promise.resolve()
  let loadSeq = 0
  let latestLoadSeq = 0
  let latestLoadPromise: Promise<Task[]> | null = null
  let latestLoadScopeKey = ''

  function withScheduleMutation<T>(operation: () => Promise<T>): Promise<T> {
    const result = scheduleMutationQueue.then(operation, operation)
    scheduleMutationQueue = result.then(() => undefined, () => undefined)
    return result
  }

  function assertScheduledAtIsNotPast(scheduledAt: string | undefined): void {
    if (isScheduledAtInPast(scheduledAt)) {
      throw new Error('不能排期到过去的时间')
    }
  }

  const suppressedOverdueFingerprints = new Map<string, string>()
  const pendingRejectedOverdueTokens = new Map<string, number>()
  let suppressedOverdueScopeKey = ''

  function currentOverdueScopeKey(): string {
    const auth = useAuthStore()
    return `${auth.user?.id ?? ''}:${auth.serverDeviceId ?? ''}`
  }

  function syncOverdueSuppressionScope(): string {
    const scopeKey = currentOverdueScopeKey()
    if (suppressedOverdueScopeKey !== scopeKey) {
      suppressedOverdueFingerprints.clear()
      pendingRejectedOverdueTokens.clear()
      suppressedOverdueScopeKey = scopeKey
    }
    return scopeKey
  }

  function overdueFingerprint(task: Pick<Task, 'version' | 'scheduledAt' | 'dueAt' | 'durationMinutes' | 'title'>): string {
    return JSON.stringify([task.version ?? 0, task.scheduledAt ?? null, task.dueAt ?? null, task.durationMinutes ?? 30, task.title])
  }

  function isOverdueSuppressed(task: Task): boolean {
    const expected = suppressedOverdueFingerprints.get(task.id)
    if (!expected) return false
    if (expected === overdueFingerprint(task)) return true
    suppressedOverdueFingerprints.delete(task.id)
    return false
  }

  async function recoverOverdueTasks(): Promise<void> {
    if (!isLoading.value && useAuthStore().isAuthenticated) {
      const scope = tryCaptureAuthScope()
      if (!scope) return
      syncOverdueSuppressionScope()
      const endedTaskIds = allTasks.value
        .filter((task) => isOverdueTask(task) && !pendingRejectedOverdueTokens.has(task.id) && !isOverdueSuppressed(task))
        .map((task) => task.id)
      for (const taskId of endedTaskIds) {
        if (!isCurrentAuthScope(scope)) break
        try {
          await withScheduleMutation(async () => {
            if (!isCurrentAuthScope(scope)) return
            const repo = await repository(scope)
            if (!isCurrentAuthScope(scope)) return
            const [localRow, unresolved] = await Promise.all([
              repo.read<TaskView>('TASK', taskId),
              repo.listUnresolved('TASK'),
            ])
            if (!isCurrentAuthScope(scope)) return
            const hasNonPendingMutation = unresolved.some(
              (mutation) => mutation.resourceId === taskId && mutation.status !== 'pending',
            )
            if (hasNonPendingMutation) return

            const current = findTask(taskId)
            const localModel = localRow ? dtoFromLocal(localRow.value) : null
            if (!current || !localRow || !localModel
              || localRow.deletedAt !== null
              || localRow.version !== current.version
              || localModel.scheduledAt !== current.scheduledAt
              || localModel.dueAt !== current.dueAt) {
              void loadLocalTasks()
              return
            }

            const latestTask = toPresentationTask(localModel)
            if (!isOverdueTask(latestTask)) return
            const model: TaskModel = { ...localModel, status: 'DONE', version: localRow.version }
            model.completedAt = localModel.completedAt || new Date().toISOString()
            await updateTaskModel(model, {
              expectedLocalVersion: localRow.version,
              rejectIfNonPendingMutation: true,
              requireActiveResource: true,
            }, scope)
          })
        } catch (error) {
          if (!isCurrentAuthScope(scope)) return
          if (error instanceof LocalConflictError) await loadLocalTasks()
          // Keep scanning so one local persistence failure cannot starve later tasks.
        }
      }
    }
  }

  function updateCurrentSlot(): void {
    const now = new Date()
    const currentMinutes = now.getHours() * 60 + now.getMinutes()
    const currentSlotTime = timeStringFromMinutes(
      Math.floor(currentMinutes / TIMELINE_SLOT_MINUTES) * TIMELINE_SLOT_MINUTES,
    )
    const isToday = selectedDay.value === getTodayDayCode() || selectedDay.value === timelineDateKey(now.toISOString())
    timeSlots.value.forEach((slot) => {
      slot.isCurrent = slot.time === currentSlotTime && isToday
    })
  }

  let lastDayCode = getTodayDayCode()
  let minuteTickTimer: number | null = null
  let minuteIntervalId: number | null = null
  let isDisposed = false

  function syncCurrentNow(options: { recoverOverdue?: boolean } = {}): Date {
    const now = new Date()
    currentNow.value = now
    const currentDayCode = getTodayDayCode()

    // Auto-switch timeline to today if the day rolls over and we were looking at yesterday
    if (currentDayCode !== lastDayCode) {
      if (selectedDay.value === lastDayCode) {
        selectedDay.value = currentDayCode
        rebuildSchedule()
      }
      lastDayCode = currentDayCode
    }

    updateCurrentSlot()
    if (options.recoverOverdue) {
      void recoverOverdueTasks()
    }
    return now
  }

  function scheduleAlignedMinuteTick(): void {
    if (isDisposed || typeof window === 'undefined') return
    if (typeof window.setTimeout === 'function' && typeof window.clearTimeout === 'function') {
      const delayMs = 60_000 - (Date.now() % 60_000) + 50
      minuteTickTimer = window.setTimeout(() => {
        minuteTickTimer = null
        if (isDisposed) return
        syncCurrentNow({ recoverOverdue: true })
        scheduleAlignedMinuteTick()
      }, delayMs)
      return
    }
    if (typeof window.setInterval === 'function') {
      minuteIntervalId = window.setInterval(() => {
        syncCurrentNow({ recoverOverdue: true })
      }, 60_000)
    }
  }

  if (typeof window !== 'undefined') {
    scheduleAlignedMinuteTick()
  }

  async function repository(scope?: AuthScopeSnapshot): Promise<LocalRepository> {
    const resolved = scope ?? captureAuthScope()
    return getLocalRepository(resolved.userId, resolved.serverDeviceId)
  }

  function rebuildSchedule(targetDateKey?: string): void {
    updateCurrentSlot()
    const tasks = allTasks.value
    pendingTasks.value = tasks.filter((task) => isSchedulableTask(task))
    const scheduled = getTasksForTimeline(tasks)

    const activeKey = targetDateKey || (
      /^\d{4}-\d{2}-\d{2}$/.test(selectedDay.value) ? selectedDay.value : undefined
    )
    const candidateTasks = activeKey ? tasks : scheduled

    timeSlots.value = timeSlots.value.map((slot) => {
      const matchedTask = candidateTasks.find((task) => {
        if (!task.scheduledAt || task.status === 'cancelled') return false
        const d = new Date(task.scheduledAt)
        if (Number.isNaN(d.getTime())) return false

        const slotTime = timelineSlotTimeForScheduledAt(task.scheduledAt)
        if (slotTime !== slot.time) return false

        if (activeKey) {
          const month = String(d.getMonth() + 1).padStart(2, '0')
          const dayNum = String(d.getDate()).padStart(2, '0')
          const key = `${d.getFullYear()}-${month}-${dayNum}`
          return key === activeKey
        } else {
          return dayCodeForScheduledAt(task.scheduledAt) === selectedDay.value
        }
      })
      return {
        ...slot,
        task: matchedTask || null,
      }
    })
  }

  function setSelectedDay(day: string, dateKey?: string): void {
    selectedDay.value = dateKey || day
    rebuildSchedule(dateKey || day)
  }

  function resetProjectionState(options: { clearLoading?: boolean } = {}): void {
    loadSeq += 1
    latestLoadPromise = null
    latestLoadScopeKey = ''
    allTasks.value = []
    if (options.clearLoading) isLoading.value = false
    lastError.value = null
    suppressedOverdueFingerprints.clear()
    pendingRejectedOverdueTokens.clear()
    suppressedOverdueScopeKey = ''
    rebuildSchedule()
  }

  watch(() => useAuthStore().loginGeneration, () => {
    resetProjectionState({ clearLoading: true })
  }, { flush: 'sync' })

  async function loadLocalTasks(): Promise<Task[]> {
    const scope = tryCaptureAuthScope()
    if (!scope) return []
    const scopeKey = `${scope.userId}:${scope.serverDeviceId}`
    const seq = ++loadSeq
    const run = (async (): Promise<Task[]> => {
      try {
        const repo = await repository(scope)
        const rows = await repo.list<TaskView>('TASK', { includeDeleted: false })
        if (!isCurrentAuthScope(scope)) return []
        if (seq !== loadSeq) {
          return latestLoadPromise && latestLoadScopeKey === scopeKey && latestLoadSeq === loadSeq
            ? await latestLoadPromise
            : allTasks.value
        }
        const local = rows.flatMap((row) => {
          const model = dtoFromLocal(row.value)
          if (!model) return []
          const status = row.syncStatus === 'conflict' ? 'conflict'
            : row.syncStatus === 'pending' || row.syncStatus === 'error' ? 'pending_update'
            : 'synced'
          return [toPresentationTask(model, status)]
        })
        allTasks.value = local
        lastError.value = null
        rebuildSchedule()
        return local
      } catch (error) {
        if (!isCurrentAuthScope(scope)) return []
        if (seq !== loadSeq) {
          return latestLoadPromise && latestLoadScopeKey === scopeKey && latestLoadSeq === loadSeq
            ? await latestLoadPromise
            : allTasks.value
        }
        if (error instanceof SessionDatabaseFrozenError || error instanceof SyncScopeChangedError) {
          return allTasks.value
        }
        lastError.value = error instanceof Error ? error.message : '任务本地缓存加载失败'
        rebuildSchedule()
        return allTasks.value
      } finally {
        if (seq === loadSeq && latestLoadSeq === seq) {
          latestLoadPromise = null
          latestLoadScopeKey = ''
        }
      }
    })()
    latestLoadSeq = seq
    latestLoadPromise = run
    latestLoadScopeKey = scopeKey
    return run
  }

  async function fetchTasks(): Promise<Task[]> {
    const scope = tryCaptureAuthScope()
    if (!scope) return []
    isLoading.value = true
    lastError.value = null
    try {
      await loadLocalTasks()
      if (!isCurrentAuthScope(scope)) return []
      isLoading.value = false
      await recoverOverdueTasks()
      if (!isCurrentAuthScope(scope)) return []
      useSyncStore().requestBackgroundSync('read')
      return allTasks.value
    } finally {
      if (isCurrentAuthScope(scope)) {
        isLoading.value = false
      }
    }
  }

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'task') return
    const scope = tryCaptureAuthScope()
    if (change.origin === 'reset') {
      resetProjectionState()
      if (scope) void loadLocalTasks()
      return
    }
    if (!scope) return
    if (change.rejectedTaskIds && change.rejectedTaskIds.size > 0) {
      const eventScopeKey = syncOverdueSuppressionScope()
      const ids = [...change.rejectedTaskIds]
      for (const id of ids) {
        pendingRejectedOverdueTokens.set(id, (pendingRejectedOverdueTokens.get(id) ?? 0) + 1)
      }
      void loadLocalTasks().then(() => {
        if (!isCurrentAuthScope(scope)) return
        if (syncOverdueSuppressionScope() === eventScopeKey) {
          for (const id of ids) {
            const rejectedTask = allTasks.value.find((task) => task.id === id)
            if (rejectedTask) suppressedOverdueFingerprints.set(id, overdueFingerprint(rejectedTask))
            const count = pendingRejectedOverdueTokens.get(id) ?? 0
            if (count <= 1) pendingRejectedOverdueTokens.delete(id)
            else pendingRejectedOverdueTokens.set(id, count - 1)
          }
        }
        return recoverOverdueTasks()
      })
      return
    }
    if (change.resourceTypes.has('TASK')) {
      void loadLocalTasks().then(() => {
        if (!isCurrentAuthScope(scope)) return
        return recoverOverdueTasks()
      })
    }
  })

  function replaceInMemory(task: Task): void {
    const index = allTasks.value.findIndex((item) => item.id === task.id)
    if (index >= 0) allTasks.value[index] = task
    else allTasks.value.push(task)
    rebuildSchedule()
  }

  async function persistOffline(
    model: TaskModel,
    mutationType: 'CREATE' | 'UPDATE' | 'DELETE',
    payload: Record<string, unknown>,
    options: TaskWritePreconditions = {},
    scope?: AuthScopeSnapshot,
  ): Promise<Task> {
    const authScope = scope ?? captureAuthScope()
    if (!isCurrentAuthScope(authScope)) {
      throw new Error('登录状态已切换，操作已取消')
    }
    const assertScheduleMutationAllowed = () => {
      if (mutationType === 'DELETE') return
      const current = findTask(model.id)
      const scheduleChanged = !current
        || !isSameScheduledInstant(current.scheduledAt, model.scheduledAt)
        || (current.status === 'cancelled' && model.status !== 'CANCELLED')
      if (scheduleChanged && model.scheduledAt && model.status !== 'CANCELLED' && model.status !== 'DONE') {
        if (!current || !isSameScheduledInstant(current.scheduledAt, model.scheduledAt)) {
          assertScheduledAtIsNotPast(model.scheduledAt)
        }
      }
    }
    assertScheduleMutationAllowed()
    const mutationStatus = mutationType === 'CREATE'
      ? 'pending_create'
      : mutationType === 'UPDATE'
        ? 'pending_update'
        : 'pending_delete'
    const repo = await repository(authScope)
    if (!isCurrentAuthScope(authScope)) {
      throw new Error('登录状态已切换，操作已取消')
    }
    // Revalidate after repository initialization: another projection refresh may
    // have arrived while the local database was opening.
    assertScheduleMutationAllowed()
    const committed = await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: model.id,
      value: taskDto(model),
      version: model.version,
      deletedAt: model.deletedAt,
      ...options,
      mutation: clientMutation(model.id, mutationType, model.version, payload),
    })
    const committedModel = committed.version === model.version
      ? model
      : { ...model, version: committed.version }
    const task = toPresentationTask(committedModel, mutationStatus)
    if (!isCurrentAuthScope(authScope)) return task
    loadSeq += 1
    latestLoadPromise = null
    latestLoadScopeKey = ''
    if (mutationType !== 'DELETE') {
      replaceInMemory(task)
    }
    publishProjectionChange({
      resourceTypes: new Set(['TASK']),
      origin: 'task',
      ...(committedModel.subjectId ? { subjectId: committedModel.subjectId } : {}),
    })
    scheduleSync()
    return task
  }

  async function addTask(input: TaskInput): Promise<string> {
    validateTaskFields({
      title: input.title,
      description: input.description,
      location: input.location,
      sortKey: input.sortKey ?? input.position,
    }, false)
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const rawDueAt = input.dueAt
      const model = toTaskModel({
        ...input,
        dueAt: normalizeDueAtForUserInput(rawDueAt),
      })
      const payload = createPayload(model)
      await persistOffline(model, 'CREATE', payload as unknown as Record<string, unknown>, {}, scope)
      return model.id
    })
  }

  async function updateTaskModel(
    model: TaskModel,
    options: TaskWritePreconditions = {},
    scope?: AuthScopeSnapshot,
  ): Promise<void> {
    const authScope = scope ?? captureAuthScope()
    const payload = updatePayload(model)
    try {
      await persistOffline(model, 'UPDATE', payload as unknown as Record<string, unknown>, options, authScope)
    } catch (error) {
      if (isCurrentAuthScope(authScope)) {
        lastError.value = error instanceof Error ? error.message : '任务本地保存失败'
      }
      throw error
    }
  }

  function findTask(id: string): Task | undefined {
    return allTasks.value.find((task) => task.id === id)
  }

  async function updateTaskStatus(taskId: string, newStatus: TaskPresentationStatus): Promise<void> {
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const current = findTask(taskId)
      if (!current) {
        throw new Error('任务已不存在或已被删除')
      }
      if (newStatus !== 'completed' && isScheduledCompletionLocked(current)) {
        throw new Error('已结束的排期任务不能取消完成状态')
      }
      const model = toTaskModel({ ...current, status: newStatus, scheduledAt: current.scheduledAt })
      model.version = current.version
      await updateTaskModel(model, {}, scope)
    })
  }

  async function scheduleTask(taskId: string, scheduledAt: string, durationMinutes?: number): Promise<void> {
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const current = findTask(taskId)
      if (!current) {
        throw new Error('任务已不存在或已被删除')
      }
      if (isCompletedTask(current) || current.status === 'cancelled' || isScheduledIntervalEnded(current)) {
        throw new Error('已完成或已锁定的任务不能调整排期')
      }
      assertScheduledAtIsNotPast(scheduledAt)
      const nextDuration = durationMinutes === undefined
        ? current.durationMinutes
        : Math.max(MIN_TASK_DURATION_MINUTES, Math.round(durationMinutes))
      const model = toTaskModel({
        ...current,
        scheduledAt,
        durationMinutes: nextDuration,
        status: current.status,
      })
      model.version = current.version
      await updateTaskModel(model, {}, scope)
    })
  }

  async function updateTaskDetails(
    taskId: string,
    changes: {
      title?: string
      description?: string
      dueAt?: string | null
      durationMinutes?: number
      subjectId?: string | null
      location?: string | null
      scheduledAt?: string | null
    },
  ): Promise<void> {
    validateTaskFields({
      title: changes.title,
      description: changes.description,
      location: changes.location,
    }, changes.title !== undefined)
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const current = findTask(taskId)
      if (!current) {
        throw new Error('任务已不存在或已被删除')
      }
      const hasDueAtChange = Object.prototype.hasOwnProperty.call(changes, 'dueAt')
        && !Object.is(changes.dueAt, current.dueAt)
      const hasSubjectChange = Object.prototype.hasOwnProperty.call(changes, 'subjectId')
      const hasLocationChange = Object.prototype.hasOwnProperty.call(changes, 'location')
      const hasScheduledAtChange = Object.prototype.hasOwnProperty.call(changes, 'scheduledAt')
        && !isSameScheduledInstant(changes.scheduledAt, current.scheduledAt)
      const nextDuration = changes.durationMinutes ?? current.durationMinutes
      const hasDurationChange = Object.prototype.hasOwnProperty.call(changes, 'durationMinutes')
        && nextDuration !== current.durationMinutes
      if ((hasScheduledAtChange || (current.scheduledAt && hasDurationChange))
        && (isCompletedTask(current) || current.status === 'cancelled' || isScheduledIntervalEnded(current))) {
        throw new Error('已完成或已锁定的任务不能调整排期')
      }
      if (hasScheduledAtChange && changes.scheduledAt && !isCompletedTask(current) && current.status !== 'cancelled') {
        assertScheduledAtIsNotPast(changes.scheduledAt)
      }
      if (!hasScheduledAtChange && current.scheduledAt && hasDurationChange && !isCompletedTask(current) && current.status !== 'cancelled') {
        if (isScheduledIntervalEnded({ scheduledAt: current.scheduledAt, durationMinutes: nextDuration })) {
          throw new Error('结束时间不能早于当前时间')
        }
      }
      const model = toTaskModel({
        ...current,
        subjectId: hasSubjectChange ? (changes.subjectId ?? '') : current.subjectId,
        title: changes.title ?? current.title,
        description: changes.description ?? current.description,
        dueAt: hasDueAtChange ? normalizeDueAtForUserInput(changes.dueAt) : current.dueAt,
        durationMinutes: nextDuration,
        location: hasLocationChange ? (changes.location ?? '') : current.location,
        scheduledAt: hasScheduledAtChange ? (changes.scheduledAt || undefined) : current.scheduledAt,
        status: current.status,
      })
      model.version = current.version
      await updateTaskModel(model, {}, scope)
    })
  }

  async function unscheduleTask(taskId: string): Promise<void> {
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const current = findTask(taskId)
      if (!current) {
        throw new Error('任务已不存在或已被删除')
      }
      if (!current.scheduledAt) return
      if (isCompletedTask(current)) {
        throw new Error('已完成的排期任务已固定，不能移回待办')
      }
      if (current.status === 'cancelled' || isScheduledIntervalEnded(current)) {
        throw new Error('已结束或已取消的排期任务不能移回待办')
      }
      const model = toTaskModel({
        ...current,
        scheduledAt: undefined,
        status: current.status,
      })
      model.version = current.version
      await updateTaskModel(model, {}, scope)
    })
  }

  async function deleteTask(id: string): Promise<void> {
    const scope = captureAuthScope()
    return withScheduleMutation(async () => {
      if (!isCurrentAuthScope(scope)) {
        throw new Error('登录状态已切换，操作已取消')
      }
      const task = findTask(id)
      if (!task) {
        throw new Error('任务已不存在或已被删除')
      }
      const model = toTaskModel(task)
      model.version = task.version
      model.deletedAt = new Date().toISOString()
      await persistOffline(model, 'DELETE', { id }, {}, scope)
      if (!isCurrentAuthScope(scope)) return
      allTasks.value = allTasks.value.filter((item) => item.id !== id)
      rebuildSchedule()
    })
  }



  const completedCount = computed(() => allTasks.value.filter((task) => isCompletedTask(task)).length)
  const pendingCount = computed(() => pendingTasks.value.length)

  const handleOnline = (): void => {
    if (useAuthStore().isAuthenticated) {
      void fetchTasks()
    }
  }
  const handleFocus = (): void => {
    if (useAuthStore().isAuthenticated) {
      syncCurrentNow({ recoverOverdue: true })
    }
  }
  const handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && useAuthStore().isAuthenticated) {
      syncCurrentNow({ recoverOverdue: true })
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline)
    window.addEventListener('focus', handleFocus)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  onScopeDispose(() => {
    isDisposed = true
    if (typeof window !== 'undefined') {
      if (minuteTickTimer !== null && typeof window.clearTimeout === 'function') {
        window.clearTimeout(minuteTickTimer)
      }
      if (minuteIntervalId !== null && typeof window.clearInterval === 'function') {
        window.clearInterval(minuteIntervalId)
      }
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('focus', handleFocus)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
    minuteTickTimer = null
    minuteIntervalId = null
    unsubscribeProjection()
  })

  return {
    pendingTasks,
    allTasks,
    isLoading,
    lastError,
    timeSlots,
    selectedDay,
    currentNow,
    completedCount,
    pendingCount,
    syncCurrentNow,
    loadLocalTasks,
    fetchTasks,
    recoverOverdueTasks,
    setSelectedDay,
    addTask,
    scheduleTask,
    unscheduleTask,
    deleteTask,
    updateTaskStatus,
    updateTaskDetails,
  }
})
