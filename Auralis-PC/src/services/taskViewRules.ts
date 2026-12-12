import type { Task } from '@/store/useTaskStore'

export type AssetTaskGroup = 'unassigned' | 'pending' | 'completed'

export interface AssetTaskGroups {
  unassigned: Task[]
  pending: Task[]
  completed: Task[]
}

type TaskStatusFields = Pick<Task, 'status' | 'dueAt' | 'scheduledAt' | 'durationMinutes'>

export function isCompletedTask(task: Pick<Task, 'status'>): boolean {
  return task.status === 'completed'
}

export function taskStatusToPresentation(status: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED', scheduledAt?: string): Task['status'] {
  if (status === 'DONE') return 'completed'
  if (status === 'IN_PROGRESS') return 'learning'
  if (status === 'CANCELLED') return 'cancelled'
  return scheduledAt ? 'scheduled' : 'pending'
}

export function isCompletedScheduledTask(task: TaskStatusFields): boolean {
  return task.status === 'completed' && Boolean(task.scheduledAt)
}

export function isScheduledIntervalEnded(
  task: Pick<Task, 'scheduledAt' | 'durationMinutes'>,
  now = new Date(),
): boolean {
  const scheduledTimestamp = task.scheduledAt ? Date.parse(task.scheduledAt) : Number.NaN
  const durationMinutes = Number(task.durationMinutes)
  const duration = Number.isFinite(durationMinutes) ? Math.max(0, durationMinutes) : 0
  return Boolean(task.scheduledAt)
    && Number.isFinite(scheduledTimestamp)
    && scheduledTimestamp + duration * 60_000 <= now.getTime()
}

export function isScheduledCompletionLocked(task: TaskStatusFields | null | undefined, now = new Date()): boolean {
  if (!task) return false
  return isCompletedTask(task) && isScheduledIntervalEnded(task, now)
}

function isActionableTask(task: TaskStatusFields): boolean {
  return !isCompletedTask(task) && task.status !== 'cancelled'
}

export function isScheduledTaskPast(task: TaskStatusFields, now = new Date()): boolean {
  return isActionableTask(task) && isScheduledIntervalEnded(task, now)
}

export function localDateEndOfDay(value?: string | null): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? '')
  if (!match) return undefined

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(0)
  date.setFullYear(year, month - 1, day)
  date.setHours(23, 59, 59, 999)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined
  return date
}

export function parseDueTimestamp(dueAt?: string | null): number {
  if (!dueAt) return Number.NaN
  const trimmed = dueAt.trim()
  if (!trimmed) return Number.NaN

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) return Number.NaN

  return Date.parse(trimmed)
}

export function isUnscheduledTaskPastDue(task: TaskStatusFields, now = new Date()): boolean {
  const dueTimestamp = task.dueAt ? parseDueTimestamp(task.dueAt) : Number.NaN
  return isActionableTask(task)
    && !task.scheduledAt
    && Number.isFinite(dueTimestamp)
    && dueTimestamp <= now.getTime()
}

export function isScheduledAtInPast(value: string | undefined, now = new Date()): boolean {
  const scheduledTimestamp = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(scheduledTimestamp) && scheduledTimestamp < now.getTime()
}

export function isOverdueTask(task: TaskStatusFields, now = new Date()): boolean {
  return isScheduledTaskPast(task, now) || isUnscheduledTaskPastDue(task, now)
}

export function isSchedulableTask(task: TaskStatusFields): boolean {
  return !isCompletedTask(task)
    && task.status !== 'cancelled'
    && !task.scheduledAt
}

function timestamp(value?: string): number {
  if (!value) return Number.POSITIVE_INFINITY
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY
}

function compareTimestamps(left?: string, right?: string): number {
  const leftTs = timestamp(left)
  const rightTs = timestamp(right)
  if (leftTs === rightTs) return 0
  return leftTs - rightTs
}

function compareTasks(left: Task, right: Task): number {
  const dueDifference = compareTimestamps(left.dueAt, right.dueAt)
  if (dueDifference !== 0) return dueDifference

  const scheduledDifference = compareTimestamps(left.scheduledAt, right.scheduledAt)
  if (scheduledDifference !== 0) return scheduledDifference

  const updatedDifference = compareTimestamps(right.updatedAt, left.updatedAt)
  if (updatedDifference !== 0) return updatedDifference

  const createdDifference = compareTimestamps(left.createdAt, right.createdAt)
  if (createdDifference !== 0) return createdDifference

  return left.id.localeCompare(right.id)
}

export function getTasksForAssetGroups(tasks: Task[]): AssetTaskGroups {
  const groups: AssetTaskGroups = {
    unassigned: [],
    pending: [],
    completed: [],
  }

  for (const task of tasks) {
    if (task.status === 'cancelled') continue

    if (isCompletedTask(task)) {
      groups.completed.push(task)
    } else if (!task.dueAt && !task.scheduledAt) {
      groups.unassigned.push(task)
    } else {
      groups.pending.push(task)
    }
  }

  groups.unassigned.sort(compareTasks)
  groups.pending.sort(compareTasks)
  groups.completed.sort(compareTasks)
  return groups
}

export function comparePendingTasks(
  a: Pick<Task, 'dueAt' | 'durationMinutes' | 'title'>,
  b: Pick<Task, 'dueAt' | 'durationMinutes' | 'title'>
): number {
  // 1. 有 DDL 时间优先
  const hasDueA = Boolean(a.dueAt)
  const hasDueB = Boolean(b.dueAt)
  if (hasDueA !== hasDueB) {
    return hasDueA ? -1 : 1
  }

  // 2. DDL 时间近优先（时间戳升序）
  if (hasDueA && hasDueB && a.dueAt && b.dueAt) {
    const timeA = parseDueTimestamp(a.dueAt)
    const timeB = parseDueTimestamp(b.dueAt)
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeA - timeB
    }
  }

  // 3. 持续时间短优先（时长升序）
  const durA = Number(a.durationMinutes) || 0
  const durB = Number(b.durationMinutes) || 0
  if (durA !== durB) {
    return durA - durB
  }

  // 4. 兜底稳定名称比较
  const nameA = a.title
  const nameB = b.title
  return nameA.localeCompare(nameB)
}
