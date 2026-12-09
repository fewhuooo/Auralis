import request from './request'
import type { SyncRequestScopeTicket, SyncScopedAxiosRequestConfig } from './request'
import type { LocalMutation } from '@/types/api'
import {
  fetchPaginatedSnapshot,
  normalizeSyncPullResponse,
  normalizeSyncPushResponse,
  normalizeSyncSnapshotPageResponse,
  toSyncMutationRequest,
} from '@/services/localCore'
import type {
  SyncPullQuery,
  SyncPullResponse,
  SyncPushResponse,
  SyncSnapshotPageQuery,
  SyncSnapshotPageResponse,
  SyncSnapshotResponse,
} from '@/types/sync'

export const useSyncApi = {
  async pullChanges(input: SyncPullQuery = {}, scope?: SyncRequestScopeTicket): Promise<SyncPullResponse> {
    const config = scope
      ? { params: input, __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig
      : { params: input }
    const response = await request.get('/api/sync/pull', config) as unknown as Partial<SyncPullResponse>
    return normalizeSyncPullResponse(response)
  },

  async pushChanges(input: { serverDeviceId: string; mutations: LocalMutation[] }, scope?: SyncRequestScopeTicket): Promise<SyncPushResponse> {
    const response = await request.post('/api/sync/push', {
      serverDeviceId: input.serverDeviceId,
      mutations: input.mutations.map(toSyncMutationRequest),
    }, scope ? { __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig : undefined) as unknown as Partial<SyncPushResponse>
    return normalizeSyncPushResponse(response)
  },

  async getSnapshotPage(input: SyncSnapshotPageQuery, scope?: SyncRequestScopeTicket): Promise<SyncSnapshotPageResponse> {
    const config = scope
      ? { params: input, __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig
      : { params: input }
    const response = await request.get('/api/sync/snapshot/pages', config) as unknown as Partial<SyncSnapshotPageResponse>
    return normalizeSyncSnapshotPageResponse(response, input.resourceType)
  },

  async getSnapshot(scope?: SyncRequestScopeTicket): Promise<SyncSnapshotResponse> {
    return fetchPaginatedSnapshot((query, pageScope) => useSyncApi.getSnapshotPage(query, pageScope), scope)
  },
}

export const pullChanges = useSyncApi.pullChanges
export const pushChanges = useSyncApi.pushChanges
export const getSnapshotPage = useSyncApi.getSnapshotPage
export const getSnapshot = useSyncApi.getSnapshot
