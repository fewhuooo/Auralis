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
  LocalQueryService,
  LocalReviewService,
  ReviewRepository,
  computeKnowledgeBlockContentHashSync,
} = await import('../src/services/localCore.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')

test('LocalReviewService records FSRS-6 reviews, archives/reopens, undoes latest event, and enqueues outbox intents', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const userId = 'fsrs-lf-user'
    const deviceId = 'fsrs-lf-dev'
    const subjectId = 'sub-fsrs-1'
    const blockId = 'kb-fsrs-1'
    const content = 'Eigenvalues and eigenvectors'
    const contentHash = computeKnowledgeBlockContentHashSync({ content })

    const repo = new LocalRepository(userId, deviceId, { sql })
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Linear Algebra' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', blockId, { id: blockId, subjectId, title: 'Eigen', content }, { version: 2 })

    const service = new LocalReviewService(sql)
    const reviewRepo = new ReviewRepository(sql)

    const first = await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 2,
      contentHash,
      action: 'REVIEW',
      rating: 'GOOD',
      durationSeconds: 12,
      reviewedAt: '2026-10-01T08:00:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    assert.equal(first.state.state, 'REVIEW')
    assert.equal(first.state.reps, 1)
    assert.ok(first.event.scheduledDays >= 1)

    const archived = await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 2,
      contentHash,
      action: 'ARCHIVE',
      rating: null,
      durationSeconds: 2,
      reviewedAt: '2026-10-01T08:01:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    assert.equal(archived.state.state, 'ARCHIVED')

    const undone = await service.undoLocalAction({
      userId,
      deviceId,
      knowledgeBlockId: blockId,
      targetClientEventId: archived.event.clientEventId,
    })
    assert.equal(undone.state, 'REVIEW')
    assert.equal(undone.reps, 1)

    const reopened = await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 2,
      contentHash,
      action: 'REOPEN',
      rating: null,
      durationSeconds: 1,
      reviewedAt: '2026-10-01T08:02:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    assert.equal(reopened.state.state, 'NEW')
    assert.equal(reopened.state.reps, 0)

    const pendingIntents = await reviewRepo.listPendingIntents(userId, deviceId)
    assert.equal(pendingIntents.length, 2, 'undoing pending ARCHIVE cancels that pending intent locally')
    assert.deepEqual(pendingIntents.map((intent) => intent.kind), ['RECORD', 'RECORD'])

    // Undoing an already-synced event (no pending RECORD intent) enqueues an UNDO intent
    await reviewRepo.deleteIntent(userId, deviceId, reopened.event.clientEventId)
    await service.undoLocalAction({
      userId,
      deviceId,
      knowledgeBlockId: blockId,
      targetClientEventId: reopened.event.clientEventId,
    })
    const afterSyncedUndo = await reviewRepo.listPendingIntents(userId, deviceId)
    assert.equal(afterSyncedUndo.length, 2)
    assert.deepEqual(afterSyncedUndo.map((intent) => intent.kind), ['RECORD', 'UNDO'])
  } finally {
    sql.close()
  }
})

test('LocalReviewService applies courseEndDate interval cap and mutes reminders when subject is concluded', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const userId = 'fsrs-cap-user'
    const deviceId = 'fsrs-cap-dev'
    const subjectId = 'sub-cap'
    const blockId = 'kb-cap'
    const content = 'Midterm formula sheet'
    const contentHash = computeKnowledgeBlockContentHashSync({ content })

    const repo = new LocalRepository(userId, deviceId, { sql })
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Exam Prep' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', blockId, { id: blockId, subjectId, title: 'Formula', content }, { version: 1 })

    const service = new LocalReviewService(sql)
    const query = new LocalQueryService(sql)

    await service.updateSubjectSettingsLocal({
      userId,
      deviceId,
      subjectId,
      courseEndDate: '2026-10-06',
      concluded: false,
    })

    const recorded = await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 1,
      contentHash,
      action: 'REVIEW',
      rating: 'EASY',
      durationSeconds: 5,
      reviewedAt: '2026-10-01T08:00:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    assert.ok(recorded.event.scheduledDays <= 2, `expected capped <= floor(5/2)=2, got ${recorded.event.scheduledDays}`)

    // After courseEndDate passes, due summary mutes this subject
    const afterCourseMs = Date.parse('2026-10-10T08:00:00.000Z')
    const dueSummary = await query.getAllSubjectsDueSummary(userId, deviceId, afterCourseMs, 'UTC')
    assert.equal(dueSummary[subjectId], undefined)

    // Resuming with cleared courseEndDate restores reminders
    await service.updateSubjectSettingsLocal({
      userId,
      deviceId,
      subjectId,
      courseEndDate: null,
      concluded: false,
    })
    const resumedDue = await query.getAllSubjectsDueSummary(userId, deviceId, afterCourseMs, 'UTC')
    assert.equal(resumedDue[subjectId]?.dueCount, 1)
  } finally {
    sql.close()
  }
})

test('LocalReviewService resets state to NEW when knowledge block content hash changes', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const userId = 'fsrs-hash-user'
    const deviceId = 'fsrs-hash-dev'
    const subjectId = 'sub-hash'
    const blockId = 'kb-hash'
    const hash1 = computeKnowledgeBlockContentHashSync({ content: 'original' })
    const hash2 = computeKnowledgeBlockContentHashSync({ content: 'edited' })

    const service = new LocalReviewService(sql)
    await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 1,
      contentHash: hash1,
      action: 'REVIEW',
      rating: 'EASY',
      durationSeconds: 5,
      reviewedAt: '2026-10-01T08:00:00.000Z',
      clientLocalDate: '2026-10-01',
    })
    const second = await service.recordLocalAction({
      userId,
      deviceId,
      subjectId,
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 2,
      contentHash: hash2,
      action: 'REVIEW',
      rating: 'GOOD',
      durationSeconds: 5,
      reviewedAt: '2026-10-02T08:00:00.000Z',
      clientLocalDate: '2026-10-02',
    })
    assert.equal(second.state.reps, 1, 'content change must reset reps before scheduling new review')
    assert.equal(second.state.contentHash, hash2)
  } finally {
    sql.close()
  }
})
