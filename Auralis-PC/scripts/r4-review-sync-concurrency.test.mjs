import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const storageValues = new Map()
const testStorage = {
  getItem: (key) => storageValues.get(String(key)) ?? null,
  setItem: (key, value) => storageValues.set(String(key), String(value)),
  removeItem: (key) => storageValues.delete(String(key)),
  key: (index) => [...storageValues.keys()][index] ?? null,
  get length() { return storageValues.size },
}
globalThis.localStorage = testStorage
globalThis.window = {
  localStorage: testStorage,
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() { return true },
}

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    return nextResolve(new URL(specifier.slice(2) + '.ts', '${srcRootUrl}').href, context)
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\\.(?:ts|js|mjs)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

function createRepository(blocks, subjectIds, userId) {
  const resources = new Map([
    ...[...subjectIds].map(id => [`SUBJECT\u0000${id}`, {
      id, userId, version: 1, deletedAt: null, value: { id, name: id },
    }]),
    ...blocks.map(block => [`KNOWLEDGE_BLOCK\u0000${block.id}`, {
      id: block.id,
      userId,
      version: 1,
      deletedAt: null,
      value: { id: block.id, subjectId: block.subjectId, content: `body:${block.id}`, title: block.id },
    }]),
  ])
  return {
    async list(resourceType) {
      if (resourceType === 'SUBJECT') {
        return [...subjectIds].map(id => resources.get(`SUBJECT\u0000${id}`))
      }
      return blocks.map(block => resources.get(`KNOWLEDGE_BLOCK\u0000${block.id}`))
    },
    async read(resourceType, resourceId) { return resources.get(`${resourceType}\u0000${resourceId}`) ?? null },
    async listUnresolved() { return [] },
  }
}

async function seedBlocksWithPendingIntents(sql, userId, deviceId, blocks, subjectIds) {
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { LocalReviewService } = await import('../src/services/localReviewService.ts')
  const repository = createLocalRepository(userId, deviceId, { sql, schemaReady: Promise.resolve() })
  for (const subjectId of subjectIds) {
    await repository.upsert('SUBJECT', subjectId, { id: subjectId, name: subjectId }, { version: 1, syncStatus: 'synced' })
  }
  const localReview = new LocalReviewService(sql, repository)
  for (const block of blocks) {
    const content = `body:${block.id}`
    const contentHash = Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(content),
    )), (value) => value.toString(16).padStart(2, '0')).join('')
    await repository.upsert('KNOWLEDGE_BLOCK', block.id, {
      id: block.id, subjectId: block.subjectId, title: block.id, content,
    }, { version: 1, syncStatus: 'synced' })
    await localReview.executeCommand(
      userId, deviceId, block.id, `cmd-${block.id}`, 'LEARNING_COMPLETED', null,
      '2026-10-08T10:00:00.000Z', 0, contentHash, {
        clientCommandId: `cmd-${block.id}`,
        knowledgeBlockId: block.id,
        knowledgeBlockVersion: 1,
        baseVersion: 0,
        contentHash,
        occurredAt: '2026-10-08T10:00:00.000Z',
        expectedStateAbsent: true,
      },
    )
  }
  return repository
}

function validHistory(knowledgeBlockId, protocolVersion = 2) {
  return {
    knowledgeBlockId,
    knowledgeBlockVersion: 1,
    protocolVersion,
    state: null,
    commands: [],
    effectiveReviews: [],
  }
}

test('review sync caps outbox history reads at three, deduplicates blocks, shares subject projection, and isolates single-block protocol errors', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { LocalReviewService } = await import('../src/services/localReviewService.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')
  const userId = 'review-sync-concurrency-user'
  const deviceId = 'review-sync-concurrency-device'
  const blocks = Array.from({ length: 12 }, (_, index) => ({
    id: `review-sync-kb-${index}`,
    subjectId: index < 8 ? 'review-sync-subject-a' : 'review-sync-subject-b',
  }))
  const originals = {
    getSubjectStates: LocalReviewService.prototype.getSubjectStates,
    listSyncBlocks: LocalReviewService.prototype.listSyncBlocks,
    completeLearning: useReviewApi.completeLearning,
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
  }
  const projectedSubjects = []
  const syncedBlocks = []
  const requestedBlocks = []
  const failedId = blocks[4].id
  let active = 0
  let maxActive = 0

  const sql = await createTestSqlDatabase()
  try {
    const repository = await seedBlocksWithPendingIntents(sql, userId, deviceId, blocks, [
      'review-sync-subject-a', 'review-sync-subject-b',
    ])
    LocalReviewService.prototype.getSubjectStates = async (_userId, _deviceId, subjectId) => {
      projectedSubjects.push(subjectId)
      await new Promise(resolve => setTimeout(resolve, 5))
      return { items: [], hasMore: false }
    }
    LocalReviewService.prototype.listSyncBlocks = async () => [...blocks, blocks[3]]
    useReviewApi.getLifecycleChanges = async () => ({ items: [], nextSeq: 0, hasMore: false })
    useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => {
      requestedBlocks.push(knowledgeBlockId)
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        await new Promise(resolve => setTimeout(resolve, 8))
        return validHistory(knowledgeBlockId, knowledgeBlockId === failedId ? 1 : 2)
      } finally {
        active -= 1
      }
    }
    useReviewApi.completeLearning = async (request) => {
      syncedBlocks.push(request.knowledgeBlockId)
      const now = request.occurredAt
      return {
        commandId: `srv-${request.clientCommandId}`,
        clientCommandId: request.clientCommandId,
        action: 'LEARNING_COMPLETED',
        occurredAt: now,
        knowledgeBlockVersion: 1,
        state: {
          knowledgeBlockId: request.knowledgeBlockId,
          dueAt: now,
          version: 0,
          knowledgeBlockVersion: 1,
          needsLearning: false,
          mastered: false,
          stableSuccessCount: 0,
          nextReviewStage: 'EARLY_RECALL',
          lastPracticeAt: now,
          lastReviewId: null,
          pendingReviewId: null,
          contentHash: request.contentHash,
          intervalSeconds: 600,
        },
        effectiveReview: null,
      }
    }

    const service = new ReviewSyncService(sql, repository)
    const result = await service.syncAllPending(userId, deviceId)
    assert.equal(maxActive, 3)
    assert.equal(active, 0)
    assert.equal(requestedBlocks.length, blocks.length)
    assert.equal(new Set(requestedBlocks).size, blocks.length)
    assert.equal(syncedBlocks.length, blocks.length - 1)
    assert.equal(new Set(syncedBlocks).has(failedId), false)
    assert.equal(result.protocolBlocked, true)
    assert.deepEqual(projectedSubjects.sort(), ['review-sync-subject-a', 'review-sync-subject-b'])
  } finally {
    sql.close()
    LocalReviewService.prototype.getSubjectStates = originals.getSubjectStates
    LocalReviewService.prototype.listSyncBlocks = originals.listSyncBlocks
    useReviewApi.completeLearning = originals.completeLearning
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
  }
})

test('review sync waits for in-flight workers and stops scheduling blocks after scope changes', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { LocalReviewService } = await import('../src/services/localReviewService.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')
  const userId = 'review-sync-scope-user'
  const deviceId = 'review-sync-scope-device'
  const blocks = Array.from({ length: 8 }, (_, index) => ({
    id: `review-sync-scope-kb-${index}`,
    subjectId: 'review-sync-scope-subject',
  }))
  const originals = {
    getSubjectStates: LocalReviewService.prototype.getSubjectStates,
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
  }
  let current = true
  let active = 0
  let maxActive = 0
  let startedCount = 0
  let signalStarted
  const started = new Promise(resolve => { signalStarted = resolve })
  const releases = []

  const sql = await createTestSqlDatabase()
  try {
    const repository = await seedBlocksWithPendingIntents(sql, userId, deviceId, blocks, [
      'review-sync-scope-subject',
    ])
    LocalReviewService.prototype.getSubjectStates = async () => ({ items: [], hasMore: false })
    useReviewApi.getLifecycleChanges = async () => ({ items: [], nextSeq: 0, hasMore: false })
    useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => {
      active += 1
      startedCount += 1
      maxActive = Math.max(maxActive, active)
      if (startedCount === 3) signalStarted()
      try {
        await new Promise(resolve => releases.push(resolve))
        return validHistory(knowledgeBlockId)
      } finally {
        active -= 1
      }
    }

    const service = new ReviewSyncService(sql, repository)
    const scope = { key: Symbol('scope'), isCurrent: () => current }
    const syncPromise = service.syncAllPending(userId, deviceId, scope)
    await started
    current = false
    for (const release of releases) release()
    await assert.rejects(syncPromise, /SYNC_SCOPE_CHANGED/)
    assert.equal(maxActive, 3)
    assert.equal(active, 0)
    assert.equal(startedCount, 3)
  } finally {
    sql.close()
    LocalReviewService.prototype.getSubjectStates = originals.getSubjectStates
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
  }
})

test('clean blocks pull incrementally via getLifecycleChanges without N+1 history calls and stall review_sync_seq until missing KB lands', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')

  const sql = await createTestSqlDatabase()
  const originals = {
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
  }
  const userId = 'review-incremental-user'
  const deviceId = 'review-incremental-device'
  const subjectId = 'review-incremental-subject'
  const kbSyncedId = 'review-incremental-kb-1'
  const kbMissingId = 'review-incremental-kb-missing'
  const kbAfterMissingId = 'review-incremental-kb-after-missing'
  const kbEmptyId = 'review-incremental-kb-empty'

  try {
    const repository = createLocalRepository(userId, deviceId, { sql, schemaReady: Promise.resolve() })
    await repository.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Incremental Subject' }, { version: 1, syncStatus: 'synced' })
    await repository.upsert('KNOWLEDGE_BLOCK', kbSyncedId, {
      id: kbSyncedId, subjectId, title: 'Synced KB', content: 'clean body 1',
    }, { version: 2, syncStatus: 'synced' })
    await repository.upsert('KNOWLEDGE_BLOCK', kbAfterMissingId, {
      id: kbAfterMissingId, subjectId, title: 'Later Clean KB', content: 'clean body 1',
    }, { version: 1, syncStatus: 'synced' })
    await repository.upsert('KNOWLEDGE_BLOCK', kbEmptyId, {
      id: kbEmptyId, subjectId, title: 'Empty Server History KB', content: 'clean body 2',
    }, { version: 1, syncStatus: 'synced' })

    const contentHash1 = Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode('clean body 1'),
    )), (value) => value.toString(16).padStart(2, '0')).join('')

    let historyCalls = 0
    const changeSeqQueries = []
    useReviewApi.getLifecycleHistory = async () => {
      historyCalls += 1
      throw new Error('getLifecycleHistory must not be called for clean blocks')
    }
    useReviewApi.getLifecycleChanges = async ({ afterSeq }) => {
      changeSeqQueries.push(afterSeq)
      if (afterSeq === 0) {
        return {
          items: [
            {
              seq: 4,
              history: {
                knowledgeBlockId: kbSyncedId,
                knowledgeBlockVersion: 2,
                protocolVersion: 2,
                state: {
                  knowledgeBlockId: kbSyncedId,
                  dueAt: '2026-10-12T10:00:00.000Z',
                  version: 1,
                  knowledgeBlockVersion: 2,
                  needsLearning: false,
                  mastered: false,
                  stableSuccessCount: 1,
                  nextReviewStage: 'CROSS_DAY',
                  lastPracticeAt: '2026-10-09T10:00:00.000Z',
                  lastReviewId: null,
                  pendingReviewId: null,
                  contentHash: contentHash1,
                  intervalSeconds: 86400,
                },
                commands: [{
                  commandId: 'srv-c1',
                  clientCommandId: 'cli-c1',
                  action: 'LEARNING_COMPLETED',
                  occurredAt: '2026-10-09T10:00:00.000Z',
                  reviewId: null,
                  rating: null,
                  durationSeconds: null,
                  baseVersion: 0,
                  knowledgeBlockVersion: 2,
                }],
                effectiveReviews: [],
              },
            },
            {
              seq: 7,
              history: {
                knowledgeBlockId: kbMissingId,
                knowledgeBlockVersion: 1,
                protocolVersion: 2,
                state: {
                  knowledgeBlockId: kbMissingId,
                  dueAt: '2026-10-10T10:00:00.000Z',
                  version: 0,
                  knowledgeBlockVersion: 1,
                  needsLearning: false,
                  mastered: false,
                  stableSuccessCount: 0,
                  nextReviewStage: 'EARLY_RECALL',
                  lastPracticeAt: null,
                  lastReviewId: null,
                  pendingReviewId: null,
                  contentHash: contentHash1,
                  intervalSeconds: 600,
                },
                commands: [],
                effectiveReviews: [],
              },
            },
            {
              seq: 9,
              history: {
                knowledgeBlockId: kbAfterMissingId,
                knowledgeBlockVersion: 1,
                protocolVersion: 2,
                state: {
                  knowledgeBlockId: kbAfterMissingId,
                  dueAt: '2026-10-14T10:00:00.000Z',
                  version: 2,
                  knowledgeBlockVersion: 1,
                  needsLearning: false,
                  mastered: false,
                  stableSuccessCount: 2,
                  nextReviewStage: 'FINAL_VERIFICATION',
                  lastPracticeAt: '2026-10-09T10:00:00.000Z',
                  lastReviewId: null,
                  pendingReviewId: null,
                  contentHash: contentHash1,
                  intervalSeconds: 259200,
                },
                commands: [],
                effectiveReviews: [],
              },
            },
          ],
          nextSeq: 9,
          hasMore: false,
        }
      }
      return {
        items: [{
          seq: 7,
          history: {
            knowledgeBlockId: kbMissingId,
            knowledgeBlockVersion: 1,
            protocolVersion: 2,
            state: null,
            commands: [],
            effectiveReviews: [],
          },
        }],
        nextSeq: 9,
        hasMore: false,
      }
    }

    const reviewRepo = new ReviewRepository(sql)
    const service = new ReviewSyncService(sql, repository)
    await service.syncAllPending(userId, deviceId)
    assert.equal(historyCalls, 0)
    assert.equal(await reviewRepo.getReviewSyncSeq(userId, deviceId), 4,
      'review_sync_seq must advance only up to the last imported seq and stall before unhydrated KB')
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, kbSyncedId))?.state?.stableSuccessCount, 1)
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, kbAfterMissingId))?.state?.stableSuccessCount, 2,
      'clean KBs later in the stream must still be imported without head-of-line blocking')
    assert.equal(await reviewRepo.getReviewRecord(userId, deviceId, kbEmptyId), null,
      'must not mark complete presence while an incremental item is still blocked')

    // Once kbMissingId lands in local core storage, next sync finishes from seq 4 and completes presence markers.
    await repository.upsert('KNOWLEDGE_BLOCK', kbMissingId, {
      id: kbMissingId, subjectId, title: 'Hydrated KB', content: 'clean body 1',
    }, { version: 1, syncStatus: 'synced' })
    await service.syncAllPending(userId, deviceId)
    assert.equal(changeSeqQueries[1], 4)
    assert.equal(await reviewRepo.getReviewSyncSeq(userId, deviceId), 9)
    const emptyRecord = await reviewRepo.getReviewRecord(userId, deviceId, kbEmptyId)
    assert.equal(emptyRecord?.historyImported, true)
    assert.equal(emptyRecord?.state, null)
    const stats = await LocalSubjectStats.compute(sql, userId, deviceId, subjectId, 7, 'UTC', repository)
    assert.equal(stats.historyCoverage, 'COMPLETE')
    assert.equal(stats.overview.newLearningCount, 2)
  } finally {
    sql.close()
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
  }
})

test('cross-KB pool preserves pending command order within each KB', async () => {
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { ReviewLifecycleEngine } = await import('../src/services/reviewLifecycleEngine.ts')
  const { createPinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useReviewStore } = await import('../src/store/useReviewStore.ts')
  const { localDb, getLocalSqlDatabase, getLocalRepository } = await import('../src/services/localDb.ts')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')
  const userId = 'review-sync-order-user'
  const deviceId = 'review-sync-order-device'
  const subjectId = 'review-sync-order-subject'
  const targetBlock = { id: 'review-sync-order-kb', subjectId }
  const otherBlock = { id: 'review-sync-order-other-kb', subjectId }
  const targetContent = 'Locally available body without imported ReviewState.'
  await localDb.init()
  const sql = getLocalSqlDatabase()
  const repository = await getLocalRepository(userId, deviceId)
  await repository.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Review sync order' }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', targetBlock.id, {
    id: targetBlock.id, subjectId, title: targetBlock.id, content: targetContent,
  }, { version: 7, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', otherBlock.id, {
    id: otherBlock.id, subjectId, title: otherBlock.id, content: 'Other block for cross-KB worker.',
  }, { version: 1, syncStatus: 'synced' })
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().setSession({
    user: { id: userId, email: 'review-sync-order@example.test' },
    tokens: { accessToken: 'review-sync-order-access', refreshToken: 'review-sync-order-refresh' },
    sessionId: 'review-sync-order-session',
    serverDeviceId: deviceId,
  })
  const reviewStore = useReviewStore()
  reviewStore.reconcileSubjectBlocks(subjectId, [targetBlock.id])
  await reviewStore.loadSubjectStates(subjectId)
  const contentHash = Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(targetContent),
  )), value => value.toString(16).padStart(2, '0')).join('')
  reviewStore.startLifecycleRound({
    subjectId,
    knowledgeBlocks: [{ id: targetBlock.id, version: 7 }],
    groupSize: 5,
    now: new Date('2026-11-01T10:00:00.000Z'),
  })
  reviewStore.beginLifecycleRecall(subjectId)
  reviewStore.revealLifecycleAnswer(subjectId)
  const learned = await reviewStore.completeLifecycleLearning(subjectId, contentHash)
  reviewStore.endLifecycleRound(subjectId, true)
  reviewStore.startLifecycleRound({
    subjectId,
    knowledgeBlocks: [{ id: targetBlock.id, version: 7 }],
    groupSize: 5,
    now: new Date('2026-11-01T10:01:00.000Z'),
    manualMode: 'EARLY_PRACTICE',
    manualBlockIds: [targetBlock.id],
  })
  const selected = await reviewStore.selectLifecycleRating(subjectId, 'GOOD', contentHash)
  const chainIntents = await new ReviewRepository(sql)
    .getPendingIntents(userId, deviceId, targetBlock.id)
  assert.deepEqual(chainIntents.map(intent => intent.action), ['LEARNING_COMPLETED', 'REVIEW_SELECTED'])

  const originals = {
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
    completeLearning: useReviewApi.completeLearning,
    selectReview: useReviewApi.selectReview,
    confirmReview: useReviewApi.confirmReview,
  }
  const server = { state: null, commands: [], effectiveReviews: [] }
  const targetEvents = []
  const commandIds = chainIntents.map(intent => intent.clientCommandId)

  function recordServerCommand(response, request, action) {
    server.state = response.state
    server.commands.push({
      commandId: response.commandId,
      clientCommandId: response.clientCommandId,
      action,
      occurredAt: request.occurredAt,
      reviewId: request.reviewId ?? response.effectiveReview?.reviewId ?? null,
      rating: request.rating ?? null,
      durationSeconds: null,
      baseVersion: request.baseVersion,
      knowledgeBlockVersion: request.knowledgeBlockVersion,
    })
    if (response.effectiveReview) {
      const existing = server.effectiveReviews.findIndex(item => item.reviewId === response.effectiveReview.reviewId)
      if (existing < 0) server.effectiveReviews.push(response.effectiveReview)
      else server.effectiveReviews[existing] = response.effectiveReview
    }
    return response
  }

  function applyServerCommand(request, action, selectedReviewId = null) {
    targetEvents.push({ type: 'post', action, clientCommandId: request.clientCommandId })
    const existingReview = selectedReviewId
      ? server.effectiveReviews.find(item => item.reviewId === selectedReviewId)
      : null
    const response = ReviewLifecycleEngine.processCommand(
      server.state,
      targetBlock.id,
      action,
      request.rating ?? null,
      request.occurredAt,
      request.clientCommandId,
      request.baseVersion,
      request.knowledgeBlockVersion,
      request.contentHash,
      existingReview ? {
        reviewId: selectedReviewId,
        selectedRating: existingReview.selectedRating,
        selectedAt: existingReview.selectedAt,
        schedulingBaseline: existingReview.schedulingBaseline,
        previousEffectiveReview: existingReview,
      } : (selectedReviewId ? { reviewId: selectedReviewId } : {}),
    )
    assert.equal(request.expectedStateAbsent, server.state === null)
    assert.equal(request.baseVersion, server.state?.version ?? 0)
    return recordServerCommand(response, request, action)
  }

  useReviewApi.getLifecycleChanges = async () => ({ items: [], nextSeq: 0, hasMore: false })
  useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => {
    if (knowledgeBlockId !== targetBlock.id) return validHistory(knowledgeBlockId)
    targetEvents.push({ type: 'history' })
    return {
      knowledgeBlockId,
      knowledgeBlockVersion: 7,
      protocolVersion: 2,
      state: server.state ? structuredClone(server.state) : null,
      commands: structuredClone(server.commands),
      effectiveReviews: structuredClone(server.effectiveReviews),
    }
  }
  useReviewApi.completeLearning = async request => applyServerCommand(request, 'LEARNING_COMPLETED')
  useReviewApi.selectReview = async request => applyServerCommand(request, 'REVIEW_SELECTED', request.reviewId)
  useReviewApi.confirmReview = async (selectedReviewId, request) => applyServerCommand(request, 'REVIEW_CONFIRMED', selectedReviewId)

  try {
    const result = await new ReviewSyncService(sql, repository).syncAllPending(userId, deviceId)
    assert.equal(result.syncedCommandCount, 2, JSON.stringify({ result, targetEvents }))
    assert.equal(result.conflictCount, 0)
    assert.deepEqual(targetEvents.map(event => event.type === 'history' ? 'history' : event.action), [
      'history', 'LEARNING_COMPLETED', 'history', 'REVIEW_SELECTED',
    ])
    assert.deepEqual(server.commands.map(command => command.clientCommandId), commandIds)
    assert.deepEqual(targetEvents.filter(event => event.type === 'post').map(event => event.clientCommandId), commandIds)
    assert.equal(learned.action, 'LEARNING_COMPLETED')
    assert.equal(selected.action, 'REVIEW_SELECTED')
  } finally {
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
    useReviewApi.completeLearning = originals.completeLearning
    useReviewApi.selectReview = originals.selectReview
    useReviewApi.confirmReview = originals.confirmReview
  }
})

test('ReviewSyncService recovers restored deleted KB via presence marker Phase 1.5, avoids single-KB conflict HOL freeze, sets historyImported on Phase 2 receipt, and pendingRows tracks conflict predecessors', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { LocalReviewService, computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { ReviewLifecycleEngine } = await import('../src/services/reviewLifecycleEngine.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')

  const sql = await createTestSqlDatabase()
  const originals = {
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
    completeLearning: useReviewApi.completeLearning,
  }
  try {
    const userId = 'rev-hol-restore-user'
    const deviceId = 'rev-hol-restore-dev'
    const subjectId = 'subj-hol'
    const repo = createLocalRepository(userId, deviceId, { sql })
    const reviewRepo = new ReviewRepository(sql)
    const localReview = new LocalReviewService(sql, repo)

    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Physics' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-deleted', { id: 'kb-deleted', subjectId, title: 'Deleted KB', content: 'Deleted body' }, { version: 1, deletedAt: '2026-10-07T00:00:00.000Z' })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-conflict', { id: 'kb-conflict', subjectId, title: 'Conflict KB', content: 'Conflict body' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-clean', { id: 'kb-clean', subjectId, title: 'Clean KB', content: 'Clean body' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-offline', { id: 'kb-offline', subjectId, title: 'Offline KB', content: 'Offline body' }, { version: 1 })

    const conflictHash = await computeKnowledgeBlockContentHash({ content: 'Conflict body' })
    await reviewRepo.saveIntent(sql, userId, deviceId, {
      clientCommandId: 'cmd-conf-1',
      userId,
      deviceId,
      knowledgeBlockId: 'kb-conflict',
      action: 'LEARNING_COMPLETED',
      occurredAt: '2026-10-08T01:00:00.000Z',
      status: 'conflict',
      createdAt: '2026-10-08T01:00:00.000Z',
      prepared: false,
      preparation: {
        anchorFingerprint: null,
        anchorSubjectId: null,
        anchorContentHash: null,
        anchorCommandIds: [],
        predecessorClientCommandIds: [],
        knownLocalCreate: false,
        allowContentInvalidation: false,
        sequence: 1,
      },
      payload: {
        clientCommandId: 'cmd-conf-1',
        knowledgeBlockId: 'kb-conflict',
        occurredAt: '2026-10-08T01:00:00.000Z',
        baseVersion: 0,
        knowledgeBlockVersion: 1,
        expectedStateAbsent: true,
        contentHash: conflictHash,
      },
    })

    // Verify pendingRows includes 'conflict' predecessor when another local command commits on kb-conflict.
    const followUp = await localReview.executeCommand(
      userId,
      deviceId,
      'kb-conflict',
      'cmd-conf-2',
      'REVIEW_SELECTED',
      'GOOD',
      '2026-10-08T01:05:00.000Z',
      0,
      conflictHash,
      {
        clientCommandId: 'cmd-conf-2',
        knowledgeBlockId: 'kb-conflict',
        occurredAt: '2026-10-08T01:05:00.000Z',
        baseVersion: 0,
        knowledgeBlockVersion: 1,
        expectedStateAbsent: true,
        contentHash: conflictHash,
        reviewId: 'rev-follow-2',
        rating: 'GOOD',
      },
    )
    assert.ok(followUp.state)
    const secondIntent = await reviewRepo.getIntent(sql, userId, deviceId, 'cmd-conf-2')
    assert.ok(secondIntent?.preparation.predecessorClientCommandIds.includes('cmd-conf-1'))

    // Offline learning on kb-offline (unknown cloud history initially -> historyImported === false)
    const offlineHash = await computeKnowledgeBlockContentHash({ content: 'Offline body' })
    const offlineResp = await localReview.executeCommand(
      userId,
      deviceId,
      'kb-offline',
      'cmd-offline-1',
      'LEARNING_COMPLETED',
      null,
      '2026-10-08T02:00:00.000Z',
      0,
      offlineHash,
      {
        clientCommandId: 'cmd-offline-1',
        knowledgeBlockId: 'kb-offline',
        occurredAt: '2026-10-08T02:00:00.000Z',
        baseVersion: 0,
        knowledgeBlockVersion: 1,
        expectedStateAbsent: true,
        contentHash: offlineHash,
      },
    )
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, 'kb-offline'))?.historyImported, false)

    const cleanHash = await computeKnowledgeBlockContentHash({ content: 'Clean body' })
    const deletedHash = await computeKnowledgeBlockContentHash({ content: 'Deleted body' })
    let phase = 1
    const restoredState = {
      knowledgeBlockId: 'kb-deleted',
      dueAt: '2026-10-10T00:00:00.000Z',
      version: 2,
      knowledgeBlockVersion: 2,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'CROSS_DAY',
      lastPracticeAt: '2026-10-08T00:00:00.000Z',
      lastReviewId: null,
      pendingReviewId: null,
      contentHash: deletedHash,
    }
    const cleanState = { ...restoredState, knowledgeBlockId: 'kb-clean', knowledgeBlockVersion: 1, contentHash: cleanHash }

    useReviewApi.getLifecycleChanges = async ({ afterSeq }) => {
      if (phase === 1 && afterSeq === 0) {
        return {
          items: [
            { seq: 1, history: { knowledgeBlockId: 'kb-deleted', knowledgeBlockVersion: 2, protocolVersion: 2, state: restoredState, commands: [], effectiveReviews: [] } },
            { seq: 2, history: { knowledgeBlockId: 'kb-conflict', knowledgeBlockVersion: 1, protocolVersion: 2, state: { ...restoredState, knowledgeBlockId: 'kb-conflict', knowledgeBlockVersion: 1, contentHash: conflictHash }, commands: [], effectiveReviews: [] } },
            { seq: 3, history: { knowledgeBlockId: 'kb-clean', knowledgeBlockVersion: 1, protocolVersion: 2, state: cleanState, commands: [], effectiveReviews: [] } },
          ],
          nextSeq: 3,
          hasMore: false,
        }
      }
      return { items: [], nextSeq: 3, hasMore: false }
    }
    useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => {
      if (knowledgeBlockId === 'kb-deleted') {
        return { knowledgeBlockId, knowledgeBlockVersion: 2, protocolVersion: 2, state: restoredState, commands: [], effectiveReviews: [] }
      }
      if (knowledgeBlockId === 'kb-offline') {
        return { knowledgeBlockId, knowledgeBlockVersion: 1, protocolVersion: 2, state: null, commands: [], effectiveReviews: [] }
      }
      return {
        knowledgeBlockId,
        knowledgeBlockVersion: 1,
        protocolVersion: 2,
        state: { ...restoredState, knowledgeBlockId, knowledgeBlockVersion: 1, version: 0, contentHash: conflictHash },
        commands: [],
        effectiveReviews: [],
      }
    }
    useReviewApi.completeLearning = async (request) => ({
      ...offlineResp,
      commandId: 'srv-offline-1',
      clientCommandId: request.clientCommandId,
      action: 'LEARNING_COMPLETED',
      occurredAt: request.occurredAt,
      knowledgeBlockVersion: 1,
      state: { ...offlineResp.state, version: 0, knowledgeBlockVersion: 1 },
    })

    const syncService = new ReviewSyncService(sql, repo)
    await syncService.syncAllPending(userId, deviceId)

    // Assert seq advanced to 3 without single-KB conflict HOL freeze, kb-clean imported, kb-deleted flagged as presence marker, kb-offline historyImported became true.
    assert.equal(await reviewRepo.getReviewSyncSeq(userId, deviceId), 3)
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, 'kb-clean'))?.state?.stableSuccessCount, 1)
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, 'kb-deleted'))?.isPresenceMarker, true)
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, 'kb-offline'))?.historyImported, true)
    assert.equal((await reviewRepo.getReviewRecord(userId, deviceId, 'kb-offline'))?.isPresenceMarker, false)

    // Restore kb-deleted in Core SQLite -> Phase 1.5 automatically fetches & recovers its review state even with empty changes page.
    phase = 2
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-deleted', {
      id: 'kb-deleted', subjectId, title: 'Restored KB', content: 'Deleted body',
    }, { version: 2, deletedAt: null, syncStatus: 'synced' })
    await syncService.syncAllPending(userId, deviceId)

    const recovered = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-deleted')
    assert.equal(recovered?.historyImported, true)
    assert.equal(recovered?.isPresenceMarker, false)
    assert.equal(recovered?.state?.stableSuccessCount, 1)
  } finally {
    sql.close()
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
    useReviewApi.completeLearning = originals.completeLearning
  }
})

test('Phase 1.5 clears presence marker when local state is already ahead or marker-only row has mismatched hash at same KB version, while retaining marker on KB version skew', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')

  const sql = await createTestSqlDatabase()
  const originals = {
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
  }
  try {
    const userId = 'rev-presence-converge-user'
    const deviceId = 'rev-presence-converge-dev'
    const subjectId = 'subj-presence'
    const repo = createLocalRepository(userId, deviceId, { sql })
    const reviewRepo = new ReviewRepository(sql)

    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Chemistry' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-ahead', { id: 'kb-ahead', subjectId, title: 'Ahead KB', content: 'Ahead body' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-drifted-marker', { id: 'kb-drifted-marker', subjectId, title: 'Drifted KB', content: 'Latest body' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-skew', { id: 'kb-skew', subjectId, title: 'Skew KB', content: 'Skew body' }, { version: 1 })

    const aheadHash = await computeKnowledgeBlockContentHash({ content: 'Ahead body' })
    const staleHash = await computeKnowledgeBlockContentHash({ content: 'Old body' })
    const skewHash = await computeKnowledgeBlockContentHash({ content: 'Skew body' })

    await reviewRepo.saveReviewRecord(sql, userId, deviceId, {
      knowledgeBlockId: 'kb-ahead',
      subjectId,
      localRevision: 1,
      serverKnowledgeBlockVersion: 1,
      contentHash: aheadHash,
      state: {
        knowledgeBlockId: 'kb-ahead',
        dueAt: '2026-10-15T00:00:00.000Z',
        version: 3,
        knowledgeBlockVersion: 1,
        needsLearning: false,
        mastered: false,
        stableSuccessCount: 2,
        nextReviewStage: 'FINAL_VERIFICATION',
        lastPracticeAt: '2026-10-08T00:00:00.000Z',
        lastReviewId: null,
        pendingReviewId: null,
        contentHash: aheadHash,
      },
      history: [],
      effectiveReviews: [],
      historyImported: true,
      canonicalAnchor: null,
      isPresenceMarker: true,
      updatedAt: '2026-10-08T00:00:00.000Z',
    })
    await reviewRepo.markRemotePresenceFlag(userId, deviceId, 'kb-drifted-marker', subjectId, 1)
    await reviewRepo.markRemotePresenceFlag(userId, deviceId, 'kb-skew', subjectId, 1)

    const historyRequestedFor = []
    useReviewApi.getLifecycleChanges = async () => ({ items: [], nextSeq: 0, hasMore: false })
    useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => {
      historyRequestedFor.push(knowledgeBlockId)
      if (knowledgeBlockId === 'kb-ahead') {
        return {
          knowledgeBlockId,
          knowledgeBlockVersion: 1,
          protocolVersion: 2,
          state: {
            knowledgeBlockId,
            dueAt: '2026-10-10T00:00:00.000Z',
            version: 1,
            knowledgeBlockVersion: 1,
            needsLearning: false,
            mastered: false,
            stableSuccessCount: 0,
            nextReviewStage: 'EARLY_RECALL',
            lastPracticeAt: null,
            lastReviewId: null,
            pendingReviewId: null,
            contentHash: aheadHash,
          },
          commands: [],
          effectiveReviews: [],
        }
      }
      if (knowledgeBlockId === 'kb-drifted-marker') {
        return {
          knowledgeBlockId,
          knowledgeBlockVersion: 1,
          protocolVersion: 2,
          state: {
            knowledgeBlockId,
            dueAt: '2026-10-12T00:00:00.000Z',
            version: 2,
            knowledgeBlockVersion: 1,
            needsLearning: false,
            mastered: false,
            stableSuccessCount: 1,
            nextReviewStage: 'CROSS_DAY',
            lastPracticeAt: '2026-10-08T00:00:00.000Z',
            lastReviewId: 'rev-hist-1',
            pendingReviewId: null,
            contentHash: staleHash,
          },
          commands: [],
          effectiveReviews: [{
            reviewId: 'rev-hist-1',
            selectedRating: 'GOOD',
            effectiveRating: 'GOOD',
            selectedAt: '2026-10-08T00:00:00.000Z',
            resolvedAt: '2026-10-08T00:01:00.000Z',
            resolution: 'CONFIRMED',
            knowledgeBlockVersion: 1,
            contentHash: staleHash,
          }],
        }
      }
      return {
        knowledgeBlockId,
        knowledgeBlockVersion: 2,
        protocolVersion: 2,
        state: {
          knowledgeBlockId,
          dueAt: '2026-10-14T00:00:00.000Z',
          version: 1,
          knowledgeBlockVersion: 2,
          needsLearning: false,
          mastered: false,
          stableSuccessCount: 1,
          nextReviewStage: 'CROSS_DAY',
          lastPracticeAt: '2026-10-08T00:00:00.000Z',
          lastReviewId: null,
          pendingReviewId: null,
          contentHash: skewHash,
        },
        commands: [],
        effectiveReviews: [],
      }
    }

    const syncService = new ReviewSyncService(sql, repo)
    await syncService.syncAllPending(userId, deviceId)

    const aheadAfter1 = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-ahead')
    assert.equal(aheadAfter1?.state?.version, 3)
    assert.equal(aheadAfter1?.isPresenceMarker, false)

    const driftedAfter1 = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-drifted-marker')
    assert.equal(driftedAfter1?.isPresenceMarker, false)
    assert.equal(driftedAfter1?.historyImported, true)
    assert.equal(driftedAfter1?.state?.needsLearning, true)
    assert.equal(driftedAfter1?.state?.version, 2)
    assert.equal(driftedAfter1?.canonicalAnchor, null)
    assert.equal(driftedAfter1?.effectiveReviews.length, 1)

    const skewAfter1 = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-skew')
    assert.equal(skewAfter1?.isPresenceMarker, true)

    historyRequestedFor.length = 0
    await syncService.syncAllPending(userId, deviceId)
    assert.deepEqual(historyRequestedFor, ['kb-skew'])

    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-skew', { id: 'kb-skew', subjectId, title: 'Skew KB', content: 'Skew body' }, { version: 2 })
    historyRequestedFor.length = 0
    await syncService.syncAllPending(userId, deviceId)
    assert.deepEqual(historyRequestedFor, ['kb-skew'])
    const skewAfter3 = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-skew')
    assert.equal(skewAfter3?.isPresenceMarker, false)
    assert.equal(skewAfter3?.historyImported, true)
    assert.equal(skewAfter3?.state?.stableSuccessCount, 1)

    historyRequestedFor.length = 0
    await syncService.syncAllPending(userId, deviceId)
    assert.deepEqual(historyRequestedFor, [])
  } finally {
    sql.close()
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
  }
})

test('ReviewSyncService defers behind-KB review preparation when deferOnStaleCoreVersion is set and flags needsCoreSync cleanly', async () => {
  const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts')
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { computeKnowledgeBlockContentHash, LocalReviewService } = await import('../src/services/localReviewService.ts')
  const { useReviewApi } = await import('../src/api/useReviewApi.ts')

  const userId = 'review-defer-user'
  const deviceId = 'review-defer-device'
  const subjectId = 'subject-defer'
  const kbId = 'kb-defer-local'
  const missingKbId = 'kb-remote-missing'
  const originals = {
    getLifecycleChanges: useReviewApi.getLifecycleChanges,
    getLifecycleHistory: useReviewApi.getLifecycleHistory,
    completeLearning: useReviewApi.completeLearning,
  }
  const sql = await createTestSqlDatabase()
  try {
    const repo = createLocalRepository(userId, deviceId, { sql, schemaReady: Promise.resolve() })
    const localReview = new LocalReviewService(sql, repo)
    const reviewRepo = new ReviewRepository(sql)
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Defer Subject' }, { version: 1, syncStatus: 'synced' })
    const body = 'Defer version body'
    const hash = await computeKnowledgeBlockContentHash({ content: body })
    await repo.upsert('KNOWLEDGE_BLOCK', kbId, {
      id: kbId,
      subjectId,
      title: 'KB Defer',
      content: body,
    }, { version: 1, syncStatus: 'synced' })

    await localReview.executeCommand(
      userId,
      deviceId,
      kbId,
      'cmd-defer-1',
      'LEARNING_COMPLETED',
      null,
      '2026-10-08T10:00:00.000Z',
      0,
      hash,
      {
        clientCommandId: 'cmd-defer-1',
        knowledgeBlockId: kbId,
        knowledgeBlockVersion: 1,
        baseVersion: 0,
        contentHash: hash,
        occurredAt: '2026-10-08T10:00:00.000Z',
        expectedStateAbsent: true,
      },
    )

    let serverKbVersion = 2
    let includeMissingInChanges = true
    let postCount = 0
    useReviewApi.getLifecycleChanges = async () => ({
      items: includeMissingInChanges
        ? [{ seq: 1, history: { knowledgeBlockId: missingKbId, knowledgeBlockVersion: 1, protocolVersion: 2, state: null, commands: [], effectiveReviews: [] } }]
        : [],
      nextSeq: includeMissingInChanges ? 1 : 0,
      hasMore: false,
    })
    useReviewApi.getLifecycleHistory = async ({ knowledgeBlockId }) => ({
      knowledgeBlockId,
      knowledgeBlockVersion: serverKbVersion,
      protocolVersion: 2,
      state: null,
      commands: [],
      effectiveReviews: [],
    })
    useReviewApi.completeLearning = async (request) => {
      postCount += 1
      return {
        commandId: 'srv-cmd-defer-1',
        clientCommandId: request.clientCommandId,
        action: 'LEARNING_COMPLETED',
        occurredAt: request.occurredAt,
        knowledgeBlockVersion: request.knowledgeBlockVersion,
        state: {
          knowledgeBlockId: kbId,
          dueAt: '2026-10-11T10:00:00.000Z',
          version: 0,
          knowledgeBlockVersion: request.knowledgeBlockVersion,
          needsLearning: false,
          mastered: false,
          stableSuccessCount: 0,
          nextReviewStage: 'CROSS_DAY',
          lastPracticeAt: request.occurredAt,
          lastReviewId: null,
          pendingReviewId: null,
          contentHash: hash,
        },
        effectiveReview: null,
      }
    }

    const syncService = new ReviewSyncService(sql, repo)
    const deferredResult = await syncService.syncAllPending(userId, deviceId, undefined, { deferOnStaleCoreVersion: true })
    assert.equal(deferredResult.needsCoreSync, true)
    assert.equal(deferredResult.conflictCount, 0)
    assert.equal(deferredResult.syncedCommandCount, 0)
    assert.equal(postCount, 0)
    const intentWhileBehind = await reviewRepo.getIntent(sql, userId, deviceId, 'cmd-defer-1')
    assert.equal(intentWhileBehind?.status, 'pending')

    // Once Core pull updates the KB version and hydrates missing blocks, Review sync proceeds cleanly.
    includeMissingInChanges = false
    await repo.upsert('KNOWLEDGE_BLOCK', kbId, {
      id: kbId,
      subjectId,
      title: 'KB Defer',
      content: body,
    }, { version: 2, syncStatus: 'synced' })

    const syncedResult = await syncService.syncAllPending(userId, deviceId, undefined, { deferOnStaleCoreVersion: true })
    assert.equal(syncedResult.needsCoreSync, false)
    assert.equal(syncedResult.conflictCount, 0)
    assert.equal(syncedResult.syncedCommandCount, 1)
    assert.equal(postCount, 1)
    assert.equal(await reviewRepo.getIntent(sql, userId, deviceId, 'cmd-defer-1'), null)
  } finally {
    sql.close()
    useReviewApi.getLifecycleChanges = originals.getLifecycleChanges
    useReviewApi.getLifecycleHistory = originals.getLifecycleHistory
    useReviewApi.completeLearning = originals.completeLearning
  }
})
