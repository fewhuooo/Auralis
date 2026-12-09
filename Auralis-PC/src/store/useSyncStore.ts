import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from '@/store/useAuthStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useSyncApi } from '@/api/useSyncApi'
import { autoSyncEnabled } from '@/services/desktopPreferences'
import { completeUpload, createUploadIntent, uploadToObjectStorage } from '@/api/useAssetApi'
import {
  getDocumentProcessingJobRepository,
  getLocalAssetRepository,
  getLocalParsedDocumentRepository,
  getLocalRepository,
  getOverviewRepository,
} from '@/services/localDb'
import { documentCacheDelete, documentLocalCacheDelete, isTauriEnvironment } from '@/api/tauri'
import { validatedDocumentCacheId } from '@/services/documentProcessing/cacheSafety.ts'
import { bumpLocalAssetResetEpoch, withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'
import type { LocalRepository } from '@/services/localRepository'
import { publishProjectionChange } from '@/services/localProjectionEvents'
import { runSyncCycle } from '@/services/syncCycle'
import { SyncScopeChangedError, type SyncRequestScopeTicket } from '@/api/request'
import { createSyncScheduler } from '@/services/syncScheduler'
import { getOrCreateLocalAssetService } from '@/services/localAssetService'
import { getOrCreateLocalSourceDraftService } from '@/services/localSourceDraftService'
import {
  getOrCreateLocalAssetSyncQueue,
  releaseLocalAssetSyncQueueAndWait,
  QueueReleasedError,
  type LocalAssetSyncQueue,
} from '@/services/localAssetSyncQueue'
import { classifyClientError, logClientError } from '@/services/clientErrorPolicy.ts'
import { reconcileOverviewResults, type OverviewSyncSource } from '@/services/overviewResultsSyncService'
import { subscribeOverviewIntentCreated } from '@/services/overviewSyncWakeup'
import { clearRecentLearningHistory } from '@/services/recentLearningTracker'
import { resetOverviewScopeLifecycle } from '@/services/overviewRepository'
import { t, type Message } from '@/i18n'

type ReviewSyncErrorCode = 'PROTOCOL_BLOCKED' | 'CONFLICT'

const reviewSyncErrorMessages: Record<ReviewSyncErrorCode, Message> = {
  PROTOCOL_BLOCKED: {
    'zh-CN': '复习数据仍保存在本机；服务器需要更新到复习同步协议 v2 后才能上传。',
    en: 'Review data is still saved on this device; update the server to review sync protocol v2 to upload it.',
    ja: '復習データは端末に保存されています。アップロードするにはサーバーを復習同期プロトコル v2 に更新してください。',
  },
  CONFLICT: {
    'zh-CN': '复习记录在其他设备发生变化；本机操作已保留，请联网后明确处理冲突。',
    en: 'Review records changed on another device; local changes were kept. Reconnect to resolve conflicts.',
    ja: 'ほかの端末で復習記録が変更されました。ローカルの変更は保持されています。オンライン後に競合を解決してください。',
  },
}

export interface OfflineResetRuntimeHooks {
  stopForReset?: (scope: { userId: string; serverDeviceId: string }) => Promise<(() => Promise<void>) | null>
}

let offlineResetRuntimeHooks: OfflineResetRuntimeHooks = {}

export function attachOfflineResetRuntime(hooks: OfflineResetRuntimeHooks | null): void {
  offlineResetRuntimeHooks = hooks ?? {}
}

function encodeKeyPart(value: string): string {
  return encodeURIComponent(value).replace(/%/g, '_')
}

function storage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export class SyncOfflineError extends Error {
  readonly code = 'SYNC_OFFLINE'
}

export function runCoreSyncWithAssetQueueWakeup<T>(
  assetQueue: Pick<LocalAssetSyncQueue, 'wakeUp'>,
  isScopeCurrent: () => boolean,
  runCoreCycle: () => Promise<T>,
  canProcessAsset?: () => boolean,
  shouldAwaitAssets?: () => boolean,
): Promise<T> {
  const assetWork = assetQueue.wakeUp(canProcessAsset).catch(error => {
    if (!isScopeCurrent()) return
    const safe = classifyClientError(error, 'SYNC')
    logClientError('[useSyncStore] Asset queue wakeup deferred', error, safe)
  })
  return runCoreCycle().then(async result => {
    if (shouldAwaitAssets?.()) await assetWork
    return result
  })
}

export const getClientId = (): string => {
  const authStore = useAuthStore()
  const userId = authStore.user?.id ?? 'anonymous'
  const serverDeviceId = authStore.serverDeviceId ?? 'browser'
  const key = `auralis:v2:${encodeKeyPart(userId)}:${encodeKeyPart(serverDeviceId)}:client-id`
  const local = storage()
  const existing = local?.getItem(key)
  if (existing) return existing
  const generated = globalThis.crypto?.randomUUID?.() ?? `pc_${Date.now()}_${Math.random().toString(36).slice(2)}`
  local?.setItem(key, generated)
  return generated
}

export const useSyncStore = defineStore('sync', () => {
  const cursor = ref<string | null>(null)
  const resetRequired = ref(false)
  const isPulling = ref(false)
  const isPushing = ref(false)
  const lastSyncError = ref<string | null>(null)
  const lastSyncErrorCode = ref<string | null>(null)
  const reviewSyncErrorCode = ref<ReviewSyncErrorCode | null>(null)
  const reviewSyncError = computed<string | null>(() =>
    reviewSyncErrorCode.value ? t(reviewSyncErrorMessages[reviewSyncErrorCode.value]) : null)
  const isSyncing = computed(() => isPulling.value || isPushing.value)

  let repository: LocalRepository | null = null
  let repositoryKey: string | null = null
  let cyclePromise: Promise<void> | null = null
  let cyclePromiseKey: symbol | null = null
  let syncRequestedKey: symbol | null = null
  let syncRequested = false
  let cycleMode: { manual: boolean } | null = null
  const scheduler = createSyncScheduler({
    delayMs: 500,
    run: () => flushBackground().catch(() => undefined),
  })

  let assetQueuePromise: Promise<LocalAssetSyncQueue> | null = null
  let assetQueuePromiseToken: object | null = null
  let assetQueueUserId: string | null = null
  let assetQueueDeviceId: string | null = null

  const authStore = useAuthStore()
  let syncScopeGeneration = 0
  let isDisposed = false

  interface StoreSyncScopeTicket extends SyncRequestScopeTicket {
    userId: string
    serverDeviceId: string
    sessionId: string
    generation: number
  }

  function createSyncScopeTicket(): StoreSyncScopeTicket | null {
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const sessionId = authStore.sessionId
    if (!userId || !serverDeviceId || !sessionId) return null
    const generation = syncScopeGeneration
    const key = Symbol('core-sync-scope')
    return {
      key,
      userId,
      serverDeviceId,
      sessionId,
      generation,
      isCurrent: () => syncScopeGeneration === generation
        && authStore.isAuthenticated
        && authStore.user?.id === userId
        && authStore.serverDeviceId === serverDeviceId
        && authStore.sessionId === sessionId,
    }
  }

  let activeSyncScope = createSyncScopeTicket()

  function requireCurrentSyncScope(scope: StoreSyncScopeTicket): void {
    if (!scope.isCurrent()) throw new SyncScopeChangedError()
  }

  watch(autoSyncEnabled, (enabled) => {
    if (enabled) requestBackgroundSync('online')
  })

  watch(
    () => ({ userId: authStore.user?.id, deviceId: authStore.serverDeviceId, sessionId: authStore.sessionId }),
    (newVal, oldVal) => {
      if (oldVal && (oldVal.userId !== newVal.userId || oldVal.deviceId !== newVal.deviceId || oldVal.sessionId !== newVal.sessionId)) {
        syncScopeGeneration += 1
        scheduler.cancel()
        activeSyncScope = createSyncScopeTicket()
        syncRequestedKey = null
        syncRequested = false
        cycleMode = null
        cursor.value = null
        resetRequired.value = false
        lastSyncError.value = null
        lastSyncErrorCode.value = null
        reviewSyncErrorCode.value = null
        isPushing.value = false
        isPulling.value = false
        if (oldVal.userId && oldVal.deviceId) {
          void releaseLocalAssetSyncQueueAndWait(oldVal.userId, oldVal.deviceId).catch(() => undefined)
        }
        if (assetQueueUserId === oldVal.userId && assetQueueDeviceId === oldVal.deviceId) {
          assetQueueUserId = null
          assetQueueDeviceId = null
          assetQueuePromise = null
          assetQueuePromiseToken = null
        }
      }
    },
    { flush: 'sync', deep: true }
  )

  function getAssetQueue(scope?: StoreSyncScopeTicket): Promise<LocalAssetSyncQueue> {
    const queueScope = scope ?? activeSyncScope
    const userId = queueScope?.userId
    const serverDeviceId = queueScope?.serverDeviceId
    if (!queueScope || !userId || !serverDeviceId) return Promise.reject(new Error('Sync requires an authenticated user and device'))
    requireCurrentSyncScope(queueScope)

    const isQueueCurrent = (): boolean => queueScope.isCurrent()
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId

    if (assetQueueUserId !== userId || assetQueueDeviceId !== serverDeviceId || !assetQueuePromise) {
      if (assetQueueUserId && assetQueueDeviceId) {
        void releaseLocalAssetSyncQueueAndWait(assetQueueUserId, assetQueueDeviceId).catch(() => undefined)
      }
      assetQueueUserId = userId
      assetQueueDeviceId = serverDeviceId

      const currentToken = {}
      assetQueuePromiseToken = currentToken
      const p = (async () => {
        try {
          const assetRepository = await getLocalAssetRepository(userId, serverDeviceId)
          const rep = await getLocalRepository(userId, serverDeviceId)
          const assetService = getOrCreateLocalAssetService(assetRepository)
          const draftService = getOrCreateLocalSourceDraftService(assetRepository, rep)

          // Reconcile only the captured owner/device before starting its
          // upload queue.  Native reconciliation receives the DB allowlist,
          // marks missing/hash-mismatched rows CORRUPT, and quarantines
          // unexplained files without exposing paths to the UI.
          if (isTauriEnvironment()) {
            await assetService.reconcileLocalAssets()
          }
          if (
            assetQueuePromiseToken !== currentToken ||
            !isQueueCurrent()
          ) {
            throw new QueueReleasedError()
          }

          const queue = await getOrCreateLocalAssetSyncQueue({
            assetRepository,
            assetService,
            draftService,
            api: {
              createUploadIntent: (data) => createUploadIntent(data, queueScope),
              uploadToObjectStorage,
              completeUpload: (assetId) => completeUpload(assetId, queueScope),
            },
            onWakeup: () => {
              if (!isQueueCurrent()) return
              if (cyclePromiseKey === queueScope.key && cycleMode?.manual) {
                syncRequestedKey = queueScope.key
                syncRequested = true
                return
              }
              requestBackgroundSync('write')
            },
            onRetryDue: () => {
              if (isQueueCurrent()) void flushBackground().catch(() => undefined)
            },
            wakeOnOnline: false,
          })

          if (
            assetQueuePromiseToken !== currentToken ||
            !isQueueCurrent()
          ) {
            void releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId).catch(() => undefined)
            throw new QueueReleasedError()
          }

          return queue
        } catch (e) {
          if (assetQueuePromiseToken === currentToken) {
            assetQueuePromise = null
            assetQueuePromiseToken = null
            assetQueueUserId = null
            assetQueueDeviceId = null
          }
          throw e
        }
      })()
      assetQueuePromise = p
    }
    return assetQueuePromise
  }

  async function getRepository(scope: StoreSyncScopeTicket): Promise<LocalRepository> {
    requireCurrentSyncScope(scope)
    const key = `${scope.userId}:${scope.serverDeviceId}`
    if (!repository || repositoryKey !== key) {
      const nextRepository = await getLocalRepository(scope.userId, scope.serverDeviceId)
      requireCurrentSyncScope(scope)
      repository = nextRepository
      repositoryKey = key
      const state = await repository.getSyncState()
      requireCurrentSyncScope(scope)
      cursor.value = state.cursor
      resetRequired.value = state.resetRequired
    }
    return repository
  }

  async function reconcileOverviews(scope: StoreSyncScopeTicket): Promise<void> {
    if (!scope.isCurrent()) return
    const userId = scope.userId
    const serverDeviceId = scope.serverDeviceId
    const scopedRepository = await getRepository(scope)
    requireCurrentSyncScope(scope)
    const [sourceRows, subjectRows] = await Promise.all([
      scopedRepository.list<Record<string, unknown>>('SOURCE', { includeDeleted: false }),
      scopedRepository.list<Record<string, unknown>>('SUBJECT', { includeDeleted: false }),
    ])
    const isCurrent = (): boolean => scope.isCurrent()
    if (!isCurrent()) return
    const mapSources = (rows: typeof sourceRows): OverviewSyncSource[] => rows.flatMap(row => {
      const value = row.value
      if (!value || typeof value.id !== 'string' || typeof value.type !== 'string'
        || typeof value.subjectId !== 'string' || typeof value.ingestionStatus !== 'string') return []
      return [{
        id: value.id,
        type: value.type,
        subjectId: value.subjectId,
        ingestionStatus: value.ingestionStatus,
        ingestionRevision: typeof value.ingestionRevision === 'string' ? value.ingestionRevision : null,
        deletedAt: row.deletedAt,
      }]
    })
    const sources = mapSources(sourceRows)
    const subjectIds = subjectRows.flatMap(row => typeof row.id === 'string' ? [row.id] : [])
    const isSourceCurrent = async (expected: OverviewSyncSource): Promise<boolean> => {
      if (!isCurrent()) return false
      const row = await scopedRepository.read<Record<string, unknown>>('SOURCE', expected.id)
      const value = row?.value
      return isCurrent() && Boolean(row && !row.deletedAt && value && value.id === expected.id && value.type === 'FILE'
        && value.ingestionStatus === 'READY' && value.ingestionRevision === expected.ingestionRevision)
    }
    const isSubjectCurrent = async (subjectId: string): Promise<boolean> => {
      if (!isCurrent()) return false
      const row = await scopedRepository.read<Record<string, unknown>>('SUBJECT', subjectId)
      return isCurrent() && Boolean(row && !row.deletedAt && row.id === subjectId)
    }
    const getCurrentSources = async (): Promise<OverviewSyncSource[]> => {
      if (!isCurrent()) return []
      const rows = await scopedRepository.list<Record<string, unknown>>('SOURCE', { includeDeleted: false })
      return isCurrent() ? mapSources(rows) : []
    }
    const overviewRepository = await getOverviewRepository(userId,serverDeviceId)
    requireCurrentSyncScope(scope)
    if (!isCurrent()) return
    await reconcileOverviewResults(overviewRepository,{ sources, subjectIds, isCurrent, isSourceCurrent, isSubjectCurrent, getCurrentSources })
  }

  const overviewRealtimeHandler = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return
    const type = (detail as Record<string, unknown>).type
    if (type !== 'OVERVIEW_UPDATED' && type !== 'REVIEW_UPDATED' && type !== 'FOCUS_UPDATED') return
    if (type === 'REVIEW_UPDATED') {
      const current = activeSyncScope
      const identity = detail as Record<string, unknown>
      if (!current || !current.isCurrent() || identity.userId !== current.userId
        || identity.deviceId !== current.serverDeviceId || identity.sessionId !== current.sessionId) return
    }
    // Pull the latest Subject/Source projection first; runCycle performs the
    // bounded Overview/Review/Focus reconciliation after that core snapshot is current.
    requestBackgroundSync('realtime')
  }
  const overviewOnlineHandler = (): void => { requestBackgroundSync('online') }
  let unsubscribeOverviewIntent: (() => void) | null = null
  if (typeof window !== 'undefined') {
    window.addEventListener('auralis-realtime-event',overviewRealtimeHandler)
    window.addEventListener('online',overviewOnlineHandler)
    unsubscribeOverviewIntent = subscribeOverviewIntentCreated(window, detail => authStore.isAuthenticated && authStore.user?.id === detail.userId
      && authStore.serverDeviceId === detail.serverDeviceId, () => requestBackgroundSync('write'))
  }

  function publishUpdated(): void {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
    window.dispatchEvent(new CustomEvent('auralis-sync-updated'))
  }

  async function runCycle(scope: StoreSyncScopeTicket, canContinue: () => boolean, isManual: () => boolean): Promise<void> {
    requireCurrentSyncScope(scope)
    const repositoryForSync = await getRepository(scope)
    requireCurrentSyncScope(scope)

    isPushing.value = true
    isPulling.value = true
    try {
      const assetQueue = await getAssetQueue(scope)
      requireCurrentSyncScope(scope)
      if (!canContinue()) return
      const result = await runCoreSyncWithAssetQueueWakeup(assetQueue, scope.isCurrent, () => runSyncCycle({
        repository: repositoryForSync,
        api: useSyncApi,
        serverDeviceId: scope.serverDeviceId,
        scope,
        isCurrent: scope.isCurrent,
      }), () => canContinue() && isOnline(), isManual)
      requireCurrentSyncScope(scope)
      cursor.value = result.cursor
      resetRequired.value = false
      if (result.changedResourceTypes.size > 0) {
        publishProjectionChange({
          resourceTypes: result.changedResourceTypes,
          ...(result.rejectedTaskIds.length > 0 ? { rejectedTaskIds: new Set(result.rejectedTaskIds) } : {}),
          ...(result.rejectedSubjectCreates?.length ? { rejectedSubjectCreates: result.rejectedSubjectCreates } : {}),
        })
        publishUpdated()
      }
      // This call is deliberately part of the completed core cycle: startup's
      // initial sync can finish before runtime event listeners are registered.
      if (canContinue()) {
        try {
          await reconcileOverviews(scope)
        } catch (error) {
          if (!scope.isCurrent()) throw new SyncScopeChangedError()
          console.warn('[useSyncStore] Overview reconciliation deferred', error)
        }
      }
      requireCurrentSyncScope(scope)

      if (canContinue()) {
        try {
          const { ReviewSyncService } = await import('@/services/reviewSyncService')
          const { localDb, getLocalSqlDatabase } = await import('@/services/localDb')
          await localDb.init()
          requireCurrentSyncScope(scope)
          if (canContinue()) {
            const reviewSync = new ReviewSyncService(getLocalSqlDatabase(), repositoryForSync)
            const reviewResult = await reviewSync.syncAllPending(scope.userId, scope.serverDeviceId, scope)
            requireCurrentSyncScope(scope)
            reviewSyncErrorCode.value = reviewResult.protocolBlocked
              ? 'PROTOCOL_BLOCKED'
              : reviewResult.conflictCount > 0
                ? 'CONFLICT'
                : null
            publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE', 'STATS']) })
            publishUpdated()
          }
        } catch (error) {
          if (!scope.isCurrent()) throw new SyncScopeChangedError()
          console.warn('[useSyncStore] Review sync deferred', error)
        }
      }
      requireCurrentSyncScope(scope)
      // A focus record can reference a task just pushed by the core cycle.
      if (canContinue()) {
        const pomodoroStore = usePomodoroStore()
        await pomodoroStore.flushPending(canContinue).catch((error) => {
          if (scope.isCurrent()) console.warn('[useSyncStore] Focus session sync deferred', error)
        })
        if (canContinue()) {
          await pomodoroStore.pullRemoteSessions(canContinue, scope).catch((error) => {
            if (scope.isCurrent()) console.warn('[useSyncStore] Focus session pull deferred', error)
          })
        }
      }
      requireCurrentSyncScope(scope)

      // A previous failure remains visible until this complete cycle succeeds.
      lastSyncError.value = null
      lastSyncErrorCode.value = null
      // A terminal receipt can unlock another persisted intention. Drain through the existing single flight.
      if (result.ordinarySettled > 0) {
        const pending = await repositoryForSync.listPending()
        requireCurrentSyncScope(scope)
        if (pending.length > 0) {
          syncRequestedKey = scope.key
          syncRequested = true
        }
      }
    } catch (error) {
      if (!scope.isCurrent()) {
        if (error instanceof QueueReleasedError) throw error
        throw new SyncScopeChangedError()
      }
      const safe = classifyClientError(error, 'SYNC')
      logClientError('[useSyncStore] sync failed', error, safe)
      lastSyncError.value = safe.message
      lastSyncErrorCode.value = safe.code
      // A rejected Subject repair persists reset_required before requesting
      // the snapshot. Reflect that durable state even when the request fails,
      // so the next cycle and the UI both remain on the reset path.
      const state = await repositoryForSync.getSyncState().catch(() => null)
      requireCurrentSyncScope(scope)
      if (state) {
        cursor.value = state.cursor
        resetRequired.value = state.resetRequired
      }
      throw error
    } finally {
      if (scope.isCurrent()) {
        isPushing.value = false
        isPulling.value = false
      }
    }
  }

  async function flush(manual: boolean): Promise<void> {
    const scope = activeSyncScope
    if (!scope || !scope.isCurrent() || !authStore.isAuthenticated) return
    if (!isOnline()) {
      if (manual) throw new SyncOfflineError('SYNC_OFFLINE')
      return
    }
    if (!manual && !autoSyncEnabled.value) return
    const scopeKey = scope.key
    if (cyclePromise && cyclePromiseKey === scope.key && cycleMode) {
      if (manual) cycleMode.manual = true
      syncRequestedKey = scope.key
      syncRequested = true
      return cyclePromise
    }

    const mode = { manual }
    cycleMode = mode
    const canContinue = (): boolean => scope.isCurrent() && (mode.manual || autoSyncEnabled.value)
    const pending = Promise.resolve().then(async () => {
      try {
        do {
          requireCurrentSyncScope(scope)
          if (syncRequestedKey === scopeKey) {
            syncRequested = false
            syncRequestedKey = null
          }
          if (!canContinue()) break
          await runCycle(scope, canContinue, () => mode.manual)
        } while (syncRequested && isOnline())
      } finally {
        if (cyclePromiseKey === scopeKey) {
          cyclePromise = null
          cyclePromiseKey = null
          cycleMode = null
          if (syncRequestedKey === scopeKey) {
            syncRequested = false
            syncRequestedKey = null
          }
        }
      }
    })
    cyclePromiseKey = scopeKey
    cyclePromise = pending
    return pending
  }

  async function flushNow(): Promise<void> {
    await flush(true)
  }

  async function flushBackground(): Promise<void> {
    await flush(false)
  }

  async function getUnfinishedAssetUploadStatus(): Promise<'pending' | 'failed' | null> {
    const scope = activeSyncScope
    if (!scope?.isCurrent()) return null
    const assetRepository = await getLocalAssetRepository(scope.userId, scope.serverDeviceId)
    const status = await assetRepository.getUnfinishedUploadStatus()
    requireCurrentSyncScope(scope)
    return status
  }

  function requestBackgroundSync(_reason: 'startup' | 'write' | 'realtime' | 'online' | 'read'): void {
    if (!authStore.isAuthenticated || !autoSyncEnabled.value) return
    scheduler.request()
  }

  async function resetOfflineData(): Promise<void> {
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const sessionId = authStore.sessionId
    if (!authStore.isAuthenticated || !userId || !serverDeviceId || !sessionId) {
      throw new Error('Sync requires an authenticated user and device')
    }
    const isIdentityCurrent = (): boolean => authStore.isAuthenticated
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
      && authStore.sessionId === sessionId

    syncScopeGeneration += 1
    const resetGeneration = syncScopeGeneration
    const isResetCurrent = (): boolean => !isDisposed
      && syncScopeGeneration === resetGeneration
      && isIdentityCurrent()
    scheduler.cancel()
    activeSyncScope = null
    syncRequestedKey = null
    syncRequested = false
    cycleMode = null
    isPulling.value = false
    isPushing.value = false
    bumpLocalAssetResetEpoch(userId, serverDeviceId)
    if (assetQueueUserId === userId && assetQueueDeviceId === serverDeviceId) {
      assetQueueUserId = null
      assetQueueDeviceId = null
      assetQueuePromise = null
      assetQueuePromiseToken = null
    }
    const inFlightCycle = cyclePromise
    let restartDocumentRuntime: (() => Promise<void>) | null = null
    let shouldRestartBeforeReturn = true
    try {
      await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId)
      if (!isResetCurrent()) return

      resetOverviewScopeLifecycle(userId, serverDeviceId)
      restartDocumentRuntime = (await offlineResetRuntimeHooks.stopForReset?.({ userId, serverDeviceId })) ?? null
      if (!isResetCurrent()) return

      if (inFlightCycle) {
        await inFlightCycle.catch(() => undefined)
      }
      if (!isResetCurrent()) return

      await usePomodoroStore().resetLocalState().catch(() => undefined)
      if (!isResetCurrent()) return

      let localAssetIdsToPurge: string[] = []
      let assetRepoForPurge: Awaited<ReturnType<typeof getLocalAssetRepository>> | null = null
      const serverCacheIds = new Set<string>()
      const localCacheIds = new Set<string>()
      await withLocalAssetLifecycleLock(userId, serverDeviceId, async () => {
        bumpLocalAssetResetEpoch(userId, serverDeviceId)
        try {
          assetRepoForPurge = await getLocalAssetRepository(userId, serverDeviceId)
          localAssetIdsToPurge = (await assetRepoForPurge.listAssetFiles()).map((file) => file.localAssetId)
        } catch {
          assetRepoForPurge = null
          localAssetIdsToPurge = []
        }
        try {
          const jobRepo = await getDocumentProcessingJobRepository(userId, serverDeviceId)
          for (const job of await jobRepo.list()) {
            const cacheId = validatedDocumentCacheId(job.payloadCacheId, job.payloadReceipt?.cacheId)
            if (cacheId) serverCacheIds.add(cacheId)
          }
        } catch {
          // Best-effort collection before storage reset
        }
        try {
          const parsedRepo = await getLocalParsedDocumentRepository(userId, serverDeviceId)
          for (const record of await parsedRepo.listAll()) {
            const serverCacheId = record.serverCacheId?.trim()
            if (serverCacheId) serverCacheIds.add(serverCacheId)
            const localCacheId = record.localCacheId?.trim()
            if (localCacheId) localCacheIds.add(localCacheId)
          }
        } catch {
          // Best-effort collection before storage reset
        }
        if (!isResetCurrent()) return

        repository = null
        repositoryKey = null
        const repositoryForSync = await getLocalRepository(userId, serverDeviceId)
        if (!isResetCurrent()) return
        await repositoryForSync.resetOfflineStorage()
        if (!isResetCurrent()) return
        repository = repositoryForSync
        repositoryKey = `${userId}:${serverDeviceId}`
      })
      if (!isResetCurrent()) return

      if (assetRepoForPurge && localAssetIdsToPurge.length > 0) {
        await getOrCreateLocalAssetService(assetRepoForPurge)
          .purgeNativeAssetsForReset(localAssetIdsToPurge)
          .catch(() => undefined)
      }
      if (isTauriEnvironment()) {
        for (const cacheId of serverCacheIds) {
          await documentCacheDelete(cacheId).catch(() => undefined)
        }
        for (const cacheId of localCacheIds) {
          await documentLocalCacheDelete(cacheId).catch(() => undefined)
        }
      }
      if (!isResetCurrent()) return

      clearRecentLearningHistory({ userId, serverDeviceId })
      resetOverviewScopeLifecycle(userId, serverDeviceId)
      cursor.value = null
      resetRequired.value = true
      lastSyncError.value = null
      lastSyncErrorCode.value = null
      reviewSyncErrorCode.value = null
      isPulling.value = false
      isPushing.value = false

      publishProjectionChange({
        origin: 'reset',
        resourceTypes: new Set(['SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE', 'ASSET', 'REVIEW_STATE', 'STATS']),
      })
      publishUpdated()
      shouldRestartBeforeReturn = false
    } finally {
      if (isResetCurrent() && !activeSyncScope) {
        activeSyncScope = createSyncScopeTicket()
      }
      if (shouldRestartBeforeReturn && isResetCurrent() && restartDocumentRuntime) {
        void restartDocumentRuntime().catch((error) => console.warn('[useSyncStore] document runtime restart failed', error))
      }
    }
    try {
      if (isResetCurrent() && isOnline() && activeSyncScope?.isCurrent()) {
        await flushNow()
      }
    } finally {
      if (isResetCurrent() && restartDocumentRuntime) {
        void restartDocumentRuntime().catch((error) => console.warn('[useSyncStore] document runtime restart failed', error))
      }
    }
  }

  onScopeDispose(() => {
    isDisposed = true
    syncScopeGeneration += 1
    activeSyncScope = null
    syncRequested = false
    syncRequestedKey = null
    cycleMode = null
    scheduler.dispose()
    if (assetQueueUserId && assetQueueDeviceId) {
      void releaseLocalAssetSyncQueueAndWait(assetQueueUserId, assetQueueDeviceId).catch(() => undefined)
      assetQueueUserId = null
      assetQueueDeviceId = null
      assetQueuePromise = null
      assetQueuePromiseToken = null
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('auralis-realtime-event', overviewRealtimeHandler)
      window.removeEventListener('online', overviewOnlineHandler)
    }
    unsubscribeOverviewIntent?.()
    unsubscribeOverviewIntent = null
  })

  return {
    cursor,
    resetRequired,
    isPulling,
    isPushing,
    isSyncing,
    lastSyncError,
    lastSyncErrorCode,
    reviewSyncError,
    requestBackgroundSync,
    getUnfinishedAssetUploadStatus,
    flushBackground,
    flushNow,
    resetOfflineData,
  }
})
