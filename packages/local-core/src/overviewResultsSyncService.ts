import { sha256HexSync } from './contentHash.ts'
import {
  computeSubjectInputFingerprint,
  isOverviewGenerationEditConflict,
  type CoreOverviewRepository,
  type OverviewScopeFenceToken,
} from './overviewRepository.ts'
import type {
  FileOverviewRecord,
  OverviewCacheRecord,
  OverviewMode,
  OverviewOutboxRecord,
  OverviewResultView,
  OverviewSourceManifestEntry,
  OverviewSubjectStatusItem,
  OverviewSyncState,
} from './overviewTypes.ts'
import { isOfflineTransportFailure } from './offlineWritePolicy.ts'
import {
  extractApiErrorInfo,
  SyncScopeChangedError,
  type OverviewResultsApiPort,
  type SyncRequestScopeTicket,
} from './syncPorts.ts'

export interface OverviewReconcileResult {
  firstTransportError: unknown
}

export interface OverviewSyncSource {
  id: string
  type: string
  subjectId: string
  ingestionStatus: string
  ingestionRevision: string | null
  deletedAt?: string | null
}

export interface OverviewSyncOptions {
  sources: OverviewSyncSource[]
  subjectIds: string[]
  isCurrent: () => boolean
  scope?: SyncRequestScopeTicket
  forceFollowUp?: boolean
  isSourceCurrent?: (source: OverviewSyncSource) => boolean | Promise<boolean>
  isSubjectCurrent?: (subjectId: string) => boolean | Promise<boolean>
  getCurrentSources?: () => Promise<OverviewSyncSource[]>
}

const FILE_SYNC_BATCH_SIZE = 500
const SUBJECT_STATUS_BATCH_SIZE = 100
interface InFlightOverviewReconcile {
  promise: Promise<OverviewReconcileResult>
  scopeKey?: symbol
  isCurrent: () => boolean
}
const inFlightByScope = new Map<string, InFlightOverviewReconcile>()
const inFlightConflictResolutions = new Map<string, Promise<void>>()

export function runOverviewConflictResolutionOnce(key: string, resolve: () => Promise<void>): Promise<void> {
  const existing = inFlightConflictResolutions.get(key)
  if (existing) return existing

  // Defer the body so the promise is registered before cache refresh can re-enter this resolver.
  const pending = Promise.resolve().then(resolve)
  inFlightConflictResolutions.set(key, pending)
  const clear = (): void => {
    if (inFlightConflictResolutions.get(key) === pending) inFlightConflictResolutions.delete(key)
  }
  void pending.then(clear, clear)
  return pending
}

async function mapBounded<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      await task(items[index])
    }
  })
  await Promise.all(runners)
}

function validCompleteRecord(record: OverviewCacheRecord | null): record is OverviewCacheRecord {
  return Boolean(
    record?.status === 'READY'
    && record.schemaVersion === 2
    && typeof record.outlineMarkdown === 'string' && record.outlineMarkdown.trim().length > 0
    && typeof record.summaryMarkdown === 'string' && record.summaryMarkdown.trim().length > 0,
  )
}

function versionOrNull(value: number): number | null {
  return Number.isInteger(value) && value >= 0 ? value : null
}

function stateFromView(view: OverviewResultView, scopeType: 'FILE' | 'SUBJECT', scopeId: string, revisionKey: string): OverviewSyncState {
  return {
    scopeType,
    scopeId,
    revisionKey,
    version: view.version,
    outlineVersion: versionOrNull(view.outlineVersion),
    summaryVersion: versionOrNull(view.summaryVersion),
    outlineSourceManifest: view.outlineSourceManifest ?? null,
    summarySourceManifest: view.summarySourceManifest ?? null,
    outlineInputFingerprint: view.outlineInputFingerprint ?? null,
    summaryInputFingerprint: view.summaryInputFingerprint ?? null,
    updatedAt: view.updatedAt,
  }
}

async function remoteCacheRecord(
  view: OverviewResultView,
  scopeType: 'FILE' | 'SUBJECT',
  scopeId: string,
  revisionKey: string,
  inputFingerprint: string | null = null,
): Promise<OverviewCacheRecord> {
  return {
    scopeType,
    scopeId,
    revisionKey,
    schemaVersion: 2,
    title: view.title,
    outlineMarkdown: view.outlineMarkdown,
    summaryMarkdown: view.summaryMarkdown,
    outlineGeneratedAt: view.outlineGeneratedAt ?? null,
    summaryGeneratedAt: view.summaryGeneratedAt ?? null,
    inputFingerprint,
    status: 'READY',
    errorCode: null,
    errorDetail: null,
    updatedAt: view.updatedAt,
  }
}

function matchesFileView(view: OverviewResultView, source: OverviewSyncSource): boolean {
  return view.scopeType === 'SOURCE' && view.sourceId === source.id
    && view.ingestionRevision === source.ingestionRevision
    && view.schemaVersion === 2
    && typeof view.outlineMarkdown === 'string' && view.outlineMarkdown.trim().length > 0
    && typeof view.summaryMarkdown === 'string' && view.summaryMarkdown.trim().length > 0
}

function matchesSubjectView(view: OverviewResultView, subjectId: string): boolean {
  return view.scopeType === 'SUBJECT' && view.subjectId === subjectId
    && view.schemaVersion === 2
    && typeof view.outlineMarkdown === 'string' && view.outlineMarkdown.trim().length > 0
    && typeof view.summaryMarkdown === 'string' && view.summaryMarkdown.trim().length > 0
}

export async function computeOverviewManifestFingerprint(entries: OverviewSourceManifestEntry[]): Promise<string> {
  const canonical = ['AURALIS-SUBJECT-OVERVIEW-MANIFEST-V1', ...[...entries].sort((left, right) => {
    const a = left.sourceId.toLowerCase()
    const b = right.sourceId.toLowerCase()
    return a < b ? -1 : a > b ? 1 : 0
  }).map(entry => [
    entry.sourceId.toLowerCase(),
    entry.ingestionRevision.toLowerCase(),
    entry.outlineVersion === null ? '-' : String(entry.outlineVersion),
    entry.summaryVersion === null ? '-' : String(entry.summaryVersion),
  ].join('\t'))].join('\n') + '\n'
  return sha256HexSync(canonical)
}

function projectManifest(entries: OverviewSourceManifestEntry[], mode: OverviewMode): OverviewSourceManifestEntry[] {
  return entries.map(entry => ({
    ...entry,
    outlineVersion: mode === 'SUMMARY' ? null : entry.outlineVersion,
    summaryVersion: mode === 'OUTLINE' ? null : entry.summaryVersion,
  }))
}

function modeInputsAvailable(entries: OverviewSourceManifestEntry[], mode: OverviewMode): boolean {
  return entries.length > 0 && entries.every(entry =>
    (mode === 'SUMMARY' || entry.outlineVersion !== null && entry.outlineVersion > 0)
    && (mode === 'OUTLINE' || entry.summaryVersion !== null && entry.summaryVersion > 0))
}

function isScopeChangedError(error: unknown): boolean {
  return error instanceof SyncScopeChangedError
    || (error instanceof Error && error.message === 'SYNC_SCOPE_CHANGED')
}

function errorStatus(error: unknown): 'CONFLICT' | 'ERROR' | 'PENDING' | 'STALE' {
  const info = extractApiErrorInfo(error)
  if (info.code && ['INGESTION_REVISION_STALE', 'RESOURCE_DELETED'].includes(info.code)) return 'STALE'
  if (info.status === 409 || info.code === 'RESOURCE_VERSION_CONFLICT') return 'CONFLICT'
  if (
    isOfflineTransportFailure(error)
    || (info.status !== null && (info.status === 0 || info.status === 401 || info.status === 429 || info.status >= 500))
    || info.code === 'AUTHENTICATION_REQUIRED'
    || info.code === 'AUTH_REFRESH_UNAVAILABLE'
    || (error instanceof Error && (error.name === 'AuthenticationRequiredError' || error.name === 'RefreshAuthenticationRequiredError'))
  ) {
    return 'PENDING'
  }
  return 'ERROR'
}

function isMissing(error: unknown): boolean {
  return extractApiErrorInfo(error).status === 404
}

export class CoreOverviewResultsSyncService {
  private readonly repository: CoreOverviewRepository
  private readonly userId: string
  private readonly serverDeviceId: string
  private readonly api: OverviewResultsApiPort

  constructor(
    repository: CoreOverviewRepository,
    userId: string,
    serverDeviceId: string,
    api: OverviewResultsApiPort,
  ) {
    this.repository = repository
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.api = api
  }

  reconcile(options: OverviewSyncOptions): Promise<OverviewReconcileResult> {
    const key = `${this.userId}:${this.serverDeviceId}`
    const existing = inFlightByScope.get(key)
    if (!options.forceFollowUp && existing && existing.scopeKey === options.scope?.key && existing.isCurrent()) {
      return existing.promise
    }
    const run = (): Promise<OverviewReconcileResult> => (
      options.isCurrent()
        ? this.reconcileInternal(options)
        : Promise.resolve({ firstTransportError: null })
    )
    const task = existing ? existing.promise.catch(() => undefined).then(run) : run()
    const entry: InFlightOverviewReconcile = {
      promise: task,
      scopeKey: options.scope?.key,
      isCurrent: options.isCurrent,
    }
    inFlightByScope.set(key, entry)
    const clear = (): void => { if (inFlightByScope.get(key) === entry) inFlightByScope.delete(key) }
    void task.then(clear, clear)
    return task
  }

  async resolveConflict(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    choice: 'LOCAL' | 'REMOTE',
    options: OverviewSyncOptions,
  ): Promise<void> {
    if (!options.isCurrent()) throw new Error('OVERVIEW_SCOPE_CHANGED')
    const fenceToken = this.repository.captureScopeFenceToken(scopeType, scopeId)
    if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
    const conflicts = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === scopeType
      && item.scopeId === scopeId && item.revisionKey === revisionKey && item.state === 'CONFLICT' && !isOverviewGenerationEditConflict(item))
    if (!conflicts.length) return
    if (scopeType === 'FILE') {
      const source = options.sources.find(item => item.id === scopeId && item.type === 'FILE'
        && item.ingestionStatus === 'READY' && item.ingestionRevision === revisionKey && !item.deletedAt)
      if (!source) throw new Error('OVERVIEW_SOURCE_STALE')
      if (!await this.isSourceCurrent(source, options)) throw new Error('OVERVIEW_SOURCE_STALE')
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      let remote: OverviewResultView | null
      try {
        remote = await this.api.getFile(scopeId, revisionKey, options.scope)
      } catch (error) {
        if (isScopeChangedError(error)) throw new Error('OVERVIEW_SCOPE_CHANGED')
        throw error
      }
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSourceCurrent(source, options)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      if (choice === 'REMOTE') {
        if (!remote || !matchesFileView(remote, source)) throw new Error('OVERVIEW_REMOTE_MISSING')
        if (!await this.repository.useRemoteOverview(await remoteCacheRecord(remote, 'FILE', scopeId, revisionKey), stateFromView(remote, 'FILE', scopeId, revisionKey), fenceToken)) {
          throw new Error('OVERVIEW_SCOPE_CHANGED')
        }
        return
      }
      if (remote && !matchesFileView(remote, source)) throw new Error('OVERVIEW_REMOTE_STALE')
      if (remote && matchesFileView(remote, source)) {
        if (!await this.repository.installRemoteOverview(await remoteCacheRecord(remote, 'FILE', scopeId, revisionKey), stateFromView(remote, 'FILE', scopeId, revisionKey), false, fenceToken)) {
          throw new Error('OVERVIEW_SCOPE_CHANGED')
        }
      } else {
        const existingState = await this.repository.getOverviewSyncState('FILE', scopeId, revisionKey)
        if (!existingState) {
          if (!await this.repository.clearOverviewSyncState('FILE', scopeId, revisionKey, fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
        }
      }
    } else {
      if (!await this.isSubjectCurrent(scopeId, options)) throw new Error('OVERVIEW_SUBJECT_STALE')
      const currentSources = options.sources.filter(source => source.subjectId === scopeId && source.type === 'FILE'
        && source.ingestionStatus === 'READY' && !source.deletedAt)
      if (!await this.subjectInputsCurrent(scopeId, currentSources, options)) throw new Error('OVERVIEW_INPUT_CHANGED')
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      let remote: OverviewResultView | null
      try {
        remote = await this.api.getSubject(scopeId, options.scope)
      } catch (error) {
        if (isScopeChangedError(error)) throw new Error('OVERVIEW_SCOPE_CHANGED')
        throw error
      }
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSubjectCurrent(scopeId, options)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      if (!await this.subjectInputsCurrent(scopeId, currentSources, options)) throw new Error('OVERVIEW_INPUT_CHANGED')
      if (choice === 'REMOTE') {
        if (!remote || !matchesSubjectView(remote, scopeId)) throw new Error('OVERVIEW_REMOTE_MISSING')
        const fingerprint = await this.subjectContentFingerprint(currentSources)
        if (!await this.repository.useRemoteOverview(await remoteCacheRecord(remote, 'SUBJECT', scopeId, 'subject-v1', fingerprint),
          stateFromView(remote, 'SUBJECT', scopeId, 'subject-v1'), fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
        return
      }
      if (remote && !matchesSubjectView(remote, scopeId)) throw new Error('OVERVIEW_REMOTE_STALE')
      const fingerprint = await this.subjectContentFingerprint(currentSources)
      if (!fingerprint || conflicts.some(intent => !intent.inputFingerprint || intent.inputFingerprint !== fingerprint)) {
        throw new Error('OVERVIEW_INPUT_CHANGED')
      }
      if (remote && matchesSubjectView(remote, scopeId)) {
        if (!await this.repository.installRemoteOverview(await remoteCacheRecord(remote, 'SUBJECT', scopeId, 'subject-v1', fingerprint),
          stateFromView(remote, 'SUBJECT', scopeId, 'subject-v1'), false, fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      } else {
        const existingState = await this.repository.getOverviewSyncState('SUBJECT', scopeId, 'subject-v1')
        if (!existingState) {
          if (!await this.repository.clearOverviewSyncState('SUBJECT', scopeId, 'subject-v1', fenceToken)) throw new Error('OVERVIEW_SCOPE_CHANGED')
        }
      }
    }
    if (!await this.repository.retryOverviewConflictLocally(scopeType, scopeId, revisionKey)) throw new Error('OVERVIEW_SCOPE_CHANGED')
    await this.reconcile({ ...options, forceFollowUp: true })
  }

  private async reconcileInternal(options: OverviewSyncOptions): Promise<OverviewReconcileResult> {
    if (!options.isCurrent()) return { firstTransportError: null }
    let firstTransportError: unknown = null
    const reportTransportError = (error: unknown): void => {
      if (firstTransportError === null) {
        firstTransportError = error ?? new Error('OVERVIEW_TRANSPORT_FAILED')
      }
    }
    const isReadyFile = (source: OverviewSyncSource) => source.type === 'FILE' && source.ingestionStatus === 'READY'
      && !source.deletedAt && source.ingestionRevision
    const sources = options.sources.filter(isReadyFile)
    const readyRevisions = new Map(sources.map(source => [source.id, source.ingestionRevision]))
    const activeSubjectIds = new Set(options.subjectIds)
    const outbox = await this.repository.listOverviewOutbox()
    let currentReadyRevisions: typeof readyRevisions | undefined
    for (const intent of outbox) {
      if (!options.isCurrent()) return { firstTransportError: null }
      if (intent.state === 'STALE') continue
      if (intent.scopeType === 'FILE') {
        if (readyRevisions.get(intent.scopeId) === intent.revisionKey) continue
        if (!currentReadyRevisions && options.getCurrentSources) {
          const currentSources = await options.getCurrentSources()
          if (!options.isCurrent()) return { firstTransportError: null }
          currentReadyRevisions = new Map(currentSources.filter(isReadyFile).map(source => [source.id, source.ingestionRevision]))
        }
        if (currentReadyRevisions?.get(intent.scopeId) === intent.revisionKey) continue
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_SOURCE_STALE')
      } else if (!activeSubjectIds.has(intent.scopeId)) {
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_SUBJECT_STALE')
      }
    }

    // Process every File batch before using its results in a Subject manifest.
    for (let i = 0; i < sources.length; i += FILE_SYNC_BATCH_SIZE) {
      if (!options.isCurrent()) return { firstTransportError: null }
      await mapBounded(sources.slice(i, i + FILE_SYNC_BATCH_SIZE), 4, async source => {
        if (options.isCurrent()) await this.syncFile(source, options, reportTransportError)
      })
    }
    if (!options.isCurrent()) return { firstTransportError: null }
    const generationConflicts = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'SUBJECT'
      && item.state === 'CONFLICT' && isOverviewGenerationEditConflict(item))
    for (const intent of generationConflicts) {
      if (!options.isCurrent()) return { firstTransportError: null }
      if (!activeSubjectIds.has(intent.scopeId)) continue
      const subjectSources = sources.filter(source => source.subjectId === intent.scopeId)
      const files: FileOverviewRecord[] = []
      for (const source of subjectSources) {
        if (!source.ingestionRevision) continue
        const record = await this.repository.getFileOverview(source.id, source.ingestionRevision)
        if (record && (Boolean(record.outlineMarkdown?.trim()) || Boolean(record.summaryMarkdown?.trim()))) files.push(record)
      }
      const fingerprint = files.length ? await computeSubjectInputFingerprint(files) : null
      if (!options.isCurrent()) return { firstTransportError: null }
      if (!fingerprint || !intent.inputFingerprint || fingerprint !== intent.inputFingerprint) {
        if (!await this.subjectInputsCurrent(intent.scopeId, subjectSources, options)) continue
        if (!options.isCurrent()) return { firstTransportError: null }
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_GENERATION_INPUT_STALE')
      }
    }
    const subjectIds = [...activeSubjectIds]
    const statusMap = new Map<string, OverviewSubjectStatusItem>()
    for (let i = 0; i < subjectIds.length; i += SUBJECT_STATUS_BATCH_SIZE) {
      if (!options.isCurrent()) return { firstTransportError: null }
      try {
        const response = await this.api.getSubjectStatuses(subjectIds.slice(i, i + SUBJECT_STATUS_BATCH_SIZE), options.scope)
        if (!options.isCurrent()) return { firstTransportError: null }
        for (const item of response.items) {
          statusMap.set(item.subjectId, item)
        }
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) return { firstTransportError: null }
        throw error
      }
    }

    await mapBounded(subjectIds, 2, async subjectId => {
      if (options.isCurrent()) {
        await this.syncSubject(
          subjectId,
          sources.filter(source => source.subjectId === subjectId),
          options,
          statusMap.get(subjectId),
          reportTransportError,
        )
      }
    })
    return { firstTransportError }
  }

  private async syncFile(
    source: OverviewSyncSource,
    options: OverviewSyncOptions,
    reportTransportError: (error: unknown) => void,
  ): Promise<void> {
    const revision = source.ingestionRevision
    if (!revision) return
    let fenceToken = this.repository.captureScopeFenceToken('FILE', source.id)
    if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) {
      if (!options.isSourceCurrent || !(await this.isSourceCurrent(source, options))) return
      if (!this.repository.reactivateRestoredScope('FILE', source.id)) return
      fenceToken = this.repository.captureScopeFenceToken('FILE', source.id)
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) return
    }
    let intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'FILE'
      && item.scopeId === source.id && item.revisionKey === revision && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item))
    const stored = await this.repository.getFileOverview(source.id, revision)
    let state = await this.repository.getOverviewSyncState('FILE', source.id, revision)

    if (!intents.length) {
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSourceCurrent(source, options)) return
      let remote: OverviewResultView | null
      try {
        remote = await this.api.getFile(source.id, revision, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) return
        if (isMissing(error)) remote = null
        else {
          reportTransportError(error)
          return
        }
      }
      if (!await this.isSourceCurrent(source, options)) return
      if (remote && matchesFileView(remote, source)) {
        const record = await remoteCacheRecord(remote, 'FILE', source.id, revision)
        await this.repository.installRemoteOverview(record, stateFromView(remote, 'FILE', source.id, revision), false, fenceToken)
        return
      }
      if (remote) return
      if (validCompleteRecord(stored)) await this.repository.enqueueLocalCacheSeed(stored)
      intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'FILE'
        && item.scopeId === source.id && item.revisionKey === revision && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item))
      if (!intents.length) return
      state = await this.repository.getOverviewSyncState('FILE', source.id, revision)
    } else if (!state && intents[0]?.requestBody === null) {
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSourceCurrent(source, options)) return
      let remote: OverviewResultView | null
      try {
        remote = await this.api.getFile(source.id, revision, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) return
        if (isMissing(error)) remote = null
        else {
          reportTransportError(error)
          return
        }
      }
      if (!await this.isSourceCurrent(source, options)) return
      if (remote && matchesFileView(remote, source)) {
        const record = await remoteCacheRecord(remote, 'FILE', source.id, revision)
        for (const intent of intents) {
          if (intent.origin === 'LOCAL_CACHE_SEED') await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_SEED_ALREADY_EXISTS')
          else if (intent.state === 'PREPARED') await this.repository.setOverviewIntentState(intent.clientWriteId, 'CONFLICT', 'OVERVIEW_BASELINE_UNKNOWN')
        }
        await this.repository.installRemoteOverview(record, stateFromView(remote, 'FILE', source.id, revision), true, fenceToken)
        return
      }
      if (remote) return
      state = null
    }
    await this.flushFileIntents(source, state, options, fenceToken, reportTransportError)
  }

  private async isSourceCurrent(source: OverviewSyncSource, options: OverviewSyncOptions): Promise<boolean> {
    const current = options.sources.find(item => item.id === source.id)
    if (!options.isCurrent() || !current || current.type !== 'FILE' || current.ingestionStatus !== 'READY'
      || current.ingestionRevision !== source.ingestionRevision || current.deletedAt) return false
    return options.isSourceCurrent ? Boolean(await options.isSourceCurrent(source)) : true
  }

  private async isSubjectCurrent(subjectId: string, options: OverviewSyncOptions): Promise<boolean> {
    if (!options.isCurrent() || !options.subjectIds.includes(subjectId)) return false
    return options.isSubjectCurrent ? Boolean(await options.isSubjectCurrent(subjectId)) : true
  }

  private async subjectInputsCurrent(subjectId: string, expectedSources: OverviewSyncSource[], options: OverviewSyncOptions): Promise<boolean> {
    if (!(await this.isSubjectCurrent(subjectId, options))) return false
    if (!options.getCurrentSources) return true
    const currentSources = (await options.getCurrentSources()).filter(source => source.type === 'FILE'
      && source.subjectId === subjectId && source.ingestionStatus === 'READY' && !source.deletedAt && source.ingestionRevision)
    const expected = expectedSources.map(source => `${source.id.toLowerCase()}\t${source.ingestionRevision?.toLowerCase() ?? ''}`).sort()
    const current = currentSources.map(source => `${source.id.toLowerCase()}\t${source.ingestionRevision?.toLowerCase() ?? ''}`).sort()
    return expected.length === current.length && expected.every((value, index) => value === current[index])
  }

  private async nextPendingOverviewIntent(
    scopeType: 'FILE' | 'SUBJECT',
    scopeId: string,
    revisionKey: string,
    skippedIds: ReadonlySet<string>,
  ): Promise<OverviewOutboxRecord | null> {
    const intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === scopeType
      && item.scopeId === scopeId && item.revisionKey === revisionKey
      && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item)
      && !skippedIds.has(item.clientWriteId))
    return intents[0] ?? null
  }

  private async flushFileIntents(
    source: OverviewSyncSource,
    initialState: OverviewSyncState | null,
    options: OverviewSyncOptions,
    fenceToken: OverviewScopeFenceToken,
    reportTransportError: (error: unknown) => void,
  ): Promise<void> {
    const revision = source.ingestionRevision
    if (!revision) return
    let state = initialState
    const skippedIds = new Set<string>()
    while (true) {
      const intent = await this.nextPendingOverviewIntent('FILE', source.id, revision, skippedIds)
      if (!intent || intent.state === 'CONFLICT' || intent.state === 'ERROR') return
      if (!await this.isSourceCurrent(source, options)) return
      let requestBody = intent.requestBody
      if (!requestBody) {
        const result = {
          schemaVersion: 2 as const,
          title: intent.result.title,
          outlineMarkdown: intent.result.outlineMarkdown,
          summaryMarkdown: intent.result.summaryMarkdown,
        }
        if (!result.outlineMarkdown?.trim() || !result.summaryMarkdown?.trim()) return
        const mode: OverviewMode = !state ? 'ALL' : intent.mode
        requestBody = {
          baseVersion: state?.version ?? 0,
          clientWriteId: intent.clientWriteId,
          mode,
          ingestionRevision: revision,
          outlineGeneratedAt: mode !== 'SUMMARY' ? intent.outlineGeneratedAt : null,
          summaryGeneratedAt: mode !== 'OUTLINE' ? intent.summaryGeneratedAt : null,
          result,
        }
        const materialized = await this.repository.materializeOverviewIntent(intent.clientWriteId, requestBody)
        if (!materialized?.requestBody) {
          skippedIds.add(intent.clientWriteId)
          continue
        }
        requestBody = materialized.requestBody
      }
      await this.repository.setOverviewIntentState(intent.clientWriteId, 'INFLIGHT')
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSourceCurrent(source, options)) {
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_SOURCE_STALE')
        return
      }
      let response: OverviewResultView
      try {
        response = await this.api.putFile(source.id, requestBody, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) {
          return
        }
        const status = errorStatus(error)
        await this.repository.setOverviewIntentState(intent.clientWriteId, status, status === 'CONFLICT' ? 'OVERVIEW_VERSION_CONFLICT'
          : status === 'STALE' ? 'OVERVIEW_SOURCE_STALE' : status === 'PENDING' ? 'OVERVIEW_TRANSPORT_RETRY' : 'OVERVIEW_SYNC_FAILED')
        if (status === 'PENDING') {
          reportTransportError(error)
        }
        if (status === 'CONFLICT' && this.repository.isScopeFenceTokenCurrent(fenceToken) && await this.isSourceCurrent(source, options)) {
          const remote = await this.api.getFile(source.id, revision, options.scope).catch(() => null)
          if (remote && await this.isSourceCurrent(source, options) && matchesFileView(remote, source)) {
            await this.repository.installRemoteOverview(await remoteCacheRecord(remote, 'FILE', source.id, revision), stateFromView(remote, 'FILE', source.id, revision), false, fenceToken)
          }
        }
        return
      }
      if (!await this.isSourceCurrent(source, options) || !matchesFileView(response, source)) {
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_RESPONSE_STALE')
        return
      }
      state = stateFromView(response, 'FILE', source.id, revision)
      try {
        const record = await remoteCacheRecord(response, 'FILE', source.id, revision)
        if (!(await this.repository.completeOverviewIntent(intent.clientWriteId, record, state, fenceToken))) return
      } catch (error) {
        console.warn('[OverviewSync] File result accepted by server; local ACK will be replayed', error)
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'PENDING', 'OVERVIEW_LOCAL_ACK_RETRY')
        reportTransportError(error)
        return
      }
      state = await this.repository.getOverviewSyncState('FILE', source.id, revision)
    }
  }

  private async syncSubject(
    subjectId: string,
    subjectSources: OverviewSyncSource[],
    options: OverviewSyncOptions,
    status: OverviewSubjectStatusItem | undefined,
    reportTransportError: (error: unknown) => void,
  ): Promise<void> {
    if (subjectSources.length > 100) return
    let fenceToken = this.repository.captureScopeFenceToken('SUBJECT', subjectId)
    if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) {
      if (!options.isSubjectCurrent || !(await this.isSubjectCurrent(subjectId, options))) return
      if (!this.repository.reactivateRestoredScope('SUBJECT', subjectId)) return
      fenceToken = this.repository.captureScopeFenceToken('SUBJECT', subjectId)
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken)) return
    }
    let intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'SUBJECT'
      && item.scopeId === subjectId && item.revisionKey === 'subject-v1' && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item))
    let state = await this.repository.getOverviewSyncState('SUBJECT', subjectId, 'subject-v1')
    const local = await this.repository.getSubjectOverview(subjectId)
    if (!intents.length) {
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSubjectCurrent(subjectId, options)) return

      if (status?.status === 'MISSING') {
        if (validCompleteRecord(local)) await this.repository.enqueueLocalCacheSeed(local)
        intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'SUBJECT'
          && item.scopeId === subjectId && item.revisionKey === 'subject-v1' && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item))
        if (!intents.length) return
        state = await this.repository.getOverviewSyncState('SUBJECT', subjectId, 'subject-v1')
        await this.flushSubjectIntents(subjectId, subjectSources, state, options, fenceToken, reportTransportError)
        return
      }

      if (status?.status === 'UNAVAILABLE') {
        return
      }

      if (status?.status === 'AVAILABLE') {
        const isUpToDate = Boolean(
          state
          && validCompleteRecord(local)
          && state.version === status.version
          && state.outlineVersion === status.outlineVersion
          && state.summaryVersion === status.summaryVersion
          && state.updatedAt === status.updatedAt,
        )
        if (isUpToDate) {
          return
        }
      }

      let remote: OverviewResultView | null
      try {
        remote = await this.api.getSubject(subjectId, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) return
        if (isMissing(error)) remote = null
        else {
          reportTransportError(error)
          return
        }
      }
      if (!await this.isSubjectCurrent(subjectId, options) || !await this.subjectInputsCurrent(subjectId, subjectSources, options)) return
      if (remote && matchesSubjectView(remote, subjectId)) {
        const fingerprint = await this.subjectContentFingerprint(subjectSources)
        const record = await remoteCacheRecord(remote, 'SUBJECT', subjectId, 'subject-v1', fingerprint)
        await this.repository.installRemoteOverview(record, stateFromView(remote, 'SUBJECT', subjectId, 'subject-v1'), false, fenceToken)
        return
      }
      if (remote) return
      if (validCompleteRecord(local)) await this.repository.enqueueLocalCacheSeed(local)
      intents = (await this.repository.listOverviewOutbox()).filter(item => item.scopeType === 'SUBJECT'
        && item.scopeId === subjectId && item.revisionKey === 'subject-v1' && item.state !== 'STALE' && !isOverviewGenerationEditConflict(item))
      if (!intents.length) return
      state = await this.repository.getOverviewSyncState('SUBJECT', subjectId, 'subject-v1')
    } else if (!state && intents[0]?.requestBody === null) {
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSubjectCurrent(subjectId, options)) return
      let remote: OverviewResultView | null
      try {
        remote = await this.api.getSubject(subjectId, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) return
        if (isMissing(error)) remote = null
        else {
          reportTransportError(error)
          return
        }
      }
      if (!await this.isSubjectCurrent(subjectId, options) || !await this.subjectInputsCurrent(subjectId, subjectSources, options)) return
      if (remote && matchesSubjectView(remote, subjectId)) {
        const fingerprint = await this.subjectContentFingerprint(subjectSources)
        const record = await remoteCacheRecord(remote, 'SUBJECT', subjectId, 'subject-v1', fingerprint)
        for (const intent of intents) {
          if (intent.origin === 'LOCAL_CACHE_SEED') await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_SEED_ALREADY_EXISTS')
          else if (intent.state === 'PREPARED') await this.repository.setOverviewIntentState(intent.clientWriteId, 'CONFLICT', 'OVERVIEW_BASELINE_UNKNOWN')
        }
        await this.repository.installRemoteOverview(record, stateFromView(remote, 'SUBJECT', subjectId, 'subject-v1'), true, fenceToken)
        return
      }
      if (remote) return
      state = null
    }
    await this.flushSubjectIntents(subjectId, subjectSources, state, options, fenceToken, reportTransportError)
  }

  private async subjectContentFingerprint(sources: OverviewSyncSource[]): Promise<string | null> {
    const files: FileOverviewRecord[] = []
    for (const source of sources) {
      if (!source.ingestionRevision) continue
      const record = await this.repository.getFileOverview(source.id, source.ingestionRevision)
      if (record && (record.outlineMarkdown?.trim() || record.summaryMarkdown?.trim())) files.push(record)
    }
    if (files.length !== sources.length || files.length === 0) return null
    return computeSubjectInputFingerprint(files)
  }

  private async flushSubjectIntents(
    subjectId: string,
    sources: OverviewSyncSource[],
    initialState: OverviewSyncState | null,
    options: OverviewSyncOptions,
    fenceToken: OverviewScopeFenceToken,
    reportTransportError: (error: unknown) => void,
  ): Promise<void> {
    let state = initialState
    const skippedIds = new Set<string>()
    while (true) {
      const intent = await this.nextPendingOverviewIntent('SUBJECT', subjectId, 'subject-v1', skippedIds)
      if (!intent || intent.state === 'CONFLICT' || intent.state === 'ERROR') return
      if (!await this.isSubjectCurrent(subjectId, options) || !await this.subjectInputsCurrent(subjectId, sources, options)) return
      let requestBody = intent.requestBody
      if (!requestBody) {
        const result = {
          schemaVersion: 2 as const,
          title: intent.result.title,
          outlineMarkdown: intent.result.outlineMarkdown,
          summaryMarkdown: intent.result.summaryMarkdown,
        }
        if (!result.outlineMarkdown?.trim() || !result.summaryMarkdown?.trim()) return
        const currentContentFingerprint = await this.subjectContentFingerprint(sources)
        if (!currentContentFingerprint || !intent.inputFingerprint || intent.inputFingerprint !== currentContentFingerprint) {
          await this.repository.setOverviewIntentState(intent.clientWriteId, 'CONFLICT', 'OVERVIEW_INPUT_CHANGED')
          return
        }
        const allEntries: OverviewSourceManifestEntry[] = []
        for (const source of sources) {
          if (!source.ingestionRevision) return
          const fileState = await this.repository.getOverviewSyncState('FILE', source.id, source.ingestionRevision)
          allEntries.push({
            sourceId: source.id.toLowerCase(),
            ingestionRevision: source.ingestionRevision.toLowerCase(),
            outlineVersion: fileState?.outlineVersion ?? null,
            summaryVersion: fileState?.summaryVersion ?? null,
          })
        }
        allEntries.sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
        const mode: OverviewMode = !state ? 'ALL' : intent.mode
        if (!modeInputsAvailable(allEntries, mode)) return
        const sourceManifest = projectManifest(allEntries, mode)
        const inputFingerprint = await computeOverviewManifestFingerprint(sourceManifest)
        requestBody = {
          baseVersion: state?.version ?? 0,
          clientWriteId: intent.clientWriteId,
          mode,
          sourceManifest,
          inputFingerprint,
          outlineGeneratedAt: mode !== 'SUMMARY' ? intent.outlineGeneratedAt : null,
          summaryGeneratedAt: mode !== 'OUTLINE' ? intent.summaryGeneratedAt : null,
          result,
        }
        const materialized = await this.repository.materializeOverviewIntent(intent.clientWriteId, requestBody)
        if (!materialized?.requestBody) {
          skippedIds.add(intent.clientWriteId)
          continue
        }
        requestBody = materialized.requestBody
      }
      await this.repository.setOverviewIntentState(intent.clientWriteId, 'INFLIGHT')
      if (!this.repository.isScopeFenceTokenCurrent(fenceToken) || !await this.isSubjectCurrent(subjectId, options) || !await this.subjectInputsCurrent(subjectId, sources, options)) {
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_INPUT_CHANGED')
        return
      }
      let response: OverviewResultView
      try {
        response = await this.api.putSubject(subjectId, requestBody, options.scope)
      } catch (error) {
        if (isScopeChangedError(error) || !options.isCurrent()) {
          return
        }
        const status = errorStatus(error)
        await this.repository.setOverviewIntentState(intent.clientWriteId, status, status === 'CONFLICT' ? 'OVERVIEW_VERSION_CONFLICT'
          : status === 'PENDING' ? 'OVERVIEW_TRANSPORT_RETRY' : 'OVERVIEW_SYNC_FAILED')
        if (status === 'PENDING') {
          reportTransportError(error)
        }
        if (status === 'CONFLICT' && this.repository.isScopeFenceTokenCurrent(fenceToken) && await this.isSubjectCurrent(subjectId, options)
          && await this.subjectInputsCurrent(subjectId, sources, options)) {
          const remote = await this.api.getSubject(subjectId, options.scope).catch(() => null)
          if (remote && await this.isSubjectCurrent(subjectId, options) && await this.subjectInputsCurrent(subjectId, sources, options)
            && matchesSubjectView(remote, subjectId)) {
            const record = await remoteCacheRecord(remote, 'SUBJECT', subjectId, 'subject-v1', await this.subjectContentFingerprint(sources))
            await this.repository.installRemoteOverview(record, stateFromView(remote, 'SUBJECT', subjectId, 'subject-v1'), false, fenceToken)
          }
        }
        return
      }
      if (!await this.isSubjectCurrent(subjectId, options) || !await this.subjectInputsCurrent(subjectId, sources, options)
        || !matchesSubjectView(response, subjectId)) {
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'STALE', 'OVERVIEW_RESPONSE_STALE')
        return
      }
      state = stateFromView(response, 'SUBJECT', subjectId, 'subject-v1')
      try {
        const record = await remoteCacheRecord(response, 'SUBJECT', subjectId, 'subject-v1', await this.subjectContentFingerprint(sources))
        if (!(await this.repository.completeOverviewIntent(intent.clientWriteId, record, state, fenceToken))) return
      } catch (error) {
        console.warn('[OverviewSync] Subject result accepted by server; local ACK will be replayed', error)
        await this.repository.setOverviewIntentState(intent.clientWriteId, 'PENDING', 'OVERVIEW_LOCAL_ACK_RETRY')
        reportTransportError(error)
        return
      }
      state = await this.repository.getOverviewSyncState('SUBJECT', subjectId, 'subject-v1')
    }
  }
}
