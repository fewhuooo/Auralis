export type ProjectionChangeOrigin = 'sync' | 'knowledge' | 'source' | 'task' | 'note' | 'subject' | 'review' | 'reset'

export type RejectedSubjectCreate = {
  id: string
  name?: string
  code?: string
}

export type ProjectionChange = {
  resourceTypes: ReadonlySet<string>
  suppressSubjectHydration?: boolean
  rejectedTaskIds?: ReadonlySet<string>
  deletedSubjectIds?: ReadonlySet<string>
  rejectedSubjectCreates?: ReadonlyArray<RejectedSubjectCreate>
  subjectId?: string
  origin?: ProjectionChangeOrigin
}

const listeners = new Set<(change: ProjectionChange) => void>()

export function publishProjectionChange(change: ProjectionChange): void {
  for (const listener of listeners) listener(change)
}

export function subscribeProjectionChange(listener: (change: ProjectionChange) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
