import { getClientRuntimeConfig, resolveWebsocketUrl, type RuntimeConfig } from '../config/runtime.ts'
import {
  CoreRealtimeController,
  type RealtimeEvent,
  type RealtimeStatus,
  type RealtimeWebSocketLike,
  type TicketResponseLike,
} from './localCore.ts'

export type { RealtimeStatus, TicketResponseLike }

export interface RealtimeControllerOptions {
  getServerDeviceId?: () => string
  requestTicket?: () => Promise<TicketResponseLike>
  getRuntimeConfig?: () => RuntimeConfig
  websocketFactory?: (url: string) => RealtimeWebSocketLike | WebSocket
  onEvent?: (event: RealtimeEvent) => void
  onSyncSignal?: (reason: string, event?: RealtimeEvent) => void
  onStatusChange?: (status: RealtimeStatus) => void
  requestSync?: (event?: RealtimeEvent) => Promise<void> | void
  initialCursor?: string | null
  maxRetryDelayMs?: number
}

async function defaultRequestTicket(): Promise<TicketResponseLike> {
  const { requestRealtimeTicket } = await import('../api/realtime.ts')
  return requestRealtimeTicket()
}

async function requestStoreSync(event?: RealtimeEvent): Promise<void> {
  try {
    const { useSyncStore, hasActiveRealtimeEventSyncListener } = await import('../store/useSyncStore.ts')
    if (
      event !== undefined
      && typeof window !== 'undefined'
      && typeof window.dispatchEvent === 'function'
      && hasActiveRealtimeEventSyncListener()
    ) {
      return
    }
    const syncStore = useSyncStore()
    if (event && typeof syncStore.requestRealtimeEventSync === 'function') {
      syncStore.requestRealtimeEventSync(event)
      return
    }
    if (typeof syncStore.requestBackgroundSync === 'function') {
      syncStore.requestBackgroundSync('realtime')
    }
  } catch {
    // Pinia store or syncStore not initialized
  }
}

export class RealtimeController extends CoreRealtimeController {
  constructor(options: RealtimeControllerOptions = {}) {
    const runtimeConfigProvider = options.getRuntimeConfig ?? getClientRuntimeConfig
    const customOnStatusChange = options.onStatusChange
    const customOnEvent = options.onEvent
    super({
      getServerDeviceId: options.getServerDeviceId,
      requestTicket: options.requestTicket ?? defaultRequestTicket,
      resolveWebsocketUrl: (relativeOrAbsolute) => resolveWebsocketUrl(relativeOrAbsolute, runtimeConfigProvider()),
      websocketFactory: options.websocketFactory,
      onStatusChange: (newStatus) => {
        customOnStatusChange?.(newStatus)
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try {
            window.dispatchEvent(new CustomEvent('auralis-realtime-status', { detail: newStatus }))
          } catch {
            // Ignore status event dispatch errors
          }
        }
      },
      onEvent: (realtimeEvent) => {
        customOnEvent?.(realtimeEvent)
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try {
            window.dispatchEvent(new CustomEvent('auralis-realtime-event', { detail: realtimeEvent }))
          } catch {
            // Ignore event dispatch errors
          }
        }
      },
      onSyncSignal: options.onSyncSignal,
      requestSync: options.requestSync ?? requestStoreSync,
      initialCursor: options.initialCursor,
      maxRetryDelayMs: options.maxRetryDelayMs,
    })
  }
}

export const realtimeController = new RealtimeController()
