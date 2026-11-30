import type {
  LocalEntity,
  LocalMutation,
  LocalMutationStatus,
  LocalSyncStatus,
} from '@/types/api'
import type { KnowledgeBlockView } from '@/api/useKnowledgeApi'
import type { NoteView } from '@/api/useNoteApi'
import {
  createVersionedLocalSchema,
  documentProcessingJobFromRow,
  LOCAL_SCHEMA_VERSION,
  mutationFromRow,
  normalizeDocumentJobCheckpoint,
  resourceFromRow,
  sanitizeDocumentCacheReceipt,
  type DocumentProcessingJobRow,
  type LocalMutationRow,
  type LocalResourceRow,
  type LocalSqlDatabase,
} from '@/services/localSchema'
import type { LocalStorageLike } from '@/types/localStorage'
import { DOCUMENT_JOB_PHASES, type CreateDocumentProcessingJobInput, type DocumentJobPhase, type DocumentJobTransitionOptions, type DocumentProcessingJob } from '@/types/documentProcessing'
import { withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'

export type LocalResourceKey = { resourceType: string; resourceId: string }

export interface LocalWriteOptions {
  version?: number
  baseVersion?: number
  deletedAt?: string | null
  syncStatus?: LocalSyncStatus
}

export interface LocalListOptions {
  includeDeleted?: boolean
}

export interface LocalSnapshotItem<T = unknown> extends LocalResourceKey {
  version: number
  deletedAt: string | null
  value: T
}

export interface LocalCommitInput<T = unknown> extends LocalResourceKey {
  value: T
  version: number
  deletedAt: string | null
  expectedLocalVersion?: number
  rejectIfNonPendingMutation?: boolean
  requireActiveResource?: boolean
  mutation: LocalMutationInput
}

export interface LocalSubjectCascadeResource extends LocalEntity<unknown> {
  resourceType: 'SOURCE' | 'KNOWLEDGE_BLOCK' | 'TASK' | 'RELATION' | 'NOTE'
}

export interface LocalMutationSettlement extends LocalResourceKey {
  clientMutationId: string
  mutationType: LocalMutation['mutationType']
  status: Extract<LocalMutationStatus, 'applied' | 'conflict' | 'error'>
  error?: string
  remoteValue?: unknown
  remoteVersion?: number
}

export interface KnowledgeBlockConflictResolution {
  blockId: string
  clientMutationId: string
  local: KnowledgeBlockView
  remote: KnowledgeBlockView & { id: string; version: number; deletedAt?: string | null }
  retryId?: string
}

export interface NoteConflictResolution {
  noteId: string
  clientMutationId: string
  local: NoteView
  remote: NoteView & { id: string; version: number; deletedAt?: string | null }
  retryId?: string
}

export interface LocalMutationInput extends LocalResourceKey {
  clientMutationId: string
  mutationType: LocalMutation['mutationType']
  baseVersion?: number
  payload: Record<string, unknown>
  createdAt?: string
}

export interface LocalSyncState {
  cursor: string | null
  resetRequired: boolean
  schemaVersion: number
}

export interface LocalRepositoryOptions {
  storage?: LocalStorageLike
  sql?: LocalSqlDatabase
  /** Resolves when the owning database facade has already created the current schema. */
  schemaReady?: Promise<void>
  now?: () => string
  idFactory?: () => string
}

export class LocalConflictError extends Error {
  readonly code = 'LOCAL_VERSION_CONFLICT'
  readonly resource: LocalEntity<unknown> | null
  readonly blockedByMutation: boolean

  constructor(resource: LocalEntity<unknown> | null, message = 'Local version conflict', blockedByMutation = false) {
    super(message)
    this.name = 'LocalConflictError'
    this.resource = resource
    this.blockedByMutation = blockedByMutation
  }
}

export function createMemoryStorage(): LocalStorageLike {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    key: (index) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size
    },
  }
}

function browserStorage(): LocalStorageLike | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined
  return window.localStorage
}

function clone<T>(value: T): T {
  if (value === undefined || value === null) return value
  return JSON.parse(JSON.stringify(value)) as T
}

function encodePart(value: string): string {
  return encodeURIComponent(value).replace(/%/g, '_')
}

function resourceKey(resourceType: string, resourceId: string): string {
  return `${resourceType}\u0000${resourceId}`
}

function isUnresolved(mutation: Pick<LocalMutation, 'status'>): boolean {
  return ['pending', 'inflight', 'conflict', 'error'].includes(mutation.status)
}

function isKnowledgeBlockUpdateConflict(mutation: LocalMutation): boolean {
  return mutation.resourceType === 'KNOWLEDGE_BLOCK' && mutation.mutationType === 'UPDATE'
    && ((mutation.status === 'conflict' && mutation.error === 'RESOURCE_VERSION_CONFLICT')
      || (mutation.status === 'error' && mutation.error === 'RESOURCE_NOT_FOUND'
        && Boolean(asKnowledgeBlockConflictSnapshot(mutation.remoteValue, mutation.resourceId)?.deletedAt)))
}

function canCaptureKnowledgeBlockConflict(mutation: LocalMutation, deletedAt: string | null): boolean {
  return isKnowledgeBlockUpdateConflict(mutation) || Boolean(deletedAt && mutation.resourceType === 'KNOWLEDGE_BLOCK'
    && mutation.mutationType === 'UPDATE' && mutation.status === 'error' && mutation.error === 'RESOURCE_NOT_FOUND')
}

function isNoteUpdateConflict(mutation: LocalMutation): boolean {
  return mutation.resourceType === 'NOTE' && mutation.mutationType === 'UPDATE'
    && ((mutation.status === 'conflict' && mutation.error === 'RESOURCE_VERSION_CONFLICT')
      || (mutation.status === 'error'
        && (mutation.error === 'RESOURCE_VERSION_CONFLICT'
          || ((mutation.error === 'RESOURCE_NOT_FOUND' || mutation.error === 'RESOURCE_DELETED')
            && Boolean(asNoteConflictSnapshot(mutation.remoteValue, mutation.resourceId)?.deletedAt)))))
}

function canCaptureNoteConflict(mutation: LocalMutation, deletedAt: string | null): boolean {
  return isNoteUpdateConflict(mutation) || Boolean(deletedAt && mutation.resourceType === 'NOTE'
    && mutation.mutationType === 'UPDATE' && mutation.status === 'error'
    && (mutation.error === 'RESOURCE_NOT_FOUND' || mutation.error === 'RESOURCE_DELETED'))
}

function conflictSnapshotForResource(
  resourceType: string,
  value: unknown,
  resourceId: string,
): { version: number; deletedAt?: string | null } | null {
  if (resourceType === 'KNOWLEDGE_BLOCK') return asKnowledgeBlockConflictSnapshot(value, resourceId)
  if (resourceType === 'NOTE') return asNoteConflictSnapshot(value, resourceId)
  return null
}

function canCaptureResourceConflict(
  resourceType: string,
  mutation: LocalMutation,
  deletedAt: string | null,
): boolean {
  if (resourceType === 'KNOWLEDGE_BLOCK') return canCaptureKnowledgeBlockConflict(mutation, deletedAt)
  if (resourceType === 'NOTE') return canCaptureNoteConflict(mutation, deletedAt)
  return false
}

function mutationOrder(left: LocalMutation, right: LocalMutation): number {
  return left.createdAt.localeCompare(right.createdAt) || left.clientMutationId.localeCompare(right.clientMutationId)
}

function prepareCrudMutation(mutation: LocalMutation, queue: LocalMutation[], checkedLocalVersion: boolean): LocalMutation {
  const referencedIds = new Set(queue.map((item) => item.payload._localCrudPredecessor))
  const tail = queue.filter((item) => !referencedIds.has(item.clientMutationId))
    .sort((left, right) => Number(right.status === 'pending') - Number(left.status === 'pending')
      || mutationOrder(right, left))[0]
  if (tail?.status === 'pending' && tail.payload._localCrudPredecessor !== undefined
    && (tail.baseVersion === mutation.baseVersion || checkedLocalVersion && tail.baseVersion < mutation.baseVersion)
    && (tail.mutationType === 'CREATE' && mutation.mutationType === 'UPDATE'
      || tail.mutationType === 'UPDATE' && ['UPDATE', 'DELETE'].includes(mutation.mutationType))) {
    if ('baseVersion' in mutation.payload) mutation.payload.baseVersion = tail.baseVersion
    return { ...tail, mutationType: tail.mutationType === 'CREATE' ? 'CREATE' : mutation.mutationType,
      payload: { ...mutation.payload, _localCrudPredecessor: tail.payload._localCrudPredecessor } }
  }
  // Presence marks a request as never claimed. A reference records local commit order, even within one clock tick.
  mutation.payload._localCrudPredecessor = tail?.clientMutationId ?? null
  return mutation
}

function advanceCrudVersion<T>(mutation: LocalMutation, resource: LocalEntity<T>, version: number): void {
  mutation.baseVersion = version
  if ('baseVersion' in mutation.payload) mutation.payload.baseVersion = version
  resource.version = version
  if (resource.value && typeof resource.value === 'object' && 'version' in resource.value) {
    resource.value = { ...resource.value, version }
  }
}

function isOwnReceiptBaseline<T>(current: LocalEntity<T> | null, input: LocalCommitInput<T>, mutation: LocalMutation): current is LocalEntity<T> {
  return current?.syncStatus === 'synced' && current.deletedAt === null && input.expectedLocalVersion === undefined
    && mutation.mutationType !== 'CREATE' && current.version > input.version && input.version === mutation.baseVersion
}

function projectCrudSettlement(
  input: LocalMutationSettlement,
  mutation: LocalMutation,
  unresolved: LocalMutation[],
  current: LocalEntity<unknown> | null,
  nowIso: string,
): { resource: LocalEntity<unknown> | null; successor?: LocalMutation; archiveRejection?: boolean } {
  const statuses = unresolved.map((item) => item.status)
  const syncStatus: LocalSyncStatus = statuses.includes('pending') || statuses.includes('inflight')
    ? 'pending' : statuses.includes('conflict') ? 'conflict' : statuses.includes('error') ? 'error' : 'synced'
  const resource = current && { ...current, syncStatus }
  const version = input.remoteVersion
  const value = input.remoteValue
  if (mutation.resourceType === 'KNOWLEDGE_BLOCK' && mutation.mutationType === 'DELETE'
    && unresolved.length === 0 && current?.deletedAt && current.version === mutation.baseVersion) {
    if (input.status === 'error' && input.error === 'RESOURCE_NOT_FOUND') {
      return { resource: { ...current, syncStatus: 'synced' }, archiveRejection: true }
    }
    if (input.status === 'conflict' && input.error === 'RESOURCE_VERSION_CONFLICT') {
      const remote = asKnowledgeBlockConflictSnapshot(value, mutation.resourceId)
      if (remote && remote.version === version && version > current.version) {
        return { resource: { ...current, value: remote, version, deletedAt: remote.deletedAt ?? null, syncStatus: 'synced' },
          archiveRejection: true }
      }
    }
  }
  const isTaskSettlement = mutation.resourceType === 'TASK' && (input.status === 'conflict' || input.status === 'error')
  const isSubjectCreateSettlement = mutation.resourceType === 'SUBJECT' && mutation.mutationType === 'CREATE'
    && (input.status === 'conflict' || input.status === 'error')
  const isSubjectUpdateRejectionSettlement = mutation.resourceType === 'SUBJECT' && mutation.mutationType === 'UPDATE'
    && input.status === 'error'
  if (isTaskSettlement || isSubjectCreateSettlement || isSubjectUpdateRejectionSettlement) {
    if ((input.status === 'conflict' && input.error === 'RESOURCE_VERSION_CONFLICT')
      || (input.status === 'error' && input.error === 'MUTATION_REJECTED')) {
      const remote = mutation.resourceType === 'SUBJECT'
        ? asSubjectConflictSnapshot(value, mutation.resourceId)
        : asTaskConflictSnapshot(value, mutation.resourceId)
      if (remote && version !== undefined && remote.version === version && version >= (current?.version ?? 0)) {
        if (unresolved.length > 0) return { resource, archiveRejection: true }
        return {
          resource: {
            id: mutation.resourceId,
            resourceType: mutation.resourceType,
            userId: mutation.userId,
            version,
            deletedAt: remote.deletedAt ?? null,
            syncStatus: 'synced',
            value: remote,
          },
          archiveRejection: true,
        }
      }
    }
    if (input.status === 'error' && (input.error === 'RESOURCE_NOT_FOUND' || input.error === 'RESOURCE_DELETED')) {
      if (unresolved.length > 0) return { resource, archiveRejection: true }
      return {
        resource: current ? { ...current, deletedAt: current.deletedAt ?? nowIso, syncStatus: 'synced' } : null,
        archiveRejection: true,
      }
    }
    if (mutation.mutationType === 'CREATE'
      && (input.status === 'error' || (mutation.resourceType === 'SUBJECT' && input.status === 'conflict'))) {
      if (unresolved.length > 0) return { resource, archiveRejection: true }
      return {
        resource: current ? { ...current, deletedAt: current.deletedAt ?? nowIso, syncStatus: 'synced' } : null,
        archiveRejection: true,
      }
    }
    if (unresolved.length > 0) {
      return { resource, archiveRejection: true }
    }
  }
  if (mutation.resourceType === 'NOTE' && (input.status === 'conflict' || input.status === 'error')) {
    if (mutation.mutationType === 'CREATE' && input.status === 'error') {
      if (input.error === 'MUTATION_REJECTED') {
        const remote = asNoteConflictSnapshot(value, typeof (value as { id?: unknown } | null)?.id === 'string'
          ? String((value as { id: string }).id)
          : mutation.resourceId)
        if (remote && version !== undefined && remote.version === version && unresolved.length === 0) {
          return {
            resource: current ? { ...current, deletedAt: current.deletedAt ?? nowIso, syncStatus: 'synced' } : null,
            archiveRejection: true,
          }
        }
      }
      if (input.error === 'RESOURCE_NOT_FOUND' || input.error === 'RESOURCE_DELETED') {
        if (unresolved.length > 0) return { resource, archiveRejection: true }
        return {
          resource: current ? { ...current, deletedAt: current.deletedAt ?? nowIso, syncStatus: 'synced' } : null,
          archiveRejection: true,
        }
      }
    }
    if (input.status === 'error' && (input.error === 'RESOURCE_NOT_FOUND' || input.error === 'RESOURCE_DELETED')) {
      if (unresolved.length === 0) {
        return {
          resource: current ? { ...current, deletedAt: current.deletedAt ?? nowIso, syncStatus: 'synced' } : null,
          archiveRejection: true,
        }
      }
    }
  }
  if (input.status !== 'applied') {
    const settledStatuses = [input.status, ...statuses]
    const settledSyncStatus: LocalSyncStatus = settledStatuses.includes('pending') || settledStatuses.includes('inflight')
      ? 'pending' : settledStatuses.includes('conflict') ? 'conflict' : settledStatuses.includes('error') ? 'error' : 'synced'
    return { resource: current && { ...current, syncStatus: settledSyncStatus } }
  }
  if (version === undefined || !value || typeof value !== 'object'
    || Array.isArray(value) || version < (current?.version ?? 0)) return { resource }

  const deletedAt = 'deletedAt' in value && typeof value.deletedAt === 'string' ? value.deletedAt : null
  if (unresolved.length === 0) {
    if (current?.deletedAt && deletedAt === null && mutation.mutationType !== 'RESTORE') return { resource }
    return { resource: { id: mutation.resourceId, resourceType: mutation.resourceType, userId: mutation.userId,
      version, deletedAt, syncStatus, value } }
  }

  const successor = unresolved.find((item) => item.status === 'pending' && item.mutationType !== 'CREATE'
    && item.payload._localCrudPredecessor === mutation.clientMutationId && item.baseVersion === mutation.baseVersion)
  if (!resource || resource.version !== mutation.baseVersion || !successor) return { resource }
  advanceCrudVersion(successor, resource, version)
  return { resource, successor }
}

export function asKnowledgeBlockConflictSnapshot(
  value: unknown, blockId: string,
): KnowledgeBlockConflictResolution['remote'] | null {
  const block = value as KnowledgeBlockConflictResolution['remote'] | null | undefined
  return block?.id === blockId && typeof block.subjectId === 'string' && typeof block.title === 'string'
    && typeof block.content === 'string' && typeof block.version === 'number' && Number.isSafeInteger(block.version)
    && block.version >= 0 ? { ...block, id: block.id, version: block.version } : null
}

export function asNoteConflictSnapshot(
  value: unknown,
  noteId: string,
): NoteConflictResolution['remote'] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const note = value as NoteConflictResolution['remote']
  return note.id === noteId && typeof note.subjectId === 'string' && typeof note.title === 'string'
    && typeof note.contentMarkdown === 'string' && typeof note.noteKind === 'string'
    && typeof note.version === 'number' && Number.isSafeInteger(note.version) && note.version >= 0
    ? {
      ...note,
      id: note.id,
      version: note.version,
      deletedAt: typeof note.deletedAt === 'string' ? note.deletedAt : undefined,
    }
    : null
}

function projectNoteConflictResolution(
  input: NoteConflictResolution,
  unresolved: LocalMutation[],
  current: LocalEntity<NoteView> | null,
): LocalEntity<NoteView> {
  const selected = unresolved.find((mutation) => mutation.clientMutationId === input.clientMutationId)
  const remote = asNoteConflictSnapshot(input.remote, input.noteId)
  const selectedSnapshot = selected && asNoteConflictSnapshot(selected.remoteValue, input.noteId)
  if (!current || current.deletedAt || !selected || selected.remoteVersion === undefined
    || !remote || remote.version < selected.remoteVersion || remote.version < current.version
    || (remote.deletedAt && (input.retryId || selectedSnapshot?.deletedAt !== remote.deletedAt
      || selectedSnapshot?.version !== remote.version))
    || unresolved.some((mutation) => !isNoteUpdateConflict(mutation))) {
    throw new LocalConflictError(
      current,
      remote?.deletedAt && input.retryId
        ? '云端笔记已删除，无法覆盖保留，请采用云端版本或先复制当前内容后新建笔记。'
        : '笔记状态已变化，请刷新后再处理同步冲突。',
    )
  }
  const value: NoteView = input.retryId ? {
    ...remote,
    title: current.value.title,
    contentMarkdown: current.value.contentMarkdown,
    sourceIngestionRevision: current.value.sourceIngestionRevision,
    updatedAt: current.value.updatedAt,
  } : remote
  return {
    ...current,
    value,
    version: remote.version,
    deletedAt: remote.deletedAt ?? null,
    syncStatus: input.retryId ? 'pending' : 'synced',
  }
}

export function asTaskConflictSnapshot(
  value: unknown,
  taskId: string,
): { id: string; title: string; version: number; deletedAt: string | null; [key: string]: unknown } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const task = value as Record<string, unknown>
  if (task.id !== taskId || typeof task.title !== 'string') return null
  if (typeof task.version !== 'number' || !Number.isSafeInteger(task.version) || task.version < 0) return null
  return {
    ...task,
    id: taskId,
    title: task.title,
    version: task.version,
    deletedAt: typeof task.deletedAt === 'string' ? task.deletedAt : null,
  }
}

export function asSubjectConflictSnapshot(
  value: unknown,
  subjectId: string,
): { id: string; name: string; version: number; deletedAt: string | null; [key: string]: unknown } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const subject = value as Record<string, unknown>
  if (subject.id !== subjectId || typeof subject.name !== 'string') return null
  if (typeof subject.version !== 'number' || !Number.isSafeInteger(subject.version) || subject.version < 0) return null
  return {
    ...subject,
    id: subjectId,
    name: subject.name,
    version: subject.version,
    deletedAt: typeof subject.deletedAt === 'string' ? subject.deletedAt : null,
  }
}

function projectKnowledgeBlockConflictResolution(
  input: KnowledgeBlockConflictResolution, unresolved: LocalMutation[], current: LocalEntity<KnowledgeBlockView> | null,
): LocalEntity<KnowledgeBlockView> {
  const selected = unresolved.find((mutation) => mutation.clientMutationId === input.clientMutationId)
  const remote = asKnowledgeBlockConflictSnapshot(input.remote, input.blockId)
  const selectedSnapshot = selected && asKnowledgeBlockConflictSnapshot(selected.remoteValue, input.blockId)
  if (!current || current.deletedAt || !selected || selected.remoteVersion === undefined
    || !remote || remote.version < selected.remoteVersion || remote.version < current.version
    || (remote.deletedAt && (input.retryId || selectedSnapshot?.deletedAt !== remote.deletedAt
      || selectedSnapshot?.version !== remote.version))
    || JSON.stringify(current.value) !== JSON.stringify(input.local)
    || unresolved.some((mutation) => !isKnowledgeBlockUpdateConflict(mutation))) {
    throw new LocalConflictError(current, '知识块状态已变化，请刷新后再处理同步冲突。')
  }
  const value = input.retryId ? {
    ...remote, title: current.value.title, content: current.value.content,
    colorOverride: current.value.colorOverride, updatedAt: current.value.updatedAt,
  } : remote
  return { ...current, value, version: remote.version, deletedAt: remote.deletedAt ?? null,
    syncStatus: input.retryId ? 'pending' : 'synced' }
}

interface StoredBrowserState {
  resources: Array<LocalEntity<unknown>>
  mutations: LocalMutation[]
  sync: LocalSyncState
}

const DEFAULT_SYNC_STATE: LocalSyncState = {
  cursor: null,
  resetRequired: false,
  schemaVersion: LOCAL_SCHEMA_VERSION,
}

export class LocalRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly storage: LocalStorageLike
  private readonly sql?: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private readonly idFactory: () => string
  private readonly namespace: string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: LocalRepositoryOptions = {}) {
    if (!userId.trim()) throw new Error('LocalRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('LocalRepository requires a serverDeviceId')
    if (options.sql && options.storage) {
      throw new Error('LocalRepository accepts either sql or storage, not both')
    }
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.storage = options.storage ?? browserStorage() ?? createMemoryStorage()
    this.now = options.now ?? (() => new Date().toISOString())
    this.idFactory = options.idFactory ?? (() => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
    this.namespace = `auralis:v2:${encodePart(userId)}:${encodePart(serverDeviceId)}`
  }

  private async ensureSql(): Promise<void> {
    if (!this.sql) return
    if (!this.sqlReady) {
      this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql)
    }
    await this.sqlReady
  }

  private stateKey(): string {
    return `${this.namespace}:state`
  }

  private readBrowserState(): StoredBrowserState {
    const raw = this.storage.getItem(this.stateKey())
    if (!raw) {
      return { resources: [], mutations: [], sync: { ...DEFAULT_SYNC_STATE } }
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredBrowserState>
      return {
        resources: Array.isArray(parsed.resources) ? parsed.resources : [],
        mutations: Array.isArray(parsed.mutations) ? parsed.mutations : [],
        sync: { ...DEFAULT_SYNC_STATE, ...(parsed.sync ?? {}) },
      }
    } catch {
      return { resources: [], mutations: [], sync: { ...DEFAULT_SYNC_STATE } }
    }
  }

  private writeBrowserState(state: StoredBrowserState): void {
    this.storage.setItem(this.stateKey(), JSON.stringify(state))
  }

  private withBrowserStateLock<T>(operation: () => Promise<T> | T): Promise<T> {
    // The browser fallback stores one whole repository state; every read-modify-write requires the same cross-tab lock.
    if (typeof window === 'undefined') return Promise.resolve().then(operation)
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    if (!locks) {
      return Promise.reject(Object.assign(
        new Error('Browser local storage writes require the Web Locks API'),
        { code: 'LOCAL_STORAGE_LOCK_UNAVAILABLE' },
      ))
    }
    return locks.request(`${this.namespace}:repository-state`, { mode: 'exclusive' }, async () => operation())
  }

  private async readSql<T>(resourceType: string, resourceId: string): Promise<LocalEntity<T> | null> {
    await this.ensureSql()
    const rows = await this.sql!.select<LocalResourceRow>(
      `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
       FROM local_resource_records
       WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
      [this.userId, resourceType, resourceId],
    )
    return rows[0] ? resourceFromRow<T>(rows[0]) : null
  }

  private async runSqlTransaction<T>(operation: (transaction: LocalSqlDatabase) => Promise<T>): Promise<T> {
    await this.ensureSql()
    const database = this.sql!
    if (database.transaction) return database.transaction(operation)
    await database.execute('BEGIN IMMEDIATE')
    try {
      const result = await operation(database)
      await database.execute('COMMIT')
      return result
    } catch (error) {
      await database.execute('ROLLBACK')
      throw error
    }
  }

  private mutationFromInput(input: LocalMutationInput): LocalMutation {
    return {
      clientMutationId: input.clientMutationId || this.idFactory(),
      userId: this.userId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      mutationType: input.mutationType,
      baseVersion: input.baseVersion ?? 0,
      payload: clone(input.payload),
      createdAt: input.createdAt ?? this.now(),
      status: 'pending',
    }
  }

  async read<T>(resourceType: string, resourceId: string): Promise<LocalEntity<T> | null> {
    if (this.sql) return this.readSql<T>(resourceType, resourceId)
    const state = this.readBrowserState()
    const found = state.resources.find(
      (item) => item.userId === this.userId && item.resourceType === resourceType && item.id === resourceId,
    )
    return found ? clone(found) as LocalEntity<T> : null
  }

  async list<T = unknown>(resourceType?: string, options: LocalListOptions = {}): Promise<LocalEntity<T>[]> {
    const includeDeleted = options.includeDeleted ?? true
    if (this.sql) {
      await this.ensureSql()
      const clauses = ['user_id = $1']
      const params: unknown[] = [this.userId]
      if (resourceType) {
        clauses.push(`resource_type = $${params.length + 1}`)
        params.push(resourceType)
      }
      if (!includeDeleted) clauses.push('deleted_at IS NULL')
      const rows = await this.sql.select<LocalResourceRow>(
        `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
         FROM local_resource_records WHERE ${clauses.join(' AND ')}
         ORDER BY resource_type ASC, resource_id ASC`,
        params,
      )
      return rows.map((row) => resourceFromRow<T>(row))
    }
    const state = this.readBrowserState()
    return state.resources
      .filter((item) => item.userId === this.userId)
      .filter((item) => !resourceType || item.resourceType === resourceType)
      .filter((item) => includeDeleted || item.deletedAt === null)
      .map((item) => clone(item) as LocalEntity<T>)
  }

  private assertBaseVersion(
    existing: LocalEntity<unknown> | null,
    baseVersion: number | undefined,
    resourceType: string,
    resourceId: string,
  ): void {
    if (baseVersion === undefined) return
    const currentVersion = existing?.version ?? 0
    if (baseVersion !== currentVersion) {
      throw new LocalConflictError(
        existing,
        `${resourceType}/${resourceId} expected baseVersion ${baseVersion}, current version is ${currentVersion}`,
      )
    }
  }

  async upsert<T>(
    resourceType: string,
    resourceId: string,
    value: T,
    options: LocalWriteOptions = {},
  ): Promise<LocalEntity<T>> {
    if (resourceType === 'SOURCE') {
      return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () =>
        this.upsertUnlocked(resourceType, resourceId, value, options))
    }
    return this.upsertUnlocked(resourceType, resourceId, value, options)
  }

  async upsertFromSync<T>(
    resourceType: string,
    resourceId: string,
    value: T,
    options: { version: number; deletedAt: string | null; syncStatus: 'synced' },
  ): Promise<boolean> {
    if (resourceType === 'SOURCE') {
      return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () =>
        this.upsertFromSyncInternal(resourceType, resourceId, value, options))
    }
    return this.upsertFromSyncInternal(resourceType, resourceId, value, options)
  }

  /**
   * Applies a set of server-committed resource values as one local commit.
   * Existing unresolved local mutations fence the whole batch so a remote
   * response cannot overwrite a newer offline projection.
   */
  async upsertSyncedBatch<T>(items: readonly LocalSnapshotItem<T>[]): Promise<boolean> {
    if (items.length === 0) return true
    const keys = items.map((item) => resourceKey(item.resourceType, item.resourceId))
    if (new Set(keys).size !== keys.length) throw new Error('Synced batch contains duplicate resources')

    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const resourcePredicates = items.map((_, index) =>
          `(resource_type = $${index * 2 + 2} AND resource_id = $${index * 2 + 3})`)
        const unresolved = await database.select<Pick<LocalMutationRow, 'resource_type' | 'resource_id'>>(
          `SELECT resource_type, resource_id FROM local_mutations
           WHERE user_id = $1 AND status IN ('pending', 'inflight', 'conflict', 'error')
             AND (${resourcePredicates.join(' OR ')})`,
          [this.userId, ...items.flatMap((item) => [item.resourceType, item.resourceId])],
        )
        if (unresolved.length > 0) return false

        const currentRows = await database.select<Pick<LocalResourceRow, 'resource_type' | 'resource_id' | 'version' | 'deleted_at'>>(
          `SELECT resource_type, resource_id, version, deleted_at FROM local_resource_records
           WHERE user_id = $1 AND (${resourcePredicates.join(' OR ')})`,
          [this.userId, ...items.flatMap((item) => [item.resourceType, item.resourceId])]
        )
        const currentMap = new Map(currentRows.map(row => [resourceKey(row.resource_type, row.resource_id), row]))

        for (const item of items) {
          const current = currentMap.get(resourceKey(item.resourceType, item.resourceId))
          const staleVersion = current !== undefined && item.version < current.version
          const wouldClearTombstone = current !== undefined && current.deleted_at !== null && item.deletedAt === null
          const accept = !staleVersion && !wouldClearTombstone
          if (!accept) continue

          await database.execute(
            `INSERT INTO local_resource_records
              (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
             VALUES ($1, $2, $3, $4, $5, 'synced', $6)
             ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
              version = excluded.version,
              deleted_at = excluded.deleted_at,
              sync_status = excluded.sync_status,
              payload = excluded.payload`,
            [this.userId, item.resourceType, item.resourceId, item.version, item.deletedAt, JSON.stringify(item.value)],
          )
        }
        return true
      })
    }

    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const keysToWrite = new Set(keys)
      if (state.mutations.some((mutation) => mutation.userId === this.userId
        && ['pending', 'inflight', 'conflict', 'error'].includes(mutation.status)
        && keysToWrite.has(resourceKey(mutation.resourceType, mutation.resourceId)))) {
        return false
      }

      for (const item of items) {
        const index = state.resources.findIndex((resource) => resource.userId === this.userId
          && resource.resourceType === item.resourceType && resource.id === item.resourceId)
        const current = index >= 0 ? state.resources[index] : undefined

        const staleVersion = current !== undefined && item.version < current.version
        const wouldClearTombstone = current !== undefined && current.deletedAt !== null && item.deletedAt === null
        const accept = !staleVersion && !wouldClearTombstone
        if (!accept) continue

        const entity: LocalEntity<T> = {
          id: item.resourceId,
          resourceType: item.resourceType,
          userId: this.userId,
          version: item.version,
          deletedAt: item.deletedAt,
          syncStatus: 'synced',
          value: clone(item.value),
        }
        if (index >= 0) state.resources[index] = entity as LocalEntity<unknown>
        else state.resources.push(entity as LocalEntity<unknown>)
      }
      this.writeBrowserState(state)
      return true
    })
  }

  private async upsertFromSyncInternal<T>(
    resourceType: string,
    resourceId: string,
    value: T,
    options: { version: number; deletedAt: string | null; syncStatus: 'synced' },
  ): Promise<boolean> {
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const unresolved = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, in_flight_at, remote_payload, remote_version
           FROM local_mutations
           WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
             AND status IN ('pending', 'inflight', 'conflict', 'error')`,
          [this.userId, resourceType, resourceId],
        )
        if (unresolved.length > 0) {
          const remote = conflictSnapshotForResource(resourceType, value, resourceId)
          if (!remote || remote.version !== options.version) return false
          const conflicts = unresolved.map(mutationFromRow).filter((mutation) =>
            canCaptureResourceConflict(resourceType, mutation, options.deletedAt))
          const newer = conflicts.filter((mutation) => remote.version > (mutation.remoteVersion ?? -1))
          for (const mutation of newer) {
            await database.execute(
              `UPDATE local_mutations SET remote_payload = $1, remote_version = $2
               WHERE user_id = $3 AND client_mutation_id = $4`,
              [JSON.stringify({ ...remote, deletedAt: options.deletedAt }), remote.version, this.userId, mutation.clientMutationId],
            )
          }
          return newer.length > 0
        }
        if (resourceType === 'KNOWLEDGE_BLOCK') {
          const rows = await database.select<{ version: number }>(
            `SELECT version FROM local_resource_records WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
            [this.userId, resourceType, resourceId],
          )
          if (rows[0] && rows[0].version > options.version) return false
        }
        await database.execute(
          `INSERT INTO local_resource_records
            (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
            version = excluded.version, deleted_at = excluded.deleted_at,
            sync_status = excluded.sync_status, payload = excluded.payload`,
          [this.userId, resourceType, resourceId, options.version, options.deletedAt, options.syncStatus, JSON.stringify(value)],
        )
        return true
      })
    }

    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const unresolved = state.mutations.filter((item) => item.userId === this.userId && item.resourceType === resourceType
        && item.resourceId === resourceId && isUnresolved(item))
      if (unresolved.length > 0) {
        const remote = conflictSnapshotForResource(resourceType, value, resourceId)
        if (!remote || remote.version !== options.version) return false
        const newer = unresolved.filter((mutation) =>
          canCaptureResourceConflict(resourceType, mutation, options.deletedAt) && remote.version > (mutation.remoteVersion ?? -1))
        if (newer.length === 0) return false
        for (const mutation of newer) {
          mutation.remoteVersion = remote.version
          mutation.remoteValue = { ...remote, deletedAt: options.deletedAt }
        }
        this.writeBrowserState(state)
        return true
      }
      const entity: LocalEntity<T> = {
        id: resourceId,
        resourceType,
        userId: this.userId,
        version: options.version,
        deletedAt: options.deletedAt,
        syncStatus: options.syncStatus,
        value: clone(value),
      }
      const index = state.resources.findIndex((item) => item.userId === this.userId && item.resourceType === resourceType && item.id === resourceId)
      if (resourceType === 'KNOWLEDGE_BLOCK' && index >= 0 && state.resources[index].version > options.version) return false
      if (index >= 0) state.resources[index] = entity as LocalEntity<unknown>
      else state.resources.push(entity as LocalEntity<unknown>)
      this.writeBrowserState(state)
      return true
    })
  }

  /** Caller must hold the owner-scoped lifecycle lock for SOURCE writes. */
  async upsertUnlocked<T>(
    resourceType: string,
    resourceId: string,
    value: T,
    options: LocalWriteOptions = {},
  ): Promise<LocalEntity<T>> {
    if (!this.sql) {
      return this.withBrowserStateLock(() => {
        const state = this.readBrowserState()
        const existing = state.resources.find((item) => item.userId === this.userId
          && item.resourceType === resourceType && item.id === resourceId) ?? null
        this.assertBaseVersion(existing, options.baseVersion, resourceType, resourceId)
        const entity: LocalEntity<T> = {
          id: resourceId,
          resourceType,
          userId: this.userId,
          version: options.version ?? existing?.version ?? 0,
          deletedAt: options.deletedAt === undefined ? existing?.deletedAt ?? null : options.deletedAt,
          syncStatus: options.syncStatus ?? existing?.syncStatus ?? 'synced',
          value: clone(value),
        }
        const index = state.resources.findIndex((item) => item.userId === this.userId
          && item.resourceType === resourceType && item.id === resourceId)
        if (index >= 0) state.resources[index] = entity as LocalEntity<unknown>
        else state.resources.push(entity as LocalEntity<unknown>)
        this.writeBrowserState(state)
        return clone(entity)
      })
    }

    const existing = await this.read<unknown>(resourceType, resourceId)
    this.assertBaseVersion(existing, options.baseVersion, resourceType, resourceId)
    const entity: LocalEntity<T> = {
      id: resourceId,
      resourceType,
      userId: this.userId,
      version: options.version ?? existing?.version ?? 0,
      deletedAt: options.deletedAt === undefined ? existing?.deletedAt ?? null : options.deletedAt,
      syncStatus: options.syncStatus ?? existing?.syncStatus ?? 'synced',
      value: clone(value),
    }

    if (this.sql) {
      await this.ensureSql()
      await this.sql.execute(
        `INSERT INTO local_resource_records
          (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
          version = excluded.version,
          deleted_at = excluded.deleted_at,
          sync_status = excluded.sync_status,
          payload = excluded.payload`,
        [this.userId, resourceType, resourceId, entity.version, entity.deletedAt, entity.syncStatus, JSON.stringify(entity.value)],
      )
      return entity
    }
    throw new Error('Browser repository write branch should be handled before SQL preparation')
  }

  async tombstone<T = unknown>(
    resourceType: string,
    resourceId: string,
    options: Omit<LocalWriteOptions, 'deletedAt'> & { deletedAt?: string } = {},
  ): Promise<LocalEntity<T>> {
    const existing = await this.read<T>(resourceType, resourceId)
    if (!existing) throw new Error(`Cannot tombstone missing ${resourceType}/${resourceId}`)
    return this.upsert(resourceType, resourceId, existing.value, {
      ...options,
      deletedAt: options.deletedAt ?? this.now(),
      syncStatus: options.syncStatus ?? 'pending',
    })
  }

  /**
   * Locally hides every projection owned by a deleted Subject and discards
   * child outbox entries.  The Subject mutation remains the only server
   * mutation; server-side cascade tombstones are authoritative for peers.
   */
  async tombstoneSubjectChildren(subjectId: string, deletedAt = this.now()): Promise<LocalSubjectCascadeResource[]> {
    if (!subjectId.trim()) throw new Error('SUBJECT_ID_REQUIRED')
    const directChildTypes = new Set(['SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE'])
    const endpointKey = (resourceType: string, resourceId: string): string => `${resourceType}\u0000${resourceId}`
    const ownedSubjectId = (value: unknown): string | null => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      const record = value as Record<string, unknown>
      if (typeof record.subjectId === 'string') return record.subjectId
      if (typeof record.subject_id === 'string') return record.subject_id
      return null
    }
    const relationTouchesEndpoints = (value: unknown, endpoints: ReadonlySet<string>): boolean => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const record = value as Record<string, unknown>
      const sourceType = record.sourceType ?? record.source_type
      const sourceId = record.sourceId ?? record.source_id
      const targetType = record.targetType ?? record.target_type
      const targetId = record.targetId ?? record.target_id
      const sourceMatched = typeof sourceType === 'string' && typeof sourceId === 'string'
        && endpoints.has(endpointKey(sourceType, sourceId))
      const targetMatched = typeof targetType === 'string' && typeof targetId === 'string'
        && endpoints.has(endpointKey(targetType, targetId))
      return sourceMatched || targetMatched
    }
    const selectImpactedEntities = <T extends LocalEntity<unknown>>(entities: T[]): T[] => {
      const directChildren = entities.filter((entity) =>
        directChildTypes.has(entity.resourceType) && ownedSubjectId(entity.value) === subjectId)
      const deletedEndpoints = new Set<string>([endpointKey('SUBJECT', subjectId)])
      for (const child of directChildren) {
        deletedEndpoints.add(endpointKey(child.resourceType, child.id))
      }
      const relations = entities.filter((entity) =>
        entity.resourceType === 'RELATION' && relationTouchesEndpoints(entity.value, deletedEndpoints))
      return [...directChildren, ...relations]
    }

    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records
           WHERE user_id = $1 AND resource_type IN ('SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'RELATION', 'NOTE')`,
          [this.userId],
        )
        const impacted = selectImpactedEntities(rows.map(resourceFromRow)).map((entity) => ({
          ...entity,
          resourceType: entity.resourceType as LocalSubjectCascadeResource['resourceType'],
        }))
        for (const entity of impacted) {
          await database.execute(
            `UPDATE local_resource_records SET deleted_at = $1, sync_status = 'synced'
             WHERE user_id = $2 AND resource_type = $3 AND resource_id = $4`,
            [deletedAt, this.userId, entity.resourceType, entity.id],
          )
          await database.execute(
            `DELETE FROM local_mutations WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
            [this.userId, entity.resourceType, entity.id],
          )
        }
        return impacted
      })
    }

    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const matched = selectImpactedEntities(
        state.resources.filter((entity) => entity.userId === this.userId),
      )
      // Preserve the prior marker in the returned value before mutating state
      // so the coordinator can distinguish first fence from idempotent replay.
      const impacted: LocalSubjectCascadeResource[] = matched.map((entity) => ({
        ...clone(entity),
        resourceType: entity.resourceType as LocalSubjectCascadeResource['resourceType'],
      }))
      const impactedKeys = new Set(matched.map((entity) => endpointKey(entity.resourceType, entity.id)))
      for (const entity of matched) {
        entity.deletedAt = deletedAt
        entity.syncStatus = 'synced'
      }
      state.mutations = state.mutations.filter((mutation) => !(mutation.userId === this.userId
        && impactedKeys.has(endpointKey(mutation.resourceType, mutation.resourceId))))
      this.writeBrowserState(state)
      return impacted
    })
  }

  async commitMutation<T>(input: LocalCommitInput<T>): Promise<LocalEntity<T>> {
    if (input.resourceType === 'SOURCE') {
      return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () =>
        this.commitMutationInternal(input))
    }
    return this.commitMutationInternal(input)
  }

  /** Caller must already hold the owner-scoped lifecycle lock. */
  async commitMutationUnlocked<T>(input: LocalCommitInput<T>): Promise<LocalEntity<T>> {
    return this.commitMutationInternal(input)
  }

  private async commitMutationInternal<T>(input: LocalCommitInput<T>): Promise<LocalEntity<T>> {
    const mutation = this.mutationFromInput(input.mutation)
    if (mutation.resourceType !== input.resourceType || mutation.resourceId !== input.resourceId) {
      throw new Error('Local mutation must target the committed resource')
    }

    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        if (input.rejectIfNonPendingMutation) {
          const blocked = await database.select<LocalMutationRow>(
            `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                    payload, status, created_at, error, in_flight_at, remote_payload, remote_version
             FROM local_mutations
             WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
               AND status IN ('inflight', 'conflict', 'error')`,
            [this.userId, input.resourceType, input.resourceId],
          )
          if (blocked.length > 0) {
            throw new LocalConflictError(null, `${input.resourceType}/${input.resourceId} has a non-pending local mutation`, true)
          }
        }
        const rows = mutation.mutationType !== 'CREATE' || input.expectedLocalVersion !== undefined || input.requireActiveResource
          ? await database.select<LocalResourceRow>(
              `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
               FROM local_resource_records WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
              [this.userId, input.resourceType, input.resourceId],
            ) : []
        const row = rows[0]
        const existing = row ? resourceFromRow<T>(row) : null
        if (input.expectedLocalVersion !== undefined || input.requireActiveResource) {
          if (!existing) throw new LocalConflictError(null, `${input.resourceType}/${input.resourceId} no longer exists locally`)
          if (input.requireActiveResource && existing.deletedAt !== null) {
            throw new LocalConflictError(existing, `${input.resourceType}/${input.resourceId} is deleted`)
          }
          if (input.expectedLocalVersion !== undefined) {
            this.assertBaseVersion(existing, input.expectedLocalVersion, input.resourceType, input.resourceId)
          }
          if ((mutation.resourceType === 'KNOWLEDGE_BLOCK' || mutation.resourceType === 'NOTE')
            && mutation.mutationType === 'UPDATE' && existing.syncStatus === 'conflict') {
            throw new LocalConflictError(existing, mutation.resourceType === 'NOTE' ? '请先处理此笔记的同步冲突。' : '请先处理此知识块的同步冲突。', true)
          }
        }

        const entity: LocalEntity<T> = {
          id: input.resourceId,
          resourceType: input.resourceType,
          userId: this.userId,
          version: input.version,
          deletedAt: input.deletedAt,
          syncStatus: 'pending',
          value: clone(input.value),
        }
        if (row && isOwnReceiptBaseline(existing, input, mutation)) {
          // An edit captured before ACK may wait for this write boundary. Only a matching local receipt can supply its baseline.
          const receipts = await database.select<Record<string, unknown>>(
            `SELECT client_mutation_id FROM local_mutations
             WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3 AND status = 'applied' AND error IS NULL
               AND mutation_type IN ('CREATE', 'UPDATE', 'DELETE', 'RESTORE') AND base_version = $4
               AND remote_version = $5 AND remote_payload = $6 LIMIT 1`,
            [this.userId, input.resourceType, input.resourceId, mutation.baseVersion, existing.version, row.payload],
          )
          if (receipts.length > 0) advanceCrudVersion(mutation, entity, existing.version)
        }
        await database.execute(
          `INSERT INTO local_resource_records
            (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
             version = excluded.version, deleted_at = excluded.deleted_at,
             sync_status = excluded.sync_status, payload = excluded.payload`,
          [this.userId, entity.resourceType, entity.id, entity.version, entity.deletedAt, entity.syncStatus, JSON.stringify(entity.value)],
        )
        await this.enqueueSqlMutation(database, mutation, input.expectedLocalVersion === mutation.baseVersion)
        return clone(entity)
      })
    }

    return this.withBrowserStateLock(() => {
    const state = this.readBrowserState()
    const resourceIndex = state.resources.findIndex(
      (item) => item.userId === this.userId && item.resourceType === input.resourceType && item.id === input.resourceId,
    )
    const existing = resourceIndex >= 0 ? state.resources[resourceIndex] as LocalEntity<T> : null
    if (input.expectedLocalVersion !== undefined || input.requireActiveResource) {
      if (!existing) throw new LocalConflictError(null, `${input.resourceType}/${input.resourceId} no longer exists locally`)
      if (input.requireActiveResource && existing.deletedAt !== null) {
        throw new LocalConflictError(existing, `${input.resourceType}/${input.resourceId} is deleted`)
      }
      if (input.expectedLocalVersion !== undefined) {
        this.assertBaseVersion(existing, input.expectedLocalVersion, input.resourceType, input.resourceId)
      }
      if ((mutation.resourceType === 'KNOWLEDGE_BLOCK' || mutation.resourceType === 'NOTE')
        && mutation.mutationType === 'UPDATE' && existing.syncStatus === 'conflict') {
        throw new LocalConflictError(existing, mutation.resourceType === 'NOTE' ? '请先处理此笔记的同步冲突。' : '请先处理此知识块的同步冲突。', true)
      }
    }
    if (input.rejectIfNonPendingMutation && state.mutations.some((item) => item.userId === this.userId
      && item.resourceType === input.resourceType && item.resourceId === input.resourceId
      && ['inflight', 'conflict', 'error'].includes(item.status))) {
      throw new LocalConflictError(null, `${input.resourceType}/${input.resourceId} has a non-pending local mutation`, true)
    }
    const entity: LocalEntity<T> = {
      id: input.resourceId,
      resourceType: input.resourceType,
      userId: this.userId,
      version: input.version,
      deletedAt: input.deletedAt,
      syncStatus: 'pending',
      value: clone(input.value),
    }
    if (isOwnReceiptBaseline(existing, input, mutation) && state.mutations.some((item) => item.userId === this.userId
      && item.resourceType === input.resourceType && item.resourceId === input.resourceId
      && item.status === 'applied' && !item.error && item.baseVersion === mutation.baseVersion
      && item.remoteVersion === existing.version && JSON.stringify(item.remoteValue) === JSON.stringify(existing.value))) {
      advanceCrudVersion(mutation, entity, existing.version)
    }
    if (resourceIndex >= 0) state.resources[resourceIndex] = entity as LocalEntity<unknown>
    else state.resources.push(entity as LocalEntity<unknown>)
    this.enqueueBrowserMutation(state, mutation, input.expectedLocalVersion === mutation.baseVersion)
    this.writeBrowserState(state)
    return clone(entity)
    })
  }

  async enqueueMutation(input: LocalMutationInput): Promise<LocalMutation> {
    const mutation = this.mutationFromInput(input)
    if (this.sql) {
      return this.runSqlTransaction((database) => this.enqueueSqlMutation(database, mutation))
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const queued = this.enqueueBrowserMutation(state, mutation)
      this.writeBrowserState(state)
      return clone(queued)
    })
  }

  private async enqueueSqlMutation(database: LocalSqlDatabase, mutation: LocalMutation, checkedLocalVersion = false): Promise<LocalMutation> {
    const rows = await database.select<LocalMutationRow>(
      `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
              payload, status, created_at, error, remote_payload, remote_version
       FROM local_mutations WHERE user_id = $1 AND (client_mutation_id = $2 OR
         (resource_type = $3 AND resource_id = $4 AND status IN ('pending', 'inflight')))`,
      [this.userId, mutation.clientMutationId, mutation.resourceType, mutation.resourceId],
    )
    const existing = rows.find((row) => row.client_mutation_id === mutation.clientMutationId)
    if (existing) return mutationFromRow(existing)
    const queued = prepareCrudMutation(mutation, rows.map(mutationFromRow), checkedLocalVersion)
    await database.execute(
      `INSERT INTO local_mutations
        (client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version, payload, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
       ON CONFLICT (user_id, client_mutation_id) DO UPDATE SET
         mutation_type = excluded.mutation_type, payload = excluded.payload`,
      [queued.clientMutationId, this.userId, queued.resourceType, queued.resourceId, queued.mutationType,
        queued.baseVersion, JSON.stringify(queued.payload), queued.createdAt],
    )
    return queued
  }

  private enqueueBrowserMutation(state: StoredBrowserState, mutation: LocalMutation, checkedLocalVersion = false): LocalMutation {
    const existing = state.mutations.find((item) => item.userId === this.userId
      && item.clientMutationId === mutation.clientMutationId)
    if (existing) return existing
    const queued = prepareCrudMutation(mutation, state.mutations.filter(
      (item) => item.userId === this.userId && item.resourceType === mutation.resourceType && item.resourceId === mutation.resourceId
        && (item.status === 'pending' || item.status === 'inflight'),
    ), checkedLocalVersion)
    const index = state.mutations.findIndex((item) => item.userId === this.userId && item.clientMutationId === queued.clientMutationId)
    if (index < 0) {
      state.mutations.push(queued)
      return queued
    }
    state.mutations[index] = queued
    return queued
  }

  async listPending(resourceType?: string): Promise<LocalMutation[]> {
    if (this.sql) {
      await this.ensureSql()
      const params: unknown[] = [this.userId]
      const typeClause = resourceType ? ` AND resource_type = $2` : ''
      if (resourceType) params.push(resourceType)
      const rows = await this.sql.select<LocalMutationRow>(
        `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type,
                base_version, payload, status, created_at, error
         FROM local_mutations
         WHERE user_id = $1 AND status = 'pending'${typeClause}
         ORDER BY created_at ASC`,
        params,
      )
      return rows.map(mutationFromRow)
    }
    const state = this.readBrowserState()
    return state.mutations
      .filter((item) => item.userId === this.userId && item.status === 'pending')
      .filter((item) => !resourceType || item.resourceType === resourceType)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map(clone)
  }

  async listUnresolved(resourceType?: string): Promise<LocalMutation[]> {
    if (this.sql) {
      await this.ensureSql()
      const params: unknown[] = [this.userId]
      const typeClause = resourceType ? ` AND resource_type = $2` : ''
      if (resourceType) params.push(resourceType)
      const rows = await this.sql.select<LocalMutationRow>(
        `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type,
                base_version, payload, status, created_at, error, remote_payload, remote_version
         FROM local_mutations
          WHERE user_id = $1 AND status IN ('pending', 'inflight', 'conflict', 'error')${typeClause}
         ORDER BY created_at ASC`,
        params,
      )
      return rows.map(mutationFromRow)
    }
    const state = this.readBrowserState()
    return state.mutations
      .filter((item) => item.userId === this.userId && ['pending', 'inflight', 'conflict', 'error'].includes(item.status))
      .filter((item) => !resourceType || item.resourceType === resourceType)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map(clone)
  }

  async markApplied(
    clientMutationId: string,
    status: LocalMutationStatus = 'applied',
    error?: string,
  ): Promise<LocalMutation | null> {
    if (this.sql) {
      await this.ensureSql()
      const rows = await this.sql.select<LocalMutationRow>(
        `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type,
                base_version, payload, status, created_at, error
         FROM local_mutations WHERE client_mutation_id = $1 AND user_id = $2`,
        [clientMutationId, this.userId],
      )
      if (!rows[0]) return null
      await this.sql.execute(
        'UPDATE local_mutations SET status = $1, error = $2 WHERE client_mutation_id = $3 AND user_id = $4',
        [status, error ?? null, clientMutationId, this.userId],
      )
      return {
        ...mutationFromRow(rows[0]),
        status,
        ...(error ? { error } : {}),
      }
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const mutation = state.mutations.find(
        (item) => item.clientMutationId === clientMutationId && item.userId === this.userId,
      )
      if (!mutation) return null
      mutation.status = status
      if (error) mutation.error = error
      else delete mutation.error
      this.writeBrowserState(state)
      return clone(mutation)
    })
  }

  async claimPending(limit: number): Promise<LocalMutation[]> {
    const boundedLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const selectClaimable = (mutations: LocalMutation[]) => {
      const ready = mutations.filter((item) => item.status === 'pending' || item.status === 'inflight')
      const activeIds = new Set(ready.map((item) => item.clientMutationId))
      const heads = new Map<string, LocalMutation>()
      for (const mutation of ready.sort(mutationOrder)) {
        const predecessor = mutation.payload._localCrudPredecessor
        if (typeof predecessor === 'string' && activeIds.has(predecessor)) continue
        const key = `${mutation.resourceType}\u0000${mutation.resourceId}`
        const head = heads.get(key)
        if (!head || head.status === 'pending' && mutation.status === 'inflight') heads.set(key, mutation)
      }
      const claimed = [...heads.values()].sort(mutationOrder).slice(0, boundedLimit)
      for (const mutation of claimed) {
        delete mutation.payload._localCrudPredecessor
      }
      return claimed
    }
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, in_flight_at, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND status IN ('pending', 'inflight', 'conflict', 'error')
           ORDER BY created_at ASC, client_mutation_id ASC`,
          [this.userId],
        )
        const claimed = selectClaimable(rows.map(mutationFromRow))
        const claimedAt = this.now()
        for (const mutation of claimed) {
          await database.execute(
            `UPDATE local_mutations SET status = 'inflight', in_flight_at = $1, payload = $2
              WHERE user_id = $3 AND client_mutation_id = $4 AND status IN ('pending', 'inflight')`,
            [claimedAt, JSON.stringify(mutation.payload), this.userId, mutation.clientMutationId],
          )
        }
        return claimed.map((mutation) => ({ ...mutation, status: 'inflight' as const }))
      })
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const claimed = selectClaimable(state.mutations.filter((item) => item.userId === this.userId))
      for (const mutation of claimed) mutation.status = 'inflight'
      if (claimed.length > 0) this.writeBrowserState(state)
      return claimed.map(clone)
    })
  }

  async releaseInflight(clientMutationIds: string[]): Promise<void> {
    if (clientMutationIds.length === 0) return
    if (this.sql) {
      await this.runSqlTransaction(async (database) => {
        for (const clientMutationId of clientMutationIds) {
          await database.execute(
            `UPDATE local_mutations SET status = 'pending', in_flight_at = NULL
             WHERE user_id = $1 AND client_mutation_id = $2 AND status = 'inflight'`,
            [this.userId, clientMutationId],
          )
        }
      })
      return
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const ids = new Set(clientMutationIds)
      for (const mutation of state.mutations) {
        if (mutation.userId === this.userId && ids.has(mutation.clientMutationId) && mutation.status === 'inflight') mutation.status = 'pending'
      }
      this.writeBrowserState(state)
    })
  }

  async settleMutation(input: LocalMutationSettlement): Promise<boolean> {
    if (input.resourceType === 'SOURCE') {
      return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () => this.settleCrudMutation(input))
    }
    return this.settleCrudMutation(input)
  }

  private async settleCrudMutation(input: LocalMutationSettlement): Promise<boolean> {
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
             AND status IN ('pending', 'inflight', 'conflict', 'error')`,
          [this.userId, input.resourceType, input.resourceId],
        )
        const unresolved = rows.map(mutationFromRow)
        const mutation = unresolved.find((item) => item.clientMutationId === input.clientMutationId)
        if (mutation?.status !== 'inflight' || mutation.mutationType !== input.mutationType) return false
        const resources = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
          [this.userId, input.resourceType, input.resourceId],
        )
        const { resource, successor, archiveRejection } = projectCrudSettlement(input, mutation,
          unresolved.filter((item) => item !== mutation), resources[0] ? resourceFromRow(resources[0]) : null, this.now())
        await database.execute(
          `UPDATE local_mutations SET status = $1, error = $2, in_flight_at = NULL,
             remote_payload = $3, remote_version = $4
           WHERE user_id = $5 AND client_mutation_id = $6`,
          [archiveRejection ? 'rejected' : input.status, input.error ?? null,
            input.remoteValue === undefined ? null : JSON.stringify(input.remoteValue), input.remoteVersion ?? null,
            this.userId, input.clientMutationId],
        )
        if (successor) {
          await database.execute(
            `UPDATE local_mutations SET base_version = $1, payload = $2
             WHERE user_id = $3 AND client_mutation_id = $4`,
            [successor.baseVersion, JSON.stringify(successor.payload), this.userId, successor.clientMutationId],
          )
        }
        if (resource) {
          await database.execute(
            `INSERT INTO local_resource_records (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
               version = excluded.version, deleted_at = excluded.deleted_at,
               sync_status = excluded.sync_status, payload = excluded.payload`,
            [this.userId, resource.resourceType, resource.id, resource.version, resource.deletedAt,
              resource.syncStatus, JSON.stringify(resource.value)],
          )
        }
        return true
      })
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const unresolved = state.mutations.filter((item) => item.userId === this.userId
        && item.resourceType === input.resourceType && item.resourceId === input.resourceId && isUnresolved(item))
      const mutation = unresolved.find((item) => item.clientMutationId === input.clientMutationId)
      if (mutation?.status !== 'inflight' || mutation.mutationType !== input.mutationType) return false
      const resourceIndex = state.resources.findIndex((item) => item.userId === this.userId
        && item.resourceType === input.resourceType && item.id === input.resourceId)
      const { resource, archiveRejection } = projectCrudSettlement(input, mutation,
        unresolved.filter((item) => item !== mutation), state.resources[resourceIndex] ?? null, this.now())
      mutation.status = archiveRejection ? 'rejected' : input.status
      if (input.error) mutation.error = input.error
      else delete mutation.error
      if (input.remoteValue === undefined) delete mutation.remoteValue
      else mutation.remoteValue = clone(input.remoteValue)
      if (input.remoteVersion === undefined) delete mutation.remoteVersion
      else mutation.remoteVersion = input.remoteVersion
      if (resource) {
        if (resourceIndex >= 0) state.resources[resourceIndex] = resource
        else state.resources.push(resource)
      }
      this.writeBrowserState(state)
      return true
    })
  }

  async resolveKnowledgeBlockConflict(input: KnowledgeBlockConflictResolution): Promise<void> {
    const makeRetry = (value: KnowledgeBlockView): LocalMutation | null => input.retryId ? this.mutationFromInput({
      clientMutationId: input.retryId, resourceType: 'KNOWLEDGE_BLOCK', resourceId: input.blockId,
      mutationType: 'UPDATE', baseVersion: input.remote.version,
      payload: { baseVersion: input.remote.version, subjectId: value.subjectId, sourceId: value.sourceId,
        title: value.title, content: value.content, colorOverride: value.colorOverride },
    }) : null
    if (this.sql) {
      await this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
             AND status IN ('pending', 'inflight', 'conflict', 'error')`,
          [this.userId, input.blockId],
        )
        const resources = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2`,
          [this.userId, input.blockId],
        )
        const resource = projectKnowledgeBlockConflictResolution(input, rows.map(mutationFromRow),
          resources[0] ? resourceFromRow<KnowledgeBlockView>(resources[0]) : null)
        await database.execute(
          `UPDATE local_resource_records SET version = $1, sync_status = $2, payload = $3, deleted_at = $4
           WHERE user_id = $5 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $6`,
          [resource.version, resource.syncStatus, JSON.stringify(resource.value), resource.deletedAt, this.userId, input.blockId],
        )
        await database.execute(
          `UPDATE local_mutations SET status = 'rejected'
           WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
             AND status IN ('conflict', 'error')`,
          [this.userId, input.blockId],
        )
        const retry = makeRetry(resource.value)
        if (retry) await this.enqueueSqlMutation(database, retry)
      })
      return
    }
    await this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const unresolved = state.mutations.filter((mutation) => mutation.userId === this.userId
        && mutation.resourceType === 'KNOWLEDGE_BLOCK' && mutation.resourceId === input.blockId && isUnresolved(mutation))
      const index = state.resources.findIndex((resource) => resource.userId === this.userId
        && resource.resourceType === 'KNOWLEDGE_BLOCK' && resource.id === input.blockId)
      const current = state.resources[index] as LocalEntity<KnowledgeBlockView> | undefined
      const resource = projectKnowledgeBlockConflictResolution(input, unresolved, current ?? null)
      state.resources[index] = resource
      for (const mutation of unresolved) mutation.status = 'rejected'
      const retry = makeRetry(resource.value)
      if (retry) this.enqueueBrowserMutation(state, retry)
      this.writeBrowserState(state)
    })
  }

  async resolveNoteConflict(input: NoteConflictResolution): Promise<LocalEntity<NoteView>> {
    const makeRetry = (value: NoteView): LocalMutation | null => input.retryId ? this.mutationFromInput({
      clientMutationId: input.retryId,
      resourceType: 'NOTE',
      resourceId: input.noteId,
      mutationType: 'UPDATE',
      baseVersion: input.remote.version,
      payload: {
        baseVersion: input.remote.version,
        subjectId: value.subjectId,
        sourceId: value.sourceId,
        noteKind: value.noteKind,
        title: value.title,
        contentMarkdown: value.contentMarkdown,
        sourceIngestionRevision: value.sourceIngestionRevision,
      },
    }) : null
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND resource_type = 'NOTE' AND resource_id = $2
             AND status IN ('pending', 'inflight', 'conflict', 'error')`,
          [this.userId, input.noteId],
        )
        const resources = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1 AND resource_type = 'NOTE' AND resource_id = $2`,
          [this.userId, input.noteId],
        )
        const resource = projectNoteConflictResolution(input, rows.map(mutationFromRow),
          resources[0] ? resourceFromRow<NoteView>(resources[0]) : null)
        await database.execute(
          `UPDATE local_resource_records SET version = $1, sync_status = $2, payload = $3, deleted_at = $4
           WHERE user_id = $5 AND resource_type = 'NOTE' AND resource_id = $6`,
          [resource.version, resource.syncStatus, JSON.stringify(resource.value), resource.deletedAt, this.userId, input.noteId],
        )
        await database.execute(
          `UPDATE local_mutations SET status = 'rejected'
           WHERE user_id = $1 AND resource_type = 'NOTE' AND resource_id = $2
             AND status IN ('conflict', 'error')`,
          [this.userId, input.noteId],
        )
        const retry = makeRetry(resource.value)
        if (retry) await this.enqueueSqlMutation(database, retry)
        return clone(resource)
      })
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const unresolved = state.mutations.filter((mutation) => mutation.userId === this.userId
        && mutation.resourceType === 'NOTE' && mutation.resourceId === input.noteId && isUnresolved(mutation))
      const index = state.resources.findIndex((resource) => resource.userId === this.userId
        && resource.resourceType === 'NOTE' && resource.id === input.noteId)
      const current = state.resources[index] as LocalEntity<NoteView> | undefined
      const resource = projectNoteConflictResolution(input, unresolved, current ?? null)
      state.resources[index] = resource
      for (const mutation of unresolved) mutation.status = 'rejected'
      const retry = makeRetry(resource.value)
      if (retry) this.enqueueBrowserMutation(state, retry)
      this.writeBrowserState(state)
      return clone(resource)
    })
  }

  /**
   * Resolves a rejected Subject DELETE by restoring the server's current
   * projection and marking the rejected mutation as auditable/applied. The
   * row is no longer an unresolved local fence, so the next snapshot/pull can
   * repopulate children without the hydration tombstone loop.
   */
  async resolveRejectedSubjectDelete(input: {
    clientMutationId: string
    remoteValue?: unknown
    remoteVersion?: number
  }): Promise<boolean> {
    if (!input.clientMutationId.trim()) throw new Error('MUTATION_ID_REQUIRED')
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, in_flight_at, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND client_mutation_id = $2`,
          [this.userId, input.clientMutationId],
        )
        const mutation = rows[0] ? mutationFromRow(rows[0]) : null
        if (!mutation || mutation.resourceType !== 'SUBJECT' || mutation.mutationType !== 'DELETE'
          || (mutation.status !== 'conflict' && mutation.status !== 'error')) return false
        const newerWrites = await database.select<Record<string, unknown>>(
          `SELECT client_mutation_id FROM local_mutations WHERE user_id = $1 AND resource_type = 'SUBJECT'
             AND resource_id = $2 AND client_mutation_id <> $3 AND status IN ('pending', 'inflight', 'conflict', 'error') LIMIT 1`,
          [this.userId, mutation.resourceId, input.clientMutationId],
        )
        if (newerWrites.length > 0) return false
        const current = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1 AND resource_type = 'SUBJECT' AND resource_id = $2`,
          [this.userId, mutation.resourceId],
        )
        if (current[0] && current[0].version > (input.remoteVersion ?? mutation.baseVersion)) return false
        let restoredValue = input.remoteValue ?? (current[0] ? resourceFromRow(current[0]).value : { id: mutation.resourceId })
        if (!restoredValue || typeof restoredValue !== 'object' || Array.isArray(restoredValue)) restoredValue = { id: mutation.resourceId }
        await database.execute(
          `INSERT INTO local_resource_records
             (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
           VALUES ($1, 'SUBJECT', $2, $3, NULL, 'synced', $4)
           ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
             version = excluded.version, deleted_at = NULL, sync_status = 'synced', payload = excluded.payload`,
          [this.userId, mutation.resourceId, input.remoteVersion ?? current[0]?.version ?? mutation.baseVersion, JSON.stringify(restoredValue)],
        )
        await database.execute(
          `UPDATE local_mutations SET status = 'applied', error = $1, in_flight_at = NULL,
             remote_payload = $2, remote_version = $3
           WHERE user_id = $4 AND client_mutation_id = $5`,
          ['SUBJECT_DELETE_REJECTED_RESTORED', JSON.stringify(restoredValue), input.remoteVersion ?? null, this.userId, input.clientMutationId],
        )
        // Keep the reset request in the same SQL transaction as restoring the
        // parent and resolving its fence. A crash or failed snapshot must
        // leave the next sync cycle on the authoritative snapshot path.
        await database.execute(
          `INSERT INTO sync_metadata (user_id, device_id, cursor, reset_required, schema_version)
           VALUES ($1, $2, NULL, 1, $3)
           ON CONFLICT (user_id, device_id) DO UPDATE SET
             reset_required = 1, schema_version = excluded.schema_version`,
          [this.userId, this.serverDeviceId, LOCAL_SCHEMA_VERSION],
        )
        return true
      })
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const mutation = state.mutations.find((item) => item.userId === this.userId && item.clientMutationId === input.clientMutationId)
      if (!mutation || mutation.resourceType !== 'SUBJECT' || mutation.mutationType !== 'DELETE'
        || (mutation.status !== 'conflict' && mutation.status !== 'error')
        || state.mutations.some((item) => item.userId === this.userId && item.resourceType === 'SUBJECT'
          && item.resourceId === mutation.resourceId && item !== mutation && isUnresolved(item))) return false
      const resource = state.resources.find((item) => item.userId === this.userId && item.resourceType === 'SUBJECT' && item.id === mutation.resourceId)
      if (resource && resource.version > (input.remoteVersion ?? mutation.baseVersion)) return false
      const restoredValue = input.remoteValue && typeof input.remoteValue === 'object' && !Array.isArray(input.remoteValue)
        ? clone(input.remoteValue) : clone(resource?.value ?? { id: mutation.resourceId })
      if (resource) {
        resource.value = restoredValue
        resource.version = input.remoteVersion ?? resource.version
        resource.deletedAt = null
        resource.syncStatus = 'synced'
      } else {
        state.resources.push({ id: mutation.resourceId, resourceType: 'SUBJECT', userId: this.userId,
          version: input.remoteVersion ?? mutation.baseVersion, deletedAt: null, syncStatus: 'synced', value: restoredValue })
      }
      mutation.status = 'applied'
      mutation.error = 'SUBJECT_DELETE_REJECTED_RESTORED'
      mutation.remoteValue = restoredValue
      mutation.remoteVersion = input.remoteVersion
      state.sync = { ...state.sync, resetRequired: true }
      this.writeBrowserState(state)
      return true
    })
  }

  async resolveRejectedTaskMutation(input: {
    clientMutationId: string
    error?: string
    snapshotTask?: LocalSnapshotItem | null
  }): Promise<boolean> {
    return this.resolveRejectedEntityMutation({
      resourceType: 'TASK',
      allowedMutationTypes: new Set(['UPDATE', 'DELETE']),
      clientMutationId: input.clientMutationId,
      error: input.error,
      snapshotItem: input.snapshotTask,
    })
  }

  async resolveRejectedSubjectMutation(input: {
    clientMutationId: string
    error?: string
    snapshotSubject?: LocalSnapshotItem | null
  }): Promise<boolean> {
    return this.resolveRejectedEntityMutation({
      resourceType: 'SUBJECT',
      allowedMutationTypes: new Set(['UPDATE']),
      clientMutationId: input.clientMutationId,
      error: input.error,
      snapshotItem: input.snapshotSubject,
    })
  }

  private async resolveRejectedEntityMutation(input: {
    resourceType: 'TASK' | 'SUBJECT'
    allowedMutationTypes: ReadonlySet<LocalMutation['mutationType']>
    clientMutationId: string
    error?: string
    snapshotItem?: LocalSnapshotItem | null
  }): Promise<boolean> {
    if (!input.clientMutationId.trim()) throw new Error('MUTATION_ID_REQUIRED')
    if (this.sql) {
      return this.runSqlTransaction(async (database) => {
        const rows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, in_flight_at, remote_payload, remote_version
           FROM local_mutations WHERE user_id = $1 AND client_mutation_id = $2`,
          [this.userId, input.clientMutationId],
        )
        const mutation = rows[0] ? mutationFromRow(rows[0]) : null
        if (!mutation || mutation.resourceType !== input.resourceType
          || !input.allowedMutationTypes.has(mutation.mutationType)
          || (mutation.status !== 'inflight' && mutation.status !== 'conflict' && mutation.status !== 'error')) return false
        const otherUnresolvedRows = await database.select<{ status: string }>(
          `SELECT status FROM local_mutations WHERE user_id = $1 AND resource_type = $2
             AND resource_id = $3 AND client_mutation_id <> $4 AND status IN ('pending', 'inflight', 'conflict', 'error')`,
          [this.userId, input.resourceType, mutation.resourceId, input.clientMutationId],
        )
        const nextError = input.error ?? mutation.error ?? null
        if (otherUnresolvedRows.length > 0) {
          const otherStatuses = otherUnresolvedRows.map((row) => row.status)
          const nextSyncStatus: LocalSyncStatus = otherStatuses.includes('pending') || otherStatuses.includes('inflight')
            ? 'pending'
            : otherStatuses.includes('conflict')
              ? 'conflict'
              : 'error'
          await database.execute(
            `UPDATE local_resource_records SET sync_status = $1
             WHERE user_id = $2 AND resource_type = $3 AND resource_id = $4`,
            [nextSyncStatus, this.userId, input.resourceType, mutation.resourceId],
          )
          await database.execute(
            `UPDATE local_mutations SET status = 'rejected', error = $1, in_flight_at = NULL,
               remote_payload = $2, remote_version = $3
             WHERE user_id = $4 AND client_mutation_id = $5`,
            [nextError, input.snapshotItem ? JSON.stringify(input.snapshotItem.value) : null,
              input.snapshotItem ? input.snapshotItem.version : null, this.userId, input.clientMutationId],
          )
          return true
        }
        const currentRows = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
          [this.userId, input.resourceType, mutation.resourceId],
        )
        const current = currentRows[0] ? resourceFromRow(currentRows[0]) : null
        if (input.snapshotItem) {
          if (input.snapshotItem.resourceType !== input.resourceType || input.snapshotItem.resourceId !== mutation.resourceId) return false
          if (current && current.version > input.snapshotItem.version) return false
          await database.execute(
            `INSERT INTO local_resource_records
               (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
             VALUES ($1, $2, $3, $4, $5, 'synced', $6)
             ON CONFLICT (user_id, resource_type, resource_id) DO UPDATE SET
               version = excluded.version, deleted_at = excluded.deleted_at,
               sync_status = 'synced', payload = excluded.payload`,
            [this.userId, input.resourceType, mutation.resourceId, input.snapshotItem.version,
              input.snapshotItem.deletedAt, JSON.stringify(input.snapshotItem.value)],
          )
        } else if (current) {
          await database.execute(
            `UPDATE local_resource_records SET deleted_at = $1, sync_status = 'synced'
             WHERE user_id = $2 AND resource_type = $3 AND resource_id = $4`,
            [current.deletedAt ?? this.now(), this.userId, input.resourceType, mutation.resourceId],
          )
        }
        await database.execute(
          `UPDATE local_mutations SET status = 'rejected', error = $1, in_flight_at = NULL,
             remote_payload = $2, remote_version = $3
           WHERE user_id = $4 AND client_mutation_id = $5`,
          [nextError, input.snapshotItem ? JSON.stringify(input.snapshotItem.value) : null,
            input.snapshotItem ? input.snapshotItem.version : null, this.userId, input.clientMutationId],
        )
        return true
      })
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const mutation = state.mutations.find((item) => item.userId === this.userId && item.clientMutationId === input.clientMutationId)
      if (!mutation || mutation.resourceType !== input.resourceType
        || !input.allowedMutationTypes.has(mutation.mutationType)
        || (mutation.status !== 'inflight' && mutation.status !== 'conflict' && mutation.status !== 'error')) return false
      const otherUnresolved = state.mutations.filter((item) => item.userId === this.userId && item.resourceType === input.resourceType
        && item.resourceId === mutation.resourceId && item !== mutation && isUnresolved(item))
      const resource = state.resources.find((item) => item.userId === this.userId && item.resourceType === input.resourceType && item.id === mutation.resourceId)
      const nextError = input.error ?? mutation.error
      if (otherUnresolved.length > 0) {
        const otherStatuses = otherUnresolved.map((item) => item.status)
        if (resource) {
          resource.syncStatus = otherStatuses.includes('pending') || otherStatuses.includes('inflight')
            ? 'pending'
            : otherStatuses.includes('conflict')
              ? 'conflict'
              : 'error'
        }
        if (input.snapshotItem) {
          mutation.remoteValue = clone(input.snapshotItem.value)
          mutation.remoteVersion = input.snapshotItem.version
        }
        if (nextError) mutation.error = nextError
        else delete mutation.error
        mutation.status = 'rejected'
        this.writeBrowserState(state)
        return true
      }
      if (input.snapshotItem) {
        if (input.snapshotItem.resourceType !== input.resourceType || input.snapshotItem.resourceId !== mutation.resourceId) return false
        if (resource && resource.version > input.snapshotItem.version) return false
        const snapshotValue = clone(input.snapshotItem.value)
        if (resource) {
          resource.value = snapshotValue
          resource.version = input.snapshotItem.version
          resource.deletedAt = input.snapshotItem.deletedAt
          resource.syncStatus = 'synced'
        } else {
          state.resources.push({
            id: mutation.resourceId,
            resourceType: input.resourceType,
            userId: this.userId,
            version: input.snapshotItem.version,
            deletedAt: input.snapshotItem.deletedAt,
            syncStatus: 'synced',
            value: snapshotValue,
          })
        }
        mutation.remoteValue = snapshotValue
        mutation.remoteVersion = input.snapshotItem.version
      } else if (resource) {
        resource.deletedAt = resource.deletedAt ?? this.now()
        resource.syncStatus = 'synced'
      }
      if (nextError) mutation.error = nextError
      else delete mutation.error
      mutation.status = 'rejected'
      this.writeBrowserState(state)
      return true
    })
  }

  async getSyncState(): Promise<LocalSyncState> {
    if (this.sql) {
      await this.ensureSql()
      const rows = await this.sql.select<Record<string, unknown>>(
        `SELECT cursor, reset_required, schema_version FROM sync_metadata
         WHERE user_id = $1 AND device_id = $2`,
        [this.userId, this.serverDeviceId],
      )
      const row = rows[0]
      return row
        ? { cursor: row.cursor == null ? null : String(row.cursor), resetRequired: Boolean(row.reset_required), schemaVersion: Number(row.schema_version ?? 2) }
        : { ...DEFAULT_SYNC_STATE }
    }
    return clone(this.readBrowserState().sync)
  }

  async saveCursor(cursor: string | null, resetRequired = false): Promise<LocalSyncState> {
    const state: LocalSyncState = { cursor, resetRequired, schemaVersion: LOCAL_SCHEMA_VERSION }
    if (this.sql) {
      await this.ensureSql()
      await this.sql.execute(
        `INSERT INTO sync_metadata (user_id, device_id, cursor, reset_required, schema_version)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, device_id) DO UPDATE SET
           cursor = excluded.cursor,
           reset_required = excluded.reset_required,
           schema_version = excluded.schema_version`,
        [this.userId, this.serverDeviceId, cursor, resetRequired ? 1 : 0, LOCAL_SCHEMA_VERSION],
      )
      return state
    }
    return this.withBrowserStateLock(() => {
      const browserState = this.readBrowserState()
      browserState.sync = state
      this.writeBrowserState(browserState)
      return clone(state)
    })
  }

  async replaceSnapshotPreservingPending(snapshot: LocalSnapshotItem[]): Promise<void> {
    if (this.sql) {
      await this.runSqlTransaction(async (database) => {
        const mutationRows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type,
                  base_version, payload, status, created_at, error
           FROM local_mutations
           WHERE user_id = $1 AND status IN ('pending', 'inflight', 'conflict', 'error')
           ORDER BY created_at ASC`,
          [this.userId],
        )
        const pending = mutationRows.map(mutationFromRow)
        const pendingKeys = new Set(pending.map((item) => resourceKey(item.resourceType, item.resourceId)))

        const currentRows = await database.select<LocalResourceRow>(
          `SELECT resource_id, resource_type, user_id, version, deleted_at, sync_status, payload
           FROM local_resource_records WHERE user_id = $1`,
          [this.userId],
        )
        const preserved = currentRows.map((row) => resourceFromRow(row))
          .filter((item) => pendingKeys.has(resourceKey(item.resourceType, item.id)))
        const replacement = [
          ...snapshot
            .filter((item) => !pendingKeys.has(resourceKey(item.resourceType, item.resourceId)))
            .map((item) => ({
              resourceType: item.resourceType,
              resourceId: item.resourceId,
              version: item.version,
              deletedAt: item.deletedAt,
              syncStatus: 'synced' as const,
              value: item.value,
            })),
          ...preserved.map((item) => ({
            resourceType: item.resourceType,
            resourceId: item.id,
            version: item.version,
            deletedAt: item.deletedAt,
            syncStatus: item.syncStatus,
            value: item.value,
          })),
        ]

        await database.execute('DELETE FROM local_resource_records WHERE user_id = $1', [this.userId])
        for (const item of replacement) {
          await database.execute(
            `INSERT INTO local_resource_records
              (user_id, resource_type, resource_id, version, deleted_at, sync_status, payload)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [this.userId, item.resourceType, item.resourceId, item.version, item.deletedAt,
              item.syncStatus, JSON.stringify(item.value)],
          )
        }
      })
      return
    }

    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      const pending = state.mutations
        .filter((item) => item.userId === this.userId && ['pending', 'inflight', 'conflict', 'error'].includes(item.status))
      const pendingKeys = new Set(pending.map((item) => resourceKey(item.resourceType, item.resourceId)))
      const preserved = state.resources.filter((item) => item.userId === this.userId
        && pendingKeys.has(resourceKey(item.resourceType, item.id)))
      state.resources = [
        ...snapshot
          .filter((item) => !pendingKeys.has(resourceKey(item.resourceType, item.resourceId)))
          .map((item) => ({
            id: item.resourceId,
            resourceType: item.resourceType,
            userId: this.userId,
            version: item.version,
            deletedAt: item.deletedAt,
            syncStatus: 'synced' as const,
            value: clone(item.value),
          })),
        ...preserved.map(clone),
      ]
      this.writeBrowserState(state)
    })
  }

  async resetOfflineStorage(): Promise<void> {
    if (this.sql) {
      await this.ensureSql()
      await this.sql.execute('BEGIN')
      try {
        await this.sql.execute('DELETE FROM local_mutations WHERE user_id = $1', [this.userId])
        await this.sql.execute('DELETE FROM local_resource_records WHERE user_id = $1', [this.userId])
        await this.sql.execute(
          `INSERT INTO sync_metadata (user_id, device_id, cursor, reset_required, schema_version)
           VALUES ($1, $2, NULL, 1, $3)
           ON CONFLICT (user_id, device_id) DO UPDATE SET
             cursor = NULL,
             reset_required = 1,
             schema_version = excluded.schema_version`,
          [this.userId, this.serverDeviceId, LOCAL_SCHEMA_VERSION],
        )
        await this.sql.execute('COMMIT')
      } catch (error) {
        await this.sql.execute('ROLLBACK').catch(() => {})
        throw error
      }
      return
    }
    return this.withBrowserStateLock(() => {
      const state = this.readBrowserState()
      state.resources = []
      state.mutations = []
      state.sync = { cursor: null, resetRequired: true, schemaVersion: LOCAL_SCHEMA_VERSION }
      this.writeBrowserState(state)
    })
  }

}

const DOCUMENT_JOB_TRANSITIONS: Record<DocumentJobPhase, readonly DocumentJobPhase[]> = {
  QUEUED: ['DOWNLOADING_SOURCE', 'EXTRACTING', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  DOWNLOADING_SOURCE: ['EXTRACTING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  EXTRACTING: ['OCR_RUNNING', 'QUEUED', 'PACKAGING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  OCR_RUNNING: ['QUEUED', 'PACKAGING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  PACKAGING: ['UPLOADING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  UPLOADING: ['SERVER_VALIDATING', 'QUEUED', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  SERVER_VALIDATING: ['SERVER_INDEXING', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  SERVER_INDEXING: ['READY', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  READY: [],
  FAILED_LOCAL: ['QUEUED'],
  FAILED_SERVER: ['QUEUED'],
  PAUSED_NETWORK: ['QUEUED', 'DOWNLOADING_SOURCE', 'UPLOADING', 'FAILED_LOCAL'],
}

interface DocumentJobRepositoryOptions {
  storage?: LocalStorageLike
  sql?: LocalSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
}

function documentJobClone(job: DocumentProcessingJob): DocumentProcessingJob {
  return clone(job)
}

function documentJobStorage(): LocalStorageLike {
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  return createMemoryStorage()
}

function documentJobKey(userId: string, serverDeviceId: string): string {
  return `auralis:v5:document-jobs:${encodePart(userId)}:${encodePart(serverDeviceId)}`
}

export class DocumentProcessingJobRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly storage: LocalStorageLike
  private readonly sql?: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: DocumentJobRepositoryOptions = {}) {
    if (!userId.trim()) throw new Error('DocumentProcessingJobRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('DocumentProcessingJobRepository requires a serverDeviceId')
    if (options.sql && options.storage) throw new Error('DocumentProcessingJobRepository accepts either sql or storage, not both')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.storage = options.storage ?? documentJobStorage()
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private async ensureSql(): Promise<void> {
    if (!this.sql) return
    if (!this.sqlReady) this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql)
    await this.sqlReady
  }

  private readBrowserJobs(): DocumentProcessingJob[] {
    const currentKey = documentJobKey(this.userId, this.serverDeviceId)
    const raw = this.storage.getItem(currentKey)
    if (!raw) return []
    try {
      const jobs = JSON.parse(raw) as unknown
      if (!Array.isArray(jobs)) return []
      const normalized = jobs.map((job) => ({
        ...(job as Record<string, unknown>),
        ingestionRevision: String((job as Record<string, unknown>).ingestionRevision ?? ''),
        checkpoint: normalizeDocumentJobCheckpoint((job as Record<string, unknown>).checkpoint),
        payloadReceipt: sanitizeDocumentCacheReceipt((job as Record<string, unknown>).payloadReceipt) ?? null,
      })) as DocumentProcessingJob[]
      return normalized
    } catch {
      return []
    }
  }

  private writeBrowserJobs(jobs: DocumentProcessingJob[]): void {
    this.storage.setItem(documentJobKey(this.userId, this.serverDeviceId), JSON.stringify(jobs))
  }

  async create(input: CreateDocumentProcessingJobInput): Promise<DocumentProcessingJob> {
    if (!input.jobId.trim() || !input.sourceId.trim() || !input.ingestionRevision.trim()) {
      throw new Error('DOCUMENT_JOB_INPUT_INVALID')
    }
    const createdAt = this.now()
    const job: DocumentProcessingJob = {
      jobId: input.jobId,
      userId: this.userId,
      serverDeviceId: this.serverDeviceId,
      sourceId: input.sourceId,
      ingestionRevision: input.ingestionRevision,
      phase: 'QUEUED',
      attempt: 0,
      checkpoint: { pageNumber: 0, blockOrdinal: 0 },
      payloadCacheId: null,
      payloadReceipt: null,
      errorCode: null,
      errorDetail: null,
      createdAt,
      updatedAt: createdAt,
    }
    if (this.sql) {
      await this.ensureSql()
      const duplicate = await this.sql.select<{ job_id: string }>(
        `SELECT job_id FROM document_processing_jobs
         WHERE user_id = $1 AND device_id = $2 AND source_id = $3 AND ingestion_revision = $4`,
        [this.userId, this.serverDeviceId, input.sourceId, input.ingestionRevision],
      )
      if (duplicate[0]) throw new Error('DOCUMENT_JOB_DUPLICATE_REVISION')
      await this.sql.execute(
        `INSERT INTO document_processing_jobs
          (job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
          checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
           error_code, error_detail, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [job.jobId, job.userId, job.serverDeviceId, job.sourceId, job.ingestionRevision, job.phase, job.attempt,
          job.checkpoint.pageNumber, job.checkpoint.blockOrdinal, null, null, null, null, null, job.createdAt, job.updatedAt],
      )
      return job
    }
    const jobs = this.readBrowserJobs()
    if (jobs.some((existing) => existing.sourceId === job.sourceId && existing.ingestionRevision === job.ingestionRevision)) {
      throw new Error('DOCUMENT_JOB_DUPLICATE_REVISION')
    }
    jobs.push(job)
    this.writeBrowserJobs(jobs)
    return documentJobClone(job)
  }

  async get(jobId: string): Promise<DocumentProcessingJob | null> {
    if (this.sql) {
      await this.ensureSql()
      const rows = await this.sql.select<DocumentProcessingJobRow>(
        `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
                checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
                error_code, error_detail, created_at, updated_at
         FROM document_processing_jobs WHERE job_id = $1 AND user_id = $2 AND device_id = $3`,
        [jobId, this.userId, this.serverDeviceId],
      )
      return rows[0] ? documentProcessingJobFromRow(rows[0]) : null
    }
    const found = this.readBrowserJobs().find((job) => job.jobId === jobId)
    return found ? documentJobClone(found) : null
  }

  async list(): Promise<DocumentProcessingJob[]> {
    if (this.sql) {
      await this.ensureSql()
      const rows = await this.sql.select<DocumentProcessingJobRow>(
        `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
                checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
                error_code, error_detail, created_at, updated_at
         FROM document_processing_jobs WHERE user_id = $1 AND device_id = $2 ORDER BY updated_at ASC, job_id ASC`,
        [this.userId, this.serverDeviceId],
      )
      return rows.map(documentProcessingJobFromRow)
    }
    return this.readBrowserJobs().sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.jobId.localeCompare(right.jobId)).map(documentJobClone)
  }

  async removeBySource(sourceId: string): Promise<DocumentProcessingJob[]> {
    if (!sourceId.trim()) throw new Error('DOCUMENT_JOB_SOURCE_INVALID')
    if (this.sql) {
      await this.ensureSql()
      const rows = await this.sql.select<DocumentProcessingJobRow>(
        `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
                checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
                error_code, error_detail, created_at, updated_at
         FROM document_processing_jobs
         WHERE user_id = $1 AND device_id = $2 AND source_id = $3
         ORDER BY updated_at ASC, job_id ASC`,
        [this.userId, this.serverDeviceId, sourceId],
      )
      if (!rows.length) return []
      await this.sql.execute(
        `DELETE FROM document_processing_jobs
         WHERE user_id = $1 AND device_id = $2 AND source_id = $3`,
        [this.userId, this.serverDeviceId, sourceId],
      )
      return rows.map(documentProcessingJobFromRow)
    }
    const jobs = this.readBrowserJobs()
    const removed = jobs.filter((job) => job.sourceId === sourceId)
    if (removed.length) this.writeBrowserJobs(jobs.filter((job) => job.sourceId !== sourceId))
    return removed.map(documentJobClone)
  }

  async remove(jobId: string): Promise<DocumentProcessingJob | null> {
    const current = await this.get(jobId)
    if (!current) return null
    if (this.sql) {
      await this.ensureSql()
      await this.sql.execute(
        `DELETE FROM document_processing_jobs WHERE job_id = $1 AND user_id = $2 AND device_id = $3`,
        [jobId, this.userId, this.serverDeviceId],
      )
      return current
    }
    const jobs = this.readBrowserJobs()
    this.writeBrowserJobs(jobs.filter((job) => job.jobId !== jobId))
    return current
  }

  async transition(jobId: string, phase: DocumentJobPhase, options: DocumentJobTransitionOptions = {}): Promise<DocumentProcessingJob> {
    if (!DOCUMENT_JOB_PHASES.includes(phase)) throw new Error('DOCUMENT_JOB_PHASE_INVALID')
    const current = await this.get(jobId)
    if (!current) throw new Error('DOCUMENT_JOB_NOT_FOUND')
    // Parser checkpoints are persisted for every emitted block. Consecutive
    // blocks can therefore legitimately keep the same phase while advancing
    // the checkpoint; this is an update, not a state-machine transition.
    if (current.phase !== phase && !DOCUMENT_JOB_TRANSITIONS[current.phase].includes(phase)) {
      throw new Error('DOCUMENT_JOB_ILLEGAL_TRANSITION')
    }
    const checkpoint = options.checkpoint ?? current.checkpoint
    const updatedAt = this.now()
    const next: DocumentProcessingJob = {
      ...current,
      phase,
      attempt: options.attempt ?? current.attempt,
      checkpoint,
      payloadCacheId: options.payloadCacheId === undefined ? current.payloadCacheId : options.payloadCacheId,
      payloadReceipt: options.payloadReceipt === undefined
        ? current.payloadReceipt
        : (options.payloadReceipt ? sanitizeDocumentCacheReceipt(options.payloadReceipt) : null),
      errorCode: options.errorCode === undefined ? current.errorCode : options.errorCode,
      errorDetail: options.errorDetail === undefined ? current.errorDetail : options.errorDetail,
      updatedAt,
    }
    if (this.sql) {
      await this.ensureSql()
      await this.sql.execute(
        `UPDATE document_processing_jobs
         SET phase = $1, attempt = $2, checkpoint_page = $3, checkpoint_ordinal = $4,
             checkpoint_json = $5, payload_cache_id = $6, payload_receipt_json = $7, error_code = $8,
             error_detail = $9, updated_at = $10
         WHERE job_id = $11 AND user_id = $12 AND device_id = $13 AND phase = $14`,
        [next.phase, next.attempt, checkpoint.pageNumber, checkpoint.blockOrdinal,
           (checkpoint.parserState || checkpoint.diagnostic) ? JSON.stringify(checkpoint) : null, next.payloadCacheId,
          next.payloadReceipt ? JSON.stringify(next.payloadReceipt) : null,
          next.errorCode, next.errorDetail, next.updatedAt, jobId, this.userId, this.serverDeviceId, current.phase],
      )
      const persisted = await this.get(jobId)
      if (!persisted || persisted.phase !== phase) throw new Error('DOCUMENT_JOB_CONFLICT')
      return persisted
    }
    const jobs = this.readBrowserJobs()
    const index = jobs.findIndex((job) => job.jobId === jobId)
    if (index < 0) throw new Error('DOCUMENT_JOB_NOT_FOUND')
    jobs[index] = next
    this.writeBrowserJobs(jobs)
    return documentJobClone(next)
  }
}

export function createLocalRepository(
  userId: string,
  serverDeviceId: string,
  options: LocalRepositoryOptions = {},
): LocalRepository {
  return new LocalRepository(userId, serverDeviceId, options)
}
