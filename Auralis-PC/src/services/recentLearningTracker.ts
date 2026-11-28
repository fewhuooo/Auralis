import type { SourceFileModel, SubjectModel } from '@/services/domainMappers'

export interface RecentLearningScope {
  userId: string
  serverDeviceId: string
}

export interface RecentLearningEntry {
  kind: 'file' | 'subject'
  subjectId: string
  sourceId?: string
  openedAt: number
}

export interface ContinueLearningCard {
  key: string
  kind: 'file' | 'subject'
  subjectId: string
  subjectName: string
  subjectIcon: string
  sourceId?: string
  title: string
  fileType?: string
  fileCount?: number
  blockCount?: number
  timestampMs: number
}

const STORAGE_KEY_PREFIX = 'auralis:recent-learning:v1'
const MAX_STORED_ENTRIES = 12
const RECENT_LEARNING_UPDATED_EVENT = 'auralis-recent-learning-updated'

function storageKeyForScope(scope: RecentLearningScope): string {
  return `${STORAGE_KEY_PREFIX}:${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.serverDeviceId)}`
}

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

function entryKey(entry: Pick<RecentLearningEntry, 'kind' | 'subjectId' | 'sourceId'>): string {
  return entry.kind === 'file' ? `file:${entry.sourceId ?? ''}` : `subject:${entry.subjectId}`
}

function parseEntry(raw: unknown): RecentLearningEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const candidate = raw as Record<string, unknown>
  const subjectId = typeof candidate.subjectId === 'string' ? candidate.subjectId.trim() : ''
  const openedAt = typeof candidate.openedAt === 'number' && Number.isFinite(candidate.openedAt)
    ? candidate.openedAt
    : Number.NaN
  if (!subjectId || !Number.isFinite(openedAt)) return null

  if (candidate.kind === 'file') {
    const sourceId = typeof candidate.sourceId === 'string' ? candidate.sourceId.trim() : ''
    if (!sourceId) return null
    return { kind: 'file', subjectId, sourceId, openedAt }
  }
  if (candidate.kind === 'subject') {
    return { kind: 'subject', subjectId, openedAt }
  }
  return null
}

function normalizeEntries(entries: readonly RecentLearningEntry[]): RecentLearningEntry[] {
  const deduped = new Map<string, RecentLearningEntry>()
  for (const entry of entries) {
    const key = entryKey(entry)
    const previous = deduped.get(key)
    if (!previous || entry.openedAt > previous.openedAt) {
      deduped.set(key, entry)
    }
  }
  return [...deduped.values()]
    .sort((left, right) => right.openedAt - left.openedAt)
    .slice(0, MAX_STORED_ENTRIES)
}

function parseTimestampMs(value?: string): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function persistEntry(scope: RecentLearningScope | null, entry: RecentLearningEntry): void {
  if (!scope?.userId || !scope.serverDeviceId || !entry.subjectId) return
  const storage = getStorage()
  if (!storage) return
  const existing = readRecentLearningEntries(scope)
  const next = normalizeEntries([entry, ...existing])
  try {
    storage.setItem(storageKeyForScope(scope), JSON.stringify(next))
  } catch {
    return
  }
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(RECENT_LEARNING_UPDATED_EVENT, {
      detail: { userId: scope.userId, serverDeviceId: scope.serverDeviceId },
    }))
  }
}

/** Reads persisted recent learning visits strictly scoped by userId and serverDeviceId. */
export function readRecentLearningEntries(scope: RecentLearningScope | null): RecentLearningEntry[] {
  if (!scope?.userId || !scope.serverDeviceId) return []
  const storage = getStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(storageKeyForScope(scope))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = parsed
      .map(parseEntry)
      .filter((item): item is RecentLearningEntry => item !== null)
    return normalizeEntries(valid)
  } catch {
    return []
  }
}

/** Records a recent visit to a subject workspace for the current account scope. */
export function recordRecentSubjectVisit(scope: RecentLearningScope | null, subjectId: string): void {
  const normalizedSubjectId = subjectId.trim()
  if (!normalizedSubjectId) return
  persistEntry(scope, {
    kind: 'subject',
    subjectId: normalizedSubjectId,
    openedAt: Date.now(),
  })
}

/** Records a recent file open event inside a subject workspace for the current account scope. */
export function recordRecentFileVisit(scope: RecentLearningScope | null, subjectId: string, sourceId: string): void {
  const normalizedSubjectId = subjectId.trim()
  const normalizedSourceId = sourceId.trim()
  if (!normalizedSubjectId || !normalizedSourceId) return
  persistEntry(scope, {
    kind: 'file',
    subjectId: normalizedSubjectId,
    sourceId: normalizedSourceId,
    openedAt: Date.now(),
  })
}

/** Clears persisted recent learning visits for the specified account and device scope. */
export function clearRecentLearningHistory(scope: RecentLearningScope | null): void {
  if (!scope?.userId || !scope.serverDeviceId) return
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(storageKeyForScope(scope))
  } catch {
    return
  }
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(RECENT_LEARNING_UPDATED_EVENT, {
      detail: { userId: scope.userId, serverDeviceId: scope.serverDeviceId },
    }))
  }
}

/**
 * Resolves live Continue Learning cards from recent visits with fallback to the most
 * recently updated files and subjects so deleted items never appear as stale cards.
 */
export function resolveContinueLearningItems(input: {
  entries: readonly RecentLearningEntry[]
  subjects: readonly SubjectModel[]
  sources: readonly SourceFileModel[]
  limit?: number
}): ContinueLearningCard[] {
  const limit = input.limit ?? 4
  if (limit <= 0) return []

  const subjectMap = new Map(
    input.subjects
      .filter((subject) => !subject.deletedAt)
      .map((subject) => [subject.id, subject]),
  )
  const sourceMap = new Map(
    input.sources
      .filter((source) => !source.deletedAt && subjectMap.has(source.subjectId))
      .map((source) => [source.id, source]),
  )

  const sortedEntries = [...input.entries].sort((left, right) => right.openedAt - left.openedAt)
  const subjectsCoveredByFileEntries = new Set(
    sortedEntries.flatMap((entry) => {
      if (entry.kind !== 'file' || !entry.sourceId) return []
      const source = sourceMap.get(entry.sourceId)
      return source ? [source.subjectId] : []
    }),
  )

  const cards: ContinueLearningCard[] = []
  const seenKeys = new Set<string>()
  const representedSubjects = new Set<string>()

  for (const entry of sortedEntries) {
    if (cards.length >= limit) break
    if (entry.kind === 'file') {
      const source = entry.sourceId ? sourceMap.get(entry.sourceId) : undefined
      const subject = source ? subjectMap.get(source.subjectId) : undefined
      if (!source || !subject) continue
      const key = `file:${source.id}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      representedSubjects.add(subject.id)
      cards.push({
        key,
        kind: 'file',
        subjectId: subject.id,
        subjectName: subject.name,
        subjectIcon: subject.icon,
        sourceId: source.id,
        title: source.name,
        fileType: source.fileType,
        timestampMs: entry.openedAt,
      })
      continue
    }

    const subject = subjectMap.get(entry.subjectId)
    if (!subject || subjectsCoveredByFileEntries.has(subject.id) || representedSubjects.has(subject.id)) {
      continue
    }
    const key = `subject:${subject.id}`
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    representedSubjects.add(subject.id)
    cards.push({
      key,
      kind: 'subject',
      subjectId: subject.id,
      subjectName: subject.name,
      subjectIcon: subject.icon,
      title: subject.name,
      fileCount: subject.fileCount,
      blockCount: subject.blockCount,
      timestampMs: entry.openedAt,
    })
  }

  if (cards.length < limit) {
    const fallbackSources = [...sourceMap.values()].sort((left, right) => {
      const delta = parseTimestampMs(right.updatedAt || right.createdAt) - parseTimestampMs(left.updatedAt || left.createdAt)
      return delta !== 0 ? delta : left.id.localeCompare(right.id)
    })
    for (const source of fallbackSources) {
      if (cards.length >= limit) break
      const key = `file:${source.id}`
      if (seenKeys.has(key)) continue
      const subject = subjectMap.get(source.subjectId)
      if (!subject) continue
      seenKeys.add(key)
      representedSubjects.add(subject.id)
      cards.push({
        key,
        kind: 'file',
        subjectId: subject.id,
        subjectName: subject.name,
        subjectIcon: subject.icon,
        sourceId: source.id,
        title: source.name,
        fileType: source.fileType,
        timestampMs: parseTimestampMs(source.updatedAt || source.createdAt),
      })
    }
  }

  if (cards.length < limit) {
    const fallbackSubjects = [...subjectMap.values()].sort((left, right) => {
      const delta = parseTimestampMs(right.updatedAt || right.createdAt) - parseTimestampMs(left.updatedAt || left.createdAt)
      return delta !== 0 ? delta : left.id.localeCompare(right.id)
    })
    for (const subject of fallbackSubjects) {
      if (cards.length >= limit) break
      if (representedSubjects.has(subject.id)) continue
      const key = `subject:${subject.id}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      representedSubjects.add(subject.id)
      cards.push({
        key,
        kind: 'subject',
        subjectId: subject.id,
        subjectName: subject.name,
        subjectIcon: subject.icon,
        title: subject.name,
        fileCount: subject.fileCount,
        blockCount: subject.blockCount,
        timestampMs: parseTimestampMs(subject.updatedAt || subject.createdAt),
      })
    }
  }

  return cards.slice(0, limit)
}

export const RECENT_LEARNING_EVENT = RECENT_LEARNING_UPDATED_EVENT
