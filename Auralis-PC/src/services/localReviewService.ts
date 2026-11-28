import {
  ReviewRepository,
  parseLocalReviewIntentRow,
  type LocalReviewCanonicalAnchor,
  type LocalReviewRecord,
  type LocalReviewIntent,
  type LocalReviewStateSummary,
} from './reviewRepository'
import { ReviewLifecycleEngine, type ReviewSchedulingBaseline } from './reviewLifecycleEngine'
import { ApiProblemError } from '../api/httpError'
import type { LocalReviewIntentRow, LocalSqlDatabase } from './localSchema'
import type { LocalRepository } from './localRepository'
import type {
  LifecycleAction,
  LifecycleRating,
  LifecycleStateView,
  LifecycleCommandResponse,
  CursorPageReviewStateView,
  LifecycleHistoryCommandView,
  LifecycleHistoryResponse,
} from '@/api/useReviewApi'

function localReviewConflict(): ApiProblemError {
  return new ApiProblemError({
    title: 'Review state changed',
    status: 409,
    detail: '409 RESOURCE_VERSION_CONFLICT',
    code: 'RESOURCE_VERSION_CONFLICT',
  })
}

function safeJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try { return JSON.parse(value) as T } catch { return fallback }
}

function subjectIdOf(payload: Record<string, unknown>): string | null {
  const value = payload.subject_id ?? payload.subjectId
  return typeof value === 'string' && value ? value : null
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

function sha256Fallback(bytes: Uint8Array): string {
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80

  const bitLength = bytes.length * 8
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLength / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLength >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(word => word.toString(16).padStart(8, '0'))
    .join('')
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  if (globalThis.crypto?.subtle && typeof globalThis.crypto.subtle.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  }
  return sha256Fallback(bytes)
}

export async function computeKnowledgeBlockContentHash(payload: Record<string, unknown>): Promise<string | null> {
  if (typeof payload.content === 'string') return sha256(payload.content)
  const value = payload.content_hash ?? payload.contentHash
  if (typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)) return value.toLowerCase()
  return null
}

function canonicalVersion(state: LifecycleStateView | null): number {
  if (!state) return 0
  const value = (state as LifecycleStateView & { canonicalVersion?: unknown }).canonicalVersion
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : state.version
}

function canonicalState(state: LifecycleStateView | null): LifecycleStateView | null {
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
  } = state as LifecycleStateView & Record<string, unknown>
  return JSON.parse(JSON.stringify(serverState)) as LifecycleStateView
}

function anchorFromHistory(
  history: LifecycleHistoryResponse,
  subjectId: string,
  contentHash: string,
): LocalReviewCanonicalAnchor | null {
  return {
    knowledgeBlockVersion: history.knowledgeBlockVersion,
    subjectId,
    contentHash,
    state: canonicalState(history.state),
    commands: JSON.parse(JSON.stringify(history.commands)),
    effectiveReviews: JSON.parse(JSON.stringify(history.effectiveReviews)),
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function makeUnlearnedState(kbId: string, kbVersion: number, contentHash: string, now: string): LifecycleStateView {
  return {
    knowledgeBlockId: kbId,
    dueAt: now,
    version: 0,
    knowledgeBlockVersion: kbVersion,
    needsLearning: true,
    mastered: false,
    stableSuccessCount: 0,
    nextReviewStage: null,
    lastPracticeAt: null,
    lastReviewId: null,
    pendingReviewId: null,
    contentHash,
  }
}

function stateForChangedContent(state: LifecycleStateView, kbVersion: number, hash: string): LifecycleStateView {
  return {
    ...state,
    // The server owns @Version. Local content invalidation is only a schedule
    // projection; sync later binds an unprepared command to the actual version.
    version: canonicalVersion(state),
    knowledgeBlockVersion: kbVersion,
    needsLearning: true,
    mastered: false,
    stableSuccessCount: 0,
    nextReviewStage: 'EARLY_RECALL',
    lastReviewId: null,
    pendingReviewId: null,
    contentHash: hash,
  }
}

export interface SubjectDueSummaryCounts {
  dueCount: number
  pendingLearningCount: number
}

export class LocalReviewService {
  private readonly db: LocalSqlDatabase | 'localstorage'
  private readonly repo: ReviewRepository
  private readonly localRepository?: LocalRepository

  constructor(db: LocalSqlDatabase | 'localstorage', localRepository?: LocalRepository) {
    this.db = db
    this.localRepository = localRepository
    this.repo = new ReviewRepository(db, localRepository)
  }

  async listSyncBlocks(userId: string): Promise<Array<{ id: string; subjectId: string }>> {
    if (!this.localRepository) return []
    const [blocks, subjects] = await Promise.all([
      this.localRepository.list<Record<string, unknown>>('KNOWLEDGE_BLOCK', { includeDeleted: false }),
      this.localRepository.list<Record<string, unknown>>('SUBJECT', { includeDeleted: false }),
    ])
    const activeSubjects = new Set(subjects.filter(row => row.userId === userId && !row.deletedAt).map(row => row.id))
    return blocks.flatMap(row => {
      const subjectId = subjectIdOf(row.value)
      return row.userId === userId && !row.deletedAt && subjectId && activeSubjects.has(subjectId)
        ? [{ id: row.id, subjectId }]
        : []
    })
  }

  private async listSubjectBlocks(userId: string, subjectId: string): Promise<Array<{ id: string; version: number; deleted_at: string | null; payload: string; syncStatus?: string }>> {
    if (this.db === 'localstorage' && this.localRepository) {
      const subject = await this.localRepository.read('SUBJECT', subjectId)
      if (!subject || subject.userId !== userId || subject.deletedAt) return []
      const rows = await this.localRepository.list<Record<string, unknown>>('KNOWLEDGE_BLOCK', { includeDeleted: true })
      return rows.flatMap(row => {
        const payload = row.value
        if (row.userId !== userId || !payload || subjectIdOf(payload) !== subjectId) return []
        return [{ id: row.id, version: row.version, deleted_at: row.deletedAt, payload: JSON.stringify(payload), syncStatus: row.syncStatus }]
      })
    }
    if (this.db === 'localstorage') {
      return []
    }
    const subjectRows = await this.db.select<any>(
      `SELECT deleted_at FROM local_resource_records WHERE user_id = ? AND resource_type = 'SUBJECT' AND resource_id = ?`,
      [userId, subjectId],
    )
    if (!subjectRows.length || subjectRows[0].deleted_at) return []
    const rows = await this.db.select<any>(
      `SELECT resource_id AS id, version, deleted_at, payload, sync_status AS syncStatus FROM local_resource_records
       WHERE user_id = ? AND resource_type = 'KNOWLEDGE_BLOCK' AND deleted_at IS NULL`,
      [userId],
    )
    return rows.filter(row => subjectIdOf(safeJson<Record<string, unknown>>(row.payload, {})) === subjectId)
  }

  private async readKnowledgeBlock(userId: string, kbId: string): Promise<{
    id: string; version: number; deleted_at: string | null; payload: string; subjectId: string; syncStatus: string;
  } | null> {
    if (!this.localRepository) return null
    const block = await this.localRepository.read<Record<string, unknown>>('KNOWLEDGE_BLOCK', kbId)
    if (!block || block.userId !== userId || block.deletedAt) return null
    const subjectId = subjectIdOf(block.value)
    if (!subjectId) return null
    const subject = await this.localRepository.read<Record<string, unknown>>('SUBJECT', subjectId)
    if (!subject || subject.userId !== userId || subject.deletedAt) return null
    return {
      id: kbId,
      version: block.version,
      deleted_at: block.deletedAt,
      payload: JSON.stringify(block.value),
      subjectId,
      syncStatus: block.syncStatus,
    }
  }

  private async invalidateChangedContent(
    userId: string,
    deviceId: string,
    kbId: string,
    expectedHash: string,
  ): Promise<LocalReviewRecord | null> {
    return this.repo.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      if (!currentRecord || !kbResource || kbResource.deleted_at || (subjectResource && subjectResource.deleted_at)) return currentRecord
      const payload = safeJson<Record<string, unknown>>(kbResource.payload, {})
      const observedHash = await computeKnowledgeBlockContentHash(payload)
      const latestSubjectId = subjectIdOf(payload)
      if (!latestSubjectId) return currentRecord
      const subjectChanged = !!latestSubjectId && currentRecord.subjectId !== latestSubjectId
      if (!observedHash || (observedHash === currentRecord.contentHash && !subjectChanged)) return currentRecord
      const [reread, rereadSubject] = await Promise.all([
        this.repo.getKbResource(tx, userId, kbId),
        latestSubjectId ? this.repo.getSubjectResource(tx, userId, latestSubjectId) : Promise.resolve(null),
      ])
      if (!reread || reread.deleted_at || reread.version !== kbResource.version
        || reread.payload !== kbResource.payload || !rereadSubject || rereadSubject.deleted_at) {
        throw localReviewConflict()
      }
      if (observedHash !== expectedHash) return currentRecord
      const effectiveReviews = currentRecord.effectiveReviews.map(review => review.resolution === null
        ? { ...review, resolution: 'SUPERSEDED' as const }
        : review)
      if (subjectChanged && latestSubjectId && observedHash === currentRecord.contentHash) {
        // A pure parent move changes scope and KB revision, but unchanged body
        // content keeps its schedule and mastery. Old-scope commands remain
        // visible as explicit conflicts instead of becoming orphaned.
        const state = currentRecord.state
          ? { ...currentRecord.state, knowledgeBlockVersion: reread.version, lastReviewId: null, pendingReviewId: null }
          : null
        const movedRecord: LocalReviewRecord = {
          ...currentRecord,
          subjectId: latestSubjectId,
          localRevision: currentRecord.localRevision + 1,
          serverKnowledgeBlockVersion: reread.version,
          contentHash: observedHash,
          state,
          effectiveReviews,
          updatedAt: new Date().toISOString(),
        }
        await this.repo.saveSubjectMoveCommit(tx, userId, deviceId, kbId, movedRecord)
        return movedRecord
      }
      const state = currentRecord.canonicalAnchor?.state
        ? stateForChangedContent(currentRecord.canonicalAnchor.state, reread.version, observedHash)
        : null
      const record: LocalReviewRecord = {
        ...currentRecord,
        subjectId: latestSubjectId,
        localRevision: currentRecord.localRevision + 1,
        serverKnowledgeBlockVersion: reread.version,
        contentHash: observedHash,
        state,
        effectiveReviews,
        updatedAt: new Date().toISOString(),
      }
      await this.repo.saveInvalidationCommit(tx, userId, deviceId, kbId, record)
      return record
    })
  }

  private async projectStateForBlock(
    userId: string,
    deviceId: string,
    row: { id: string; version: number; deleted_at: string | null; payload: string; syncStatus?: string },
    knownLocalCreate = false,
    preloadedRecord?: { record: LocalReviewRecord | null },
  ): Promise<LifecycleStateView | null> {
    if (row.deleted_at) return null
    const payload = safeJson<Record<string, unknown>>(row.payload, {})
    const hash = await computeKnowledgeBlockContentHash(payload)
    const blockSubjectId = subjectIdOf(payload)
    const existing = preloadedRecord !== undefined
      ? preloadedRecord.record
      : await this.repo.getReviewRecord(userId, deviceId, row.id)
    // Skip opening an atomic write transaction when the stored record already
    // matches the current body hash and subject scope.
    const needsInvalidation = Boolean(
      existing && hash && blockSubjectId && (existing.contentHash !== hash || existing.subjectId !== blockSubjectId),
    )
    const record = needsInvalidation && hash
      ? await this.invalidateChangedContent(userId, deviceId, row.id, hash)
      : existing
    const state = record?.state
      ? { ...record.state }
      : makeUnlearnedState(row.id, row.version, hash ?? '', new Date().toISOString())
    if (hash && state.contentHash === hash && record?.subjectId === subjectIdOf(payload)) {
      state.knowledgeBlockVersion = row.version
    }
    if (!hash) {
      state.needsLearning = true
      state.mastered = false
      state.stableSuccessCount = 0
      state.nextReviewStage = null
      state.pendingReviewId = null
      state.lastReviewId = null
      state.contentHash = null
      state.knowledgeBlockVersion = row.version
    }
    if (state.contentHash !== hash) {
      state.needsLearning = true
      state.mastered = false
      state.stableSuccessCount = 0
      state.nextReviewStage = null
      state.pendingReviewId = null
      state.lastReviewId = null
      state.knowledgeBlockVersion = row.version
      state.contentHash = hash
    }
    const pending = state.pendingReviewId
      ? record?.effectiveReviews.find(item => item.reviewId === state.pendingReviewId)
      : null
    Object.assign(state, {
      pendingReviewRating: pending?.selectedRating ?? null,
      pendingReviewSelectedAt: pending?.selectedAt ?? null,
      pendingReviewBaseline: pending?.schedulingBaseline ?? null,
      historyImported: record?.historyImported === true,
      persistedStatePresent: record?.state !== null && record?.state !== undefined,
      statePresenceKnown: (record?.state !== null && record?.state !== undefined)
        || record?.historyImported === true || knownLocalCreate,
    })
    return state
  }

  async getKnowledgeBlockState(userId: string, deviceId: string, kbId: string, expectedSubjectId?: string): Promise<LifecycleStateView | null> {
    const row = await this.readKnowledgeBlock(userId, kbId)
    if (row && expectedSubjectId && row.subjectId !== expectedSubjectId) return null
    if (!row) return null
    const localCreates = this.localRepository
      ? await this.localRepository.listUnresolved('KNOWLEDGE_BLOCK')
      : []
    const knownLocalCreate = localCreates.some(mutation => mutation.resourceId === kbId && mutation.mutationType === 'CREATE')
    return this.projectStateForBlock(userId, deviceId, row, knownLocalCreate)
  }

  async getSubjectStates(userId: string, deviceId: string, subjectId: string): Promise<CursorPageReviewStateView> {
    const activeBlocks = await this.listSubjectBlocks(userId, subjectId)
    const nonDeletedBlocks = activeBlocks.filter((row) => !row.deleted_at)
    const [unresolvedCore, existingRecords] = await Promise.all([
      this.localRepository
        ? this.localRepository.listUnresolved('KNOWLEDGE_BLOCK')
        : Promise.resolve([]),
      this.repo.getReviewRecordsByBlockIds(userId, deviceId, nonDeletedBlocks.map((row) => row.id)),
    ])
    const localCreates = new Set(unresolvedCore.filter(mutation => mutation.mutationType === 'CREATE').map(mutation => mutation.resourceId))
    const items: LifecycleStateView[] = []
    for (const row of nonDeletedBlocks) {
      const state = await this.projectStateForBlock(
        userId,
        deviceId,
        row,
        localCreates.has(row.id),
        { record: existingRecords.get(row.id) ?? null },
      )
      if (state) items.push(state)
    }
    return { items, nextCursor: undefined, hasMore: false }
  }

  async getAllSubjectsDueSummary(
    userId: string,
    deviceId: string,
    nowMs = Date.now(),
  ): Promise<Record<string, SubjectDueSummaryCounts>> {
    const activeSubjectIds = new Set<string>()
    const activeBlocks: Array<{ id: string; payload: Record<string, unknown> }> = []
    let summaries: Map<string, LocalReviewStateSummary>

    if (this.db === 'localstorage') {
      if (!this.localRepository) return {}
      const [subjects, blocks, loadedSummaries] = await Promise.all([
        this.localRepository.list<Record<string, unknown>>('SUBJECT', { includeDeleted: false }),
        this.localRepository.list<Record<string, unknown>>('KNOWLEDGE_BLOCK', { includeDeleted: false }),
        this.repo.getAllReviewStateSummaries(userId, deviceId),
      ])
      summaries = loadedSummaries
      for (const row of subjects) {
        if (row.userId === userId && !row.deletedAt) activeSubjectIds.add(row.id)
      }
      for (const row of blocks) {
        if (row.userId === userId && !row.deletedAt && row.value) {
          activeBlocks.push({ id: row.id, payload: row.value })
        }
      }
    } else {
      type ResourceSummaryRow = { resource_type: string; resource_id: string; payload: string | null }
      const [resourceRows, loadedSummaries] = await Promise.all([
        this.db.select<ResourceSummaryRow>(
          `SELECT resource_type, resource_id,
             CASE WHEN resource_type = 'KNOWLEDGE_BLOCK' THEN payload ELSE NULL END AS payload
           FROM local_resource_records
           WHERE user_id = ? AND resource_type IN ('SUBJECT', 'KNOWLEDGE_BLOCK') AND deleted_at IS NULL`,
          [userId],
        ),
        this.repo.getAllReviewStateSummaries(userId, deviceId),
      ])
      summaries = loadedSummaries
      for (const row of resourceRows) {
        if (row.resource_type === 'SUBJECT') {
          activeSubjectIds.add(row.resource_id)
        } else if (row.resource_type === 'KNOWLEDGE_BLOCK') {
          activeBlocks.push({
            id: row.resource_id,
            payload: safeJson<Record<string, unknown>>(row.payload, {}),
          })
        }
      }
    }

    const countsBySubject: Record<string, SubjectDueSummaryCounts> = {}
    const ensureSubject = (subjectId: string): SubjectDueSummaryCounts => {
      let counts = countsBySubject[subjectId]
      if (!counts) {
        counts = { dueCount: 0, pendingLearningCount: 0 }
        countsBySubject[subjectId] = counts
      }
      return counts
    }

    for (const block of activeBlocks) {
      const subjectId = subjectIdOf(block.payload)
      if (!subjectId || !activeSubjectIds.has(subjectId)) continue

      const summary = summaries.get(block.id)
      // Unlearned blocks never need a SHA-256 content-hash calculation.
      if (!summary || !summary.state || summary.state.needsLearning) {
        ensureSubject(subjectId).pendingLearningCount += 1
        continue
      }

      const hash = await computeKnowledgeBlockContentHash(block.payload)
      if (!hash || summary.state.contentHash !== hash) {
        ensureSubject(subjectId).pendingLearningCount += 1
        continue
      }
      if (summary.state.mastered) continue

      const hasPendingSelection = summary.subjectId === subjectId && summary.hasValidPendingSelection
      const dueAtMs = Date.parse(summary.state.dueAt ?? '')
      if (hasPendingSelection || (Number.isFinite(dueAtMs) && dueAtMs <= nowMs)) {
        ensureSubject(subjectId).dueCount += 1
      }
    }
    return countsBySubject
  }

  async getLifecycleHistory(userId: string, deviceId: string, kbId: string): Promise<LifecycleHistoryResponse> {
    const record = await this.repo.getReviewRecord(userId, deviceId, kbId)
    const kbResource = await this.repo.getKbResource(this.db, userId, kbId)
    return {
      knowledgeBlockId: kbId,
      knowledgeBlockVersion: kbResource?.version ?? 0,
      protocolVersion: 2,
      state: record?.state ?? null,
      commands: record?.history ?? [],
      effectiveReviews: record?.effectiveReviews ?? [],
    }
  }

  async importLifecycleHistory(
    userId: string,
    deviceId: string,
    kbId: string,
    history: LifecycleHistoryResponse,
  ): Promise<boolean> {
    if (history.protocolVersion !== 2 || history.knowledgeBlockId !== kbId) return false
    return this.repo.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      if (!kbResource || kbResource.deleted_at || (subjectResource && subjectResource.deleted_at)) return false
      const pendingRows = await this.pendingRows(tx, userId, deviceId, kbId)
      if (pendingRows.length) return false
      if (currentRecord?.state && currentRecord.state.version > (history.state?.version ?? 0)) return false
      const payload = safeJson<Record<string, unknown>>(kbResource.payload, {})
      const hash = await computeKnowledgeBlockContentHash(payload)
      if (!hash) return false
      const subjectId = subjectIdOf(payload)
      const [reread, rereadSubject] = await Promise.all([
        this.repo.getKbResource(tx, userId, kbId),
        subjectId ? this.repo.getSubjectResource(tx, userId, subjectId) : Promise.resolve(null),
      ])
      if (!reread || reread.deleted_at || reread.version !== kbResource.version || reread.payload !== kbResource.payload
        || !rereadSubject || rereadSubject.deleted_at || history.knowledgeBlockVersion !== reread.version) return false
      const state = history.state
        ? { ...history.state, canonicalVersion: history.state.version }
        : null
      if (state && state.contentHash !== hash) return false
      const record: LocalReviewRecord = {
        knowledgeBlockId: kbId,
        subjectId: subjectId ?? '',
        localRevision: (currentRecord?.localRevision ?? 0) + 1,
        serverKnowledgeBlockVersion: kbResource.version,
        contentHash: hash,
        state,
        history: history.commands,
        effectiveReviews: history.effectiveReviews,
        historyImported: true,
        canonicalAnchor: anchorFromHistory(history, subjectId ?? '', hash),
        isPresenceMarker: false,
        updatedAt: new Date().toISOString(),
      }
      await this.repo.saveReviewRecord(tx, userId, deviceId, record)
      return true
    })
  }

  async adoptCloudHistory(
    userId: string,
    deviceId: string,
    kbId: string,
    history: LifecycleHistoryResponse,
  ): Promise<boolean> {
    if (history.protocolVersion !== 2 || history.knowledgeBlockId !== kbId) return false
    return this.repo.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      if (!kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) return false
      const payload = safeJson<Record<string, unknown>>(kbResource.payload, {})
      const hash = await computeKnowledgeBlockContentHash(payload)
      const subjectId = subjectIdOf(payload)
      const [reread, rereadSubject] = await Promise.all([
        this.repo.getKbResource(tx, userId, kbId),
        subjectId ? this.repo.getSubjectResource(tx, userId, subjectId) : Promise.resolve(null),
      ])
      if (!hash || !reread || reread.deleted_at || reread.version !== kbResource.version || reread.payload !== kbResource.payload
        || !rereadSubject || rereadSubject.deleted_at || history.knowledgeBlockVersion !== reread.version
        || (history.state && history.state.contentHash !== hash)) return false
      const state = history.state ? { ...history.state, canonicalVersion: history.state.version } : null
      const record: LocalReviewRecord = {
        knowledgeBlockId: kbId,
        subjectId: subjectId ?? currentRecord?.subjectId ?? '',
        localRevision: (currentRecord?.localRevision ?? 0) + 1,
        serverKnowledgeBlockVersion: kbResource.version,
        contentHash: hash,
        state,
        history: history.commands,
        effectiveReviews: history.effectiveReviews,
        historyImported: true,
        canonicalAnchor: anchorFromHistory(history, subjectId ?? currentRecord?.subjectId ?? '', hash),
        isPresenceMarker: false,
        updatedAt: new Date().toISOString(),
      }
      const acceptedCommandIds = new Set(history.commands.map(command => command.clientCommandId))
      await this.repo.saveCloudAdoption(tx, userId, deviceId, kbId, record, acceptedCommandIds)
      return true
    })
  }

  async getSubjectConflicts(userId: string, deviceId: string, subjectId: string): Promise<string[]> {
    const blocks = (await this.listSyncBlocks(userId)).filter(block => block.subjectId === subjectId)
    const unresolved = await this.repo.getUnresolvedIntents(userId, deviceId, blocks.map(block => block.id))
    return [...new Set(unresolved.filter(intent => intent.status === 'conflict').map(intent => intent.knowledgeBlockId))]
  }

  private async pendingRows(tx: LocalSqlDatabase | 'localstorage', userId: string, deviceId: string, kbId: string): Promise<LocalReviewIntent[]> {
    if (tx === 'localstorage') return this.repo.getPendingIntents(userId, deviceId, kbId)
    const rows = await tx.select<LocalReviewIntentRow>(
      `SELECT * FROM local_review_intents WHERE user_id = ? AND device_id = ? AND knowledge_block_id = ?
       AND status IN ('pending', 'inflight', 'error') ORDER BY created_at ASC, client_command_id ASC`,
      [userId, deviceId, kbId],
    )
    return rows.map(parseLocalReviewIntentRow)
  }

  async executeCommand(
    userId: string,
    deviceId: string,
    kbId: string,
    clientCommandId: string,
    action: LifecycleAction,
    rating: LifecycleRating | null,
    occurredAt: string,
    baseVersion: number,
    contentHash: string,
    requestPayload: Record<string, unknown>,
    expectedSubjectId?: string,
  ): Promise<LifecycleCommandResponse> {
    if (requestPayload.clientCommandId !== clientCommandId || requestPayload.occurredAt !== occurredAt
      || typeof requestPayload.expectedStateAbsent !== 'boolean') {
      throw new Error('复习操作缺少不可变的时间或初始状态凭据。')
    }
    return this.repo.executeAtomicReviewCommit(userId, deviceId, kbId, async (tx, currentRecord, kbResource, subjectResource) => {
      if (!kbResource || kbResource.deleted_at || !subjectResource || subjectResource.deleted_at) throw new Error('404 RESOURCE_NOT_FOUND')
      const payload = safeJson<Record<string, unknown>>(kbResource.payload, {})
      const subjectId = subjectIdOf(payload)
      if (!subjectId) throw new Error('404 RESOURCE_NOT_FOUND')
      if (expectedSubjectId && subjectId !== expectedSubjectId) throw localReviewConflict()
      const hash = await computeKnowledgeBlockContentHash(payload)
      if (!hash) throw localReviewConflict()
      const [reread, rereadSubject] = await Promise.all([
        this.repo.getKbResource(tx, userId, kbId),
        this.repo.getSubjectResource(tx, userId, subjectId),
      ])
      if (!reread || reread.deleted_at || reread.version !== kbResource.version || reread.payload !== kbResource.payload
        || reread.version !== requestPayload.knowledgeBlockVersion
        || !rereadSubject || rereadSubject.deleted_at
        || hash !== contentHash) throw localReviewConflict()

      const currentState = currentRecord?.state ?? null
      if ((currentState?.version ?? 0) !== baseVersion
        || requestPayload.expectedStateAbsent !== !currentState) throw localReviewConflict()
      const existingReview = requestPayload.reviewId
        ? currentRecord?.effectiveReviews.find(item => item.reviewId === requestPayload.reviewId) ?? null
        : null
      const before = existingReview?.schedulingBaseline ?? null
      const selectedRating = existingReview?.selectedRating ?? (action === 'REVIEW_SELECTED' ? rating : null)
      if ((action === 'REVIEW_CONFIRMED' || action === 'REVIEW_CORRECTED') && !existingReview) {
        throw localReviewConflict()
      }
      const response = ReviewLifecycleEngine.processCommand(
        currentState,
        kbId,
        action,
        rating,
        occurredAt,
        clientCommandId,
        baseVersion,
        reread.version,
        hash,
        {
          reviewId: typeof requestPayload.reviewId === 'string' ? requestPayload.reviewId : undefined,
          selectedRating,
          selectedAt: existingReview?.selectedAt,
          schedulingBaseline: before as ReviewSchedulingBaseline | null,
          previousEffectiveReview: existingReview,
        },
      )

      const nextCommands = [...(currentRecord?.history ?? []), {
        commandId: response.commandId,
        clientCommandId,
        action,
        occurredAt,
        reviewId: response.effectiveReview?.reviewId ?? (typeof requestPayload.reviewId === 'string' ? requestPayload.reviewId : null),
        rating: action === 'REVIEW_CORRECTED' ? 'AGAIN'
          : action === 'REVIEW_SELECTED' || action === 'REVIEW_CONFIRMED' ? selectedRating : null,
        durationSeconds: typeof requestPayload.durationSeconds === 'number' ? requestPayload.durationSeconds : null,
        baseVersion,
        knowledgeBlockVersion: response.knowledgeBlockVersion,
      } as LifecycleHistoryCommandView]
      const nextEffective = [...(currentRecord?.effectiveReviews ?? [])]
      if (response.effectiveReview) {
        const index = nextEffective.findIndex(item => item.reviewId === response.effectiveReview!.reviewId)
        if (index >= 0) nextEffective[index] = response.effectiveReview
        else nextEffective.push(response.effectiveReview)
      }
      const stateWithCanonical = {
        ...response.state,
        canonicalVersion: canonicalVersion(currentState),
        persistedStatePresent: true,
        statePresenceKnown: true,
      } as LifecycleStateView
      const localResponse = { ...response, state: stateWithCanonical }
      const previousReviewIntents = await this.pendingRows(tx, userId, deviceId, kbId)
      const previousTimes = [currentRecord?.updatedAt, ...previousReviewIntents.map(item => item.createdAt)]
        .map(value => value ? Date.parse(value) : Number.NaN)
        .filter(Number.isFinite)
      const lastLocalTime = previousTimes.length ? Math.max(...previousTimes) : 0
      // Persist a monotonic per-KB creation order. Multiple actions can share
      // occurredAt and the same server baseVersion, so neither is a queue key.
      const committedAt = new Date(Math.max(Date.now(), lastLocalTime + 1)).toISOString()
      const unresolvedCoreMutationType = await this.repo.getUnresolvedCoreMutationType(tx, userId, kbId)
      const anchor = currentRecord?.canonicalAnchor ?? null
      const allowContentInvalidation = action === 'LEARNING_COMPLETED'
        && typeof requestPayload.reviewId !== 'string'
        && previousReviewIntents.length === 0
        && !!anchor
        && anchor.subjectId === subjectId
        && anchor.contentHash !== hash
      const record: LocalReviewRecord = {
        knowledgeBlockId: kbId,
        subjectId,
        localRevision: (currentRecord?.localRevision ?? 0) + 1,
        serverKnowledgeBlockVersion: reread.version,
        contentHash: hash,
        state: stateWithCanonical,
        history: nextCommands,
        effectiveReviews: nextEffective,
        historyImported: currentRecord?.historyImported ?? false,
        canonicalAnchor: anchor,
        isPresenceMarker: false,
        updatedAt: committedAt,
      }
      const intent: LocalReviewIntent = {
        clientCommandId,
        userId,
        deviceId,
        knowledgeBlockId: kbId,
        action,
        occurredAt,
        payload: { ...requestPayload },
        status: 'pending',
        createdAt: committedAt,
        prepared: false,
        preparation: {
          anchorFingerprint: anchor ? stableJson(anchor) : null,
          anchorSubjectId: anchor?.subjectId ?? null,
          anchorContentHash: anchor?.contentHash ?? null,
          anchorCommandIds: anchor?.commands.map(command => command.clientCommandId) ?? [],
          predecessorClientCommandIds: previousReviewIntents.map(item => item.clientCommandId),
          knownLocalCreate: unresolvedCoreMutationType === 'CREATE',
          allowContentInvalidation,
          sequence: record.localRevision,
        },
      }
      await this.repo.saveReviewCommit(tx, userId, deviceId, record, intent)
      return localResponse
    })
  }
}
