import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}'
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, root).href, context)
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL
      && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { createPinia, setActivePinia } = await import('pinia')
const { useChatStore } = await import('../src/store/useChatStore.ts')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { default: request } = await import('../src/api/request.ts')

const { setImmediate: nextTurn } = await import('node:timers/promises')

function session(id) {
  return { id, remoteId: id, title: id, version: 1, chatProtocolVersion: 1, chatSupported: true, chatScopeState: 'BOUND', chatScope: null }
}
function detail(id, text = id) {
  return { id, chatScopeState: 'BOUND', chatScope: null, activeRun: null,
    messages: [{ id: `${id}-reply`, role: 'ASSISTANT', status: 'COMPLETED', content: text, parts: [] }] }
}
function setup() {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.user = { id: 'owner', username: 'owner', displayName: 'Owner', version: 1, hasAvatar: false }
  const store = useChatStore()
  store.sessions = [session('A'), session('B')]
  store.activeSessionId = 'A'
  return { store, auth }
}
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
function disconnectedResponse(requestId) {
  let emitted = false
  return new Response(new ReadableStream({
    pull(controller) {
      if (emitted) { controller.error(new TypeError('stream disconnected')); return }
      emitted = true
      controller.enqueue(new TextEncoder().encode(`event: run.started\ndata: ${JSON.stringify({
        protocolVersion: 1, conversationId: 'A', runId: 'run-A', attemptId: 'attempt-A', requestId,
        userMessageId: 'user-A', replyMessageId: 'reply-A', sequence: 1, event: 'run.started', payload: {},
      })}\n\n`))
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}
function status(state = 'RUNNING') {
  return { protocolVersion: 1, conversationId: 'A', runId: 'run-A', requestId: 'request-A',
    status: state, executionActive: ['RUNNING', 'UNKNOWN'].includes(state), currentAttemptId: 'attempt-A', attempts: [] }
}

function cleanStream(requestId, events) {
  const body = events.map(([event, payload], index) => {
    const envelope = {
      protocolVersion: 1, conversationId: 'A', runId: 'run-A', attemptId: 'attempt-A', requestId,
      userMessageId: 'user-A', replyMessageId: 'reply-A', sequence: index + 1, event, payload,
    }
    return `event: ${event}\ndata: ${JSON.stringify(envelope)}\n\n`
  }).join('')
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

test('empty first stream keeps the original turn available for explicit replay', async (t) => {
  const { store } = setup()
  store.sessions[0].chatScopeState = 'UNBOUND'
  const commands = []
  const statusRequests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const command = JSON.parse(init.body)
    commands.push({ url: String(url), command })
    const events = commands.length === 1 ? [] : [['run.failed', { safeErrorCode: 'CHAT_ATTEMPT_NOT_DISPATCHED' }]]
    return cleanStream(command.requestId, events)
  })
  t.mock.method(request, 'get', async url => {
    statusRequests.push(String(url))
    if (String(url).endsWith('/runs/run-A')) {
      return { ...status('FAILED'), userMessageId: 'user-A', currentReplyMessageId: 'reply-A',
        attempts: [{ attemptId: 'attempt-A', safeErrorCode: 'CHAT_ATTEMPT_NOT_DISPATCHED' }] }
    }
    return { ...detail('A'), messages: [
      { id: 'user-A', role: 'USER', status: 'COMPLETED', content: 'question', parts: [] },
      { id: 'reply-A', role: 'ASSISTANT', status: 'FAILED', content: '', parts: [] },
    ] }
  })
  const options = { subjectId: 'subject-A', selectionText: 'original selection' }
  await store.sendMessage('question', options)
  assert.equal(store.pendingMessage.status, 'FAILED')
  assert.equal(store.lastErrorCode, 'STREAM_TRUNCATED')
  assert.equal(store.isStreaming, false)
  assert.equal(store.isBoundSession, false)
  assert.deepEqual(statusRequests, [])
  options.selectionText = 'new selection'
  await store.retryPendingMessage(store.pendingMessage.id)
  assert.deepEqual(commands, [commands[0], commands[0]])
  assert.deepEqual(statusRequests, ['/api/ai/conversations/A/runs/run-A', '/api/ai/conversations/A'])
  assert.equal(store.pendingMessage.runId, 'run-A')
  assert.equal(store.lastErrorCode, 'CHAT_ATTEMPT_NOT_DISPATCHED')
})

test('clean EOF with a known run keeps Stop until canonical completion is read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => cleanStream(JSON.parse(init.body).requestId, [
    ['run.started', {}], ['text.delta', { text: 'partial', publicTextDelta: 'partial' }],
  ]))
  t.mock.method(request, 'get', async url => {
    if (!String(url).includes('/runs/')) return detail('A', 'canonical completion')
    reads += 1
    if (reads === 1) throw new TypeError('status temporarily unavailable')
    return status('COMPLETED')
  })
  await store.sendMessage('question')
  assert.equal(store.activeRun.runId, 'run-A')
  assert.equal(store.activeRun.executionActive, true)
  assert.equal(store.isStreaming, true)
  assert.equal(store.messages.find(message => message.role === 'ASSISTANT').status, 'INTERRUPTED')
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(reads, 2)
  assert.equal(store.activeRun, null)
  assert.equal(store.isStreaming, false)
  assert.equal(store.messages[0].content, 'canonical completion')
})

test('a known-run retry with clean EOF before its first frame reconciles the original run', async (t) => {
  const { store } = setup()
  store.messages = [{ id: 'user-A', conversationId: 'A', role: 'USER', status: 'FAILED', content: 'question', parts: [], runId: 'run-A' }]
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(String(url))
    return cleanStream(JSON.parse(init.body).requestId, [])
  })
  t.mock.method(request, 'get', async url => {
    requests.push(String(url))
    return String(url).includes('/runs/') ? status('COMPLETED') : detail('A', 'canonical retry reply')
  })
  await store.retryPendingMessage('user-A')
  assert.ok(requests[0].endsWith('/api/ai/conversations/A/runs/run-A/attempts'))
  assert.deepEqual(requests.slice(1), ['/api/ai/conversations/A/runs/run-A', '/api/ai/conversations/A'])
  assert.equal(store.messages[0].content, 'canonical retry reply')
  assert.equal(store.activeRun, null)
})

test('terminal Stop fences a live stream before unlocking the next turn', async (t) => {
  const { store } = setup()
  const admitted = deferred()
  const oldStream = deferred()
  const terminal = [['run.completed', { executionActive: false }]]
  let sends = 0
  let firstSignal
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { requestId } = JSON.parse(init.body)
    if (++sends > 1) return cleanStream(requestId, terminal)
    firstSignal = init.signal
    const started = await cleanStream(requestId, [['run.started', {}]]).text()
    return new Response(new ReadableStream({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode(started))
        admitted.resolve()
        await oldStream.promise
        const lateTerminal = await cleanStream(requestId, terminal).text()
        controller.enqueue(new TextEncoder().encode(lateTerminal))
        controller.close()
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  })
  t.mock.method(request, 'post', async () => status('CANCELLED'))
  t.mock.method(request, 'get', async url => String(url).includes('/runs/')
    ? status('CANCELLED') : detail('A', 'canonical stopped reply'))
  const sending = store.sendMessage('stop this turn')
  const aborted = assert.rejects(sending, { name: 'AbortError' })
  await admitted.promise
  await nextTurn()
  assert.equal(store.activeRun.runId, 'run-A')
  await store.requestCancel()
  assert.equal(firstSignal.aborted, true)
  assert.equal(store.messages[0].content, 'canonical stopped reply')
  assert.equal(store.isStreaming, false)
  await store.sendMessage('next turn')
  assert.equal(sends, 2)
  oldStream.resolve()
  await aborted
  assert.equal(store.messages[0].content, 'canonical stopped reply')
  assert.equal(store.messages.find(message => message.content === 'next turn').status, 'COMPLETED')
  assert.equal(store.activeRun, null)
})

test('UNKNOWN recovery keeps the same run retriable and blocks a new turn until history arrives', async (t) => {
  const { store } = setup()
  const history = deferred()
  const detailRequested = deferred()
  store.activeRun = status('UNKNOWN')
  t.mock.method(request, 'post', async () => ({
    ...status('FAILED'), userMessageId: 'user-A', currentReplyMessageId: 'reply-A',
  }))
  t.mock.method(request, 'get', async () => {
    detailRequested.resolve()
    return history.promise
  })
  const attempts = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    attempts.push(String(url))
    return cleanStream(JSON.parse(init.body).requestId, [['run.completed', { executionActive: false }]])
  })
  const recovery = store.recoverUnknownAttempt()
  await detailRequested.promise
  await store.sendMessage('must wait')
  assert.equal(store.isRecovering, true)
  assert.equal(store.activeRun.runId, 'run-A')
  assert.deepEqual(attempts, [])
  history.resolve({ ...detail('A'), messages: [
    { id: 'user-A', role: 'USER', status: 'COMPLETED', content: 'original question', parts: [] },
    { id: 'later-user', role: 'USER', status: 'COMPLETED', content: 'later question', parts: [] },
    { id: 'reply-A', role: 'ASSISTANT', status: 'FAILED', content: 'partial reply to original question', parts: [] },
  ] })
  assert.equal(await recovery, true)
  assert.equal(store.isRecovering, false)
  assert.equal(store.activeRun, null)
  assert.equal(store.messages.find(message => message.id === 'reply-A').attemptId, 'attempt-A')
  await store.retryPendingMessage('reply-A')
  assert.equal(attempts.length, 1)
  assert.ok(attempts[0].endsWith('/api/ai/conversations/A/runs/run-A/attempts'))
})

test('late UNKNOWN recovery history cannot overwrite a same-conversation reload or clear its recovery flag', async (t) => {
  const { store } = setup()
  store.activeRun = status('UNKNOWN')
  const oldHistory = deferred()
  const detailRequested = deferred()
  const newRecovery = deferred()
  let posts = 0
  t.mock.method(request, 'post', async () => ++posts === 1 ? status('FAILED') : newRecovery.promise)
  t.mock.method(request, 'get', async () => {
    detailRequested.resolve()
    return oldHistory.promise
  })
  const stale = store.recoverUnknownAttempt()
  await detailRequested.promise
  request.get = async () => ({ ...detail('A', 'new history'), activeRun: { ...status('UNKNOWN'), currentAttemptId: 'new-attempt' } })
  await store.loadMessages('A')
  const recovery = store.recoverUnknownAttempt()
  assert.equal(store.isRecovering, true)
  oldHistory.resolve(detail('A', 'stale history'))
  assert.equal(await stale, false)
  assert.equal(store.messages[0].content, 'new history')
  assert.equal(store.isRecovering, true)
  newRecovery.resolve(status('UNKNOWN'))
  assert.equal(await recovery, false)
  assert.equal(store.isRecovering, false)
})

test('latest conversation load wins, including two loads of the same conversation', async (t) => {
  const { store } = setup()
  const first = deferred()
  t.mock.method(request, 'get', async () => first.promise)
  const old = store.loadMessages('A')
  const rejected = assert.rejects(old, { name: 'SyncScopeChangedError' })
  request.get = async () => detail('B')
  await store.loadMessages('B')
  first.resolve(detail('A'))
  await rejected
  assert.equal(store.activeSessionId, 'B')
  assert.equal(store.messages[0].conversationId, 'B')

  const stale = deferred()
  request.get = async () => stale.promise
  const previous = assert.rejects(store.loadMessages('B'), { name: 'SyncScopeChangedError' })
  request.get = async () => detail('B', 'new snapshot')
  await store.loadMessages('B')
  stale.resolve(detail('B', 'old snapshot'))
  await previous
  assert.equal(store.messages[0].content, 'new snapshot')
})

test('late conversation creation cannot replace a newer create or load', async (t) => {
  const { store } = setup()
  const first = deferred()
  t.mock.method(request, 'post', async () => first.promise)
  const older = assert.rejects(store.startNewSession('old'), { name: 'SyncScopeChangedError' })
  request.post = async () => session('new')
  await store.startNewSession('new')
  first.resolve(session('old'))
  await older
  assert.equal(store.activeSessionId, 'new')
  assert.equal(store.sessions.some(item => item.id === 'old'), false)

  const pending = deferred()
  request.post = async () => pending.promise
  const stale = assert.rejects(store.startNewSession('later'), { name: 'SyncScopeChangedError' })
  t.mock.method(request, 'get', async () => detail('B'))
  await store.loadMessages('B')
  pending.resolve(session('later'))
  await stale
  assert.equal(store.activeSessionId, 'B')
  assert.equal(store.messages[0].content, 'B')
})

for (const state of ['RUNNING', 'UNKNOWN', 'IDLE']) {
  test(`failed conversation creation preserves the old ${state} conversation and resumes only active polling`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { store } = setup()
    let statusCalls = 0
    t.mock.method(request, 'get', async url => {
      if (String(url).includes('/runs/')) {
        statusCalls += 1
        return status('COMPLETED')
      }
      return { ...detail('A', 'original reply'), activeRun: state === 'IDLE' ? null : {
        runId: 'run-A', currentAttemptId: 'attempt-A', status: state, executionActive: true,
      } }
    })
    await store.loadMessages('A')
    t.mock.method(request, 'post', async () => { throw new Error('creation unavailable') })
    await assert.rejects(store.startNewSession('new'), /creation unavailable/)
    assert.equal(store.activeSessionId, 'A')
    assert.equal(store.messages[0].content, 'original reply')
    assert.equal(store.isStreaming, state === 'RUNNING')
    if (state === 'UNKNOWN') assert.equal(store.recoverableTarget.attemptId, 'attempt-A')
    t.mock.timers.tick(1500)
    await nextTurn()
    assert.equal(statusCalls, state === 'RUNNING' ? 1 : 0)
    assert.equal(store.isStreaming, false)
    if (state !== 'UNKNOWN') assert.equal(store.activeRun, null)
  })
}

test('late creation failure cannot restart polling or clear a newer conversation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  const pending = Promise.withResolvers()
  t.mock.method(request, 'post', async () => pending.promise)
  const rejected = assert.rejects(store.startNewSession('new'), /creation unavailable/)
  t.mock.method(request, 'get', async () => detail('B'))
  await store.loadMessages('B')
  store.activeRun = { conversationId: 'B', runId: 'run-B', executionActive: true }
  store.isStreaming = true
  pending.reject(new Error('creation unavailable'))
  await rejected
  request.get = async () => assert.fail('obsolete creation must not start a status request')
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(store.activeSessionId, 'B')
  assert.equal(store.activeRun.runId, 'run-B')
  assert.equal(store.isStreaming, true)
})

for (const operation of ['load', 'create']) {
  test(`late ${operation} cannot commit after the same account logs in again`, async (t) => {
    const { store, auth } = setup()
    const pending = deferred()
    t.mock.method(request, operation === 'load' ? 'get' : 'post', async () => pending.promise)
    const response = operation === 'load' ? store.loadMessages('A') : store.startNewSession('new')
    const rejected = assert.rejects(response, { name: 'SyncScopeChangedError' })
    auth.loginGeneration = Symbol('new login')
    assert.equal(store.activeSessionId, null)
    store.activeSessionId = 'A'
    store.messages = [{ id: 'current', conversationId: 'A', role: 'USER', content: 'current login', status: 'COMPLETED', parts: [] }]
    pending.resolve(operation === 'load' ? detail('A') : session('new'))
    await rejected
    assert.equal(store.messages[0].content, 'current login')
    assert.equal(store.activeSessionId, 'A')
  })
}

test('a stale subject-list lookup cannot create or activate a conversation after another selection', async (t) => {
  const { store } = setup()
  const storage = globalThis.localStorage
  globalThis.localStorage = { getItem: () => 'not-loaded', setItem() { assert.fail('stale mapping write') } }
  t.after(() => { globalThis.localStorage = storage })
  const pending = deferred()
  t.mock.method(request, 'get', async () => pending.promise)
  t.mock.method(request, 'post', async () => { assert.fail('stale create') })
  const rejected = assert.rejects(store.startSubjectConversation('subject-A'), { name: 'SyncScopeChangedError' })
  request.get = async () => detail('B')
  await store.loadMessages('B')
  pending.resolve([session('not-loaded')])
  await rejected
  assert.equal(store.activeSessionId, 'B')
  assert.equal(store.messages[0].content, 'B')
})

test('disconnect keeps polling beyond 90 seconds and restores canonical completion without resending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  let sends = 0
  let statusCalls = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => { sends += 1; return disconnectedResponse(JSON.parse(init.body).requestId) })
  t.mock.method(request, 'get', async (url) => String(url).includes('/runs/')
    ? status(++statusCalls > 61 ? 'COMPLETED' : 'RUNNING') : detail('A', 'canonical final reply'))
  await assert.rejects(store.sendMessage('question'), /stream disconnected/)
  for (let index = 0; index < 60; index += 1) { t.mock.timers.tick(1500); await nextTurn() }
  assert.equal(statusCalls, 61)
  assert.equal(store.isStreaming, true)
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(store.isStreaming, false)
  assert.equal(store.activeRun, null)
  assert.equal(store.messages[0].content, 'canonical final reply')
  assert.equal(store.lastError, null)
  assert.equal(sends, 1)
})

test('disconnect with UNKNOWN stops polling and exposes the persisted recovery target', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => disconnectedResponse(JSON.parse(init.body).requestId))
  t.mock.method(request, 'get', async () => { calls += 1; return status('UNKNOWN') })
  await assert.rejects(store.sendMessage('question'), /stream disconnected/)
  assert.equal(store.isStreaming, false)
  assert.equal(store.activeRun.executionActive, true)
  assert.equal(store.recoverableTarget.attemptId, 'attempt-A')
  t.mock.timers.tick(330000)
  await nextTurn()
  assert.equal(calls, 1)
})

test('late disconnect status cannot clear a newly selected conversation or its active stream', async (t) => {
  const { store } = setup()
  const pending = deferred()
  let queried = false
  t.mock.method(globalThis, 'fetch', async (_url, init) => disconnectedResponse(JSON.parse(init.body).requestId))
  t.mock.method(request, 'get', async url => {
    if (String(url).includes('/runs/')) { queried = true; return pending.promise }
    return detail('B')
  })
  const rejected = assert.rejects(store.sendMessage('question'), /stream disconnected/)
  while (!queried) await nextTurn()
  await store.loadMessages('B')
  store.activeRun = { conversationId: 'B', runId: 'run-B', requestId: 'request-B', executionActive: true }
  store.isStreaming = true
  store.streamingContent = 'new conversation response'
  pending.resolve(status('COMPLETED'))
  await rejected
  assert.equal(store.activeSessionId, 'B')
  assert.equal(store.activeRun.runId, 'run-B')
  assert.equal(store.isStreaming, true)
  assert.equal(store.streamingContent, 'new conversation response')
  assert.equal(store.messages[0].content, 'B')
})

test('a status query still in flight after account replacement cannot commit to that account', async (t) => {
  const { store, auth } = setup()
  const pending = deferred()
  let queried = false
  t.mock.method(globalThis, 'fetch', async (_url, init) => disconnectedResponse(JSON.parse(init.body).requestId))
  t.mock.method(request, 'get', async () => { queried = true; return pending.promise })
  const rejected = assert.rejects(store.sendMessage('question'), /stream disconnected/)
  while (!queried) await nextTurn()
  auth.user = { ...auth.user, id: 'other-owner' }
  store.activeRun = { conversationId: 'A', runId: 'new-owner-run', requestId: 'new-owner-request', executionActive: true }
  store.streamingContent = 'other owner'
  pending.resolve(status('UNKNOWN'))
  await rejected
  assert.equal(store.activeRun.runId, 'new-owner-run')
  assert.equal(store.streamingContent, 'other owner')
})

test('bounded polling reports an unconfirmed run while retaining its stop capability', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => disconnectedResponse(JSON.parse(init.body).requestId))
  t.mock.method(request, 'get', async () => { calls += 1; return status() })
  await assert.rejects(store.sendMessage('question'), /stream disconnected/)
  for (let index = 0; index < 220; index += 1) { t.mock.timers.tick(1500); await nextTurn() }
  assert.equal(calls, 221)
  assert.equal(store.lastErrorCode, 'CHAT_STATUS_POLL_TIMEOUT')
  assert.equal(store.activeRun.executionActive, true)
  assert.equal(store.isStreaming, true)
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(calls, 221)
})

test('late canonical history after a settled poll cannot replace a new conversation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  const pending = deferred()
  let calls = 0
  let loadingHistory = false
  t.mock.method(globalThis, 'fetch', async (_url, init) => disconnectedResponse(JSON.parse(init.body).requestId))
  t.mock.method(request, 'get', async url => {
    if (String(url).includes('/runs/')) return status(++calls === 1 ? 'RUNNING' : 'COMPLETED')
    if (String(url).endsWith('/B')) return detail('B')
    loadingHistory = true
    return pending.promise
  })
  await assert.rejects(store.sendMessage('question'), /stream disconnected/)
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(loadingHistory, true)
  await store.loadMessages('B')
  store.lastError = 'new conversation state'
  pending.resolve(detail('A', 'late final reply'))
  await nextTurn()
  assert.equal(store.messages[0].content, 'B')
  assert.equal(store.lastError, 'new conversation state')
})

test('a disconnected run retry follows status to completion without another model retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store } = setup()
  store.messages = [{ id: 'user-A', conversationId: 'A', role: 'USER', status: 'FAILED', content: 'question', parts: [], runId: 'run-A' }]
  let sends = 0
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sends += 1
    assert.ok(String(url).endsWith('/api/ai/conversations/A/runs/run-A/attempts'))
    return disconnectedResponse(JSON.parse(init.body).requestId)
  })
  t.mock.method(request, 'get', async url => String(url).includes('/runs/')
    ? status(++calls === 1 ? 'RUNNING' : 'COMPLETED') : detail('A', 'retry completed'))
  await store.retryPendingMessage('user-A')
  assert.equal(store.isStreaming, true)
  t.mock.timers.tick(1500)
  await nextTurn()
  assert.equal(store.isStreaming, false)
  assert.equal(store.messages[0].content, 'retry completed')
  assert.equal(sends, 1)
})

test('canonical FAILED history keeps server run identity so the interrupted turn can retry', async (t) => {
  const { store } = setup()
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body)
    requests.push(String(url))
    if (requests.length === 1) return disconnectedResponse(body.requestId)
    const event = { protocolVersion: 1, conversationId: 'A', runId: 'run-A', attemptId: 'retry-attempt',
      requestId: body.requestId, userMessageId: 'user-A', replyMessageId: 'retry-reply', sequence: 1,
      event: 'run.completed', payload: { executionActive: false } }
    return new Response(`event: run.completed\ndata: ${JSON.stringify(event)}\n\n`, {
      status: 200, headers: { 'Content-Type': 'text/event-stream' },
    })
  })
  t.mock.method(request, 'get', async url => String(url).includes('/runs/')
    ? { ...status('FAILED'), userMessageId: 'user-A', currentReplyMessageId: 'reply-A' }
    : { ...detail('A'), messages: [
      { id: 'user-A', role: 'USER', status: 'COMPLETED', content: 'question', parts: [] },
      { id: 'reply-A', role: 'ASSISTANT', status: 'FAILED', content: 'partial reply', parts: [] },
    ] })
  await assert.rejects(store.sendMessage('question'), /stream disconnected/)
  assert.equal(store.messages.find(message => message.id === 'user-A').runId, 'run-A')
  assert.equal(store.messages.find(message => message.id === 'reply-A').runId, 'run-A')
  await store.retryPendingMessage('reply-A')
  assert.equal(requests.length, 2)
  assert.ok(requests[1].endsWith('/api/ai/conversations/A/runs/run-A/attempts'))
})

test('loginGeneration change synchronously clears chat state and abortStream/cross-subject createSession fail cleanly', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store, auth } = setup()
  store.sessions = [
    { ...session('A'), subjectId: 'sub-A' },
  ]
  store.activeSessionId = 'A'
  store.activeRun = { conversationId: 'A', runId: 'run-A', requestId: 'req-A', executionActive: true, status: 'RUNNING' }
  store.isStreaming = true
  store.streamingContent = 'partial chunk'
  store.streamingReasoning = 'thinking'
  store.streamingParts = [{ id: 'p-1', kind: 'text', text: 'partial chunk' }]
  store.setActivityDraft('comp-1', 'draft-A', 'A')
  store.setActivityDraft('comp-1', 'draft-B', 'B')
  assert.equal(store.getActivityDraft('comp-1', 'A'), 'draft-A')
  assert.equal(store.getActivityDraft('comp-1', 'B'), 'draft-B')

  // Switching to Subject B when createSession fails must NOT resume polling Subject A's old run
  t.mock.method(request, 'post', async () => { throw new Error('offline') })
  t.mock.method(request, 'get', async () => { assert.fail('must not poll old subject run on failed new subject creation') })
  await assert.rejects(store.startNewSession('B chat', 'sub-B'), /offline/)
  assert.equal(store.isStreaming, false)
  assert.equal(store.activeRun, null)
  assert.equal(store.streamingContent, '')
  t.mock.timers.tick(1500)
  await nextTurn()

  // Auth loginGeneration reset must synchronously clear all chat data, drafts, errors and streaming flags
  store.messages = [{ id: 'm1', conversationId: 'legacy', role: 'USER', status: 'COMPLETED', content: 'hi', parts: [] }]
  store.isStreaming = true
  store.streamingContent = 'still streaming'
  store.activeRun = { conversationId: 'legacy', runId: 'run-2', requestId: 'req-2', executionActive: true, status: 'RUNNING' }
  auth.loginGeneration = Symbol('account-B')
  assert.deepEqual(store.sessions, [])
  assert.equal(store.activeSessionId, null)
  assert.deepEqual(store.messages, [])
  assert.equal(store.isStreaming, false)
  assert.equal(store.streamingContent, '')
  assert.equal(store.activeRun, null)
  assert.equal(store.lastError, null)
  assert.equal(store.lastErrorCode, null)
  assert.equal(store.getActivityDraft('comp-1', 'A'), undefined)
  assert.equal(store.getActivityDraft('comp-1', 'B'), undefined)
})

test('stale loadSessions response resolving after subject switch or new session creation cannot evict activeSession', async (t) => {
  const { store } = setup()
  const staleList = deferred()
  t.mock.method(request, 'get', async (url) => {
    if (String(url).startsWith('/api/ai/conversations')) {
      return staleList.promise
    }
    return detail('A')
  })
  t.mock.method(request, 'post', async () => ({
    ...session('new-sub-B'),
    subjectId: 'sub-B',
    chatScopeState: 'UNBOUND',
  }))

  const staleLoad = store.loadSessions('sub-A')
  const createdId = await store.startNewSubjectConversation('sub-B', '新学科对话')
  assert.equal(createdId, 'new-sub-B')
  assert.equal(store.activeSession?.id, 'new-sub-B')

  staleList.resolve([{
    id: 'old-sub-A',
    title: '旧学科',
    version: 1,
    chatProtocolVersion: 1,
    chatSupported: true,
    chatScopeState: 'BOUND',
    chatScope: { subjectId: 'sub-A', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
  }])
  await staleLoad

  assert.equal(store.activeSessionId, 'new-sub-B')
  assert.equal(store.activeSession?.id, 'new-sub-B')
  assert.equal(store.sessions.some((s) => s.id === 'old-sub-A'), false)
})

test('requestCancel aborts pre-first-event stream, recoverUnknownAttempt unlocks after generation bump, deleteSession cleans active state, and loadSessions retains UNBOUND subjectId', async (t) => {
  const { store } = setup()

  // 1. loadSessions() without subjectId preserves local UNBOUND subjectId
  store.sessions = [
    { ...session('unbound-1'), subjectId: 'sub-keep', chatScopeState: 'UNBOUND', chatScope: null },
  ]
  store.activeSessionId = 'unbound-1'
  t.mock.method(request, 'get', async () => ([
    { id: 'unbound-1', title: '未绑定对话', version: 1, chatProtocolVersion: 1, chatSupported: true, chatScopeState: 'UNBOUND', chatScope: null },
  ]))
  await store.loadSessions()
  assert.equal(store.sessions[0].subjectId, 'sub-keep')

  // 2. requestCancel() before first SSE event arrives aborts in-flight fetch and clears isStreaming
  let fetchSignal
  const pendingFetch = deferred()
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    fetchSignal = init?.signal
    return pendingFetch.promise
  })
  const sending = store.sendMessage('hello before first event').catch(() => undefined)
  while (!fetchSignal) await nextTurn()
  assert.equal(store.activeRun, null)
  assert.equal(store.isStreaming, true)
  await store.requestCancel()
  assert.equal(fetchSignal.aborted, true)
  assert.equal(store.isStreaming, false)
  pendingFetch.resolve(new Response('', { status: 200 }))
  await sending

  // 3. recoverUnknownAttempt() does not deadlock isRecovering when conversationGeneration advances without abortStream
  store.activeRun = status('UNKNOWN')
  const pendingRecover = deferred()
  t.mock.method(request, 'post', async (url) => {
    if (String(url).includes('/recover')) return pendingRecover.promise
    throw new Error('create failed')
  })
  const recovering = store.recoverUnknownAttempt()
  assert.equal(store.isRecovering, true)
  // Trigger a failing startNewSession (advances conversationGeneration without aborting active recovery)
  await assert.rejects(store.startNewSession('temp'), /create failed/)
  pendingRecover.resolve(status('FAILED'))
  await recovering
  assert.equal(store.isRecovering, false, 'isRecovering must reset in finally even if conversationGeneration changed')

  // 4. deleteSession on active session aborts active stream, clears active state, and prunes only deleted session drafts
  store.sessions = [session('del-active'), session('keep-other')]
  store.activeSessionId = 'del-active'
  store.messages = [{ id: 'm-del', conversationId: 'del-active', role: 'USER', status: 'COMPLETED', content: 'hi', parts: [] }]
  store.activeRun = { conversationId: 'del-active', runId: 'run-del', requestId: 'req-del', executionActive: true, status: 'RUNNING' }
  store.isStreaming = true
  store.lastError = 'err'
  store.lastErrorCode = 'ERR'
  store.setActivityDraft('c1', 'draft-del', 'del-active')
  store.setActivityDraft('c1', 'draft-keep', 'keep-other')
  t.mock.method(request, 'delete', async () => undefined)
  await store.deleteSession('del-active')
  assert.equal(store.activeSessionId, null)
  assert.deepEqual(store.messages, [])
  assert.equal(store.activeRun, null)
  assert.equal(store.isStreaming, false)
  assert.equal(store.lastError, null)
  assert.equal(store.lastErrorCode, null)
  assert.equal(store.getActivityDraft('c1', 'del-active'), undefined)
  assert.equal(store.getActivityDraft('c1', 'keep-other'), 'draft-keep')
})

test('loadMessages restores previous session, messages, and activeRun when conversation fetch fails unless superseded', async (t) => {
  const { store } = setup()
  const priorMessages = [{ id: 'm-a1', conversationId: 'A', role: 'USER', status: 'COMPLETED', content: 'old question', parts: [] }]
  const priorRun = { conversationId: 'A', runId: 'run-a1', requestId: 'req-a1', executionActive: false, status: 'COMPLETED' }
  store.messages = [...priorMessages]
  store.activeRun = priorRun

  t.mock.method(request, 'get', async () => {
    throw new Error('CONVERSATION_LOAD_FAILED')
  })
  await assert.rejects(store.loadMessages('B'), /CONVERSATION_LOAD_FAILED/)
  assert.equal(store.activeSessionId, 'A')
  assert.deepEqual(store.messages, priorMessages)
  assert.deepEqual(store.activeRun, priorRun)

  let rejectPendingB
  const pendingBPromise = new Promise((_, reject) => { rejectPendingB = reject })
  let calls = 0
  t.mock.method(request, 'get', async () => (++calls === 1 ? pendingBPromise : detail('A', 'refreshed A')))
  const failingLoad = assert.rejects(store.loadMessages('B'), /late failure/)
  await store.loadMessages('A')
  rejectPendingB(new Error('late failure'))
  await failingLoad
  assert.equal(store.activeSessionId, 'A')
  assert.equal(store.messages[0]?.content, 'refreshed A')
})
