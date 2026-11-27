import type { components } from './generated/schema.ts'

export type TaskView = components['schemas']['Response']
export type TaskListResponse = components['schemas']['ListResponse']
export type TaskCreateRequest = Omit<components['schemas']['CreateRequest'], 'subjectId' | 'scheduledAt' | 'dueAt' | 'location'> & {
  subjectId?: string | null
  scheduledAt?: string | null
  dueAt?: string | null
  location?: string | null
}
// The server accepts explicit null values to clear an existing subject, schedule,
// deadline, or location. Keep the generated schema untouched and widen only this
// write-side client alias so edits and offline replay can express clears.
export type TaskUpdateRequest = Omit<components['schemas']['UpdateRequest'], 'subjectId' | 'scheduledAt' | 'dueAt' | 'location'> & {
  subjectId?: string | null
  scheduledAt?: string | null
  dueAt?: string | null
  location?: string | null
}
export type TaskVersionRequest = components['schemas']['VersionRequest']

export interface TaskQuery {
  cursor?: string
  limit?: number
}
