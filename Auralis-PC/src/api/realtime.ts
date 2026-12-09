import request, { buildScopedRequestConfig, type ScopedRequestOptions } from './request.ts'
import type { components } from './generated/schema.ts'

export type TicketResponse = components['schemas']['TicketResponse']

export async function requestRealtimeTicket(options?: ScopedRequestOptions): Promise<TicketResponse> {
  return request.post('/api/realtime/ticket', undefined, buildScopedRequestConfig(options)) as unknown as Promise<TicketResponse>
}

export const realtimeApi = {
  requestRealtimeTicket,
}

export default realtimeApi
