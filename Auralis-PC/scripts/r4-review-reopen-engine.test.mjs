import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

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
  FSRS6_WEIGHTS,
  FSRS6_MASTERED_STABILITY_DAYS,
  classifyReviewCard,
  computeKnowledgeBlockContentHashSync,
  computeRetrievability,
  isSubjectConcluded,
  previewFsrs6Intervals,
  scheduleFsrs6,
} = await import('../src/services/localCore.ts')
const { buildReviewBlockMetas, useReviewSession } = await import('../src/components/subject/review/useReviewSession.ts')

test('FSRS-6 uses official 21-weight vector and schedules new cards monotonically across ratings', () => {
  assert.equal(FSRS6_WEIGHTS.length, 21)
  const now = '2026-10-01T08:00:00.000Z'
  const previews = previewFsrs6Intervals(null, now, '2026-10-01', null)

  assert.equal(previews.AGAIN.state, 'LEARNING')
  assert.equal(previews.AGAIN.scheduledDays, 0)
  assert.equal(previews.HARD.state, 'REVIEW')
  assert.equal(previews.GOOD.state, 'REVIEW')
  assert.equal(previews.EASY.state, 'REVIEW')

  assert.ok(previews.AGAIN.stability < previews.HARD.stability)
  assert.ok(previews.HARD.stability < previews.GOOD.stability)
  assert.ok(previews.GOOD.stability < previews.EASY.stability)
  assert.ok(previews.HARD.scheduledDays <= previews.GOOD.scheduledDays)
  assert.ok(previews.GOOD.scheduledDays <= previews.EASY.scheduledDays)
})

test('FSRS-6 same-day short-term formula prevents fake graduation and cross-day review grows stability', () => {
  const t0 = '2026-10-01T08:00:00.000Z'
  const first = scheduleFsrs6(null, 'GOOD', t0, '2026-10-01', null)
  const sameDay = scheduleFsrs6(first, 'GOOD', '2026-10-01T08:05:00.000Z', '2026-10-01', null)
  assert.ok(sameDay.stability < FSRS6_MASTERED_STABILITY_DAYS, 'same-day repeat must not jump straight to mastered')

  const afterTenDays = scheduleFsrs6(first, 'GOOD', '2026-10-11T08:00:00.000Z', '2026-10-11', null)
  assert.ok(afterTenDays.stability > first.stability * 2, 'cross-day successful recall must meaningfully increase stability')

  const lapsed = scheduleFsrs6(afterTenDays, 'AGAIN', '2026-10-20T08:00:00.000Z', '2026-10-20', null)
  assert.equal(lapsed.state, 'LEARNING')
  assert.equal(lapsed.lapses, 1)
  assert.ok(lapsed.stability < afterTenDays.stability)
})

test('FSRS-6 applies Cepeda finite-horizon cap before courseEndDate and ignores it afterward', () => {
  const mature = {
    state: 'REVIEW',
    difficulty: 3.0,
    stability: 40.0,
    dueAt: '2026-10-01T08:00:00.000Z',
    lastReviewedAt: '2026-09-01T08:00:00.000Z',
    reps: 4,
    lapses: 0,
  }
  const capped = scheduleFsrs6(mature, 'EASY', '2026-10-01T08:00:00.000Z', '2026-10-01', '2026-10-11')
  assert.ok(capped.scheduledDays <= 5, `expected capped <= floor(10/2)=5, got ${capped.scheduledDays}`)

  const expired = scheduleFsrs6(mature, 'EASY', '2026-10-15T08:00:00.000Z', '2026-10-15', '2026-10-11')
  assert.ok(expired.scheduledDays > 5, 'expired courseEndDate must not cap intervals')
})

test('classifyReviewCard and isSubjectConcluded implement mastered stability threshold, hash reset, and reminder muting', () => {
  const hash = computeKnowledgeBlockContentHashSync({ content: 'hello' })
  const nowMs = Date.parse('2026-10-10T10:00:00.000Z')

  assert.equal(isSubjectConcluded({ courseEndDate: '2026-10-09', concluded: false }, '2026-10-10'), true)
  assert.equal(isSubjectConcluded({ courseEndDate: '2026-10-10', concluded: false }, '2026-10-10'), false)
  assert.equal(isSubjectConcluded({ courseEndDate: null, concluded: true }, '2026-10-10'), true)

  assert.equal(classifyReviewCard(null, hash, nowMs, false), 'learning')
  assert.equal(classifyReviewCard({ state: 'ARCHIVED', stability: 0.5, dueAt: null, contentHash: hash }, hash, nowMs, false), 'mastered')
  assert.equal(classifyReviewCard({ state: 'REVIEW', stability: 14, dueAt: '2026-10-30T00:00:00.000Z', contentHash: hash }, hash, nowMs, false), 'mastered')
  assert.equal(classifyReviewCard({ state: 'REVIEW', stability: 14, dueAt: '2026-10-09T00:00:00.000Z', contentHash: hash }, hash, nowMs, false), 'due')
  assert.equal(classifyReviewCard({ state: 'REVIEW', stability: 14, dueAt: '2026-10-09T00:00:00.000Z', contentHash: hash }, hash, nowMs, true), 'mastered')
  assert.equal(classifyReviewCard({ state: 'REVIEW', stability: 10, dueAt: '2026-10-09T00:00:00.000Z', contentHash: hash }, 'different', nowMs, false), 'learning')
  assert.ok(computeRetrievability(10, 0) > 0.999)
  assert.ok(Math.abs(computeRetrievability(10, 10) - 0.9) < 0.001)
})

test('useReviewSession orders continuous stream by due (lowest R) -> new -> reviewing, requeues AGAIN/HARD, supports undo and source filter', () => {
  const nowMs = Date.parse('2026-10-10T10:00:00.000Z')
  const makeBlock = (id, sourceFileId = 'src-a') => ({
    id,
    subject: 'Math',
    subjectId: 'sub-1',
    title: id,
    content: `body-${id}`,
    time: '',
    source: sourceFileId,
    sourceFileId,
    version: 1,
    deletedAt: null,
  })
  const makeState = (id, overrides = {}) => ({
    knowledgeBlockId: id,
    subjectId: 'sub-1',
    knowledgeBlockVersion: 1,
    state: 'REVIEW',
    difficulty: 5.0,
    stability: 4.0,
    dueAt: '2026-10-09T00:00:00.000Z',
    lastReviewedAt: '2026-10-01T00:00:00.000Z',
    reps: 1,
    lapses: 0,
    lastEventId: null,
    contentHash: computeKnowledgeBlockContentHashSync({ content: `body-${id}` }),
    syncSeq: 1,
    version: 1,
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  })

  const blocks = [
    makeBlock('b-new', 'src-a'),
    makeBlock('b-due-low', 'src-a'),
    makeBlock('b-due-high', 'src-a'),
    makeBlock('b-rev', 'src-a'),
    makeBlock('b-mastered', 'src-a'),
    makeBlock('b-other-src', 'src-b'),
  ]
  const states = [
    makeState('b-due-low', { stability: 1.5, lastReviewedAt: '2026-10-01T00:00:00.000Z' }),
    makeState('b-due-high', { stability: 10.0, lastReviewedAt: '2026-10-09T00:00:00.000Z' }),
    makeState('b-rev', { stability: 6.0, dueAt: '2026-10-20T00:00:00.000Z' }),
    makeState('b-mastered', { stability: 40.0, dueAt: '2026-11-20T00:00:00.000Z' }),
    makeState('b-other-src', { stability: 2.0 }),
  ]

  const metas = buildReviewBlockMetas(blocks, states, null, nowMs)
  const session = useReviewSession()

  // continuous mode excludes mastered cards and writes real FSRS-6 schedules
  assert.equal(session.startSession(metas, { mode: 'continuous', sourceId: 'src-a' }), true)
  assert.equal(session.practiceOnly.value, false)
  assert.deepEqual(session.queue.value.map((item) => item.blockId), ['b-due-low', 'b-due-high', 'b-new', 'b-rev'])

  // AGAIN requeues at index 2 of remaining items
  const firstMeta = metas.find((m) => m.block.id === 'b-due-low')
  session.advanceAfterAction({
    item: session.currentItem.value,
    meta: firstMeta,
    rating: 'AGAIN',
    eventId: 'evt-1',
    scheduledDays: 0,
    nextState: firstMeta.state,
  })
  assert.deepEqual(session.queue.value.map((item) => item.blockId), ['b-due-high', 'b-new', 'b-due-low', 'b-rev'])
  assert.equal(session.queue.value[2].isRetry, true)

  // Undo restores exact queue and reveals card
  const undone = session.popUndoEntry()
  assert.equal(undone?.eventId, 'evt-1')
  assert.deepEqual(session.queue.value.map((item) => item.blockId), ['b-due-low', 'b-due-high', 'b-new', 'b-rev'])
  assert.equal(session.revealed.value, true)

  // pruneMissingBlocks removes deleted card cleanly
  session.pruneMissingBlocks(new Set(['b-due-high', 'b-new', 'b-rev', 'b-mastered']))
  assert.deepEqual(session.queue.value.map((item) => item.blockId), ['b-due-high', 'b-new', 'b-rev'])

  // appendWeakCards respects sourceFilterId and re-adds non-mastered cards from src-a only
  assert.equal(session.appendWeakCards(metas), true)
  assert.ok(session.queue.value.some((item) => item.blockId === 'b-due-low'))
  assert.ok(session.queue.value.every((item) => item.blockId !== 'b-other-src'))

  // practice mode includes all blocks (including mastered) and sets practiceOnly=true
  assert.equal(session.startSession(metas, { mode: 'practice', sourceId: 'src-a' }), true)
  assert.equal(session.practiceOnly.value, true)
  assert.deepEqual(session.queue.value.map((item) => item.blockId), ['b-due-low', 'b-due-high', 'b-new', 'b-rev', 'b-mastered'])
})
