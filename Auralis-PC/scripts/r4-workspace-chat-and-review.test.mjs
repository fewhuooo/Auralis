import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import { afterEach, test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const req = createRequire('${srcRootUrl}');
const { compileScript, parse } = req('@vue/compiler-sfc');
const ts = req('typescript');

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const hasKnownExt = /\\.(?:ts|js|mjs|vue|css)$/.test(subPath);
    const withExt = hasKnownExt ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\\.(?:ts|js|mjs|vue|css)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context);
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.css')) {
    return { format: 'module', shortCircuit: true, source: 'export default {}' };
  }
  if (url.endsWith('.vue')) {
    const filePath = new URL(url);
    const source = await readFile(filePath, 'utf8');
    const { descriptor } = parse(source, { filename: filePath.pathname });
    const compiled = compileScript(descriptor, { id: url, inlineTemplate: true });
    const js = ts.transpileModule(compiled.content, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return { format: 'module', shortCircuit: true, source: js };
  }
  return nextLoad(url, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

function hostNode(type, text = '') {
  const listeners = new Map()
  const node = {
    type,
    nodeType: type === '#text' ? 3 : type === '#comment' ? 8 : type === '#document-fragment' ? 11 : 1,
    tagName: String(type).toUpperCase(),
    text,
    value: '',
    props: {},
    style: {},
    children: [],
    parent: null,
    offsetHeight: 0,
    get ownerDocument() { return globalThis.document },
    get parentNode() { return this.parent },
    get childNodes() { return this.children },
    get firstChild() { return this.children[0] ?? null },
    get lastChild() { return this.children[this.children.length - 1] ?? null },
    get previousSibling() {
      if (!this.parent) return null
      const index = this.parent.children.indexOf(this)
      return index > 0 ? (this.parent.children[index - 1] ?? null) : null
    },
    get nextSibling() {
      if (!this.parent) return null
      const index = this.parent.children.indexOf(this)
      return index >= 0 ? (this.parent.children[index + 1] ?? null) : null
    },
    get nodeValue() { return this.text },
    set nodeValue(val) { this.text = String(val ?? '') },
    get textContent() { return this.text },
    set textContent(val) {
      this.text = String(val ?? '')
      this.children = []
    },
    get innerHTML() { return this._innerHTML ?? '' },
    set innerHTML(val) {
      this._innerHTML = String(val ?? '')
      if (this._content) {
        this._content.children = []
        if (this._innerHTML.includes('<svg>')) this._content.appendChild(hostNode('svg'))
      }
    },
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false },
    },
    getRootNode() { return globalThis.document },
    getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 } },
    setAttribute(name, value) { this.props[name] = value },
    removeAttribute(name) { delete this.props[name] },
    focus() {},
    insertBefore(child, anchor = null) {
      if (child.nodeType === 11) {
        for (const grandChild of [...child.children]) {
          this.insertBefore(grandChild, anchor)
        }
        return child
      }
      if (child.parent) {
        const previousIndex = child.parent.children.indexOf(child)
        if (previousIndex >= 0) child.parent.children.splice(previousIndex, 1)
      }
      child.parent = this
      const index = anchor ? this.children.indexOf(anchor) : -1
      this.children.splice(index < 0 ? this.children.length : index, 0, child)
      return child
    },
    appendChild(child) { return this.insertBefore(child, null) },
    removeChild(child) {
      const index = this.children.indexOf(child)
      if (index >= 0) this.children.splice(index, 1)
      child.parent = null
      return child
    },
    contains(target) {
      return target === this || this.children.some((child) => child.contains?.(target))
    },
    cloneNode() { return hostNode(this.type, this.text) },
    addEventListener(eventType, listener, options) { addTypedListener(listeners, eventType, listener, options) },
    removeEventListener(eventType, listener, options) { removeTypedListener(listeners, eventType, listener, options) },
    dispatchEvent(event) { return dispatchTypedEvent(listeners, event) },
  }
  if (type === 'template') {
    node._content = hostNode('#document-fragment')
    node.content = node._content
  }
  return node
}

const storageValues = new Map()
const testStorage = {
  getItem: (key) => storageValues.get(String(key)) ?? null,
  setItem: (key, value) => storageValues.set(String(key), String(value)),
  removeItem: (key) => storageValues.delete(String(key)),
  key: (index) => [...storageValues.keys()][index] ?? null,
  get length() { return storageValues.size },
}

const windowListeners = new Map()
const docListeners = new Map()
let teleportHost = hostNode('body')

function addTypedListener(store, type, listener, options) {
  const entries = store.get(type) ?? []
  const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
  if (!entries.some((e) => e.listener === listener && e.capture === capture)) {
    entries.push({ listener, capture })
  }
  store.set(type, entries)
}

function removeTypedListener(store, type, listener, options) {
  const entries = store.get(type) ?? []
  const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
  store.set(type, entries.filter((e) => !(e.listener === listener && e.capture === capture)))
}

function dispatchTypedEvent(store, event) {
  let immediateStopped = false
  event.stopImmediatePropagation ??= () => { immediateStopped = true }
  event.stopPropagation ??= () => {}
  const entries = [...(store.get(event.type) ?? [])]
  const ordered = [
    ...entries.filter((e) => e.capture),
    ...entries.filter((e) => !e.capture),
  ]
  for (const entry of ordered) {
    if (immediateStopped) break
    entry.listener(event)
  }
  return true
}

class MockDocument {}
globalThis.Document = MockDocument
globalThis.localStorage = testStorage
const testNavigator = globalThis.navigator ?? { userAgent: 'node' }
globalThis.document = Object.assign(new MockDocument(), {
  compatMode: 'CSS1Compat',
  documentElement: { lang: 'zh-CN', style: {} },
  head: hostNode('head'),
  body: teleportHost,
  activeElement: null,
  createElement: (tag) => hostNode(tag),
  createElementNS: (_ns, tag) => hostNode(tag),
  createTextNode: (text) => hostNode('#text', text),
  createComment: (text) => hostNode('#comment', text),
  querySelector: () => teleportHost,
  addEventListener: (type, listener, options) => addTypedListener(docListeners, type, listener, options),
  removeEventListener: (type, listener, options) => removeTypedListener(docListeners, type, listener, options),
})
globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(Date.now()), 0)
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id)
globalThis.getComputedStyle ??= () => ({
  transitionDelay: '0s',
  transitionDuration: '0s',
  animationDelay: '0s',
  animationDuration: '0s',
})
globalThis.window = {
  localStorage: testStorage,
  navigator: testNavigator,
  document: globalThis.document,
  location: { href: 'http://localhost/' },
  getComputedStyle: globalThis.getComputedStyle,
  addEventListener: (type, listener, options) => addTypedListener(windowListeners, type, listener, options),
  removeEventListener: (type, listener, options) => removeTypedListener(windowListeners, type, listener, options),
  dispatchEvent: (event) => dispatchTypedEvent(windowListeners, event),
}

const { createPinia, setActivePinia } = await import('pinia')
const { createRenderer, defineComponent, h, nextTick } = await import('vue')
const { routerKey, routeLocationKey } = await import('vue-router')
const { ElMessageBox } = await import('element-plus')

const { normalizeChatCitations, createChatStreamState, reduceChatStreamEvent } = await import('../src/services/aiStreamReducer.ts')
const { isSafeExternalHttpUrl } = await import('../src/utils/externalLink.ts')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useChatStore } = await import('../src/store/useChatStore.ts')
const { useReviewStore } = await import('../src/store/useReviewStore.ts')
const { SyncScopeChangedError } = await import('../src/api/request.ts')
const request = (await import('../src/api/request.ts')).default
const { getLocalRepository, getScopedSqlDatabase, localDb } = await import('../src/services/localDb.ts')
const { LocalReviewService } = await import('../src/services/localReviewService.ts')
const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')

const SubjectReviewPane = (await import('../src/components/subject/SubjectReviewPane.vue')).default
const WorkspaceNoteEditor = (await import('../src/components/subject/WorkspaceNoteEditor.vue')).default
const WorkspaceKnowledgeBlockDialog = (await import('../src/components/knowledge/WorkspaceKnowledgeBlockDialog.vue')).default

const originalGet = request.get
const originalPatch = request.patch
const originalPost = request.post
const originalDelete = request.delete
const originalConfirm = ElMessageBox.confirm
const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const nativeLocks = globalThis.navigator?.locks
const mountedApps = []

afterEach(() => {
  for (const app of mountedApps.splice(0)) app.unmount()
  windowListeners.clear()
  docListeners.clear()
  storageValues.clear()
  teleportHost = hostNode('body')
  globalThis.document.body = teleportHost
  request.get = originalGet
  request.patch = originalPatch
  request.post = originalPost
  request.delete = originalDelete
  ElMessageBox.confirm = originalConfirm
  if (originalNavigatorDescriptor) Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor)
})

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
    querySelector: () => teleportHost,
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

function mountComponent(component, props, pinia) {
  const app = createTestRenderer().createApp(component, props)
  if (pinia) app.use(pinia)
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

  const localReviewService = new LocalReviewService(getScopedSqlDatabase(authStore.user.id, authStore.serverDeviceId), repository)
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

test('normalizeChatCitations reads backend { sourceId, title } schema and deduplicates run.completed citations', () => {
  const normalized = normalizeChatCitations([
    { sourceId: 'src-1', title: '编译原理.pdf', chunkId: 'c1', quote: '文法产生式' },
    { sourceId: 'src-1', title: '编译原理.pdf', chunkId: 'c1', quote: '重复项' },
    { sourceId: '', title: '缺失ID' },
    null,
    { sourceId: 'src-2', title: '课后习题.md', chunkIndex: 3, quote: '推导示例' },
  ])
  assert.deepEqual(normalized, [
    { sourceId: 'src-1', title: '编译原理.pdf', chunkId: 'c1', chunkIndex: null, quote: '文法产生式' },
    { sourceId: 'src-2', title: '课后习题.md', chunkId: null, chunkIndex: 3, quote: '推导示例' },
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

test('useChatStore retains active UNBOUND session on loadSessions, maps { sourceId, title } citations, and fences rename/delete', async () => {
  const { authStore } = setupAuth('chat-stage3d-user')
  const chatStore = useChatStore()
  const getCalls = []
  const patchCalls = []
  let createdConv = false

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
            citations: [{ sourceId: 'src-1', title: '第一章.pdf', chunkId: 'ck-1', quote: '定义如下' }],
          },
        ],
      }
    }
    if (url === '/api/ai/conversations/conv-unbound') {
      return {
        id: 'conv-unbound',
        title: '新对话',
        version: 0,
        chatProtocolVersion: 1,
        chatSupported: true,
        chatScopeState: 'UNBOUND',
        chatScope: null,
        messages: [],
      }
    }
    return {}
  }

  request.post = async (url) => {
    if (url === '/api/ai/conversations') {
      createdConv = true
      return {
        id: 'conv-unbound',
        title: '新对话',
        version: 0,
        chatProtocolVersion: 1,
        chatSupported: true,
        chatScopeState: 'UNBOUND',
        chatScope: null,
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

  let releaseDelete
  request.delete = async () => {
    await new Promise((resolve) => { releaseDelete = resolve })
  }

  // Starting a brand-new UNBOUND session and then opening History drawer must retain activeSession
  const unboundId = await chatStore.startNewSubjectConversation('sub-1', '新对话')
  assert.equal(createdConv, true)
  assert.equal(unboundId, 'conv-unbound')
  await chatStore.loadSessions('sub-1')
  assert.equal(chatStore.activeSession?.id, 'conv-unbound')
  assert.ok(chatStore.sessions.some((s) => s.id === 'conv-sub-1' && s.subjectId === 'sub-1'))
  assert.deepEqual(getCalls.find((c) => c.url === '/api/ai/conversations')?.config?.params, { subjectId: 'sub-1' })

  await chatStore.loadMessages('conv-sub-1')
  assert.deepEqual(chatStore.messages[0].citations, [
    { sourceId: 'src-1', title: '第一章.pdf', chunkId: 'ck-1', chunkIndex: null, quote: '定义如下' },
  ])

  const renamed = await chatStore.renameSession('conv-sub-1', '  语法分析笔记对话  ')
  assert.equal(patchCalls[0].url, '/api/ai/conversations/conv-sub-1')
  assert.deepEqual(patchCalls[0].body, { baseVersion: 2, title: '语法分析笔记对话' })
  assert.equal(renamed?.title, '语法分析笔记对话')
  assert.equal(renamed?.version, 3)

  // Stale delete / rename after auth switch must fail with SyncScopeChangedError and not clear storage or sessions
  localStorage.setItem('auralis.chat.protocol1.chat-stage3d-user.sub-1', 'conv-unbound')
  const staleDelete = chatStore.deleteSession('conv-unbound')
  const staleRename = chatStore.renameSession('conv-sub-1', '跨账号过期修改')
  await Promise.resolve()
  authStore.setSession({
    user: { id: 'chat-stage3d-other-user', email: 'other@example.test' },
    tokens: { accessToken: 'other-access', refreshToken: 'other-refresh' },
    sessionId: 'other-session',
    serverDeviceId: 'other-device',
  })
  releaseDelete?.()
  releaseRename?.()
  await assert.rejects(staleDelete, (error) => error instanceof SyncScopeChangedError)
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

  const { root } = mountComponent(SubjectReviewPane, { subjectId, initialReviewState: 'due' }, pinia)
  await waitFor(() => {
    const startBtn = findButton(root, '进入复习')
    return reviewStore.isSubjectStatesLoaded(subjectId) && startBtn && !startBtn.props.disabled
  }, 'review dashboard should finish loading due review state')

  assert.ok(findElementByClass(root, 'subject-review__focus-banner'))
  assert.ok(findElementByClass(root, 'subject-review__panel--highlighted'))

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
  assert.ok(String(hiddenSummary?.props.class ?? '').includes('subject-review__round-summary--hidden'))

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
  assert.ok(visibleSummary)
  assert.ok(!String(visibleSummary.props.class ?? '').includes('subject-review__round-summary--hidden'))
  assert.match(collectText(visibleSummary), /首次选择：忘记 0 · 模糊 0 · 认识 1/)

  window.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    defaultPrevented: false,
    target: { tagName: 'BODY', isContentEditable: false },
    preventDefault() {},
  })
  await settleVue()
  assert.equal(reviewStore.getLifecycleRound(subjectId), null)
})

test('SubjectReviewPane handleReviewKeydown ignores key repeat, open modal dialogs, and Escape during pendingCommand', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false, locks: nativeLocks } })
  const { pinia, authStore } = setupAuth('review-keydown-guard-user')
  const reviewStore = useReviewStore()
  const subjectId = `sub-kd-guard-${Date.now()}`
  const blockId = `kb-kd-guard-${Date.now()}`

  await seedDueReviewBlock(authStore, reviewStore, subjectId, blockId)
  await reviewStore.loadSubjectStates(subjectId)

  const { root, app } = mountComponent(SubjectReviewPane, { subjectId, initialReviewState: 'due' }, pinia)
  const originalQuerySelector = globalThis.document?.querySelector
  try {
    await waitFor(() => {
      const startBtn = findButton(root, '进入复习')
      return reviewStore.isSubjectStatesLoaded(subjectId) && startBtn && !startBtn.props.disabled
    }, 'review dashboard should finish loading due review state')

    await findButton(root, '进入复习').props.onClick()
    await settleVue()
    await waitFor(() => reviewStore.getLifecycleRound(subjectId)?.phase === 'REVIEW_RECALL',
      'round should enter REVIEW_RECALL')

    // 1. Repeat keydown must be ignored
    let repeatPrevented = false
    window.dispatchEvent({
      type: 'keydown',
      key: '1',
      repeat: true,
      defaultPrevented: false,
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault() { repeatPrevented = true },
    })
    await settleVue()
    assert.equal(repeatPrevented, false)
    assert.equal(reviewStore.getLifecycleRound(subjectId)?.phase, 'REVIEW_RECALL')

    // 2. Open modal dialog in DOM must block review shortcuts including Escape
    globalThis.document.querySelector = (selector) => selector.includes('aria-modal="true"')
      ? { getAttribute: (name) => (name === 'aria-modal' ? 'true' : null) }
      : null
    let modalPrevented = false
    window.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      defaultPrevented: false,
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault() { modalPrevented = true },
    })
    await settleVue()
    assert.equal(modalPrevented, false)
    assert.ok(reviewStore.getLifecycleRound(subjectId), 'Escape must not close review round while a modal dialog is open')
    globalThis.document.querySelector = originalQuerySelector

    // 3. Escape while pendingCommand is in flight must not end the round
    const activeRound = reviewStore.getLifecycleRound(subjectId)
    activeRound.pendingCommand = {
      kind: 'CONFIRM',
      blockId,
      request: { clientCommandId: 'cmd-1' },
    }
    let pendingEscPrevented = false
    window.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      defaultPrevented: false,
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault() { pendingEscPrevented = true },
    })
    await settleVue()
    assert.equal(pendingEscPrevented, false)
    assert.ok(reviewStore.getLifecycleRound(subjectId), 'Escape must be blocked during pendingCommand')

    // Clearing pendingCommand allows Escape to close round cleanly
    activeRound.pendingCommand = null
    window.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      defaultPrevented: false,
      target: { tagName: 'BODY', isContentEditable: false },
      preventDefault() {},
    })
    await settleVue()
    assert.equal(reviewStore.getLifecycleRound(subjectId), null)
  } finally {
    if (globalThis.document) globalThis.document.querySelector = originalQuerySelector
    app?.unmount?.()
  }
})

test('WorkspaceNoteEditor retains dirty status when async save does not persist and renders conflict resolution banner', async () => {
  const { reactive } = await import('vue')
  const savedPayloads = []
  const conflictActions = []
  const aiActions = []

  const state = reactive({
    note: {
      id: 'note-1',
      subjectId: 'sub-1',
      noteKind: 'SUBJECT_AI',
      title: '初始笔记',
      contentMarkdown: '初始内容',
      version: 1,
      sync_status: 'synced',
    },
    hasConflict: false,
    pendingAiUpdate: null,
  })

  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceNoteEditor, {
        note: state.note,
        hasConflict: state.hasConflict,
        pendingAiUpdate: state.pendingAiUpdate,
        onSave: (payload) => savedPayloads.push(payload),
        onResolveConflict: (payload) => conflictActions.push(payload),
        onApplyAiUpdate: (payload) => aiActions.push(payload),
      })
    },
  })
  const { root } = mountComponent(Wrapper, {})
  await settleVue()

  const statusNode = findElementByClass(root, 'note-save-status')
  assert.match(collectText(statusNode), /已保存/)

  // Edit textarea draft without persisting props.note yet
  const textarea = findElementByClass(root, 'note-markdown-textarea')
  textarea.value = '未保存的新增正文'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)

  // Trigger save button while backing store rejects / has not yet updated props.note
  await findButton(root, '保存').props.onClick()
  await settleVue()
  assert.equal(savedPayloads.length, 1)
  assert.equal(savedPayloads[0].contentMarkdown, '未保存的新增正文')
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)

  // Once props.note reflects persisted content, status transitions cleanly to 已保存
  state.note = { ...state.note, contentMarkdown: '未保存的新增正文', version: 2 }
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /已保存/)

  // Conflict banner actions emit cleanly
  state.hasConflict = true
  await settleVue()
  const conflictBanner = findElementByClass(root, 'note-conflict-banner')
  assert.ok(conflictBanner)
  await findButton(conflictBanner, '使用云端版本').props.onClick()
  await findButton(conflictBanner, '保留本机覆盖云端').props.onClick()
  assert.deepEqual(conflictActions, [
    { noteId: 'note-1', mode: 'ACCEPT_REMOTE' },
    { noteId: 'note-1', mode: 'KEEP_LOCAL' },
  ])
})

test('WorkspaceNoteEditor consumePendingDraft, discardPendingSave, and externalSyncVersion prevent late autosave clobbering', async () => {
  const { reactive, ref } = await import('vue')
  const savedPayloads = []
  const editorRef = ref(null)
  const state = reactive({
    note: {
      id: 'note-ext-1',
      subjectId: 'sub-1',
      noteKind: 'SUBJECT_AI',
      title: '初始标题',
      contentMarkdown: '第一段',
      version: 1,
      sync_status: 'synced',
    },
    externalSyncVersion: 0,
  })

  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceNoteEditor, {
        ref: editorRef,
        note: state.note,
        externalSyncVersion: state.externalSyncVersion,
        onSave: (payload) => savedPayloads.push(payload),
      })
    },
  })
  const { root } = mountComponent(Wrapper, {})
  await settleVue()

  // 1. User types draft (starts 800ms auto-save debounce); consumePendingDraft captures it synchronously & cancels timer
  const textarea = findElementByClass(root, 'note-markdown-textarea')
  textarea.value = '第一段\n用户补充'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)

  const consumed = editorRef.value.consumePendingDraft()
  assert.deepEqual(consumed, {
    noteId: 'note-ext-1',
    title: '初始标题',
    contentMarkdown: '第一段\n用户补充',
  })

  // External append updates note and increments externalSyncVersion
  state.note = { ...state.note, contentMarkdown: '第一段\n用户补充\n\n> AI 追加总结', version: 2 }
  await settleVue()
  state.externalSyncVersion += 1
  await settleVue()

  assert.equal(findElementByClass(root, 'note-markdown-textarea').value, '第一段\n用户补充\n\n> AI 追加总结')
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /已保存/)

  // Waiting past 800ms debounce must emit zero stale auto-saves
  await new Promise((resolve) => setTimeout(resolve, 900))
  assert.deepEqual(savedPayloads, [])

  // 2. Dirty draft discarded before REPLACE / ACCEPT_REMOTE must never overwrite external replacement
  const textarea2 = findElementByClass(root, 'note-markdown-textarea')
  textarea2.value = '将被放弃的脏草稿'
  textarea2.dispatchEvent({ type: 'input', target: textarea2 })
  await settleVue()
  editorRef.value.discardPendingSave()
  state.note = { ...state.note, contentMarkdown: '远端最新权威版本', version: 3 }
  await settleVue()
  state.externalSyncVersion += 1
  await settleVue()
  await new Promise((resolve) => setTimeout(resolve, 900))
  assert.deepEqual(savedPayloads, [])
  assert.equal(findElementByClass(root, 'note-markdown-textarea').value, '远端最新权威版本')
})

test('WorkspaceNoteEditor renders inline overview generation conflict banner and emits Keep/Use actions', async () => {
  const { reactive } = await import('vue')
  const overviewConflictActions = []
  const state = reactive({
    note: {
      id: 'note-ai-1',
      subjectId: 'sub-1',
      sourceId: 'src-1',
      noteKind: 'FILE_AI',
      title: '资料总结',
      contentMarkdown: '用户手动编辑后的摘要',
      version: 2,
      sync_status: 'synced',
    },
    overviewConflicts: [{
      clientWriteId: 'cw-overview-1',
      mode: 'SUMMARY',
      result: {
        schemaVersion: 2,
        title: '资料总结',
        outlineMarkdown: null,
        summaryMarkdown: 'AI 新生成的摘要结果',
      },
    }],
  })

  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceNoteEditor, {
        note: state.note,
        overviewConflicts: state.overviewConflicts,
        onResolveOverviewConflict: (payload) => overviewConflictActions.push(payload),
      })
    },
  })
  const { root } = mountComponent(Wrapper, {})
  await settleVue()

  const banner = findElementByClass(root, 'note-ai-banner')
  assert.ok(banner, 'overview generation conflict banner must render when overviewConflicts is non-empty')
  assert.match(collectText(banner), /总览生成结果存在冲突更新，请选择保留当前版本或采用最新版本。/)

  await findButton(banner, '保留').props.onClick()
  await findButton(banner, '采用最新').props.onClick()
  assert.deepEqual(overviewConflictActions, [
    { clientWriteId: 'cw-overview-1', choice: 'KEEP_LOCAL' },
    { clientWriteId: 'cw-overview-1', choice: 'USE_AI' },
  ])
})

test('WorkspaceKnowledgeBlockDialog prompts dirty confirmation only once via ModalShell beforeClose and isolates Ctrl+S from WorkspaceNoteEditor', async () => {
  let confirmCalls = 0
  let resolveConfirm
  ElMessageBox.confirm = async () => {
    confirmCalls += 1
    return new Promise((resolve, reject) => {
      resolveConfirm = { resolve, reject }
    })
  }

  const noteSaves = []
  const blockSaves = []
  let dialogOpen = true

  mountComponent(WorkspaceNoteEditor, {
    note: {
      id: 'note-bg',
      subjectId: 'sub-1',
      noteKind: 'STANDALONE',
      title: '背景笔记',
      contentMarkdown: '原始内容',
      version: 1,
    },
    onSave: (payload) => noteSaves.push(payload),
  })

  const initialBlock = {
    id: 'kb-1',
    title: '原知识块标题',
    content: '原知识块正文',
    subject: '编译原理',
  }
  const { root: dialogRoot } = mountComponent(WorkspaceKnowledgeBlockDialog, {
    modelValue: true,
    mode: 'edit',
    block: initialBlock,
    editBaseline: initialBlock,
    'onUpdate:modelValue': (val) => { dialogOpen = val },
    onSave: (payload) => blockSaves.push(payload),
  })
  await settleVue()

  // Mutate dialog title input so isEditDirty === true
  const titleInput = findElementByClass(teleportHost, 'modal-form-input')
  assert.ok(titleInput, 'dialog title input should render inside ModalShell teleport target')
  titleInput.value = '修改后的知识块标题'
  titleInput.dispatchEvent({ type: 'input', target: titleInput })
  await settleVue()

  // Capture-phase Ctrl+S triggers dialog save and stops propagation so WorkspaceNoteEditor does not save
  let prevented = false
  window.dispatchEvent({
    type: 'keydown',
    key: 's',
    ctrlKey: true,
    defaultPrevented: false,
    preventDefault() {
      prevented = true
      this.defaultPrevented = true
    },
  })
  await settleVue()
  assert.equal(prevented, true)
  assert.equal(blockSaves.length, 1)
  assert.equal(noteSaves.length, 0)

  // Clicking ModalShell close button triggers beforeClose confirm ONCE (not twice!)
  const closeBtn = findElementByClass(teleportHost, 'modal-shell-close')
  assert.ok(closeBtn)
  const pendingClose = closeBtn.props.onClick()
  await settleVue()
  assert.equal(confirmCalls, 1)

  resolveConfirm?.resolve('confirm')
  await pendingClose
  await settleVue()
  assert.equal(confirmCalls, 1)
  assert.equal(dialogOpen, false)
  void dialogRoot
})

test('SubjectWorkspace blockReviewStateById marks unconfirmed pendingReview as due and transitions future-due blocks reactively on clock tick', async () => {
  const { computed, effectScope, ref } = await import('vue')
  const { readFile } = await import('node:fs/promises')
  const ts = (await import('typescript')).default

  const workspaceSource = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const sliceStart = workspaceSource.indexOf('const blockSearchQuery =')
  const sliceEnd = workspaceSource.indexOf('const blockReviewStateLabel =', sliceStart)
  assert.ok(sliceStart >= 0 && sliceEnd > sliceStart, 'SubjectWorkspace review badge computeds must exist')

  const strippedSlice = workspaceSource
    .slice(sliceStart, sliceEnd)
    .replaceAll('type BlockReviewStateTag = \'learning\' | \'due\' | \'reviewing\' | \'mastered\'', '')
    .replaceAll('<Record<string, BlockReviewStateTag>>', '')
  const { outputText } = ts.transpileModule(`
    ${strippedSlice}
    return { blockReviewClockNow, blockReviewStateById }
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

  const baseNow = Date.parse('2026-11-30T10:00:00.000Z')
  const subjectId = ref('sub-ws-1')
  const recentBlocks = ref([
    { id: 'kb-learning', subjectId: 'sub-ws-1' },
    { id: 'kb-mastered', subjectId: 'sub-ws-1' },
    { id: 'kb-pending-due', subjectId: 'sub-ws-1' },
    { id: 'kb-future-reviewing', subjectId: 'sub-ws-1' },
  ])
  const reviewStore = {
    subjectStatesLoadedBySubjectId: { 'sub-ws-1': true },
    subjectStatesBySubjectId: {
      'sub-ws-1': [
        { knowledgeBlockId: 'kb-learning', needsLearning: true, mastered: false, dueAt: null },
        { knowledgeBlockId: 'kb-mastered', needsLearning: false, mastered: true, dueAt: '2026-12-10T10:00:00.000Z' },
        {
          knowledgeBlockId: 'kb-pending-due',
          needsLearning: false,
          mastered: false,
          dueAt: '2026-12-10T10:00:00.000Z',
          pendingReviewId: 'rev-pending-1',
          pendingReviewRating: 'GOOD',
          pendingReviewBaseline: { step: 1 },
        },
        {
          knowledgeBlockId: 'kb-future-reviewing',
          needsLearning: false,
          mastered: false,
          dueAt: '2026-11-30T10:01:00.000Z',
          pendingReviewId: null,
        },
      ],
    },
  }

  const scope = effectScope()
  try {
    const state = scope.run(() => new Function('ref', 'computed', 'recentBlocks', 'subjectId', 'reviewStore', 'Date', `
      return (function() {
        ${outputText}
      })()
    `)(ref, computed, recentBlocks, subjectId, reviewStore, Date))

    state.blockReviewClockNow.value = baseNow
    assert.deepEqual({ ...state.blockReviewStateById.value }, {
      'kb-learning': 'learning',
      'kb-mastered': 'mastered',
      'kb-pending-due': 'due',
      'kb-future-reviewing': 'reviewing',
    })

    state.blockReviewClockNow.value = Date.parse('2026-11-30T10:01:00.000Z')
    assert.equal(state.blockReviewStateById.value['kb-future-reviewing'], 'due')
  } finally {
    scope.stop()
  }
})

test('WorkspaceNoteEditor protects A -> AB -> A edits against save echo, ignores trailing title whitespace, and keeps failed consumePendingDraft dirty', async () => {
  const { reactive, ref } = await import('vue')
  const savedPayloads = []
  const editorRef = ref(null)
  const state = reactive({
    note: {
      id: 'note-race-1',
      subjectId: 'sub-1',
      noteKind: 'STANDALONE',
      title: '初始标题',
      contentMarkdown: 'A',
      version: 1,
      sync_status: 'synced',
    },
    isSaving: false,
  })

  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceNoteEditor, {
        ref: editorRef,
        note: state.note,
        isSaving: state.isSaving,
        onSave: (payload) => savedPayloads.push(payload),
      })
    },
  })
  const { root } = mountComponent(Wrapper, {})
  await settleVue()

  // 1. Trailing whitespace on title alone must not mark editor dirty
  const titleInput = findElementByClass(root, 'note-title-input')
  titleInput.value = '初始标题   '
  titleInput.dispatchEvent({ type: 'input', target: titleInput })
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /已保存/)

  // Restore clean title
  titleInput.value = '初始标题'
  titleInput.dispatchEvent({ type: 'input', target: titleInput })
  await settleVue()

  // 2. A -> AB -> A race: save AB is in flight while user reverts back to A
  const textarea = findElementByClass(root, 'note-markdown-textarea')
  textarea.value = 'AB'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()
  state.isSaving = true
  await findButton(root, '保存').props.onClick()
  await settleVue()
  assert.equal(savedPayloads.at(-1)?.contentMarkdown, 'AB')

  textarea.value = 'A'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()
  assert.equal(findElementByClass(root, 'note-markdown-textarea').value, 'A')
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /保存中…/)

  // Late echo of AB arrives from store and saving finishes: user's current draft 'A' must NOT be clobbered by 'AB'
  state.note = { ...state.note, contentMarkdown: 'AB', version: 2 }
  state.isSaving = false
  await settleVue()
  assert.equal(findElementByClass(root, 'note-markdown-textarea').value, 'A')
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)

  // 3. consumePendingDraft without persisted props.note update keeps dirty indicator
  const draft = editorRef.value.consumePendingDraft()
  assert.equal(draft?.contentMarkdown, 'A')
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)
})

test('WorkspaceNoteEditor clears pending save marker after failed save so reverting to baseline restores 已保存', async () => {
  const { reactive } = await import('vue')
  const state = reactive({
    note: {
      id: 'note-fail-revert',
      subjectId: 'sub-1',
      noteKind: 'STANDALONE',
      title: '初始标题',
      contentMarkdown: '基线内容',
      version: 1,
      sync_status: 'synced',
    },
    isSaving: false,
  })
  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceNoteEditor, {
        note: state.note,
        isSaving: state.isSaving,
        onSave: () => {},
      })
    },
  })
  const { root } = mountComponent(Wrapper, {})
  await settleVue()

  const textarea = findElementByClass(root, 'note-markdown-textarea')
  textarea.value = '临时修改'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()

  state.isSaving = true
  await findButton(root, '保存').props.onClick()
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /保存中…/)

  // Save fails (isSaving returns false without updating props.note) -> stays dirty while draft differs
  state.isSaving = false
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /未保存/)

  // Reverting draft to baseline must now cleanly restore 已保存
  textarea.value = '基线内容'
  textarea.dispatchEvent({ type: 'input', target: textarea })
  await settleVue()
  assert.match(collectText(findElementByClass(root, 'note-save-status')), /已保存/)
})

test('SubjectReviewPane skips local rescan on origin=review and isolates per-card cloud conflict adoption', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false, locks: nativeLocks } })
  const { pinia, authStore } = setupAuth('review-isolation-user')
  const reviewStore = useReviewStore()
  const subjectId = `sub-iso-${Date.now()}`
  const blockA = `kb-iso-a-${Date.now()}`
  const blockB = `kb-iso-b-${Date.now()}`

  await seedDueReviewBlock(authStore, reviewStore, subjectId, blockA)
  await seedDueReviewBlock(authStore, reviewStore, subjectId, blockB)
  await reviewStore.loadSubjectStates(subjectId)

  const repo = await getLocalRepository(authStore.user.id, authStore.serverDeviceId)
  const originalList = repo.list.bind(repo)
  const originalAdopt = reviewStore.adoptCloudReviewProgress
  const originalLoadConflicts = reviewStore.loadSubjectReviewConflicts
  let knowledgeListReads = 0
  repo.list = async (resourceType, ...args) => {
    if (resourceType === 'KNOWLEDGE_BLOCK') knowledgeListReads += 1
    return originalList(resourceType, ...args)
  }
  reviewStore.loadSubjectReviewConflicts = async () => []

  const adoptResolvers = new Map()
  reviewStore.adoptCloudReviewProgress = async (_subjId, blockId) => new Promise((resolve, reject) => {
    adoptResolvers.set(blockId, { resolve, reject })
  })

  try {
    const { root } = mountComponent(SubjectReviewPane, { subjectId }, pinia)
    await waitFor(
      () => reviewStore.isSubjectStatesLoaded(subjectId)
        && knowledgeListReads >= 1
        && collectText(root).includes('共 2 个知识块'),
      'initial review pane load must scan local blocks once and render them',
    )

    const readsAfterMount = knowledgeListReads
    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'review', subjectId })
    await settleVue()
    assert.equal(knowledgeListReads, readsAfterMount, 'origin=review must not trigger redundant local block rescan')

    publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']), origin: 'sync', subjectId })
    await waitFor(
      () => knowledgeListReads > readsAfterMount && collectText(root).includes('共 2 个知识块'),
      'origin=sync must still refresh local blocks',
    )

    const collectAdoptButtons = (node, acc = []) => {
      if (node.type === 'button' && collectText(node).includes('云端进度')) acc.push(node)
      for (const child of node.children) collectAdoptButtons(child, acc)
      return acc
    }
    // Populate two conflict cards simultaneously and adopt both in parallel
    reviewStore.reviewConflictsBySubjectId[subjectId] = [blockA, blockB]
    await waitFor(() => collectAdoptButtons(root).length === 2, 'conflict cards must render two adopt buttons')
    const buttonsBefore = collectAdoptButtons(root)

    // Trigger blockA only -> blockB stays enabled
    const pendingA = buttonsBefore[0].props.onClick()
    await settleVue()
    const buttonsDuringA = collectAdoptButtons(root)
    assert.equal(Boolean(buttonsDuringA[0].props.disabled), true)
    assert.equal(Boolean(buttonsDuringA[1].props.disabled), false)

    // Trigger blockB concurrently, then fail both with distinct error messages
    const pendingB = buttonsDuringA[1].props.onClick()
    await settleVue()
    adoptResolvers.get(blockA)?.reject(new Error('CLOUD_A_ERR'))
    adoptResolvers.get(blockB)?.reject(new Error('CLOUD_B_ERR'))
    await Promise.all([pendingA, pendingB])
    await settleVue()

    const text = collectText(root)
    assert.match(text, /CLOUD_A_ERR/)
    assert.match(text, /CLOUD_B_ERR/)
  } finally {
    repo.list = originalList
    reviewStore.adoptCloudReviewProgress = originalAdopt
    reviewStore.loadSubjectReviewConflicts = originalLoadConflicts
  }
})

test('WorkspaceKnowledgeBlockDialog resets preview toggle on close and blocks delete while isSaving is true', async () => {
  const { reactive } = await import('vue')
  let confirmCalls = 0
  ElMessageBox.confirm = async () => {
    confirmCalls += 1
    return 'confirm'
  }
  const deletedEvents = []
  const state = reactive({
    modelValue: true,
    mode: 'edit',
    isSaving: false,
    block: {
      id: 'kb-guard',
      version: 2,
      title: '测试知识块',
      content: '**加粗正文**',
    },
  })
  const Wrapper = defineComponent({
    setup() {
      return () => h(WorkspaceKnowledgeBlockDialog, {
        modelValue: state.modelValue,
        mode: state.mode,
        isSaving: state.isSaving,
        block: state.block,
        editBaseline: state.block,
        'onUpdate:modelValue': (val) => { state.modelValue = val },
        'onUpdate:mode': (m) => { state.mode = m },
        onDelete: (id, version) => deletedEvents.push({ id, version }),
      })
    },
  })
  mountComponent(Wrapper, {})
  await settleVue()

  // Switch to render preview inside edit mode
  await findButton(teleportHost, '实时预览').props.onClick()
  await settleVue()
  assert.ok(findElementByClass(teleportHost, 'edit-rendered-card'))

  // Closing and reopening must reset isRenderView back to textarea mode
  state.modelValue = false
  await settleVue()
  state.modelValue = true
  await settleVue()
  assert.ok(findElementByClass(teleportHost, 'modal-form-textarea'))

  // In view mode while isSaving=true, delete button is disabled and handler ignores clicks
  state.mode = 'view'
  state.isSaving = true
  await settleVue()
  const deleteBtn = findButton(teleportHost, '删除')
  assert.equal(Boolean(deleteBtn.props.disabled), true)
  await deleteBtn.props.onClick()
  assert.equal(confirmCalls, 0)
  assert.deepEqual(deletedEvents, [])
})
