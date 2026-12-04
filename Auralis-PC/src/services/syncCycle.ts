import type { LocalEntity, LocalMutation } from '@/types/api'
import { asSourceConflictSnapshot, asSubjectConflictSnapshot, asTaskConflictSnapshot, type LocalRepository } from '@/services/localRepository'
import type { SyncRequestScopeTicket } from '@/api/request'
import type { RejectedSubjectCreate } from '@/services/localProjectionEvents'
import { orderMutationsForPush } from '@/services/syncOrdering'
import type {
  SyncChange,
  SyncMutationResponse,
  SyncPullResponse,
  SyncPushResponse,
  SyncResourceType,
  SyncSnapshotResponse,
} from '@/types/sync'

const SYNC_RESOURCE_TYPES = new Set<SyncResourceType>(['SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'RELATION', 'NOTE'])

type SyncRepository = Pick<LocalRepository,
  'claimPending' | 'settleMutation' | 'releaseInflight' | 'getSyncState' | 'saveCursor'
  | 'listUnresolved' | 'read' | 'upsertFromSync' | 'replaceSnapshotPreservingPending'>
  & Partial<Pick<LocalRepository, 'resolveRejectedSubjectDelete' | 'resolveRejectedTaskMutation' | 'resolveRejectedSubjectMutation' | 'resolveRejectedSourceMutation'>>

type SyncApi = {
  pushChanges(input: { serverDeviceId: string; mutations: LocalMutation[] }, scope?: SyncRequestScopeTicket): Promise<SyncPushResponse>
  pullChanges(input: { cursor?: string; limit: number }, scope?: SyncRequestScopeTicket): Promise<SyncPullResponse>
  getSnapshot(scope?: SyncRequestScopeTicket): Promise<SyncSnapshotResponse>
}

export interface SyncCycleInput {
  repository: SyncRepository
  api: SyncApi
  serverDeviceId: string
  scope?: SyncRequestScopeTicket
  isCurrent?: () => boolean
}

export interface SyncCycleResult {
  changedResourceTypes: ReadonlySet<SyncResourceType>
  cursor: string | null
  ordinarySettled: number
  rejectedTaskIds: string[]
  rejectedSubjectCreates?: RejectedSubjectCreate[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resourceVersion(value: unknown, fallback: number): number {
  return isRecord(value) && typeof value.version === 'number' ? value.version : fallback
}

function resourceKey(resourceType: string, resourceId: string): string {
  return `${resourceType}\u0000${resourceId}`
}

function assertCurrent(isCurrent?: () => boolean): void {
  if (isCurrent && !isCurrent()) {
    const error = new Error('SYNC_SCOPE_CHANGED') as Error & { code: string }
    error.code = 'SYNC_SCOPE_CHANGED'
    throw error
  }
}

function snapshotItems(snapshot: SyncSnapshotResponse): Array<{
  resourceType: SyncResourceType
  resourceId: string
  version: number
  deletedAt: string | null
  value: unknown
}> {
  const groups: Array<[SyncResourceType, unknown[]]> = [
    ['SUBJECT', Array.isArray(snapshot.subjects) ? snapshot.subjects : []],
    ['SOURCE', Array.isArray(snapshot.sources) ? snapshot.sources : []],
    ['KNOWLEDGE_BLOCK', Array.isArray(snapshot.knowledgeBlocks) ? snapshot.knowledgeBlocks : []],
    ['TASK', Array.isArray(snapshot.tasks) ? snapshot.tasks : []],
    ['RELATION', Array.isArray(snapshot.relations) ? snapshot.relations : []],
    ['NOTE', Array.isArray(snapshot.notes) ? snapshot.notes : []],
  ]
  return groups.flatMap(([resourceType, values]) => values.flatMap((value) => {
    const resourceId = isRecord(value) && typeof value.id === 'string' ? value.id : null
    if (!resourceId) return []
    return [{
      resourceType,
      resourceId,
      version: resourceVersion(value, 0),
      deletedAt: isRecord(value) && typeof value.deletedAt === 'string' ? value.deletedAt : null,
      value,
    }]
  }))
}

function changeValue(change: SyncChange, current: LocalEntity<unknown> | null): unknown {
  return change.payload ?? current?.value ?? {}
}

export function latestChangesByResource(changes: SyncChange[]): SyncChange[] {
  const latest = new Map<string, SyncChange>()
  for (const change of changes) latest.set(resourceKey(change.resourceType, change.resourceId), change)
  return [...latest.values()]
}

export async function applyPullPage(
  repository: SyncRepository,
  changes: SyncChange[],
  checkCurrent: () => void = () => {},
): Promise<Set<SyncResourceType>> {
  checkCurrent()
  const unresolved = await repository.listUnresolved()
  checkCurrent()
  const protectedResources = new Set<string>()
  const knowledgeBlockConflicts = new Set<string>()
  const noteConflicts = new Set<string>()
  for (const mutation of unresolved) {
    protectedResources.add(resourceKey(mutation.resourceType, mutation.resourceId))
    if (mutation.resourceType === 'KNOWLEDGE_BLOCK' && mutation.mutationType === 'UPDATE'
      && ((mutation.status === 'conflict' && mutation.error === 'RESOURCE_VERSION_CONFLICT')
        || (mutation.status === 'error' && mutation.error === 'RESOURCE_NOT_FOUND'))) {
      knowledgeBlockConflicts.add(mutation.resourceId)
    }
    if (mutation.resourceType === 'NOTE' && mutation.mutationType === 'UPDATE'
      && ((mutation.status === 'conflict' && mutation.error === 'RESOURCE_VERSION_CONFLICT')
        || (mutation.status === 'error' && (mutation.error === 'RESOURCE_VERSION_CONFLICT'
          || mutation.error === 'RESOURCE_NOT_FOUND' || mutation.error === 'RESOURCE_DELETED')))) {
      noteConflicts.add(mutation.resourceId)
    }
  }
  const changed = new Set<SyncResourceType>()
  for (const change of latestChangesByResource(changes)) {
    checkCurrent()
    if (protectedResources.has(resourceKey(change.resourceType, change.resourceId))
      && !(change.resourceType === 'KNOWLEDGE_BLOCK' && knowledgeBlockConflicts.has(change.resourceId))
      && !(change.resourceType === 'NOTE' && noteConflicts.has(change.resourceId))) continue
    const current = await repository.read(change.resourceType, change.resourceId)
    checkCurrent()
    const deletedAt = change.mutationType === 'DELETE'
      ? change.deletedAt ?? new Date().toISOString()
      : change.mutationType === 'RESTORE' ? null : change.deletedAt
    const applied = await repository.upsertFromSync(change.resourceType, change.resourceId, changeValue(change, current), {
      version: change.version,
      deletedAt,
      syncStatus: 'synced',
    })
    checkCurrent()
    if (applied) changed.add(change.resourceType)
  }
  return changed
}

async function settlePushResult(
  repository: SyncRepository,
  mutation: LocalMutation,
  result: SyncMutationResponse,
  checkCurrent: () => void,
): Promise<boolean> {
  checkCurrent()
  if (!result.decision || result.decision === 'PROCESSING' || result.mutationType !== mutation.mutationType) return false
  const status = result.decision === 'APPLIED' ? 'applied'
    : result.decision === 'CONFLICT' ? 'conflict' : 'error'
  const version = resourceVersion(result.current, -1)
  const settled = await repository.settleMutation({
    clientMutationId: mutation.clientMutationId,
    resourceType: mutation.resourceType,
    resourceId: mutation.resourceId,
    mutationType: mutation.mutationType,
    status,
    error: result.decision === 'APPLIED' ? undefined : result.code,
    remoteValue: result.current,
    remoteVersion: Number.isInteger(version) && version >= 0 ? version : undefined,
  })
  checkCurrent()
  return settled
}

async function pullToCursor(
  repository: SyncRepository,
  api: SyncApi,
  scope: SyncRequestScopeTicket | undefined,
  checkCurrent: () => void,
): Promise<{ cursor: string | null; changedResourceTypes: Set<SyncResourceType> }> {
  checkCurrent()
  const state = await repository.getSyncState()
  checkCurrent()
  const changedResourceTypes = new Set<SyncResourceType>()
  if (state.resetRequired || state.cursor === null) {
    const snapshot = await api.getSnapshot(scope)
    checkCurrent()
    await repository.replaceSnapshotPreservingPending(snapshotItems(snapshot))
    checkCurrent()
    await repository.saveCursor(snapshot.snapshotCursor, false)
    checkCurrent()
    return { cursor: snapshot.snapshotCursor, changedResourceTypes: new Set(SYNC_RESOURCE_TYPES) }
  }
  let cursor: string | null = state.cursor
  let hasMore = true
  while (hasMore) {
    checkCurrent()
    const response = await api.pullChanges({ ...(cursor ? { cursor } : {}), limit: 100 }, scope)
    checkCurrent()
    if (response.resetRequired) {
      const snapshot = await api.getSnapshot(scope)
      checkCurrent()
      await repository.replaceSnapshotPreservingPending(snapshotItems(snapshot))
      checkCurrent()
      await repository.saveCursor(snapshot.snapshotCursor, false)
      checkCurrent()
      return { cursor: snapshot.snapshotCursor, changedResourceTypes: new Set(SYNC_RESOURCE_TYPES) }
    }
    for (const resourceType of await applyPullPage(repository, response.changes, checkCurrent)) changedResourceTypes.add(resourceType)
    checkCurrent()
    const previousCursor = cursor
    cursor = response.nextCursor
    await repository.saveCursor(cursor, false)
    checkCurrent()
    hasMore = response.hasMore && cursor !== previousCursor
  }
  return { cursor, changedResourceTypes }
}

export async function runSyncCycle(input: SyncCycleInput): Promise<SyncCycleResult> {
  const checkCurrent = (): void => assertCurrent(input.isCurrent ?? input.scope?.isCurrent)
  checkCurrent()
  const changedResourceTypes = new Set<SyncResourceType>()
  const rejectedTaskIds = new Set<string>()
  const rejectedSubjectCreates: RejectedSubjectCreate[] = []
  let ordinarySettled = 0
  const claimed = orderMutationsForPush(await input.repository.claimPending(200))
  checkCurrent()
  if (claimed.length > 0) {
    const pushed = await input.api.pushChanges({ serverDeviceId: input.serverDeviceId, mutations: claimed }, input.scope)
    checkCurrent()
    for (const result of pushed.results) {
      checkCurrent()
      const claimedMutation = result.clientMutationId
        ? claimed.find((mutation) => mutation.clientMutationId === result.clientMutationId)
        : undefined
      if (!claimedMutation) continue
      if (!result.resourceType || result.resourceType !== claimedMutation.resourceType
        || result.resourceId !== claimedMutation.resourceId) continue
      const isTaskConflictOrRejection = claimedMutation.resourceType === 'TASK' && claimedMutation.mutationType !== 'CREATE'
        && (result.decision === 'CONFLICT' || result.decision === 'REJECTED')
      const isSourceConflictOrRejection = claimedMutation.resourceType === 'SOURCE' && claimedMutation.mutationType !== 'CREATE'
        && (result.decision === 'CONFLICT' || result.decision === 'REJECTED')
      const isSubjectUpdateRejection = claimedMutation.resourceType === 'SUBJECT' && claimedMutation.mutationType === 'UPDATE'
        && (result.decision === 'CONFLICT' || result.decision === 'REJECTED')
      if ((isTaskConflictOrRejection || isSourceConflictOrRejection || isSubjectUpdateRejection)
        && result.mutationType === claimedMutation.mutationType) {
        const isNotFoundOrDeleted = result.code === 'RESOURCE_NOT_FOUND' || result.code === 'RESOURCE_DELETED'
        if (claimedMutation.resourceType === 'TASK' && result.decision === 'REJECTED' && !isNotFoundOrDeleted) {
          rejectedTaskIds.add(claimedMutation.resourceId)
        }
        const canResolveFromSnapshot = claimedMutation.resourceType === 'SUBJECT'
          ? Boolean(input.repository.resolveRejectedSubjectMutation)
          : claimedMutation.resourceType === 'SOURCE'
            ? Boolean(input.repository.resolveRejectedSourceMutation)
            : Boolean(input.repository.resolveRejectedTaskMutation)
        const skipSnapshotForNotFound = isNotFoundOrDeleted
          && !(claimedMutation.resourceType === 'SOURCE' && claimedMutation.mutationType === 'UPDATE')
        if (!skipSnapshotForNotFound && canResolveFromSnapshot) {
          const [currentRow, unresolvedForResource] = await Promise.all([
            input.repository.read(claimedMutation.resourceType, claimedMutation.resourceId),
            input.repository.listUnresolved(claimedMutation.resourceType),
          ])
          checkCurrent()
          const inlineSnapshot = claimedMutation.resourceType === 'SUBJECT'
            ? asSubjectConflictSnapshot(result.current, claimedMutation.resourceId)
            : claimedMutation.resourceType === 'SOURCE'
              ? asSourceConflictSnapshot(result.current, claimedMutation.resourceId)
              : asTaskConflictSnapshot(result.current, claimedMutation.resourceId)
          const canConvergeInlineCode = (result.decision === 'CONFLICT' && result.code === 'RESOURCE_VERSION_CONFLICT')
            || (result.decision === 'REJECTED' && result.code === 'MUTATION_REJECTED')
          const hasInlineConvergence = Boolean(
            canConvergeInlineCode && inlineSnapshot && inlineSnapshot.version >= (currentRow?.version ?? 0),
          )
          const hasQueuedSuccessor = unresolvedForResource.some(
            (item) => item.resourceId === claimedMutation.resourceId && item.clientMutationId !== claimedMutation.clientMutationId,
          )
          if (!hasInlineConvergence && !hasQueuedSuccessor) {
            const snapshot = await input.api.getSnapshot(input.scope)
            checkCurrent()
            const items = snapshotItems(snapshot)
            const snapshotResource = items.find(
              (item) => item.resourceType === claimedMutation.resourceType && item.resourceId === claimedMutation.resourceId,
            ) ?? null
            const reconciled = claimedMutation.resourceType === 'SUBJECT'
              ? await input.repository.resolveRejectedSubjectMutation!({
                clientMutationId: claimedMutation.clientMutationId,
                error: result.code ?? 'MUTATION_REJECTED',
                snapshotSubject: snapshotResource,
              })
              : claimedMutation.resourceType === 'SOURCE'
                ? await input.repository.resolveRejectedSourceMutation!({
                  clientMutationId: claimedMutation.clientMutationId,
                  error: result.code ?? 'MUTATION_REJECTED',
                  snapshotSource: snapshotResource,
                })
                : await input.repository.resolveRejectedTaskMutation!({
                  clientMutationId: claimedMutation.clientMutationId,
                  error: result.code ?? 'MUTATION_REJECTED',
                  snapshotTask: snapshotResource,
                })
            checkCurrent()
            if (reconciled) {
              ordinarySettled += 1
              await input.repository.replaceSnapshotPreservingPending(items)
              checkCurrent()
              await input.repository.saveCursor(snapshot.snapshotCursor, false)
              checkCurrent()
              for (const type of SYNC_RESOURCE_TYPES) changedResourceTypes.add(type)
            }
            continue
          }
        }
      }
      if (!await settlePushResult(input.repository, claimedMutation, result, checkCurrent)) continue
      ordinarySettled += 1
      if (result.decision === 'APPLIED' || result.resourceType === 'TASK'
        || (result.resourceType === 'SOURCE' && (result.decision === 'REJECTED' || result.decision === 'CONFLICT'))
        || (result.resourceType === 'SUBJECT' && (result.decision === 'REJECTED' || result.decision === 'CONFLICT') && claimedMutation.mutationType !== 'DELETE')
        || ((result.resourceType === 'KNOWLEDGE_BLOCK' || result.resourceType === 'NOTE')
          && (claimedMutation.mutationType === 'UPDATE' || claimedMutation.mutationType === 'DELETE'))
        || (result.resourceType === 'NOTE' && claimedMutation.mutationType === 'CREATE')) {
        changedResourceTypes.add(result.resourceType)
      }
      if (claimedMutation.resourceType === 'SUBJECT' && claimedMutation.mutationType === 'CREATE'
        && (result.decision === 'REJECTED' || result.decision === 'CONFLICT')) {
        rejectedSubjectCreates.push({
          id: claimedMutation.resourceId,
          name: isRecord(claimedMutation.payload) && typeof claimedMutation.payload.name === 'string'
            ? claimedMutation.payload.name
            : undefined,
          code: result.code,
        })
      }
      const rejectedSubjectDelete = claimedMutation.resourceType === 'SUBJECT'
        && claimedMutation.mutationType === 'DELETE'
        && result.decision !== 'APPLIED'
        && result.decision !== 'PROCESSING'
      if (rejectedSubjectDelete && input.repository.resolveRejectedSubjectDelete) {
        checkCurrent()
        const restored = await input.repository.resolveRejectedSubjectDelete({
          clientMutationId: claimedMutation.clientMutationId,
          remoteValue: result.current,
          remoteVersion: resourceVersion(result.current, claimedMutation.baseVersion),
        })
        checkCurrent()
        if (restored) {
          // A rejected parent cascade must be reconciled from a fresh server
          // snapshot. This repopulates remote children and prevents startup
          // hydration from immediately re-tombstoning the restored Subject.
          const snapshot = await input.api.getSnapshot(input.scope)
          checkCurrent()
          await input.repository.replaceSnapshotPreservingPending(snapshotItems(snapshot))
          checkCurrent()
          await input.repository.saveCursor(snapshot.snapshotCursor, false)
          checkCurrent()
          changedResourceTypes.add('SUBJECT')
          changedResourceTypes.add('SOURCE')
          changedResourceTypes.add('KNOWLEDGE_BLOCK')
          changedResourceTypes.add('TASK')
          changedResourceTypes.add('RELATION')
          changedResourceTypes.add('NOTE')
        }
      }
    }
  }
  const pulled = await pullToCursor(input.repository, input.api, input.scope, checkCurrent)
  checkCurrent()
  for (const resourceType of pulled.changedResourceTypes) changedResourceTypes.add(resourceType)
  return {
    changedResourceTypes,
    cursor: pulled.cursor,
    ordinarySettled,
    rejectedTaskIds: [...rejectedTaskIds],
    ...(rejectedSubjectCreates.length > 0 ? { rejectedSubjectCreates } : {}),
  }
}
