import { computeKnowledgeBlockContentHashSync } from './contentHash.ts'
import type { CoreLocalRepository } from './localRepository.ts'
import { LocalReviewService } from './localReviewService.ts'
import {
  ReviewRepository,
  shouldSupersedeUnresolvedReviews,
  supersedeUnresolvedEffectiveReviews,
  type LocalReviewCanonicalAnchor,
  type LocalReviewIntent,
  type LocalReviewRecord,
} from './reviewRepository.ts'
import {
  extractApiErrorInfo,
  SyncScopeChangedError,
  type LearningCompletionRequest,
  type LearningReopenRequest,
  type LifecycleChangesResponse,
  type LifecycleCommandBase,
  type LifecycleCommandResponse,
  type LifecycleHistoryResponse,
  type ReviewAttemptRequest,
  type ReviewSyncApiPort,
  type SyncRequestScopeTicket,
} from './syncPorts.ts'
import type {
  EffectiveReviewView,
  LifecycleHistoryCommandView,
  LifecycleRating,
  LifecycleStateView,
  LocalSqlDatabase,
} from './types.ts'

const REVIEW_SYNC_BLOCK_CONCURRENCY = 3

export interface ReviewSyncOptions {
  deferOnStaleCoreVersion?: boolean
}

export interface ReviewSyncResult {
  protocolBlocked: boolean
  conflictCount: number
  syncedCommandCount: number
  needsCoreSync: boolean
  transportError?: unknown
}

function parseAuditTimestampMicros(value: unknown): bigint | null {
  if (typeof value !== 'string') return null
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/i)
  if (!match) return null
  const [, baseTime, fractionStr = '', tz] = match
  const baseIso = `${baseTime}${tz}`
  const baseMs = Date.parse(baseIso)
  if (!Number.isFinite(baseMs)) return null
  const baseSeconds = BigInt(Math.floor(baseMs / 1000))
  const padded = fractionStr.padEnd(7, '0')
  const microsPart = BigInt(padded.slice(0, 6))
  const seventhDigit = Number(padded[6])
  const roundedMicros = seventhDigit >= 5 ? microsPart + 1n : microsPart
  return baseSeconds * 1_000_000n + roundedMicros
}

function sameAuditInstant(actual: unknown, expected: unknown): boolean {
  const actualMicros = parseAuditTimestampMicros(actual)
  const expectedMicros = parseAuditTimestampMicros(expected)
  return actualMicros !== null && expectedMicros !== null && actualMicros === expectedMicros
}

function sameFrozenInstant(actual: unknown, expected: unknown): boolean {
  return sameAuditInstant(actual, expected)
}

function sameAuditField(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (typeof left === 'string' && typeof right === 'string') {
    return sameAuditInstant(left, right)
  }
  return false
}

function sameCanonicalReviewState(
  left: LifecycleHistoryResponse['state'],
  right: LifecycleHistoryResponse['state'],
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  if (typeof left !== 'object' || typeof right !== 'object') return false
  if (!sameAuditField(left.createdAt, right.createdAt)) return false
  if (!sameAuditField(left.updatedAt, right.updatedAt)) return false
  const { createdAt: _lc, updatedAt: _lu, ...leftRest } = left as unknown as Record<string, unknown>
  const { createdAt: _rc, updatedAt: _ru, ...rightRest } = right as unknown as Record<string, unknown>
  return stableJson(leftRest) === stableJson(rightRest)
}

function isScopeCurrent(scope?: SyncRequestScopeTicket): boolean {
  return !scope || scope.isCurrent()
}

function isScopeChangedError(error: unknown): boolean {
  return error instanceof SyncScopeChangedError
    || (error instanceof Error && error.message === 'SYNC_SCOPE_CHANGED')
}

function classifyStatus(error: unknown): number | null {
  return extractApiErrorInfo(error).status
}

async function currentContentHash(payload: Record<string, unknown>): Promise<string | null> {
  return computeKnowledgeBlockContentHashSync(payload)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => item === undefined ? 'null' : stableJson(item)).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function sameRowsByIdentity(
  left: readonly Record<string, unknown>[],
  right: readonly Record<string, unknown>[],
  identityField: string,
): boolean {
  if (left.length !== right.length) return false
  const signatures = new Map<string, string>()
  for (const row of left) {
    const identity = row[identityField]
    if (typeof identity !== 'string' || identity.length === 0 || signatures.has(identity)) return false
    signatures.set(identity, stableJson(row))
  }
  if (signatures.size !== right.length) return false
  const seen = new Set<string>()
  for (const row of right) {
    const identity = row[identityField]
    if (typeof identity !== 'string' || identity.length === 0 || seen.has(identity)
      || signatures.get(identity) !== stableJson(row)) return false
    seen.add(identity)
  }
  return seen.size === signatures.size
}

function sameCommands(left: LifecycleHistoryCommandView[], right: LifecycleHistoryCommandView[]): boolean {
  return sameRowsByIdentity(
    left as unknown as readonly Record<string, unknown>[],
    right as unknown as readonly Record<string, unknown>[],
    'clientCommandId',
  )
}

function sameEffectiveReviews(left: EffectiveReviewView[], right: EffectiveReviewView[]): boolean {
  return sameRowsByIdentity(
    left as unknown as readonly Record<string, unknown>[],
    right as unknown as readonly Record<string, unknown>[],
    'reviewId',
  )
}

function canonicalState(state: LifecycleHistoryResponse['state']): LifecycleHistoryResponse['state'] {
  if (!state) return null
  const {
    canonicalVersion: _canonicalVersion,
    persistedStatePresent: _persistedStatePresent,
    statePresenceKnown: _statePresenceKnown,
    historyImported: _historyImported,
    pendingReviewRating: _pendingReviewRating,
    pendingReviewSelectedAt: _pendingReviewSelectedAt,
    pendingReviewBaseline: _pendingReviewBaseline,
    ...serverState
  } = state
  return JSON.parse(JSON.stringify(serverState)) as LifecycleHistoryResponse['state']
}

function matchesContentInvalidation(
  anchor: LocalReviewCanonicalAnchor,
  history: LifecycleHistoryResponse,
  subjectId: string,
  currentHash: string,
): boolean {
  if (anchor.subjectId !== subjectId || !sameCommands(anchor.commands, history.commands)) return false
  const effectiveReviews = anchor.effectiveReviews.map(review => review.resolution === null
    ? { ...review, resolution: 'SUPERSEDED' as const }
    : review)
  if (!sameEffectiveReviews(effectiveReviews, history.effectiveReviews)) return false
  if (anchor.state === null) return history.state === null
  const remote = history.state
  if (!remote || !Number.isSafeInteger(remote.version) || remote.version <= anchor.state.version
    || remote.knowledgeBlockVersion !== history.knowledgeBlockVersion || remote.contentHash !== currentHash
    || remote.needsLearning !== true || remote.mastered !== false || remote.stableSuccessCount !== 0
    || remote.nextReviewStage !== 'EARLY_RECALL' || remote.lastReviewId !== null || remote.pendingReviewId !== null) return false
  const allowedChanged = new Set([
    'version', 'knowledgeBlockVersion', 'contentHash', 'needsLearning', 'mastered',
    'stableSuccessCount', 'nextReviewStage', 'lastReviewId', 'pendingReviewId', 'updatedAt',
  ])
  const anchorRecord = anchor.state as unknown as Record<string, unknown>
  const remoteRecord = remote as unknown as Record<string, unknown>
  for (const key of new Set([...Object.keys(anchor.state), ...Object.keys(remote)])) {
    if (allowedChanged.has(key)) continue
    if (key === 'createdAt') {
      if (!sameAuditField(anchor.state.createdAt, remote.createdAt)) return false
      continue
    }
    if (stableJson(anchorRecord[key]) !== stableJson(remoteRecord[key])) return false
  }
  if (remote.updatedAt !== undefined && (typeof remote.updatedAt !== 'string' || parseAuditTimestampMicros(remote.updatedAt) === null)) return false
  return true
}

function sameRemoteAnchor(
  anchor: LocalReviewCanonicalAnchor,
  history: LifecycleHistoryResponse,
  subjectId: string,
  contentHash: string,
): boolean {
  if (anchor.subjectId !== subjectId || anchor.contentHash !== contentHash
    || history.knowledgeBlockVersion < anchor.knowledgeBlockVersion
    || !sameCommands(anchor.commands, history.commands)
    || !sameEffectiveReviews(anchor.effectiveReviews, history.effectiveReviews)) return false
  const remoteState = canonicalState(history.state)
  if (anchor.knowledgeBlockVersion === history.knowledgeBlockVersion) {
    return sameCanonicalReviewState(anchor.state, remoteState)
  }
  if (!anchor.state || !remoteState) return anchor.state === remoteState
  // History projects the latest core KB revision onto the same review state.
  return anchor.state.contentHash === contentHash && remoteState.contentHash === contentHash
    && anchor.state.knowledgeBlockVersion === anchor.knowledgeBlockVersion
    && remoteState.knowledgeBlockVersion === history.knowledgeBlockVersion
    && sameCanonicalReviewState({ ...anchor.state, knowledgeBlockVersion: history.knowledgeBlockVersion }, remoteState)
}

function assertReceipt(response: LifecycleCommandResponse, intent: LocalReviewIntent): void {
  const request = intent.payload
  const baseVersion = Number(request.baseVersion)
  const receiptVersion = response.state?.version
  if (response.clientCommandId !== intent.clientCommandId || response.action !== intent.action
    || !sameFrozenInstant(response.occurredAt, intent.occurredAt)
    || response.state?.knowledgeBlockId !== intent.knowledgeBlockId
    // Do not infer JPA's @Version behavior from the request. The first insert
    // is version 0 in the current service; retries and later responses must be
    // accepted at the actual non-negative version returned by the server.
    || !Number.isSafeInteger(receiptVersion) || Number(receiptVersion) < baseVersion
    || response.knowledgeBlockVersion !== Number(request.knowledgeBlockVersion)
    || response.state.knowledgeBlockVersion !== Number(request.knowledgeBlockVersion)
    || response.state.contentHash !== request.contentHash) {
    throw new Error('REVIEW_RECEIPT_MISMATCH')
  }
  if (intent.action === 'REVIEW_SELECTED' || intent.action === 'REVIEW_CONFIRMED' || intent.action === 'REVIEW_CORRECTED') {
    const baseline = response.effectiveReview?.schedulingBaseline
    if (!response.effectiveReview || response.effectiveReview.reviewId !== request.reviewId || !baseline
      || (baseline.dueAt !== null && (typeof baseline.dueAt !== 'string' || !Number.isFinite(Date.parse(String(baseline.dueAt)))))
      || typeof baseline.mastered !== 'boolean'
      || !Number.isSafeInteger(baseline.stableSuccessCount)
      || (baseline.nextReviewStage !== null && !['EARLY_RECALL', 'CROSS_DAY', 'FINAL_VERIFICATION'].includes(String(baseline.nextReviewStage)))
      || (baseline.lastPracticeAt !== null && (typeof baseline.lastPracticeAt !== 'string' || !Number.isFinite(Date.parse(String(baseline.lastPracticeAt)))))
      || !Number.isFinite(baseline.stability)) {
      throw new Error('REVIEW_RECEIPT_BASELINE_MISSING')
    }
  }
}

function mergeEffectiveReview(
  current: LocalReviewRecord['effectiveReviews'],
  incoming: LifecycleCommandResponse['effectiveReview'],
): LocalReviewRecord['effectiveReviews'] {
  if (!incoming) return current
  const index = current.findIndex(item => item.reviewId === incoming.reviewId)
  if (index < 0) return [...current, incoming]
  const existing = current[index]
  // A frozen selection receipt may arrive after a later confirmation or local supersession.
  const keepExisting = (!!existing.resolvedAt || existing.resolution === 'SUPERSEDED')
    && !incoming.resolvedAt && !incoming.resolution
  const next = current.slice()
  next[index] = keepExisting ? existing : incoming
  return next
}

function acknowledgedCommand(response: LifecycleCommandResponse, intent: LocalReviewIntent): LifecycleHistoryCommandView {
  return {
    commandId: response.commandId,
    clientCommandId: response.clientCommandId,
    action: response.action,
    occurredAt: response.occurredAt,
    reviewId: typeof intent.payload.reviewId === 'string' ? intent.payload.reviewId : response.effectiveReview?.reviewId ?? null,
    rating: response.action === 'REVIEW_CORRECTED' ? 'AGAIN'
      : response.action === 'REVIEW_SELECTED' || response.action === 'REVIEW_CONFIRMED'
        ? response.effectiveReview?.selectedRating ?? null
        : null,
    durationSeconds: typeof intent.payload.durationSeconds === 'number' ? intent.payload.durationSeconds : null,
    baseVersion: Number(intent.payload.baseVersion),
    knowledgeBlockVersion: response.knowledgeBlockVersion,
  }
}

function mergeCommandHistory(
  current: LifecycleHistoryCommandView[],
  command: LifecycleHistoryCommandView,
): LifecycleHistoryCommandView[] {
  const index = current.findIndex(item => item.clientCommandId === command.clientCommandId)
  if (index < 0) return [...current, command]
  const next = current.slice()
  next[index] = command
  return next
}

function validateHistory(history: LifecycleHistoryResponse, kbId: string): boolean {
  return history?.protocolVersion === 2
    && history.knowledgeBlockId === kbId
    && Number.isSafeInteger(history.knowledgeBlockVersion) && history.knowledgeBlockVersion >= 0
    && Array.isArray(history.commands) && Array.isArray(history.effectiveReviews)
    && (history.state === null || (Number.isSafeInteger(history.state.version) && history.state.version >= 0
      && Number.isSafeInteger(history.state.knowledgeBlockVersion) && history.state.knowledgeBlockVersion >= 0))
}

function toLifecycleCommandBase(payload: Record<string, unknown>): LifecycleCommandBase {
  const occurredAt = payload.occurredAt
  return {
    clientCommandId: String(payload.clientCommandId ?? ''),
    knowledgeBlockId: String(payload.knowledgeBlockId ?? ''),
    knowledgeBlockVersion: Number(payload.knowledgeBlockVersion),
    baseVersion: Number(payload.baseVersion),
    contentHash: String(payload.contentHash ?? ''),
    expectedStateAbsent: payload.expectedStateAbsent === true,
    ...(occurredAt === null || typeof occurredAt === 'string' ? { occurredAt } : {}),
  }
}

function parseLifecycleRating(value: unknown): LifecycleRating {
  if (value === 'GOOD' || value === 'HARD' || value === 'AGAIN') return value
  throw new Error('REVIEW_RATING_INVALID')
}

export class CoreReviewSyncService {
  private readonly db: LocalSqlDatabase
  private readonly repository: ReviewRepository
  private readonly localReview: LocalReviewService
  private readonly localRepository: CoreLocalRepository
  private readonly api: ReviewSyncApiPort

  constructor(
    db: LocalSqlDatabase,
    localRepository: CoreLocalRepository,
    api: ReviewSyncApiPort,
  ) {
    this.db = db
    this.repository = new ReviewRepository(db)
    this.localReview = new LocalReviewService(db, localRepository)
    this.localRepository = localRepository
    this.api = api
  }

  private async tryRecoverFalseConflict(
    userId: string,
    deviceId: string,
    kbId: string,
    subjectId: string,
    head: LocalReviewIntent,
    scope?: SyncRequestScopeTicket,
  ): Promise<boolean> {
    if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
    if (head.status !== 'conflict' || head.prepared) return false

    const history = await this.api.getLifecycleHistory({ knowledgeBlockId: kbId }, scope)
    if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
    if (!validateHistory(history, kbId)) return false

    let recovered = false
    await this.repository.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      if (!isScopeCurrent(scope)) return
      const latest = await this.repository.getIntent(tx, userId, deviceId, head.clientCommandId)
      if (!latest || latest.prepared || latest.status !== 'conflict'
        || stableJson(latest.payload) !== stableJson(head.payload)
        || stableJson(latest.preparation) !== stableJson(head.preparation)
        || !kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return
      if (await this.repository.hasUnresolvedCoreMutation(tx, userId, kbId)) return

      const payload = JSON.parse(kbResource.payload) as Record<string, unknown>
      const actualSubjectId = payload.subjectId
      const actualHash = await currentContentHash(payload)
      if (actualSubjectId !== subjectId || !actualHash
        || Number(kbResource.version) !== history.knowledgeBlockVersion
        || head.payload.contentHash !== actualHash
        || !currentRecord || currentRecord.subjectId !== subjectId
        || currentRecord.contentHash !== actualHash) return

      const anchor = currentRecord.canonicalAnchor
      const preparation = latest.preparation
      if (!anchor || !preparation.anchorFingerprint) return

      const currentFingerprint = stableJson(anchor)
      const initialAnchorStillCurrent = currentFingerprint === preparation.anchorFingerprint
      let acknowledgedPredecessorExtension = false
      if (!initialAnchorStillCurrent && preparation.predecessorClientCommandIds.length > 0
        && anchor.subjectId === preparation.anchorSubjectId
        && anchor.contentHash === preparation.anchorContentHash) {
        const currentIds = new Set(anchor.commands.map(command => command.clientCommandId))
        const originalIds = new Set(preparation.anchorCommandIds)
        const addedIds = [...currentIds].filter(id => !originalIds.has(id))
        const predecessorIds = new Set(preparation.predecessorClientCommandIds)
        acknowledgedPredecessorExtension = preparation.anchorCommandIds.every(id => currentIds.has(id))
          && preparation.predecessorClientCommandIds.every(id => currentIds.has(id))
          && addedIds.every(id => predecessorIds.has(id))
      }
      const allowedLineage = initialAnchorStillCurrent || acknowledgedPredecessorExtension
      if (!allowedLineage || anchor.contentHash !== actualHash) return
      if (preparation.predecessorClientCommandIds.length > 0
        && !preparation.predecessorClientCommandIds.every(id => anchor.commands.some(command => command.clientCommandId === id))) return

      if (anchor.subjectId !== subjectId
        || !sameCommands(anchor.commands, history.commands)
        || !sameEffectiveReviews(anchor.effectiveReviews, history.effectiveReviews)
        || head.payload.expectedStateAbsent !== (history.state === null)) return

      // Prove that strict JSON comparison failed, but canonical equivalence passes:
      const fetchedCanonical = canonicalState(history.state)
      const strictAnchorMatches = anchor.knowledgeBlockVersion === history.knowledgeBlockVersion
        && stableJson(anchor.state) === stableJson(fetchedCanonical)
      const canonicalAnchorMatches = (anchor.knowledgeBlockVersion === history.knowledgeBlockVersion
        || history.knowledgeBlockVersion >= anchor.knowledgeBlockVersion)
        && sameCanonicalReviewState(anchor.state, fetchedCanonical)

      if (strictAnchorMatches || !canonicalAnchorMatches) return

      const updated = await this.repository.recoverConflictIntentToPending(
        tx, userId, deviceId, head.clientCommandId, latest.payload, latest.preparation,
      )
      if (updated) recovered = true
    })

    return recovered
  }

  private async prepareIntent(
    userId: string,
    deviceId: string,
    kbId: string,
    subjectId: string,
    intent: LocalReviewIntent,
    history: LifecycleHistoryResponse,
    deferOnStaleCoreVersion = false,
  ): Promise<{ status: 'prepared' | 'deferred' | 'conflict'; needsCoreSync: boolean }> {
    if (!validateHistory(history, kbId)) return { status: 'deferred', needsCoreSync: false }
    let outcome: { status: 'prepared' | 'deferred' | 'conflict'; needsCoreSync: boolean } = {
      status: 'deferred',
      needsCoreSync: false,
    }
    await this.repository.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      const latest = await this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId)
      if (!latest || latest.prepared || latest.status !== 'pending'
        || stableJson(latest.payload) !== stableJson(intent.payload)
        || !kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return
      if (await this.repository.hasUnresolvedCoreMutation(tx, userId, kbId)) {
        outcome = { status: 'deferred', needsCoreSync: true }
        return
      }
      const payload = JSON.parse(kbResource.payload) as Record<string, unknown>
      const actualSubjectId = payload.subjectId
      const actualHash = await currentContentHash(payload)
      const kbVersionBehind = Number(kbResource.version) < history.knowledgeBlockVersion
      if (kbVersionBehind && deferOnStaleCoreVersion) {
        outcome = { status: 'deferred', needsCoreSync: true }
        return
      }
      if (actualSubjectId !== subjectId || !actualHash
        || Number(kbResource.version) !== history.knowledgeBlockVersion
        || intent.payload.contentHash !== actualHash
        || !currentRecord || currentRecord.subjectId !== subjectId
        || currentRecord.contentHash !== actualHash) {
        outcome = { status: 'conflict', needsCoreSync: kbVersionBehind }
        await this.repository.updateIntentStatus(tx, userId, deviceId, intent.clientCommandId, 'conflict')
        return
      }

      const preparation = latest.preparation
      const anchor = currentRecord.canonicalAnchor
      let baselineMatches = false
      let contentInvalidationMatches = false
      let localCreateMatches = false
      let unknownEmptyRemoteMatches = false
      let unknownAcknowledgedPrefixMatches = false
      if (anchor && preparation.anchorFingerprint) {
        const currentFingerprint = stableJson(anchor)
        const initialAnchorStillCurrent = currentFingerprint === preparation.anchorFingerprint
        let acknowledgedPredecessorExtension = false
        if (!initialAnchorStillCurrent && preparation.predecessorClientCommandIds.length > 0
          && anchor.subjectId === preparation.anchorSubjectId
          && anchor.contentHash === preparation.anchorContentHash) {
          const currentIds = new Set(anchor.commands.map(command => command.clientCommandId))
          const originalIds = new Set(preparation.anchorCommandIds)
          const addedIds = [...currentIds].filter(id => !originalIds.has(id))
          const predecessorIds = new Set(preparation.predecessorClientCommandIds)
          acknowledgedPredecessorExtension = preparation.anchorCommandIds.every(id => currentIds.has(id))
            && preparation.predecessorClientCommandIds.every(id => currentIds.has(id))
            && addedIds.every(id => predecessorIds.has(id))
        }
        const allowedLineage = initialAnchorStillCurrent || acknowledgedPredecessorExtension
        if (allowedLineage && anchor.contentHash === actualHash
          && (preparation.predecessorClientCommandIds.length === 0
            || preparation.predecessorClientCommandIds.every(id => anchor.commands.some(command => command.clientCommandId === id)))) {
          // A new first learning after a move can prove absence in the new subject.
          baselineMatches = sameRemoteAnchor(anchor, history, subjectId, actualHash)
            || (initialAnchorStillCurrent && anchor.subjectId !== subjectId
            && intent.action === 'LEARNING_COMPLETED' && typeof intent.payload.reviewId !== 'string'
            && intent.payload.knowledgeBlockVersion === history.knowledgeBlockVersion
            && preparation.predecessorClientCommandIds.length === 0
            && anchor.state === null && anchor.commands.length === 0 && anchor.effectiveReviews.length === 0
            && history.state === null && history.commands.length === 0 && history.effectiveReviews.length === 0)
        }
        if (preparation.allowContentInvalidation && preparation.predecessorClientCommandIds.length === 0
          && preparation.anchorFingerprint === currentFingerprint
          && anchor.subjectId === subjectId
          && matchesContentInvalidation(anchor, history, subjectId, actualHash)) {
          contentInvalidationMatches = true
        }
      } else if (!anchor && preparation.anchorFingerprint === null && preparation.knownLocalCreate
        && history.state === null && history.commands.length === 0 && history.effectiveReviews.length === 0
        && intent.payload.expectedStateAbsent === true) {
        localCreateMatches = true
      } else if (!anchor && preparation.anchorFingerprint === null && !preparation.knownLocalCreate
        && preparation.predecessorClientCommandIds.length === 0
        && intent.action === 'LEARNING_COMPLETED' && typeof intent.payload.reviewId !== 'string'
        && intent.payload.expectedStateAbsent === true
        && history.state === null && history.commands.length === 0 && history.effectiveReviews.length === 0) {
        // The remote state was unknown when local learning was saved. The v2
        // lifecycle response must prove an empty history before binding the
        // first unprepared learning command to absence.
        unknownEmptyRemoteMatches = true
      } else if (anchor && preparation.anchorFingerprint === null && preparation.knownLocalCreate
        && preparation.predecessorClientCommandIds.length > 0
        && anchor.subjectId === subjectId && anchor.contentHash === actualHash
        && preparation.predecessorClientCommandIds.every(id => anchor.commands.some(command => command.clientCommandId === id))) {
        const predecessorIds = new Set(preparation.predecessorClientCommandIds)
        localCreateMatches = anchor.commands.every(command => predecessorIds.has(command.clientCommandId))
          && sameRemoteAnchor(anchor, history, subjectId, actualHash)
      } else if (anchor && preparation.anchorFingerprint === null && !preparation.knownLocalCreate
        && preparation.predecessorClientCommandIds.length > 0
        && anchor.subjectId === subjectId && anchor.contentHash === actualHash
        && preparation.predecessorClientCommandIds.every(id => anchor.commands.some(command => command.clientCommandId === id))) {
        const predecessorIds = new Set(preparation.predecessorClientCommandIds)
        const startsWithAcknowledgedFirstLearning = anchor.commands.some(command =>
          command.action === 'LEARNING_COMPLETED' && command.baseVersion === 0 && predecessorIds.has(command.clientCommandId))
        // An unknown cloud state can continue only after the first absent-state
        // learning was accepted from a proven-empty history. Every canonical
        // row must be that same local ACK prefix; any other device event or
        // history change fails the full anchor comparison below.
        unknownAcknowledgedPrefixMatches = startsWithAcknowledgedFirstLearning
          && anchor.commands.every(command => predecessorIds.has(command.clientCommandId))
          && sameRemoteAnchor(anchor, history, subjectId, actualHash)
      }

      const hasKnownAnchor = baselineMatches || contentInvalidationMatches
        || localCreateMatches || unknownEmptyRemoteMatches || unknownAcknowledgedPrefixMatches
      const remoteStateAbsent = history.state === null
      if (!hasKnownAnchor || intent.payload.expectedStateAbsent !== remoteStateAbsent) {
        outcome = { status: 'conflict', needsCoreSync: false }
        await this.repository.updateIntentStatus(tx, userId, deviceId, intent.clientCommandId, 'conflict')
        return
      }

      const preparedPayload = {
        ...intent.payload,
        baseVersion: history.state?.version ?? 0,
        // Presence is a separate protocol value; preserve the command's
        // captured expectation and never infer it from version zero.
        expectedStateAbsent: intent.payload.expectedStateAbsent,
        knowledgeBlockVersion: history.knowledgeBlockVersion,
        contentHash: actualHash,
      }
      const frozen = await this.repository.freezePreparedIntent(
        tx, userId, deviceId, intent.clientCommandId, intent.payload, preparedPayload,
      )
      if (frozen) outcome = { status: 'prepared', needsCoreSync: false }
    })
    return outcome
  }

  async syncAllPending(
    userId: string,
    deviceId: string,
    scope?: SyncRequestScopeTicket,
    options: ReviewSyncOptions = {},
  ): Promise<ReviewSyncResult> {
    const result: ReviewSyncResult = {
      protocolBlocked: false,
      conflictCount: 0,
      syncedCommandCount: 0,
      needsCoreSync: false,
    }
    const deferOnStaleCoreVersion = options.deferOnStaleCoreVersion === true
    const blocks = await this.localReview.listSyncBlocks(userId)
    // Take one outer snapshot to avoid re-scanning all local mutations for
    // each KB. The atomic claim below checks the same KB again before POST.
    const unresolvedCoreIds = new Set((await this.localRepository.listUnresolved('KNOWLEDGE_BLOCK'))
      .map(mutation => mutation.resourceId))
    const uniqueBlocks = [...new Map(blocks.map(block => [block.id, block])).values()]
    const subjectProjectionPromises = new Map<string, Promise<void>>()
    let fatalError: unknown = null

    const ensureSubjectProjection = (subjectId: string): Promise<void> => {
      const existing = subjectProjectionPromises.get(subjectId)
      if (existing) return existing
      const projection = this.localReview.getSubjectStates(userId, deviceId, subjectId).then(() => {
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      })
      subjectProjectionPromises.set(subjectId, projection)
      // A transient failure may be retried by a later block in this subject;
      // concurrent blocks still share the same in-flight projection attempt.
      void projection.catch(() => {
        if (subjectProjectionPromises.get(subjectId) === projection) subjectProjectionPromises.delete(subjectId)
      })
      return projection
    }

    const recordFatalIfNeeded = (error: unknown): boolean => {
      if (isScopeChangedError(error) || !isScopeCurrent(scope)) {
        fatalError ??= new SyncScopeChangedError()
        return true
      }
      if (classifyStatus(error) === 401) {
        fatalError ??= error
        return true
      }
      return false
    }

    const throwIfFatal = (error: unknown): void => {
      if (error === null) return
      if (isScopeChangedError(error) || !isScopeCurrent(scope)) {
        throw new SyncScopeChangedError()
      }
      throw error
    }

    // Ensure local body-hash invalidation runs once per active subject before
    // pulling remote changes or evaluating pending review intents.
    const uniqueSubjectIds = [...new Set(uniqueBlocks.map(block => block.subjectId).filter(Boolean))]
    for (const subjectId of uniqueSubjectIds) {
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      try {
        await ensureSubjectProjection(subjectId)
      } catch (error) {
        if (recordFatalIfNeeded(error)) break
        result.transportError ??= error
        console.warn('[ReviewSyncService] subject projection deferred', error)
      }
    }
    throwIfFatal(fatalError)

    // Phase 1: Pull incremental server review changes via seq cursor without N+1 history reads.
    const REVIEW_CHANGES_LIMIT = 100
    const MAX_REVIEW_CHANGE_PAGES = 500
    let persistedSeq = (await this.repository.getReviewSyncSeq(userId, deviceId)) ?? 0
    let afterSeq = persistedSeq
    let safeAdvanceSeq = persistedSeq
    let blockedAdvance = false
    let changesPullSucceeded = false

    try {
      for (let pageIndex = 0; pageIndex < MAX_REVIEW_CHANGE_PAGES; pageIndex += 1) {
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        const page: LifecycleChangesResponse = await this.api.getLifecycleChanges(
          { afterSeq, limit: REVIEW_CHANGES_LIMIT },
          scope,
        )
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()

        for (const item of page.items ?? []) {
          if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
          const history = item?.history
          const kbId = history?.knowledgeBlockId
          if (!history || typeof kbId !== 'string' || !validateHistory(history, kbId)) {
            if (history && history.protocolVersion !== 2) {
              result.protocolBlocked = true
            }
            blockedAdvance = true
            break
          }
          if (unresolvedCoreIds.has(kbId)) {
            blockedAdvance = true
            result.needsCoreSync = true
            continue
          }
          const kbResource = await this.repository.getKbResource(this.db, userId, kbId)
          if (!kbResource) {
            // Wait for core sync to hydrate the KB before advancing past its review state.
            blockedAdvance = true
            result.needsCoreSync = true
            continue
          }
          const unresolved = await this.repository.getUnresolvedIntents(userId, deviceId, [kbId])
          if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
          const corePayload = JSON.parse(kbResource.payload) as Record<string, unknown>
          const subjectId = typeof corePayload.subjectId === 'string' ? corePayload.subjectId : ''
          if (unresolved.length > 0) {
            if (!kbResource.deleted_at && kbResource.version < history.knowledgeBlockVersion) {
              blockedAdvance = true
              result.needsCoreSync = true
              continue
            }
            // Mark presence instead of head-of-line freezing review_sync_seq while Phase 2 handles this KB.
            await this.repository.markRemotePresenceFlag(userId, deviceId, kbId, subjectId, kbResource.version)
            if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
            if (!blockedAdvance && typeof item.seq === 'number' && Number.isFinite(item.seq)) {
              safeAdvanceSeq = Math.max(safeAdvanceSeq, Math.floor(item.seq))
            }
            continue
          }
          if (kbResource.deleted_at) {
            // Record presence so review state recovers automatically if this deleted KB is restored later.
            await this.repository.markRemotePresenceFlag(userId, deviceId, kbId, subjectId, kbResource.version)
            if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
            if (!blockedAdvance && typeof item.seq === 'number' && Number.isFinite(item.seq)) {
              safeAdvanceSeq = Math.max(safeAdvanceSeq, Math.floor(item.seq))
            }
            continue
          }
          if (kbResource.version < history.knowledgeBlockVersion) {
            blockedAdvance = true
            result.needsCoreSync = true
            continue
          }
          if (subjectId) {
            await ensureSubjectProjection(subjectId)
          }
          let targetHistory = history
          if (kbResource.version > history.knowledgeBlockVersion) {
            const latestHistory = await this.api.getLifecycleHistory({ knowledgeBlockId: kbId }, scope)
            if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
            if (!validateHistory(latestHistory, kbId)) {
              if (latestHistory?.protocolVersion !== 2) {
                result.protocolBlocked = true
                blockedAdvance = true
                break
              }
              blockedAdvance = true
              continue
            }
            targetHistory = latestHistory
          }
          const imported = await this.localReview.importLifecycleHistory(userId, deviceId, kbId, targetHistory)
          if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
          if (!imported) {
            blockedAdvance = true
            continue
          }
          if (!blockedAdvance && typeof item.seq === 'number' && Number.isFinite(item.seq)) {
            safeAdvanceSeq = Math.max(safeAdvanceSeq, Math.floor(item.seq))
          }
        }

        const pageNextSeq = typeof page.nextSeq === 'number' && Number.isFinite(page.nextSeq)
          ? Math.floor(page.nextSeq)
          : afterSeq
        if (!blockedAdvance && !result.protocolBlocked && pageNextSeq > safeAdvanceSeq) {
          safeAdvanceSeq = pageNextSeq
        }
        if (safeAdvanceSeq > persistedSeq) {
          await this.repository.saveReviewSyncSeq(userId, deviceId, safeAdvanceSeq)
          if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
          persistedSeq = safeAdvanceSeq
        }
        if (result.protocolBlocked) break
        if (!page.hasMore || pageNextSeq <= afterSeq) {
          changesPullSucceeded = !page.hasMore
          break
        }
        afterSeq = pageNextSeq
      }
    } catch (error) {
      if (!recordFatalIfNeeded(error)) {
        result.transportError ??= error
        console.warn('[ReviewSyncService] review changes pull deferred', error)
      }
    }
    throwIfFatal(fatalError)

    // Mark active clean KBs with no server review row as historyImported locally (0 extra HTTP calls)
    // and recover any clean KBs flagged with remote presence (e.g., restored deleted KB or cleared conflict).
    const blockedActiveIds = uniqueBlocks
      .filter(block => unresolvedCoreIds.has(block.id))
      .map(block => block.id)
    if (blockedActiveIds.length > 0) {
      const blockedUnresolvedIntents = await this.repository.getUnresolvedIntents(userId, deviceId, blockedActiveIds)
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      if (blockedUnresolvedIntents.length > 0) {
        result.needsCoreSync = true
      }
    }

    const candidateBlockIds = uniqueBlocks
      .filter(block => !unresolvedCoreIds.has(block.id))
      .map(block => block.id)
    const unresolvedAll = candidateBlockIds.length > 0
      ? await this.repository.getUnresolvedIntents(userId, deviceId, candidateBlockIds)
      : []
    if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
    const blocksWithUnresolvedIds = new Set(unresolvedAll.map(intent => intent.knowledgeBlockId))
    const cleanCandidateIds = candidateBlockIds.filter(id => !blocksWithUnresolvedIds.has(id))

    const presenceBlocks = await this.repository.listActiveBlocksNeedingPresenceSync(userId, deviceId, cleanCandidateIds)
    if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
    for (const block of presenceBlocks) {
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      try {
        await ensureSubjectProjection(block.subjectId)
        const latestHistory = await this.api.getLifecycleHistory({ knowledgeBlockId: block.id }, scope)
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        if (!validateHistory(latestHistory, block.id)) {
          if (latestHistory?.protocolVersion !== 2) {
            result.protocolBlocked = true
            break
          }
          continue
        }
        await this.localReview.importLifecycleHistory(userId, deviceId, block.id, latestHistory)
      } catch (error) {
        if (recordFatalIfNeeded(error)) break
        result.transportError ??= error
        console.warn('[ReviewSyncService] presence history recovery deferred', error)
      }
    }
    throwIfFatal(fatalError)

    if (changesPullSucceeded && !blockedAdvance && !result.protocolBlocked) {
      const emptyBlocks = await this.repository.listActiveBlocksWithoutReviewState(userId, deviceId, cleanCandidateIds)
      for (const block of emptyBlocks) {
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        await this.localReview.importLifecycleHistory(userId, deviceId, block.id, {
          knowledgeBlockId: block.id,
          knowledgeBlockVersion: block.version,
          protocolVersion: 2,
          state: null,
          commands: [],
          effectiveReviews: [],
        })
      }
    }

    // Phase 2: Push local outbox intents and recover/surface conflicts only for blocks with unresolved intents.
    const dirtyBlocks = uniqueBlocks.filter(block => !unresolvedCoreIds.has(block.id) && blocksWithUnresolvedIds.has(block.id))
    let nextBlockIndex = 0

    const processBlock = async (block: { id: string; subjectId: string }): Promise<void> => {
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      try {
        await ensureSubjectProjection(block.subjectId)
        if (unresolvedCoreIds.has(block.id)) {
          result.needsCoreSync = true
          return
        }
        const unresolved = await this.repository.getUnresolvedIntents(userId, deviceId, [block.id])
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        if (unresolved.some(intent => intent.status === 'conflict')) {
          const head = unresolved[0]
          if (head.status === 'conflict' && !head.prepared) {
            const recovered = await this.tryRecoverFalseConflict(userId, deviceId, block.id, block.subjectId, head, scope)
            if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
            if (!recovered) {
              result.conflictCount += 1
              return
            }
          } else {
            result.conflictCount += 1
            return
          }
        }
        const pending = await this.repository.getPendingIntents(userId, deviceId, block.id)
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        if (!pending.length) return

        const synced = await this.syncKbQueue(
          userId,
          deviceId,
          block.id,
          block.subjectId,
          pending,
          scope,
          deferOnStaleCoreVersion,
        )
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        result.syncedCommandCount += synced.synced
        result.conflictCount += synced.conflict ? 1 : 0
        result.protocolBlocked ||= synced.protocolBlocked
        result.needsCoreSync ||= synced.needsCoreSync
        if (synced.transportError !== undefined) {
          result.transportError ??= synced.transportError
        }
      } catch (error) {
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        // The normal auth interceptor remains responsible for real 401s.
        if (classifyStatus(error) === 401) throw error
        if (isScopeChangedError(error)) throw error
        result.transportError ??= error
        console.warn('[ReviewSyncService] review reconciliation deferred', error)
      }
    }

    const worker = async (): Promise<void> => {
      while (fatalError === null && isScopeCurrent(scope)) {
        const blockIndex = nextBlockIndex++
        if (blockIndex >= dirtyBlocks.length) return
        try {
          await processBlock(dirtyBlocks[blockIndex])
        } catch (error) {
          if (isScopeChangedError(error) || classifyStatus(error) === 401) fatalError ??= error
          throw error
        }
      }
      if (fatalError === null) fatalError = new SyncScopeChangedError()
    }
    const workerCount = Math.min(REVIEW_SYNC_BLOCK_CONCURRENCY, dirtyBlocks.length)
    // Observe every worker before returning or propagating a fatal error so the
    // surrounding sync cycle cannot release its lifecycle while work continues.
    await Promise.allSettled(Array.from({ length: workerCount }, () => worker()))
    throwIfFatal(fatalError)
    return result
  }

  private async syncKbQueue(
    userId: string,
    deviceId: string,
    kbId: string,
    subjectId: string,
    initialQueue: LocalReviewIntent[],
    scope?: SyncRequestScopeTicket,
    deferOnStaleCoreVersion = false,
  ): Promise<{ synced: number; conflict: boolean; protocolBlocked: boolean; needsCoreSync: boolean; transportError?: unknown }> {
    let synced = 0
    for (const queuedIntent of initialQueue) {
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      const currentQueue = await this.repository.getPendingIntents(userId, deviceId, kbId)
      let intent = currentQueue.find(item => item.clientCommandId === queuedIntent.clientCommandId)
      if (!intent) continue
      const currentState = await this.localReview.getKnowledgeBlockState(userId, deviceId, kbId, subjectId)
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      if (!currentState || currentState.contentHash !== intent.payload.contentHash) {
        // The local service archives intents when it detects a body revision.
        return { synced, conflict: false, protocolBlocked: false, needsCoreSync: false }
      }

      // Every attempted dispatch, including recovery of an already prepared
      // request, is gated by the server's v2 history contract.
      const history = await this.api.getLifecycleHistory({ knowledgeBlockId: kbId }, scope)
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      if (!validateHistory(history, kbId)) {
        return { synced, conflict: false, protocolBlocked: true, needsCoreSync: false }
      }
      if (!intent.prepared) {
        const preparation = await this.prepareIntent(
          userId,
          deviceId,
          kbId,
          subjectId,
          intent,
          history,
          deferOnStaleCoreVersion,
        )
        if (preparation.status === 'deferred') {
          return { synced, conflict: false, protocolBlocked: false, needsCoreSync: preparation.needsCoreSync }
        }
        if (preparation.status === 'conflict') {
          return { synced, conflict: true, protocolBlocked: false, needsCoreSync: preparation.needsCoreSync }
        }
        const refreshed = await this.repository.getPendingIntents(userId, deviceId, kbId)
        intent = refreshed.find(item => item.clientCommandId === queuedIntent.clientCommandId)
        if (!intent || !intent.prepared) {
          return { synced, conflict: false, protocolBlocked: false, needsCoreSync: false }
        }
      }

      let claimed = false
      let claimNeedsCoreSync = false
      await this.repository.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, _currentRecord, kbResource, subjectResource) => {
        const latest = await this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId)
        if (!latest || !latest.prepared || stableJson(latest.payload) !== stableJson(intent.payload)
          || (latest.status !== 'pending' && latest.status !== 'inflight')
          || !kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return false
        if (await this.repository.hasUnresolvedCoreMutation(tx, userId, kbId)) {
          claimNeedsCoreSync = true
          return false
        }
        const corePayload = JSON.parse(kbResource.payload) as Record<string, unknown>
        const actualSubjectId = corePayload.subjectId
        const actualHash = await currentContentHash(corePayload)
        if (kbResource.version < history.knowledgeBlockVersion) {
          claimNeedsCoreSync = true
          return false
        }
        if (actualSubjectId !== subjectId || kbResource.version !== history.knowledgeBlockVersion
          || kbResource.version < Number(intent.payload.knowledgeBlockVersion)
          || !actualHash || actualHash !== intent.payload.contentHash) return false
        await this.repository.updateIntentStatus(tx, userId, deviceId, intent.clientCommandId, 'inflight')
        claimed = true
        return true
      })
      if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
      if (!claimed) {
        return { synced, conflict: false, protocolBlocked: false, needsCoreSync: claimNeedsCoreSync }
      }

      try {
        const response = await this.dispatch(intent, scope)
        if (!isScopeCurrent(scope)) throw new SyncScopeChangedError()
        assertReceipt(response, intent)
        let committed = false
        let conflict = false
        await this.repository.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
          if (!isScopeCurrent(scope)) return
          const latest = await this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId)
          if (!latest || !latest.prepared || latest.status !== 'inflight' || stableJson(latest.payload) !== stableJson(intent.payload)
            || !kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return
          const corePayload = JSON.parse(kbResource.payload) as Record<string, unknown>
          const actualSubjectId = corePayload.subjectId
          const actualHash = await currentContentHash(corePayload)
          if (!actualHash || actualSubjectId !== subjectId
            || kbResource.version !== history.knowledgeBlockVersion
            || actualHash !== intent.payload.contentHash
            || (currentRecord && (currentRecord.subjectId !== subjectId || currentRecord.contentHash !== actualHash))) return

          // Hashing may yield or precede another mutation; re-read the core resource,
          // parent and frozen intent so an intervening edit/tombstone/archive
          // cannot be overwritten by this older receipt.
          const [latestKb, latestSubject, latestIntent] = await Promise.all([
            this.repository.getKbResource(tx, userId, kbId),
            this.repository.getSubjectResource(tx, userId, subjectId),
            this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId),
          ])
          if (!isScopeCurrent(scope) || !latestKb || latestKb.deleted_at || !latestSubject || latestSubject.deleted_at
            || latestKb.version !== kbResource.version || latestKb.payload !== kbResource.payload
            || !latestIntent || latestIntent.status !== 'inflight'
            || stableJson(latestIntent.payload) !== stableJson(intent.payload)) return
          const hasOtherUnresolved = await this.repository.hasOtherUnresolvedIntent(
            tx, userId, deviceId, kbId, intent.clientCommandId,
          )
          const currentVersion = currentRecord?.state?.version ?? 0
          const currentCanonical = Number(currentRecord?.state?.canonicalVersion ?? 0)
          const receiptVersion = response.state.version
          const previousAnchor = currentRecord?.canonicalAnchor ?? null
          const command = acknowledgedCommand(response, intent)
          const intentReviewId = typeof intent.payload.reviewId === 'string' && intent.payload.reviewId
            ? intent.payload.reviewId
            : null
          const supersedes = shouldSupersedeUnresolvedReviews(response.action, intentReviewId)
          const excludeReviewId = response.effectiveReview?.reviewId ?? intentReviewId
          const baseAnchorReviews = supersedes
            ? supersedeUnresolvedEffectiveReviews(previousAnchor?.effectiveReviews ?? [], excludeReviewId)
            : (previousAnchor?.effectiveReviews ?? [])
          const canonicalAnchor: LocalReviewCanonicalAnchor = {
            knowledgeBlockVersion: response.knowledgeBlockVersion,
            subjectId,
            contentHash: String(intent.payload.contentHash),
            state: canonicalState(response.state),
            commands: mergeCommandHistory(previousAnchor?.commands ?? [], command),
            effectiveReviews: mergeEffectiveReview(baseAnchorReviews, response.effectiveReview),
          }
          if (response.knowledgeBlockVersion !== history.knowledgeBlockVersion
            && !sameRemoteAnchor(canonicalAnchor, history, subjectId, actualHash)) {
            await this.repository.updateIntentStatus(tx, userId, deviceId, intent.clientCommandId, 'conflict')
            conflict = true
            return
          }
          const priorAnchorReviewIds = new Set((previousAnchor?.effectiveReviews ?? []).map(item => item.reviewId))
          const baseCurrentReviews = supersedes
            ? supersedeUnresolvedEffectiveReviews(
              currentRecord?.effectiveReviews ?? [],
              excludeReviewId,
              hasOtherUnresolved ? priorAnchorReviewIds : undefined,
            )
            : (currentRecord?.effectiveReviews ?? [])
          const state: LifecycleStateView = {
            ...(currentRecord?.state && (currentVersion > receiptVersion || hasOtherUnresolved)
              ? currentRecord.state
              : response.state),
            knowledgeBlockVersion: kbResource.version,
            canonicalVersion: Math.max(currentCanonical, receiptVersion),
          }
          const record: LocalReviewRecord = {
            knowledgeBlockId: kbId,
            subjectId,
            localRevision: (currentRecord?.localRevision ?? 0) + 1,
            serverKnowledgeBlockVersion: kbResource.version,
            contentHash: String(intent.payload.contentHash),
            state,
            history: mergeCommandHistory(currentRecord?.history ?? [], command),
            effectiveReviews: mergeEffectiveReview(baseCurrentReviews, response.effectiveReview),
            historyImported: true,
            canonicalAnchor,
            isPresenceMarker: false,
            updatedAt: new Date().toISOString(),
          }
          await this.repository.saveReceiptAndAcknowledge(tx, userId, deviceId, record, intent.clientCommandId)
          committed = true
        })
        if (committed) synced += 1
        else return { synced, conflict, protocolBlocked: false, needsCoreSync: false }
      } catch (error) {
        if (!isScopeCurrent(scope) || isScopeChangedError(error)) throw new SyncScopeChangedError()
        const status = classifyStatus(error)
        const errorCode = extractApiErrorInfo(error).code
        if (status === 401) throw error
        if (status === 404 || errorCode === 'RESOURCE_NOT_FOUND' || errorCode === 'RESOURCE_DELETED') {
          return { synced, conflict: false, protocolBlocked: false, needsCoreSync: true }
        }
        const occurredAtMs = typeof intent.payload.occurredAt === 'string'
          ? Date.parse(intent.payload.occurredAt)
          : Number.NaN
        const isFutureClockSkew = Number.isFinite(occurredAtMs) && occurredAtMs > Date.now()
        const isTerminalConflict = status === 409
          || (error instanceof Error && /409|RESOURCE_VERSION_CONFLICT/.test(error.message))
          || ((status === 400 || status === 422) && !isFutureClockSkew)
        if (isTerminalConflict) {
          let conflict = false
          await this.repository.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx) => {
            const latest = await this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId)
            if (!isScopeCurrent(scope) || !latest || latest.status !== 'inflight' || !latest.prepared
              || stableJson(latest.payload) !== stableJson(intent.payload)) return
            const [kbResource, subjectResource] = await Promise.all([
              this.repository.getKbResource(tx, userId, kbId),
              this.repository.getSubjectResource(tx, userId, subjectId),
            ])
            if (!kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return
            const corePayload = JSON.parse(kbResource.payload) as Record<string, unknown>
            const actualSubjectId = corePayload.subjectId
            const actualHash = await currentContentHash(corePayload)
            if (actualSubjectId !== subjectId || !actualHash
              || kbResource.version !== history.knowledgeBlockVersion
              || actualHash !== intent.payload.contentHash) return
            const [latestKb, latestSubject, latestIntent] = await Promise.all([
              this.repository.getKbResource(tx, userId, kbId),
              this.repository.getSubjectResource(tx, userId, subjectId),
              this.repository.getIntent(tx, userId, deviceId, intent.clientCommandId),
            ])
            if (!isScopeCurrent(scope) || !latestKb || latestKb.deleted_at || !latestSubject || latestSubject.deleted_at
              || latestKb.version !== kbResource.version || latestKb.payload !== kbResource.payload
              || !latestIntent || latestIntent.status !== 'inflight'
              || stableJson(latestIntent.payload) !== stableJson(intent.payload)) return
            await this.repository.updateIntentStatus(tx, userId, deviceId, intent.clientCommandId, 'conflict')
            conflict = true
          })
          return { synced, conflict, protocolBlocked: false, needsCoreSync: false }
        }
        // Network/5xx/unknown outcomes remain INFLIGHT with the same immutable
        // request, so a retry can recover an acknowledgement lost in transit.
        return { synced, conflict: false, protocolBlocked: false, needsCoreSync: false, transportError: error }
      }
    }
    return { synced, conflict: false, protocolBlocked: false, needsCoreSync: false }
  }

  private async dispatch(intent: LocalReviewIntent, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse> {
    const base = toLifecycleCommandBase(intent.payload)
    const reviewId = typeof intent.payload.reviewId === 'string' && intent.payload.reviewId
      ? intent.payload.reviewId
      : undefined
    if (intent.action === 'LEARNING_COMPLETED') {
      const request: LearningCompletionRequest = reviewId ? { ...base, reviewId } : base
      return this.api.completeLearning(request, scope)
    }
    if (intent.action === 'LEARNING_REOPENED') {
      const request: LearningReopenRequest = reviewId ? { ...base, reviewId } : base
      return this.api.reopenLearning(request, scope)
    }
    if (!reviewId) throw new Error('REVIEW_ID_MISSING')
    if (intent.action === 'REVIEW_SELECTED') {
      const durationSeconds = typeof intent.payload.durationSeconds === 'number'
        ? intent.payload.durationSeconds
        : undefined
      const request: ReviewAttemptRequest = {
        ...base,
        reviewId,
        rating: parseLifecycleRating(intent.payload.rating),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      }
      return this.api.selectReview(request, scope)
    }
    if (intent.action === 'REVIEW_CONFIRMED') return this.api.confirmReview(reviewId, base, scope)
    if (intent.action === 'REVIEW_CORRECTED') return this.api.correctReview(reviewId, base, scope)
    throw new Error('REVIEW_ACTION_UNSUPPORTED')
  }
}
