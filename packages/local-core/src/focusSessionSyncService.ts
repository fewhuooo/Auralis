import type {
  FocusSessionRepository,
  RemoteFocusSessionItem,
} from './focusSessionRepository.ts'
import {
  extractApiErrorInfo,
  type FocusSessionApiItem,
  type FocusSessionApiPort,
  type SyncRequestScopeTicket,
} from './syncPorts.ts'

const MAX_FOCUS_PULL_PAGES = 500
const FOCUS_PULL_PAGE_LIMIT = 200
const TERMINAL_FOCUS_ERROR_CODES = new Set([
  'RESOURCE_NOT_FOUND',
  'RESOURCE_VERSION_CONFLICT',
  'VALIDATION_FAILED',
])

export interface FocusSessionSyncChangedDelta {
  sent: number
  pulled: number
  detached: boolean
}

export interface FocusSessionSyncServiceOptions {
  repository: FocusSessionRepository
  api: FocusSessionApiPort
  isOnline?: () => boolean
  onChanged?: (delta: FocusSessionSyncChangedDelta) => Promise<void> | void
  onWarn?: (message: string, error: unknown) => void
}

interface FocusSyncFlight<T> {
  scope: SyncRequestScopeTicket
  requested: boolean
  canContinueChecks: Array<() => boolean>
  promise: Promise<T>
}

export function toRemoteFocusSessionItem(
  view: FocusSessionApiItem | null | undefined,
): RemoteFocusSessionItem | null {
  if (!view || typeof view !== 'object') return null
  if (
    typeof view.clientSessionId !== 'string'
    || !view.clientSessionId.trim()
    || typeof view.startedAt !== 'string'
    || typeof view.endedAt !== 'string'
    || typeof view.durationSeconds !== 'number'
    || !Number.isFinite(view.durationSeconds)
  ) {
    return null
  }
  return {
    id: view.id,
    userSeq: view.userSeq ?? null,
    clientSessionId: view.clientSessionId,
    taskId: view.taskId ?? null,
    startedAt: view.startedAt,
    endedAt: view.endedAt,
    durationSeconds: Math.max(0, Math.floor(view.durationSeconds)),
    completed: Boolean(view.completed),
    createdAt: view.createdAt,
  }
}

export class FocusSessionSyncService {
  private readonly repository: FocusSessionRepository
  private readonly api: FocusSessionApiPort
  private readonly isOnline: () => boolean
  private readonly onChanged?: (delta: FocusSessionSyncChangedDelta) => Promise<void> | void
  private readonly onWarn?: (message: string, error: unknown) => void
  private flushFlight: FocusSyncFlight<{ sent: number; detached: boolean; lastError?: unknown }> | null = null
  private pullFlight: FocusSyncFlight<{ pulled: number }> | null = null

  constructor(options: FocusSessionSyncServiceOptions) {
    this.repository = options.repository
    this.api = options.api
    this.isOnline = options.isOnline
      ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
    this.onChanged = options.onChanged
    this.onWarn = options.onWarn
  }

  hasPendingTaskDependency(): Promise<boolean> {
    return this.repository.hasPendingTaskDependency()
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([this.flushFlight?.promise, this.pullFlight?.promise])
  }

  private async reconcileConflictedSession(
    clientSessionId: string,
    scope: SyncRequestScopeTicket,
    canFlightContinue: () => boolean,
  ): Promise<boolean> {
    try {
      let afterSeq = 0
      for (let pageIndex = 0; pageIndex < MAX_FOCUS_PULL_PAGES; pageIndex += 1) {
        if (!scope.isCurrent() || !canFlightContinue()) return false
        const page = await this.api.list({ afterSeq, limit: FOCUS_PULL_PAGE_LIMIT }, scope)
        if (!scope.isCurrent()) return false
        const validItems = (page.items ?? [])
          .map(toRemoteFocusSessionItem)
          .filter((item): item is RemoteFocusSessionItem => item !== null)
        const matched = validItems.find((item) => item.clientSessionId === clientSessionId)
        if (matched) {
          await this.repository.upsertFromServer([matched])
          return true
        }
        const nextSeq = typeof page.nextSeq === 'number' && Number.isFinite(page.nextSeq)
          ? Math.max(afterSeq, Math.floor(page.nextSeq))
          : afterSeq
        if (!page.hasMore || nextSeq <= afterSeq) return false
        afterSeq = nextSeq
      }
      return false
    } catch (error) {
      if (scope.isCurrent()) {
        this.onWarn?.('[FocusSessionSyncService] Conflicted focus session reconciliation deferred', error)
      }
      return false
    }
  }

  async flushPending(
    scope: SyncRequestScopeTicket,
    canContinue: () => boolean = () => true,
  ): Promise<{ sent: number; detached: boolean; lastError?: unknown }> {
    if (!scope.isCurrent() || !this.isOnline()) return { sent: 0, detached: false }
    if (this.flushFlight && this.flushFlight.scope.isCurrent()) {
      this.flushFlight.canContinueChecks.push(canContinue)
      this.flushFlight.requested = true
      return this.flushFlight.promise
    }
    const flight: FocusSyncFlight<{ sent: number; detached: boolean; lastError?: unknown }> = {
      scope,
      requested: false,
      canContinueChecks: [canContinue],
      promise: Promise.resolve().then(async () => {
        const canFlightContinue = () => flight.canContinueChecks.some((check) => check())
        let sent = 0
        let anyDetached = false
        let lastError: unknown = undefined
        do {
          flight.requested = false
          lastError = undefined
          const sentBeforeBatch = sent
          let detached = false
          for (const event of await this.repository.listPending()) {
            if (!scope.isCurrent() || !canFlightContinue()) break
            let created: FocusSessionApiItem | undefined
            try {
              created = await this.api.create(event, scope)
            } catch (error) {
              const problemCode = extractApiErrorInfo(error).code ?? ''
              if (
                problemCode === 'RESOURCE_NOT_FOUND'
                && event.taskId !== null
                && scope.isCurrent()
                && await this.repository.isTaskPermanentlyMissing(event.taskId)
              ) {
                if (!scope.isCurrent()) break
                await this.repository.detachTask(event.clientSessionId)
                detached = true
                anyDetached = true
                if (!scope.isCurrent()) break
                try {
                  created = await this.api.create({ ...event, taskId: null }, scope)
                } catch (retryError) {
                  const retryCode = extractApiErrorInfo(retryError).code ?? ''
                  if (TERMINAL_FOCUS_ERROR_CODES.has(retryCode)) {
                    continue
                  }
                  lastError = retryError
                  break
                }
              } else if (problemCode === 'RESOURCE_VERSION_CONFLICT' && scope.isCurrent()) {
                if (await this.reconcileConflictedSession(event.clientSessionId, scope, canFlightContinue)) {
                  sent += 1
                }
                continue
              } else if (TERMINAL_FOCUS_ERROR_CODES.has(problemCode)) {
                continue
              } else {
                lastError = error
                break
              }
            }
            if (!scope.isCurrent()) break
            const remoteItem = toRemoteFocusSessionItem(created)
            if (remoteItem) {
              await this.repository.upsertFromServer([remoteItem])
            } else {
              await this.repository.acknowledge(event.clientSessionId)
            }
            sent += 1
          }
          if ((sent > sentBeforeBatch || detached) && scope.isCurrent()) {
            await this.onChanged?.({
              sent: sent - sentBeforeBatch,
              pulled: 0,
              detached,
            })
          }
        } while (flight.requested && scope.isCurrent() && canFlightContinue())
        return {
          sent,
          detached: anyDetached,
          ...(lastError !== undefined ? { lastError } : {}),
        }
      }).finally(() => {
        if (this.flushFlight === flight) this.flushFlight = null
      }),
    }
    this.flushFlight = flight
    return flight.promise
  }

  async pullRemoteSessions(
    scope: SyncRequestScopeTicket,
    canContinue: () => boolean = () => true,
  ): Promise<{ pulled: number }> {
    if (!scope.isCurrent() || !canContinue() || !this.isOnline()) return { pulled: 0 }
    if (this.pullFlight && this.pullFlight.scope.isCurrent()) {
      this.pullFlight.canContinueChecks.push(() => canContinue() && scope.isCurrent())
      this.pullFlight.requested = true
      return this.pullFlight.promise
    }
    const flight: FocusSyncFlight<{ pulled: number }> = {
      scope,
      requested: false,
      canContinueChecks: [() => canContinue() && scope.isCurrent()],
      promise: Promise.resolve().then(async () => {
        const canFlightContinue = () => flight.canContinueChecks.some((check) => check())
        let pulled = 0
        do {
          flight.requested = false
          const pulledBeforePass = pulled
          let afterSeq = (await this.repository.getFocusSyncSeq()) ?? 0
          let pullFailed = false
          try {
            for (let pageIndex = 0; pageIndex < MAX_FOCUS_PULL_PAGES; pageIndex += 1) {
              if (!scope.isCurrent() || !canFlightContinue()) break
              const page = await this.api.list({ afterSeq, limit: FOCUS_PULL_PAGE_LIMIT }, scope)
              if (!scope.isCurrent()) break
              const validItems = (page.items ?? [])
                .map(toRemoteFocusSessionItem)
                .filter((item): item is RemoteFocusSessionItem => item !== null)
              if (validItems.length > 0) {
                await this.repository.upsertFromServer(validItems)
                if (!scope.isCurrent()) break
                pulled += validItems.length
              }
              const nextSeq = typeof page.nextSeq === 'number' && Number.isFinite(page.nextSeq)
                ? Math.max(afterSeq, Math.floor(page.nextSeq))
                : afterSeq
              if (nextSeq > afterSeq) {
                await this.repository.saveFocusSyncSeq(nextSeq)
                if (!scope.isCurrent()) break
              }
              if (!page.hasMore || nextSeq <= afterSeq) break
              afterSeq = nextSeq
            }
          } catch (error) {
            pullFailed = true
            throw error
          } finally {
            if (pulled > pulledBeforePass && scope.isCurrent()) {
              try {
                await this.onChanged?.({
                  sent: 0,
                  pulled: pulled - pulledBeforePass,
                  detached: false,
                })
              } catch (refreshError) {
                if (!pullFailed) throw refreshError
                this.onWarn?.('[FocusSessionSyncService] Failed to refresh sessions after partial pull', refreshError)
              }
            }
          }
        } while (flight.requested && scope.isCurrent() && canFlightContinue())
        return { pulled }
      }).finally(() => {
        if (this.pullFlight === flight) this.pullFlight = null
      }),
    }
    this.pullFlight = flight
    return flight.promise
  }
}
