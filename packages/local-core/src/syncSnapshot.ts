import type { LocalMutation } from './types.ts'
import type {
  SyncChange,
  SyncMutationRequest,
  SyncPullResponse,
  SyncPushResponse,
  SyncRequestScopeTicket,
  SyncResourceType,
  SyncSnapshotPageQuery,
  SyncSnapshotPageResponse,
  SyncSnapshotResponse,
} from './syncPorts.ts'

export const SYNC_RESOURCE_TYPE_ORDER: readonly SyncResourceType[] = [
  'SUBJECT',
  'SOURCE',
  'KNOWLEDGE_BLOCK',
  'TASK',
  'NOTE',
]

const RESOURCE_TYPES = new Set<string>(SYNC_RESOURCE_TYPE_ORDER)
const PUSH_MUTATION_TYPES = new Set(['CREATE', 'UPDATE', 'DELETE', 'RESTORE'])
const PULL_MUTATION_TYPES = new Set(['CREATE', 'UPDATE', 'DELETE', 'RESTORE'])
const SNAPSHOT_PAGE_LIMIT = 500
const MAX_SNAPSHOT_PAGES_PER_TYPE = 500

function assertMutationValue<T extends string>(value: string, values: ReadonlySet<string>, label: string): T {
  if (!values.has(value)) throw new Error(`Unsupported sync ${label}: ${value}`)
  return value as T
}

export function toSyncMutationRequest(mutation: LocalMutation): SyncMutationRequest {
  return {
    clientMutationId: mutation.clientMutationId,
    resourceType: assertMutationValue(mutation.resourceType, RESOURCE_TYPES, 'resourceType'),
    resourceId: mutation.resourceId,
    mutationType: assertMutationValue(mutation.mutationType, PUSH_MUTATION_TYPES, 'mutationType'),
    baseVersion: mutation.baseVersion,
    payload: { ...mutation.payload },
  }
}

export function normalizeSyncChange(change: Partial<SyncChange>): SyncChange {
  if (!change.resourceType || !RESOURCE_TYPES.has(change.resourceType)) {
    throw new Error('Sync pull returned an invalid resourceType')
  }
  if (!change.resourceId || !change.mutationType || !PULL_MUTATION_TYPES.has(change.mutationType)) {
    throw new Error('Sync pull returned an invalid resource identity or mutationType')
  }
  return {
    cursor: change.cursor ?? null,
    resourceType: change.resourceType,
    resourceId: change.resourceId,
    mutationType: change.mutationType,
    version: Number(change.version ?? 0),
    deletedAt: change.deletedAt ?? null,
    payload: change.payload ?? null,
    createdAt: change.createdAt ?? null,
  }
}

export function normalizeSyncPullResponse(response: Partial<SyncPullResponse>): SyncPullResponse {
  return {
    changes: Array.isArray(response.changes) ? response.changes.map((change) => normalizeSyncChange(change)) : [],
    nextCursor: response.nextCursor ?? null,
    hasMore: response.hasMore === true,
    resetRequired: response.resetRequired === true,
  }
}

export function normalizeSyncPushResponse(response: Partial<SyncPushResponse>): SyncPushResponse {
  return {
    results: Array.isArray(response.results) ? response.results : [],
    serverCursor: response.serverCursor ?? null,
  }
}

export function normalizeSyncSnapshotPageResponse(
  response: Partial<SyncSnapshotPageResponse>,
  expectedType: SyncResourceType,
): SyncSnapshotPageResponse {
  const resourceType = response.resourceType ?? expectedType
  if (!RESOURCE_TYPES.has(resourceType)) {
    throw new Error(`Sync snapshot page returned an invalid resourceType: ${String(response.resourceType)}`)
  }
  return {
    latestCursor: typeof response.latestCursor === 'string' && response.latestCursor.trim() ? response.latestCursor : null,
    resourceType,
    items: Array.isArray(response.items) ? response.items : [],
    nextCursor: typeof response.nextCursor === 'string' && response.nextCursor.trim() ? response.nextCursor : null,
    hasMore: response.hasMore === true,
  }
}

export async function fetchPaginatedSnapshot(
  getSnapshotPage: (query: SyncSnapshotPageQuery, scope?: SyncRequestScopeTicket) => Promise<SyncSnapshotPageResponse>,
  scope?: SyncRequestScopeTicket,
): Promise<SyncSnapshotResponse> {
  // Anchor snapshotCursor strictly from the very first page's latestCursor so
  // subsequent incremental pulls replay any concurrent writes made while paging.
  let snapshotCursor: string | null = null
  const buckets: Record<SyncResourceType, unknown[]> = {
    SUBJECT: [],
    SOURCE: [],
    KNOWLEDGE_BLOCK: [],
    TASK: [],
    NOTE: [],
  }

  for (const resourceType of SYNC_RESOURCE_TYPE_ORDER) {
    let cursor: string | undefined
    let pageCount = 0
    while (true) {
      pageCount += 1
      if (pageCount > MAX_SNAPSHOT_PAGES_PER_TYPE) {
        throw new Error(`Sync snapshot pagination exceeded max page bound for ${resourceType}`)
      }
      const page = await getSnapshotPage({
        resourceType,
        ...(cursor ? { cursor } : {}),
        limit: SNAPSHOT_PAGE_LIMIT,
      }, scope)
      if (snapshotCursor === null && page.latestCursor) {
        snapshotCursor = page.latestCursor
      }
      buckets[resourceType].push(...page.items)
      if (!page.hasMore) break
      if (!page.nextCursor || page.nextCursor === cursor) {
        throw new Error(`Sync snapshot pagination returned an invalid nextCursor for ${resourceType}`)
      }
      cursor = page.nextCursor
    }
  }

  return {
    snapshotCursor,
    subjects: buckets.SUBJECT,
    sources: buckets.SOURCE,
    knowledgeBlocks: buckets.KNOWLEDGE_BLOCK,
    tasks: buckets.TASK,
    notes: buckets.NOTE,
  }
}
