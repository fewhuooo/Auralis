import { SessionDatabaseFrozenError } from './freezableSqlDatabase.ts'
import { isOfflineTransportFailure } from './offlineWritePolicy.ts'
import type { RealtimeEvent } from './protocol.ts'
import {
  SyncScopeChangedError,
  type SyncRequestScopeTicket,
  type SyncResourceType,
} from './syncPorts.ts'
import { createSyncScheduler, type SyncScheduler } from './syncScheduler.ts'

export type SyncChannel = 'asset' | 'core' | 'review' | 'overview' | 'focus'
export const ALL_SYNC_CHANNELS: readonly SyncChannel[] = ['asset', 'core', 'review', 'overview', 'focus']
const SYNC_ERROR_PRIORITY_ORDER: readonly SyncChannel[] = ['core', 'asset', 'review', 'overview', 'focus']

export type SyncTriggerReason = 'startup' | 'write' | 'realtime' | 'online' | 'read' | 'manual'
export type FocusSyncMode = 'pull_only' | 'push_pull'

export interface SyncChannelError {
  message: string
  code: string | null
}

export interface SyncDomainBlocker {
  code: string
  message?: string
}

export interface SyncChannelStatus {
  state: 'idle' | 'syncing' | 'error'
  transportError: SyncChannelError | null
  domainBlocker: SyncDomainBlocker | null
  lastSucceededAt: string | null
}

export interface SyncCoordinatorSnapshot {
  cursor: string | null
  resetRequired: boolean
  isPulling: boolean
  isPushing: boolean
  isSyncing: boolean
  activeChannels: SyncChannel[]
  channels: Record<SyncChannel, SyncChannelStatus>
  lastSyncError: string | null
  lastSyncErrorCode: string | null
}

export class SyncOfflineError extends Error {
  readonly code = 'SYNC_OFFLINE'

  constructor(message = 'SYNC_OFFLINE') {
    super(message)
    this.name = 'SyncOfflineError'
  }
}

export interface SyncChannelRunContext {
  scope: SyncRequestScopeTicket
  manual: boolean
  canContinue: () => boolean
  focusMode: FocusSyncMode
  deferReviewOnStaleCoreVersion: boolean
}

export interface CoreChannelOutcome {
  cursor: string | null
  changedResourceTypes: ReadonlySet<SyncResourceType>
  ordinarySettled: number
  hasMorePending: boolean
  hadSnapshotReset: boolean
  sourceReadyOrDeletedChanged: boolean
}

export interface ReviewChannelOutcome {
  protocolBlocked: boolean
  conflictCount: number
  syncedCommandCount: number
  needsCoreSync: boolean
}

export interface SyncCoordinatorOptions {
  scope: SyncRequestScopeTicket
  isOnline: () => boolean
  isAutoSyncEnabled: () => boolean
  delayMs?: number
  classifyError: (error: unknown, channel: SyncChannel) => SyncChannelError
  logDeferredError?: (channel: SyncChannel, error: unknown, safe: SyncChannelError) => void
  onSnapshotChange?: (snapshot: SyncCoordinatorSnapshot) => void
  beforePass?: () => Promise<void>
  isScopeInterruptedError?: (error: unknown) => boolean
  hasPendingCoreMutations?: (resourceTypes: readonly SyncResourceType[]) => Promise<boolean>
  hasPendingFocusTaskDependency?: () => Promise<boolean>
  needsCoreBeforeOverview?: () => Promise<boolean>
  needsCoreBeforeReview?: () => Promise<boolean>
  runAsset?: (context: SyncChannelRunContext) => Promise<void>
  runCore: (context: SyncChannelRunContext) => Promise<CoreChannelOutcome>
  runOverview?: (context: SyncChannelRunContext) => Promise<void>
  runReview?: (context: SyncChannelRunContext) => Promise<ReviewChannelOutcome>
  runFocus?: (context: SyncChannelRunContext) => Promise<void>
  readCoreStateAfterError?: () => Promise<{ cursor: string | null; resetRequired: boolean } | null>
}

function createInitialChannelStatus(): SyncChannelStatus {
  return {
    state: 'idle',
    transportError: null,
    domainBlocker: null,
    lastSucceededAt: null,
  }
}

export function createInitialChannelStatuses(): Record<SyncChannel, SyncChannelStatus> {
  return {
    asset: createInitialChannelStatus(),
    core: createInitialChannelStatus(),
    review: createInitialChannelStatus(),
    overview: createInitialChannelStatus(),
    focus: createInitialChannelStatus(),
  }
}

function cloneChannelStatus(status: SyncChannelStatus): SyncChannelStatus {
  return {
    state: status.state,
    transportError: status.transportError ? { ...status.transportError } : null,
    domainBlocker: status.domainBlocker ? { ...status.domainBlocker } : null,
    lastSucceededAt: status.lastSucceededAt,
  }
}

export class SyncCoordinator {
  private readonly options: SyncCoordinatorOptions
  private readonly scheduler: SyncScheduler
  private readonly activeChannels = new Set<SyncChannel>()
  private readonly dirtyChannels = new Set<SyncChannel>()
  private readonly channels: Record<SyncChannel, SyncChannelStatus> = createInitialChannelStatuses()

  private cursor: string | null = null
  private resetRequired = false
  private isPulling = false
  private isPushing = false
  private pendingFocusMode: FocusSyncMode = 'pull_only'
  private cyclePromise: Promise<void> | null = null
  private assetWorkPromise: Promise<void> | null = null
  private cycleMode: { manual: boolean; requestedChannels: Set<SyncChannel> } | null = null
  private syncRequested = false
  private disposed = false
  private reviewEscalatedInFlight = false

  constructor(options: SyncCoordinatorOptions) {
    this.options = options
    this.scheduler = createSyncScheduler({
      delayMs: options.delayMs ?? 500,
      run: () => this.flushScheduled().catch(() => undefined),
    })
  }

  private requireCurrent(): void {
    if (this.disposed || !this.options.scope.isCurrent()) {
      throw new SyncScopeChangedError()
    }
  }

  private isInterruptedError(error: unknown): boolean {
    return error instanceof SyncScopeChangedError
      || error instanceof SessionDatabaseFrozenError
      || Boolean(this.options.isScopeInterruptedError?.(error))
  }

  private emitSnapshot(): void {
    if (!this.options.scope.isCurrent()) return
    this.options.onSnapshotChange?.(this.getSnapshot())
  }

  getSnapshot(): SyncCoordinatorSnapshot {
    let primaryError: SyncChannelError | null = null
    for (const channel of SYNC_ERROR_PRIORITY_ORDER) {
      const candidate = this.channels[channel].transportError
      if (candidate) {
        primaryError = candidate
        break
      }
    }
    return {
      cursor: this.cursor,
      resetRequired: this.resetRequired,
      isPulling: this.isPulling,
      isPushing: this.isPushing,
      isSyncing: this.isPulling || this.isPushing,
      activeChannels: [...this.activeChannels],
      channels: {
        asset: cloneChannelStatus(this.channels.asset),
        core: cloneChannelStatus(this.channels.core),
        review: cloneChannelStatus(this.channels.review),
        overview: cloneChannelStatus(this.channels.overview),
        focus: cloneChannelStatus(this.channels.focus),
      },
      lastSyncError: primaryError?.message ?? null,
      lastSyncErrorCode: primaryError?.code ?? null,
    }
  }

  setInitialCoreState(cursor: string | null, resetRequired: boolean): void {
    if (this.disposed || !this.options.scope.isCurrent()) return
    this.cursor = cursor
    this.resetRequired = resetRequired
    this.emitSnapshot()
  }

  private markDirty(channels: readonly SyncChannel[], focusMode: FocusSyncMode): void {
    for (const channel of channels) {
      this.dirtyChannels.add(channel)
    }
    if (channels.includes('focus') && focusMode === 'push_pull') {
      this.pendingFocusMode = 'push_pull'
    }
  }

  markChannelsDirty(channels: readonly SyncChannel[], focusMode: FocusSyncMode = 'push_pull'): void {
    if (this.disposed || !this.options.scope.isCurrent() || channels.length === 0) return
    this.markDirty(channels, focusMode)
    if (this.cyclePromise !== null) {
      this.syncRequested = true
    }
  }

  requestBackgroundSync(
    reason: SyncTriggerReason,
    channels?: readonly SyncChannel[],
    options?: { focusMode?: FocusSyncMode },
  ): void {
    if (this.disposed || !this.options.scope.isCurrent() || !this.options.isAutoSyncEnabled()) return
    const targetChannels = channels && channels.length > 0
      ? channels
      : (reason === 'startup' || reason === 'online' || reason === 'realtime')
        ? ALL_SYNC_CHANNELS
        : (['core'] as const)
    const focusMode: FocusSyncMode = options?.focusMode ?? 'push_pull'
    this.markDirty(targetChannels, focusMode)
    if (this.cyclePromise !== null) {
      this.syncRequested = true
    }
    this.scheduler.request()
  }

  handleRealtimeEvent(event?: RealtimeEvent | null): void {
    if (!event) {
      this.requestBackgroundSync('realtime', ALL_SYNC_CHANNELS, { focusMode: 'push_pull' })
      return
    }
    if (event.type === 'FOCUS_UPDATED') {
      this.requestBackgroundSync('realtime', ['focus'], { focusMode: 'pull_only' })
      return
    }
    if (event.type === 'REVIEW_UPDATED') {
      this.requestBackgroundSync('realtime', ['review'])
      return
    }
    if (event.type === 'OVERVIEW_UPDATED') {
      this.requestBackgroundSync('realtime', ['overview'])
      return
    }
    this.requestBackgroundSync('realtime', ['core'])
  }

  async flushNow(channels?: readonly SyncChannel[]): Promise<void> {
    await this.flush(true, channels, true)
  }

  async flushBackground(channels?: readonly SyncChannel[]): Promise<void> {
    await this.flush(false, channels, true)
  }

  private async flushScheduled(): Promise<void> {
    if (this.dirtyChannels.size === 0) return
    await this.flush(false, undefined, false)
  }

  private async flush(
    manual: boolean,
    explicitChannels?: readonly SyncChannel[],
    defaultAllWhenEmpty = true,
  ): Promise<void> {
    if (this.disposed || !this.options.scope.isCurrent()) return
    if (!this.options.isOnline()) {
      if (manual) throw new SyncOfflineError('SYNC_OFFLINE')
      return
    }
    if (!manual && !this.options.isAutoSyncEnabled()) return

    const targetManualChannels = explicitChannels && explicitChannels.length > 0
      ? explicitChannels
      : ALL_SYNC_CHANNELS
    if (explicitChannels && explicitChannels.length > 0) {
      this.markDirty(explicitChannels, 'push_pull')
    } else if (manual || (defaultAllWhenEmpty && this.dirtyChannels.size === 0)) {
      this.markDirty(ALL_SYNC_CHANNELS, 'push_pull')
    } else if (this.dirtyChannels.size === 0) {
      return
    }

    if (this.cyclePromise && this.cycleMode) {
      if (manual) {
        this.cycleMode.manual = true
        for (const ch of targetManualChannels) this.cycleMode.requestedChannels.add(ch)
      }
      this.syncRequested = true
      return this.cyclePromise
    }

    const mode = {
      manual,
      requestedChannels: new Set<SyncChannel>(manual ? targetManualChannels : []),
    }
    this.cycleMode = mode
    this.reviewEscalatedInFlight = false
    const canContinue = (): boolean => !this.disposed
      && this.options.scope.isCurrent()
      && (mode.manual || this.options.isAutoSyncEnabled())

    const pending = Promise.resolve().then(async () => {
      try {
        const manualRecordedErrors = new Map<SyncChannel, unknown>()
        const manualOfflineChannels = new Set<SyncChannel>()
        do {
          this.requireCurrent()
          this.syncRequested = false
          if (!canContinue()) break
          const passStartedManual = mode.manual
          const passResult = await this.runPass(canContinue, () => mode.manual)
          for (const ch of passResult.succeededChannels) {
            manualRecordedErrors.delete(ch)
            manualOfflineChannels.delete(ch)
          }
          for (const [ch, err] of passResult.recordedErrors) {
            if (passStartedManual || mode.requestedChannels.has(ch)) {
              manualRecordedErrors.set(ch, err)
              manualOfflineChannels.delete(ch)
            }
          }
          for (const ch of passResult.offlineChannels) {
            if (passStartedManual || mode.requestedChannels.has(ch)) {
              manualOfflineChannels.add(ch)
            }
          }
          if (passResult.deferLoopStop && !this.syncRequested) break
        } while ((this.syncRequested || this.dirtyChannels.size > 0) && this.options.isOnline() && canContinue())
        if (mode.manual) {
          if (this.syncRequested || this.dirtyChannels.size > 0) {
            this.requireCurrent()
          }
          for (const ch of SYNC_ERROR_PRIORITY_ORDER) {
            if (manualRecordedErrors.has(ch)) {
              throw manualRecordedErrors.get(ch)
            }
          }
          if (
            manualOfflineChannels.size > 0
            || (!this.options.isOnline() && (this.syncRequested || this.dirtyChannels.size > 0))
          ) {
            throw new SyncOfflineError('SYNC_OFFLINE')
          }
        }
      } finally {
        if (this.cyclePromise === pending) {
          this.cyclePromise = null
          this.cycleMode = null
          this.syncRequested = false
          this.reviewEscalatedInFlight = false
        }
      }
    })
    this.cyclePromise = pending
    return pending
  }

  private setChannelSyncing(channel: SyncChannel, active: boolean): void {
    if (active) {
      this.activeChannels.add(channel)
      this.channels[channel].state = 'syncing'
    } else {
      this.activeChannels.delete(channel)
      this.channels[channel].state = this.channels[channel].transportError ? 'error' : 'idle'
    }
    this.emitSnapshot()
  }

  private recordChannelSuccess(channel: SyncChannel): void {
    this.activeChannels.delete(channel)
    if (!this.options.scope.isCurrent()) return
    this.channels[channel].transportError = null
    this.channels[channel].state = 'idle'
    this.channels[channel].lastSucceededAt = new Date().toISOString()
    this.emitSnapshot()
  }

  private recordChannelFailure(channel: SyncChannel, error: unknown): 'recorded' | 'offline' {
    this.activeChannels.delete(channel)
    if (this.disposed || !this.options.scope.isCurrent()) {
      throw this.isInterruptedError(error) ? error : new SyncScopeChangedError()
    }
    if (this.isInterruptedError(error)) {
      throw error
    }
    if (!this.options.isOnline() && isOfflineTransportFailure(error)) {
      this.channels[channel].state = this.channels[channel].transportError ? 'error' : 'idle'
      this.emitSnapshot()
      return 'offline'
    }
    const safe = this.options.classifyError(error, channel)
    this.channels[channel].transportError = safe
    this.channels[channel].state = 'error'
    this.options.logDeferredError?.(channel, error, safe)
    this.emitSnapshot()
    return 'recorded'
  }

  private async runPass(
    canContinue: () => boolean,
    isManual: () => boolean,
  ): Promise<{
    succeededChannels: ReadonlySet<SyncChannel>
    recordedErrors: ReadonlyMap<SyncChannel, unknown>
    offlineChannels: ReadonlySet<SyncChannel>
    deferLoopStop: boolean
  }> {
    const succeededChannels = new Set<SyncChannel>()
    const recordedErrors = new Map<SyncChannel, unknown>()
    const offlineChannels = new Set<SyncChannel>()
    let deferLoopStop = false
    const currentOutcome = () => ({ succeededChannels, recordedErrors, offlineChannels, deferLoopStop })
    const handleChannelFailure = (channel: SyncChannel, error: unknown): void => {
      if (this.recordChannelFailure(channel, error) === 'recorded') {
        recordedErrors.set(channel, error)
        return
      }
      offlineChannels.add(channel)
    }

    this.requireCurrent()
    this.scheduler.cancel()
    await this.options.beforePass?.()
    this.requireCurrent()
    if (!canContinue()) return currentOutcome()
    const passStartedManual = isManual()
    const planned = new Set(this.dirtyChannels)
    let focusMode: FocusSyncMode = this.pendingFocusMode
    this.dirtyChannels.clear()
    this.pendingFocusMode = 'pull_only'
    if (planned.size === 0) return currentOutcome()

    if (!planned.has('core')) {
      if (planned.has('focus') && focusMode === 'push_pull') {
        if (await this.options.hasPendingFocusTaskDependency?.()) {
          this.requireCurrent()
          planned.add('core')
        }
      }
      if (!planned.has('core') && planned.has('review')) {
        const needsCore = (await this.options.needsCoreBeforeReview?.())
          || (await this.options.hasPendingCoreMutations?.(['KNOWLEDGE_BLOCK', 'SUBJECT']))
        this.requireCurrent()
        if (needsCore) planned.add('core')
      }
      if (!planned.has('core') && planned.has('overview')) {
        const needsCore = (await this.options.needsCoreBeforeOverview?.())
          || (await this.options.hasPendingCoreMutations?.(['SOURCE', 'SUBJECT']))
        this.requireCurrent()
        if (needsCore) planned.add('core')
      }
    }

    if (!canContinue()) {
      if (!this.disposed && this.options.scope.isCurrent()) {
        this.markDirty([...planned], focusMode)
      }
      return currentOutcome()
    }

    const isPullOnlyFocus = planned.size === 1 && planned.has('focus') && focusMode === 'pull_only'
    this.isPulling = true
    this.isPushing = !isPullOnlyFocus
    this.emitSnapshot()

    const baseContext: Omit<SyncChannelRunContext, 'focusMode' | 'deferReviewOnStaleCoreVersion'> = {
      scope: this.options.scope,
      manual: isManual(),
      canContinue,
    }

    try {
      let assetWork: Promise<void> | null = null
      let assetInterruptedError: unknown = null
      let assetSucceeded = false
      let assetTransportError: unknown = null
      let assetSawOffline = false
      if (planned.has('asset') && this.options.runAsset) {
        const assetRun = this.options.runAsset
        const previousAssetWork = this.assetWorkPromise
        const startAsset = async (): Promise<void> => {
          try {
            if (previousAssetWork) {
              await previousAssetWork.catch(() => undefined)
              this.requireCurrent()
              if (!canContinue()) return
            }
            if (!this.options.isOnline()) {
              assetSawOffline = true
              return
            }
            this.setChannelSyncing('asset', true)
            await assetRun({
              ...baseContext,
              focusMode,
              deferReviewOnStaleCoreVersion: false,
            })
            this.requireCurrent()
            if (!this.options.isOnline()) {
              this.setChannelSyncing('asset', false)
              assetSawOffline = true
              return
            }
            this.recordChannelSuccess('asset')
            assetSucceeded = true
          } catch (error) {
            if (this.disposed || !this.options.scope.isCurrent() || this.isInterruptedError(error)) {
              this.activeChannels.delete('asset')
              assetInterruptedError = this.isInterruptedError(error) ? error : new SyncScopeChangedError()
              return
            }
            if (this.recordChannelFailure('asset', error) === 'recorded') {
              assetTransportError = error
            } else {
              assetSawOffline = true
            }
          }
        }
        const trackedAsset = startAsset().finally(() => {
          if (this.assetWorkPromise === trackedAsset) {
            this.assetWorkPromise = null
            this.activeChannels.delete('asset')
            if (this.channels.asset.state === 'syncing') {
              this.channels.asset.state = this.channels.asset.transportError ? 'error' : 'idle'
            }
            this.emitSnapshot()
          }
        })
        this.assetWorkPromise = trackedAsset
        if (planned.has('core')) {
          assetWork = trackedAsset
        } else {
          await trackedAsset
          if (assetInterruptedError) throw assetInterruptedError
          if (assetSucceeded) succeededChannels.add('asset')
          if (assetTransportError) recordedErrors.set('asset', assetTransportError)
          if (assetSawOffline) offlineChannels.add('asset')
        }
      }

      if (planned.has('core')) {
        this.setChannelSyncing('core', true)
        try {
          const coreOutcome = await this.options.runCore({
            ...baseContext,
            focusMode,
            deferReviewOnStaleCoreVersion: false,
          })
          this.requireCurrent()
          this.cursor = coreOutcome.cursor
          this.resetRequired = false
          this.reviewEscalatedInFlight = false
          this.recordChannelSuccess('core')
          succeededChannels.add('core')

          if (coreOutcome.hadSnapshotReset) {
            planned.add('overview')
            planned.add('review')
            planned.add('focus')
            focusMode = 'push_pull'
          } else {
            if (coreOutcome.sourceReadyOrDeletedChanged || coreOutcome.changedResourceTypes.has('SUBJECT')) {
              planned.add('overview')
            }
            if (coreOutcome.changedResourceTypes.has('KNOWLEDGE_BLOCK') || coreOutcome.changedResourceTypes.has('SUBJECT')) {
              planned.add('review')
            }
          }

          if (coreOutcome.ordinarySettled > 0 && coreOutcome.hasMorePending) {
            this.dirtyChannels.add('core')
            if (planned.has('focus') || (await this.options.hasPendingFocusTaskDependency?.())) {
              this.requireCurrent()
              this.dirtyChannels.add('focus')
              this.pendingFocusMode = 'push_pull'
            }
            this.syncRequested = true
          }
        } catch (error) {
          if (assetWork && isManual()) {
            await assetWork.catch(() => undefined)
          }
          handleChannelFailure('core', error)
          const state = await this.options.readCoreStateAfterError?.().catch(() => null)
          this.requireCurrent()
          if (state) {
            this.cursor = state.cursor
            this.resetRequired = state.resetRequired
            this.emitSnapshot()
          }
          const hasFollowUpDirty = this.dirtyChannels.size > 0
          if (!this.disposed && this.options.scope.isCurrent()) {
            if (planned.has('overview')) this.dirtyChannels.add('overview')
            if (planned.has('review')) this.dirtyChannels.add('review')
            if (planned.has('focus')) {
              this.dirtyChannels.add('focus')
              if (focusMode === 'push_pull') this.pendingFocusMode = 'push_pull'
            }
          }
          deferLoopStop = !hasFollowUpDirty
          if (
            !isManual()
            || (!passStartedManual
              && (this.syncRequested || hasFollowUpDirty)
              && this.options.isOnline()
              && canContinue())
          ) {
            return currentOutcome()
          }
          throw error
        }
      }

      if (assetWork && isManual()) {
        await assetWork
        if (assetInterruptedError) throw assetInterruptedError
        this.requireCurrent()
        if (assetSucceeded) succeededChannels.add('asset')
        if (assetTransportError) recordedErrors.set('asset', assetTransportError)
        if (assetSawOffline) offlineChannels.add('asset')
      } else if (assetInterruptedError) {
        throw assetInterruptedError
      }

      if (planned.has('overview') && this.options.runOverview && canContinue()) {
        if (!this.options.isOnline()) {
          offlineChannels.add('overview')
        } else {
          this.setChannelSyncing('overview', true)
          try {
            await this.options.runOverview({
              ...baseContext,
              focusMode,
              deferReviewOnStaleCoreVersion: false,
            })
            this.requireCurrent()
            this.recordChannelSuccess('overview')
            succeededChannels.add('overview')
          } catch (error) {
            handleChannelFailure('overview', error)
          }
        }
      }

      if (planned.has('review') && this.options.runReview && canContinue()) {
        if (!this.options.isOnline()) {
          offlineChannels.add('review')
        } else {
          const ranCore = planned.has('core')
          const deferOnStale = !ranCore && !this.reviewEscalatedInFlight
          this.setChannelSyncing('review', true)
          try {
            const reviewOutcome = await this.options.runReview({
              ...baseContext,
              focusMode,
              deferReviewOnStaleCoreVersion: deferOnStale,
            })
            this.requireCurrent()
            if (deferOnStale && reviewOutcome.needsCoreSync && canContinue()) {
              this.reviewEscalatedInFlight = true
              this.dirtyChannels.add('core')
              this.dirtyChannels.add('review')
              this.syncRequested = true
              this.setChannelSyncing('review', false)
            } else {
              this.channels.review.domainBlocker = reviewOutcome.protocolBlocked
                ? { code: 'PROTOCOL_BLOCKED' }
                : reviewOutcome.conflictCount > 0
                  ? { code: 'CONFLICT' }
                  : null
              this.recordChannelSuccess('review')
              succeededChannels.add('review')
            }
          } catch (error) {
            handleChannelFailure('review', error)
          }
        }
      }

      if (planned.has('focus') && this.options.runFocus && canContinue()) {
        if (!this.options.isOnline()) {
          offlineChannels.add('focus')
        } else {
          this.setChannelSyncing('focus', true)
          try {
            await this.options.runFocus({
              ...baseContext,
              focusMode,
              deferReviewOnStaleCoreVersion: false,
            })
            this.requireCurrent()
            if (!this.options.isOnline()) {
              this.setChannelSyncing('focus', false)
              offlineChannels.add('focus')
            } else {
              this.recordChannelSuccess('focus')
              succeededChannels.add('focus')
            }
          } catch (error) {
            handleChannelFailure('focus', error)
          }
        }
      }

      return currentOutcome()
    } finally {
      for (const channel of ALL_SYNC_CHANNELS) {
        if (channel === 'asset' && this.assetWorkPromise !== null) continue
        this.activeChannels.delete(channel)
        if (this.channels[channel].state === 'syncing') {
          this.channels[channel].state = this.channels[channel].transportError ? 'error' : 'idle'
        }
      }
      if (!this.disposed && this.options.scope.isCurrent()) {
        this.isPulling = false
        this.isPushing = false
        this.emitSnapshot()
      } else {
        this.isPulling = false
        this.isPushing = false
      }
    }
  }

  cancelScheduled(): void {
    this.scheduler.cancel()
  }

  async disposeAndWait(): Promise<void> {
    this.disposed = true
    this.syncRequested = false
    this.dirtyChannels.clear()
    this.scheduler.dispose()
    await Promise.allSettled([
      this.cyclePromise,
      this.assetWorkPromise,
    ])
  }
}
