import request from './request'
import type { SyncRequestScopeTicket, SyncScopedAxiosRequestConfig } from './request'
import type { LocalMutation } from '@/types/api'
import type {
  SyncChange,
  SyncMutationRequest,
  SyncPullQuery,
  SyncPullResponse,
  SyncPushResponse,
  SyncResourceType,
  SyncSnapshotPageQuery,
  SyncSnapshotPageResponse,
  SyncSnapshotResponse,
} from '@/types/sync'

const RESOURCE_TYPE_ORDER: readonly SyncResourceType[] = [
  'SUBJECT',
  'SOURCE',
  'KNOWLEDGE_BLOCK',
  'TASK',
  'RELATION',
  'NOTE',
]
const RESOURCE_TYPES = new Set(RESOURCE_TYPE_ORDER)
const PUSH_MUTATION_TYPES = new Set(['CREATE', 'UPDATE', 'DELETE', 'RESTORE'])
const PULL_MUTATION_TYPES = new Set(['CREATE', 'UPDATE', 'DELETE', 'RESTORE'])
const SNAPSHOT_PAGE_LIMIT = 500
const MAX_SNAPSHOT_PAGES_PER_TYPE = 500

function assertMutationValue<T extends string>(value: string, values: Set<string>, label: string): T {
  if (!values.has(value)) throw new Error(`Unsupported sync ${label}: ${value}`)
  return value as T
}

function toMutationRequest(mutation: LocalMutation): SyncMutationRequest {
  return {
    clientMutationId: mutation.clientMutationId,
    resourceType: assertMutationValue(mutation.resourceType, RESOURCE_TYPES, 'resourceType'),
    resourceId: mutation.resourceId,
    mutationType: assertMutationValue(mutation.mutationType, PUSH_MUTATION_TYPES, 'mutationType') as SyncMutationRequest['mutationType'],
    baseVersion: mutation.baseVersion,
    payload: { ...mutation.payload },
  }
}

function normalizeChange(change: Partial<SyncChange>): SyncChange {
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

function normalizePullResponse(response: Partial<SyncPullResponse>): SyncPullResponse {
  return {
    changes: Array.isArray(response.changes) ? response.changes.map((change) => normalizeChange(change)) : [],
    nextCursor: response.nextCursor ?? null,
    hasMore: response.hasMore === true,
    resetRequired: response.resetRequired === true,
  }
}

function normalizePushResponse(response: Partial<SyncPushResponse>): SyncPushResponse {
  return {
    results: Array.isArray(response.results) ? response.results : [],
    serverCursor: response.serverCursor ?? null,
  }
}

function normalizeSnapshotPageResponse(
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

export const useSyncApi = {
  async pullChanges(input: SyncPullQuery = {}, scope?: SyncRequestScopeTicket): Promise<SyncPullResponse> {
    const config = scope
      ? { params: input, __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig
      : { params: input }
    const response = await request.get('/api/sync/pull', config) as unknown as Partial<SyncPullResponse>
    return normalizePullResponse(response)
  },

  async pushChanges(input: { serverDeviceId: string; mutations: LocalMutation[] }, scope?: SyncRequestScopeTicket): Promise<SyncPushResponse> {
    const response = await request.post('/api/sync/push', {
      serverDeviceId: input.serverDeviceId,
      mutations: input.mutations.map(toMutationRequest),
    }, scope ? { __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig : undefined) as unknown as Partial<SyncPushResponse>
    return normalizePushResponse(response)
  },

  async getSnapshotPage(input: SyncSnapshotPageQuery, scope?: SyncRequestScopeTicket): Promise<SyncSnapshotPageResponse> {
    const config = scope
      ? { params: input, __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig
      : { params: input }
    const response = await request.get('/api/sync/snapshot/pages', config) as unknown as Partial<SyncSnapshotPageResponse>
    return normalizeSnapshotPageResponse(response, input.resourceType)
  },

  async getSnapshot(scope?: SyncRequestScopeTicket): Promise<SyncSnapshotResponse> {
    // Anchor snapshotCursor strictly from the very first page's latestCursor so
    // subsequent incremental pulls replay any concurrent writes made while paging.
    let snapshotCursor: string | null = null
    const buckets: Record<SyncResourceType, unknown[]> = {
      SUBJECT: [],
      SOURCE: [],
      KNOWLEDGE_BLOCK: [],
      TASK: [],
      RELATION: [],
      NOTE: [],
    }

    for (const resourceType of RESOURCE_TYPE_ORDER) {
      let cursor: string | undefined
      let pageCount = 0
      while (true) {
        pageCount += 1
        if (pageCount > MAX_SNAPSHOT_PAGES_PER_TYPE) {
          throw new Error(`Sync snapshot pagination exceeded max page bound for ${resourceType}`)
        }
        const page = await useSyncApi.getSnapshotPage({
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
      relations: buckets.RELATION,
      notes: buckets.NOTE,
    }
  },
}

export const pullChanges = useSyncApi.pullChanges
export const pushChanges = useSyncApi.pushChanges
export const getSnapshotPage = useSyncApi.getSnapshotPage
export const getSnapshot = useSyncApi.getSnapshot
