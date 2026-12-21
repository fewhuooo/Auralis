import assert from 'node:assert/strict'
import { register } from 'node:module'
import { afterEach, test } from 'node:test'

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

const { createPinia, disposePinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useReviewStore } = await import('../src/store/useReviewStore.ts')
const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')
const {
  SyncScopeChangedError,
  computeKnowledgeBlockContentHashSync,
} = await import('../src/services/localCore.ts')

const activePiniaInstances = []

afterEach(() => {
  for (const pinia of activePiniaInstances.splice(0)) disposePinia(pinia)
})

function setupSession(suffix) {
  const pinia = createPinia()
  activePiniaInstances.push(pinia)
  setActivePinia(pinia)
  const authStore = useAuthStore()
  const userId = `review-store-user-${suffix}`
  const deviceId = `review-store-dev-${suffix}`
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: `tok-${suffix}`, refreshToken: `ref-${suffix}` },
    sessionId: `sess-${suffix}`,
    serverDeviceId: deviceId,
  })
  return { pinia, authStore, reviewStore: useReviewStore(), userId, deviceId }
}

test('useReviewStore updates cache in-place on submit/undo/settings and clears deleted subjects with scope ticket', async () => {
  await localDb.init()
  const { authStore, reviewStore, userId, deviceId } = setupSession(`crud-${Date.now()}`)
  const subjectId = `sub-store-${Date.now()}`
  const blockId = `kb-store-${Date.now()}`
  const content = 'Store FSRS-6 integration block'
  const contentHash = computeKnowledgeBlockContentHashSync({ content })

  const repo = await getLocalRepository(userId, deviceId)
  await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Store Subj' }, { version: 1 })
  await repo.upsert('KNOWLEDGE_BLOCK', blockId, { id: blockId, subjectId, title: 'Block', content }, { version: 1 })

  await reviewStore.loadSubjectStates(subjectId)
  assert.equal(reviewStore.isSubjectStatesLoaded(subjectId), true)
  assert.deepEqual(reviewStore.subjectStatesBySubjectId[subjectId], [])

  const submitted = await reviewStore.submitReviewAction({
    subjectId,
    knowledgeBlockId: blockId,
    knowledgeBlockVersion: 1,
    contentHash,
    action: 'REVIEW',
    rating: 'GOOD',
    durationSeconds: 8,
    reviewedAt: '2026-10-01T08:00:00.000Z',
  })
  assert.equal(submitted.state.state, 'REVIEW')
  assert.equal(reviewStore.subjectStatesBySubjectId[subjectId].length, 1)

  const undone = await reviewStore.undoReviewAction({
    subjectId,
    knowledgeBlockId: blockId,
    targetClientEventId: submitted.eventId,
  })
  assert.equal(undone.state, 'NEW')
  assert.equal(reviewStore.subjectStatesBySubjectId[subjectId][0].state, 'NEW')

  const setting = await reviewStore.updateSubjectSettings(subjectId, {
    courseEndDate: '2026-12-20',
    concluded: false,
  })
  assert.equal(setting.courseEndDate, '2026-12-20')
  assert.equal(reviewStore.subjectSettingsBySubjectId[subjectId].courseEndDate, '2026-12-20')

  const ticket = reviewStore.captureScopeTicket()
  assert.equal(reviewStore.clearDeletedSubject(subjectId, ticket), true)
  assert.equal(reviewStore.isSubjectStatesLoaded(subjectId), false)
  assert.equal(reviewStore.subjectSettingsBySubjectId[subjectId], undefined)

  // Session change invalidates prior ticket and rejects stale operations
  authStore.setSession({
    user: { id: `${userId}-other`, email: 'other@example.test' },
    tokens: { accessToken: 'tok-other', refreshToken: 'ref-other' },
    sessionId: `sess-other-${Date.now()}`,
    serverDeviceId: `${deviceId}-other`,
  })
  assert.equal(reviewStore.clearDeletedSubject(subjectId, ticket), false)
})

test('useReviewStore rejects mutations when unauthenticated and clears cached state on session switch', async () => {
  const { authStore, reviewStore } = setupSession(`fence-${Date.now()}`)
  reviewStore.subjectStatesBySubjectId['sub-x'] = []
  reviewStore.subjectStatesLoadedBySubjectId['sub-x'] = true

  authStore.clearSession()
  assert.deepEqual(reviewStore.subjectStatesBySubjectId, {})
  assert.equal(reviewStore.isSubjectStatesLoaded('sub-x'), false)
  await assert.rejects(
    () => reviewStore.loadSubjectStates('sub-x'),
    (error) => error instanceof SyncScopeChangedError,
  )
})
