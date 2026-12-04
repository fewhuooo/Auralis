import type {
  LocalEntity,
  LocalMutation,
  LocalMutationStatus,
  LocalSyncStatus,
} from '@/types/api'
import type { KnowledgeBlockView } from '@/api/useKnowledgeApi'
import type { NoteView } from '@/api/useNoteApi'
import {
  clearAllStructuredResources,
  clearSyncedStructuredResources,
  listStructuredResources,
  readStructuredResource,
  readStructuredResourceRaw,
  tombstoneStructuredResource,
  updateStructuredResourceStatus,
  upsertStructuredResource,
  type LocalSqlDatabase,
} from '@/services/localCore'
import {
  createVersionedLocalSchema,
  documentProcessingJobFromRow,
  LOCAL_SCHEMA_VERSION,
  mutationFromRow,
  sanitizeDocumentCacheReceipt,
  type DocumentProcessingJobRow,
  type LocalMutationRow,
} from '@/services/localSchema'
import { DOCUMENT_JOB_PHASES, type CreateDocumentProcessingJobInput, type DocumentJobPhase, type DocumentJobTransitionOptions, type DocumentProcessingJob } from '@/types/documentProcessing'
import { withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'
import { uuidv7 } from '@/utils/uuid'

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
  sql: LocalSqlDatabase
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

function clone<T>(value: T): T {
  if (value === undefined || value === null) return value
  return JSON.parse(JSON.stringify(value)) as T
}

function resourceKey(resourceType: string, resourceId: string): string {
  return `${resourceType}\u0000${resourceId}`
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

function readOwnedSubjectId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const raw = typeof record.subjectId === 'string' ? record.subjectId.trim() : ''
  return raw || null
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
    const syncedSubjectId = tail.payload._localSyncedSubjectId !== undefined
      ? tail.payload._localSyncedSubjectId
      : mutation.payload._localSyncedSubjectId
    const syncedSubjectPatch = tail.mutationType !== 'CREATE'
      && ['UPDATE', 'DELETE'].includes(mutation.mutationType)
      && syncedSubjectId !== undefined
      ? { _localSyncedSubjectId: syncedSubjectId }
      : {}
    return {
      ...tail,
      mutationType: tail.mutationType === 'CREATE' ? 'CREATE' : mutation.mutationType,
      payload: {
        ...mutation.payload,
        ...syncedSubjectPatch,
        _localCrudPredecessor: tail.payload._localCrudPredecessor,
      },
    }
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
      if (remote && version !== undefined && remote.version === version && version > current.version) {
        return { resource: { ...current, value: remote, version, deletedAt: remote.deletedAt ?? null, syncStatus: 'synced' },
          archiveRejection: true }
      }
    }
  }
  const isTaskSettlement = mutation.resourceType === 'TASK' && (input.status === 'conflict' || input.status === 'error')
  const isSourceSettlement = mutation.resourceType === 'SOURCE' && (input.status === 'conflict' || input.status === 'error')
  const isSubjectCreateSettlement = mutation.resourceType === 'SUBJECT' && mutation.mutationType === 'CREATE'
    && (input.status === 'conflict' || input.status === 'error')
  const isSubjectUpdateRejectionSettlement = mutation.resourceType === 'SUBJECT' && mutation.mutationType === 'UPDATE'
    && (input.status === 'conflict' || input.status === 'error')
  if (isTaskSettlement || isSourceSettlement || isSubjectCreateSettlement || isSubjectUpdateRejectionSettlement) {
    if ((input.status === 'conflict' && input.error === 'RESOURCE_VERSION_CONFLICT')
      || (input.status === 'error' && input.error === 'MUTATION_REJECTED')) {
      const remote = mutation.resourceType === 'SUBJECT'
        ? asSubjectConflictSnapshot(value, mutation.resourceId)
        : mutation.resourceType === 'SOURCE'
          ? asSourceConflictSnapshot(value, mutation.resourceId)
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
      && (input.status === 'error' || ((mutation.resourceType === 'SUBJECT' || mutation.resourceType === 'SOURCE') && input.status === 'conflict'))) {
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
    if (mutation.mutationType === 'DELETE'
      && unresolved.length === 0 && current?.deletedAt && current.version === mutation.baseVersion
      && input.status === 'conflict' && input.error === 'RESOURCE_VERSION_CONFLICT') {
      const remote = asNoteConflictSnapshot(value, mutation.resourceId)
      if (remote && version !== undefined && remote.version === version && version > current.version) {
        return {
          resource: { ...current, value: remote, version, deletedAt: remote.deletedAt ?? null, syncStatus: 'synced' },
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
  if (successor.mutationType === 'UPDATE' && successor.payload._localSyncedSubjectId !== undefined) {
    const settledSubjectId = readOwnedSubjectId(value)
    if (settledSubjectId === readOwnedSubjectId(resource.value)) {
      delete successor.payload._localSyncedSubjectId
    } else {
      successor.payload._localSyncedSubjectId = settledSubjectId
    }
  }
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

export function asSourceConflictSnapshot(
  value: unknown,
  sourceId: string,
): { id: string; subjectId: string; type: string; title: string; version: number; deletedAt: string | null; [key: string]: unknown } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  if (source.id !== sourceId || typeof source.subjectId !== 'string'
    || typeof source.type !== 'string' || typeof source.title !== 'string') return null
  if (typeof source.version !== 'number' || !Number.isSafeInteger(source.version) || source.version < 0) return null
  return {
    ...source,
    id: sourceId,
    subjectId: source.subjectId,
    type: source.type,
    title: source.title,
    version: source.version,
    deletedAt: typeof source.deletedAt === 'string' ? source.deletedAt : null,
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

const DEFAULT_SYNC_STATE: LocalSyncState = {
  cursor: null,
  resetRequired: false,
  schemaVersion: LOCAL_SCHEMA_VERSION,
}

export class LocalRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly sql: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private readonly idFactory: () => string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: LocalRepositoryOptions) {
    if (!userId.trim()) throw new Error('LocalRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('LocalRepository requires a serverDeviceId')
    if (!options?.sql) throw new Error('LocalRepository requires sql')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.now = options.now ?? (() => new Date().toISOString())
    this.idFactory = options.idFactory ?? (() => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
  }

  private async ensureSql(): Promise<void> {
    if (!this.sqlReady) {
      this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql)
    }
    await this.sqlReady
  }

  private async readSql<T>(resourceType: string, resourceId: string): Promise<LocalEntity<T> | null> {
    await this.ensureSql()
    return readStructuredResource<T>(this.sql, this.userId, resourceType, resourceId)
  }

  private async runSqlTransaction<T>(operation: (transaction: LocalSqlDatabase) => Promise<T>): Promise<T> {
    await this.ensureSql()
    const database = this.sql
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
    return this.readSql<T>(resourceType, resourceId)
  }

  async list<T = unknown>(resourceType?: string, options: LocalListOptions = {}): Promise<LocalEntity<T>[]> {
    const includeDeleted = options.includeDeleted ?? true
    await this.ensureSql()
    return listStructuredResources<T>(this.sql, this.userId, resourceType, includeDeleted)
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

      for (const item of items) {
        const current = await readStructuredResource<unknown>(database, this.userId, item.resourceType, item.resourceId)
        const staleVersion = current !== null && item.version < current.version
        const wouldClearTombstone = current !== null && current.deletedAt !== null && item.deletedAt === null
        if (staleVersion || wouldClearTombstone) continue

        await upsertStructuredResource(database, this.userId, item.resourceType, item.resourceId, item.value, {
          version: item.version,
          deletedAt: item.deletedAt,
          syncStatus: 'synced',
        })
      }
      return true
    })
  }

  private async upsertFromSyncInternal<T>(
    resourceType: string,
    resourceId: string,
    value: T,
    options: { version: number; deletedAt: string | null; syncStatus: 'synced' },
  ): Promise<boolean> {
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
      const current = await readStructuredResource<unknown>(database, this.userId, resourceType, resourceId)
      if (
        current
        && (options.version < current.version
          || (current.deletedAt !== null && options.deletedAt === null && options.version <= current.version))
      ) {
        return false
      }
      await upsertStructuredResource(database, this.userId, resourceType, resourceId, value, {
        version: options.version,
        deletedAt: options.deletedAt,
        syncStatus: options.syncStatus,
      })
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

    await this.ensureSql()
    await upsertStructuredResource(this.sql, this.userId, resourceType, resourceId, entity.value, {
      version: entity.version,
      deletedAt: entity.deletedAt,
      syncStatus: entity.syncStatus,
    })
    return entity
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

  /** Caller must already hold the owner-scoped lifecycle lock for SOURCE writes. */
  async tombstoneUnlocked<T = unknown>(
    resourceType: string,
    resourceId: string,
    options: Omit<LocalWriteOptions, 'deletedAt'> & { deletedAt?: string } = {},
  ): Promise<LocalEntity<T>> {
    const existing = await this.read<T>(resourceType, resourceId)
    if (!existing) throw new Error(`Cannot tombstone missing ${resourceType}/${resourceId}`)
    return this.upsertUnlocked(resourceType, resourceId, existing.value, {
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
    const relationTouchesEndpoints = (value: unknown, endpoints: ReadonlySet<string>): boolean => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const record = value as Record<string, unknown>
      const sourceMatched = typeof record.sourceType === 'string' && typeof record.sourceId === 'string'
        && endpoints.has(endpointKey(record.sourceType, record.sourceId))
      const targetMatched = typeof record.targetType === 'string' && typeof record.targetId === 'string'
        && endpoints.has(endpointKey(record.targetType, record.targetId))
      return sourceMatched || targetMatched
    }
    const selectImpactedEntities = <T extends LocalEntity<unknown>>(entities: T[]): T[] => {
      const directChildren = entities.filter((entity) =>
        directChildTypes.has(entity.resourceType) && readOwnedSubjectId(entity.value) === subjectId)
      const deletedEndpoints = new Set<string>([endpointKey('SUBJECT', subjectId)])
      for (const child of directChildren) {
        deletedEndpoints.add(endpointKey(child.resourceType, child.id))
      }
      const relations = entities.filter((entity) =>
        entity.resourceType === 'RELATION' && relationTouchesEndpoints(entity.value, deletedEndpoints))
      return [...directChildren, ...relations]
    }

    return this.runSqlTransaction(async (database) => {
      const candidateTypes = ['SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'RELATION', 'NOTE'] as const
      const candidates = (
        await Promise.all(
          candidateTypes.map((type) => listStructuredResources(database, this.userId, type, true)),
        )
      ).flat()
      const impacted = selectImpactedEntities(candidates).map((entity) => ({
        ...entity,
        resourceType: entity.resourceType as LocalSubjectCascadeResource['resourceType'],
      }))
      const reviewStateRows = await database.select<{ knowledge_block_id: string }>(
        `SELECT knowledge_block_id FROM review_states WHERE user_id = $1 AND device_id = $2 AND subject_id = $3`,
        [this.userId, this.serverDeviceId, subjectId],
      )
      const blockIds = Array.from(new Set([
        ...impacted.filter((entity) => entity.resourceType === 'KNOWLEDGE_BLOCK').map((entity) => entity.id),
        ...reviewStateRows.map((row) => row.knowledge_block_id).filter(Boolean),
      ]))
      for (const entity of impacted) {
        const entityMutationRows = await database.select<LocalMutationRow>(
          `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                  payload, status, created_at, error, in_flight_at, remote_payload, remote_version
           FROM local_mutations
           WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
             AND status IN ('pending', 'inflight')
           ORDER BY created_at ASC, client_mutation_id ASC`,
          [this.userId, entity.resourceType, entity.id],
        )
        const entityMutations = entityMutationRows.map(mutationFromRow)
        const hasUnpushedCreate = entityMutations.some((mutation) => mutation.mutationType === 'CREATE')
        const trackedMoveSource = !hasUnpushedCreate
          ? entityMutations.find((mutation) =>
            (mutation.mutationType === 'UPDATE' || mutation.mutationType === 'DELETE')
            && mutation.payload._localSyncedSubjectId !== undefined
            && mutation.payload._localSyncedSubjectId !== subjectId)
          : undefined
        if (trackedMoveSource) {
          // Synced resources moved locally into the deleted subject still belong to
          // another/null subject on the server, so deleting the subject will not cascade them remotely.
          const existingDelete = entityMutations.find((mutation) =>
            mutation.mutationType === 'DELETE'
            && mutation.payload._localSyncedSubjectId !== undefined
            && mutation.payload._localSyncedSubjectId !== subjectId)
          if (existingDelete) {
            if (entity.deletedAt === null || entity.syncStatus !== 'pending') {
              await tombstoneStructuredResource(database, this.userId, entity.resourceType, entity.id, deletedAt, 'pending')
            }
            continue
          }
          await tombstoneStructuredResource(database, this.userId, entity.resourceType, entity.id, deletedAt, 'pending')
          const inflightMutation = entityMutations.find((mutation) => mutation.status === 'inflight')
          await database.execute(
            `DELETE FROM local_mutations
             WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
               AND status IN ('pending', 'conflict', 'error')`,
            [this.userId, entity.resourceType, entity.id],
          )
          await database.execute(
            `INSERT INTO local_mutations
              (client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version, payload, status, created_at)
             VALUES ($1, $2, $3, $4, 'DELETE', $5, $6, 'pending', $7)`,
            [
              uuidv7(),
              this.userId,
              entity.resourceType,
              entity.id,
              (inflightMutation ?? trackedMoveSource).baseVersion,
              JSON.stringify({
                id: entity.id,
                _localCrudPredecessor: inflightMutation ? inflightMutation.clientMutationId : null,
                _localSyncedSubjectId: trackedMoveSource.payload._localSyncedSubjectId,
              }),
              deletedAt,
            ],
          )
        } else {
          if (entity.resourceType === 'TASK') {
            const unpushedCreateRows = await database.select<{ client_mutation_id: string }>(
              `SELECT client_mutation_id
               FROM local_mutations
               WHERE user_id = $1 AND resource_type = 'TASK' AND resource_id = $2
                 AND mutation_type = 'CREATE' AND status IN ('pending', 'inflight', 'error', 'conflict', 'rejected')
               LIMIT 1`,
              [this.userId, entity.id],
            )
            if (unpushedCreateRows.length > 0) {
              await database.execute(
                `UPDATE focus_sessions
                 SET task_id = NULL
                 WHERE user_id = $1 AND task_id = $2 AND sync_status = 'pending'`,
                [this.userId, entity.id],
              )
            }
          }
          await tombstoneStructuredResource(database, this.userId, entity.resourceType, entity.id, deletedAt, 'synced')
          await database.execute(
            `DELETE FROM local_mutations WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3`,
            [this.userId, entity.resourceType, entity.id],
          )
        }
      }
      // Historical review_lifecycle_reviews / review_lifecycle_commands are intentionally retained
      // for weekly/all-time stats parity with the server; only active states are deleted and
      // unresolved local review intents are archived so deleted subjects do not leave stuck sync work.
      await database.execute(
        `DELETE FROM review_states WHERE user_id = $1 AND device_id = $2 AND subject_id = $3`,
        [this.userId, this.serverDeviceId, subjectId],
      )
      for (const blockId of blockIds) {
        await database.execute(
          `DELETE FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3`,
          [this.userId, this.serverDeviceId, blockId],
        )
        await database.execute(
          `UPDATE local_review_intents
           SET status = 'archived'
           WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = $3
             AND status IN ('pending', 'inflight', 'error', 'conflict')`,
          [this.userId, this.serverDeviceId, blockId],
        )
      }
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
        const existingRaw = mutation.mutationType !== 'CREATE' || input.expectedLocalVersion !== undefined || input.requireActiveResource
          ? await readStructuredResourceRaw<T>(database, this.userId, input.resourceType, input.resourceId)
          : null
        const existing = existingRaw?.entity ?? null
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
        if ((mutation.mutationType === 'UPDATE' || mutation.mutationType === 'DELETE') && existing) {
          const queueRows = await database.select<LocalMutationRow>(
            `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                    payload, status, created_at, error, in_flight_at, remote_payload, remote_version
             FROM local_mutations
             WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3
               AND status IN ('pending', 'inflight', 'conflict', 'error')
             ORDER BY created_at ASC, client_mutation_id ASC`,
            [this.userId, input.resourceType, input.resourceId],
          )
          const existingQueue = queueRows.map(mutationFromRow)
          const hasUnpushedCreate = existingQueue.some((item) => item.mutationType === 'CREATE')
          if (!hasUnpushedCreate) {
            const priorTracked = existingQueue.find((item) => item.payload._localSyncedSubjectId !== undefined)
            if (priorTracked) {
              mutation.payload._localSyncedSubjectId = priorTracked.payload._localSyncedSubjectId
            } else if (mutation.mutationType === 'UPDATE') {
              const previousSubjectId = readOwnedSubjectId(existing.value)
              const nextSubjectId = readOwnedSubjectId(entity.value)
              if (previousSubjectId !== nextSubjectId) {
                mutation.payload._localSyncedSubjectId = previousSubjectId
              }
            }
          }
        }
        if (existingRaw && existing && isOwnReceiptBaseline(existing, input, mutation)) {
          // An edit captured before ACK may wait for this write boundary. Only a matching local receipt can supply its baseline.
          const receipts = await database.select<Record<string, unknown>>(
            `SELECT client_mutation_id FROM local_mutations
             WHERE user_id = $1 AND resource_type = $2 AND resource_id = $3 AND status = 'applied' AND error IS NULL
               AND mutation_type IN ('CREATE', 'UPDATE', 'DELETE', 'RESTORE') AND base_version = $4
               AND remote_version = $5 AND remote_payload = $6 LIMIT 1`,
            [this.userId, input.resourceType, input.resourceId, mutation.baseVersion, existing.version, existingRaw.payload],
          )
          if (receipts.length > 0) advanceCrudVersion(mutation, entity, existing.version)
        }
        await upsertStructuredResource(database, this.userId, entity.resourceType, entity.id, entity.value, {
          version: entity.version,
          deletedAt: entity.deletedAt,
          syncStatus: entity.syncStatus,
        })
        await this.enqueueSqlMutation(database, mutation, input.expectedLocalVersion === mutation.baseVersion)
        return clone(entity)
      })
  }

  async enqueueMutation(input: LocalMutationInput): Promise<LocalMutation> {
    const mutation = this.mutationFromInput(input)
    return this.runSqlTransaction((database) => this.enqueueSqlMutation(database, mutation))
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

  async listPending(resourceType?: string): Promise<LocalMutation[]> {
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

  async listUnresolved(resourceType?: string): Promise<LocalMutation[]> {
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

  async markApplied(
    clientMutationId: string,
    status: LocalMutationStatus = 'applied',
    error?: string,
  ): Promise<LocalMutation | null> {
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
      return claimed.map((mutation) => {
        if (mutation.payload._localSyncedSubjectId === undefined) {
          return { ...mutation, status: 'inflight' as const }
        }
        const { _localSyncedSubjectId: _omitted, ...publicPayload } = mutation.payload
        return { ...mutation, status: 'inflight' as const, payload: publicPayload }
      })
    })
  }

  async releaseInflight(clientMutationIds: string[]): Promise<void> {
    if (clientMutationIds.length === 0) return
    await this.runSqlTransaction(async (database) => {
      for (const clientMutationId of clientMutationIds) {
        await database.execute(
          `UPDATE local_mutations SET status = 'pending', in_flight_at = NULL
           WHERE user_id = $1 AND client_mutation_id = $2 AND status = 'inflight'`,
          [this.userId, clientMutationId],
        )
      }
    })
  }

  async settleMutation(input: LocalMutationSettlement): Promise<boolean> {
    if (input.resourceType === 'SOURCE') {
      return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () => this.settleCrudMutation(input))
    }
    return this.settleCrudMutation(input)
  }

  private async settleCrudMutation(input: LocalMutationSettlement): Promise<boolean> {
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
        const currentEntity = await readStructuredResource<unknown>(database, this.userId, input.resourceType, input.resourceId)
        const { resource, successor, archiveRejection } = projectCrudSettlement(input, mutation,
          unresolved.filter((item) => item !== mutation), currentEntity, this.now())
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
          await upsertStructuredResource(database, this.userId, resource.resourceType, resource.id, resource.value, {
            version: resource.version,
            deletedAt: resource.deletedAt,
            syncStatus: resource.syncStatus,
          })
        }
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
    await this.runSqlTransaction(async (database) => {
      const rows = await database.select<LocalMutationRow>(
        `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                payload, status, created_at, error, remote_payload, remote_version
         FROM local_mutations WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
           AND status IN ('pending', 'inflight', 'conflict', 'error')`,
        [this.userId, input.blockId],
      )
      const currentBlock = await readStructuredResource<KnowledgeBlockView>(database, this.userId, 'KNOWLEDGE_BLOCK', input.blockId)
      const resource = projectKnowledgeBlockConflictResolution(input, rows.map(mutationFromRow), currentBlock)
      await upsertStructuredResource(database, this.userId, 'KNOWLEDGE_BLOCK', input.blockId, resource.value, {
        version: resource.version,
        deletedAt: resource.deletedAt,
        syncStatus: resource.syncStatus,
      })
      await database.execute(
        `UPDATE local_mutations SET status = 'rejected'
         WHERE user_id = $1 AND resource_type = 'KNOWLEDGE_BLOCK' AND resource_id = $2
           AND status IN ('conflict', 'error')`,
        [this.userId, input.blockId],
      )
      const retry = makeRetry(resource.value)
      if (retry) await this.enqueueSqlMutation(database, retry)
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
    return this.runSqlTransaction(async (database) => {
      const rows = await database.select<LocalMutationRow>(
        `SELECT client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version,
                payload, status, created_at, error, remote_payload, remote_version
         FROM local_mutations WHERE user_id = $1 AND resource_type = 'NOTE' AND resource_id = $2
           AND status IN ('pending', 'inflight', 'conflict', 'error')`,
        [this.userId, input.noteId],
      )
      const currentNote = await readStructuredResource<NoteView>(database, this.userId, 'NOTE', input.noteId)
      const resource = projectNoteConflictResolution(input, rows.map(mutationFromRow), currentNote)
      await upsertStructuredResource(database, this.userId, 'NOTE', input.noteId, resource.value, {
        version: resource.version,
        deletedAt: resource.deletedAt,
        syncStatus: resource.syncStatus,
      })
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
      const currentSubject = await readStructuredResource<unknown>(database, this.userId, 'SUBJECT', mutation.resourceId)
      if (currentSubject && currentSubject.version > (input.remoteVersion ?? mutation.baseVersion)) return false
      let restoredValue = input.remoteValue ?? (currentSubject ? currentSubject.value : { id: mutation.resourceId })
      if (!restoredValue || typeof restoredValue !== 'object' || Array.isArray(restoredValue)) restoredValue = { id: mutation.resourceId }
      await upsertStructuredResource(database, this.userId, 'SUBJECT', mutation.resourceId, restoredValue, {
        version: input.remoteVersion ?? currentSubject?.version ?? mutation.baseVersion,
        deletedAt: null,
        syncStatus: 'synced',
      })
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

  async resolveRejectedSourceMutation(input: {
    clientMutationId: string
    error?: string
    snapshotSource?: LocalSnapshotItem | null
  }): Promise<boolean> {
    return withLocalAssetLifecycleLock(this.userId, this.serverDeviceId, () =>
      this.resolveRejectedEntityMutation({
        resourceType: 'SOURCE',
        allowedMutationTypes: new Set(['UPDATE', 'DELETE']),
        clientMutationId: input.clientMutationId,
        error: input.error,
        snapshotItem: input.snapshotSource,
      }))
  }

  private async resolveRejectedEntityMutation(input: {
    resourceType: 'TASK' | 'SUBJECT' | 'SOURCE'
    allowedMutationTypes: ReadonlySet<LocalMutation['mutationType']>
    clientMutationId: string
    error?: string
    snapshotItem?: LocalSnapshotItem | null
  }): Promise<boolean> {
    if (!input.clientMutationId.trim()) throw new Error('MUTATION_ID_REQUIRED')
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
          await updateStructuredResourceStatus(database, this.userId, input.resourceType, mutation.resourceId, nextSyncStatus)
          await database.execute(
            `UPDATE local_mutations SET status = 'rejected', error = $1, in_flight_at = NULL,
               remote_payload = $2, remote_version = $3
             WHERE user_id = $4 AND client_mutation_id = $5`,
            [nextError, input.snapshotItem ? JSON.stringify(input.snapshotItem.value) : null,
              input.snapshotItem ? input.snapshotItem.version : null, this.userId, input.clientMutationId],
          )
          return true
        }
        const current = await readStructuredResource<unknown>(database, this.userId, input.resourceType, mutation.resourceId)
        if (input.snapshotItem) {
          if (input.snapshotItem.resourceType !== input.resourceType || input.snapshotItem.resourceId !== mutation.resourceId) return false
          if (current && current.version > input.snapshotItem.version) return false
          await upsertStructuredResource(database, this.userId, input.resourceType, mutation.resourceId, input.snapshotItem.value, {
            version: input.snapshotItem.version,
            deletedAt: input.snapshotItem.deletedAt,
            syncStatus: 'synced',
          })
        } else if (current) {
          await tombstoneStructuredResource(
            database,
            this.userId,
            input.resourceType,
            mutation.resourceId,
            current.deletedAt ?? this.now(),
            'synced',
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

  async getSyncState(): Promise<LocalSyncState> {
    await this.ensureSql()
    const rows = await this.sql.select<Record<string, unknown>>(
      `SELECT cursor, reset_required, schema_version FROM sync_metadata
       WHERE user_id = $1 AND device_id = $2`,
      [this.userId, this.serverDeviceId],
    )
    const row = rows[0]
    return row
      ? { cursor: row.cursor == null ? null : String(row.cursor), resetRequired: Boolean(row.reset_required), schemaVersion: Number(row.schema_version ?? LOCAL_SCHEMA_VERSION) }
      : { ...DEFAULT_SYNC_STATE }
  }

  async saveCursor(cursor: string | null, resetRequired = false): Promise<LocalSyncState> {
    const state: LocalSyncState = { cursor, resetRequired, schemaVersion: LOCAL_SCHEMA_VERSION }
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

  async replaceSnapshotPreservingPending(snapshot: LocalSnapshotItem[]): Promise<void> {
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
      const draftRows = await database.select<{ local_source_id: string }>(
        `SELECT local_source_id FROM local_source_drafts WHERE user_id = $1 AND state = 'DRAFT'`,
        [this.userId],
      )
      for (const draftRow of draftRows) {
        pendingKeys.add(resourceKey('SOURCE', draftRow.local_source_id))
      }

      const preserved = (await listStructuredResources<unknown>(database, this.userId, undefined, true))
        .filter((item) => item.resourceType !== 'ASSET' && pendingKeys.has(resourceKey(item.resourceType, item.id)))
      const replacement = [
        ...snapshot
          .filter((item) => item.resourceType !== 'ASSET' && !pendingKeys.has(resourceKey(item.resourceType, item.resourceId)))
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

      await clearSyncedStructuredResources(database, this.userId)
      for (const item of replacement) {
        await upsertStructuredResource(database, this.userId, item.resourceType, item.resourceId, item.value, {
          version: item.version,
          deletedAt: item.deletedAt,
          syncStatus: item.syncStatus,
        })
      }
    })
  }

  async resetOfflineStorage(): Promise<void> {
    await this.runSqlTransaction(async (database) => {
      await database.execute('DELETE FROM local_mutations WHERE user_id = $1', [this.userId])
      await clearAllStructuredResources(database, this.userId)
      await database.execute('DELETE FROM review_states WHERE user_id = $1', [this.userId])
      await database.execute('DELETE FROM review_lifecycle_reviews WHERE user_id = $1', [this.userId])
      await database.execute('DELETE FROM review_lifecycle_commands WHERE user_id = $1', [this.userId])
      await database.execute('DELETE FROM local_review_intents WHERE user_id = $1', [this.userId])
      await database.execute('DELETE FROM focus_sessions WHERE user_id = $1', [this.userId])
      await database.execute('DELETE FROM ai_overview_cache WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM overview_sync_states WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM overview_sync_outbox WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM local_source_drafts WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM local_asset_sync_jobs WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM local_asset_files WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM local_parsed_documents WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM document_processing_jobs WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute('DELETE FROM pomodoro_timer_state WHERE user_id = $1 AND device_id = $2', [this.userId, this.serverDeviceId])
      await database.execute(
        `INSERT INTO sync_metadata (user_id, device_id, cursor, focus_sync_seq, review_sync_seq, reset_required, schema_version)
         VALUES ($1, $2, NULL, NULL, NULL, 1, $3)
         ON CONFLICT (user_id, device_id) DO UPDATE SET
           cursor = NULL,
           focus_sync_seq = NULL,
           review_sync_seq = NULL,
           reset_required = 1,
           schema_version = excluded.schema_version`,
        [this.userId, this.serverDeviceId, LOCAL_SCHEMA_VERSION],
      )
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
  sql: LocalSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
}

export class DocumentProcessingJobRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly sql: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: DocumentJobRepositoryOptions) {
    if (!userId.trim()) throw new Error('DocumentProcessingJobRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('DocumentProcessingJobRepository requires a serverDeviceId')
    if (!options?.sql) throw new Error('DocumentProcessingJobRepository requires sql')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private async ensureSql(): Promise<void> {
    if (!this.sqlReady) this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql)
    await this.sqlReady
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

  async get(jobId: string): Promise<DocumentProcessingJob | null> {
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

  async list(): Promise<DocumentProcessingJob[]> {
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

  async removeBySource(sourceId: string): Promise<DocumentProcessingJob[]> {
    if (!sourceId.trim()) throw new Error('DOCUMENT_JOB_SOURCE_INVALID')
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

  async remove(jobId: string): Promise<DocumentProcessingJob | null> {
    const current = await this.get(jobId)
    if (!current) return null
    await this.ensureSql()
    await this.sql.execute(
      `DELETE FROM document_processing_jobs WHERE job_id = $1 AND user_id = $2 AND device_id = $3`,
      [jobId, this.userId, this.serverDeviceId],
    )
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
}

export function createLocalRepository(
  userId: string,
  serverDeviceId: string,
  options: LocalRepositoryOptions,
): LocalRepository {
  return new LocalRepository(userId, serverDeviceId, options)
}
