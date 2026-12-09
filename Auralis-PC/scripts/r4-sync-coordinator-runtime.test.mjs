import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs'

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

const { createPinia, disposePinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { usePomodoroStore } = await import('../src/store/usePomodoroStore.ts')
const { useSourceStore } = await import('../src/store/useSourceStore.ts')
const { default: request } = await import('../src/api/request.ts')
const { getLocalRepository, getFocusSessionRepository } = await import('../src/services/localDb.ts')
const { pcSessionRuntimeManager } = await import('../src/services/sessionRuntime.ts')
const { DocumentProcessingRuntime } = await import('../src/services/documentProcessing/runtime.ts')
const {
  FreezableSqlDatabase,
  LocalReviewService,
  SessionDatabaseFrozenError,
  SyncCoordinator,
  UserSessionRuntime,
  computeKnowledgeBlockContentHashSync,
  createInitialChannelStatuses,
  createPomodoroRuntime,
} = await import('../src/services/localCore.ts')

class FakeWindow extends EventTarget {
  constructor(storage) {
    super()
    this.localStorage = storage
  }
}

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => map.set(String(key), String(value)),
    removeItem: (key) => map.delete(String(key)),
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size
    },
  }
}

function setupBrowserEnv(t) {
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalAdapter = request.defaults.adapter

  const storage = createMemoryStorage()
  const fakeWindow = new FakeWindow(storage)
  let online = true

  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: online }),
  })

  t.after(async () => {
    request.defaults.adapter = originalAdapter
    await pcSessionRuntimeManager.deactivate('unmount')
    if (originalWindowDesc) Object.defineProperty(globalThis, 'window', originalWindowDesc)
    else delete globalThis.window
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc)
    else delete globalThis.localStorage
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc)
    else delete globalThis.navigator
  })

  return {
    fakeWindow,
    setOnline: (value) => { online = value },
  }
}

function parseBody(config) {
  if (!config?.data) return {}
  return typeof config.data === 'string' ? JSON.parse(config.data) : config.data
}

function okResponse(config, data = {}) {
  return { data, status: 200, statusText: 'OK', headers: {}, config }
}

test('FOCUS_UPDATED realtime event triggers ONLY GET /api/focus-sessions without waking other channels', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  const requests = []
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    requests.push(`${String(config.method ?? 'get').toUpperCase()} ${url}`)
    if (url.includes('/api/focus-sessions')) {
      return okResponse(config, {
        items: [{
          id: 'srv-focus-only-1',
          userSeq: 3,
          clientSessionId: 'cli-focus-only-1',
          taskId: null,
          startedAt: '2026-12-09T01:00:00.000Z',
          endedAt: '2026-12-09T01:25:00.000Z',
          durationSeconds: 1500,
          completed: true,
        }],
        nextSeq: 3,
        hasMore: false,
      })
    }
    return okResponse(config, {})
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `coord-focus-only-${suffix}`
  const deviceId = `coord-dev-${suffix}`
  const focusRepo = await getFocusSessionRepository(userId, deviceId)
  await focusRepo.saveFocusSyncSeq(1)

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-fo', refreshToken: 'ref-fo' },
    sessionId: 'sess-fo',
    serverDeviceId: deviceId,
  })
  const pomodoroStore = usePomodoroStore()
  await pomodoroStore.initialize()
  const syncStore = useSyncStore()
  t.mock.timers.enable({ apis: ['setTimeout'] })

  fakeWindow.dispatchEvent(new CustomEvent('auralis-realtime-event', {
    detail: {
      type: 'FOCUS_UPDATED',
      resourceType: 'FOCUS_SESSION',
      resourceId: 'srv-focus-only-1',
      cursor: '3',
      occurredAt: '2026-12-09T01:25:01.000Z',
    },
  }))

  t.mock.timers.tick(500)
  for (let i = 0; i < 40 && (syncStore.isSyncing || requests.length === 0); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }

  assert.equal(requests.length, 1)
  assert.match(requests[0], /^GET \/api\/focus-sessions/)
  assert.equal(requests.some((entry) => entry.includes('/api/sync/')), false)
  assert.equal(requests.some((entry) => entry.includes('/api/reviews/')), false)
  assert.equal(requests.some((entry) => entry.includes('/api/overviews/')), false)
  assert.equal(pomodoroStore.localSessions.some((s) => s.clientSessionId === 'cli-focus-only-1'), true)
})

test('focus write escalates core -> focus only when a pending TASK dependency exists', async (t) => {
  setupBrowserEnv(t)
  const requests = []
  let nextServerSeq = 10

  request.defaults.adapter = async (config) => {
    const method = String(config.method ?? 'get').toUpperCase()
    const url = String(config.url ?? '')
    requests.push(`${method} ${url}`)
    if (url.includes('/api/sync/push')) {
      const body = parseBody(config)
      return okResponse(config, {
        results: (body.mutations ?? []).map((mutation) => ({
          clientMutationId: mutation.clientMutationId,
          resourceType: mutation.resourceType,
          resourceId: mutation.resourceId,
          mutationType: mutation.mutationType,
          decision: 'APPLIED',
          current: { ...mutation.payload, version: 1 },
        })),
        serverCursor: 'cur-focus-esc',
      })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-focus-esc', hasMore: false, resetRequired: false })
    }
    if (method === 'POST' && url.includes('/api/focus-sessions')) {
      const body = parseBody(config)
      nextServerSeq += 1
      return okResponse(config, {
        id: `srv-${body.clientSessionId}`,
        userSeq: nextServerSeq,
        clientSessionId: body.clientSessionId,
        taskId: body.taskId ?? null,
        startedAt: body.startedAt,
        endedAt: body.endedAt,
        durationSeconds: body.durationSeconds,
        completed: body.completed,
      })
    }
    if (method === 'GET' && url.includes('/api/focus-sessions')) {
      return okResponse(config, { items: [], nextSeq: nextServerSeq, hasMore: false })
    }
    return okResponse(config, {})
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `coord-focus-esc-${suffix}`
  const deviceId = `coord-focus-dev-${suffix}`
  const repo = await getLocalRepository(userId, deviceId)
  await repo.saveCursor('cur-focus-start', false)

  const taskId = `task-dep-${suffix}`
  await repo.commitMutation({
    resourceType: 'TASK',
    resourceId: taskId,
    value: { id: taskId, title: 'Pending task', status: 'TODO', version: 0 },
    version: 0,
    mutation: {
      clientMutationId: `mut-${taskId}`,
      resourceType: 'TASK',
      resourceId: taskId,
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: { id: taskId, title: 'Pending task', status: 'TODO' },
    },
  })

  const focusRepo = await getFocusSessionRepository(userId, deviceId)
  await focusRepo.saveFocusSyncSeq(10)
  await focusRepo.finalize(createPomodoroRuntime(), {
    clientSessionId: `cli-dep-${suffix}`,
    taskId,
    startedAt: '2026-12-09T02:00:00.000Z',
    endedAt: '2026-12-09T02:25:00.000Z',
    durationSeconds: 1500,
    completed: true,
  })

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-fe', refreshToken: 'ref-fe' },
    sessionId: 'sess-fe',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()
  t.mock.timers.enable({ apis: ['setTimeout'] })

  // Case A: pending TASK referenced -> must escalate core -> focus
  syncStore.requestBackgroundSync('write', ['focus'])
  t.mock.timers.tick(500)
  for (let i = 0; i < 50 && (syncStore.isSyncing || !requests.some((r) => r.startsWith('POST /api/focus-sessions'))); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  const pushIndex = requests.findIndex((r) => r.includes('/api/sync/push'))
  const focusPostIndex = requests.findIndex((r) => r.startsWith('POST /api/focus-sessions'))
  assert.ok(pushIndex >= 0, 'core push must execute when pending TASK exists')
  assert.ok(focusPostIndex > pushIndex, 'core push must finish before focus POST')
  assert.equal(requests.some((r) => r.includes('/api/reviews/')), false)
  assert.equal(requests.some((r) => r.includes('/api/overviews/')), false)

  // Case B: standalone focus session with no pending task dependency -> focus channel ONLY
  requests.length = 0
  await focusRepo.finalize(createPomodoroRuntime(), {
    clientSessionId: `cli-indep-${suffix}`,
    taskId: null,
    startedAt: '2026-12-09T03:00:00.000Z',
    endedAt: '2026-12-09T03:25:00.000Z',
    durationSeconds: 1500,
    completed: true,
  })
  syncStore.requestBackgroundSync('write', ['focus'])
  t.mock.timers.tick(500)
  for (let i = 0; i < 50 && (syncStore.isSyncing || !requests.some((r) => r.startsWith('POST /api/focus-sessions'))); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(requests.some((r) => r.includes('/api/sync/')), false, 'standalone focus must skip /api/sync/*')
  assert.equal(requests.some((r) => r.startsWith('POST /api/focus-sessions')), true)
})

test('speculative standalone Review with behind-version KB escalates core -> review without marking conflict', async (t) => {
  setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `coord-rev-${suffix}`
  const deviceId = `coord-rev-dev-${suffix}`
  const subjectId = `subj-rev-${suffix}`
  const kbId = `kb-rev-${suffix}`
  const content = 'Same markdown body across non-content KB metadata update'
  const contentHash = computeKnowledgeBlockContentHashSync({ content })
  assert.ok(contentHash)

  let serverKbVersion = 2
  const calls = []
  request.defaults.adapter = async (config) => {
    const method = String(config.method ?? 'get').toUpperCase()
    const url = String(config.url ?? '')
    calls.push(`${method} ${url}`)
    if (url.includes('/api/reviews/lifecycle/changes')) {
      return okResponse(config, { items: [], nextSeq: 1, hasMore: false })
    }
    if (url.includes('/api/reviews/lifecycle/history')) {
      return okResponse(config, {
        knowledgeBlockId: kbId,
        knowledgeBlockVersion: serverKbVersion,
        protocolVersion: 2,
        state: null,
        commands: [],
        effectiveReviews: [],
      })
    }
    if (url.includes('/api/sync/push')) {
      return okResponse(config, { results: [], serverCursor: 'cur-rev-2' })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, {
        changes: [{
          cursor: 'cur-rev-2',
          resourceType: 'KNOWLEDGE_BLOCK',
          resourceId: kbId,
          mutationType: 'UPDATE',
          version: serverKbVersion,
          deletedAt: null,
          createdAt: '2026-12-09T04:00:00.000Z',
          payload: { id: kbId, subjectId, title: 'Updated title v2', content, version: serverKbVersion },
        }],
        nextCursor: 'cur-rev-2',
        hasMore: false,
        resetRequired: false,
      })
    }
    if (method === 'POST' && url.includes('/api/reviews/lifecycle/learning-completions')) {
      const body = parseBody(config)
      return okResponse(config, {
        commandId: `cmd-${body.clientCommandId}`,
        clientCommandId: body.clientCommandId,
        action: 'LEARNING_COMPLETED',
        occurredAt: body.occurredAt,
        knowledgeBlockVersion: serverKbVersion,
        state: {
          knowledgeBlockId: kbId,
          dueAt: '2026-12-10T04:00:00.000Z',
          version: 0,
          knowledgeBlockVersion: serverKbVersion,
          needsLearning: false,
          mastered: false,
          stableSuccessCount: 1,
          nextReviewStage: 'EARLY_RECALL',
          lastPracticeAt: body.occurredAt,
          lastReviewId: null,
          pendingReviewId: null,
          contentHash,
        },
        effectiveReview: null,
      })
    }
    return okResponse(config, {})
  }

  const repo = await getLocalRepository(userId, deviceId)
  await repo.saveCursor('cur-rev-1', false)
  await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Subj', version: 1 }, { version: 1, syncStatus: 'synced' })
  await repo.upsert('KNOWLEDGE_BLOCK', kbId, { id: kbId, subjectId, title: 'Title v1', content, version: 1 }, { version: 1, syncStatus: 'synced' })
  const localReview = new LocalReviewService((await import('../src/services/localDb.ts')).getLocalSqlDatabase(), repo)
  const occurredAt = '2026-12-09T04:01:00.000Z'
  const clientCommandId = `cmd-learn-${suffix}`
  await localReview.executeCommand(
    userId,
    deviceId,
    kbId,
    clientCommandId,
    'LEARNING_COMPLETED',
    null,
    occurredAt,
    0,
    contentHash,
    {
      clientCommandId,
      knowledgeBlockId: kbId,
      knowledgeBlockVersion: 1,
      baseVersion: 0,
      contentHash,
      expectedStateAbsent: true,
      occurredAt,
    },
    subjectId,
  )

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-re', refreshToken: 'ref-re' },
    sessionId: 'sess-re',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()

  // Trigger standalone review flush: must detect v1 < v2, escalate core -> review, and complete learning without conflict!
  await syncStore.flushNow(['review'])

  assert.equal(syncStore.reviewSyncError, null)
  assert.equal(syncStore.lastSyncError, null)
  const pullIndex = calls.findIndex((c) => c.includes('/api/sync/pull'))
  const postCompletionIndex = calls.findIndex((c) => c.startsWith('POST /api/reviews/lifecycle/learning-completions'))
  assert.ok(pullIndex >= 0, 'escalated pass must pull updated KB from Core')
  assert.ok(postCompletionIndex > pullIndex, 'Review dispatch must happen after escalated Core pull')
  const updatedKb = await repo.read('KNOWLEDGE_BLOCK', kbId)
  assert.equal(updatedKb?.version, 2)
})

test('FreezableSqlDatabase drains in-flight transactions with pre-commit rollback and rejects subsequent ops', async () => {
  const rawSql = await createTestSqlDatabase()
  try {
    await rawSql.execute('CREATE TABLE IF NOT EXISTS freeze_probe (id TEXT PRIMARY KEY)')
    const freezable = new FreezableSqlDatabase(rawSql)
    assert.equal(freezable.getState(), 'active')

    let enteredTx
    let releaseTx
    const txEntered = new Promise((resolve) => { enteredTx = resolve })
    const txProceed = new Promise((resolve) => { releaseTx = resolve })

    const txPromise = freezable.transaction(async (tx) => {
      await tx.execute('INSERT INTO freeze_probe (id) VALUES ($1)', ['uncommitted-row'])
      enteredTx()
      await txProceed
      return 'ok'
    })

    await txEntered
    const drainPromise = freezable.disposeAndDrain()
    assert.equal(freezable.getState(), 'draining')

    await assert.rejects(
      freezable.execute('INSERT INTO freeze_probe (id) VALUES ($1)', ['late-write']),
      SessionDatabaseFrozenError,
    )
    await assert.rejects(
      freezable.select('SELECT id FROM freeze_probe'),
      SessionDatabaseFrozenError,
    )

    releaseTx()
    await assert.rejects(txPromise, SessionDatabaseFrozenError)
    await drainPromise
    assert.equal(freezable.getState(), 'frozen')
    assert.equal(freezable.isFrozen(), true)

    const persistedRows = await rawSql.select('SELECT id FROM freeze_probe')
    assert.deepEqual(persistedRows, [], 'interrupted transaction must roll back before commit')
  } finally {
    rawSql.close()
  }
})

test('UserSessionRuntime.dispose runs beforeFreeze on auth-change and skips it on reset before freezing DB', async () => {
  const rawSql = await createTestSqlDatabase()
  try {
    await rawSql.execute('CREATE TABLE IF NOT EXISTS runtime_probe (id TEXT PRIMARY KEY)')
    const events = []

    const createRepo = (db) => ({ db })
    const runtimeA = new UserSessionRuntime({
      identity: { userId: 'u-1', serverDeviceId: 'd-1', sessionId: 's-1' },
      database: rawSql,
      createLocalRepository: createRepo,
      createOverviewRepository: createRepo,
      createFocusRepository: createRepo,
      createReviewRepository: createRepo,
      extensions: [{
        name: 'archiver',
        beforeFreeze: async (reason) => {
          events.push(`beforeFreeze:${reason}`)
          await runtimeA.db.execute('INSERT INTO runtime_probe (id) VALUES ($1)', ['archived-on-logout'])
        },
        stop: (reason) => {
          events.push(`stop:${reason}`)
        },
      }],
    })

    await runtimeA.dispose('auth-change')
    assert.deepEqual(events, ['beforeFreeze:auth-change', 'stop:auth-change'])
    assert.equal(runtimeA.db.isFrozen(), true)
    await assert.rejects(
      runtimeA.db.execute('INSERT INTO runtime_probe (id) VALUES ($1)', ['after-freeze']),
      SessionDatabaseFrozenError,
    )
    const rows = await rawSql.select('SELECT id FROM runtime_probe')
    assert.deepEqual(rows.map((row) => ({ id: row.id })), [{ id: 'archived-on-logout' }])

    const resetEvents = []
    const runtimeB = new UserSessionRuntime({
      identity: { userId: 'u-1', serverDeviceId: 'd-1', sessionId: 's-2' },
      database: rawSql,
      createLocalRepository: createRepo,
      createOverviewRepository: createRepo,
      createFocusRepository: createRepo,
      createReviewRepository: createRepo,
      extensions: [{
        name: 'archiver',
        beforeFreeze: () => {
          resetEvents.push('unexpected-beforeFreeze')
        },
        stop: (reason) => {
          resetEvents.push(`stop:${reason}`)
        },
      }],
    })

    await runtimeB.dispose('reset')
    assert.deepEqual(resetEvents, ['stop:reset'])
    assert.equal(runtimeB.db.isFrozen(), true)
  } finally {
    rawSql.close()
  }
})

test('Dual-layer errors keep domain blockers and channel errors isolated and preserve offline status', async (t) => {
  const { setOnline } = setupBrowserEnv(t)
  let coreMode = 'ok'
  let reviewMode = 'ok'

  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    if (url.includes('/api/sync/push') || url.includes('/api/sync/pull')) {
      if (coreMode === 'fail-503') {
        const err = new Error('Unavailable')
        err.response = { status: 503, data: { title: 'Unavailable', status: 503 } }
        throw err
      }
      return okResponse(config, {
        results: [],
        changes: [],
        nextCursor: 'cur-dual-1',
        serverCursor: 'cur-dual-1',
        hasMore: false,
        resetRequired: false,
      })
    }
    if (url.includes('/api/reviews/lifecycle/changes')) {
      if (reviewMode === 'protocol-v1') {
        return okResponse(config, {
          items: [{
            seq: 1,
            history: {
              knowledgeBlockId: 'kb-legacy',
              knowledgeBlockVersion: 1,
              protocolVersion: 1,
              state: null,
              commands: [],
              effectiveReviews: [],
            },
          }],
          nextSeq: 1,
          hasMore: false,
        })
      }
      return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
    }
    if (url.includes('/api/focus-sessions')) {
      return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
    }
    return okResponse(config, {})
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `coord-dual-${suffix}`
  const deviceId = `coord-dual-dev-${suffix}`
  const repo = await getLocalRepository(userId, deviceId)
  await repo.saveCursor('cur-dual-0', false)

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-dl', refreshToken: 'ref-dl' },
    sessionId: 'sess-dl',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()

  // 1. Review domain blocker does NOT pollute lastSyncError / transportError
  reviewMode = 'protocol-v1'
  await syncStore.flushNow(['review'])
  assert.equal(syncStore.channelStatuses.review.domainBlocker?.code, 'PROTOCOL_BLOCKED')
  assert.ok(syncStore.reviewSyncError)
  assert.equal(syncStore.lastSyncError, null)
  assert.equal(syncStore.channelStatuses.core.transportError, null)

  // 2. Core transport failure sets lastSyncError; subsequent standalone Focus success clears ONLY focus error state
  reviewMode = 'ok'
  coreMode = 'fail-503'
  await assert.rejects(syncStore.flushNow(['core']))
  assert.equal(syncStore.lastSyncErrorCode, 'SERVICE_UNAVAILABLE')
  assert.equal(syncStore.channelStatuses.core.transportError?.code, 'SERVICE_UNAVAILABLE')

  await syncStore.flushNow(['focus'])
  assert.equal(syncStore.channelStatuses.focus.transportError, null)
  assert.ok(syncStore.channelStatuses.focus.lastSucceededAt)
  assert.equal(syncStore.channelStatuses.core.transportError?.code, 'SERVICE_UNAVAILABLE')
  assert.equal(syncStore.lastSyncErrorCode, 'SERVICE_UNAVAILABLE')

  // 3. Offline transport failure while !isOnline() does not set transportError on SyncCoordinator
  setOnline(false)
  let snapshot = {
    lastSyncError: null,
    lastSyncErrorCode: null,
    channels: createInitialChannelStatuses(),
  }
  const offlineCoordinator = new SyncCoordinator({
    scope: { key: Symbol('offline-scope'), isCurrent: () => true },
    isOnline: () => false,
    isAutoSyncEnabled: () => true,
    classifyError: () => ({ message: '网络中断', code: 'NETWORK_OFFLINE' }),
    onSnapshotChange: (next) => { snapshot = next },
    runCore: async () => {
      throw Object.assign(new Error('Network offline'), { code: 'ERR_NETWORK' })
    },
  })
  // Even if navigator goes offline mid-cycle:
  let onlineChecks = 0
  const transitioningCoordinator = new SyncCoordinator({
    scope: { key: Symbol('mid-offline-scope'), isCurrent: () => true },
    isOnline: () => {
      onlineChecks += 1
      return onlineChecks <= 1
    },
    isAutoSyncEnabled: () => true,
    classifyError: () => ({ message: '同步失败', code: 'SYNC_FAILED' }),
    onSnapshotChange: (next) => { snapshot = next },
    runCore: async () => {
      throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
    },
  })
  await assert.rejects(transitioningCoordinator.flushNow(['core']), /Network Error/)
  assert.equal(snapshot.channels.core.transportError, null)
  assert.equal(snapshot.lastSyncError, null)
  await offlineCoordinator.disposeAndWait()
  await transitioningCoordinator.disposeAndWait()
})

test('DocumentProcessingRuntime syncHandler skips non-SOURCE updates unless hadSnapshotReset is true', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  fakeWindow.__TAURI_INTERNALS__ = {
    invoke: async (cmd) => {
      if (cmd === 'reconcile_local_assets') return { files: [], removedStagingFiles: 0, quarantinedFiles: [] }
      if (cmd === 'ocr_warmup') return { ready: true }
      if (cmd === 'crypto_has_master_key') return true
      return false
    },
  }
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, {
        latestCursor: 'cur-doc-rt',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-doc-rt', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/sync/push')) {
      return okResponse(config, { results: [], serverCursor: 'cur-doc-rt' })
    }
    return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
  }

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `doc-rt-${suffix}`
  const deviceId = `doc-rt-dev-${suffix}`
  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-dr', refreshToken: 'ref-dr' },
    sessionId: 'sess-dr',
    serverDeviceId: deviceId,
  })

  const sourceStore = useSourceStore()
  let refreshCalls = 0
  sourceStore.refreshLocalProjection = async () => {
    refreshCalls += 1
    return []
  }

  const runtime = new DocumentProcessingRuntime()
  try {
    await runtime.start()
    assert.ok(runtime.getSnapshot(), 'runtime must start and register listeners')
    refreshCalls = 0

    fakeWindow.dispatchEvent(new CustomEvent('auralis-sync-updated', {
      detail: { resourceTypes: ['REVIEW_STATE', 'STATS'], hadSnapshotReset: false },
    }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(refreshCalls, 0, 'non-SOURCE sync events must not wake DocumentProcessingRuntime')

    fakeWindow.dispatchEvent(new CustomEvent('auralis-sync-updated', {
      detail: { resourceTypes: ['SOURCE'], hadSnapshotReset: false },
    }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(refreshCalls, 1, 'SOURCE update must wake DocumentProcessingRuntime')

    fakeWindow.dispatchEvent(new CustomEvent('auralis-sync-updated', {
      detail: { resourceTypes: [], hadSnapshotReset: true },
    }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(refreshCalls, 2, 'snapshot reset must wake DocumentProcessingRuntime')
  } finally {
    runtime.stop()
  }
})
