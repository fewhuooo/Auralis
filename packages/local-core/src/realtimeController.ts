import {
  dedupeEventKey,
  isNewerCursor,
  normalizeCursor,
  type RealtimeEvent,
  type RealtimeEventLike,
} from './protocol.ts'

export type RealtimeStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'

export interface TicketResponseLike {
  ticket?: string
  expiresAt?: string
  websocketUrl?: string
}

export interface RealtimeMessageEventLike {
  readonly data: unknown
}

export interface RealtimeWebSocketLike {
  readonly readyState: number
  onopen: ((event: never) => void) | null
  onmessage: ((event: never) => void) | null
  onerror: ((event: never) => void) | null
  onclose: ((event: never) => void) | null
  close(code?: number, reason?: string): void
}

export interface CoreRealtimeControllerOptions {
  getServerDeviceId?: () => string
  requestTicket: () => Promise<TicketResponseLike>
  resolveWebsocketUrl: (relativeOrAbsolute: string) => string
  websocketFactory?: (url: string) => RealtimeWebSocketLike
  onEvent?: (event: RealtimeEvent) => void
  onSyncSignal?: (reason: string, event?: RealtimeEvent) => void
  onStatusChange?: (status: RealtimeStatus) => void
  requestSync?: (event?: RealtimeEvent) => Promise<void> | void
  initialCursor?: string | null
  maxRetryDelayMs?: number
}

export class CoreRealtimeController {
  private ws: RealtimeWebSocketLike | null = null
  private isStopped = true
  private isConnecting = false
  private attemptGeneration = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private ticketExpiryTimer: ReturnType<typeof setTimeout> | null = null
  private retryCount = 0
  private currentCursor: string | null = null
  private readonly cursorsByType = new Map<string, string>()
  private readonly seenEvents = new Set<string>()
  private readonly maxSeenEvents = 1000
  private status: RealtimeStatus = 'disconnected'

  private readonly getServerDeviceId: () => string
  private readonly requestTicket: () => Promise<TicketResponseLike>
  private readonly resolveWebsocketUrlFn: (relativeOrAbsolute: string) => string
  private readonly websocketFactory: (url: string) => RealtimeWebSocketLike
  private readonly onEvent?: (event: RealtimeEvent) => void
  private readonly onSyncSignal?: (reason: string, event?: RealtimeEvent) => void
  private readonly onStatusChange?: (status: RealtimeStatus) => void
  private readonly requestSync: (event?: RealtimeEvent) => Promise<void> | void
  private readonly maxRetryDelayMs: number

  constructor(options: CoreRealtimeControllerOptions) {
    this.getServerDeviceId = options.getServerDeviceId ?? (() => '')
    this.requestTicket = options.requestTicket
    this.resolveWebsocketUrlFn = options.resolveWebsocketUrl
    this.websocketFactory =
      options.websocketFactory ??
      ((url: string) => {
        if (typeof WebSocket === 'undefined') {
          throw new Error('WebSocket is not available in the current environment')
        }
        return new WebSocket(url)
      })
    this.onEvent = options.onEvent
    this.onSyncSignal = options.onSyncSignal
    this.onStatusChange = options.onStatusChange
    this.requestSync = options.requestSync ?? (() => undefined)
    this.currentCursor = normalizeCursor(options.initialCursor)
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 30000
  }

  public getStatus(): RealtimeStatus {
    return this.status
  }

  public getCursor(): string | null {
    return this.currentCursor
  }

  public getCursorForType(eventType: string): string | null {
    return this.cursorsByType.get(eventType) ?? null
  }

  public setCursor(cursor: string | number | null | undefined): void {
    this.currentCursor = normalizeCursor(cursor)
  }

  private setStatus(newStatus: RealtimeStatus): void {
    if (this.status !== newStatus) {
      this.status = newStatus
      this.onStatusChange?.(newStatus)
    }
  }

  public start(): void {
    if (!this.isStopped && (this.isConnecting || (this.ws && this.ws.readyState === 1))) {
      return
    }
    this.isStopped = false
    this.retryCount = 0
    void this.connect()
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ticketExpiryTimer !== null) {
      clearTimeout(this.ticketExpiryTimer)
      this.ticketExpiryTimer = null
    }
  }

  private closeSocket(socket: RealtimeWebSocketLike | null): void {
    if (!socket) return
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    try {
      socket.close()
    } catch {
      // Ignore closing errors
    }
  }

  public stop(): void {
    this.attemptGeneration += 1
    this.isStopped = true
    this.isConnecting = false
    this.clearTimers()
    this.closeSocket(this.ws)
    this.ws = null
    this.retryCount = 0
    this.seenEvents.clear()
    this.currentCursor = null
    this.cursorsByType.clear()
    this.setStatus('disconnected')
  }

  public reconnect(): void {
    this.stop()
    this.start()
  }

  private async connect(): Promise<void> {
    if (this.isStopped) return

    const generation = ++this.attemptGeneration
    const isCurrentAttempt = (): boolean => !this.isStopped && this.attemptGeneration === generation

    this.clearTimers()
    this.closeSocket(this.ws)
    this.ws = null

    this.isConnecting = true
    this.setStatus(this.retryCount > 0 ? 'reconnecting' : 'connecting')

    try {
      this.getServerDeviceId()
      const ticketResponse = await this.requestTicket()

      if (!isCurrentAttempt()) return

      const ticket = ticketResponse?.ticket
      if (!ticket) {
        throw new Error('Realtime ticket response did not contain a ticket')
      }

      const relativeOrAbsolute =
        ticketResponse.websocketUrl || `/ws/events?ticket=${encodeURIComponent(ticket)}`

      const targetUrl = this.resolveWebsocketUrlFn(relativeOrAbsolute)

      // Ensure no access token or refresh token is present in the URL
      if (/[?&](?:token|accessToken|refreshToken)=/i.test(targetUrl)) {
        throw new Error('Security violation: Access token must not be included in WebSocket URL')
      }

      const websocketUrl = new URL(targetUrl)
      if (!/^wss?:$/i.test(websocketUrl.protocol)) {
        throw new Error('Realtime websocket URL must use ws or wss')
      }
      if (!websocketUrl.pathname.endsWith('/ws/events') || websocketUrl.searchParams.get('ticket') !== ticket) {
        throw new Error('Realtime websocket URL must target /ws/events with the issued ticket')
      }

      const expiresAtMs = ticketResponse.expiresAt ? Date.parse(ticketResponse.expiresAt) : null
      if (expiresAtMs !== null && Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
        throw new Error('Realtime ticket has already expired')
      }

      const socket = this.websocketFactory(targetUrl)
      if (!isCurrentAttempt()) {
        this.closeSocket(socket)
        return
      }
      this.ws = socket

      socket.onopen = () => {
        if (!isCurrentAttempt() || this.ws !== socket) {
          this.closeSocket(socket)
          return
        }
        const wasReconnect = this.retryCount > 0
        this.retryCount = 0
        this.isConnecting = false
        this.setStatus('connected')
        if (wasReconnect) void this.requestSync(undefined)
      }

      socket.onmessage = (event: RealtimeMessageEventLike) => {
        if (!isCurrentAttempt() || this.ws !== socket) return
        this.handleMessage(event.data)
      }

      socket.onerror = () => {
        // WebSocket error will trigger onclose
      }

      socket.onclose = () => {
        if (!isCurrentAttempt() || this.ws !== socket) return
        if (this.ticketExpiryTimer !== null) {
          clearTimeout(this.ticketExpiryTimer)
          this.ticketExpiryTimer = null
        }
        this.ws = null
        this.isConnecting = false
        this.scheduleReconnect(generation)
      }

      if (expiresAtMs !== null && Number.isFinite(expiresAtMs)) {
        if (this.ticketExpiryTimer !== null) {
          clearTimeout(this.ticketExpiryTimer)
          this.ticketExpiryTimer = null
        }
        this.ticketExpiryTimer = setTimeout(() => {
          if (!isCurrentAttempt() || this.ws !== socket) return
          try {
            socket.close(4001, 'realtime ticket expired')
          } catch {
            // The close handler still schedules a fresh ticket when available.
          }
        }, Math.max(0, expiresAtMs - Date.now()))
      }
    } catch {
      if (!isCurrentAttempt()) return
      this.isConnecting = false
      this.scheduleReconnect(generation)
    }
  }

  private scheduleReconnect(generation: number): void {
    if (this.isStopped || this.attemptGeneration !== generation) return
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.setStatus('reconnecting')
    const delay = Math.min(Math.pow(2, this.retryCount) * 1000, this.maxRetryDelayMs)
    this.retryCount++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.isStopped || this.attemptGeneration !== generation) return
      void this.connect()
    }, delay)
  }

  private handleMessage(data: unknown): void {
    if (!data) return

    let parsed: unknown
    if (typeof data === 'string') {
      try {
        parsed = JSON.parse(data)
      } catch {
        return
      }
    } else if (typeof data === 'object') {
      parsed = data
    } else {
      return
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return
    }

    const raw = parsed as Record<string, unknown>
    if (!raw.type || !raw.resourceType || !raw.resourceId) {
      return
    }

    const eventLike: RealtimeEventLike = {
      type: String(raw.type),
      resourceType: String(raw.resourceType),
      resourceId: String(raw.resourceId),
      cursor: (raw.cursor as string | number) ?? '',
      occurredAt: raw.occurredAt ? String(raw.occurredAt) : undefined,
    }

    const dedupeKey = dedupeEventKey(eventLike)
    if (this.seenEvents.has(dedupeKey)) {
      return
    }

    this.seenEvents.add(dedupeKey)
    if (this.seenEvents.size > this.maxSeenEvents) {
      const oldestKey = this.seenEvents.values().next().value
      if (oldestKey !== undefined) {
        this.seenEvents.delete(oldestKey)
      }
    }

    const normalizedCursor = normalizeCursor(eventLike.cursor)
    if (normalizedCursor !== null) {
      if (isNewerCursor(normalizedCursor, this.currentCursor)) {
        this.currentCursor = normalizedCursor
      }
      const typedCursor = this.cursorsByType.get(eventLike.type) ?? null
      if (isNewerCursor(normalizedCursor, typedCursor)) {
        this.cursorsByType.set(eventLike.type, normalizedCursor)
      }
    }

    const realtimeEvent: RealtimeEvent = {
      type: eventLike.type,
      resourceType: eventLike.resourceType,
      resourceId: eventLike.resourceId,
      cursor: normalizedCursor ?? '',
      occurredAt: eventLike.occurredAt ?? new Date().toISOString(),
    }

    this.onEvent?.(realtimeEvent)
    this.onSyncSignal?.('realtime', realtimeEvent)
    void this.requestSync(realtimeEvent)
  }
}
