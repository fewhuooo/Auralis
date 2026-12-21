import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'
import { createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, '${srcRootUrl}').href, context)
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\\.(?:ts|js|mjs|json)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const {
  CoreReviewSyncService,
  LocalReviewService,
  ReviewRepository,
  computeKnowledgeBlockContentHashSync,
} = await import('../src/services/localCore.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')

test('CoreReviewSyncService pushes RECORD/UNDO/SUBJECT_SETTINGS intents, pulls incremental changes, and advances review_sync_seq', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const userId = 'sync-fsrs-user'
    const deviceId = 'sync-fsrs-dev'
    const subjectId = 'sub-sync-1'
    const blockId = 'kb-sync-1'
    const remoteBlockId = 'kb-remote-1'
    const contentHash = computeKnowledgeBlockContentHashSync({ content: 'sync body' })

    const repo = new LocalRepository(userId, deviceId, { sql })
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Sync Subj' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', blockId, { id: blockId, subjectId, title: 'Local KB', content: 'sync body' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', remoteBlockId, { id: remoteBlockId, subjectId, title: 'Remote KB', content: 'remote body' }, { version: 1 })

    const localReview = new LocalReviewService(sql)
    const reviewRepo = new ReviewRepository(sql)
    await localReview.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 1,
      contentHash,
      action: 'REVIEW',
      rating: 'GOOD',
      durationSeconds: 10,
      reviewedAt: '2026-10-01T08:00:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    await localReview.updateSubjectSettingsLocal({
      userId,
      deviceId,
      subjectId,
      courseEndDate: '2026-12-31',
      concluded: false,
    })

    const calls = []
    const api = {
      async recordReview(data) {
        calls.push({ kind: 'RECORD', data })
        return {
          event: {
            id: 'srv-evt-1',
            knowledgeBlockId: data.knowledgeBlockId,
            clientEventId: data.clientEventId,
            action: data.action,
            rating: data.rating ?? null,
            reviewedAt: data.reviewedAt,
            elapsedDays: 0,
            scheduledDays: 3,
            durationSeconds: data.durationSeconds ?? 0,
            contentHash: data.contentHash,
            undoneAt: null,
            syncSeq: 5,
          },
          state: {
            id: 'srv-state-1',
            userId,
            knowledgeBlockId: data.knowledgeBlockId,
            knowledgeBlockVersion: 1,
            state: 'REVIEW',
            difficulty: 4.5,
            stability: 2.3065,
            dueAt: '2026-10-04T08:00:00.000Z',
            lastReviewedAt: data.reviewedAt,
            reps: 1,
            lapses: 0,
            lastEventId: 'srv-evt-1',
            contentHash: data.contentHash,
            syncSeq: 5,
            version: 1,
            createdAt: data.reviewedAt,
            updatedAt: data.reviewedAt,
          },
        }
      },
      async undoReview(data) {
        calls.push({ kind: 'UNDO', data })
        throw new Error('unexpected undo')
      },
      async updateSubjectSettings(targetSubjectId, data) {
        calls.push({ kind: 'SETTING', targetSubjectId, data })
        return {
          subjectId: targetSubjectId,
          courseEndDate: data.courseEndDate,
          concluded: data.concluded,
          concludedAt: null,
          syncSeq: 6,
          version: 1,
          updatedAt: '2026-10-01T08:05:00.000Z',
        }
      },
      async getChanges(params) {
        calls.push({ kind: 'CHANGES', afterSeq: params?.afterSeq ?? 0 })
        return {
          states: [{
            id: 'srv-state-remote',
            userId,
            knowledgeBlockId: remoteBlockId,
            knowledgeBlockVersion: 1,
            state: 'REVIEW',
            difficulty: 3.5,
            stability: 20.0,
            dueAt: '2026-10-21T08:00:00.000Z',
            lastReviewedAt: '2026-10-01T08:00:00.000Z',
            reps: 3,
            lapses: 0,
            lastEventId: 'srv-evt-remote',
            contentHash: computeKnowledgeBlockContentHashSync({ content: 'remote body' }),
            syncSeq: 7,
            version: 3,
            createdAt: '2026-10-01T08:00:00.000Z',
            updatedAt: '2026-10-01T08:00:00.000Z',
          }],
          subjectSettings: [],
          events: [],
          nextSeq: 7,
          hasMore: false,
        }
      },
    }

    const syncService = new CoreReviewSyncService(sql, api)
    const result = await syncService.syncAllPending(userId, deviceId)
    assert.equal(result.protocolBlocked, false)
    assert.equal(result.conflictCount, 0)
    assert.equal(result.syncedCommandCount, 2)
    assert.equal(await reviewRepo.getReviewSyncSeq(userId, deviceId), 7)
    assert.equal((await reviewRepo.listPendingIntents(userId, deviceId)).length, 0)

    const remoteState = await reviewRepo.getState(userId, deviceId, remoteBlockId)
    assert.equal(remoteState?.stability, 20.0)
    assert.equal(remoteState?.reps, 3)
  } finally {
    sql.close()
  }
})

test('CoreReviewSyncService marks 409 conflict and adoptCloudBlockState archives conflict and restores server state', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const userId = 'sync-conflict-user'
    const deviceId = 'sync-conflict-dev'
    const subjectId = 'sub-cf-1'
    const blockId = 'kb-cf-1'
    const contentHash = computeKnowledgeBlockContentHashSync({ content: 'cf body' })

    const repo = new LocalRepository(userId, deviceId, { sql })
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Conflict Subj' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', blockId, { id: blockId, subjectId, title: 'Conflict KB', content: 'cf body' }, { version: 1 })

    const localReview = new LocalReviewService(sql)
    const reviewRepo = new ReviewRepository(sql)
    await localReview.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 1,
      contentHash,
      action: 'REVIEW',
      rating: 'HARD',
      durationSeconds: 4,
      reviewedAt: '2026-10-01T08:00:00.000Z',
      clientLocalDate: '2026-10-01',
    })

    const api = {
      async recordReview() {
        throw Object.assign(new Error('Review conflict'), { status: 409, code: 'CONFLICT' })
      },
      async undoReview() {
        throw new Error('unexpected undo')
      },
      async updateSubjectSettings() {
        throw new Error('unexpected settings')
      },
      async getChanges() {
        return {
          states: [{
            id: 'srv-cf',
            userId,
            knowledgeBlockId: blockId,
            knowledgeBlockVersion: 1,
            state: 'REVIEW',
            difficulty: 3.0,
            stability: 25.0,
            dueAt: '2026-10-26T08:00:00.000Z',
            lastReviewedAt: '2026-10-01T09:00:00.000Z',
            reps: 5,
            lapses: 0,
            lastEventId: 'srv-evt-cf',
            contentHash,
            syncSeq: 12,
            version: 5,
            createdAt: '2026-10-01T09:00:00.000Z',
            updatedAt: '2026-10-01T09:00:00.000Z',
          }],
          subjectSettings: [],
          events: [],
          nextSeq: 12,
          hasMore: false,
        }
      },
    }

    const syncService = new CoreReviewSyncService(sql, api)
    const result = await syncService.syncAllPending(userId, deviceId)
    assert.equal(result.conflictCount, 1)
    assert.deepEqual(await reviewRepo.listConflictTargetIds(userId, deviceId, 'RECORD'), [blockId])

    await syncService.adoptCloudBlockState(userId, deviceId, blockId)
    assert.deepEqual(await reviewRepo.listConflictTargetIds(userId, deviceId, 'RECORD'), [])
    const adopted = await reviewRepo.getState(userId, deviceId, blockId)
    assert.equal(adopted?.stability, 25.0)
    assert.equal(adopted?.reps, 5)
  } finally {
    sql.close()
  }
})
