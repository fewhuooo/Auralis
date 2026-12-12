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

export type ProjectionChangeListener = (change: ProjectionChange) => void | Promise<void>

const listeners = new Set<ProjectionChangeListener>()

export function publishProjectionChange(change: ProjectionChange): void {
  for (const listener of [...listeners]) {
    try {
      const result = listener(change)
      if (result && typeof (result as PromiseLike<void>).then === 'function') {
        void Promise.resolve(result).catch(() => undefined)
      }
    } catch {
      // Isolate listener failures while allowing remaining subscribers to complete.
    }
  }
}

export async function publishProjectionChangeAndWait(change: ProjectionChange): Promise<void> {
  const pending: Promise<void>[] = []
  for (const listener of [...listeners]) {
    try {
      const result = listener(change)
      if (result && typeof (result as PromiseLike<void>).then === 'function') {
        pending.push(Promise.resolve(result))
      }
    } catch {
      // Isolate listener failures while allowing remaining subscribers to complete.
    }
  }
  if (pending.length > 0) {
    await Promise.allSettled(pending)
  }
}

export function subscribeProjectionChange(listener: ProjectionChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
