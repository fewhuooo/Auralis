export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED'

export interface TaskView {
  id?: string
  subjectId?: string | null
  title?: string
  description?: string
  status?: TaskStatus
  scheduledAt?: string
  dueAt?: string
  durationMinutes?: number
  location?: string
  sortKey?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  deletedAt?: string | null
}

export interface TaskListResponse {
  items?: TaskView[]
  nextCursor?: string
  hasMore?: boolean
}

export interface TaskCreateRequest {
  baseVersion: number
  subjectId?: string | null
  title: string
  description?: string
  status?: TaskStatus
  scheduledAt?: string | null
  dueAt?: string | null
  durationMinutes?: number
  location?: string | null
  sortKey?: string
}

export type TaskUpdateRequest = TaskCreateRequest

export interface TaskVersionRequest {
  baseVersion: number
}

export interface TaskQuery {
  cursor?: string
  limit?: number
}
