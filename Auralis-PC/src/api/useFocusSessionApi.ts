import request from './request.ts'
import type { components } from './generated/schema.ts'
import type { SyncRequestScopeTicket, SyncScopedAxiosRequestConfig } from './request.ts'
import type { FocusSessionEvent } from '@/services/pomodoroSessionRuntime'

export type FocusSessionView = components['schemas']['FocusSessionView']
export type FocusSessionPage = components['schemas']['FocusSessionPage']

export interface FocusSessionListQuery {
  afterSeq?: number
  limit?: number
}

function scopedConfig(scope?: SyncRequestScopeTicket): SyncScopedAxiosRequestConfig | undefined {
  return scope ? { __auralisSyncScope: scope } : undefined
}

export const useFocusSessionApi = {
  create(event: FocusSessionEvent, scope?: SyncRequestScopeTicket): Promise<FocusSessionView> {
    return request.post('/api/focus-sessions', event, scopedConfig(scope)) as unknown as Promise<FocusSessionView>
  },
  list(params: FocusSessionListQuery = {}, scope?: SyncRequestScopeTicket): Promise<FocusSessionPage> {
    const config: SyncScopedAxiosRequestConfig = scope
      ? { params, __auralisSyncScope: scope }
      : { params }
    return request.get('/api/focus-sessions', config) as unknown as Promise<FocusSessionPage>
  },
}

export const createFocusSession = useFocusSessionApi.create
export const listFocusSessions = useFocusSessionApi.list
