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
const { useChatStore } = await import('../src/store/useChatStore.ts')
const { default: request } = await import('../src/api/request.ts')
const { useSyncApi } = await import('../src/api/useSyncApi.ts')
const {
  beginLocalDatabaseResetBarrier,
  getLocalRepository,
  getOverviewRepository,
  getFocusSessionRepository,
  getLocalAssetRepository,
  getScopedSqlDatabase,
  localDb,
} = await import('../src/services/localDb.ts')
const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
const { getOrCreateLocalAssetService } = await import('../src/services/localAssetService.ts')
const { getOrCreateLocalSourceDraftService } = await import('../src/services/localSourceDraftService.ts')
const { bumpLocalAssetResetEpoch, withLocalAssetLifecycleLock } = await import('../src/services/localAssetLifecycleLock.ts')
const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')
const { RealtimeController } = await import('../src/services/realtimeController.ts')
const { getActivePcSessionRuntime, pcSessionRuntimeManager, registerPcSessionExtensionFactory } = await import('../src/services/sessionRuntime.ts')
const { DocumentProcessingRuntime, documentProcessingRuntime } = await import('../src/services/documentProcessing/runtime.ts')
const {
  CoreOverviewRepository,
  CoreOverviewResultsSyncService,
  FreezableSqlDatabase,
  LocalReviewService,
  SessionDatabaseFrozenError,
  SessionRuntimeManager,
  SyncCoordinator,
  SyncOfflineError,
  SyncScopeChangedError,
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

  syncStore.requestRealtimeEventSync({
    type: 'FOCUS_UPDATED',
    resourceType: 'FOCUS_SESSION',
    resourceId: 'srv-focus-only-1',
    cursor: '3',
    occurredAt: '2026-12-09T01:25:01.000Z',
  })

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
  const localReview = new LocalReviewService((await import('../src/services/localDb.ts')).getScopedSqlDatabase(userId, deviceId), repo)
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

test('resetOfflineData active-reset barrier blocks mid-wipe same-session reactivation without blocking other users', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  const syncCalls = []
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    syncCalls.push(url)
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, {
        latestCursor: 'cur-reset-barrier',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-reset-barrier', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/sync/push')) {
      return okResponse(config, { results: [], serverCursor: 'cur-reset-barrier' })
    }
    return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `reset-barrier-${suffix}`
  const deviceId = `reset-barrier-dev-${suffix}`
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-rb', refreshToken: 'ref-rb' },
    sessionId: 'sess-rb',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()

  const originalResetStorage = LocalRepository.prototype.resetOfflineStorage
  let releaseResetGate
  let enteredResetGate
  const resetEntered = new Promise((resolve) => { enteredResetGate = resolve })
  const resetGate = new Promise((resolve) => { releaseResetGate = resolve })
  t.after(() => {
    LocalRepository.prototype.resetOfflineStorage = originalResetStorage
    releaseResetGate?.()
  })

  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    enteredResetGate()
    await resetGate
    return originalResetStorage.apply(this, args)
  }

  t.mock.timers.enable({ apis: ['setTimeout'] })
  const resetPromise = syncStore.resetOfflineData()
  await resetEntered

  syncCalls.length = 0
  assert.equal(pcSessionRuntimeManager.getCurrent(), null, 'runtime must stay deactivated during active reset')

  fakeWindow.dispatchEvent(new Event('online'))
  syncStore.requestRealtimeEventSync({
    type: 'FOCUS_UPDATED',
    resourceType: 'FOCUS_SESSION',
    resourceId: 'f-1',
    cursor: '1',
    occurredAt: '2026-12-09T05:00:00.000Z',
  })
  syncStore.requestBackgroundSync('write', ['core'])
  await syncStore.flushNow()
  t.mock.timers.tick(500)
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(pcSessionRuntimeManager.getCurrent(), null, 'mid-reset triggers must not reactivate same-session runtime')
  assert.deepEqual(syncCalls, [], 'no sync HTTP requests may execute before resetOfflineStorage completes')

  releaseResetGate()
  await resetPromise
  assert.ok(pcSessionRuntimeManager.getCurrentFor(userId, deviceId, 'sess-rb'), 'runtime must reactivate once reset completes')
})

test('LocalAssetRepository serializes writes by owner/device even across raw and FreezableSqlDatabase wrappers', async (t) => {
  setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `asset-serial-${suffix}`
  const deviceId = `asset-serial-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-as', refreshToken: 'ref-as' },
    sessionId: 'sess-as',
    serverDeviceId: deviceId,
  })
  useSyncStore()

  const runtime = pcSessionRuntimeManager.getCurrentFor(userId, deviceId, 'sess-as')
  assert.ok(runtime)
  const rawRepo = await getLocalAssetRepository(userId, deviceId)
  const localAssetId = `la-serial-${suffix}`
  await rawRepo.createAssetFile({
    localAssetId,
    originalName: 'race.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 64,
    sha256: 'e'.repeat(64),
    state: 'READY_LOCAL',
  })

  // Pause inside rawRepo's serialized markUnreferencedAssetDeleting right after initial SELECT, before DELETE/DELETING commit
  let releaseSelect
  let selectEntered
  const pauseOnce = new Promise((resolve) => { selectEntered = resolve })
  const gate = new Promise((resolve) => { releaseSelect = resolve })
  const originalRuntimeSelect = runtime.db.select.bind(runtime.db)
  const originalRawSelect = rawRepo.sql.select.bind(rawRepo.sql)
  let intercepted = false
  rawRepo.sql.select = async function (...args) {
    const result = await originalRawSelect(...args)
    if (!intercepted && typeof args[0] === 'string' && args[0].includes('FROM local_asset_files')) {
      intercepted = true
      selectEntered()
      await gate
    }
    return result
  }
  t.after(() => {
    rawRepo.sql.select = originalRawSelect
    runtime.db.select = originalRuntimeSelect
    releaseSelect?.()
  })

  const deletePromise = rawRepo.markUnreferencedAssetDeleting(localAssetId)
  await pauseOnce

  // Concurrent transition from runtime.localAssetRepository (wrapped in FreezableSqlDatabase) must queue behind deletePromise
  const syncTransitionPromise = runtime.localAssetRepository.transitionAssetState(localAssetId, 'SYNCING')
  await new Promise((resolve) => setTimeout(resolve, 20))
  releaseSelect()

  const deleted = await deletePromise
  assert.equal(deleted?.state, 'DELETING')
  await assert.rejects(syncTransitionPromise, /LOCAL_ASSET_ILLEGAL_TRANSITION/)
  assert.equal((await rawRepo.getAssetFile(localAssetId))?.state, 'DELETING', 'serialized queue must never revert a deleting transition')
})

test('same-owner s1 -> s2 handoff preserves s2 LocalAssetSyncQueue and chains Overview reconciliation cleanly', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `same-owner-${suffix}`
  const deviceId = `same-owner-dev-${suffix}`
  const cancelledAssetIds = []

  fakeWindow.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      if (cmd === 'reconcile_local_assets') {
        return {
          files: [{
            localAssetId: `la-${args?.command?.userScope === userId ? '1' : '0'}`,
            safeExtension: 'pdf',
            sizeBytes: 32,
            sha256: 'f'.repeat(64),
            absolutePath: 'C:/tmp/f.pdf',
          }],
          removedStagingFiles: 0,
          quarantinedFiles: [],
        }
      }
      if (cmd === 'local_asset_upload_cancel') {
        cancelledAssetIds.push(args?.localAssetId)
        return undefined
      }
      if (cmd === 'local_asset_upload_put') {
        return new Promise(() => undefined)
      }
      return undefined
    },
  }

  let s1PutEntered
  let releaseS1BeforeFreeze
  const s1PutSignal = new Promise((resolve) => { s1PutEntered = resolve })
  const s1FreezeGate = new Promise((resolve) => { releaseS1BeforeFreeze = resolve })
  let uploadCalls = 0
  let s2UploadCompleted = false

  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    if (url.includes('/api/assets/upload-intents')) {
      uploadCalls += 1
      if (uploadCalls === 1) {
        s1PutEntered()
        return okResponse(config, { assetId: 'srv-1', uploadStatus: 'UPLOADING', uploadUrl: 'https://storage.test/1', headers: {} })
      }
      return okResponse(config, { assetId: 'srv-2', uploadStatus: 'READY' })
    }
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, { latestCursor: 'cur-so', resourceType: config.params?.resourceType ?? 'SUBJECT', items: [], nextCursor: null, hasMore: false })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-so', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/sync/push')) {
      return okResponse(config, { results: [], serverCursor: 'cur-so' })
    }
    return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
  }

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const unregisterSlowHook = registerPcSessionExtensionFactory((rt) => rt.identity.sessionId === 's1'
    ? ({
      name: 'slow-before-freeze-s1',
      beforeFreeze: async () => { await s1FreezeGate },
    })
    : null)
  t.after(unregisterSlowHook)

  const assetRepo = await getLocalAssetRepository(userId, deviceId)
  await assetRepo.createAssetFile({
    localAssetId: 'la-1',
    originalName: 's1.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 32,
    sha256: 'f'.repeat(64),
    state: 'READY_LOCAL',
  })
  await assetRepo.enqueueSyncJob('la-1')

  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-s1', refreshToken: 'ref-s1' },
    sessionId: 's1',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()
  const s1Flush = syncStore.flushNow(['asset']).catch((err) => err)
  await s1PutSignal

  // Switch same user+device from s1 -> s2 while s1 is mid-asset-upload and has a slow beforeFreeze
  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-s2', refreshToken: 'ref-s2' },
    sessionId: 's2',
    serverDeviceId: deviceId,
  })
  const runtime2 = pcSessionRuntimeManager.getCurrentFor(userId, deviceId, 's2')
  assert.ok(runtime2)
  assert.equal(pcSessionRuntimeManager.getCurrentFor(userId, deviceId, 's1'), null)

  // Start s2 asset sync immediately while s1's beforeFreeze is still draining, then release s1's gate
  const s2Flush = syncStore.flushNow(['asset']).then(() => { s2UploadCompleted = true })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(s2UploadCompleted, false, 's2 asset queue init must wait for s1 disposal before claiming queue')
  releaseS1BeforeFreeze()

  const s1Result = await s1Flush
  assert.ok(s1Result instanceof Error, 's1 flush must fail cleanly when s1 -> s2 switches')
  await s2Flush
  assert.equal(s2UploadCompleted, true, 's2 asset upload must complete even when delayed s1 stop finishes')

  // CoreOverviewResultsSyncService.reconcile for s2 must chain behind dying s1 instead of joining dying s1 promise
  const rawSql = await createTestSqlDatabase()
  try {
    const overviewRepo = new CoreOverviewRepository(userId, deviceId, { sql: rawSql })
    let s1StatusStarted
    let releaseS1Status
    const s1StatusGate = new Promise((resolve) => { s1StatusStarted = resolve })
    const s1Release = new Promise((resolve) => { releaseS1Status = resolve })
    const statusRequests = []
    const api = {
      getFile: async () => null,
      putFile: async () => { throw new Error('unused') },
      getSubject: async () => null,
      putSubject: async () => { throw new Error('unused') },
      getSubjectStatuses: async (ids, scope) => {
        statusRequests.push({ ids, key: scope?.key })
        if (statusRequests.length === 1) {
          s1StatusStarted()
          await s1Release
        }
        return { items: [] }
      },
    }
    const overviewSync = new CoreOverviewResultsSyncService(overviewRepo, userId, deviceId, api)
    let s1Current = true
    const key1 = Symbol('overview-s1')
    const key2 = Symbol('overview-s2')
    const p1 = overviewSync.reconcile({
      sources: [],
      subjectIds: ['subj-1'],
      isCurrent: () => s1Current,
      scope: { key: key1, isCurrent: () => s1Current },
    })
    await s1StatusGate
    s1Current = false
    const p2 = overviewSync.reconcile({
      sources: [],
      subjectIds: ['subj-2'],
      isCurrent: () => true,
      scope: { key: key2, isCurrent: () => true },
    })
    releaseS1Status()
    await Promise.all([p1.catch(() => undefined), p2])
    assert.equal(statusRequests.length, 2, 's2 reconcile must run its own pass after s1 unwinds instead of joining dying s1')
    assert.equal(statusRequests[1].key, key2)
  } finally {
    rawSql.close()
  }
})

test('authStore.setSession activates runtime atomically on login and emits zero mixed-identity runtimes on user switch', async (t) => {
  setupBrowserEnv(t)
  const observedIdentities = []
  const unregisterSpy = registerPcSessionExtensionFactory((rt) => {
    observedIdentities.push({ ...rt.identity })
    return null
  })
  t.after(unregisterSpy)

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  useSyncStore()
  assert.deepEqual(observedIdentities, [])

  // Login from anonymous -> must eagerly activate without waiting for flushNow
  authStore.setSession({
    user: { id: 'atomic-user-a', email: 'a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'atomic-sess-a',
    serverDeviceId: 'atomic-dev-a',
  })
  assert.equal(observedIdentities.length, 1)
  assert.deepEqual(observedIdentities[0], {
    userId: 'atomic-user-a',
    serverDeviceId: 'atomic-dev-a',
    sessionId: 'atomic-sess-a',
  })

  // Switch userA -> userB: zero transient (userB, devA, sessA) runtimes!
  authStore.setSession({
    user: { id: 'atomic-user-b', email: 'b@example.test' },
    tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
    sessionId: 'atomic-sess-b',
    serverDeviceId: 'atomic-dev-b',
  })
  assert.equal(observedIdentities.length, 2)
  assert.deepEqual(observedIdentities[1], {
    userId: 'atomic-user-b',
    serverDeviceId: 'atomic-dev-b',
    sessionId: 'atomic-sess-b',
  })
})

test('SyncCoordinator tracks background asset work across disposeAndWait, propagates manual non-core errors, promotes coalescing, caps review escalations, and cascades flags', async () => {
  // 1. Background assetWork tracking through disposeAndWait + manual non-core error propagation
  let releaseAsset
  let assetStarted
  let assetFinished = false
  const assetEnter = new Promise((resolve) => { assetStarted = resolve })
  const assetGate = new Promise((resolve) => { releaseAsset = resolve })
  const snapshots = []

  const coordinator = new SyncCoordinator({
    scope: { key: Symbol('coord-contract'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SYNC_FAILED' }),
    onSnapshotChange: (s) => snapshots.push(s),
    runAsset: async () => {
      assetStarted()
      await assetGate
      assetFinished = true
    },
    runCore: async () => ({
      cursor: 'c-1',
      changedResourceTypes: new Set(),
      ordinarySettled: 0,
      hasMorePending: false,
      hadSnapshotReset: false,
      sourceReadyOrDeletedChanged: false,
    }),
  })

  await coordinator.flushBackground(['asset', 'core'])
  await assetEnter
  assert.equal(snapshots.at(-1).channels.asset.state, 'syncing', 'background asset channel must stay syncing while assetWork runs')

  let disposeResolved = false
  const disposePromise = coordinator.disposeAndWait().then(() => { disposeResolved = true })
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(disposeResolved, false, 'disposeAndWait must wait until in-flight background assetWork settles')
  releaseAsset()
  await disposePromise
  assert.equal(assetFinished, true)
  assert.equal(disposeResolved, true)

  // 2. Coalescing promotion, review escalation termination, Core cascade, and manual focus error throw
  let coreCalls = 0
  let overviewCalls = 0
  let reviewCalls = 0
  let focusCalls = 0
  let releaseFirstCore
  let enteredFirstCore
  const firstCoreEntered = new Promise((resolve) => { enteredFirstCore = resolve })
  const firstCoreGate = new Promise((resolve) => { releaseFirstCore = resolve })
  let focusShouldFail = true
  let reviewAlwaysNeedsCore = true

  const coalescingCoordinator = new SyncCoordinator({
    scope: { key: Symbol('coalesce-scope'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: () => ({ message: 'Focus 503', code: 'SERVICE_UNAVAILABLE' }),
    needsCoreBeforeOverview: async () => true,
    runCore: async () => {
      coreCalls += 1
      if (coreCalls === 1) {
        enteredFirstCore()
        await firstCoreGate
      }
      return {
        cursor: `c-${coreCalls}`,
        changedResourceTypes: new Set(coreCalls === 1 ? ['KNOWLEDGE_BLOCK'] : []),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: coreCalls === 1,
        sourceReadyOrDeletedChanged: false,
      }
    },
    runOverview: async () => { overviewCalls += 1 },
    runReview: async () => {
      reviewCalls += 1
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: reviewAlwaysNeedsCore }
    },
    runFocus: async () => {
      focusCalls += 1
      if (focusShouldFail && focusCalls >= 2) throw Object.assign(new Error('Focus unavailable'), { status: 503 })
    },
  })

  const bgFlight = coalescingCoordinator.flushBackground(['core'])
  await firstCoreEntered
  // Queue a manual overview+review+focus while background core is running -> promotes manual & coalesces into pass 2
  const promotedFlight = coalescingCoordinator.flushNow(['overview', 'review', 'focus'])
  releaseFirstCore()
  await assert.rejects(Promise.all([bgFlight, promotedFlight]), /Focus unavailable/)
  assert.equal(overviewCalls >= 2, true, 'hadSnapshotReset cascade on core pass 1 + coalesced overview pass 2 must run')
  assert.equal(reviewCalls >= 2, true)
  assert.equal(focusCalls >= 2, true, 'hadSnapshotReset pass 1 focus + coalesced pass 2 focus must run')

  // Persistent needsCoreSync on standalone review escalates at most ONCE (zero infinite loop)
  coreCalls = 0
  overviewCalls = 0
  reviewCalls = 0
  focusCalls = 0
  focusShouldFail = false
  await coalescingCoordinator.flushNow(['review'])
  assert.equal(reviewCalls, 2, 'standalone review returning needsCoreSync twice stops after 1 escalation pass')
  assert.equal(coreCalls, 1)

  // Preflight needsCoreBeforeOverview escalates standalone overview -> core -> overview cleanly
  coreCalls = 0
  overviewCalls = 0
  await coalescingCoordinator.flushNow(['overview'])
  assert.equal(coreCalls, 1, 'preflight needsCoreBeforeOverview must run core first')
  assert.equal(overviewCalls, 1)
  await coalescingCoordinator.disposeAndWait()
})

test('UserSessionRuntime dispose aborts scoped Axios requests immediately via AbortSignal', async (t) => {
  setupBrowserEnv(t)
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  let capturedSignal
  request.defaults.adapter = (config) => new Promise((_resolve, reject) => {
    capturedSignal = config.signal
    assert.ok(capturedSignal, 'Axios request must receive runtime scope AbortSignal')
    if (capturedSignal.aborted) {
      reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED', config }))
      return
    }
    capturedSignal.addEventListener('abort', () => {
      reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED', config }))
    }, { once: true })
  })

  const rawSql = await createTestSqlDatabase()
  try {
    const createRepo = (db) => ({ db })
    const runtime = new UserSessionRuntime({
      identity: { userId: 'abort-u', serverDeviceId: 'abort-d', sessionId: 'abort-s' },
      database: rawSql,
      createLocalRepository: createRepo,
      createOverviewRepository: createRepo,
      createFocusRepository: createRepo,
      createReviewRepository: createRepo,
    })

    const hungCall = useSyncApi.pullChanges({ cursor: 'c-1', limit: 10 }, runtime.scopeTicket)
    await new Promise((resolve) => setTimeout(resolve, 15))
    assert.equal(capturedSignal?.aborted, false)

    await runtime.dispose('reset')
    assert.equal(capturedSignal?.aborted, true, 'dispose must abort in-flight scoped HTTP signal')
    await assert.rejects(hungCall, SyncScopeChangedError)
  } finally {
    rawSql.close()
  }
})

test('SyncCoordinator cancels pending debounce timer when drained and never triggers a spurious full sync when dirtyChannels is empty', async () => {
  let assetCalls = 0
  let coreCalls = 0
  let overviewCalls = 0
  let reviewCalls = 0
  let focusCalls = 0

  let releaseInFlightCore = null
  let inFlightCoreEntered = null
  let waitSecondCore = false

  const coordinator = new SyncCoordinator({
    scope: { key: Symbol('s'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    delayMs: 30,
    classifyError: (error) => ({ message: String(error), code: null }),
    runAsset: async () => { assetCalls += 1 },
    runCore: async () => {
      coreCalls += 1
      if (waitSecondCore && coreCalls === 2) {
        inFlightCoreEntered?.()
        await new Promise((resolve) => { releaseInFlightCore = resolve })
      }
      return {
        cursor: `c-${coreCalls}`,
        changedResourceTypes: new Set(),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: false,
      }
    },
    runOverview: async () => { overviewCalls += 1 },
    runReview: async () => {
      reviewCalls += 1
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
    runFocus: async () => { focusCalls += 1 },
  })

  try {
    // 1. Arm debounce timer via requestBackgroundSync('read') (core only), then drain immediately before timer fires
    coordinator.requestBackgroundSync('read')
    await coordinator.flushBackground()
    assert.equal(coreCalls, 1)
    assert.equal(assetCalls, 0)
    assert.equal(overviewCalls, 0)
    assert.equal(reviewCalls, 0)
    assert.equal(focusCalls, 0)

    // Wait well past delayMs (30ms) — stale timer must be cancelled and never trigger a 5-channel full sync
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(coreCalls, 1)
    assert.equal(assetCalls, 0)
    assert.equal(overviewCalls, 0)
    assert.equal(reviewCalls, 0)
    assert.equal(focusCalls, 0)

    // 2. While flushNow(['core']) is in flight, arm timer with requestBackgroundSync('write', ['focus'])
    waitSecondCore = true
    const enteredPromise = new Promise((resolve) => { inFlightCoreEntered = resolve })
    const coreFlight = coordinator.flushNow(['core'])
    await enteredPromise
    coordinator.requestBackgroundSync('write', ['focus'])
    releaseInFlightCore()
    await coreFlight

    // The in-flight do...while loop already drained focus; wait past delayMs to assert zero spurious full sync
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(coreCalls, 2)
    assert.equal(focusCalls, 1)
    assert.equal(assetCalls, 0)
    assert.equal(overviewCalls, 0)
    assert.equal(reviewCalls, 0)
  } finally {
    await coordinator.disposeAndWait()
  }
})

test('single-track PcSessionRuntime unifies localDb repos, freezes old session handles, and invalidates asset/draft service caches on re-login (#1)', async (t) => {
  setupBrowserEnv(t)
  request.defaults.adapter = async (config) => okResponse(config, {})

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `u1-single-track-${suffix}`
  const deviceId = `d1-single-track-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-1', refreshToken: 'ref-1' },
    sessionId: 'sess-1',
    serverDeviceId: deviceId,
  })

  const runtime1 = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtime1, 'authStore.setSession must activate PcSessionRuntime immediately before useSyncStore')

  const [localRepo1, focusRepo1, overviewRepo1, assetRepo1] = await Promise.all([
    getLocalRepository(userId, deviceId),
    getFocusSessionRepository(userId, deviceId),
    getOverviewRepository(userId, deviceId),
    getLocalAssetRepository(userId, deviceId),
  ])
  const scopedSql1 = getScopedSqlDatabase(userId, deviceId)

  assert.equal(localRepo1, runtime1.localRepository)
  assert.ok(runtime1.reviewRepository instanceof ReviewRepository)
  assert.equal(focusRepo1, runtime1.focusRepository)
  assert.equal(overviewRepo1, runtime1.overviewRepository)
  assert.equal(assetRepo1, runtime1.localAssetRepository)
  assert.equal(scopedSql1, runtime1.db)

  useSyncStore()
  assert.equal(pcSessionRuntimeManager.getCurrent(), runtime1, 'useSyncStore must reuse active auth runtime')

  const assetSvc1 = getOrCreateLocalAssetService(assetRepo1)
  const draftSvc1 = getOrCreateLocalSourceDraftService(assetRepo1, localRepo1)
  assert.equal(getOrCreateLocalAssetService(assetRepo1), assetSvc1)
  assert.equal(getOrCreateLocalSourceDraftService(assetRepo1, localRepo1), draftSvc1)

  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-2', refreshToken: 'ref-2' },
    sessionId: 'sess-2',
    serverDeviceId: deviceId,
  })
  const runtime2 = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtime2 && runtime2 !== runtime1)

  await assert.rejects(
    () => localRepo1.upsert('SUBJECT', 'late-frozen-subj', { id: 'late-frozen-subj', name: 'Late' }, { version: 1, syncStatus: 'synced' }),
    SessionDatabaseFrozenError,
  )
  await assert.rejects(() => scopedSql1.execute('SELECT 1'), SessionDatabaseFrozenError)

  const [assetRepo2, localRepo2] = await Promise.all([
    getLocalAssetRepository(userId, deviceId),
    getLocalRepository(userId, deviceId),
  ])
  const assetSvc2 = getOrCreateLocalAssetService(assetRepo2)
  const draftSvc2 = getOrCreateLocalSourceDraftService(assetRepo2, localRepo2)
  assert.notEqual(assetSvc2, assetSvc1, 're-login must invalidate stale cached LocalAssetService')
  assert.notEqual(draftSvc2, draftSvc1, 're-login must invalidate stale cached LocalSourceDraftService')
  await localRepo2.upsert('SUBJECT', 'fresh-subj', { id: 'fresh-subj', name: 'Fresh' }, { version: 1, syncStatus: 'synced' })
})

test('DocumentProcessingRuntime reconciliation and useSourceStore.resumeDocumentProcessing trigger selective sync (#2)', async (t) => {
  setupBrowserEnv(t)
  const requests = []
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    requests.push(url)
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, {
        latestCursor: 'cur-sel-1',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-sel-1', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/sync/push')) {
      return okResponse(config, { results: [], serverCursor: 'cur-sel-1' })
    }
    return okResponse(config, {})
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `sel-sync-${suffix}`
  const deviceId = `sel-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-sel', refreshToken: 'ref-sel' },
    sessionId: 'sess-sel',
    serverDeviceId: deviceId,
  })
  const localRepo = await getLocalRepository(userId, deviceId)
  await localRepo.saveCursor('cur-sel-0', false)
  const sourceStore = useSourceStore()
  useSyncStore()

  sourceStore.sources = [{
    id: 'src-proc-1',
    subjectId: 'subj-1',
    type: 'FILE',
    name: 'Doc',
    filePath: '',
    fileType: 'pdf',
    fileSize: 10,
    catalogJson: '[]',
    blockCount: 0,
    ingestionStatus: 'PARSING',
    ingestionRevision: 'rev-1',
    version: 1,
    deletedAt: null,
  }]

  const docRuntime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  docRuntime.snapshot = {
    userId,
    serverDeviceId: deviceId,
    sessionId: 'sess-sel',
    repository: { list: async () => [] },
    runner: null,
    localParsedCoordinator: null,
    scheduler: { resume: async () => {} },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }
  try {
    await docRuntime.resumePending('RESUME_SYNC')
    await docRuntime.sourceReconciliation
    assert.equal(requests.some((u) => u.includes('/api/sync/pull')), true)
    assert.equal(
      requests.some((u) => u.includes('/api/overview-results/') || u.includes('/api/reviews/') || u.includes('/api/focus-sessions')),
      false,
    )

    requests.length = 0
    await localRepo.upsert('SOURCE', 'src-resume-1', {
      id: 'src-resume-1',
      subjectId: 'subj-1',
      type: 'FILE',
      title: 'Resume Source',
      assetId: '01950000-0000-7000-8000-000000000801',
      outline: '[]',
      version: 1,
      ingestionStatus: 'AWAITING_CLIENT',
    }, { version: 1, syncStatus: 'synced' })
    sourceStore.attachDocumentScheduler({
      schedule: async () => ({ status: 'RESUMED', sourceId: 'src-resume-1', reason: 'manual' }),
    })
    await sourceStore.resumeDocumentProcessing('src-resume-1')
    assert.equal(requests.some((u) => u.includes('/api/sync/pull')), true)
    assert.equal(
      requests.some((u) => u.includes('/api/overview-results/') || u.includes('/api/reviews/') || u.includes('/api/focus-sessions')),
      false,
    )
  } finally {
    sourceStore.attachDocumentScheduler(null)
    docRuntime.stop()
  }
})

test('Focus, Review, and Overview 503 surface in SyncCoordinator and Focus carries AbortSignal without reverse loop (#4 & #5)', async (t) => {
  setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `honest-err-${suffix}`
  const deviceId = `honest-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-h', refreshToken: 'ref-h' },
    sessionId: 'sess-h',
    serverDeviceId: deviceId,
  })
  const pomodoroStore = usePomodoroStore()
  await pomodoroStore.initialize()
  assert.equal('flushPending' in pomodoroStore, false)
  assert.equal('pullRemoteSessions' in pomodoroStore, false)
  const localRepo = await getLocalRepository(userId, deviceId)
  await localRepo.saveCursor('cur-h0', false)
  const focusRepo = await getFocusSessionRepository(userId, deviceId)
  const syncStore = useSyncStore()
  await localRepo.upsert('SUBJECT', 'subj-h1', { id: 'subj-h1', name: 'Honest Subject' }, { version: 1, syncStatus: 'synced' })
  await localRepo.upsert('SOURCE', 'src-h1', {
    id: 'src-h1',
    subjectId: 'subj-h1',
    type: 'FILE',
    title: 'Honest Doc',
    ingestionStatus: 'READY',
    ingestionRevision: 'rev-h1',
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  const kbContent = 'Honest KB body'
  await localRepo.upsert('KNOWLEDGE_BLOCK', 'kb-h1', {
    id: 'kb-h1',
    subjectId: 'subj-h1',
    title: 'Honest KB',
    content: kbContent,
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  const kbHash = await computeKnowledgeBlockContentHashSync({ content: kbContent })
  await new LocalReviewService(getScopedSqlDatabase(userId, deviceId), localRepo).executeCommand(
    userId, deviceId, 'kb-h1', 'cli-rev-503', 'LEARNING_COMPLETED', null,
    '2026-12-09T02:00:00.000Z', 0, kbHash, {
      clientCommandId: 'cli-rev-503',
      knowledgeBlockId: 'kb-h1',
      knowledgeBlockVersion: 1,
      baseVersion: 0,
      contentHash: kbHash,
      occurredAt: '2026-12-09T02:00:00.000Z',
      expectedStateAbsent: true,
    },
  )
  await focusRepo.finalize(createPomodoroRuntime(), {
    clientSessionId: 'cli-focus-503',
    taskId: null,
    startedAt: '2026-12-09T01:00:00.000Z',
    endedAt: '2026-12-09T01:25:00.000Z',
    durationSeconds: 1500,
    completed: true,
  })

  const focusSignals = []
  let mode = '503'
  let pullSignalCaptured = null
  let resolvePullEntered
  const pullEntered = new Promise((resolve) => { resolvePullEntered = resolve })
  const err503 = (config) => Object.assign(new Error('Service Unavailable'), {
    config,
    response: { status: 503, statusText: 'Service Unavailable', data: { code: 'SERVICE_UNAVAILABLE' } },
  })
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    if (url.includes('/api/focus-sessions')) {
      focusSignals.push(config.signal)
      if (mode === '503') throw err503(config)
      if (mode === 'hang-get' && String(config.method ?? 'get').toLowerCase() === 'get') {
        pullSignalCaptured = config.signal
        resolvePullEntered()
        return new Promise((_resolve, reject) => {
          config.signal?.addEventListener('abort', () => reject(new SyncScopeChangedError()), { once: true })
        })
      }
      if (String(config.method ?? 'get').toLowerCase() === 'post') {
        const payload = parseBody(config)
        return okResponse(config, {
          id: 'srv-f503-ok',
          userSeq: 1,
          clientSessionId: payload.clientSessionId,
          taskId: null,
          startedAt: payload.startedAt,
          endedAt: payload.endedAt,
          durationSeconds: payload.durationSeconds,
          completed: true,
        })
      }
      return okResponse(config, {
        items: [{
          id: 'srv-uni-2',
          userSeq: 2,
          clientSessionId: 'cli-pulled-uni',
          taskId: null,
          startedAt: '2026-12-09T03:00:00.000Z',
          endedAt: '2026-12-09T03:25:00.000Z',
          durationSeconds: 1500,
          completed: true,
        }],
        nextSeq: 2,
        hasMore: false,
      })
    }
    if (url.includes('/api/reviews/')) {
      throw err503(config)
    }
    if (url.includes('/api/overview-results/subjects/status')) {
      const body = parseBody(config)
      return okResponse(config, { items: (body.subjectIds ?? []).map((id) => ({ subjectId: id, status: 'MISSING' })) })
    }
    if (url.includes('/api/overview-results/')) {
      throw err503(config)
    }
    return okResponse(config, { cursor: 'c', changes: [], nextCursor: 'c', hasMore: false, resetRequired: false })
  }

  await assert.rejects(() => syncStore.flushNow(['focus']), /Service Unavailable/)
  assert.equal(syncStore.channelStatuses.focus.state, 'error')
  assert.ok(focusSignals[0] instanceof AbortSignal)

  await assert.rejects(() => syncStore.flushNow(['review']), /Service Unavailable/)
  assert.equal(syncStore.channelStatuses.review.state, 'error')

  await assert.rejects(() => syncStore.flushNow(['overview']), /Service Unavailable/)
  assert.equal(syncStore.channelStatuses.overview.state, 'error')

  mode = 'ok'
  const revBefore = pomodoroStore.syncRevision
  await syncStore.flushNow(['focus'])
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(pomodoroStore.localSessions.some((item) => item.clientSessionId === 'cli-pulled-uni'), true)
  assert.equal(pomodoroStore.syncRevision > revBefore, true)

  mode = 'hang-get'
  const hungPull = syncStore.flushNow(['focus'])
  await pullEntered
  assert.equal(pullSignalCaptured?.aborted, false)
  authStore.clearSession()
  await pcSessionRuntimeManager.waitForPreviousDisposals()
  assert.equal(pullSignalCaptured?.aborted, true, 'logout must abort in-flight Focus request AbortSignal immediately')
  await hungPull.catch(() => undefined)
})

test('createFileSource respects reset epoch fence and DocumentProcessingRuntime disposes on non-reset session end (#6)', async (t) => {
  setupBrowserEnv(t)
  request.defaults.adapter = async (config) => okResponse(config, {})

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `fence-6-${suffix}`
  const deviceId = `fence-dev-${suffix}`
  const assetId = '01950000-0000-7000-8000-000000000777'

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-f6', refreshToken: 'ref-f6' },
    sessionId: 'sess-f6',
    serverDeviceId: deviceId,
  })
  const sourceStore = useSourceStore()
  const localRepo = await getLocalRepository(userId, deviceId)
  await localRepo.upsert('SUBJECT', 'subj-f6', { id: 'subj-f6', name: 'Fence Subject' }, { version: 1, syncStatus: 'synced' })

  let lockEnteredResolve
  let lockReleaseResolve
  const lockEntered = new Promise((resolve) => { lockEnteredResolve = resolve })
  const lockGate = new Promise((resolve) => { lockReleaseResolve = resolve })
  const lockTask = withLocalAssetLifecycleLock(userId, deviceId, async () => {
    lockEnteredResolve()
    await lockGate
  })
  await lockEntered

  const queuedCreate = sourceStore.createFileSource('subj-f6', 'Queued Source', assetId, '[]', 128)
  bumpLocalAssetResetEpoch(userId, deviceId)
  lockReleaseResolve()
  await lockTask
  await assert.rejects(queuedCreate, SyncScopeChangedError)
  const sourcesAfter = await localRepo.list('SOURCE', { includeDeleted: true })
  assert.equal(sourcesAfter.length, 0, 'createFileSource queued behind reset epoch must not write to cleared DB')

  documentProcessingRuntime.stop()
  let schedulerCancelled = 0
  documentProcessingRuntime.snapshot = {
    userId,
    serverDeviceId: deviceId,
    sessionId: 'sess-f6',
    repository: { list: async () => [] },
    runner: null,
    localParsedCoordinator: null,
    scheduler: { cancelAllActive: async () => { schedulerCancelled += 1 } },
    overviewGeneration: { cancelAll() {} },
  }
  try {
    assert.equal(await documentProcessingRuntime.stopForReset({ userId, serverDeviceId: deviceId, sessionId: 'other-sess' }), null)
    assert.ok(documentProcessingRuntime.getSnapshot())
    authStore.clearSession()
    await pcSessionRuntimeManager.waitForPreviousDisposals()
    assert.equal(documentProcessingRuntime.getSnapshot(), null, 'non-reset session disposal must stop DocumentProcessingRuntime')
    assert.equal(schedulerCancelled >= 1, true)
  } finally {
    documentProcessingRuntime.stop()
  }
})

test('useChatStore clears in-memory state and owner localStorage keys on origin === reset (#9)', async (t) => {
  const { setOnline } = setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `chat-reset-${suffix}`
  const deviceId = `chat-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-chat', refreshToken: 'ref-chat' },
    sessionId: 'sess-chat',
    serverDeviceId: deviceId,
  })
  const chatStore = useChatStore()
  chatStore.sessions = [{
    id: 'chat-1',
    remoteId: 'chat-1',
    title: 'Active Chat',
    version: 1,
    chatSupported: true,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    subjectId: 'subj-1',
  }]
  chatStore.activeSessionId = 'chat-1'
  chatStore.messages = [{
    id: 'msg-1',
    sessionId: 'chat-1',
    role: 'USER',
    content: 'hello',
    createdAt: '2026-12-09T00:00:00.000Z',
    status: 'SENT',
  }]
  chatStore.lastError = 'old error'
  chatStore.setActivityDraft('comp-1', ['opt-1'], 'chat-1')

  localStorage.setItem(`auralis.chat.protocol1.${userId}.subj-1`, 'chat-1')
  localStorage.setItem(`auralis.chat.protocol1.${userId}.subj-2`, 'chat-2')
  localStorage.setItem('auralis.chat.protocol1.other-owner.subj-1', 'keep-other')

  publishProjectionChange({ origin: 'reset', resourceTypes: new Set(['SUBJECT', 'STATS']) })

  assert.deepEqual(chatStore.sessions, [])
  assert.equal(chatStore.activeSessionId, null)
  assert.deepEqual(chatStore.messages, [])
  assert.equal(chatStore.lastError, null)
  assert.deepEqual(chatStore.activityDrafts, {})
  assert.equal(localStorage.getItem(`auralis.chat.protocol1.${userId}.subj-1`), null)
  assert.equal(localStorage.getItem(`auralis.chat.protocol1.${userId}.subj-2`), null)
  assert.equal(localStorage.getItem('auralis.chat.protocol1.other-owner.subj-1'), 'keep-other')

  // Unmounted useChatStore case: Profile resetOfflineData must still purge owner chat keys.
  disposePinia(pinia)
  const freshPinia = createPinia()
  setActivePinia(freshPinia)
  t.after(() => disposePinia(freshPinia))
  setOnline(false)
  const freshAuth = useAuthStore()
  freshAuth.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-chat-2', refreshToken: 'ref-chat-2' },
    sessionId: 'sess-chat-unmounted',
    serverDeviceId: deviceId,
  })
  const syncStore = useSyncStore()
  localStorage.setItem(`auralis.chat.protocol1.${userId}.subj-unmounted`, 'chat-unmounted')
  await syncStore.resetOfflineData()
  assert.equal(localStorage.getItem(`auralis.chat.protocol1.${userId}.subj-unmounted`), null)
  assert.equal(localStorage.getItem('auralis.chat.protocol1.other-owner.subj-1'), 'keep-other')
})

test('localDb reset barrier and scoped SQL guards block reset, mid-init logout, logged-out, and cross-account access', async (t) => {
  setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userA = `guard-a-${suffix}`
  const devA = `guard-dev-a-${suffix}`
  const userB = `guard-b-${suffix}`
  const devB = `guard-dev-b-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userA, email: `${userA}@example.test` },
    tokens: { accessToken: 'tok-ga', refreshToken: 'ref-ga' },
    sessionId: 'sess-ga',
    serverDeviceId: devA,
  })
  await getLocalRepository(userA, devA)

  const releaseBarrier = beginLocalDatabaseResetBarrier(userA, devA)
  try {
    await assert.rejects(() => getLocalRepository(userA, devA), SessionDatabaseFrozenError)
    assert.throws(() => getScopedSqlDatabase(userA, devA), SessionDatabaseFrozenError)
  } finally {
    releaseBarrier()
  }

  const okRepo = await getLocalRepository(userA, devA)
  assert.ok(okRepo)

  const originalInit = localDb.init
  let releaseInit
  const initGate = new Promise((resolve) => { releaseInit = resolve })
  let initEntered
  const enteredPromise = new Promise((resolve) => { initEntered = resolve })
  localDb.init = async (...args) => {
    initEntered()
    await initGate
    return originalInit.apply(localDb, args)
  }
  try {
    const midInitRepoPromise = getLocalRepository(userA, devA)
    await enteredPromise
    authStore.clearSession()
    releaseInit()
    await assert.rejects(() => midInitRepoPromise, SessionDatabaseFrozenError)
    assert.throws(() => getScopedSqlDatabase(userA, devA), SessionDatabaseFrozenError)
  } finally {
    localDb.init = originalInit
  }

  authStore.setSession({
    user: { id: userB, email: `${userB}@example.test` },
    tokens: { accessToken: 'tok-gb', refreshToken: 'ref-gb' },
    sessionId: 'sess-gb',
    serverDeviceId: devB,
  })
  await getLocalRepository(userB, devB)
  assert.throws(() => getScopedSqlDatabase(userA, devA), SessionDatabaseFrozenError)
})

test('SyncCoordinator runs coalesced manual pass after background error, rejects mid-pass offline, and resets reviewEscalatedInFlight', async () => {
  let online = true
  let reviewPass = 0
  const executedManualFlags = []
  let reviewGateResolve
  const reviewEntered = new Promise((resolve) => {
    reviewGateResolve = resolve
  })
  let releaseFirstReview
  const firstReviewBarrier = new Promise((resolve) => {
    releaseFirstReview = resolve
  })

  const coordinator = new SyncCoordinator({
    scope: { key: Symbol('coalesce-fix'), isCurrent: () => true },
    isOnline: () => online,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
    runCore: async () => ({
      cursor: 'c-1',
      changedResourceTypes: new Set(),
      ordinarySettled: 0,
      hasMorePending: false,
      hadSnapshotReset: false,
      sourceReadyOrDeletedChanged: false,
    }),
    runReview: async (ctx) => {
      reviewPass += 1
      executedManualFlags.push(ctx.manual)
      if (reviewPass === 1) {
        reviewGateResolve()
        await firstReviewBarrier
        throw new Error('background 503')
      }
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
    runOverview: async () => undefined,
    runAsset: async () => undefined,
    runFocus: async () => undefined,
  })

  const bgPromise = coordinator.flushBackground(['review'])
  await reviewEntered
  const manualPromise = coordinator.flushNow()
  releaseFirstReview()

  await Promise.all([bgPromise, manualPromise])
  assert.deepEqual(executedManualFlags, [false, true], 'coalesced manual flushNow must run a fresh pass instead of aborting on background error')

  // Mid-pass offline failure on non-core channel during manual flushNow must reject SyncOfflineError.
  const offlineCoordinator = new SyncCoordinator({
    scope: { key: Symbol('mid-pass-offline'), isCurrent: () => true },
    isOnline: () => online,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
    runCore: async () => ({
      cursor: 'c-2',
      changedResourceTypes: new Set(),
      ordinarySettled: 0,
      hasMorePending: false,
      hadSnapshotReset: false,
      sourceReadyOrDeletedChanged: false,
    }),
    runFocus: async () => {
      online = false
      throw new TypeError('Failed to fetch')
    },
    runReview: async () => ({ protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }),
    runOverview: async () => undefined,
    runAsset: async () => undefined,
  })
  await assert.rejects(() => offlineCoordinator.flushNow(), SyncOfflineError)

  // Escalated core completion inside the same coalesced cycle resets reviewEscalatedInFlight.
  online = true
  let staleCheckArgs = []
  let cyclePhase = 0
  const reviewEscalationCoordinator = new SyncCoordinator({
    scope: { key: Symbol('review-escalation-reset'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
    runCore: async () => ({
      cursor: 'c-3',
      changedResourceTypes: new Set(),
      ordinarySettled: 0,
      hasMorePending: false,
      hadSnapshotReset: false,
      sourceReadyOrDeletedChanged: false,
    }),
    runReview: async (ctx) => {
      cyclePhase += 1
      staleCheckArgs.push(ctx.deferReviewOnStaleCoreVersion)
      if (cyclePhase === 1) {
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: true }
      }
      if (cyclePhase === 2) {
        reviewEscalationCoordinator.markChannelsDirty(['review'])
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
      }
      if (cyclePhase === 3) {
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: true }
      }
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
    runOverview: async () => undefined,
    runAsset: async () => undefined,
    runFocus: async () => undefined,
  })
  await reviewEscalationCoordinator.flushBackground(['review'])
  assert.deepEqual(staleCheckArgs, [true, false, true, false])
})

test('Focus projection restores after resetOfflineData, updates before flushNow returns, and reflects detached task on retry failure', async (t) => {
  setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `focus-proj-${suffix}`
  const deviceId = `focus-proj-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const now = new Date()
  const startIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0).toISOString()
  const endIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 30, 0).toISOString()
  let focusScenario = 'normal'
  const deadTaskId = 'task-dead-focus-proj'

  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    const method = String(config.method ?? 'get').toLowerCase()
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, {
        snapshotCursor: 'cur-fp-1',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        hasMore: false,
        nextPageToken: null,
      })
    }
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-fp-1', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/focus-sessions') && method === 'post') {
      const payload = parseBody(config)
      if (focusScenario === 'detach-then-503') {
        if (payload.taskId) {
          throw Object.assign(new Error('Task missing'), {
            config,
            response: { status: 404, data: { title: 'Task missing', code: 'RESOURCE_NOT_FOUND', status: 404 } },
          })
        }
        throw Object.assign(new Error('Service Unavailable'), {
          config,
          response: { status: 503, data: { title: 'Service Unavailable', code: 'SERVICE_UNAVAILABLE', status: 503 } },
        })
      }
      return okResponse(config, {
        id: 'srv-fp-post-1',
        userSeq: 1,
        clientSessionId: payload.clientSessionId,
        taskId: payload.taskId ?? null,
        startedAt: payload.startedAt,
        endedAt: payload.endedAt,
        durationSeconds: payload.durationSeconds,
        completed: payload.completed,
      })
    }
    if (url.includes('/api/focus-sessions') && method === 'get') {
      if (focusScenario === 'after-reset') {
        return okResponse(config, {
          items: [{
            id: 'srv-fp-pulled-after-reset',
            userSeq: 2,
            clientSessionId: 'cli-fp-pulled-after-reset',
            taskId: null,
            startedAt: startIso,
            endedAt: endIso,
            durationSeconds: 1800,
            completed: true,
          }],
          nextSeq: 2,
          hasMore: false,
        })
      }
      return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
    }
    return okResponse(config, {})
  }

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-fp', refreshToken: 'ref-fp' },
    sessionId: 'sess-fp',
    serverDeviceId: deviceId,
  })

  const localRepo = await getLocalRepository(userId, deviceId)
  await localRepo.saveCursor('cur-fp-0', false)
  const focusRepo = await getFocusSessionRepository(userId, deviceId)
  const pomodoroStore = usePomodoroStore()
  const syncStore = useSyncStore()
  await pomodoroStore.initialize()

  // (1) flushNow(['focus']) resolves only after pomodoroStore.pendingSessions updates.
  await focusRepo.finalize(createPomodoroRuntime(), {
    clientSessionId: 'cli-fp-await-1',
    taskId: null,
    startedAt: startIso,
    endedAt: endIso,
    durationSeconds: 1800,
    completed: true,
  })
  await pomodoroStore.refreshSessionsFromStorage()
  assert.equal(pomodoroStore.pendingSessions.length, 1)
  await syncStore.flushNow(['focus'])
  assert.equal(pomodoroStore.pendingSessions.length, 0, 'pendingSessions must be cleared before flushNow resolves')

  // (2) detached: true + sent: 0 still emits FOCUS projection update.
  focusScenario = 'detach-then-503'
  await focusRepo.finalize(createPomodoroRuntime(), {
    clientSessionId: 'cli-fp-detach-1',
    taskId: deadTaskId,
    startedAt: startIso,
    endedAt: endIso,
    durationSeconds: 900,
    completed: false,
  })
  await pomodoroStore.refreshSessionsFromStorage()
  assert.equal(pomodoroStore.pendingSessions[0]?.taskId, deadTaskId)
  await assert.rejects(() => syncStore.flushNow(['focus']), /Service Unavailable/)
  assert.equal(pomodoroStore.pendingSessions.find((s) => s.clientSessionId === 'cli-fp-detach-1')?.taskId, null)

  // (3) Online resetOfflineData followed by flushNow restores pomodoroStore without re-calling initialize().
  focusScenario = 'after-reset'
  await syncStore.resetOfflineData()
  assert.equal(
    pomodoroStore.localSessions.some((s) => s.clientSessionId === 'cli-fp-pulled-after-reset'),
    true,
    'pomodoroStore must accept post-reset sync FOCUS notifications even before initialize() is called again',
  )
  assert.equal(pomodoroStore.focusSecondsToday >= 1800, true)
})

test('resetOfflineData replacement runtime stays owned by useAuthStore and s1 -> s2 sync waits for s1 disposal', async (t) => {
  const { setOnline } = setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `own-${suffix}`
  const deviceId = `own-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  const syncStore = useSyncStore()
  setOnline(false)
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-own-1', refreshToken: 'ref-own-1' },
    sessionId: 'sess-own-1',
    serverDeviceId: deviceId,
  })
  const runtime1 = getActivePcSessionRuntime()
  assert.ok(runtime1)

  await syncStore.resetOfflineData()
  const runtime2 = getActivePcSessionRuntime()
  assert.ok(runtime2)
  assert.notEqual(runtime2, runtime1)

  authStore.clearSession()
  assert.equal(runtime2.isDisposed(), true, 'useAuthStore must dispose reset-recreated runtime2 immediately on logout')
  assert.equal(getActivePcSessionRuntime(), null)
  await pcSessionRuntimeManager.waitForPreviousDisposals()

  // Same-account s1 -> s2 transition: s2 SyncCoordinator waits for s1 beforeFreeze completion.
  let beforeFreezeEntered
  const enteredPromise = new Promise((resolve) => { beforeFreezeEntered = resolve })
  let releaseBeforeFreeze
  const gatePromise = new Promise((resolve) => { releaseBeforeFreeze = resolve })
  let archivedS1 = false
  const unregisterExt = registerPcSessionExtensionFactory((rt) => ({
    name: 'test-slow-freeze',
    beforeFreeze: async () => {
      if (rt.identity.sessionId === 'sess-s1') {
        beforeFreezeEntered()
        await gatePromise
        archivedS1 = true
      }
    },
  }))
  t.after(unregisterExt)

  setOnline(true)
  let s2SawArchived = null
  request.defaults.adapter = async (config) => {
    if (String(config.url ?? '').includes('/api/focus-sessions')) {
      s2SawArchived = archivedS1
      return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
    }
    return okResponse(config, {})
  }

  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-s1', refreshToken: 'ref-s1' },
    sessionId: 'sess-s1',
    serverDeviceId: deviceId,
  })
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-s2', refreshToken: 'ref-s2' },
    sessionId: 'sess-s2',
    serverDeviceId: deviceId,
  })

  await enteredPromise
  const s2FlushPromise = syncStore.flushNow(['focus'])
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(s2SawArchived, null, 's2 sync pass must wait for s1 beforeFreeze before issuing network calls')

  releaseBeforeFreeze()
  await s2FlushPromise
  assert.equal(s2SawArchived, true)
})

test('PENDING overview outbox escalates core, RealtimeController deduplicates WS event sync, and DocumentProcessingRuntime cleans hooks on failure', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const userId = `misc-fix-${suffix}`
  const deviceId = `misc-dev-${suffix}`

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-misc', refreshToken: 'ref-misc' },
    sessionId: 'sess-misc',
    serverDeviceId: deviceId,
  })

  const localRepo = await getLocalRepository(userId, deviceId)
  await localRepo.saveCursor('cur-misc-0', false)
  const sql = getScopedSqlDatabase(userId, deviceId)
  const nowIso = '2026-12-09T04:00:00.000Z'
  await sql.execute(
    `INSERT INTO overview_sync_outbox
      (user_id, device_id, client_write_id, scope_type, scope_id, revision_key, state, intent_json, request_json, error_code, created_at, updated_at)
     VALUES ($1, $2, $3, 'FILE', $4, 'rev-pending-1', 'PENDING', $5, NULL, 'OVERVIEW_TRANSPORT_RETRY', $6, $6)`,
    [
      userId,
      deviceId,
      'cw-pending-1',
      'src-pending-1',
      JSON.stringify({
        clientWriteId: 'cw-pending-1',
        scopeType: 'FILE',
        scopeId: 'src-pending-1',
        revisionKey: 'rev-pending-1',
        state: 'PENDING',
        errorCode: 'OVERVIEW_TRANSPORT_RETRY',
        origin: 'GENERATION',
        mode: 'ALL',
        outlineGeneratedAt: nowIso,
        summaryGeneratedAt: nowIso,
        result: { schemaVersion: 2, title: 'Pending Overview', outlineMarkdown: '# Out', summaryMarkdown: '# Sum' },
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
      nowIso,
    ],
  )

  const syncStore = useSyncStore()
  const requestCalls = []
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    requestCalls.push(url)
    if (url.includes('/api/sync/pull')) {
      return okResponse(config, { changes: [], nextCursor: 'cur-misc-1', hasMore: false, resetRequired: false })
    }
    if (url.includes('/api/overview-results/subjects/statuses')) {
      return okResponse(config, { items: [] })
    }
    if (url.includes('/api/reviews/lifecycle/changes')) {
      return okResponse(config, { items: [], nextSeq: 0, hasMore: false })
    }
    if (url.includes('/api/sync/snapshot/pages')) {
      return okResponse(config, {
        snapshotCursor: 'cur-misc-2',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        hasMore: false,
        nextPageToken: null,
      })
    }
    return okResponse(config, {})
  }

  await syncStore.flushNow(['overview'])
  assert.equal(requestCalls.some((u) => u.includes('/api/sync/pull')), true, 'PENDING overview intent must escalate core channel')

  // RealtimeController deduplicates WS event when useSyncStore listener is active, while reconnect keeps syncing.
  const coordinator = getActivePcSessionRuntime()?.getSyncCoordinator()
  assert.ok(coordinator)
  let handleRealtimeCalls = 0
  let requestBackgroundCalls = 0
  const origHandleRealtime = coordinator.handleRealtimeEvent.bind(coordinator)
  const origRequestBackground = coordinator.requestBackgroundSync.bind(coordinator)
  coordinator.handleRealtimeEvent = (...args) => {
    handleRealtimeCalls += 1
    return origHandleRealtime(...args)
  }
  coordinator.requestBackgroundSync = (...args) => {
    requestBackgroundCalls += 1
    return origRequestBackground(...args)
  }
  t.after(() => {
    coordinator.handleRealtimeEvent = origHandleRealtime
    coordinator.requestBackgroundSync = origRequestBackground
  })

  const sockets = []
  const controller = new RealtimeController({
    getServerDeviceId: () => deviceId,
    requestTicket: async () => ({ ticket: 'rt-1', websocketUrl: '/ws/events?ticket=rt-1' }),
    getRuntimeConfig: () => ({ apiBaseUrl: 'http://127.0.0.1:8080', websocketBaseUrl: 'ws://127.0.0.1:8080', isTauri: false }),
    websocketFactory: (url) => {
      const ws = {
        url,
        readyState: 0,
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        close() { this.readyState = 3 },
      }
      sockets.push(ws)
      return ws
    },
    maxRetryDelayMs: 5,
  })
  t.after(() => controller.stop())

  controller.start()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(sockets.length, 1)
  sockets[0].readyState = 1
  sockets[0].onopen?.()
  sockets[0].onmessage?.({
    data: JSON.stringify({
      type: 'REVIEW_UPDATED',
      resourceType: 'REVIEW_STATE',
      resourceId: 'kb-ws-1',
      cursor: '11',
    }),
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(handleRealtimeCalls, 1, 'WS message must invoke SyncCoordinator.handleRealtimeEvent once, not twice')
  assert.equal(requestBackgroundCalls, 1, 'WS message must schedule background sync once, not twice')

  // Simulate reconnect -> retryCount > 0 -> wasReconnect triggers background sync once.
  const callsBeforeReconnect = requestBackgroundCalls
  sockets[0].onclose?.()
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.ok(sockets[1], 'reconnect socket should be opened after maxRetryDelayMs')
  sockets[1].readyState = 1
  sockets[1].onopen?.()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(requestBackgroundCalls > callsBeforeReconnect, true, 'reconnect must trigger catch-up background sync')
  controller.stop()

  // DocumentProcessingRuntime.start() cleans pendingScope & offlineResetRuntimeHooks when encryption init fails.
  const docRt = new DocumentProcessingRuntime()
  let stopForResetCalls = 0
  const origStopForReset = docRt.stopForReset.bind(docRt)
  docRt.stopForReset = async (...args) => {
    stopForResetCalls += 1
    return origStopForReset(...args)
  }
  fakeWindow.__TAURI_INTERNALS__ = {
    invoke: async (cmd) => {
      if (cmd === 'crypto_has_master_key' || cmd === 'crypto_generate_master_key') return false
      return undefined
    },
  }
  t.after(() => { delete fakeWindow.__TAURI_INTERNALS__ })

  await assert.rejects(() => docRt.start(), /DOCUMENT_ENCRYPTION_INITIALIZATION_FAILED/)
  delete fakeWindow.__TAURI_INTERNALS__
  await syncStore.resetOfflineData()
  assert.equal(stopForResetCalls, 0, 'failed DocumentProcessingRuntime.start must clear offlineResetRuntimeHooks')
})

test('SyncCoordinator preserves unretried manual channel errors across follow-up passes and clears them once retried successfully', async () => {
  // 1. Pass 1 overview 503 + review needsCoreSync triggers Pass 2 for core+review only; flushNow must still reject with Overview 503.
  let overviewCalls1 = 0
  let coreCalls1 = 0
  let reviewCalls1 = 0
  const coord1 = new SyncCoordinator({
    scope: { key: Symbol('manual-err-keep'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SERVICE_UNAVAILABLE' }),
    runCore: async () => {
      coreCalls1 += 1
      return {
        cursor: `c1-${coreCalls1}`,
        changedResourceTypes: new Set(),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: false,
      }
    },
    runOverview: async () => {
      overviewCalls1 += 1
      throw Object.assign(new Error('Overview 503'), { status: 503 })
    },
    runReview: async ({ deferReviewOnStaleCoreVersion }) => {
      reviewCalls1 += 1
      if (reviewCalls1 === 1) {
        assert.equal(deferReviewOnStaleCoreVersion, true)
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: true }
      }
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
  })

  await assert.rejects(() => coord1.flushNow(['overview', 'review']), /Overview 503/)
  assert.equal(overviewCalls1, 1)
  assert.equal(coreCalls1, 1)
  assert.equal(reviewCalls1, 2)
  assert.equal(coord1.getSnapshot().channels.overview.state, 'error')
  await coord1.disposeAndWait()

  // 2. Follow-up core returning sourceReadyOrDeletedChanged re-plans overview and succeeds; manual error clears and flushNow resolves.
  let overviewCalls2 = 0
  let coreCalls2 = 0
  let reviewCalls2 = 0
  const coord2 = new SyncCoordinator({
    scope: { key: Symbol('manual-err-clear'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SERVICE_UNAVAILABLE' }),
    runCore: async () => {
      coreCalls2 += 1
      return {
        cursor: `c2-${coreCalls2}`,
        changedResourceTypes: new Set(),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: true,
      }
    },
    runOverview: async () => {
      overviewCalls2 += 1
      if (overviewCalls2 === 1) {
        throw Object.assign(new Error('Overview 503'), { status: 503 })
      }
    },
    runReview: async () => {
      reviewCalls2 += 1
      if (reviewCalls2 === 1) {
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: true }
      }
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
  })

  await coord2.flushNow(['overview', 'review'])
  assert.equal(overviewCalls2, 2)
  assert.equal(coreCalls2, 1)
  assert.equal(reviewCalls2, 2)
  assert.equal(coord2.getSnapshot().channels.overview.state, 'idle')
  await coord2.disposeAndWait()
})

test('SyncCoordinator coalesces manual flushNow into a failing background core pass and recovers in follow-up manual pass', async () => {
  // 1. Background core fails 503 after manual flushNow() coalesces -> follow-up manual pass runs core and resolves.
  let coreCalls1 = 0
  const observedManualFlags1 = []
  let enteredFirstCore1
  let releaseFirstCore1
  const firstCoreEntered1 = new Promise((resolve) => { enteredFirstCore1 = resolve })
  const firstCoreGate1 = new Promise((resolve) => { releaseFirstCore1 = resolve })

  const coord1 = new SyncCoordinator({
    scope: { key: Symbol('bg-core-recover'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SERVICE_UNAVAILABLE' }),
    runAsset: async () => undefined,
    runCore: async ({ manual }) => {
      coreCalls1 += 1
      observedManualFlags1.push(manual)
      if (coreCalls1 === 1) {
        enteredFirstCore1()
        await firstCoreGate1
        throw Object.assign(new Error('Background core 503'), { status: 503 })
      }
      return {
        cursor: `c-rec-${coreCalls1}`,
        changedResourceTypes: new Set(),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: false,
      }
    },
    runOverview: async () => undefined,
    runReview: async () => ({ protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }),
    runFocus: async () => undefined,
  })

  const bgFlight1 = coord1.flushBackground(['core'])
  await firstCoreEntered1
  const manualFlight1 = coord1.flushNow()
  releaseFirstCore1()
  await Promise.all([bgFlight1, manualFlight1])
  assert.equal(coreCalls1, 2)
  assert.deepEqual(observedManualFlags1, [false, true])
  assert.equal(coord1.getSnapshot().channels.core.state, 'idle')
  await coord1.disposeAndWait()

  // 2. Same coalescing flow where the manual follow-up core pass also fails -> flushNow rejects with Manual core 502.
  let coreCalls2 = 0
  let enteredFirstCore2
  let releaseFirstCore2
  const firstCoreEntered2 = new Promise((resolve) => { enteredFirstCore2 = resolve })
  const firstCoreGate2 = new Promise((resolve) => { releaseFirstCore2 = resolve })

  const coord2 = new SyncCoordinator({
    scope: { key: Symbol('bg-core-fail'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'BAD_GATEWAY' }),
    runAsset: async () => undefined,
    runCore: async () => {
      coreCalls2 += 1
      if (coreCalls2 === 1) {
        enteredFirstCore2()
        await firstCoreGate2
        throw Object.assign(new Error('Background core 503'), { status: 503 })
      }
      throw Object.assign(new Error('Manual core 502'), { status: 502 })
    },
    runOverview: async () => undefined,
    runReview: async () => ({ protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }),
    runFocus: async () => undefined,
  })

  const bgFlight2 = coord2.flushBackground(['core'])
  await firstCoreEntered2
  const manualFlight2 = coord2.flushNow()
  releaseFirstCore2()
  await assert.rejects(() => Promise.all([bgFlight2, manualFlight2]), /Manual core 502/)
  assert.equal(coreCalls2, 2)
  assert.equal(coord2.getSnapshot().channels.core.state, 'error')
  await coord2.disposeAndWait()

  // 3. Scope becoming stale between passes with pending dirty channels throws SyncScopeChangedError, not SyncOfflineError.
  let isCurrentScope = true
  let sawReviewEscalate = false
  const coord3 = new SyncCoordinator({
    scope: { key: Symbol('scope-between-passes'), isCurrent: () => isCurrentScope },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SYNC_FAILED' }),
    onSnapshotChange: (snap) => {
      if (sawReviewEscalate && snap.channels.review.state !== 'syncing') {
        isCurrentScope = false
      }
    },
    runCore: async () => ({
      cursor: 'c-never',
      changedResourceTypes: new Set(),
      ordinarySettled: 0,
      hasMorePending: false,
      hadSnapshotReset: false,
      sourceReadyOrDeletedChanged: false,
    }),
    runReview: async () => {
      sawReviewEscalate = true
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: true }
    },
  })

  await assert.rejects(() => coord3.flushNow(['review']), SyncScopeChangedError)
  await coord3.disposeAndWait()
})

test('SyncCoordinator restores planned channels on post-preflight pause, isolates previousAssetWork errors, stops mid-pass offline, and preserves background dirty channels on runCore failure', async () => {
  // 1. Post-preflight !canContinue() restores planned channels so follow-up flush still runs them
  let autoSync = true
  let preflightChecks = 0
  let coreRuns = 0
  const coord1 = new SyncCoordinator({
    scope: { key: Symbol('preflight-restore'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => autoSync,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SYNC_FAILED' }),
    hasPendingCoreMutations: async () => {
      preflightChecks += 1
      autoSync = false
      return true
    },
    runCore: async () => {
      coreRuns += 1
      return {
        cursor: 'c-post-preflight',
        changedResourceTypes: new Set(),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: false,
      }
    },
  })
  await coord1.flushBackground(['review'])
  assert.equal(preflightChecks, 1)
  assert.equal(coreRuns, 0)
  autoSync = true
  await coord1.flushNow()
  assert.equal(coreRuns, 1, 'planned core + review channels must be restored across post-preflight !canContinue()')
  await coord1.disposeAndWait()

  // 2. Concurrent asset + core where asset fails after scope change produces zero unhandledRejection
  const unhandled = []
  const onUnhandled = (err) => unhandled.push(err)
  process.on('unhandledRejection', onUnhandled)
  let scopeCurrent2 = true
  const assetEntered2 = new Promise((resolve) => {
    const coord2 = new SyncCoordinator({
      scope: { key: Symbol('asset-try'), isCurrent: () => scopeCurrent2 },
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'ASSET_FAIL' }),
      runAsset: async () => {
        resolve()
        scopeCurrent2 = false
        throw new SyncScopeChangedError()
      },
      runCore: async () => {
        await new Promise((r) => setTimeout(r, 10))
        throw new Error('CORE_FAILED')
      },
    })
    coord2.flushNow(['core', 'asset']).catch(() => undefined).finally(() => coord2.disposeAndWait())
  })
  await assetEntered2
  await new Promise((r) => setTimeout(r, 35))
  process.off('unhandledRejection', onUnhandled)
  assert.equal(unhandled.length, 0)

  // 3. Mid-pass offline stops overview/review/focus channels without dispatching them
  let online3 = true
  const ran3 = []
  const coord3 = new SyncCoordinator({
    scope: { key: Symbol('mid-pass-offline'), isCurrent: () => true },
    isOnline: () => online3,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'SYNC_FAILED' }),
    runAsset: async () => { ran3.push('asset') },
    runCore: async () => {
      ran3.push('core')
      online3 = false
      return {
        cursor: 'c-offline',
        changedResourceTypes: new Set(['SUBJECT', 'KNOWLEDGE_BLOCK']),
        ordinarySettled: 0,
        hasMorePending: false,
        hadSnapshotReset: false,
        sourceReadyOrDeletedChanged: false,
      }
    },
    runOverview: async () => { ran3.push('overview') },
    runReview: async () => {
      ran3.push('review')
      return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false }
    },
    runFocus: async () => { ran3.push('focus') },
  })
  await assert.rejects(() => coord3.flushNow(['core', 'overview', 'review', 'focus']), SyncOfflineError)
  assert.deepEqual(ran3, ['core'])
  await coord3.disposeAndWait()

  // 4. Pure-background runCore failure resolves flushBackground and preserves channels dirtied mid-runCore
  const ran4 = []
  let overviewRuns4 = 0
  let coord4
  coord4 = new SyncCoordinator({
    scope: { key: Symbol('bg-core-dirty-preserve'), isCurrent: () => true },
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    classifyError: (err) => ({ message: String(err instanceof Error ? err.message : err), code: 'CORE_503' }),
    runCore: async () => {
      ran4.push('core')
      coord4.markDirty(['overview'])
      throw Object.assign(new Error('BG 503'), { status: 503 })
    },
    runOverview: async () => {
      overviewRuns4 += 1
      ran4.push('overview')
    },
  })
  await coord4.flushBackground(['core'])
  assert.equal(overviewRuns4, 1, 'follow-up dirty channel queued during background core error must flush')
  assert.equal(coord4.getSnapshot().channels.core.state, 'error')
  assert.equal(coord4.getSnapshot().channels.overview.state, 'idle')
  await coord4.disposeAndWait()
})

test('resetOfflineData sequences stopForReset before barrier and emits origin=reset after reactivation; Source/Knowledge clear on reset and Task/Stats suppress frozen errors', async (t) => {
  const { fakeWindow, setOnline } = setupBrowserEnv(t)
  setOnline(false)
  const { useTaskStore } = await import('../src/store/useTaskStore.ts')
  const { useStatsStore } = await import('../src/store/useStatsStore.ts')
  const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
  const { attachOfflineResetRuntime } = await import('../src/store/useSyncStore.ts')
  const { subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts')

  const originalResetTx = LocalRepository.prototype.resetOfflineStorage
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  t.after(() => {
    attachOfflineResetRuntime(null)
    LocalRepository.prototype.resetOfflineStorage = originalResetTx
    auth.clearSession()
    disposePinia(pinia)
  })

  const suffix = Date.now()
  const userId = `reset-order-user-${suffix}`
  const deviceId = `reset-order-dev-${suffix}`
  auth.setSession({
    user: { id: userId, email: 'reset-order@example.test' },
    tokens: { accessToken: 'tok-ro', refreshToken: 'ref-ro' },
    sessionId: 'sess-ro',
    serverDeviceId: deviceId,
  })
  await getLocalRepository(userId, deviceId)

  const timeline = []
  let resetScopedDbAvailable = false
  let resetRuntimeReactivated = false
  const unsubProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      timeline.push('projection:reset')
      resetScopedDbAvailable = Boolean(getScopedSqlDatabase(userId, deviceId))
      resetRuntimeReactivated = getActivePcSessionRuntime()?.identity.userId === userId
    }
  })
  const onSyncUpdated = (event) => {
    if (event?.detail?.hadSnapshotReset) timeline.push('window:reset')
  }
  fakeWindow.addEventListener('auralis-sync-updated', onSyncUpdated)
  t.after(() => {
    unsubProjection()
    fakeWindow.removeEventListener('auralis-sync-updated', onSyncUpdated)
  })

  attachOfflineResetRuntime({
    stopForReset: async () => {
      timeline.push('stopForReset')
      return async () => {
        timeline.push('restartRuntime')
      }
    },
  })
  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    timeline.push('resetOfflineStorage')
    // Barrier must already be active during resetOfflineStorage while reset events haven't fired yet
    await assert.rejects(() => getLocalRepository(userId, deviceId), SessionDatabaseFrozenError)
    return originalResetTx.apply(this, args)
  }

  const syncStore = useSyncStore()
  await syncStore.resetOfflineData()
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(timeline.slice(0, 5), [
    'stopForReset',
    'resetOfflineStorage',
    'projection:reset',
    'window:reset',
    'restartRuntime',
  ])
  assert.equal(resetScopedDbAvailable, true, 'reset barrier must be released before origin=reset projection event emits')
  assert.equal(resetRuntimeReactivated, true, 'session runtime must be reactivated before origin=reset projection event emits')
  unsubProjection()

  // Source + Knowledge clear cached lists and error states on origin=reset
  const sourceStore = useSourceStore()
  const knowledgeStore = useKnowledgeStore()
  sourceStore.sources = [{ id: 'stale-src' }]
  sourceStore.activeSourceFiles = [{ id: 'stale-active-src' }]
  sourceStore.lastError = 'stale source error'
  knowledgeStore.recentBlocks = [{ id: 'stale-kb' }]
  knowledgeStore.lastError = 'stale kb error'
  knowledgeStore.knowledgeBlockConflicts = { 'stale-kb': { blockId: 'stale-kb' } }

  // Clear session before publishing reset so stores verify immediate clearing without async hydration overwrite
  auth.clearSession()
  publishProjectionChange({ resourceTypes: new Set(['SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK']), origin: 'reset' })
  assert.deepEqual(sourceStore.sources, [])
  assert.deepEqual(sourceStore.activeSourceFiles, [])
  assert.equal(sourceStore.lastError, null)
  assert.deepEqual(knowledgeStore.recentBlocks, [])
  assert.equal(knowledgeStore.lastError, null)
  assert.deepEqual(knowledgeStore.knowledgeBlockConflicts, {})

  // TaskStore + StatsStore ignore SessionDatabaseFrozenError in lastError
  auth.setSession({
    user: { id: `${userId}-err`, email: 'err@example.test' },
    tokens: { accessToken: 'tok-e', refreshToken: 'ref-e' },
    sessionId: 'sess-e',
    serverDeviceId: `${deviceId}-err`,
  })
  const taskStore = useTaskStore()
  const statsStore = useStatsStore()
  taskStore.lastError = null
  statsStore.lastError = null
  const releaseBarrier = beginLocalDatabaseResetBarrier(`${userId}-err`, `${deviceId}-err`)
  try {
    await taskStore.loadLocalTasks()
    await statsStore.loadDashboard()
    assert.equal(taskStore.lastError, null, 'taskStore must not store SessionDatabaseFrozenError into lastError')
    assert.equal(statsStore.lastError, null, 'statsStore must not store SessionDatabaseFrozenError into lastError')
  } finally {
    releaseBarrier()
  }
})

test('localDb seals all five scoped repository getters on clearSession, mid-init logout, and cross-account sessions', async (t) => {
  setupBrowserEnv(t)
  const { getDocumentProcessingJobRepository } = await import('../src/services/localDb.ts')

  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  t.after(() => {
    auth.clearSession()
    disposePinia(pinia)
  })

  const userA = `seal-a-${Date.now()}`
  const devA = `dev-seal-a-${Date.now()}`
  const userB = `seal-b-${Date.now()}`
  const devB = `dev-seal-b-${Date.now()}`

  const getters = [
    ['getLocalRepository', () => getLocalRepository(userA, devA)],
    ['getOverviewRepository', () => getOverviewRepository(userA, devA)],
    ['getFocusSessionRepository', () => getFocusSessionRepository(userA, devA)],
    ['getLocalAssetRepository', () => getLocalAssetRepository(userA, devA)],
    ['getDocumentProcessingJobRepository', () => getDocumentProcessingJobRepository(userA, devA)],
  ]

  // 1. After clearSession (logout), every getter rejects with SessionDatabaseFrozenError
  auth.setSession({
    user: { id: userA, email: 'a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a1',
    serverDeviceId: devA,
  })
  auth.clearSession()
  for (const [name, call] of getters) {
    await assert.rejects(call, SessionDatabaseFrozenError, `${name} must reject after logout`)
  }

  // 2. Mid-localDb.init() logout causes every getter to reject instead of returning a bare repo
  auth.setSession({
    user: { id: userA, email: 'a@example.test' },
    tokens: { accessToken: 'tok-a2', refreshToken: 'ref-a2' },
    sessionId: 'sess-a2',
    serverDeviceId: devA,
  })
  const origInit = localDb.init
  let releaseInit
  const initGate = new Promise((r) => { releaseInit = r })
  let entered = 0
  let allEnteredResolve
  const allEntered = new Promise((r) => { allEnteredResolve = r })
  localDb.init = async (...args) => {
    entered += 1
    if (entered === getters.length) allEnteredResolve()
    await initGate
    return origInit.apply(localDb, args)
  }
  try {
    const inFlight = getters.map(([, call]) => call())
    await allEntered
    auth.clearSession()
    releaseInit()
    for (let i = 0; i < getters.length; i += 1) {
      await assert.rejects(() => inFlight[i], SessionDatabaseFrozenError, `${getters[i][0]} must reject mid-init logout`)
    }
  } finally {
    localDb.init = origInit
  }

  // 3. With account B active, requesting account A's repos rejects with SessionDatabaseFrozenError
  auth.setSession({
    user: { id: userB, email: 'b@example.test' },
    tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
    sessionId: 'sess-b1',
    serverDeviceId: devB,
  })
  for (const [name, call] of getters) {
    await assert.rejects(call, SessionDatabaseFrozenError, `${name} for A must reject while B is signed in`)
  }
})

test('useAssetStore, useSubjectStore, and useKnowledgeStore fence writes when auth or loginGeneration changes mid-operation', async (t) => {
  const { fakeWindow } = setupBrowserEnv(t)
  fakeWindow.__TAURI_INTERNALS__ = { invoke: async () => undefined }
  const { useAssetStore } = await import('../src/store/useAssetStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
  const { SubjectDeletionCoordinator } = await import('../src/services/subjectDeletionCoordinator.ts')

  const originalMarkDeletedSubject = SubjectDeletionCoordinator.prototype.markDeletedSubject
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  t.after(() => {
    SubjectDeletionCoordinator.prototype.markDeletedSubject = originalMarkDeletedSubject
    auth.clearSession()
    disposePinia(pinia)
  })

  const suffix = Date.now()
  const userId = `fence-writes-${suffix}`
  const deviceId = `dev-fence-${suffix}`
  auth.setSession({
    user: { id: userId, email: 'fence@example.test' },
    tokens: { accessToken: 'tok-fw', refreshToken: 'ref-fw' },
    sessionId: 'sess-fw',
    serverDeviceId: deviceId,
  })

  const repo = await getLocalRepository(userId, deviceId)
  const assetRepo = await getLocalAssetRepository(userId, deviceId)
  await repo.upsert('SUBJECT', 'subj-fw', { id: 'subj-fw', name: 'Fence Subject', version: 1 }, { version: 1, syncStatus: 'synced' })
  await repo.upsert('KNOWLEDGE_BLOCK', 'kb-fw', {
    id: 'kb-fw', subjectId: 'subj-fw', title: 'Old KB', content: 'Body', version: 1, createdAt: '2026-12-09T00:00:00.000Z',
  }, { version: 1, syncStatus: 'synced' })
  await assetRepo.createAssetFile({
    localAssetId: 'la-fw', originalName: 'f.pdf', mimeType: 'application/pdf', sizeBytes: 12, sha256: 'a'.repeat(64),
  })
  await repo.upsert('ASSET', 'la-fw', { id: 'la-fw', originalName: 'f.pdf' }, { version: 1, syncStatus: 'synced' })

  // 1. cleanupUnreferencedAsset returns false without tombstoning ASSET if session changes mid-delete
  const assetStore = useAssetStore()
  const origMarkDeleting = assetRepo.markUnreferencedAssetDeleting.bind(assetRepo)
  assetRepo.markUnreferencedAssetDeleting = async (...args) => {
    const res = await origMarkDeleting(...args)
    auth.setSession({
      user: { id: userId, email: 'fence@example.test' },
      tokens: { accessToken: 'tok-fw2', refreshToken: 'ref-fw2' },
      sessionId: 'sess-fw2',
      serverDeviceId: deviceId,
    })
    return res
  }
  const cleaned = await assetStore.cleanupUnreferencedAsset('la-fw', { userId, serverDeviceId: deviceId })
  assert.equal(cleaned, false)
  assert.equal((await (await getLocalRepository(userId, deviceId)).read('ASSET', 'la-fw'))?.deletedAt ?? null, null)

  // 2. useSubjectStore.deleteSubject does NOT call deletionCoordinator if auth scope changes before coordinator resolves
  const currentRepo = await getLocalRepository(userId, deviceId)
  const subjectStore = useSubjectStore()
  let markDeletedCalls = 0
  SubjectDeletionCoordinator.prototype.markDeletedSubject = async function (...args) {
    markDeletedCalls += 1
    return originalMarkDeletedSubject.apply(this, args)
  }
  const origCommitSubj = currentRepo.commitMutation.bind(currentRepo)
  currentRepo.commitMutation = async (input) => {
    const res = await origCommitSubj(input)
    if (input.resourceType === 'SUBJECT' && input.mutation?.mutationType === 'DELETE') {
      auth.clearSession()
    }
    return res
  }
  await subjectStore.deleteSubject('subj-fw')
  assert.equal(markDeletedCalls, 0)

  // 3. useKnowledgeStore addBlock/updateBlock/removeBlock do not commitMutation if session changes before commit
  auth.setSession({
    user: { id: userId, email: 'fence@example.test' },
    tokens: { accessToken: 'tok-fw3', refreshToken: 'ref-fw3' },
    sessionId: 'sess-fw3',
    serverDeviceId: deviceId,
  })
  const knowledgeStore = useKnowledgeStore()
  const kbRepo = await getLocalRepository(userId, deviceId)
  let kbCommitAttempts = 0
  const origReadKb = kbRepo.read.bind(kbRepo)
  kbRepo.commitMutation = async () => { kbCommitAttempts += 1; throw new Error('UNEXPECTED_KB_COMMIT') }

  const origInitKb = localDb.init
  let switchDuringInit = true
  localDb.init = async (...args) => {
    const sql = await origInitKb.apply(localDb, args)
    if (switchDuringInit) {
      auth.setSession({
        user: { id: `${userId}-switched`, email: 'switched@example.test' },
        tokens: { accessToken: 'tok-sw', refreshToken: 'ref-sw' },
        sessionId: 'sess-sw',
        serverDeviceId: `${deviceId}-sw`,
      })
    }
    return sql
  }
  try {
    await knowledgeStore.addBlock({ subjectId: 'subj-fw', title: 'New Block', content: 'Body' }).catch((e) => {
      if (!(e instanceof SessionDatabaseFrozenError)) throw e
    })
    switchDuringInit = false
    auth.setSession({
      user: { id: userId, email: 'fence@example.test' },
      tokens: { accessToken: 'tok-fw4', refreshToken: 'ref-fw4' },
      sessionId: 'sess-fw4',
      serverDeviceId: deviceId,
    })
    const activeKbRepo = await getLocalRepository(userId, deviceId)
    activeKbRepo.commitMutation = async () => { kbCommitAttempts += 1 }
    switchDuringInit = true
    await knowledgeStore.updateBlock({
      id: 'kb-fw', subjectId: 'subj-fw', title: 'Updated', content: 'Body', version: 1,
      createdAt: '2026-12-09T00:00:00.000Z', subject: 'Fence Subject', source: '', time: '',
    }).catch((e) => {
      if (!(e instanceof SessionDatabaseFrozenError)) throw e
    })
  } finally {
    localDb.init = origInitKb
  }

  auth.setSession({
    user: { id: userId, email: 'fence@example.test' },
    tokens: { accessToken: 'tok-fw5', refreshToken: 'ref-fw5' },
    sessionId: 'sess-fw5',
    serverDeviceId: deviceId,
  })
  const repoForRemove = await getLocalRepository(userId, deviceId)
  const origReadForRemove = repoForRemove.read.bind(repoForRemove)
  repoForRemove.commitMutation = async () => { kbCommitAttempts += 1 }
  repoForRemove.read = async (...args) => {
    const row = await origReadForRemove(...args)
    auth.clearSession()
    return row
  }
  await knowledgeStore.removeBlock('kb-fw', 1)
  assert.equal(kbCommitAttempts, 0, 'addBlock/updateBlock/removeBlock must not call commitMutation after auth change')
})

test('useAssetStore.resolveSourceInput propagates scope and caller abort semantics without misclassifying as NETWORK_OFFLINE', async (t) => {
  setupBrowserEnv(t)
  const { useAssetStore } = await import('../src/store/useAssetStore.ts')
  const originalFetch = globalThis.fetch
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  t.after(() => {
    globalThis.fetch = originalFetch
    auth.clearSession()
    disposePinia(pinia)
  })

  const suffix = Date.now()
  const userId = `rsi-${suffix}`
  const deviceId = `dev-rsi-${suffix}`

  let lastDownloadConfig = null
  request.defaults.adapter = async (config) => {
    const url = String(config.url ?? '')
    if (url.includes('/download-url')) {
      lastDownloadConfig = config
      return okResponse(config, {
        url: 'https://files.example.test/doc.pdf',
        originalName: 'doc.pdf',
        mimeType: 'application/pdf',
      })
    }
    return okResponse(config, {})
  }

  // Case A: runtime deactivated with string reason 'reset' during fetch -> SyncScopeChangedError
  auth.setSession({
    user: { id: userId, email: 'rsi@example.test' },
    tokens: { accessToken: 'tok-rsi-1', refreshToken: 'ref-rsi-1' },
    sessionId: 'sess-rsi-1',
    serverDeviceId: deviceId,
  })
  const runtimeA = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtimeA)
  const assetStore = useAssetStore()
  globalThis.fetch = async (_url, init) => {
    await pcSessionRuntimeManager.deactivate('reset')
    assert.equal(init?.signal?.aborted, true)
    assert.equal(init?.signal?.reason, 'reset')
    throw init?.signal?.reason
  }
  await assert.rejects(
    () => assetStore.resolveSourceInput('missing-asset-a', { scope: runtimeA.scopeTicket }),
    (err) => err instanceof SyncScopeChangedError,
  )

  // Case B: runtime deactivated with 'auth-change' during response.blob() -> SyncScopeChangedError
  auth.setSession({
    user: { id: userId, email: 'rsi@example.test' },
    tokens: { accessToken: 'tok-rsi-2', refreshToken: 'ref-rsi-2' },
    sessionId: 'sess-rsi-2',
    serverDeviceId: deviceId,
  })
  const runtimeB = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtimeB)
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    blob: async () => {
      await pcSessionRuntimeManager.deactivate('auth-change')
      assert.equal(init?.signal?.aborted, true)
      assert.equal(init?.signal?.reason, 'auth-change')
      throw init?.signal?.reason
    },
  })
  await assert.rejects(
    () => assetStore.resolveSourceInput('missing-asset-b', { scope: runtimeB.scopeTicket }),
    (err) => err instanceof SyncScopeChangedError,
  )

  // Case C: both scope ticket and caller AbortSignal preserved to axios and fetch; non-Error abort reason preserved
  auth.setSession({
    user: { id: userId, email: 'rsi@example.test' },
    tokens: { accessToken: 'tok-rsi-3', refreshToken: 'ref-rsi-3' },
    sessionId: 'sess-rsi-3',
    serverDeviceId: deviceId,
  })
  const runtimeC = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtimeC)
  const callerController = new AbortController()
  let observedAxiosSignal = null
  const origAdapter = request.defaults.adapter
  request.defaults.adapter = async (config) => {
    observedAxiosSignal = config.signal
    return origAdapter(config)
  }
  globalThis.fetch = async (_url, init) => {
    callerController.abort('caller-cancel')
    assert.equal(init?.signal?.aborted, true)
    assert.equal(observedAxiosSignal?.aborted, true)
    assert.equal(runtimeC.scopeTicket.isCurrent(), true)
    throw init?.signal?.reason
  }
  await assert.rejects(
    () => assetStore.resolveSourceInput('missing-asset-c', { scope: runtimeC.scopeTicket, signal: callerController.signal }),
    (err) => err === 'caller-cancel',
  )
  assert.equal(lastDownloadConfig?.__auralisSyncScope?.key, runtimeC.scopeTicket.key)
  assert.ok(observedAxiosSignal && observedAxiosSignal !== runtimeC.scopeTicket.signal)

  // Case D: genuine transport failure while scope and signal remain active -> Error('NETWORK_OFFLINE')
  const runtimeD = pcSessionRuntimeManager.getCurrent()
  assert.ok(runtimeD)
  const activeController = new AbortController()
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch')
  }
  await assert.rejects(
    () => assetStore.resolveSourceInput('missing-asset-d', { scope: runtimeD.scopeTicket, signal: activeController.signal }),
    (err) => err instanceof Error && err.message === 'NETWORK_OFFLINE',
  )
})

test('UserSessionRuntime.dispose freezes DB before extensions.stop() runs so late writes reject with SessionDatabaseFrozenError', async () => {
  const rawSql = await createTestSqlDatabase()
  try {
    await rawSql.execute('CREATE TABLE IF NOT EXISTS freeze_probe (id TEXT PRIMARY KEY)')
    const createRepo = (db) => ({ db })
    let lateWriteRejected = false
    const runtime = new UserSessionRuntime({
      identity: { userId: 'u-freeze-order', serverDeviceId: 'd-freeze-order', sessionId: 's-1' },
      database: rawSql,
      createLocalRepository: createRepo,
      createOverviewRepository: createRepo,
      createFocusRepository: createRepo,
      createReviewRepository: createRepo,
      extensions: [{
        name: 'late-stop-writer',
        stop: async () => {
          try {
            await runtime.db.execute('INSERT INTO freeze_probe (id) VALUES ($1)', ['late-stop'])
          } catch (error) {
            if (error instanceof SessionDatabaseFrozenError) lateWriteRejected = true
            else throw error
          }
        },
      }],
    })

    await runtime.dispose('auth-change')
    assert.equal(lateWriteRejected, true)
    assert.equal(runtime.db.isFrozen(), true)
    assert.deepEqual(await rawSql.select('SELECT id FROM freeze_probe'), [])
  } finally {
    rawSql.close()
  }
})

test('Commit 4B: SyncCoordinator preserves co-planned channels on core error, throws SyncOfflineError on core offline fail, and retains focus dependency across batched core sync', async () => {
  // 1. Transient runCore failure preserves co-planned focus/overview/review so a subsequent core flush runs them.
  {
    const ran = []
    let failCore = true
    const coord = new SyncCoordinator({
      scope: { key: Symbol('preserve-coplanned'), isCurrent: () => true },
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
      runCore: async () => {
        if (failCore) {
          failCore = false
          throw new Error('temporary 503')
        }
        ran.push('core')
        return {
          cursor: 'c-1',
          changedResourceTypes: new Set(),
          ordinarySettled: 0,
          hasMorePending: false,
          hadSnapshotReset: false,
          sourceReadyOrDeletedChanged: false,
        }
      },
      runOverview: async () => { ran.push('overview') },
      runReview: async () => { ran.push('review'); return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false } },
      runFocus: async (ctx) => { ran.push(`focus:${ctx.focusMode}`) },
    })

    await coord.flushBackground(['core', 'overview', 'review', 'focus'])
    assert.deepEqual(ran, [])
    await coord.flushNow(['core'])
    assert.deepEqual(ran, ['core', 'overview', 'review', 'focus:push_pull'])
    await coord.disposeAndWait()
  }

  // 2. Mid-pass offline failure on runCore rethrows original transport error without recording core error, and preserves co-planned focus.
  {
    let online = true
    let failCore = true
    let focusRan = false
    const coordOffline = new SyncCoordinator({
      scope: { key: Symbol('core-offline'), isCurrent: () => true },
      isOnline: () => online,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
      runCore: async () => {
        if (failCore) {
          failCore = false
          online = false
          throw new TypeError('Failed to fetch')
        }
        return {
          cursor: 'c-recovered',
          changedResourceTypes: new Set(),
          ordinarySettled: 0,
          hasMorePending: false,
          hadSnapshotReset: false,
          sourceReadyOrDeletedChanged: false,
        }
      },
      runFocus: async () => { focusRan = true },
    })
    await assert.rejects(() => coordOffline.flushNow(['core', 'focus']), TypeError)
    assert.equal(coordOffline.getSnapshot().channels.core.transportError, null)
    assert.equal(coordOffline.getSnapshot().lastSyncError, null)
    assert.equal(focusRan, false)
    online = true
    await coordOffline.flushNow(['core'])
    assert.equal(focusRan, true)
    await coordOffline.disposeAndWait()
  }

  // 3. hasMorePending core batch with pending focus task dependency schedules focus push_pull for pass 2.
  {
    let batch = 0
    const focusModes = []
    const coordBatched = new SyncCoordinator({
      scope: { key: Symbol('batched-focus-dep'), isCurrent: () => true },
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: err instanceof Error ? err.message : String(err), code: 'SYNC_FAILED' }),
      hasPendingFocusTaskDependency: async () => true,
      runCore: async () => {
        batch += 1
        return {
          cursor: `c-${batch}`,
          changedResourceTypes: new Set(),
          ordinarySettled: 200,
          hasMorePending: batch === 1,
          hadSnapshotReset: false,
          sourceReadyOrDeletedChanged: false,
        }
      },
      runFocus: async (ctx) => {
        focusModes.push(`${batch}:${ctx.focusMode}`)
      },
    })
    await coordBatched.flushNow(['core'])
    assert.equal(batch, 2)
    assert.deepEqual(focusModes, ['2:push_pull'])
    await coordBatched.disposeAndWait()
  }
})
