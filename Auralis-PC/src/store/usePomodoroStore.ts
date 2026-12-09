import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { SyncRequestScopeTicket } from '@/api/request'
import { useAuthStore } from '@/store/useAuthStore'
import { useFocusSessionApi } from '@/api/useFocusSessionApi'
import { getFocusSessionRepository } from '@/services/localDb'
import { registerPcSessionExtensionFactory } from '@/services/sessionRuntime'
import {
  FocusSessionSyncService,
  type FocusSessionRecord as SharedFocusSessionRecord,
} from '@/services/localCore'
import { publishProjectionChange, subscribeProjectionChange } from '@/services/localProjectionEvents'
import type { FocusSessionEvent, PomodoroRuntimeState, PomodoroTransition } from '@/services/pomodoroSessionRuntime'
import {
  createPomodoroRuntime,
  elapsedFocusSeconds as getElapsedFocusSeconds,
  pausePomodoro,
  remainingSeconds as getRemainingSeconds,
  resetPomodoro,
  resumePomodoro,
  setPomodoroFocusDuration,
  skipPomodoro,
  startPomodoro,
  tickPomodoro,
} from '@/services/pomodoroSessionRuntime'
import type { FocusSessionRepository } from '@/services/focusSessionRepository'
import { uuidv7 } from '@/utils/uuid'

interface PomodoroScope {
  token: string
  userId: string
  deviceId: string
  sessionId: string
  loginGeneration: symbol
}

function currentScope(authStore: ReturnType<typeof useAuthStore>): PomodoroScope | null {
  const userId = authStore.user?.id
  const deviceId = authStore.serverDeviceId
  const sessionId = authStore.sessionId
  if (!authStore.isAuthenticated || !userId || !deviceId || !sessionId) return null
  return {
    token: `${userId}\u0000${deviceId}\u0000${sessionId}`,
    userId,
    deviceId,
    sessionId,
    loginGeneration: authStore.loginGeneration,
  }
}

function scopesMatch(left: PomodoroScope | null, right: PomodoroScope | null): boolean {
  if (!left || !right) return left === right
  return left.token === right.token && left.loginGeneration === right.loginGeneration
}

interface DetachedPomodoroSnapshot {
  repository: FocusSessionRepository
  runtime: PomodoroRuntimeState
  nowMs: number
}

export const usePomodoroStore = defineStore('pomodoro', () => {
  const authStore = useAuthStore()
  const runtime = ref<PomodoroRuntimeState>(createPomodoroRuntime())
  const clockNow = ref(Date.now())
  const pendingSessions = ref<FocusSessionEvent[]>([])
  const localSessions = ref<SharedFocusSessionRecord[]>([])
  const isReady = ref(false)
  const syncRevision = ref(0)

  let repository: FocusSessionRepository | null = null
  let syncService: FocusSessionSyncService | null = null
  let activeScope: PomodoroScope | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  let minuteTimer: number | null = null
  let minuteTimerUsesInterval = false
  let isDisposed = false
  let initializing: { scope: PomodoroScope; promise: Promise<void> } | null = null
  let scopeQueue: Promise<void> = Promise.resolve()
  const detachedSnapshots: DetachedPomodoroSnapshot[] = []
  let transitionInProgress = false
  let transitionQueue: Promise<void> = Promise.resolve()

  const isRunning = computed(() => runtime.value.runStartedAtMs !== null)
  const isBreakPhase = computed(() => runtime.value.phase === 'break')
  const currentPomodoro = computed(() => runtime.value.completedInCycle)
  const phaseDurationSeconds = computed(() => runtime.value.phaseDurationSeconds)
  const remainingSeconds = computed(() => getRemainingSeconds(runtime.value, clockNow.value))
  const pendingFocusSeconds = computed(() => pendingSessions.value.reduce((sum, session) => sum + session.durationSeconds, 0))
  const pendingCompletedCount = computed(() => pendingSessions.value.filter((session) => session.completed).length)

  function isScopeCurrent(expectedScope: PomodoroScope | null): boolean {
    return expectedScope !== null
      && scopesMatch(activeScope, expectedScope)
      && scopesMatch(currentScope(authStore), expectedScope)
  }

  function applySessions(sessions: SharedFocusSessionRecord[], expectedDeviceId?: string): void {
    localSessions.value = sessions
    pendingSessions.value = sessions
      .filter((session) =>
        session.syncStatus === 'pending'
        && (!expectedDeviceId || !session.originDeviceId || session.originDeviceId === expectedDeviceId))
      .map((session) => ({
        clientSessionId: session.clientSessionId,
        taskId: session.taskId,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        durationSeconds: session.durationSeconds,
        completed: session.completed,
      }))
  }

  function stopTicker(): void {
    if (ticker) clearInterval(ticker)
    ticker = null
  }

  function startTicker(): void {
    if (isDisposed || ticker || runtime.value.runStartedAtMs === null) return
    ticker = setInterval(() => {
      clockNow.value = Date.now()
      void processTick()
    }, 250)
  }

  function clearMinuteClock(): void {
    if (minuteTimer === null) return
    if (typeof window !== 'undefined') {
      if (minuteTimerUsesInterval) {
        if (typeof window.clearInterval === 'function') window.clearInterval(minuteTimer)
      } else if (typeof window.clearTimeout === 'function') {
        window.clearTimeout(minuteTimer)
      }
    }
    minuteTimer = null
    minuteTimerUsesInterval = false
  }

  function scheduleMinuteClock(): void {
    clearMinuteClock()
    if (isDisposed || typeof window === 'undefined') return
    if (typeof window.setTimeout === 'function' && typeof window.clearTimeout === 'function') {
      const now = Date.now()
      const delay = Math.max(1000, 60_000 - (now % 60_000) + 50)
      minuteTimerUsesInterval = false
      minuteTimer = window.setTimeout(() => {
        minuteTimer = null
        if (isDisposed) return
        clockNow.value = Date.now()
        scheduleMinuteClock()
      }, delay)
      return
    }
    if (typeof window.setInterval === 'function') {
      minuteTimerUsesInterval = true
      minuteTimer = window.setInterval(() => {
        if (!isDisposed) clockNow.value = Date.now()
      }, 60_000)
    }
  }

  function clearLiveState(nowMs = Date.now()): void {
    stopTicker()
    repository = null
    syncService = null
    activeScope = null
    isReady.value = false
    runtime.value = createPomodoroRuntime()
    clockNow.value = nowMs
    pendingSessions.value = []
    localSessions.value = []
  }

  async function serializeTransition<T>(operation: () => Promise<T>): Promise<T> {
    const previous = transitionQueue
    let release!: () => void
    transitionQueue = new Promise<void>((resolve) => { release = resolve })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }

  async function refreshLocalSessions(
    expectedScope: PomodoroScope | null = activeScope,
    scopedRepository: FocusSessionRepository | null = repository,
  ): Promise<void> {
    if (!scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return
    const sessions = await scopedRepository.listAllAccountSessions()
    if (isDisposed || !isScopeCurrent(expectedScope)) return
    applySessions(sessions, expectedScope.deviceId)
  }

  async function refreshSessionsFromStorage(): Promise<void> {
    const targetScope = currentScope(authStore)
    if (!targetScope) {
      applySessions([])
      return
    }
    await initialize()
    const scopedRepository = repository
    if (!scopedRepository || !isScopeCurrent(targetScope)) return
    await refreshLocalSessions(targetScope, scopedRepository)
  }

  async function resetLocalState(): Promise<void> {
    const nowMs = Date.now()
    const activeSyncService = syncService
    const activeInit = initializing?.promise
    const activeScopeLoad = scopeQueue
    clearLiveState(nowMs)
    detachedSnapshots.length = 0
    initializing = null
    syncRevision.value += 1
    await Promise.allSettled([activeSyncService?.waitForIdle(), activeInit, activeScopeLoad])
    await serializeTransition(async () => {
      if (isDisposed) return
      clearLiveState(Date.now())
      detachedSnapshots.length = 0
      syncRevision.value += 1
    })
  }

  async function persistTransition(
    nextRuntime: PomodoroRuntimeState,
    finalizedSession?: FocusSessionEvent,
    expectedScope: PomodoroScope | null = activeScope,
    scopedRepository: FocusSessionRepository | null = repository,
  ): Promise<boolean> {
    if (!scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) {
      throw new Error('FOCUS_SESSION_REPOSITORY_UNAVAILABLE')
    }
    const previousRuntime = runtime.value
    if (finalizedSession) await scopedRepository.finalize(nextRuntime, finalizedSession)
    else await scopedRepository.saveRuntime(nextRuntime)
    if (isDisposed || !isScopeCurrent(expectedScope)) {
      if (!finalizedSession && nextRuntime.runStartedAtMs !== null && previousRuntime.runStartedAtMs === null) {
        await scopedRepository.saveRuntime(previousRuntime).catch(() => undefined)
      }
      return false
    }

    runtime.value = nextRuntime
    clockNow.value = Date.now()
    await refreshLocalSessions(expectedScope, scopedRepository)
    if (isDisposed || !isScopeCurrent(expectedScope)) return false

    if (nextRuntime.runStartedAtMs === null) stopTicker()
    else startTicker()
    if (finalizedSession) {
      publishProjectionChange({ resourceTypes: new Set(['STATS']) })
      void import('@/store/useSyncStore').then(({ useSyncStore }) => {
        if (isDisposed || !isScopeCurrent(expectedScope)) return
        useSyncStore().requestBackgroundSync('write', ['focus'])
      }).catch((error) => console.error('Failed to schedule focus session sync:', error))
    }
    return true
  }

  async function processTick(): Promise<void> {
    if (transitionInProgress || isDisposed) return
    transitionInProgress = true
    try {
      await serializeTransition(async () => {
        const expectedScope = activeScope
        const scopedRepository = repository
        if (!scopedRepository || !expectedScope || !isScopeCurrent(expectedScope) || runtime.value.runStartedAtMs === null) {
          return
        }
        const transition = tickPomodoro(runtime.value, Date.now())
        if (transition.runtime === runtime.value) return
        await persistTransition(transition.runtime, transition.finalizedSession, expectedScope, scopedRepository)
      })
    } catch (error) {
      console.error('Failed to persist Pomodoro phase transition:', error)
    } finally {
      transitionInProgress = false
    }
  }

  function handleClockWake(): void {
    if (isDisposed) return
    clockNow.value = Date.now()
    if (runtime.value.runStartedAtMs !== null) void processTick()
    scheduleMinuteClock()
  }

  function handleVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    handleClockWake()
  }

  async function archiveDetachedRuntime(snapshot: DetachedPomodoroSnapshot): Promise<void> {
    const { repository: previousRepository, runtime: previousRuntime, nowMs } = snapshot
    if (previousRuntime.activeSession) {
      const naturalFinish = tickPomodoro(previousRuntime, nowMs)
      const interruption = naturalFinish.finalizedSession
        ? naturalFinish
        : resetPomodoro(previousRuntime, nowMs)
      try {
        if (interruption.finalizedSession) {
          await previousRepository.finalize(interruption.runtime, interruption.finalizedSession)
        } else {
          await previousRepository.saveRuntime(interruption.runtime)
        }
      } catch (error) {
        console.error('Failed to persist Pomodoro session before account scope change:', error)
        if (error instanceof Error && error.message === 'FOCUS_SESSION_ID_CONFLICT') return
        try {
          await previousRepository.saveRuntime(pausePomodoro(previousRuntime, nowMs))
        } catch (pauseError) {
          console.error('Failed to pause Pomodoro runtime before account scope change:', pauseError)
        }
      }
      return
    }
    if (previousRuntime.runStartedAtMs !== null) {
      try {
        await previousRepository.saveRuntime(pausePomodoro(previousRuntime, nowMs))
      } catch (error) {
        console.error('Failed to pause Pomodoro break before account scope change:', error)
      }
    }
  }

  async function drainDetachedSnapshots(): Promise<void> {
    while (detachedSnapshots.length > 0) {
      const batch = detachedSnapshots.splice(0)
      for (const snapshot of batch) {
        await archiveDetachedRuntime(snapshot)
      }
    }
  }

  async function loadScope(scope: PomodoroScope | null): Promise<void> {
    await serializeTransition(async () => {
      if (isDisposed) return
      const nowMs = Date.now()
      if (
        repository
        && !scopesMatch(scope, activeScope)
        && (runtime.value.activeSession || runtime.value.runStartedAtMs !== null)
      ) {
        detachedSnapshots.push({ repository, runtime: runtime.value, nowMs })
        clearLiveState(nowMs)
      }
      await drainDetachedSnapshots()
      if (isDisposed) return
      if (scopesMatch(scope, activeScope) && isReady.value) return

      clearLiveState(nowMs)
      if (!scope || !scopesMatch(scope, currentScope(authStore))) return

      const nextRepository = await getFocusSessionRepository(scope.userId, scope.deviceId)
      if (isDisposed || !scopesMatch(scope, currentScope(authStore))) return

      let loadedRuntime: PomodoroRuntimeState | null = null
      let loadedSessions: SharedFocusSessionRecord[] = []
      try {
        ;[loadedRuntime, loadedSessions] = await Promise.all([
          nextRepository.loadRuntime(),
          nextRepository.listAllAccountSessions(),
        ])
      } catch (error) {
        console.error('Failed to restore Pomodoro local state, resetting to defaults:', error)
      }
      if (isDisposed || !scopesMatch(scope, currentScope(authStore))) return

      repository = nextRepository
      activeScope = scope
      const createdSyncService = new FocusSessionSyncService({
        repository: nextRepository,
        api: {
          create: (event, requestScope) => useFocusSessionApi.create(event, requestScope),
          list: (query, requestScope) => useFocusSessionApi.list(query, requestScope),
        },
        onChanged: async ({ sent, pulled }) => {
          if (!isDisposed && isScopeCurrent(scope)) {
            await refreshLocalSessions(scope, nextRepository)
            if ((sent > 0 || pulled > 0) && !isDisposed && isScopeCurrent(scope)) {
              syncRevision.value += sent + pulled
              publishProjectionChange({ resourceTypes: new Set(['STATS']) })
            }
          }
        },
        onWarn: (message, error) => console.warn(message, error),
      })
      syncService = createdSyncService
      const initialRuntime = loadedRuntime ?? createPomodoroRuntime()
      const restoredTransition = tickPomodoro(initialRuntime, Date.now())
      if (restoredTransition.runtime !== initialRuntime) {
        let finalized = false
        try {
          if (restoredTransition.finalizedSession) {
            await nextRepository.finalize(restoredTransition.runtime, restoredTransition.finalizedSession)
          } else {
            await nextRepository.saveRuntime(restoredTransition.runtime)
          }
          finalized = true
        } catch (error) {
          console.error('Failed to persist restored Pomodoro phase transition:', error)
        }
        if (isDisposed || !scopesMatch(scope, currentScope(authStore))) {
          if (repository === nextRepository) {
            repository = null
            syncService = null
            activeScope = null
            isReady.value = false
          }
          return
        }
        if (finalized) {
          try {
            loadedSessions = await nextRepository.listAllAccountSessions()
          } catch (error) {
            console.error('Failed to refresh Pomodoro sessions after restore transition:', error)
          }
          if (isDisposed || !scopesMatch(scope, currentScope(authStore))) {
            if (repository === nextRepository) {
              repository = null
              syncService = null
              activeScope = null
              isReady.value = false
            }
            return
          }
          if (restoredTransition.finalizedSession) {
            publishProjectionChange({ resourceTypes: new Set(['STATS']) })
            void import('@/store/useSyncStore').then(({ useSyncStore }) => {
              if (isDisposed || !isScopeCurrent(scope)) return
              useSyncStore().requestBackgroundSync('write', ['focus'])
            }).catch((error) => console.error('Failed to schedule focus session sync:', error))
          }
        }
        runtime.value = finalized ? restoredTransition.runtime : initialRuntime
      } else {
        runtime.value = initialRuntime
      }

      clockNow.value = Date.now()
      applySessions(loadedSessions, scope.deviceId)
      isReady.value = true
      if (runtime.value.runStartedAtMs !== null) startTicker()
    })
  }

  function queueScopeLoad(scope: PomodoroScope | null): Promise<void> {
    const queued = scopeQueue.then(() => loadScope(scope), () => loadScope(scope))
    scopeQueue = queued.then(() => undefined, () => undefined)
    return queued
  }

  async function ensureReady(): Promise<void> {
    await scopeQueue
    const scope = currentScope(authStore)
    if (!isReady.value || !scopesMatch(activeScope, scope)) await queueScopeLoad(scope)
  }

  async function initialize(): Promise<void> {
    while (!isDisposed) {
      const targetScope = currentScope(authStore)
      if (isReady.value && scopesMatch(activeScope, targetScope)) return
      if (!targetScope) {
        await scopeQueue
        const nextScope = currentScope(authStore)
        if (!nextScope || (isReady.value && scopesMatch(activeScope, nextScope))) return
        continue
      }
      if (!initializing || !scopesMatch(initializing.scope, targetScope)) {
        const flight = {
          scope: targetScope,
          promise: ensureReady().finally(() => {
            if (initializing === flight) initializing = null
          }),
        }
        initializing = flight
      }
      const currentFlight = initializing
      try {
        await currentFlight.promise
      } catch (error) {
        if (scopesMatch(currentScope(authStore), currentFlight.scope)) throw error
      }
      if (scopesMatch(currentScope(authStore), currentFlight.scope)) return
    }
  }

  async function flushPending(
    canContinue: () => boolean = () => true,
    externalScope?: SyncRequestScopeTicket,
  ): Promise<number> {
    const expectedScope = currentScope(authStore)
    if (!expectedScope || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0
    if (externalScope && !externalScope.isCurrent()) return 0
    await initialize()
    const scopedSyncService = syncService
    const requestScope: SyncRequestScopeTicket = {
      key: Symbol('focus-session-sync-scope'),
      signal: externalScope?.signal,
      isCurrent: () => !isDisposed
        && isScopeCurrent(expectedScope)
        && (!externalScope || externalScope.isCurrent()),
    }
    if (!scopedSyncService || !requestScope.isCurrent()) return 0
    const { sent } = await scopedSyncService.flushPending(requestScope, canContinue)
    return sent
  }

  async function pullRemoteSessions(
    canContinue: () => boolean = () => true,
    externalScope?: SyncRequestScopeTicket,
  ): Promise<number> {
    const expectedScope = currentScope(authStore)
    if (!expectedScope || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0
    if (externalScope && !externalScope.isCurrent()) return 0
    await initialize()
    const scopedSyncService = syncService
    const requestScope: SyncRequestScopeTicket = {
      key: Symbol('focus-session-pull-scope'),
      signal: externalScope?.signal,
      isCurrent: () => !isDisposed
        && isScopeCurrent(expectedScope)
        && (!externalScope || externalScope.isCurrent()),
    }
    if (!scopedSyncService || !requestScope.isCurrent() || !canContinue()) return 0
    const { pulled } = await scopedSyncService.pullRemoteSessions(requestScope, canContinue)
    return pulled
  }

  async function start(taskId: string | null = null, options?: { focusDurationSeconds?: number }): Promise<void> {
    await initialize()
    await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) {
        throw new Error('FOCUS_SESSION_SCOPE_CHANGED')
      }
      const previousRuntime = runtime.value
      const baseRuntime = typeof options?.focusDurationSeconds === 'number'
        ? setPomodoroFocusDuration(previousRuntime, options.focusDurationSeconds)
        : previousRuntime
      const nextRuntime = startPomodoro(baseRuntime, {
        nowMs: Date.now(),
        taskId,
        clientSessionId: globalThis.crypto?.randomUUID?.() ?? uuidv7(),
      })
      await scopedRepository.saveRuntime(nextRuntime)
      if (isDisposed || !isScopeCurrent(expectedScope)) {
        if (nextRuntime.runStartedAtMs !== null && previousRuntime.runStartedAtMs === null) {
          await scopedRepository.saveRuntime(previousRuntime).catch(() => undefined)
        }
        throw new Error('FOCUS_SESSION_SCOPE_CHANGED')
      }
      runtime.value = nextRuntime
      clockNow.value = Date.now()
      startTicker()
    })
  }

  async function pause(): Promise<void> {
    await initialize()
    await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return
      const nowMs = Date.now()
      const completed = tickPomodoro(runtime.value, nowMs)
      const transition: PomodoroTransition = completed.runtime === runtime.value
        ? { runtime: pausePomodoro(runtime.value, nowMs) }
        : completed
      if (transition.runtime !== runtime.value) {
        await persistTransition(transition.runtime, transition.finalizedSession, expectedScope, scopedRepository)
      }
    })
  }

  async function resume(): Promise<void> {
    await initialize()
    await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return
      const nowMs = Date.now()
      const completed = tickPomodoro(runtime.value, nowMs)
      const transition: PomodoroTransition = completed.runtime === runtime.value
        ? { runtime: resumePomodoro(runtime.value, nowMs) }
        : completed
      if (transition.runtime !== runtime.value) {
        await persistTransition(transition.runtime, transition.finalizedSession, expectedScope, scopedRepository)
      }
    })
  }

  async function skip(): Promise<void> {
    await initialize()
    await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return
      const nowMs = Date.now()
      const naturalFinish = tickPomodoro(runtime.value, nowMs)
      const transition = naturalFinish.runtime !== runtime.value ? naturalFinish : skipPomodoro(runtime.value, nowMs)
      if (transition.runtime !== runtime.value || transition.finalizedSession) {
        await persistTransition(transition.runtime, transition.finalizedSession, expectedScope, scopedRepository)
      }
    })
  }

  async function reset(): Promise<void> {
    await initialize()
    await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return
      const nowMs = Date.now()
      const naturalFinish = tickPomodoro(runtime.value, nowMs)
      const transition = naturalFinish.runtime !== runtime.value ? naturalFinish : resetPomodoro(runtime.value, nowMs)
      if (transition.runtime !== runtime.value || transition.finalizedSession) {
        await persistTransition(transition.runtime, transition.finalizedSession, expectedScope, scopedRepository)
      }
    })
  }

  async function setFocusDurationSeconds(seconds: number): Promise<boolean> {
    await initialize()
    return await serializeTransition(async () => {
      const expectedScope = activeScope
      const scopedRepository = repository
      if (isDisposed || !scopedRepository || !expectedScope || !isScopeCurrent(expectedScope)) return false
      const nextRuntime = setPomodoroFocusDuration(runtime.value, seconds)
      if (nextRuntime === runtime.value) return false
      await scopedRepository.saveRuntime(nextRuntime)
      if (isDisposed || !isScopeCurrent(expectedScope)) return false
      runtime.value = nextRuntime
      clockNow.value = Date.now()
      return true
    })
  }

  function focusStatsForLocalDate(date = new Date()): { completedCount: number; focusSeconds: number } {
    const localDay = date.toDateString()
    return localSessions.value.reduce((result, session) => {
      if (new Date(session.endedAt).toDateString() !== localDay) return result
      result.focusSeconds += session.durationSeconds
      if (session.completed) result.completedCount += 1
      return result
    }, { completedCount: 0, focusSeconds: 0 })
  }

  function getCurrentElapsedFocusSeconds(): number {
    return getElapsedFocusSeconds(runtime.value, clockNow.value)
  }

  watch(
    () => currentScope(authStore),
    (nextScope, previousScope) => {
      if (isDisposed || scopesMatch(nextScope, previousScope ?? null)) return
      const nowMs = Date.now()
      if (repository && (runtime.value.activeSession || runtime.value.runStartedAtMs !== null)) {
        detachedSnapshots.push({ repository, runtime: runtime.value, nowMs })
      }
      clearLiveState(nowMs)
      void queueScopeLoad(nextScope).catch((error) => console.error('Failed to switch Pomodoro account scope:', error))
    },
    { flush: 'sync' },
  )

  scheduleMinuteClock()
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', handleClockWake)
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  const unregisterSessionExtension = registerPcSessionExtensionFactory((pcRuntime) => ({
    name: 'pomodoro-logout-archive',
    beforeFreeze: async () => {
      if (isDisposed) return
      const nowMs = Date.now()
      const matchesRuntime = activeScope
        && activeScope.userId === pcRuntime.identity.userId
        && activeScope.deviceId === pcRuntime.identity.serverDeviceId
        && activeScope.sessionId === pcRuntime.identity.sessionId
      if (
        repository
        && matchesRuntime
        && (runtime.value.activeSession || runtime.value.runStartedAtMs !== null)
      ) {
        detachedSnapshots.push({ repository, runtime: runtime.value, nowMs })
        clearLiveState(nowMs)
      }
      await serializeTransition(() => drainDetachedSnapshots())
    },
  }))

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (isDisposed || change.origin !== 'sync' || !change.resourceTypes?.has('FOCUS')) return
    if (!activeScope || !isScopeCurrent(activeScope)) return
    void refreshSessionsFromStorage()
      .then(() => {
        if (!isDisposed && activeScope && isScopeCurrent(activeScope)) {
          syncRevision.value += 1
        }
      })
      .catch((error) => console.warn('[usePomodoroStore] Failed to refresh sessions after sync:', error))
  })

  onScopeDispose(() => {
    isDisposed = true
    unsubscribeProjection()
    unregisterSessionExtension()
    stopTicker()
    clearMinuteClock()
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('focus', handleClockWake)
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  })

  return {
    runtime,
    isReady,
    isRunning,
    isBreakPhase,
    currentPomodoro,
    phaseDurationSeconds,
    remainingSeconds,
    completedToday: computed(() => focusStatsForLocalDate(new Date(clockNow.value)).completedCount),
    focusSecondsToday: computed(() => focusStatsForLocalDate(new Date(clockNow.value)).focusSeconds),
    pendingSessions,
    localSessions,
    pendingFocusSeconds,
    pendingCompletedCount,
    syncRevision,
    initialize,
    start,
    pause,
    resume,
    skip,
    reset,
    setFocusDurationSeconds,
    flushPending,
    pullRemoteSessions,
    refreshSessionsFromStorage,
    resetLocalState,
    focusStatsForLocalDate,
    getCurrentElapsedFocusSeconds,
  }
})
