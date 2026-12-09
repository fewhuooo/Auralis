import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore, getActivePinia } from 'pinia'
import { useAuthStore } from '@/store/useAuthStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useSyncApi } from '@/api/useSyncApi'
import { autoSyncEnabled } from '@/services/desktopPreferences'
import { completeUpload, createUploadIntent, uploadToObjectStorage } from '@/api/useAssetApi'
import {
  beginLocalDatabaseResetBarrier,
  getDocumentProcessingJobRepositoryForReset,
  getLocalAssetRepositoryForReset,
  getLocalParsedDocumentRepositoryForReset,
  getLocalRepositoryForReset,
} from '@/services/localDb'
import { documentCacheDelete, documentLocalCacheDelete, isTauriEnvironment } from '@/api/tauri'
import { validatedDocumentCacheId } from '@/services/documentProcessing/cacheSafety'
import { bumpLocalAssetResetEpoch, withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'
import {
  SyncCoordinator,
  SyncOfflineError,
  SyncScopeChangedError,
  createInitialChannelStatuses,
  type CoreChannelOutcome,
  type FocusSyncMode,
  type RealtimeEvent,
  type ReviewChannelOutcome,
  type SyncChannel,
  type SyncChannelStatus,
  type SyncCoordinatorSnapshot,
  type SyncResourceType,
  type SyncTriggerReason,
} from '@/services/localCore'
import {
  activatePcSessionRuntime,
  deactivatePcSessionRuntime,
  deactivatePcSessionRuntimeIfCurrent,
  getActivePcSessionRuntime,
  pcSessionRuntimeManager,
  type PcSessionRuntime,
} from '@/services/sessionRuntime'
import { publishProjectionChange } from '@/services/localProjectionEvents'
import { runSyncCycle } from '@/services/syncCycle'
import {
  LocalAssetService,
  clearLocalAssetServiceCache,
  getOrCreateLocalAssetService,
} from '@/services/localAssetService'
import {
  LocalSourceDraftService,
  clearLocalSourceDraftServiceCache,
} from '@/services/localSourceDraftService'
import {
  getOrCreateLocalAssetSyncQueue,
  releaseLocalAssetSyncQueueAndWait,
  QueueReleasedError,
  type LocalAssetSyncQueue,
} from '@/services/localAssetSyncQueue'
import { classifyClientError, logClientError } from '@/services/clientErrorPolicy'
import { reconcileOverviewResults, type OverviewSyncSource } from '@/services/overviewResultsSyncService'
import { subscribeOverviewIntentCreated } from '@/services/overviewSyncWakeup'
import { clearRecentLearningHistory } from '@/services/recentLearningTracker'
import { clearChatProtocolMappings } from '@/store/useChatStore'
import { clearNoteAiBaselines } from '@/store/useNoteStore'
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
  stopForReset?: (scope: { userId: string; serverDeviceId: string; sessionId?: string | null }) => Promise<(() => Promise<void>) | null>
}

export interface SyncUpdatedEventDetail {
  resourceTypes: string[]
  hadSnapshotReset: boolean
}

let offlineResetRuntimeHooks: OfflineResetRuntimeHooks = {}
let activeRealtimeEventSyncListeners = 0

export function hasActiveRealtimeEventSyncListener(): boolean {
  return activeRealtimeEventSyncListeners > 0
}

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

export { SyncOfflineError }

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
  const channelStatuses = ref<Record<SyncChannel, SyncChannelStatus>>(createInitialChannelStatuses())
  const reviewSyncError = computed<string | null>(() =>
    reviewSyncErrorCode.value ? t(reviewSyncErrorMessages[reviewSyncErrorCode.value]) : null)
  const isSyncing = computed(() => isPulling.value || isPushing.value)

  let assetQueuePromise: Promise<LocalAssetSyncQueue> | null = null
  let assetQueuePromiseToken: object | null = null
  let assetQueueRuntimeKey: symbol | null = null
  const runtimesWithAssetQueue = new WeakSet<PcSessionRuntime>()
  const runtimesWithSyncExtensions = new WeakSet<PcSessionRuntime>()
  const resettingScopes = new Set<string>()

  function scopeIdentityKey(userId: string, serverDeviceId: string, sessionId: string): string {
    return `${userId}\u0000${serverDeviceId}\u0000${sessionId}`
  }

  const authStore = useAuthStore()
  let syncScopeGeneration = 0
  let isDisposed = false
  let activeRuntime: PcSessionRuntime | null = null

  function clearProjectedState(): void {
    cursor.value = null
    resetRequired.value = false
    lastSyncError.value = null
    lastSyncErrorCode.value = null
    reviewSyncErrorCode.value = null
    isPushing.value = false
    isPulling.value = false
    channelStatuses.value = createInitialChannelStatuses()
  }

  function applyCoordinatorSnapshot(snapshot: SyncCoordinatorSnapshot): void {
    cursor.value = snapshot.cursor
    resetRequired.value = snapshot.resetRequired
    isPulling.value = snapshot.isPulling
    isPushing.value = snapshot.isPushing
    lastSyncError.value = snapshot.lastSyncError
    lastSyncErrorCode.value = snapshot.lastSyncErrorCode
    channelStatuses.value = snapshot.channels
    const blockerCode = snapshot.channels.review.domainBlocker?.code
    reviewSyncErrorCode.value = blockerCode === 'PROTOCOL_BLOCKED'
      ? 'PROTOCOL_BLOCKED'
      : blockerCode === 'CONFLICT'
        ? 'CONFLICT'
        : null
  }

  function clearLocalAssetQueueRefs(runtimeKey?: symbol): void {
    if (runtimeKey === undefined || assetQueueRuntimeKey === runtimeKey) {
      assetQueueRuntimeKey = null
      assetQueuePromise = null
      assetQueuePromiseToken = null
    }
  }

  function getAssetQueue(runtime: PcSessionRuntime): Promise<LocalAssetSyncQueue> {
    if (!runtime.isCurrent()) {
      return Promise.reject(new SyncScopeChangedError())
    }
    const { userId, serverDeviceId } = runtime.identity
    if (assetQueueRuntimeKey !== runtime.key || !assetQueuePromise) {
      assetQueueRuntimeKey = runtime.key
      runtimesWithAssetQueue.add(runtime)

      const currentToken = {}
      assetQueuePromiseToken = currentToken
      const pendingQueue = (async () => {
        try {
          await pcSessionRuntimeManager.waitForPreviousDisposals()
          if (assetQueuePromiseToken !== currentToken || !runtime.isCurrent()) {
            throw new QueueReleasedError()
          }

          const assetRepository = runtime.localAssetRepository
          const assetService = new LocalAssetService(assetRepository)
          const draftService = new LocalSourceDraftService(assetRepository, runtime.localRepository)

          // Reconcile only the captured owner/device before starting its upload queue.
          if (isTauriEnvironment()) {
            await assetService.reconcileLocalAssets()
          }
          if (assetQueuePromiseToken !== currentToken || !runtime.isCurrent()) {
            throw new QueueReleasedError()
          }

          const queue = await getOrCreateLocalAssetSyncQueue({
            assetRepository,
            assetService,
            draftService,
            api: {
              createUploadIntent: (data) => createUploadIntent(data, runtime.scopeTicket),
              uploadToObjectStorage,
              completeUpload: (assetId) => completeUpload(assetId, runtime.scopeTicket),
            },
            onWakeup: () => {
              if (!runtime.isCurrent()) return
              const coordinator = runtime.getSyncCoordinator()
              if (!coordinator) return
              if (isSyncing.value) {
                coordinator.markChannelsDirty(['core'])
                return
              }
              coordinator.requestBackgroundSync('write', ['core'])
            },
            onRetryDue: () => {
              if (!runtime.isCurrent()) return
              void runtime.getSyncCoordinator()?.flushBackground(['asset']).catch(() => undefined)
            },
            wakeOnOnline: false,
          })

          if (assetQueuePromiseToken !== currentToken || !runtime.isCurrent()) {
            if (assetQueueRuntimeKey === runtime.key) {
              void releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId).catch(() => undefined)
            }
            throw new QueueReleasedError()
          }

          return queue
        } catch (error) {
          if (assetQueuePromiseToken === currentToken) {
            clearLocalAssetQueueRefs(runtime.key)
          }
          throw error
        }
      })()
      assetQueuePromise = pendingQueue
    }
    return assetQueuePromise
  }

  function publishUpdated(detail?: SyncUpdatedEventDetail): void {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
    window.dispatchEvent(new CustomEvent('auralis-sync-updated', detail ? { detail } : undefined))
  }

  async function reconcileOverviews(runtime: PcSessionRuntime): Promise<void> {
    if (!runtime.isCurrent()) return
    const [sourceRows, subjectRows] = await Promise.all([
      runtime.localRepository.list<Record<string, unknown>>('SOURCE', { includeDeleted: false }),
      runtime.localRepository.list<Record<string, unknown>>('SUBJECT', { includeDeleted: false }),
    ])
    const isCurrent = (): boolean => runtime.isCurrent()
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
      const row = await runtime.localRepository.read<Record<string, unknown>>('SOURCE', expected.id)
      const value = row?.value
      return isCurrent() && Boolean(row && !row.deletedAt && value && value.id === expected.id && value.type === 'FILE'
        && value.ingestionStatus === 'READY' && value.ingestionRevision === expected.ingestionRevision)
    }
    const isSubjectCurrent = async (subjectId: string): Promise<boolean> => {
      if (!isCurrent()) return false
      const row = await runtime.localRepository.read<Record<string, unknown>>('SUBJECT', subjectId)
      return isCurrent() && Boolean(row && !row.deletedAt && row.id === subjectId)
    }
    const getCurrentSources = async (): Promise<OverviewSyncSource[]> => {
      if (!isCurrent()) return []
      const rows = await runtime.localRepository.list<Record<string, unknown>>('SOURCE', { includeDeleted: false })
      return isCurrent() ? mapSources(rows) : []
    }
    const overviewResult = await reconcileOverviewResults(runtime.overviewRepository, {
      sources,
      subjectIds,
      isCurrent,
      isSourceCurrent,
      isSubjectCurrent,
      getCurrentSources,
      scope: runtime.scopeTicket,
    })
    if (overviewResult.firstTransportError !== null) {
      throw overviewResult.firstTransportError
    }
  }

  function createCoordinatorForRuntime(runtime: PcSessionRuntime): SyncCoordinator {
    let initialCoreHydrated = false
    const coordinator = new SyncCoordinator({
      scope: runtime.scopeTicket,
      isOnline,
      isAutoSyncEnabled: () => autoSyncEnabled.value,
      classifyError: (error) => {
        const safe = classifyClientError(error, 'SYNC')
        return { message: safe.message, code: safe.code }
      },
      logDeferredError: (channel, error) => {
        const safe = classifyClientError(error, 'SYNC')
        logClientError(`[useSyncStore] ${channel} sync failed`, error, safe)
      },
      isScopeInterruptedError: (error) => error instanceof QueueReleasedError,
      onSnapshotChange: (snapshot) => {
        if (!runtime.isCurrent()) return
        applyCoordinatorSnapshot(snapshot)
      },
      beforePass: () => pcSessionRuntimeManager.waitForPreviousDisposals(),
      hasPendingCoreMutations: async (resourceTypes: readonly SyncResourceType[]) => {
        const unresolved = await runtime.localRepository.listUnresolved()
        return unresolved.some(
          (mutation) => (mutation.status === 'pending' || mutation.status === 'inflight')
            && resourceTypes.includes(mutation.resourceType as SyncResourceType),
        )
      },
      hasPendingFocusTaskDependency: () => runtime.focusRepository.hasPendingTaskDependency(),
      needsCoreBeforeReview: async () => {
        const state = await runtime.localRepository.getSyncState()
        return state.resetRequired || state.cursor === null
      },
      needsCoreBeforeOverview: async () => {
        const state = await runtime.localRepository.getSyncState()
        if (state.resetRequired || state.cursor === null) return true
        const outbox = await runtime.overviewRepository.listOverviewOutbox()
        const activeIntents = outbox.filter((row) =>
          row.state === 'PREPARED' || row.state === 'PENDING' || row.state === 'INFLIGHT')
        if (activeIntents.length === 0) return false
        for (const intent of activeIntents) {
          if (intent.scopeType === 'FILE') {
            const sourceRow = await runtime.localRepository.read<Record<string, unknown>>('SOURCE', intent.scopeId)
            const value = sourceRow?.value
            if (
              !sourceRow
              || sourceRow.deletedAt !== null
              || value?.type !== 'FILE'
              || value?.ingestionStatus !== 'READY'
              || value?.ingestionRevision !== intent.revisionKey
            ) {
              return true
            }
          } else if (intent.scopeType === 'SUBJECT') {
            const subjectRow = await runtime.localRepository.read<Record<string, unknown>>('SUBJECT', intent.scopeId)
            if (!subjectRow || subjectRow.deletedAt !== null) return true
          }
        }
        return false
      },
      runAsset: async (context) => {
        if (!context.canContinue()) return
        const assetQueue = await getAssetQueue(runtime)
        if (!runtime.isCurrent()) throw new SyncScopeChangedError()
        await assetQueue.wakeUp(() => context.canContinue() && isOnline())
      },
      runCore: async (): Promise<CoreChannelOutcome> => {
        initialCoreHydrated = true
        const result = await runSyncCycle({
          repository: runtime.localRepository,
          api: useSyncApi,
          serverDeviceId: runtime.identity.serverDeviceId,
          scope: runtime.scopeTicket,
          isCurrent: runtime.scopeTicket.isCurrent,
        })
        if (!runtime.isCurrent()) throw new SyncScopeChangedError()
        if (result.changedResourceTypes.size > 0) {
          publishProjectionChange({
            resourceTypes: result.changedResourceTypes,
            ...(result.rejectedTaskIds.length > 0 ? { rejectedTaskIds: new Set(result.rejectedTaskIds) } : {}),
            ...(result.rejectedSubjectCreates?.length ? { rejectedSubjectCreates: result.rejectedSubjectCreates } : {}),
          })
          publishUpdated({
            resourceTypes: [...result.changedResourceTypes],
            hadSnapshotReset: result.hadSnapshotReset,
          })
        }
        const hasMorePending = result.ordinarySettled > 0
          ? (await runtime.localRepository.listPending()).length > 0
          : false
        return {
          cursor: result.cursor,
          changedResourceTypes: result.changedResourceTypes,
          ordinarySettled: result.ordinarySettled,
          hasMorePending,
          hadSnapshotReset: result.hadSnapshotReset,
          sourceReadyOrDeletedChanged: result.sourceReadyOrDeletedChanged,
        }
      },
      runOverview: async (context) => {
        if (!context.canContinue()) return
        await reconcileOverviews(runtime)
      },
      runReview: async (context): Promise<ReviewChannelOutcome> => {
        if (!context.canContinue()) {
          return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
        }
        const { ReviewSyncService } = await import('@/services/reviewSyncService')
        const { localDb } = await import('@/services/localDb')
        await localDb.init()
        if (!runtime.isCurrent()) throw new SyncScopeChangedError()
        if (!context.canContinue()) {
          return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
        }
        const reviewSync = new ReviewSyncService(runtime.db, runtime.localRepository)
        const reviewResult = await reviewSync.syncAllPending(
          runtime.identity.userId,
          runtime.identity.serverDeviceId,
          runtime.scopeTicket,
          { deferOnStaleCoreVersion: context.deferReviewOnStaleCoreVersion },
        )
        if (!runtime.isCurrent()) throw new SyncScopeChangedError()
        const normalized = reviewResult as Partial<ReviewChannelOutcome> | undefined
        const outcome: ReviewChannelOutcome = {
          protocolBlocked: Boolean(normalized?.protocolBlocked),
          conflictCount: Number(normalized?.conflictCount ?? 0),
          syncedCommandCount: Number(normalized?.syncedCommandCount ?? 0),
          needsCoreSync: Boolean(normalized?.needsCoreSync),
        }
        if (!context.deferReviewOnStaleCoreVersion || !outcome.needsCoreSync) {
          publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE', 'STATS']) })
          publishUpdated({ resourceTypes: ['REVIEW_STATE', 'STATS'], hadSnapshotReset: false })
        }
        if (reviewResult.transportError !== undefined) {
          throw reviewResult.transportError
        }
        return outcome
      },
      runFocus: async (context) => {
        if (!context.canContinue()) return
        if (context.focusMode === 'push_pull') {
          const pushResult = await runtime.focusSyncService.flushPending(context.scope, context.canContinue)
          if (pushResult.lastError !== undefined) {
            throw pushResult.lastError
          }
        }
        if (!runtime.isCurrent()) throw new SyncScopeChangedError()
        if (context.canContinue()) {
          await runtime.focusSyncService.pullRemoteSessions(context.scope, context.canContinue)
        }
      },
      readCoreStateAfterError: async () => {
        initialCoreHydrated = true
        return runtime.localRepository.getSyncState().catch(() => null)
      },
    })

    runtime.attachSyncCoordinator(coordinator)
    void runtime.localRepository.getSyncState().then((state) => {
      if (!initialCoreHydrated && runtime.isCurrent()) {
        coordinator.setInitialCoreState(state.cursor, state.resetRequired)
      }
    }).catch(() => undefined)
    return coordinator
  }

  const owningPinia = getActivePinia()

  function activateCurrentAuthRuntime(): PcSessionRuntime | null {
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const sessionId = authStore.sessionId
    if (!authStore.isAuthenticated || !userId || !serverDeviceId || !sessionId || isDisposed) {
      return null
    }
    if (resettingScopes.has(scopeIdentityKey(userId, serverDeviceId, sessionId))) {
      return null
    }
    if (
      activeRuntime
      && !activeRuntime.isDisposed()
      && activeRuntime.identity.userId === userId
      && activeRuntime.identity.serverDeviceId === serverDeviceId
      && activeRuntime.identity.sessionId === sessionId
    ) {
      return activeRuntime
    }
    const managed = getActivePcSessionRuntime()
    const runtime = (
      managed
      && !managed.isDisposed()
      && managed.isCurrent()
      && managed.identity.userId === userId
      && managed.identity.serverDeviceId === serverDeviceId
      && managed.identity.sessionId === sessionId
    )
      ? managed
      : activatePcSessionRuntime(
        { userId, serverDeviceId, sessionId },
        () => !isDisposed
          && (!owningPinia || getActivePinia() === owningPinia)
          && authStore.isAuthenticated
          && authStore.user?.id === userId
          && authStore.serverDeviceId === serverDeviceId
          && authStore.sessionId === sessionId,
        owningPinia ?? null,
      )
    if (!runtimesWithSyncExtensions.has(runtime)) {
      runtimesWithSyncExtensions.add(runtime)
      runtime.registerExtension({
        name: 'sync-store-asset-queue',
        stop: async () => {
          const ownsQueue = runtimesWithAssetQueue.has(runtime)
          clearLocalAssetQueueRefs(runtime.key)
          if (ownsQueue) {
            await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId).catch(() => undefined)
          }
        },
      })
    }
    if (!runtime.getSyncCoordinator()) {
      createCoordinatorForRuntime(runtime)
    }
    activeRuntime = runtime
    return runtime
  }

  function ensureActiveRuntime(): PcSessionRuntime | null {
    if (activeRuntime && activeRuntime.isCurrent()) return activeRuntime
    const managed = getActivePcSessionRuntime()
    if (managed && managed.isCurrent() && managed.getSyncCoordinator()) {
      activeRuntime = managed
      return managed
    }
    return activateCurrentAuthRuntime()
  }

  activateCurrentAuthRuntime()

  watch(autoSyncEnabled, (enabled) => {
    if (enabled) requestBackgroundSync('online')
  })

  watch(
    () => (
      authStore.isAuthenticated && authStore.user?.id && authStore.serverDeviceId && authStore.sessionId
        ? { userId: authStore.user.id, deviceId: authStore.serverDeviceId, sessionId: authStore.sessionId }
        : null
    ),
    (newVal, oldVal) => {
      const same = newVal !== null && oldVal !== null
        && newVal.userId === oldVal.userId
        && newVal.deviceId === oldVal.deviceId
        && newVal.sessionId === oldVal.sessionId
      if (same) return
      const previousRuntime = activeRuntime
      if (oldVal) {
        syncScopeGeneration += 1
        clearProjectedState()
        if (activeRuntime) clearLocalAssetQueueRefs(activeRuntime.key)
        activeRuntime = null
      }
      if (newVal) {
        activateCurrentAuthRuntime()
      } else if (oldVal) {
        void deactivatePcSessionRuntimeIfCurrent(previousRuntime, 'auth-change').catch(() => undefined)
      }
    },
    { flush: 'sync' },
  )

  const overviewRealtimeHandler = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return
    const record = detail as Record<string, unknown>
    const type = record.type
    if (typeof type !== 'string' || !type) return
    const hasOwnerFields = record.userId !== undefined || record.deviceId !== undefined || record.sessionId !== undefined
    if (hasOwnerFields) {
      const runtime = ensureActiveRuntime()
      if (!runtime || !runtime.isCurrent()) return
      if (
        record.userId !== runtime.identity.userId
        || record.deviceId !== runtime.identity.serverDeviceId
        || record.sessionId !== runtime.identity.sessionId
      ) {
        return
      }
    }
    requestRealtimeEventSync(detail as RealtimeEvent)
  }

  const overviewOnlineHandler = (): void => { requestBackgroundSync('online') }
  let unsubscribeOverviewIntent: (() => void) | null = null
  let hasRealtimeWindowListener = false
  if (typeof window !== 'undefined') {
    window.addEventListener('auralis-realtime-event', overviewRealtimeHandler)
    activeRealtimeEventSyncListeners += 1
    hasRealtimeWindowListener = true
    window.addEventListener('online', overviewOnlineHandler)
    unsubscribeOverviewIntent = subscribeOverviewIntentCreated(
      window,
      detail => authStore.isAuthenticated && authStore.user?.id === detail.userId
        && authStore.serverDeviceId === detail.serverDeviceId,
      () => requestBackgroundSync('write', ['overview']),
    )
  }

  async function flushNow(channels?: readonly SyncChannel[]): Promise<void> {
    const runtime = ensureActiveRuntime()
    if (!runtime || !runtime.isCurrent()) return
    await runtime.getSyncCoordinator()?.flushNow(channels)
  }

  async function flushBackground(channels?: readonly SyncChannel[]): Promise<void> {
    const runtime = ensureActiveRuntime()
    if (!runtime || !runtime.isCurrent()) return
    await runtime.getSyncCoordinator()?.flushBackground(channels)
  }

  async function getUnfinishedAssetUploadStatus(): Promise<'pending' | 'failed' | null> {
    const runtime = ensureActiveRuntime()
    if (!runtime || !runtime.isCurrent()) return null
    const status = await runtime.localAssetRepository.getUnfinishedUploadStatus()
    if (!runtime.isCurrent()) throw new SyncScopeChangedError()
    return status
  }

  function requestBackgroundSync(
    reason: Exclude<SyncTriggerReason, 'manual'>,
    channels?: readonly SyncChannel[],
    options?: { focusMode?: FocusSyncMode },
  ): void {
    if (!authStore.isAuthenticated || !autoSyncEnabled.value) return
    const runtime = ensureActiveRuntime()
    runtime?.getSyncCoordinator()?.requestBackgroundSync(reason, channels, options)
  }

  function requestRealtimeEventSync(event?: RealtimeEvent | null): void {
    if (!authStore.isAuthenticated || !autoSyncEnabled.value) return
    const runtime = ensureActiveRuntime()
    runtime?.getSyncCoordinator()?.handleRealtimeEvent(event)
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

    const resetKey = scopeIdentityKey(userId, serverDeviceId, sessionId)
    resettingScopes.add(resetKey)
    const releaseDbResetBarrier = beginLocalDatabaseResetBarrier(userId, serverDeviceId)
    activeRuntime = null
    clearProjectedState()
    bumpLocalAssetResetEpoch(userId, serverDeviceId)
    clearLocalAssetQueueRefs()

    let restartDocumentRuntime: (() => Promise<void>) | null = null
    let shouldRestartBeforeReturn = true
    try {
      await deactivatePcSessionRuntime('reset')
      if (!isResetCurrent()) return

      await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId)
      if (!isResetCurrent()) return

      resetOverviewScopeLifecycle(userId, serverDeviceId)
      restartDocumentRuntime = (await offlineResetRuntimeHooks.stopForReset?.({ userId, serverDeviceId, sessionId })) ?? null
      if (!isResetCurrent()) return

      await usePomodoroStore().resetLocalState().catch(() => undefined)
      if (!isResetCurrent()) return

      let localAssetIdsToPurge: string[] = []
      let assetRepoForPurge: Awaited<ReturnType<typeof getLocalAssetRepositoryForReset>> | null = null
      const serverCacheIds = new Set<string>()
      const localCacheIds = new Set<string>()
      await withLocalAssetLifecycleLock(userId, serverDeviceId, async () => {
        bumpLocalAssetResetEpoch(userId, serverDeviceId)
        try {
          assetRepoForPurge = await getLocalAssetRepositoryForReset(userId, serverDeviceId)
          localAssetIdsToPurge = (await assetRepoForPurge.listAssetFiles()).map((file) => file.localAssetId)
        } catch {
          assetRepoForPurge = null
          localAssetIdsToPurge = []
        }
        try {
          const jobRepo = await getDocumentProcessingJobRepositoryForReset(userId, serverDeviceId)
          for (const job of await jobRepo.list()) {
            const cacheId = validatedDocumentCacheId(job.payloadCacheId, job.payloadReceipt?.cacheId)
            if (cacheId) serverCacheIds.add(cacheId)
          }
        } catch {
          // Best-effort collection before storage reset
        }
        try {
          const parsedRepo = await getLocalParsedDocumentRepositoryForReset(userId, serverDeviceId)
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

        const repositoryForSync = await getLocalRepositoryForReset(userId, serverDeviceId)
        if (!isResetCurrent()) return
        await repositoryForSync.resetOfflineStorage()
        if (!isResetCurrent()) return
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
      clearChatProtocolMappings(userId)
      clearNoteAiBaselines(userId, serverDeviceId)
      clearLocalAssetServiceCache(userId, serverDeviceId)
      clearLocalSourceDraftServiceCache(userId, serverDeviceId)
      resetOverviewScopeLifecycle(userId, serverDeviceId)
      clearProjectedState()
      resetRequired.value = true

      publishProjectionChange({
        origin: 'reset',
        resourceTypes: new Set(['SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE', 'ASSET', 'REVIEW_STATE', 'STATS']),
      })
      publishUpdated({
        resourceTypes: ['SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE', 'ASSET', 'REVIEW_STATE', 'STATS'],
        hadSnapshotReset: true,
      })
      shouldRestartBeforeReturn = false
    } finally {
      releaseDbResetBarrier()
      resettingScopes.delete(resetKey)
      if (isResetCurrent() && !getActivePcSessionRuntime()) {
        const reactivated = activateCurrentAuthRuntime()
        if (reactivated && !shouldRestartBeforeReturn) {
          reactivated.getSyncCoordinator()?.setInitialCoreState(null, true)
        }
      }
      if (shouldRestartBeforeReturn && isResetCurrent() && restartDocumentRuntime) {
        void restartDocumentRuntime().catch((error) => console.warn('[useSyncStore] document runtime restart failed', error))
      }
    }
    try {
      if (isResetCurrent() && isOnline() && getActivePcSessionRuntime()?.isCurrent()) {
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
    const disposedRuntime = activeRuntime
    activeRuntime = null
    clearLocalAssetQueueRefs()
    void deactivatePcSessionRuntimeIfCurrent(disposedRuntime, 'unmount').catch(() => undefined)
    if (typeof window !== 'undefined') {
      window.removeEventListener('auralis-realtime-event', overviewRealtimeHandler)
      if (hasRealtimeWindowListener) {
        hasRealtimeWindowListener = false
        activeRealtimeEventSyncListeners = Math.max(0, activeRealtimeEventSyncListeners - 1)
      }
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
    channelStatuses,
    requestBackgroundSync,
    requestRealtimeEventSync,
    getUnfinishedAssetUploadStatus,
    flushBackground,
    flushNow,
    resetOfflineData,
  }
})
