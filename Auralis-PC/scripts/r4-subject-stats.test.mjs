import assert from 'node:assert/strict'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { afterEach, test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\\.(?:ts|js|mjs)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context);
  }
  return nextResolve(specifier, context);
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
const windowListeners = new Map()
globalThis.localStorage = testStorage
globalThis.window = {
  localStorage: testStorage,
  setInterval: () => 0,
  clearInterval: () => undefined,
  addEventListener(type, listener) {
    const listeners = windowListeners.get(type) ?? new Set()
    listeners.add(listener)
    windowListeners.set(type, listeners)
  },
  removeEventListener(type, listener) { windowListeners.get(type)?.delete(listener) },
  dispatchEvent(event) {
    for (const listener of windowListeners.get(event.type) ?? []) listener.call(this, event)
    return true
  },
}
if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class extends Event {
    constructor(type, init = {}) { super(type); this.detail = init.detail }
  }
}

const { createPinia, setActivePinia } = await import('pinia')
const { createRenderer, defineComponent, h, isRef, nextTick, ref } = await import('vue')
const { compileScript, parse } = await import('@vue/compiler-sfc')
const ts = (await import('typescript')).default
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useStatsStore } = await import('../src/store/useStatsStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { useSourceStore } = await import('../src/store/useSourceStore.ts')
const { useTaskStore } = await import('../src/store/useTaskStore.ts')
const request = (await import('../src/api/request.ts')).default
const {
  computeMasteryDistribution,
  dedupeActiveSubjectSources,
  detectLocalIanaTimeZone,
  formatCompactFocusDuration,
  summarizeFocusDuration,
} = await import('../src/utils/statsMetrics.ts')
const { localDb, getScopedSqlDatabase } = await import('../src/services/localDb.ts')
const { createLocalRepository } = await import('../src/services/localRepository.ts')
const { LocalQueryService } = await import('../src/services/localCore.ts')
const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
const { setLocale } = await import('../src/i18n.ts')
const { routerKey, routeLocationKey } = await import('vue-router')

const originalGet = request.get
const mountedApps = []

afterEach(() => {
  setLocale('zh-CN')
  for (const app of mountedApps.splice(0)) app.unmount()
  request.get = originalGet
})

function fixture(userId = 'stats-user-a') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: `${userId}-access`, refreshToken: `${userId}-refresh` },
    sessionId: `${userId}-session`,
    serverDeviceId: `${userId}-device`,
  })
  return { authStore, statsStore: useStatsStore(), pinia }
}

async function seedSubject(userId, deviceId, subjectId = `subject-${userId}`) {
  const sql = await localDb.init()
  const repository = createLocalRepository(userId, deviceId, { sql, schemaReady: Promise.resolve() })
  await repository.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Local subject' }, { version: 1, syncStatus: 'synced' })
  return repository
}

function hostNode(type, text = '') {
  return { type, text, props: {}, children: [], parent: null }
}

async function mountStatsPane(pinia, subjectId, options = {}) {
  const embedded = Boolean(options.embedded)
  const emittedOpenSource = []
  const routerPushes = []
  const routerReplaces = []
  const source = await readFile(new URL('../src/components/subject/SubjectStatsPane.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'SubjectStatsPane.vue' })
  const compiled = compileScript(descriptor, { id: 'subject-stats-pane-test', inlineTemplate: true })
  const javascript = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const generatedUrl = new URL(`../src/components/subject/.subject-stats-test-${Date.now()}-${Math.random()}.mjs`, import.meta.url)
  await writeFile(generatedUrl, javascript)
  let component
  try {
    component = (await import(generatedUrl.href)).default
  } finally {
    await unlink(generatedUrl)
  }
  const renderer = createRenderer({
    createElement: (type) => hostNode(type),
    createText: (text) => hostNode('#text', text),
    createComment: (text) => hostNode('#comment', text),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.text = text; node.children = [] },
    patchProp: (node, key, _previous, value) => { node.props[key] = value },
    insert: (node, parent, anchor = null) => {
      if (node.parent) {
        const previousIndex = node.parent.children.indexOf(node)
        if (previousIndex >= 0) node.parent.children.splice(previousIndex, 1)
      }
      node.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
    },
    remove: (node) => {
      if (!node.parent) return
      const index = node.parent.children.indexOf(node)
      if (index >= 0) node.parent.children.splice(index, 1)
      node.parent = null
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent ? node.parent.children[node.parent.children.indexOf(node) + 1] ?? null : null,
  })
  const app = isRef(subjectId)
    ? renderer.createApp(defineComponent({
      setup() {
        return () => h(component, {
          subjectId: subjectId.value,
          embedded,
          onOpenSource: (sourceId) => { emittedOpenSource.push(sourceId) },
        })
      },
    }))
    : renderer.createApp(component, {
      subjectId,
      embedded,
      onOpenSource: (sourceId) => { emittedOpenSource.push(sourceId) },
    })
  app.use(pinia)
  app.provide(routerKey, {
    push: async (target) => { routerPushes.push(target) },
    replace: async (target) => { routerReplaces.push(target) },
  })
  app.provide(routeLocationKey, { query: {} })
  const root = hostNode('root')
  app.mount(root)
  mountedApps.push(app)
  return { app, root, emittedOpenSource, routerPushes, routerReplaces }
}

function collectText(node) {
  return [node.text, ...node.children.map(collectText)].filter(Boolean).join(' ')
}

function findNodes(node, predicate) {
  const matched = predicate(node) ? [node] : []
  for (const child of node.children) {
    matched.push(...findNodes(child, predicate))
  }
  return matched
}

async function settleVue() {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function waitFor(predicate, message) {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  assert.fail(message)
}

function statsView(subjectId, count, days = 7, timeZone = 'UTC') {
  const toDate = new Date('2026-10-08T00:00:00.000Z')
  const fromDate = new Date(toDate)
  fromDate.setUTCDate(fromDate.getUTCDate() - days + 1)
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(fromDate)
    date.setUTCDate(date.getUTCDate() + index)
    return {
      date: date.toISOString().slice(0, 10),
      nonSkipReviewEventCount: 0,
      distinctReviewedKnowledgeBlockCount: 0,
      firstLearningKnowledgeBlockCount: 0,
      subsequentReviewKnowledgeBlockCount: 0,
      createdKnowledgeBlockCount: 0,
      completedTaskCount: 0,
      learningCompletionCount: 0,
      distinctStudiedKnowledgeBlockCount: 0,
    }
  })
  return {
    subjectId,
    generatedAt: '2026-10-08T00:00:00Z',
    timeZone,
    from: daily[0].date,
    to: '2026-10-08',
    overview: {
      fileSourceCount: count,
      textSourceCount: 2,
      urlSourceCount: 3,
      activeKnowledgeBlockCount: 8,
      activeTaskCount: 4,
      todoTaskCount: 1,
      inProgressTaskCount: 1,
      doneTaskCount: 1,
      cancelledTaskCount: 1,
      newLearningCount: 2,
      dueReviewCount: 3,
      scheduledReviewCount: 4,
      pendingLearningCount: 2,
      reviewingCount: 4,
      masteredCount: 2,
    },
    daily,
    ratingCounts: { againCount: 0, hardCount: 0, goodCount: 0, easyCount: 0 },
    historyCoverage: 'COMPLETE',
    pendingReviewCommandCount: 0,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

test('subject stats read local core data offline and never call the server aggregate', async () => {
  const { authStore, statsStore } = fixture('stats-offline-user')
  const subjectId = 'stats-offline-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await repository.upsert('KNOWLEDGE_BLOCK', 'stats-offline-kb', {
    id: 'stats-offline-kb', subjectId, title: 'Local block', content: 'offline body',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'stats-offline-source', {
    id: 'local-source', localSourceId: 'local-source', type: 'FILE', subjectId,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'stats-offline-task', {
    id: 'stats-offline-task', subjectId, status: 'TODO',
  }, { version: 1, syncStatus: 'synced' })
  let httpCalls = 0
  request.get = async () => { httpCalls += 1; throw new Error('network unavailable') }

  const result = await statsStore.loadSubjectStats(subjectId, { days: 7, timeZone: 'Asia/Hong_Kong' })

  assert.equal(httpCalls, 0)
  assert.equal(result.subjectId, subjectId)
  assert.equal(result.timeZone, 'Asia/Hong_Kong')
  assert.equal(result.overview.fileSourceCount, 1)
  assert.equal(result.overview.activeKnowledgeBlockCount, 1)
  assert.equal(result.overview.pendingLearningCount, 1)
  assert.equal(result.daily.length, 7)
  assert.equal(statsStore.subjectStatsStatus, 'success')
})

test('missing local subject data remains an error instead of fabricated zero statistics', async () => {
  const { statsStore } = fixture('stats-missing-user')

  await assert.rejects(statsStore.loadSubjectStats('not-on-this-device', { days: 7, timeZone: 'UTC' }), /本地学科资料暂不可用/)

  assert.equal(statsStore.subjectStats, null)
  assert.equal(statsStore.subjectStatsStatus, 'error')
  assert.match(statsStore.subjectStatsError, /本地学科资料暂不可用/)
})

test('a stale local statistics computation cannot replace the current account after A to B switch', async () => {
  const { authStore, statsStore } = fixture('stats-scope-user-a')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const originalCompute = LocalSubjectStats.compute
  const pending = deferred()
  LocalSubjectStats.compute = async () => pending.promise
  try {
    const loading = statsStore.loadSubjectStats('shared-subject', { days: 7, timeZone: 'UTC' })
    await waitFor(() => LocalSubjectStats.compute !== originalCompute && !!statsStore.subjectStatsStatus, 'local computation did not start')
    authStore.setSession({
      user: { id: 'stats-scope-user-b', email: 'b@example.test' },
      tokens: { accessToken: 'b-access', refreshToken: 'b-refresh' },
      sessionId: 'b-session', serverDeviceId: 'b-device',
    })
    pending.resolve(statsView('shared-subject', 99))
    await assert.rejects(loading)
    assert.equal(statsStore.subjectStats, null)
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('same-session token rotation keeps a local statistics read current', async () => {
  const { authStore, statsStore } = fixture('stats-token-user')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const originalCompute = LocalSubjectStats.compute
  const pending = deferred()
  LocalSubjectStats.compute = async () => pending.promise
  try {
    const loading = statsStore.loadSubjectStats('token-subject', { days: 7, timeZone: 'UTC' })
    authStore.applyRefresh({ accessToken: 'rotated-access', refreshToken: 'rotated-refresh' }, 'rotated-sid')
    pending.resolve(statsView('token-subject', 3))
    const result = await loading
    assert.equal(result.overview.fileSourceCount, 3)
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('a late result for an older local date range does not replace the selected range', async () => {
  const { statsStore } = fixture('stats-range-user')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const originalCompute = LocalSubjectStats.compute
  const seven = deferred()
  const thirty = deferred()
  LocalSubjectStats.compute = (_db, _user, _device, _subject, days) => days === 7 ? seven.promise : thirty.promise
  try {
    const loadingSeven = statsStore.loadSubjectStats('range-subject', { days: 7, timeZone: 'UTC' })
    const loadingThirty = statsStore.loadSubjectStats('range-subject', { days: 30, timeZone: 'UTC' })
    thirty.resolve(statsView('range-subject', 30, 30))
    await loadingThirty
    seven.resolve(statsView('range-subject', 7, 7))
    await loadingSeven
    assert.equal(statsStore.subjectStats.daily.length, 30)
    assert.equal(statsStore.subjectStats.overview.fileSourceCount, 30)
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('the stats pane reloads its local projection when core sync completes', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-sync-user')
  const subjectId = 'stats-sync-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const originalCompute = LocalSubjectStats.compute
  let computations = 0
  LocalSubjectStats.compute = async (...args) => {
    computations += 1
    return originalCompute(...args)
  }
  try {
    await mountStatsPane(pinia, subjectId)
    await waitFor(() => computations >= 1, 'stats pane did not load its local projection on mount')
    await settleVue()
    const syncStore = useSyncStore()
    syncStore.isPushing = true
    await nextTick()
    await repository.upsert('TASK', 'stats-sync-done-task', {
      id: 'stats-sync-done-task', subjectId, status: 'DONE', completedAt: new Date().toISOString(),
    }, { version: 1, syncStatus: 'synced' })
    syncStore.isPushing = false
    await waitFor(() => computations >= 2 && statsStore.subjectStats?.overview.doneTaskCount === 1,
      'stats pane did not refresh after sync completion')
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('review update refresh is account-fenced and the pane detaches its listener on unmount', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-event-user')
  const subjectId = 'stats-event-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const originalCompute = LocalSubjectStats.compute
  let computations = 0
  LocalSubjectStats.compute = async (...args) => {
    computations += 1
    return originalCompute(...args)
  }
  try {
    const { app } = await mountStatsPane(pinia, subjectId)
    await waitFor(() => computations >= 1, 'stats pane did not load on mount')
    await settleVue()
    await repository.upsert('TASK', 'stats-event-task-1', {
      id: 'stats-event-task-1', subjectId, status: 'DONE', completedAt: new Date().toISOString(),
    }, { version: 1, syncStatus: 'synced' })
    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId })
    await waitFor(() => computations >= 2 && statsStore.subjectStats?.overview.doneTaskCount === 1,
      'current-scope review event did not refresh stats')

    await repository.upsert('TASK', 'stats-event-task-2', {
      id: 'stats-event-task-2', subjectId, status: 'DONE', completedAt: new Date().toISOString(),
    }, { version: 1, syncStatus: 'synced' })
    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId: 'other-subject' })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(computations, 2, 'an unrelated subject projection event must not trigger a pane refresh')
    assert.equal(statsStore.subjectStats.overview.doneTaskCount, 1)

    app.unmount()
    mountedApps.splice(mountedApps.indexOf(app), 1)
    await repository.upsert('TASK', 'stats-event-task-3', {
      id: 'stats-event-task-3', subjectId, status: 'DONE', completedAt: new Date().toISOString(),
    }, { version: 1, syncStatus: 'synced' })
    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(computations, 2, 'the unmounted pane no longer listens for review updates')
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('stats pane styles never hide notice banners and template excludes focus aggregates', async () => {
  const source = await readFile(new URL('../src/components/subject/SubjectStatsPane.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'SubjectStatsPane.vue' })
  assert.doesNotMatch(source, /subject-stats__notice--hidden/)
  for (const styleBlock of descriptor.styles) {
    const noticeRule = styleBlock.content.match(/\.subject-stats__notice\s*\{[^}]*\}/)
    assert.ok(!noticeRule || !/display\s*:\s*none/i.test(noticeRule[0]), '.subject-stats__notice must stay visible')
  }
  assert.doesNotMatch(source, /focusSeconds|focusCompletedCount/)
})

test('stats pane renders locally computed subject totals', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-render-user')
  const subjectId = 'stats-render-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const block = { id: 'stats-render-kb', subjectId, title: 'Rendered local block', content: 'body' }
  await repository.upsert('KNOWLEDGE_BLOCK', 'stats-render-kb', {
    ...block,
  }, { version: 1, syncStatus: 'synced' })
  const { LocalReviewService } = await import('../src/services/localReviewService.ts')
  const reviewService = new LocalReviewService(getScopedSqlDatabase(authStore.user.id, authStore.serverDeviceId), repository)
  const contentHash = Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(block.content),
  )), value => value.toString(16).padStart(2, '0')).join('')
  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, block.id, {
    knowledgeBlockId: block.id, knowledgeBlockVersion: 1, protocolVersion: 2,
    state: null, commands: [], effectiveReviews: [],
  }, [])
  const occurredAt = new Date().toISOString()
  await reviewService.executeCommand(authStore.user.id, authStore.serverDeviceId, block.id,
    'stats-render-learning-command', 'LEARNING_COMPLETED', null, occurredAt, 0, contentHash, {
      clientCommandId: 'stats-render-learning-command', knowledgeBlockId: block.id,
      knowledgeBlockVersion: 1, baseVersion: 0, contentHash, occurredAt, expectedStateAbsent: true,
    }, subjectId)
  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(() => statsStore.subjectStatsStatus === 'success', 'stats pane did not finish local calculation')
  await settleVue()

  const rendered = collectText(root)
  assert.equal(statsStore.subjectStats.pendingReviewCommandCount, 1)
  assert.match(rendered, /待学习/)
  assert.match(rendered, /等待联网同步/,
    'pending review intent notice and locally computed stats stay visible in the same stats branch')
  assert.match(rendered, /1/)
  assert.doesNotMatch(rendered, /focusSeconds|focusCompletedCount/)
})

test('stats pane renders line chart trend, current-subject material cards, and task completion summary', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-cards-user')
  const subjectId = 'stats-cards-subject'
  const otherSubjectId = 'stats-cards-other-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, otherSubjectId)

  await repository.upsert('SOURCE', 'src-target-pdf', {
    id: 'src-target-pdf',
    title: '算法讲义.pdf',
    type: 'FILE',
    assetSizeBytes: 2_097_152,
    subjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-target-text', {
    id: 'src-target-text',
    title: '课堂摘要笔记',
    type: 'TEXT',
    subjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-target-plain-file', {
    id: 'src-target-plain-file',
    title: '复习要点清单',
    type: 'FILE',
    subjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-other-pdf', {
    id: 'src-other-pdf',
    title: '无关科目资料.pdf',
    type: 'FILE',
    subjectId: otherSubjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  await repository.upsert('TASK', 'task-target-todo', {
    id: 'task-target-todo',
    subjectId,
    title: '复盘二分查找模板',
    status: 'TODO',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-target-done', {
    id: 'task-target-done',
    subjectId,
    title: '整理图论笔记',
    status: 'DONE',
    completedAt: new Date().toISOString(),
    durationMinutes: 45,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-other', {
    id: 'task-other',
    subjectId: otherSubjectId,
    title: '其他学科任务',
    status: 'TODO',
    durationMinutes: 25,
  }, { version: 1, syncStatus: 'synced' })

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success'
      && collectText(root).includes('算法讲义.pdf')
      && collectText(root).includes('复盘二分查找模板'),
    'stats pane did not hydrate materials and tasks',
  )
  await settleVue()

  const rendered = collectText(root)
  const hasSvgLineChart = (node) => node.type === 'svg'
    && (node.props.class === 'subject-stats__line-svg' || node.children.some((child) => child.type === 'path'))
  const treeHasLineChart = (node) => hasSvgLineChart(node) || node.children.some(treeHasLineChart)

  assert.equal(treeHasLineChart(root), true, 'trend section must render an SVG line chart')
  assert.match(rendered, /PDF/)
  assert.match(rendered, /TEXT/)
  assert.match(rendered, /FILE/)
  assert.match(rendered, /2\.0 MB/)
  assert.match(rendered, /算法讲义\.pdf/)
  assert.doesNotMatch(rendered, /APPLI|TEXT\/|未命名资料/)
  assert.doesNotMatch(rendered, /无关科目资料\.pdf/)
  assert.match(rendered, /复盘二分查找模板/)
  assert.match(rendered, /整理图论笔记/)
  assert.match(rendered, /1 \/ 2 已完成/)
  assert.doesNotMatch(rendered, /其他学科任务/)
})

test('SubjectStatsPane visibly renders both incomplete-history and pending-review notice banners without hidden CSS classes', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-notices-visible-user')
  const subjectId = 'stats-notices-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const block = { id: 'kb-notice-1', subjectId, title: 'Incomplete Notice Block', content: 'body' }
  await repository.upsert('KNOWLEDGE_BLOCK', block.id, block, { version: 1, syncStatus: 'synced' })

  const { LocalReviewService, computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const reviewService = new LocalReviewService(getScopedSqlDatabase(authStore.user.id, authStore.serverDeviceId), repository)
  const contentHash = await computeKnowledgeBlockContentHash(block)
  const nowIso = new Date().toISOString()
  await reviewService.executeCommand(
    authStore.user.id,
    authStore.serverDeviceId,
    block.id,
    'cmd-notice-pending-1',
    'LEARNING_COMPLETED',
    null,
    nowIso,
    0,
    contentHash,
    {
      clientCommandId: 'cmd-notice-pending-1',
      knowledgeBlockId: block.id,
      action: 'LEARNING_COMPLETED',
      occurredAt: nowIso,
      baseVersion: 0,
      knowledgeBlockVersion: 1,
      contentHash,
      expectedStateAbsent: true,
    },
    subjectId,
  )

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(root).includes('等待联网同步'),
    'stats pane did not render notice banners',
  )
  await settleVue()

  const noticeNodes = findNodes(root, (node) => String(node.props?.class ?? '').includes('subject-stats__notice'))
  assert.equal(noticeNodes.length, 2)
  for (const node of noticeNodes) {
    assert.equal(String(node.props.class).includes('subject-stats__notice--hidden'), false)
  }
  const noticeText = noticeNodes.map(collectText).join('\n')
  assert.match(noticeText, /当前设备历史复习记录未完全同步，趋势图仅统计当前已有记录。/)
  assert.match(noticeText, /等待联网同步/)
})

test('standalone material click emits open-source without router replace while embedded mode navigates via router push', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-open-source-user')
  const subjectId = 'open-source-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await repository.upsert('SOURCE', 'src-open-1', {
    id: 'src-open-1',
    title: '线性代数讲义.pdf',
    type: 'FILE',
    assetSizeBytes: 1024,
    subjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  const standalone = await mountStatsPane(pinia, subjectId, { embedded: false })
  await waitFor(() => collectText(standalone.root).includes('线性代数讲义.pdf'), 'standalone material did not render')
  const [standaloneCard] = findNodes(
    standalone.root,
    (node) => node.type === 'button' && collectText(node).includes('线性代数讲义.pdf'),
  )
  assert.ok(standaloneCard)
  standaloneCard.props.onClick()
  assert.deepEqual(standalone.emittedOpenSource, ['src-open-1'])
  assert.equal(standalone.routerReplaces.length, 0)

  const embedded = await mountStatsPane(pinia, subjectId, { embedded: true })
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(embedded.root).includes('线性代数讲义.pdf'),
    'embedded material did not render',
  )
  const [embeddedCard] = findNodes(
    embedded.root,
    (node) => node.type === 'button' && collectText(node).includes('线性代数讲义.pdf'),
  )
  assert.ok(embeddedCard)
  embeddedCard.props.onClick()
  assert.equal(embedded.emittedOpenSource.length, 0)
  assert.deepEqual(embedded.routerPushes, [{
    path: `/subject/${encodeURIComponent(subjectId)}`,
    query: { sourceId: 'src-open-1' },
  }])
})

test('account switch clears stale material and task collections across shared subject ids', async () => {
  const { authStore, pinia } = fixture('stats-account-switch-a')
  const subjectId = 'shared-subject-cards'
  const repoA = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await repoA.upsert('SOURCE', 'src-acct-a', {
    id: 'src-acct-a',
    title: '账号A专有讲义.pdf',
    type: 'FILE',
    subjectId,
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repoA.upsert('TASK', 'task-acct-a', {
    id: 'task-acct-a',
    subjectId,
    title: '账号A待办任务',
    status: 'TODO',
    durationMinutes: 25,
  }, { version: 1, syncStatus: 'synced' })

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => collectText(root).includes('账号A专有讲义.pdf') && collectText(root).includes('账号A待办任务'),
    'account A items did not render',
  )

  await seedSubject('stats-account-switch-b', 'stats-account-switch-b-device', subjectId)
  authStore.setSession({
    user: { id: 'stats-account-switch-b', email: 'b@example.test' },
    tokens: { accessToken: 'b-access', refreshToken: 'b-refresh' },
    sessionId: 'stats-account-switch-b-session',
    serverDeviceId: 'stats-account-switch-b-device',
  })

  const sourceStore = useSourceStore()
  const taskStore = useTaskStore()
  await waitFor(
    () => sourceStore.sources.length === 0 && taskStore.allTasks.length === 0 && !collectText(root).includes('账号A专有讲义.pdf'),
    'account switch did not clear stale account A materials and tasks',
  )
  await settleVue()

  const textAfterSwitch = collectText(root)
  assert.doesNotMatch(textAfterSwitch, /账号A专有讲义\.pdf|账号A待办任务/)
  assert.match(textAfterSwitch, /暂无学习资料/)
  assert.match(textAfterSwitch, /暂无关联任务/)
})

test('task checkbox toggles completion, enforces scheduled lock, and surfaces update errors', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-task-toggle-user')
  const subjectId = 'task-toggle-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)

  await repository.upsert('TASK', 'task-unlocked', {
    id: 'task-unlocked',
    subjectId,
    title: '完成课后习题一',
    status: 'TODO',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-locked', {
    id: 'task-locked',
    subjectId,
    title: '已过期锁定排期',
    status: 'DONE',
    scheduledAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    completedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => collectText(root).includes('完成课后习题一') && collectText(root).includes('已过期锁定排期'),
    'subject tasks did not hydrate',
  )
  await settleVue()

  const [lockedCheckbox] = findNodes(
    root,
    (node) => node.type === 'button' && node.props['aria-label'] === '取消完成 已过期锁定排期',
  )
  assert.ok(lockedCheckbox)
  assert.equal(Boolean(lockedCheckbox.props.disabled), true, 'expired scheduled completed task must be disabled')
  await lockedCheckbox.props.onClick()
  const lockedRowAfter = await repository.read('TASK', 'task-locked')
  assert.equal(lockedRowAfter?.value?.status, 'DONE')

  const [unlockedCheckbox] = findNodes(
    root,
    (node) => node.type === 'button' && node.props['aria-label'] === '完成 完成课后习题一',
  )
  assert.ok(unlockedCheckbox)
  assert.equal(Boolean(unlockedCheckbox.props.disabled), false)
  await unlockedCheckbox.props.onClick()

  const taskStore = useTaskStore()
  await waitFor(
    () => taskStore.allTasks.find((item) => item.id === 'task-unlocked')?.status === 'completed',
    'unlocked task status did not update to completed',
  )
  const unlockedRowAfter = await repository.read('TASK', 'task-unlocked')
  assert.equal(unlockedRowAfter?.value?.status, 'DONE')
  await waitFor(() => statsStore.subjectStats?.overview.doneTaskCount === 2, 'subject stats did not refresh after toggle')
  await settleVue()
  assert.match(collectText(root), /2 \/ 2 已完成/)

  const originalUpdateTaskStatus = taskStore.updateTaskStatus
  taskStore.updateTaskStatus = async () => {
    throw new Error('任务状态更新被拒绝')
  }
  try {
    const [retryCheckbox] = findNodes(
      root,
      (node) => node.type === 'button' && node.props['aria-label'] === '取消完成 完成课后习题一',
    )
    assert.ok(retryCheckbox)
    await retryCheckbox.props.onClick()
    await settleVue()
    const [errorBanner] = findNodes(
      root,
      (node) => node.type === 'div' && node.props.role === 'alert' && collectText(node).includes('任务状态更新被拒绝'),
    )
    assert.ok(errorBanner, 'failed task toggle must display inline alert feedback')
  } finally {
    taskStore.updateTaskStatus = originalUpdateTaskStatus
  }
})

test('useStatsStore fences dashboard overview/weekly against account switch and reads local SQLite cleanly', async () => {
  const { authStore, statsStore } = fixture('stats-dash-a')
  const originalGetSummary = LocalQueryService.prototype.getDashboardSummary
  let resolveA
  const queries = []

  LocalQueryService.prototype.getDashboardSummary = async function (userId, deviceId, options = {}) {
    queries.push({ userId, deviceId, options })
    if (userId === 'stats-dash-a') {
      return new Promise((_resolve, reject) => {
        resolveA = () => reject(new Error('stale A error'))
      })
    }
    return {
      overview: {
        activeKnowledgeBlocks: 5,
        activeTasks: 2,
        dueReviews: 1,
        completedReviewEvents: 0,
        activeSources: 1,
        focusSeconds: 1800,
        focusCompletedCount: 1,
      },
      weekly: {
        from: options.weekFrom,
        to: options.weekTo,
        timeZone: options.timeZone,
        days: [{ date: options.weekFrom, reviewedCount: 0, studySeconds: 1800, focusSeconds: 1800, focusCompletedCount: 1, completedTaskCount: 0, createdKnowledgeCount: 3 }],
      },
      todayFocus: { date: options.weekFrom, timeZone: options.timeZone, completedCount: 1, completedSeconds: 1800, activeRunningSeconds: 0, totalSeconds: 1800 },
      dueBySubject: {},
      pendingSyncCount: 0,
    }
  }

  try {
    const pendingA = statsStore.loadDashboard().catch(() => 'failed-a')
    await waitFor(() => queries.length === 1, 'dashboard query A did not start')
    assert.equal(statsStore.isLoading, true)
    const expectedMonday = new Date()
    expectedMonday.setDate(expectedMonday.getDate() - ((expectedMonday.getDay() || 7) - 1))
    const pad = (n) => String(n).padStart(2, '0')
    assert.equal(
      queries[0].options.weekFrom,
      `${expectedMonday.getFullYear()}-${pad(expectedMonday.getMonth() + 1)}-${pad(expectedMonday.getDate())}`,
    )
    assert.equal(queries[0].options.timeZone, detectLocalIanaTimeZone())

    authStore.setSession({
      user: { id: 'stats-dash-b', email: 'stats-dash-b@example.test' },
      tokens: { accessToken: 'b-access', refreshToken: 'b-refresh' },
      sessionId: 'b-session',
      serverDeviceId: 'b-device',
    })
    assert.equal(statsStore.isLoading, false)
    assert.equal(statsStore.lastError, null)
    assert.equal(statsStore.overview.activeTasks, 0)

    const pendingB = statsStore.loadDashboard()
    resolveA()
    await pendingA
    await pendingB

    assert.equal(statsStore.isLoading, false)
    assert.equal(statsStore.lastError, null)
    assert.equal(statsStore.overview.activeTasks, 2)
    assert.equal(statsStore.weekly.days.length, 1)
  } finally {
    LocalQueryService.prototype.getDashboardSummary = originalGetSummary
  }
})

test('completing a task via useTaskStore persists completedAt so LocalSubjectStats computes COMPLETE daily counts', async () => {
  const { authStore, statsStore } = fixture('stats-task-completed-at')
  const subjectId = 'stats-completed-at-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const syncStore = useSyncStore()
  syncStore.requestBackgroundSync = () => undefined

  const taskStore = useTaskStore()
  const taskId = await taskStore.addTask({
    subjectId,
    title: 'Verify completedAt stats',
    status: 'pending',
    durationMinutes: 30,
  })
  await taskStore.updateTaskStatus(taskId, 'completed')

  const persisted = await repository.read('TASK', taskId)
  assert.equal(persisted?.value.status, 'DONE')
  assert.equal(typeof persisted?.value.completedAt, 'string')
  assert.equal(Number.isFinite(Date.parse(persisted?.value.completedAt)), true)

  const stats = await statsStore.loadSubjectStats(subjectId, { days: 7, timeZone: 'UTC' })
  assert.equal(stats.historyCoverage, 'COMPLETE')
  assert.equal(stats.overview.doneTaskCount, 1)
  assert.equal(stats.daily.reduce((sum, day) => sum + day.completedTaskCount, 0), 1)
})

test('LocalSubjectStats counts future-due reviewing block with valid pendingReviewId as dueReviewCount', async () => {
  const { authStore, statsStore } = fixture('stats-pending-due-user')
  const subjectId = 'stats-pending-due-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const block = { id: 'stats-pending-due-kb', subjectId, title: 'Pending selection block', content: 'pending-selection-body' }
  await repository.upsert('KNOWLEDGE_BLOCK', block.id, block, { version: 1, syncStatus: 'synced' })

  const { LocalReviewService, computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const reviewService = new LocalReviewService(getScopedSqlDatabase(authStore.user.id, authStore.serverDeviceId), repository)
  const contentHash = await computeKnowledgeBlockContentHash(block)

  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, block.id, {
    knowledgeBlockId: block.id,
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: block.id,
      dueAt: '2099-01-01T00:00:00.000Z',
      version: 2,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'EARLY_RECALL',
      lastPracticeAt: '2026-10-01T00:00:00.000Z',
      lastReviewId: 'rev-prev',
      pendingReviewId: 'rev-pending-1',
      contentHash,
    },
    commands: [],
    effectiveReviews: [{
      reviewId: 'rev-pending-1',
      knowledgeBlockId: block.id,
      rating: null,
      selectedRating: 'GOOD',
      resolution: null,
      schedulingBaseline: {
        dueAt: '2026-10-01T00:00:00.000Z',
        stableSuccessCount: 1,
        nextReviewStage: 'EARLY_RECALL',
        needsLearning: false,
        mastered: false,
      },
      selectedAt: '2026-10-02T00:00:00.000Z',
      resolvedAt: null,
    }],
  }, [])

  const stats = await statsStore.loadSubjectStats(subjectId, { days: 7, timeZone: 'UTC' })
  assert.equal(stats.overview.reviewingCount, 1)
  assert.equal(stats.overview.dueReviewCount, 1)
  assert.equal(stats.overview.scheduledReviewCount, 0)
})

test('SubjectStatsPane excludes cancelled tasks from totalTasks and hides summary bar when only cancelled tasks exist', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-cancelled-task-user')
  const subjectA = 'stats-cancelled-mixed'
  const subjectB = 'stats-cancelled-only'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectA)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectB)

  await repository.upsert('TASK', 'task-mixed-done', {
    id: 'task-mixed-done', subjectId: subjectA, title: 'Active Done', status: 'DONE',
    completedAt: new Date().toISOString(), durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-mixed-cancelled', {
    id: 'task-mixed-cancelled', subjectId: subjectA, title: 'Cancelled Noise', status: 'CANCELLED',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })

  await repository.upsert('TASK', 'task-only-cancelled', {
    id: 'task-only-cancelled', subjectId: subjectB, title: 'Only Cancelled', status: 'CANCELLED',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })

  const mixed = await mountStatsPane(pinia, subjectA)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(mixed.root).includes('Active Done'),
    'mixed task subject did not render',
  )
  await settleVue()
  const mixedText = collectText(mixed.root)
  assert.match(mixedText, /1 \/ 1 已完成/)
  assert.doesNotMatch(mixedText, /1 \/ 2 已完成/)
  assert.doesNotMatch(mixedText, /已取消/)

  const onlyCancelled = await mountStatsPane(pinia, subjectB)
  await waitFor(
    () => statsStore.subjectStats?.subjectId === subjectB && collectText(onlyCancelled.root).includes('暂无关联任务'),
    'cancelled-only task subject did not render empty state',
  )
  await settleVue()
  const cancelledOnlyText = collectText(onlyCancelled.root)
  assert.match(cancelledOnlyText, /0 项/)
  assert.doesNotMatch(cancelledOnlyText, /0 \/ 1 已完成/)
})

test('SubjectStatsPane drops displayedMaterialCount to 0 on last file deletion and refreshes live via projection change', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-material-live-user')
  const subjectId = 'stats-material-live-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')

  await repository.upsert('SOURCE', 'src-live-1', {
    id: 'src-live-1', title: '实时资料.pdf', type: 'FILE', subjectId, ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => collectText(root).includes('实时资料.pdf') && collectText(root).includes('1 份'),
    'initial live material did not render',
  )

  await repository.upsert('SOURCE', 'src-live-1', {
    id: 'src-live-1', title: '实时资料.pdf', type: 'FILE', subjectId, ingestionStatus: 'READY',
  }, { version: 2, deletedAt: new Date().toISOString(), syncStatus: 'synced' })
  publishProjectionChange({ resourceTypes: new Set(['SOURCE']) })

  await waitFor(
    () => collectText(root).includes('0 份') && collectText(root).includes('暂无学习资料'),
    'material count did not drop to 0 after projection change',
  )
  assert.equal(statsStore.subjectStats?.overview.fileSourceCount, 0)
})

test('SubjectStatsPane reuses hydrated collections across in-place subject switches', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-switch-no-flicker')
  const subjectA = 'switch-subj-a'
  const subjectB = 'switch-subj-b'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectA)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectB)

  await repository.upsert('SOURCE', 'src-a', {
    id: 'src-a', title: '学科A讲义.pdf', type: 'FILE', subjectId: subjectA, ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-b', {
    id: 'src-b', title: '学科B讲义.pdf', type: 'FILE', subjectId: subjectB, ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  const sourceStore = useSourceStore()
  const taskStore = useTaskStore()
  const originalRefreshSources = sourceStore.refreshLocalProjection
  const originalLoadTasks = taskStore.loadLocalTasks
  let sourceRefreshCalls = 0
  let taskLoadCalls = 0
  sourceStore.refreshLocalProjection = async (...args) => {
    sourceRefreshCalls += 1
    return originalRefreshSources.apply(sourceStore, args)
  }
  taskStore.loadLocalTasks = async (...args) => {
    taskLoadCalls += 1
    return originalLoadTasks.apply(taskStore, args)
  }

  try {
    const subjectIdRef = ref(subjectA)
    const { root } = await mountStatsPane(pinia, subjectIdRef)
    await waitFor(
      () => statsStore.subjectStats?.subjectId === subjectA && collectText(root).includes('学科A讲义.pdf'),
      'subject A stats did not render',
    )
    assert.equal(sourceRefreshCalls, 1)
    assert.equal(taskLoadCalls, 1)

    subjectIdRef.value = subjectB
    await waitFor(
      () => statsStore.subjectStats?.subjectId === subjectB && collectText(root).includes('学科B讲义.pdf'),
      'subject B stats did not render after in-place switch',
    )
    await settleVue()
    assert.equal(sourceRefreshCalls, 1, 'subject switch under same session must not re-hydrate sources')
    assert.equal(taskLoadCalls, 1, 'subject switch under same session must not re-hydrate tasks')
  } finally {
    sourceStore.refreshLocalProjection = originalRefreshSources
    taskStore.loadLocalTasks = originalLoadTasks
  }
})

test('SubjectStatsPane invalidates cachedCurrentStats on projection refresh and clears lastValidStats on switch error', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-cache-invalidation')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const subjectA = 'cache-subj-a'
  const subjectB = 'cache-subj-b'
  const missingSubject = 'cache-subj-missing'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectA)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectB)
  await repository.upsert('SOURCE', 'cache-src-a', {
    id: 'cache-src-a', title: '缓存科目A.pdf', type: 'FILE', subjectId: subjectA, ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'cache-src-b', {
    id: 'cache-src-b', title: '缓存科目B.pdf', type: 'FILE', subjectId: subjectB, ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  const subjectIdRef = ref(subjectA)
  const { root } = await mountStatsPane(pinia, subjectIdRef)
  await waitFor(
    () => statsStore.subjectStats?.subjectId === subjectA && collectText(root).includes('缓存科目A.pdf'),
    'subject A did not render',
  )

  subjectIdRef.value = subjectB
  await waitFor(
    () => statsStore.subjectStats?.subjectId === subjectB && collectText(root).includes('缓存科目B.pdf'),
    'subject B did not render',
  )

  // Return to subject A so statsCache populates & serves cachedCurrentStats cleanly
  subjectIdRef.value = subjectA
  await waitFor(
    () => statsStore.subjectStats?.subjectId === subjectA && collectText(root).includes('缓存科目A.pdf'),
    'subject A revisit did not render',
  )

  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const originalCompute = LocalSubjectStats.compute
  LocalSubjectStats.compute = async () => {
    throw new Error('local stats recompute failed')
  }
  try {
    // Publishing a local review update clears cachedCurrentStats + invalidates store stats;
    // when recompute fails, stats must fall through to the !stats error state rather than serving stale cache
    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId: subjectA })
    await waitFor(
      () => statsStore.subjectStatsStatus === 'error' && collectText(root).includes('local stats recompute failed'),
      'failed invalidated reload did not surface error UI',
    )
    assert.equal(collectText(root).includes('统计刷新失败，当前显示上次成功的数据'), false)
  } finally {
    LocalSubjectStats.compute = originalCompute
  }

  // Restore healthy stats on A, then switch to an uncached missing subject that errors;
  // lastValidStats from A must clear to !stats rather than displaying A's metrics alongside missing-subject errors
  publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId: subjectA })
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && statsStore.subjectStats?.subjectId === subjectA,
    'subject A did not recover',
  )

  subjectIdRef.value = missingSubject
  await waitFor(
    () => statsStore.subjectStatsStatus === 'error' && collectText(root).includes('本地学科资料暂不可用'),
    'missing subject switch did not transition from lastValidStats to !stats error',
  )
  assert.equal(collectText(root).includes('统计刷新失败，当前显示上次成功的数据'), false)
})

test('statsMetrics unifies largest-remainder mastery rounding, floored focus durations, IANA timezone detection, and canonical source deduplication', () => {
  assert.deepEqual(computeMasteryDistribution(0, 0, 0), {
    total: 0,
    pendingPct: 0,
    reviewingPct: 0,
    masteredPct: 0,
  })
  assert.deepEqual(computeMasteryDistribution(0, 1, 199), {
    total: 200,
    pendingPct: 0,
    reviewingPct: 0,
    masteredPct: 100,
  })
  assert.deepEqual(computeMasteryDistribution(0, 1, 7), {
    total: 8,
    pendingPct: 0,
    reviewingPct: 12,
    masteredPct: 88,
  })
  assert.deepEqual(computeMasteryDistribution(1, 2, 3), {
    total: 6,
    pendingPct: 17,
    reviewingPct: 33,
    masteredPct: 50,
  })
  assert.deepEqual(computeMasteryDistribution(1, 1, 1), {
    total: 3,
    pendingPct: 33,
    reviewingPct: 33,
    masteredPct: 34,
  })

  assert.deepEqual(summarizeFocusDuration(0), { kind: 'zero', hours: 0, minutes: 0 })
  assert.deepEqual(summarizeFocusDuration(59), { kind: 'under_minute', hours: 0, minutes: 0 })
  assert.deepEqual(summarizeFocusDuration(119), { kind: 'minutes', hours: 0, minutes: 1 })
  assert.deepEqual(summarizeFocusDuration(3600), { kind: 'hours_only', hours: 1, minutes: 0 })
  assert.deepEqual(summarizeFocusDuration(5459), { kind: 'hours_minutes', hours: 1, minutes: 30 })

  assert.equal(formatCompactFocusDuration(0), '0m')
  assert.equal(formatCompactFocusDuration(1), '<1m')
  assert.equal(formatCompactFocusDuration(59), '<1m')
  assert.equal(formatCompactFocusDuration(60), '1m')
  assert.equal(formatCompactFocusDuration(119), '1m')
  assert.equal(formatCompactFocusDuration(3600), '1h')
  assert.equal(formatCompactFocusDuration(5400), '1h 30m')

  const tz = detectLocalIanaTimeZone()
  if (tz !== undefined) {
    assert.ok(tz.length > 0)
  }

  const deduped = dedupeActiveSubjectSources([
    { id: 'src-local-1', subjectId: 'sub-a', type: 'FILE', serverSourceId: 'srv-1' },
    { id: 'srv-1', subjectId: 'sub-a', type: 'FILE' },
    { id: 'src-alias-2', subjectId: 'sub-a', type: 'url', localSourceId: 'src-local-1' },
    { id: 'src-deleted', subjectId: 'sub-a', type: 'FILE', deletedAt: '2026-11-30T00:00:00Z' },
    { id: 'src-unknown', subjectId: 'sub-a', type: 'NOTE' },
    { id: 'src-other-sub', subjectId: 'sub-b', type: 'TEXT' },
    { id: 'src-text-a', subjectId: 'sub-a', type: 'TEXT' },
  ], 'sub-a')
  assert.deepEqual(deduped.map((item) => item.id), ['src-local-1', 'src-text-a'])
})

test('SubjectStatsPane unifies mastery distribution, uses 复习中 & 今日活跃 labels, and emits canonical reviewState deep links', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-unified-terms-user')
  const subjectId = 'stats-unified-terms-subject'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const { LocalReviewService, computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const reviewService = new LocalReviewService(getScopedSqlDatabase(authStore.user.id, authStore.serverDeviceId), repository)

  const futureIso = '2099-01-01T00:00:00.000Z'
  const nowIso = new Date().toISOString()

  const reviewingBlock = { id: 'kb-rev-only', subjectId, title: 'Reviewing Block', content: 'rev-body' }
  await repository.upsert('KNOWLEDGE_BLOCK', reviewingBlock.id, reviewingBlock, { version: 1, syncStatus: 'synced' })
  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, reviewingBlock.id, {
    knowledgeBlockId: reviewingBlock.id,
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: reviewingBlock.id,
      dueAt: futureIso,
      version: 2,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'EARLY_RECALL',
      lastPracticeAt: nowIso,
      lastReviewId: 'rev-event-1',
      pendingReviewId: null,
      contentHash: await computeKnowledgeBlockContentHash(reviewingBlock),
    },
    commands: [{
      commandId: 'srv-cmd-learn-1',
      clientCommandId: 'cmd-learn-1',
      knowledgeBlockId: reviewingBlock.id,
      action: 'LEARNING_COMPLETED',
      occurredAt: nowIso,
      knowledgeBlockVersion: 1,
      baseVersion: 0,
    }],
    effectiveReviews: [{
      reviewId: 'rev-event-1',
      knowledgeBlockId: reviewingBlock.id,
      rating: 'GOOD',
      effectiveRating: 'GOOD',
      selectedRating: 'GOOD',
      resolution: 'CONFIRMED',
      selectedAt: nowIso,
      resolvedAt: nowIso,
    }],
  })

  for (let idx = 0; idx < 7; idx += 1) {
    const masteredBlock = { id: `kb-mast-${idx}`, subjectId, title: `Mastered ${idx}`, content: `mast-body-${idx}` }
    await repository.upsert('KNOWLEDGE_BLOCK', masteredBlock.id, masteredBlock, { version: 1, syncStatus: 'synced' })
    await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, masteredBlock.id, {
      knowledgeBlockId: masteredBlock.id,
      knowledgeBlockVersion: 1,
      protocolVersion: 2,
      state: {
        knowledgeBlockId: masteredBlock.id,
        dueAt: futureIso,
        version: 4,
        knowledgeBlockVersion: 1,
        needsLearning: false,
        mastered: true,
        stableSuccessCount: 3,
        nextReviewStage: null,
        lastPracticeAt: nowIso,
        lastReviewId: `mast-rev-${idx}`,
        pendingReviewId: null,
        contentHash: await computeKnowledgeBlockContentHash(masteredBlock),
      },
      commands: [],
      effectiveReviews: [],
    })
  }

  const { root, routerReplaces } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(root).includes('复习中 12%'),
    'stats pane did not render unified largest-remainder distribution and 复习中 label',
  )
  await settleVue()

  const text = collectText(root)
  assert.match(text, /88\s*%/)
  assert.match(text, /已掌握 88%/)
  assert.match(text, /复习中 12%/)
  assert.doesNotMatch(text, /待复习/)
  assert.match(text, /今日活跃 2\s+·\s+近 7 天复习 1\s+·\s+完成学习 1/)

  const reviewActionBtn = findNodes(root, (n) => n.type === 'button' && String(n.props?.class ?? '').includes('subject-stats__action-card--review'))[0]
  const learnActionBtn = findNodes(root, (n) => n.type === 'button' && String(n.props?.class ?? '').includes('subject-stats__action-card--learn'))[0]
  assert.ok(reviewActionBtn && learnActionBtn)

  reviewActionBtn.props.onClick()
  assert.deepEqual(routerReplaces.at(-1), { path: `/subject/${subjectId}`, query: { view: 'review', reviewState: 'reviewing' } })
  learnActionBtn.props.onClick()
  assert.deepEqual(routerReplaces.at(-1), { path: `/subject/${subjectId}`, query: { view: 'review', reviewState: 'learning' } })

  // Make the reviewing block due and verify the reviewing action card deep-links to 'due'.
  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, reviewingBlock.id, {
    knowledgeBlockId: reviewingBlock.id,
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: reviewingBlock.id,
      dueAt: '2020-01-01T00:00:00.000Z',
      version: 3,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'EARLY_RECALL',
      lastPracticeAt: nowIso,
      lastReviewId: 'rev-event-1',
      pendingReviewId: null,
      contentHash: await computeKnowledgeBlockContentHash(reviewingBlock),
    },
    commands: [],
    effectiveReviews: [],
  })
  publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']) })
  await waitFor(
    () => collectText(root).includes('今日到期 1'),
    'stats pane did not refresh dueReviewCount after REVIEW_STATE projection change',
  )
  reviewActionBtn.props.onClick()
  assert.deepEqual(routerReplaces.at(-1), { path: `/subject/${subjectId}`, query: { view: 'review', reviewState: 'due' } })
})

test('useSubjectStore, LocalSubjectStats, and SubjectStatsPane deduplicate alias sources and count non-cancelled tasks/notes identically', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-source-dedup-user')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const subjectStore = useSubjectStore()
  const subjectId = 'stats-source-dedup-subj'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)

  await repository.upsert('SOURCE', 'src-local-alias', {
    id: 'src-local-alias',
    subjectId,
    type: 'FILE',
    title: '高等数学讲义.pdf',
    ingestionStatus: 'READY',
    serverSourceId: 'src-srv-alias',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-srv-alias', {
    id: 'src-srv-alias',
    subjectId,
    type: 'FILE',
    title: '高等数学讲义.pdf',
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-deleted-file', {
    id: 'src-deleted-file',
    subjectId,
    type: 'FILE',
    title: 'Deleted.pdf',
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced', deletedAt: '2026-11-30T00:00:00Z' })
  await repository.upsert('SOURCE', 'src-noncanonical-note', {
    id: 'src-noncanonical-note',
    subjectId,
    type: 'NOTE',
    title: 'NonCanonical',
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  await repository.upsert('TASK', 'task-active-1', {
    id: 'task-active-1',
    subjectId,
    title: 'Active Task',
    status: 'TODO',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-cancelled-1', {
    id: 'task-cancelled-1',
    subjectId,
    title: 'Cancelled Task',
    status: 'CANCELLED',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('NOTE', 'note-active-1', {
    id: 'note-active-1',
    subjectId,
    title: 'Subject Note',
    noteKind: 'STANDALONE',
    contentMarkdown: '# Note',
  }, { version: 1, syncStatus: 'synced' })

  await subjectStore.loadSubjects()
  const subjectEntry = subjectStore.subjects.find((item) => item.id === subjectId)
  assert.ok(subjectEntry)
  assert.equal(subjectEntry.fileCount, 1)
  assert.equal(subjectEntry.taskCount, 1)
  assert.equal(subjectEntry.noteCount, 1)

  const localStats = await statsStore.loadSubjectStats(subjectId, { days: 7, timeZone: 'UTC' })
  assert.equal(localStats.overview.fileSourceCount, 1)

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(root).includes('资料 1 份'),
    'SubjectStatsPane hero header must display deduped displayedMaterialCount',
  )
})

test('useStatsStore reads local SQLite overview and weekly counts including subjectless tasks without network calls', async () => {
  const { authStore, statsStore } = fixture('stats-offline-fallback')
  const subjectId = 'stats-offline-subj'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const nowIso = new Date().toISOString()
  const staleIso = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString()

  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-week-1', {
    id: 'kb-week-1',
    subjectId,
    title: 'Week Block',
    contentMarkdown: 'body',
    createdAt: nowIso,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-old-1', {
    id: 'kb-old-1',
    subjectId,
    title: 'Old Block',
    contentMarkdown: 'body',
    createdAt: staleIso,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-deleted', {
    id: 'kb-deleted',
    subjectId,
    title: 'Deleted Block',
    contentMarkdown: 'body',
    createdAt: nowIso,
  }, { version: 1, syncStatus: 'synced', deletedAt: nowIso })

  await repository.upsert('TASK', 'task-todo', { id: 'task-todo', subjectId, title: 'Todo', status: 'TODO' }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-prog', { id: 'task-prog', subjectId: null, title: 'Prog', status: 'IN_PROGRESS' }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-done', { id: 'task-done', subjectId, title: 'Done', status: 'DONE', completedAt: nowIso }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('TASK', 'task-cancelled', { id: 'task-cancelled', subjectId, title: 'Cancelled', status: 'CANCELLED' }, { version: 1, syncStatus: 'synced' })

  await repository.upsert('SOURCE', 'src-local-alias', {
    id: 'src-local-alias',
    subjectId,
    type: 'FILE',
    title: 'Offline Source',
    serverSourceId: 'src-srv-alias',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-srv-alias', {
    id: 'src-srv-alias',
    subjectId,
    type: 'FILE',
    title: 'Offline Source',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-noncanonical', {
    id: 'src-noncanonical',
    subjectId,
    type: 'NOTE',
    title: 'NonCanonical',
  }, { version: 1, syncStatus: 'synced' })

  let httpCalls = 0
  request.get = async () => {
    httpCalls += 1
    throw new Error('unexpected HTTP stats call')
  }

  await statsStore.loadDashboard()
  assert.equal(httpCalls, 0)
  assert.equal(statsStore.lastError, null)
  assert.equal(statsStore.isLoading, false)
  assert.equal(statsStore.overview.activeKnowledgeBlocks, 2)
  assert.equal(statsStore.overview.activeTasks, 2, 'activeTasks must count TODO + IN_PROGRESS including subjectless tasks')
  assert.equal(statsStore.overview.activeSources, 1)
  assert.equal(statsStore.weekly.days.length, 7)
  assert.equal(
    statsStore.weekly.days.reduce((sum, day) => sum + day.createdKnowledgeCount, 0),
    1,
    'only current local week active knowledge blocks should contribute to weekly createdKnowledgeCount',
  )
})

test('SubjectStatsPane renders localized copy across zh-CN, en, and ja locales', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-i18n-locale-user')
  useSyncStore().requestBackgroundSync = () => undefined
  const subjectId = 'stats-i18n-subj'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-i18n-1', {
    id: 'kb-i18n-1',
    subjectId,
    title: 'Locale Block',
    content: 'body',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SOURCE', 'src-i18n-1', {
    id: 'src-i18n-1',
    subjectId,
    type: 'FILE',
    title: 'Locale.pdf',
    ingestionStatus: 'READY',
  }, { version: 1, syncStatus: 'synced' })

  const { root } = await mountStatsPane(pinia, subjectId)
  await waitFor(
    () => statsStore.subjectStatsStatus === 'success' && collectText(root).includes('资料 1 份'),
    'SubjectStatsPane did not finish initial zh-CN stats render',
  )
  await nextTick()
  const zhText = collectText(root)
  assert.match(zhText, /学科统计/)
  assert.match(zhText, /近 7 天/)
  assert.match(zhText, /资料 1 份/)

  setLocale('en')
  await nextTick()
  const enText = collectText(root)
  assert.match(enText, /Subject statistics/)
  assert.match(enText, /Last 7 days/)
  assert.match(enText, /Knowledge base: 1 blocks · 1 materials/)
  assert.match(enText, /Mastered/)

  setLocale('ja')
  await nextTick()
  const jaText = collectText(root)
  assert.match(jaText, /科目の統計/)
  assert.match(jaText, /直近 7 日間/)
  assert.match(jaText, /知識庫 1 件 · 資料 1 件/)
  assert.match(jaText, /習得済み/)

  setLocale('zh-CN')
  await nextTick()
  assert.match(collectText(root), /资料 1 份/)
})

test('SubjectStatsPane never leaks previous subject lastValidStats while next subject stats are loading', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-cross-subject-last-valid')
  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const subjectA = 'last-valid-subj-a'
  const subjectB = 'last-valid-subj-b'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectA)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectB)
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-lv-a1', {
    id: 'kb-lv-a1', subjectId: subjectA, title: 'A Block 1', content: 'body',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-lv-a2', {
    id: 'kb-lv-a2', subjectId: subjectA, title: 'A Block 2', content: 'body',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', 'kb-lv-a3', {
    id: 'kb-lv-a3', subjectId: subjectA, title: 'A Block 3', content: 'body',
  }, { version: 1, syncStatus: 'synced' })

  const subjectIdRef = ref(subjectA)
  const { root } = await mountStatsPane(pinia, subjectIdRef)
  await waitFor(
    () => statsStore.subjectStats?.subjectId === subjectA && collectText(root).includes('知识库 3 个知识块'),
    'subject A stats should render 3 blocks',
  )

  const originalCompute = LocalSubjectStats.compute
  let releaseSubjectB
  let enteredSubjectB
  const subjectBStarted = new Promise((resolve) => { enteredSubjectB = resolve })
  LocalSubjectStats.compute = async (...args) => {
    if (args[3] === subjectB) {
      enteredSubjectB()
      await new Promise((resolve) => { releaseSubjectB = resolve })
    }
    return originalCompute(...args)
  }

  try {
    subjectIdRef.value = subjectB
    await subjectBStarted
    await settleVue()
    assert.equal(
      collectText(root).includes('知识库 3 个知识块'),
      false,
      'previous subject lastValidStats must not bleed into newly selected subject while loading',
    )
    releaseSubjectB()
    await waitFor(
      () => statsStore.subjectStats?.subjectId === subjectB && collectText(root).includes('知识库 0 个知识块'),
      'subject B stats should finish loading with 0 blocks',
    )
  } finally {
    releaseSubjectB?.()
    LocalSubjectStats.compute = originalCompute
  }
})

test('SubjectStatsPane ignores out-of-order hydrateLocalCollections rejection for the same account', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-hydrate-seq-race')
  const subjectId = 'subj-hydrate-race'
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  const sourceStore = useSourceStore()
  const originalRefresh = sourceStore.refreshLocalProjection
  let callCount = 0
  let rejectFirstHydration
  let firstHydrationStarted
  const firstStartedPromise = new Promise((resolve) => { firstHydrationStarted = resolve })

  sourceStore.refreshLocalProjection = async (...args) => {
    callCount += 1
    if (callCount === 1) {
      firstHydrationStarted()
      return new Promise((_resolve, reject) => {
        rejectFirstHydration = reject
      })
    }
    return originalRefresh(...args)
  }

  try {
    const { root } = await mountStatsPane(pinia, subjectId)
    await firstStartedPromise
    await settleVue()

    // Trigger a newer hydration for the same subject while seq=1 is still in flight
    publishProjectionChange({ resourceTypes: new Set(['SOURCE']), origin: 'sync', subjectId })
    await waitFor(
      () => callCount >= 2 && statsStore.subjectStats?.subjectId === subjectId,
      'newer hydration must complete cleanly',
    )

    // Now fail stale seq=1; newer clean collectionState must NOT be overwritten by stale error
    rejectFirstHydration(new Error('STALE_HYDRATE_SHOULD_BE_IGNORED'))
    await settleVue()
    await new Promise(resolve => setTimeout(resolve, 10))
    await settleVue()
    assert.equal(collectText(root).includes('STALE_HYDRATE_SHOULD_BE_IGNORED'), false)
  } finally {
    rejectFirstHydration?.(new Error('cleanup'))
    sourceStore.refreshLocalProjection = originalRefresh
  }
})

test('SubjectStatsPane retains valid stats flow without extra invalidation when toggling a linked task', async () => {
  const { authStore, pinia, statsStore } = fixture('stats-toggle-keep-valid')
  useSyncStore().requestBackgroundSync = () => undefined
  const subjectId = 'stats-toggle-keep-subj'
  const repository = await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectId)
  await repository.upsert('TASK', 'task-toggle-keep', {
    id: 'task-toggle-keep',
    subjectId,
    title: '保持统计不闪烁',
    status: 'TODO',
    durationMinutes: 30,
  }, { version: 1, syncStatus: 'synced' })

  const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')
  const originalCompute = LocalSubjectStats.compute
  let computations = 0
  LocalSubjectStats.compute = async (...args) => {
    computations += 1
    if (computations >= 2) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return originalCompute(...args)
  }

  try {
    const { root } = await mountStatsPane(pinia, subjectId)
    await waitFor(
      () => statsStore.subjectStatsStatus === 'success' && collectText(root).includes('保持统计不闪烁'),
      'initial SubjectStatsPane render with linked task did not finish',
    )
    await settleVue()

    const [checkButton] = findNodes(
      root,
      (node) => node.type === 'button' && node.props['aria-label'] === '完成 保持统计不闪烁',
    )
    assert.ok(checkButton)
    await checkButton.props.onClick()
    assert.notEqual(statsStore.subjectStatsStatus, 'idle', 'toggleSubjectTask must not issue a redundant post-update invalidation')

    await waitFor(
      () => statsStore.subjectStatsStatus === 'success' && statsStore.subjectStats?.overview.doneTaskCount === 1,
      'toggled task stats did not settle to doneTaskCount === 1',
    )
    await settleVue()
    assert.equal(computations, 2)
    assert.match(collectText(root), /1 \/ 1 已完成/)
  } finally {
    LocalSubjectStats.compute = originalCompute
  }
})

test('useStatsStore discards stale out-of-order loadDashboard and loadOverview results', async () => {
  const { statsStore } = fixture('stats-seq-ordering')
  const originalGetSummary = LocalQueryService.prototype.getDashboardSummary
  const buildSummary = (activeTasks, createdKnowledgeCount) => ({
    overview: {
      activeKnowledgeBlocks: 1,
      activeTasks,
      dueReviews: 0,
      completedReviewEvents: 0,
      activeSources: 1,
      focusSeconds: 0,
      focusCompletedCount: 0,
    },
    weekly: {
      from: '2026-10-05',
      to: '2026-10-11',
      timeZone: 'UTC',
      days: [{
        date: '2026-10-05',
        reviewedCount: 0,
        studySeconds: 0,
        focusSeconds: 0,
        focusCompletedCount: 0,
        completedTaskCount: 0,
        createdKnowledgeCount,
      }],
    },
    todayFocus: {
      date: '2026-10-05',
      timeZone: 'UTC',
      completedCount: 0,
      completedSeconds: 0,
      activeRunningSeconds: 0,
      totalSeconds: 0,
    },
    dueBySubject: {},
    pendingSyncCount: 0,
  })

  const firstDashStarted = deferred()
  const staleDash = deferred()
  const firstOverviewStarted = deferred()
  const staleOverview = deferred()
  let callIndex = 0
  LocalQueryService.prototype.getDashboardSummary = async function () {
    callIndex += 1
    if (callIndex === 1) {
      firstDashStarted.resolve()
      return staleDash.promise
    }
    if (callIndex === 2) return buildSummary(222, 7)
    if (callIndex === 3) {
      firstOverviewStarted.resolve()
      return staleOverview.promise
    }
    return buildSummary(444, 9)
  }

  try {
    const olderDash = statsStore.loadDashboard()
    await firstDashStarted.promise
    const newerDash = statsStore.loadDashboard()
    await newerDash
    assert.equal(statsStore.overview.activeTasks, 222)
    assert.equal(statsStore.weekly.days[0]?.createdKnowledgeCount, 7)

    staleDash.resolve(buildSummary(111, 1))
    await olderDash
    assert.equal(statsStore.overview.activeTasks, 222)
    assert.equal(statsStore.weekly.days[0]?.createdKnowledgeCount, 7)

    const olderOverview = statsStore.loadOverview()
    await firstOverviewStarted.promise
    const newerOverview = statsStore.loadOverview()
    const newerResult = await newerOverview
    assert.equal(newerResult.activeTasks, 444)
    assert.equal(statsStore.overview.activeTasks, 444)

    staleOverview.resolve(buildSummary(333, 3))
    await olderOverview
    assert.equal(statsStore.overview.activeTasks, 444)
  } finally {
    LocalQueryService.prototype.getDashboardSummary = originalGetSummary
    firstDashStarted.resolve()
    firstOverviewStarted.resolve()
    staleDash.resolve(buildSummary(0, 0))
    staleOverview.resolve(buildSummary(0, 0))
  }
})

test('moving a task across subjects via useTaskStore.updateTaskDetails invalidates previous subject stats cache', async () => {
  const { authStore, statsStore } = fixture('stats-cross-subject-task-move')
  useSyncStore().requestBackgroundSync = () => undefined
  const subjectA = 'task-move-subj-a'
  const subjectB = 'task-move-subj-b'
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectA)
  await seedSubject(authStore.user.id, authStore.serverDeviceId, subjectB)

  const taskStore = useTaskStore()
  const taskId = await taskStore.addTask({
    subjectId: subjectA,
    title: '跨学科迁移任务',
    status: 'pending',
    durationMinutes: 30,
  })

  const initialStatsA = await statsStore.loadSubjectStats(subjectA, { days: 7, timeZone: 'UTC' })
  assert.equal(initialStatsA.overview.activeTaskCount, 1)
  assert.ok(statsStore.getCachedSubjectStats(subjectA, 7, 'UTC'))

  await taskStore.updateTaskDetails(taskId, { subjectId: subjectB })
  assert.equal(
    statsStore.getCachedSubjectStats(subjectA, 7, 'UTC'),
    null,
    'previous subject stats cache must be invalidated when a task moves to another subject',
  )

  const updatedStatsA = await statsStore.loadSubjectStats(subjectA, { days: 7, timeZone: 'UTC' })
  assert.equal(updatedStatsA.overview.activeTaskCount, 0)
})

