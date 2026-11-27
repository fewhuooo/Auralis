import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
    && context.parentURL && !/\.(?:ts|js|mjs)$/.test(specifier)) {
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

const { createPinia, setActivePinia } = await import('pinia')
const { createRenderer, nextTick } = await import('vue')
const { compileScript, parse } = await import('@vue/compiler-sfc')
const ts = (await import('typescript')).default
const { routerKey, routeLocationKey } = await import('vue-router')

const { normalizeChatCitations, createChatStreamState, reduceChatStreamEvent } = await import('../src/services/aiStreamReducer.ts')
const { isSafeExternalHttpUrl } = await import('../src/utils/externalLink.ts')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useChatStore } = await import('../src/store/useChatStore.ts')
const { useReviewStore } = await import('../src/store/useReviewStore.ts')
const { SyncScopeChangedError } = await import('../src/api/request.ts')
const request = (await import('../src/api/request.ts')).default
const { getLocalRepository, getLocalSqlDatabase, localDb } = await import('../src/services/localDb.ts')
const { LocalReviewService } = await import('../src/services/localReviewService.ts')

const originalGet = request.get
const originalPatch = request.patch
const originalPost = request.post
const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const nativeLocks = globalThis.navigator?.locks
const mountedApps = []

afterEach(() => {
  for (const app of mountedApps.splice(0)) app.unmount()
  windowListeners.clear()
  request.get = originalGet
  request.patch = originalPatch
  request.post = originalPost
  if (originalNavigatorDescriptor) Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor)
})

function hostNode(type, text = '') {
  return { type, text, props: {}, children: [], parent: null }
}

function createTestRenderer() {
  return createRenderer({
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
    nextSibling: (node) => {
      if (!node.parent) return null
      return node.parent.children[node.parent.children.indexOf(node) + 1] ?? null
    },
  })
}

async function settleVue() {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await settleVue()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(message)
}

function findButton(node, text) {
  if (node.type === 'button' && (String(node.text).includes(text) || collectText(node).includes(text))) return node
  for (const child of node.children) {
    const found = findButton(child, text)
    if (found) return found
  }
  return null
}

function findElementByClass(node, className) {
  if (String(node.props.class ?? '').split(/\s+/).includes(className)) return node
  for (const child of node.children) {
    const found = findElementByClass(child, className)
    if (found) return found
  }
  return null
}

function collectText(node) {
  return [node.text, ...node.children.map(collectText)].filter(Boolean).join(' ')
}

function setupAuth(userId) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: `${userId}-access`, refreshToken: `${userId}-refresh` },
    sessionId: `${userId}-session`,
    serverDeviceId: `${userId}-device`,
  })
  return { pinia, authStore }
}

async function mountReviewPane(pinia, props) {
  const source = await readFile(new URL('../src/components/subject/SubjectReviewPane.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'SubjectReviewPane.vue' })
  const compiled = compileScript(descriptor, { id: 'workspace-review-shortcut-test', inlineTemplate: true })
  const javascript = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const generatedUrl = new URL(`../src/components/subject/.workspace-review-test-${Date.now()}-${Math.random()}.mjs`, import.meta.url)
  await writeFile(generatedUrl, javascript)
  let component
  try {
    component = (await import(generatedUrl.href)).default
  } finally {
    await unlink(generatedUrl)
  }
  const app = createTestRenderer().createApp(component, props)
  app.use(pinia)
  app.provide(routerKey, { replace: async () => undefined })
  app.provide(routeLocationKey, { query: {} })
  const root = hostNode('root')
  app.mount(root)
  mountedApps.push(app)
  return { app, root }
}

async function seedDueReviewBlock(authStore, reviewStore, subjectId, blockId) {
  await localDb.init()
  const repository = await getLocalRepository(authStore.user.id, authStore.serverDeviceId)
  const content = 'LL(1) 分析表构造方法与 FIRST/FOLLOW 集合约束'
  await repository.upsert('SUBJECT', subjectId, {
    id: subjectId,
    name: `Subject ${subjectId}`,
    description: '',
    iconKey: 'book',
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('KNOWLEDGE_BLOCK', blockId, {
    id: blockId,
    subjectId,
    title: 'LL(1) 预测分析',
    content,
    version: 1,
  }, { version: 1, syncStatus: 'synced' })

  const localReviewService = new LocalReviewService(getLocalSqlDatabase(), repository)
  const contentHash = createHash('sha256').update(content).digest('hex')
  const imported = await localReviewService.importLifecycleHistory(
    authStore.user.id,
    authStore.serverDeviceId,
    blockId,
    {
      knowledgeBlockId: blockId,
      knowledgeBlockVersion: 1,
      protocolVersion: 2,
      state: {
        id: `state-${blockId}`,
        knowledgeBlockId: blockId,
        dueAt: '2026-10-07T00:00:00.000Z',
        version: 1,
        reps: 1,
        lapses: 0,
        knowledgeBlockVersion: 1,
        needsLearning: false,
        mastered: false,
        stableSuccessCount: 0,
        nextReviewStage: 'EARLY_RECALL',
        lastPracticeAt: null,
        lastReviewId: null,
        pendingReviewId: null,
        contentHash,
      },
      commands: [],
      effectiveReviews: [],
    },
  )
  assert.equal(imported, true)
  reviewStore.reconcileSubjectBlocks(subjectId, [blockId])
}

test('normalizeChatCitations deduplicates and reduces run.completed citations into stream state', () => {
  const normalized = normalizeChatCitations([
    { sourceId: 'src-1', sourceTitle: '编译原理.pdf', chunkId: 'c1', quote: '文法产生式' },
    { sourceId: 'src-1', sourceTitle: '编译原理.pdf', chunkId: 'c1', quote: '重复项' },
    { sourceId: '', sourceTitle: '缺失ID' },
    null,
    { sourceId: 'src-2', sourceTitle: '课后习题.md', chunkIndex: 3, quote: '推导示例' },
  ])
  assert.deepEqual(normalized, [
    { sourceId: 'src-1', sourceTitle: '编译原理.pdf', chunkId: 'c1', chunkIndex: null, quote: '文法产生式' },
    { sourceId: 'src-2', sourceTitle: '课后习题.md', chunkId: null, chunkIndex: 3, quote: '推导示例' },
  ])

  let state = createChatStreamState()
  state = reduceChatStreamEvent(state, {
    protocolVersion: 1,
    conversationId: 'conv-1',
    requestId: 'req-1',
    runId: 'run-1',
    attemptId: 'att-1',
    userMessageId: 'u-1',
    replyMessageId: 'a-1',
    sequence: 1,
    event: 'run.completed',
    payload: {
      replyMessageId: 'a-1',
      publicText: '回答完毕',
      citations: normalized,
    },
  })
  assert.equal(state.terminal, 'COMPLETED')
  assert.deepEqual(state.citations, normalized)
})

test('isSafeExternalHttpUrl accepts only http/https schemes', () => {
  assert.equal(isSafeExternalHttpUrl('https://auralis.example/docs?q=1'), 'https://auralis.example/docs?q=1')
  assert.equal(isSafeExternalHttpUrl('http://localhost:5173/guide'), 'http://localhost:5173/guide')
  assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), null)
  assert.equal(isSafeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(isSafeExternalHttpUrl('file:///C:/Windows/win.ini'), null)
  assert.equal(isSafeExternalHttpUrl('/relative/path'), null)
})

test('useChatStore filters sessions by subjectId, maps citations, and guards renameSession across login changes', async () => {
  const { authStore } = setupAuth('chat-stage3d-user')
  const chatStore = useChatStore()
  const getCalls = []
  const patchCalls = []

  request.get = async (url, config) => {
    getCalls.push({ url, config })
    if (url === '/api/ai/conversations') {
      return [
        {
          id: 'conv-sub-1',
          title: '编译原理首问',
          subjectId: 'sub-1',
          version: 2,
          chatProtocolVersion: 1,
          chatSupported: true,
          chatScopeState: 'BOUND',
          chatScope: { subjectId: 'sub-1', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
        },
      ]
    }
    if (url === '/api/ai/conversations/conv-sub-1') {
      return {
        id: 'conv-sub-1',
        title: '编译原理首问',
        subjectId: 'sub-1',
        version: 2,
        chatProtocolVersion: 1,
        chatSupported: true,
        chatScopeState: 'BOUND',
        chatScope: { subjectId: 'sub-1', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
        messages: [
          {
            id: 'msg-1',
            role: 'ASSISTANT',
            status: 'COMPLETED',
            content: '依据第一章定义。',
            citations: [{ sourceId: 'src-1', sourceTitle: '第一章.pdf', chunkId: 'ck-1', quote: '定义如下' }],
          },
        ],
      }
    }
    return {}
  }

  let releaseRename
  request.patch = async (url, body) => {
    patchCalls.push({ url, body })
    if (body.title === '跨账号过期修改') {
      await new Promise((resolve) => { releaseRename = resolve })
    }
    return {
      id: 'conv-sub-1',
      title: body.title,
      version: Number(body.baseVersion) + 1,
      updatedAt: '2026-11-27T12:00:00Z',
    }
  }

  const sessions = await chatStore.loadSessions('sub-1')
  assert.equal(sessions.length, 1)
  assert.equal(getCalls[0].url, '/api/ai/conversations')
  assert.deepEqual(getCalls[0].config?.params, { subjectId: 'sub-1' })

  await chatStore.loadMessages('conv-sub-1')
  assert.equal(chatStore.messages.length, 1)
  assert.deepEqual(chatStore.messages[0].citations, [
    { sourceId: 'src-1', sourceTitle: '第一章.pdf', chunkId: 'ck-1', chunkIndex: null, quote: '定义如下' },
  ])

  const renamed = await chatStore.renameSession('conv-sub-1', '  语法分析笔记对话  ')
  assert.equal(patchCalls[0].url, '/api/ai/conversations/conv-sub-1')
  assert.deepEqual(patchCalls[0].body, { baseVersion: 2, title: '语法分析笔记对话' })
  assert.equal(renamed?.title, '语法分析笔记对话')
  assert.equal(renamed?.version, 3)

  const staleRename = chatStore.renameSession('conv-sub-1', '跨账号过期修改')
  await Promise.resolve()
  authStore.setSession({
    user: { id: 'chat-stage3d-other-user', email: 'other@example.test' },
    tokens: { accessToken: 'other-access', refreshToken: 'other-refresh' },
    sessionId: 'other-session',
    serverDeviceId: 'other-device',
  })
  releaseRename?.()
  await assert.rejects(staleRename, (error) => error instanceof SyncScopeChangedError)
})

test('SubjectReviewPane supports keyboard shortcuts, ignores editable targets, shows round summary after finish, and renders reviewState banner', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false, locks: nativeLocks } })
  const { pinia, authStore } = setupAuth('review-stage3e-user')
  const reviewStore = useReviewStore()
  const subjectId = `sub-stage3e-${Date.now()}`
  const blockId = `kb-stage3e-${Date.now()}`

  await seedDueReviewBlock(authStore, reviewStore, subjectId, blockId)
  await reviewStore.loadSubjectStates(subjectId)

  const { root } = await mountReviewPane(pinia, { subjectId, initialReviewState: 'due' })
  await waitFor(() => reviewStore.isSubjectStatesLoaded(subjectId) && findButton(root, '进入复习'),
    'review dashboard should finish loading due review state')

  const focusBanner = findElementByClass(root, 'subject-review__focus-banner')
  assert.ok(focusBanner, 'expected focus hint banner for initialReviewState=due')
  assert.ok(findElementByClass(root, 'subject-review__panel--highlighted'),
    'expected due review panel to be highlighted')

  await findButton(root, '进入复习').props.onClick()
  await settleVue()

  await waitFor(() => reviewStore.getLifecycleRound(subjectId)?.phase === 'REVIEW_RECALL'
    && findButton(root, '认识') && !findButton(root, '认识').props.disabled,
  'round should enter REVIEW_RECALL with enabled rating buttons')

  let inputPrevented = false
  window.dispatchEvent({
    type: 'keydown',
    key: '1',
    defaultPrevented: false,
    target: { tagName: 'INPUT', isContentEditable: false },
    preventDefault() { inputPrevented = true },
  })
  await settleVue()
  assert.equal(inputPrevented, false)
  assert.equal(reviewStore.getLifecycleRound(subjectId)?.phase, 'REVIEW_RECALL')

  let key1Prevented = false
  window.dispatchEvent({
    type: 'keydown',
    key: '1',
    defaultPrevented: false,
    target: { tagName: 'BODY', isContentEditable: false },
    preventDefault() { key1Prevented = true },
  })
  await waitFor(() => reviewStore.getLifecycleRound(subjectId)?.phase === 'REVIEW_CHECK',
    'pressing 1 should select GOOD and move to REVIEW_CHECK')
  assert.equal(key1Prevented, true)

  const hiddenSummary = findElementByClass(root, 'subject-review__round-summary')
  assert.ok(hiddenSummary, 'round summary should stay mounted during active review card')
  assert.ok(String(hiddenSummary.props.class ?? '').includes('subject-review__round-summary--hidden'),
    'round summary should be hidden while active review card is visible')

  let spacePrevented = false
  window.dispatchEvent({
    type: 'keydown',
    key: ' ',
    code: 'Space',
    defaultPrevented: false,
    target: { tagName: 'BODY', isContentEditable: false },
    preventDefault() { spacePrevented = true },
  })
  await waitFor(() => reviewStore.getLifecycleRound(subjectId)?.completedIds.includes(blockId),
    'pressing Space during REVIEW_CHECK should confirm the current block')
  assert.equal(spacePrevented, true)

  const visibleSummary = findElementByClass(root, 'subject-review__round-summary')
  assert.ok(visibleSummary, 'round summary should render after finishing round')
  assert.ok(!String(visibleSummary.props.class ?? '').includes('subject-review__round-summary--hidden'),
    'round summary should become visible once the round finishes')
  assert.match(collectText(visibleSummary), /首次选择：忘记 0 · 模糊 0 · 认识 1/)

  let escPrevented = false
  window.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    defaultPrevented: false,
    target: { tagName: 'BODY', isContentEditable: false },
    preventDefault() { escPrevented = true },
  })
  await settleVue()
  assert.equal(escPrevented, true)
  assert.equal(reviewStore.getLifecycleRound(subjectId), null,
    'pressing Escape should exit the active round back to the review dashboard')
})
