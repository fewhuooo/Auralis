import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import axios from 'axios'

let activeFocusAdapter = async (config) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config })
axios.defaults.adapter = (config) => activeFocusAdapter(config)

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

const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
const { createPinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { usePomodoroStore } = await import('../src/store/usePomodoroStore.ts')
const { useFocusSessionApi } = await import('../src/api/useFocusSessionApi.ts')
const { getFocusSessionRepository, getLocalRepository, localDb } = await import('../src/services/localDb.ts')
const { FocusSessionRepository } = await import('../src/services/focusSessionRepository.ts')
const { createLocalRepository } = await import('../src/services/localRepository.ts')
const { getActivePcSessionRuntime } = await import('../src/services/sessionRuntime.ts')
const { subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts')
const runtimeModule = await import('../src/services/pomodoroSessionRuntime.ts').catch(() => null)
const repositoryModule = await import('../src/services/focusSessionRepository.ts').catch(() => null)
const localSchemaModule = await import('../src/services/localSchema.ts').catch(() => null)

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function waitForSignal(promise, label, timeoutMs = 2000) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

test('focus elapsed time excludes pauses and survives runtime serialization', () => {
  assert.ok(runtimeModule, 'persistent Pomodoro runtime must be implemented')
  const { createPomodoroRuntime, startPomodoro, pausePomodoro, resumePomodoro, tickPomodoro, elapsedFocusSeconds } = runtimeModule
  let runtime = createPomodoroRuntime({ focusDurationSeconds: 60, breakDurationSeconds: 15, longBreakDurationSeconds: 30 })
  runtime = startPomodoro(runtime, { nowMs: 0, taskId: 'task-a', clientSessionId: 'session-a' })
  runtime = pausePomodoro(runtime, 20_000)
  assert.equal(elapsedFocusSeconds(runtime, 90_000), 20)

  runtime = JSON.parse(JSON.stringify(runtime))
  runtime = resumePomodoro(runtime, 100_000)
  const result = tickPomodoro(runtime, 140_000)
  assert.equal(result.finalizedSession?.clientSessionId, 'session-a')
  assert.equal(result.finalizedSession?.taskId, 'task-a')
  assert.equal(result.finalizedSession?.durationSeconds, 60)
  assert.equal(result.finalizedSession?.completed, true)
  assert.equal(result.runtime.completedInCycle, 1)
  assert.equal(result.runtime.phase, 'break')
  assert.equal(tickPomodoro(result.runtime, 200_000).finalizedSession, undefined)
})

test('skip saves elapsed focus as interrupted and does not count a completed round', () => {
  assert.ok(runtimeModule, 'Pomodoro transitions must be implemented')
  const { createPomodoroRuntime, startPomodoro, pausePomodoro, resumePomodoro, skipPomodoro } = runtimeModule
  let runtime = createPomodoroRuntime({ focusDurationSeconds: 60, breakDurationSeconds: 15, longBreakDurationSeconds: 30 })
  runtime = startPomodoro(runtime, { nowMs: 0, taskId: 'task-b', clientSessionId: 'session-b' })
  runtime = pausePomodoro(runtime, 10_000)
  runtime = resumePomodoro(runtime, 100_000)
  const result = skipPomodoro(runtime, 110_000)
  assert.equal(result.finalizedSession?.durationSeconds, 20)
  assert.equal(result.finalizedSession?.completed, false)
  assert.equal(result.finalizedSession?.taskId, 'task-b')
  assert.equal(result.runtime.completedInCycle, 0)
  assert.equal(result.runtime.phase, 'break')
})

test('break time changes phase without creating a focus session or completion count', () => {
  assert.ok(runtimeModule, 'Pomodoro phase transitions must be implemented')
  const { createPomodoroRuntime, startPomodoro, tickPomodoro } = runtimeModule
  let runtime = createPomodoroRuntime({ focusDurationSeconds: 60, breakDurationSeconds: 15, longBreakDurationSeconds: 30 })
  runtime = startPomodoro(runtime, { nowMs: 0, taskId: null, clientSessionId: 'session-focus' })
  const focus = tickPomodoro(runtime, 60_000)
  assert.equal(focus.finalizedSession?.completed, true)
  assert.equal(focus.runtime.completedInCycle, 1)

  const breakRun = startPomodoro(focus.runtime, { nowMs: 61_000, taskId: 'task-ignored-during-break', clientSessionId: 'unused' })
  const rest = tickPomodoro(breakRun, 76_000)
  assert.equal(rest.finalizedSession, undefined)
  assert.equal(rest.runtime.phase, 'focus')
  assert.equal(rest.runtime.completedInCycle, 1)
})

test('focus session outbox is durable, idempotent, acknowledged, and user/device scoped', async () => {
  assert.ok(repositoryModule, 'durable focus-session repository must be implemented')
  const { FocusSessionRepository } = repositoryModule
  const sql = await createTestSqlDatabase()
  try {
    const firstScope = new FocusSessionRepository('user-a', 'device-a', { sql, schemaReady: Promise.resolve() })
    const sameScope = new FocusSessionRepository('user-a', 'device-a', { sql, schemaReady: Promise.resolve() })
    const otherScope = new FocusSessionRepository('user-b', 'device-a', { sql, schemaReady: Promise.resolve() })
    const runtime = { phase: 'focus', completedInCycle: 0, phaseDurationSeconds: 1500, elapsedBeforeRunMs: 0, runStartedAtMs: null, activeSession: null, durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 } }
    const event = {
      clientSessionId: '7d46ed84-e1d4-4fc6-88a8-9f14c72fd2a2', taskId: null,
      startedAt: '2026-10-01T00:00:00.000Z', endedAt: '2026-10-01T00:04:00.000Z',
      durationSeconds: 240, completed: false,
    }

    await firstScope.finalize(runtime, event)
    await firstScope.finalize(runtime, event)
    assert.deepEqual(await sameScope.listPending(), [event])
    assert.deepEqual(await otherScope.listPending(), [])
    assert.deepEqual(await sameScope.loadRuntime(), runtime)

    await sameScope.acknowledge(event.clientSessionId)
    assert.deepEqual(await firstScope.listPending(), [])
    const localHistory = await sameScope.listSessions()
    assert.equal(localHistory.length, 1)
    assert.equal(localHistory[0].syncStatus, 'synced')
  } finally {
    sql.close()
  }
})

test('SQLite scope isolation cannot alias distinct owner identifiers', async () => {
  assert.ok(repositoryModule, 'focus-session repository must be implemented')
  const { FocusSessionRepository } = repositoryModule
  const sql = await createTestSqlDatabase()
  try {
    const slashId = new FocusSessionRepository('user/id', 'device-a', { sql, schemaReady: Promise.resolve() })
    const encodedLikeId = new FocusSessionRepository('user_2Fid', 'device-a', { sql, schemaReady: Promise.resolve() })
    const runtime = { phase: 'focus', completedInCycle: 0, phaseDurationSeconds: 1500, elapsedBeforeRunMs: 0, runStartedAtMs: null, activeSession: null, durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 } }
    const event = {
      clientSessionId: '6d46ed84-e1d4-4fc6-88a8-9f14c72fd2a2', taskId: null,
      startedAt: '2026-10-01T00:00:00.000Z', endedAt: '2026-10-01T00:01:00.000Z',
      durationSeconds: 60, completed: false,
    }

    await slashId.finalize(runtime, event)
    assert.deepEqual(await encodedLikeId.listPending(), [])
  } finally {
    sql.close()
  }
})

test('SQLite schema reserves durable timer and focus outbox tables', async () => {
  const schema = await readFile(new URL('../../packages/local-core/src/schema.ts', import.meta.url), 'utf8')
  const version = Number(schema.match(/LOCAL_CORE_SCHEMA_VERSION\s*=\s*(\d+)/)?.[1])
  assert.ok(version >= 15, 'focus schema must be included in structured schema v15+')
  assert.match(schema, /CREATE TABLE IF NOT EXISTS pomodoro_timer_state/)
  assert.match(schema, /CREATE TABLE IF NOT EXISTS focus_sessions/)
  assert.match(schema, /PRIMARY KEY \(user_id, client_session_id\)/)
})

test('current SQLite schema supports durable focus finalization, reopening and acknowledgement', async () => {
  assert.ok(localSchemaModule, 'versioned local schema must be loadable')
  assert.ok(repositoryModule, 'focus-session repository must be implemented')
  const sqlite = await createTestSqlDatabase()
  try {
    const { FocusSessionRepository } = repositoryModule
    const repository = new FocusSessionRepository('user-a', 'device-a', { sql: sqlite, schemaReady: Promise.resolve() })
    const runtime = { phase: 'focus', completedInCycle: 0, phaseDurationSeconds: 1500, elapsedBeforeRunMs: 0, runStartedAtMs: null, activeSession: null, durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 } }
    const event = {
      clientSessionId: '8d46ed84-e1d4-4fc6-88a8-9f14c72fd2a2', taskId: 'task-a',
      startedAt: '2026-10-01T00:00:00.000Z', endedAt: '2026-10-01T00:05:00.000Z',
      durationSeconds: 300, completed: false,
    }
    await repository.finalize(runtime, event)
    const reloaded = new FocusSessionRepository('user-a', 'device-a', { sql: sqlite, schemaReady: Promise.resolve() })
    assert.deepEqual(await reloaded.listPending(), [event])
    await reloaded.acknowledge(event.clientSessionId)
    assert.deepEqual(await repository.listPending(), [])
    assert.equal((await repository.listSessions())[0].syncStatus, 'synced')
  } finally {
    sqlite.close()
  }
})

test('a task-specific focus rejection preserves the event and lets the next event upload after service recovery', async (t) => {
  const originalAdapter = activeFocusAdapter
  t.after(() => { activeFocusAdapter = originalAdapter })
  const attempted = []
  let status = 503
  activeFocusAdapter = async (config) => {
    if (config.url === '/api/auth/me/avatar') return { data: new Blob([]), status: 200, statusText: 'OK', headers: {}, config }
    assert.equal(config.url, '/api/focus-sessions')
    const event = JSON.parse(config.data)
    attempted.push(event)
    if (event.taskId) {
      const error = new Error('Focus upload rejected')
      error.config = config
      error.response = {
        status, headers: {}, config,
        data: { title: error.message, status, code: status === 404 ? 'RESOURCE_NOT_FOUND' : 'SERVICE_UNAVAILABLE' },
      }
      throw error
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  setActivePinia(createPinia())
  const userId = 'focus-recovery-owner'
  const serverDeviceId = 'focus-recovery-device'
  const repository = await getFocusSessionRepository(userId, serverDeviceId)
  const runtime = runtimeModule.createPomodoroRuntime()
  const linkedEvent = {
    clientSessionId: '9d46ed84-e1d4-4fc6-88a8-9f14c72fd2a2', taskId: '11111111-1111-4111-8111-111111111111',
    startedAt: '2026-10-01T00:00:00.000Z', endedAt: '2026-10-01T00:01:00.000Z',
    durationSeconds: 60, completed: false,
  }
  const freeEvent = { ...linkedEvent, clientSessionId: 'ad46ed84-e1d4-4fc6-88a8-9f14c72fd2a2', taskId: null }
  await repository.finalize(runtime, linkedEvent)
  await repository.finalize(runtime, freeEvent)
  useAuthStore().setSession({
    user: { id: userId, email: 'focus-recovery@example.test' },
    tokens: { accessToken: 'focus-recovery-token', refreshToken: 'focus-recovery-refresh' },
    sessionId: 'focus-recovery-session',
    serverDeviceId,
  })
  const pomodoroStore = usePomodoroStore()
  await pomodoroStore.initialize()
  const activeRuntime = getActivePcSessionRuntime()
  assert.ok(activeRuntime)

  const firstFlush = await activeRuntime.focusSyncService.flushPending(activeRuntime.scopeTicket)
  assert.equal(firstFlush.sent, 0)
  assert.ok(firstFlush.lastError)
  assert.deepEqual(attempted, [linkedEvent])
  assert.deepEqual(await repository.listPending(), [linkedEvent, freeEvent])

  status = 404
  const secondFlush = await activeRuntime.focusSyncService.flushPending(activeRuntime.scopeTicket)
  assert.equal(secondFlush.sent, 1)
  assert.deepEqual(attempted, [linkedEvent, linkedEvent, freeEvent])
  assert.deepEqual(await repository.listPending(), [linkedEvent])
  assert.deepEqual(pomodoroStore.pendingSessions, [linkedEvent])
})

test('starting focus works when LAN HTTP exposes no crypto.randomUUID', async (t) => {
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues } })
  t.after(() => Object.defineProperty(globalThis, 'crypto', originalCrypto))

  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-lan-owner', email: 'focus-lan@example.test' },
    tokens: { accessToken: 'focus-lan-token', refreshToken: 'focus-lan-refresh' },
    sessionId: 'focus-lan-session',
    serverDeviceId: 'focus-lan-device',
  })
  const pomodoroStore = usePomodoroStore()
  t.after(() => pomodoroStore.pause())
  await pomodoroStore.start()

  assert.equal(pomodoroStore.isRunning, true)
  assert.match(pomodoroStore.runtime.activeSession.clientSessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('a delayed focus-session 401 after account switch cannot retry the outbox row with the next account', async () => {
  const originalAdapter = activeFocusAdapter
  const originalCreate = useFocusSessionApi.create
  const requestStarted = createDeferred()
  const releaseAResponse = createDeferred()
  const requestLog = []
  let focusCreatePromise
  let aSessionAttempts = 0
  activeFocusAdapter = async (config) => {
    const url = config.url ?? ''
    const authorization = typeof config.headers?.get === 'function'
      ? config.headers.get('Authorization')
      : config.headers?.Authorization
    const payload = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
    requestLog.push({ url, authorization, payload })

    if (url === '/api/auth/me/avatar') return { data: new Blob([]), status: 200, statusText: 'OK', headers: {}, config }
    if (url === '/api/focus-sessions' && authorization === 'Bearer focus-token-a') {
      aSessionAttempts += 1
      if (aSessionAttempts === 1) {
        requestStarted.resolve()
        await releaseAResponse.promise
        const error = new Error('adapter returned 401')
        error.config = config
        error.response = { status: 401, data: {}, headers: {}, config }
        throw error
      }
    }
    if (url === '/api/auth/refresh') return {
      data: { tokens: { accessToken: 'focus-token-b2', refreshToken: 'focus-refresh-b2' } },
      status: 200, statusText: 'OK', headers: {}, config,
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  const pomodoroStore = usePomodoroStore()
  const setSession = (userId, deviceId, sessionId, accessToken, refreshToken) => authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken, refreshToken },
    sessionId,
    serverDeviceId: deviceId,
  })
  const userA = 'focus-session-delayed-401-a'
  const deviceA = 'focus-device-delayed-401-a'
  const userB = 'focus-session-delayed-401-b'
  const deviceB = 'focus-device-delayed-401-b'
  useFocusSessionApi.create = (...args) => {
    focusCreatePromise = originalCreate(...args)
    return focusCreatePromise
  }
  setSession(userA, deviceA, 'focus-session-a', 'focus-token-a', 'focus-refresh-a')

  try {
    await pomodoroStore.initialize()
    await pomodoroStore.start(null)
    pomodoroStore.runtime = { ...pomodoroStore.runtime, runStartedAtMs: Date.now() - 1500 }
    await pomodoroStore.skip()
    assert.equal(pomodoroStore.pendingSessions.length, 1, 'skipping a focus run should create an outbox row')
    await waitForSignal(requestStarted.promise, 'A focus-session upload')
    assert.ok(focusCreatePromise, 'the outbox should start an upload')
    const firstRequest = requestLog.find((entry) => entry.url === '/api/focus-sessions')
    assert.equal(firstRequest?.authorization, 'Bearer focus-token-a')

    setSession(userB, deviceB, 'focus-session-b', 'focus-token-b', 'focus-refresh-b')
    await pomodoroStore.initialize()
    releaseAResponse.resolve()
    await assert.rejects(focusCreatePromise, (error) => error?.code === 'SYNC_SCOPE_CHANGED')

    assert.equal(requestLog.filter((entry) => entry.url === '/api/auth/refresh').length, 0,
      'a stale A request must not start a refresh with B credentials')
    assert.equal(requestLog.filter((entry) => entry.url === '/api/focus-sessions').length, 1,
      'A focus-session data must not be retried under B')
    assert.equal(authStore.user?.id, userB)
    assert.equal(authStore.token, 'focus-token-b')
    const repositoryA = new FocusSessionRepository(userA, deviceA, {
      sql: await localDb.init(),
      schemaReady: Promise.resolve(),
    })
    assert.equal((await repositoryA.listPending()).length, 1,
      'the A outbox row must remain pending until A can retry it')
  } finally {
    releaseAResponse.resolve()
    useFocusSessionApi.create = originalCreate
    activeFocusAdapter = originalAdapter
  }
})

test('setPomodoroFocusDuration syncs idle focus duration to task duration and locks during active/break states', async () => {
  const { createPomodoroRuntime, startPomodoro, pausePomodoro, skipPomodoro, setPomodoroFocusDuration } = runtimeModule
  const idle = createPomodoroRuntime()
  const task45 = setPomodoroFocusDuration(idle, 45 * 60)
  assert.equal(task45.durations.focusDurationSeconds, 2700)
  assert.equal(task45.phaseDurationSeconds, 2700)

  const reverted = setPomodoroFocusDuration(task45, 25 * 60)
  assert.equal(reverted.durations.focusDurationSeconds, 1500)
  assert.equal(reverted.phaseDurationSeconds, 1500)

  const running = startPomodoro(task45, { nowMs: 1000, taskId: 't1', clientSessionId: 'focus-sync-run' })
  assert.equal(setPomodoroFocusDuration(running, 1500), running)
  const paused = pausePomodoro(running, 5000)
  assert.equal(setPomodoroFocusDuration(paused, 1500), paused)
  const breakPhase = skipPomodoro(paused, 6000).runtime
  assert.equal(setPomodoroFocusDuration(breakPhase, 1500), breakPhase)

  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-sync-owner', email: 'focus-sync@example.test' },
    tokens: { accessToken: 'focus-sync-token', refreshToken: 'focus-sync-refresh' },
    sessionId: 'focus-sync-session',
    serverDeviceId: 'focus-sync-device',
  })
  const store = usePomodoroStore()
  await store.initialize()
  assert.equal(await store.setFocusDurationSeconds(45 * 60), true)
  assert.equal(store.phaseDurationSeconds, 2700)

  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-sync-owner', email: 'focus-sync@example.test' },
    tokens: { accessToken: 'focus-sync-token', refreshToken: 'focus-sync-refresh' },
    sessionId: 'focus-sync-session',
    serverDeviceId: 'focus-sync-device',
  })
  const reloaded = usePomodoroStore()
  await reloaded.initialize()
  assert.equal(reloaded.phaseDurationSeconds, 2700)
})

test('backward clock jump clamps focus startedAt so skip, reset, tick, and finalize remain valid', async () => {
  const { createPomodoroRuntime, startPomodoro, pausePomodoro, resumePomodoro, skipPomodoro, resetPomodoro, tickPomodoro } = runtimeModule
  const { FocusSessionRepository } = repositoryModule

  let runtime = createPomodoroRuntime({ focusDurationSeconds: 60, breakDurationSeconds: 15, longBreakDurationSeconds: 30 })
  runtime = startPomodoro(runtime, { nowMs: 1_000_000, taskId: 'task-skew', clientSessionId: '01950000-0000-7000-8000-000000000001' })
  runtime = pausePomodoro(runtime, 1_025_000)

  const sql = await createTestSqlDatabase()
  try {
    const repo = new FocusSessionRepository('skew-user', 'skew-device', { sql, schemaReady: Promise.resolve() })

    // Large backward NTP jump (> 5 minutes earlier than startedAt) before skipping.
    const skipped = skipPomodoro(runtime, 600_000)
    assert.ok(skipped.finalizedSession)
    assert.equal(skipped.finalizedSession.durationSeconds, 25)
    assert.equal(Date.parse(skipped.finalizedSession.endedAt), 600_000)
    assert.equal(Date.parse(skipped.finalizedSession.startedAt), 600_000 - 25_000)
    await repo.finalize(skipped.runtime, skipped.finalizedSession)

    // Small backward clock skew (5s behind startedAt) before reset.
    const resetSessionRuntime = {
      ...runtime,
      activeSession: { ...runtime.activeSession, clientSessionId: '01950000-0000-7000-8000-000000000002' },
    }
    const resetTransition = resetPomodoro(resetSessionRuntime, 995_000)
    assert.ok(resetTransition.finalizedSession)
    assert.equal(resetTransition.finalizedSession.durationSeconds, 25)
    assert.equal(Date.parse(resetTransition.finalizedSession.startedAt), 995_000 - 25_000)
    await repo.finalize(resetTransition.runtime, resetTransition.finalizedSession)

    // Resuming after backward clock jump and finishing via tickPomodoro also yields a valid elapsed range.
    const resumedAfterSkew = resumePomodoro({
      ...runtime,
      activeSession: { ...runtime.activeSession, clientSessionId: '01950000-0000-7000-8000-000000000003' },
    }, 500_000)
    const finished = tickPomodoro(resumedAfterSkew, 535_000)
    assert.ok(finished.finalizedSession)
    assert.equal(finished.finalizedSession.completed, true)
    assert.equal(finished.finalizedSession.durationSeconds, 60)
    assert.equal(Date.parse(finished.finalizedSession.endedAt) - Date.parse(finished.finalizedSession.startedAt), 60_000)
    await repo.finalize(finished.runtime, finished.finalizedSession)
  } finally {
    sql.close()
  }
})

test('FocusSessionRepository rejects focus events whose durationSeconds exceeds endedAt - startedAt', async () => {
  const { FocusSessionRepository } = repositoryModule
  const sql = await createTestSqlDatabase()
  try {
    const repo = new FocusSessionRepository('range-user', 'range-device', { sql, schemaReady: Promise.resolve() })
    const runtime = runtimeModule.createPomodoroRuntime()
    await assert.rejects(
      repo.finalize(runtime, {
        clientSessionId: '01950000-0000-7000-8000-000000000004',
        taskId: null,
        startedAt: '2026-10-01T00:00:00.000Z',
        endedAt: '2026-10-01T00:00:10.000Z',
        durationSeconds: 30,
        completed: false,
      }),
      /FOCUS_SESSION_DURATION_EXCEEDS_RANGE/,
    )
  } finally {
    sql.close()
  }
})

test('corrupt or structurally invalid local runtime recovers to null and allows overwriting', async () => {
  const { FocusSessionRepository } = repositoryModule
  const fresh = runtimeModule.createPomodoroRuntime()
  const sqlite = await createTestSqlDatabase()
  try {
    const sqlRepo = new FocusSessionRepository('corrupt-user', 'corrupt-device', { sql: sqlite, schemaReady: Promise.resolve() })
    await sqlite.execute(
      'INSERT INTO pomodoro_timer_state (user_id, device_id, state_json, updated_at) VALUES ($1, $2, $3, $4)',
      ['corrupt-user', 'corrupt-device', '{broken-sqlite-json', '2026-10-01T00:00:00.000Z'],
    )
    assert.equal(await sqlRepo.loadRuntime(), null)

    await sqlite.execute(
      'UPDATE pomodoro_timer_state SET state_json = $1 WHERE user_id = $2 AND device_id = $3',
      [JSON.stringify({ phase: 'invalid-phase' }), 'corrupt-user', 'corrupt-device'],
    )
    assert.equal(await sqlRepo.loadRuntime(), null)

    await sqlRepo.saveRuntime(fresh)
    assert.deepEqual(await sqlRepo.loadRuntime(), fresh)
  } finally {
    sqlite.close()
  }
})

test('initialize during concurrent account switch finishes with the active account and fences late writes', async (t) => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const userA = 'focus-fence-a'
  const deviceA = 'focus-fence-dev-a'
  const userB = 'focus-fence-b'
  const deviceB = 'focus-fence-dev-b'

  const repoA = new FocusSessionRepository(userA, deviceA, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  })
  const repoB = await getFocusSessionRepository(userB, deviceB)
  await repoA.saveRuntime(runtimeModule.createPomodoroRuntime({ focusDurationSeconds: 45 * 60 }))
  await repoB.saveRuntime(runtimeModule.createPomodoroRuntime({ focusDurationSeconds: 15 * 60 }))

  const loadAStarted = createDeferred()
  const releaseLoadA = createDeferred()
  let activeRepoA = null
  let origLoadA = null
  let activeRepoB = null
  let origSaveB = null
  t.after(() => {
    releaseLoadA.resolve()
    if (activeRepoA && origLoadA) activeRepoA.loadRuntime = origLoadA
  })

  authStore.setSession({
    user: { id: userA, email: `${userA}@example.test` },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a',
    serverDeviceId: deviceA,
  })
  activeRepoA = await getFocusSessionRepository(userA, deviceA)
  origLoadA = activeRepoA.loadRuntime.bind(activeRepoA)
  activeRepoA.loadRuntime = async () => {
    loadAStarted.resolve()
    await releaseLoadA.promise
    return origLoadA()
  }
  const store = usePomodoroStore()
  t.after(() => store.$dispose())

  const initAPromise = store.initialize()
  await waitForSignal(loadAStarted.promise, 'Account A loadRuntime start')

  // Switch synchronously to Account B while Account A's loadRuntime is suspended.
  authStore.setSession({
    user: { id: userB, email: `${userB}@example.test` },
    tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
    sessionId: 'sess-b',
    serverDeviceId: deviceB,
  })
  assert.equal(store.isReady, false)
  const initBPromise = store.initialize()

  releaseLoadA.resolve()
  await Promise.all([initAPromise, initBPromise])

  assert.equal(store.isReady, true)
  assert.equal(store.phaseDurationSeconds, 15 * 60)

  // Now stall Account B's saveRuntime inside setFocusDurationSeconds and log out mid-await.
  activeRepoB = await getFocusSessionRepository(userB, deviceB)
  origSaveB = activeRepoB.saveRuntime.bind(activeRepoB)
  const saveBStarted = createDeferred()
  const releaseSaveB = createDeferred()
  activeRepoB.saveRuntime = async (runtime) => {
    saveBStarted.resolve()
    await releaseSaveB.promise
    return origSaveB(runtime)
  }
  t.after(() => {
    releaseSaveB.resolve()
    if (activeRepoB && origSaveB) activeRepoB.saveRuntime = origSaveB
  })

  const durationPromise = store.setFocusDurationSeconds(50 * 60)
  await waitForSignal(saveBStarted.promise, 'Account B saveRuntime start')

  authStore.clearSession()
  assert.equal(store.isReady, false)
  releaseSaveB.resolve()
  assert.equal(await durationPromise, false)
  assert.equal(store.isReady, false)
  assert.equal(store.phaseDurationSeconds, 25 * 60)
})

test('switching away from a running focus session clears live UI immediately and archives previous account session', async (t) => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const userA = 'focus-archive-a'
  const deviceA = 'focus-archive-dev-a'
  const userB = 'focus-archive-b'
  const deviceB = 'focus-archive-dev-b'

  authStore.setSession({
    user: { id: userA, email: `${userA}@example.test` },
    tokens: { accessToken: 'tok-aa', refreshToken: 'ref-aa' },
    sessionId: 'sess-aa',
    serverDeviceId: deviceA,
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())

  await store.start('task-aa', { focusDurationSeconds: 60 * 60 })
  store.runtime = { ...store.runtime, runStartedAtMs: Date.now() - 5000 }
  assert.equal(store.isRunning, true)
  assert.equal(store.phaseDurationSeconds, 3600)

  authStore.setSession({
    user: { id: userB, email: `${userB}@example.test` },
    tokens: { accessToken: 'tok-bb', refreshToken: 'ref-bb' },
    sessionId: 'sess-bb',
    serverDeviceId: deviceB,
  })
  assert.equal(store.isRunning, false)
  assert.equal(store.runtime.activeSession, null)
  assert.equal(store.phaseDurationSeconds, 1500)

  await store.initialize()
  const repoA = new FocusSessionRepository(userA, deviceA, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  })
  const sessionsA = await repoA.listSessions()
  assert.equal(sessionsA.length, 1)
  assert.equal(sessionsA[0].taskId, 'task-aa')
  assert.equal(sessionsA[0].completed, false)
  assert.equal(store.localSessions.length, 0)
})

test('start applies optional focusDurationSeconds atomically when idle without mutating active or break durations', async (t) => {
  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-atomic-user', email: 'atomic@example.test' },
    tokens: { accessToken: 'tok-atomic', refreshToken: 'ref-atomic' },
    sessionId: 'sess-atomic',
    serverDeviceId: 'dev-atomic',
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())

  await store.start('task-60m', { focusDurationSeconds: 60 * 60 })
  assert.equal(store.isRunning, true)
  assert.equal(store.phaseDurationSeconds, 3600)
  assert.equal(store.runtime.activeSession?.taskId, 'task-60m')

  await store.pause()
  await store.skip()
  assert.equal(store.isBreakPhase, true)
  const breakDuration = store.phaseDurationSeconds
  await store.start(null, { focusDurationSeconds: 30 * 60 })
  assert.equal(store.phaseDurationSeconds, breakDuration)
})

test('manual flushPending coalescing into paused background flushPending upgrades continuation', async (t) => {
  const originalAdapter = activeFocusAdapter
  t.after(() => { activeFocusAdapter = originalAdapter })

  const firstStarted = createDeferred()
  const releaseFirst = createDeferred()
  const uploadedIds = []
  activeFocusAdapter = async (config) => {
    if (config.url === '/api/auth/me/avatar') return { data: new Blob([]), status: 200, statusText: 'OK', headers: {}, config }
    if (config.url === '/api/focus-sessions') {
      const event = JSON.parse(config.data)
      uploadedIds.push(event.clientSessionId)
      if (uploadedIds.length === 1) {
        firstStarted.resolve()
        await releaseFirst.promise
      }
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  setActivePinia(createPinia())
  const userId = 'focus-coalesce-user'
  const deviceId = 'focus-coalesce-dev'
  const repo = await getFocusSessionRepository(userId, deviceId)
  const rt = runtimeModule.createPomodoroRuntime()
  await repo.finalize(rt, {
    clientSessionId: '01950000-0000-7000-8000-000000000101',
    taskId: null,
    startedAt: '2026-10-01T00:00:00.000Z',
    endedAt: '2026-10-01T00:01:00.000Z',
    durationSeconds: 60,
    completed: false,
  })
  await repo.finalize(rt, {
    clientSessionId: '01950000-0000-7000-8000-000000000102',
    taskId: null,
    startedAt: '2026-10-01T00:02:00.000Z',
    endedAt: '2026-10-01T00:03:00.000Z',
    durationSeconds: 60,
    completed: false,
  })

  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-c', refreshToken: 'ref-c' },
    sessionId: 'sess-c',
    serverDeviceId: deviceId,
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())
  await store.initialize()
  const activeRuntime = getActivePcSessionRuntime()
  assert.ok(activeRuntime)

  let backgroundAllowed = true
  const bgFlush = activeRuntime.focusSyncService.flushPending(activeRuntime.scopeTicket, () => backgroundAllowed)
  await waitForSignal(firstStarted.promise, 'first coalesced upload')
  backgroundAllowed = false

  // Manual flush joins the in-flight batch and overrides cancellation.
  const manualFlush = activeRuntime.focusSyncService.flushPending(activeRuntime.scopeTicket, () => true)

  releaseFirst.resolve()
  const [bgUploaded, manualUploaded] = await Promise.all([bgFlush, manualFlush])
  assert.equal(bgUploaded.sent, 2)
  assert.equal(manualUploaded.sent, 2)
  assert.equal(uploadedIds.length, 2)
  assert.deepEqual(await repo.listPending(), [])
})

test('visibility and focus wake process overdue ticks and $dispose cleans up timers and listeners', async (t) => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const windowListeners = new Map()
  const documentListeners = new Map()
  const activeTimeouts = new Set()
  const clearedTimeouts = []
  let timerSeq = 1

  const fakeWindow = {
    localStorage: globalThis.localStorage,
    setTimeout(fn) {
      const id = timerSeq++
      activeTimeouts.add(id)
      return id
    },
    clearTimeout(id) {
      activeTimeouts.delete(id)
      clearedTimeouts.push(id)
    },
    addEventListener(type, fn) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of windowListeners.get(event.type) ?? []) fn.call(fakeWindow, event)
      return true
    },
  }
  const fakeDocument = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      const set = documentListeners.get(type) ?? new Set()
      set.add(fn)
      documentListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      documentListeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of documentListeners.get(event.type) ?? []) fn.call(fakeDocument, event)
      return true
    },
  }

  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument })
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
    else delete globalThis.document
  })

  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-wake-user', email: 'wake@example.test' },
    tokens: { accessToken: 'tok-wake', refreshToken: 'ref-wake' },
    sessionId: 'sess-wake',
    serverDeviceId: 'dev-wake',
  })

  const focusBefore = windowListeners.get('focus')?.size ?? 0
  const visBefore = documentListeners.get('visibilitychange')?.size ?? 0
  const store = usePomodoroStore()

  assert.equal(windowListeners.get('focus')?.size ?? 0, focusBefore + 1)
  assert.equal(documentListeners.get('visibilitychange')?.size ?? 0, visBefore + 1)
  assert.equal(activeTimeouts.size, 1)

  await store.start('task-wake', { focusDurationSeconds: 60 })
  store.runtime = { ...store.runtime, runStartedAtMs: Date.now() - 120_000 }

  fakeDocument.visibilityState = 'hidden'
  fakeDocument.dispatchEvent(new Event('visibilitychange'))
  await Promise.resolve()
  assert.equal(store.isBreakPhase, false)

  fakeDocument.visibilityState = 'visible'
  fakeDocument.dispatchEvent(new Event('visibilitychange'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(store.isBreakPhase, true)
  assert.equal(store.currentPomodoro, 1)

  store.$dispose()
  assert.equal(windowListeners.get('focus')?.size ?? 0, focusBefore)
  assert.equal(documentListeners.get('visibilitychange')?.size ?? 0, visBefore)
  assert.equal(activeTimeouts.size, 0)
  assert.ok(clearedTimeouts.length >= 1)
})

test('pullRemoteSessions syncs cross-device focus sessions (Option A), advances focus_sync_seq, and reacts to FOCUS_UPDATED realtime events', async (t) => {
  const originalAdapter = activeFocusAdapter
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const windowListeners = new Map()
  const dispatchedEvents = []
  const fakeWindow = {
    addEventListener(type, fn) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      dispatchedEvents.push(event)
      for (const fn of windowListeners.get(event.type) ?? []) fn.call(fakeWindow, event)
      return true
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  t.after(() => {
    activeFocusAdapter = originalAdapter
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
  })

  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { autoSyncEnabled, setAutoSyncEnabled } = await import('../src/services/desktopPreferences.ts')
  const previousAutoSync = autoSyncEnabled.value
  setAutoSyncEnabled(true)
  t.after(() => { setAutoSyncEnabled(previousAutoSync) })

  const now = new Date()
  const todayIso1 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 30, 0).toISOString()
  const todayIso2 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0).toISOString()
  const pulledSeqQueries = []

  activeFocusAdapter = async (config) => {
    const url = config.url ?? ''
    if (url === '/api/focus-sessions' && config.method?.toUpperCase() === 'GET') {
      const afterSeq = Number(config.params?.afterSeq ?? 0)
      pulledSeqQueries.push(afterSeq)
      if (afterSeq === 0) {
        return {
          data: {
            items: [
              {
                id: 'srv-remote-1',
                userSeq: 5,
                clientSessionId: 'remote-session-1',
                taskId: null,
                startedAt: todayIso1,
                endedAt: todayIso2,
                durationSeconds: 1500,
                completed: true,
                createdAt: todayIso2,
              },
            ],
            nextSeq: 5,
            hasMore: true,
          },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }
      }
      return {
        data: { items: [], nextSeq: 5, hasMore: false },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    if (url === '/api/sync/push') return { data: { results: [], serverCursor: 'c-focus' }, status: 200, statusText: 'OK', headers: {}, config }
    if (url === '/api/sync/snapshot/pages') return { data: { latestCursor: 'c-focus', resourceType: config.params?.resourceType ?? 'SUBJECT', items: [], nextCursor: null, hasMore: false }, status: 200, statusText: 'OK', headers: {}, config }
    if (url === '/api/sync/pull') return { data: { changes: [], nextCursor: 'c-focus', hasMore: false, resetRequired: false }, status: 200, statusText: 'OK', headers: {}, config }
    if (url === '/api/reviews/lifecycle/changes') return { data: { items: [], nextSeq: 0, hasMore: false }, status: 200, statusText: 'OK', headers: {}, config }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'focus-pull-user', email: 'focus-pull@example.test' },
    tokens: { accessToken: 'tok-pull', refreshToken: 'ref-pull' },
    sessionId: 'sess-pull',
    serverDeviceId: 'dev-pc',
  })

  const pomodoroStore = usePomodoroStore()
  const syncStore = useSyncStore()
  t.after(() => pomodoroStore.$dispose())

  await pomodoroStore.initialize()
  const repo = await getFocusSessionRepository('focus-pull-user', 'dev-pc')

  // Dispatch real FOCUS_UPDATED realtime event and verify debounced background sync pulls cross-device sessions cleanly.
  syncStore.requestRealtimeEventSync({
    type: 'FOCUS_UPDATED',
    resourceType: 'FOCUS_SESSION',
    resourceId: 'remote-session-1',
    cursor: '1',
    occurredAt: new Date().toISOString(),
  })

  // Wait for both realtime-triggered background sync and the syncStore idle cycle to settle.
  const deadline = Date.now() + 2500
  while (Date.now() < deadline && (pomodoroStore.focusSecondsToday !== 1500 || syncStore.isSyncing)) {
    await new Promise((resolve) => setTimeout(resolve, 40))
  }

  assert.equal(pulledSeqQueries[0], 0)
  assert.equal(pulledSeqQueries.at(-1), 5)
  assert.ok(pulledSeqQueries.length >= 2)
  assert.equal(pomodoroStore.focusSecondsToday, 1500)
  assert.equal(pomodoroStore.completedToday, 1)
  assert.equal(pomodoroStore.pendingSessions.length, 0, 'remote pulled focus sessions must never enter local outbox')
  assert.equal(await repo.getFocusSyncSeq(), 5)

  // Next sync cycle resumes from saved focus_sync_seq = 5 and does not re-pull seq 0.
  const countBeforeManual = pulledSeqQueries.length
  await syncStore.flushNow()
  assert.equal(pulledSeqQueries[countBeforeManual], 5)
})

test('tombstoneSubjectChildren detaches unpushed child task focus sessions while preserving synced deleted tasks', async () => {
  const userId = 'focus-cascade-owner'
  const deviceId = 'focus-cascade-device'
  const focusSql = await localDb.init()
  const focusRepo = new FocusSessionRepository(userId, deviceId, { sql: focusSql, schemaReady: Promise.resolve() })
  const localRepo = createLocalRepository(userId, deviceId, { sql: focusSql, schemaReady: Promise.resolve() })
  const rt = runtimeModule.createPomodoroRuntime()

  const subjectId = 'subj-cascade-1'
  const unpushedTaskId = 'task-unpushed-1'
  const syncedTaskId = 'task-synced-1'

  await localRepo.commitMutation({
    resourceType: 'SUBJECT',
    resourceId: subjectId,
    value: { id: subjectId, name: 'Cascade Subject', version: 0 },
    version: 0,
    deletedAt: null,
    mutation: {
      clientMutationId: 'mut-subj-create',
      resourceType: 'SUBJECT',
      resourceId: subjectId,
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: { id: subjectId, name: 'Cascade Subject' },
    },
  })

  await localRepo.commitMutation({
    resourceType: 'TASK',
    resourceId: unpushedTaskId,
    value: { id: unpushedTaskId, subjectId, title: 'Offline Task', status: 'TODO', version: 0 },
    version: 0,
    deletedAt: null,
    mutation: {
      clientMutationId: 'mut-task-unpushed',
      resourceType: 'TASK',
      resourceId: unpushedTaskId,
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: { id: unpushedTaskId, subjectId, title: 'Offline Task', status: 'TODO' },
    },
  })

  await localRepo.upsert('TASK', syncedTaskId, {
    id: syncedTaskId,
    subjectId,
    title: 'Synced Task',
    status: 'TODO',
    version: 2,
  }, { version: 2, deletedAt: null, syncStatus: 'synced' })

  const unpushedEvent = {
    clientSessionId: '01950000-0000-7000-8000-000000000201',
    taskId: unpushedTaskId,
    startedAt: '2026-10-01T01:00:00.000Z',
    endedAt: '2026-10-01T01:05:00.000Z',
    durationSeconds: 300,
    completed: false,
  }
  const syncedEvent = {
    clientSessionId: '01950000-0000-7000-8000-000000000202',
    taskId: syncedTaskId,
    startedAt: '2026-10-01T02:00:00.000Z',
    endedAt: '2026-10-01T02:05:00.000Z',
    durationSeconds: 300,
    completed: true,
  }
  await focusRepo.finalize(rt, unpushedEvent)
  await focusRepo.finalize(rt, syncedEvent)

  await localRepo.tombstoneSubjectChildren(subjectId)

  const pending = await focusRepo.listPending()
  const byId = new Map(pending.map((item) => [item.clientSessionId, item]))
  assert.equal(byId.get(unpushedEvent.clientSessionId)?.taskId, null,
    'focus session bound to an unpushed cascaded task must fall back to free study')
  assert.equal(byId.get(syncedEvent.clientSessionId)?.taskId, syncedTaskId,
    'focus session bound to a synced cascaded task must keep its server taskId link')
})

test('flushPending detaches missing tasks on 404 when dead and reconciles 409 conflicts from server authority', async (t) => {
  const originalAdapter = activeFocusAdapter
  t.after(() => { activeFocusAdapter = originalAdapter })

  setActivePinia(createPinia())
  const userId = 'focus-404-409-owner'
  const deviceId = 'focus-404-409-device'
  const focusSql = await localDb.init()
  const focusRepo = new FocusSessionRepository(userId, deviceId, { sql: focusSql, schemaReady: Promise.resolve() })
  const localRepo = createLocalRepository(userId, deviceId, { sql: focusSql, schemaReady: Promise.resolve() })
  const rt = runtimeModule.createPomodoroRuntime()

  // Seed rejected TASK CREATE + synced tombstone + cursor so server 404 is treated as permanently dead.
  const deadTaskId = 'task-dead-404'
  await localRepo.commitMutation({
    resourceType: 'TASK',
    resourceId: deadTaskId,
    value: { id: deadTaskId, subjectId: 'subj-dead', title: 'Dead Task', status: 'TODO', version: 0 },
    version: 0,
    deletedAt: null,
    mutation: {
      clientMutationId: 'mut-dead-task-create',
      resourceType: 'TASK',
      resourceId: deadTaskId,
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: { id: deadTaskId, subjectId: 'subj-dead', title: 'Dead Task', status: 'TODO' },
    },
  })
  await localRepo.claimPending(10)
  await localRepo.settleMutation({
    clientMutationId: 'mut-dead-task-create',
    resourceType: 'TASK',
    resourceId: deadTaskId,
    mutationType: 'CREATE',
    status: 'error',
    error: 'RESOURCE_NOT_FOUND',
  })

  // Advance focus_sync_seq past seq 3 to prove 409 reconciliation scans from seq 0 without clobbering focus_sync_seq.
  await focusRepo.saveFocusSyncSeq(10)

  const deadSession = {
    clientSessionId: '01950000-0000-7000-8000-000000000301',
    taskId: deadTaskId,
    startedAt: '2026-10-02T01:00:00.000Z',
    endedAt: '2026-10-02T01:10:00.000Z',
    durationSeconds: 600,
    completed: false,
  }
  const conflictSession = {
    clientSessionId: '01950000-0000-7000-8000-000000000302',
    taskId: null,
    startedAt: '2026-10-02T02:00:00.000Z',
    endedAt: '2026-10-02T02:25:00.000Z',
    durationSeconds: 1500,
    completed: true,
  }
  await focusRepo.finalize(rt, deadSession)
  await focusRepo.finalize(rt, conflictSession)

  const postPayloads = []
  activeFocusAdapter = async (config) => {
    const url = config.url ?? ''
    if (url === '/api/focus-sessions' && config.method?.toUpperCase() === 'POST') {
      const payload = JSON.parse(config.data)
      postPayloads.push(payload)
      if (payload.clientSessionId === deadSession.clientSessionId && payload.taskId !== null) {
        const error = new Error('Task was not found')
        error.config = config
        error.response = {
          status: 404, headers: {}, config,
          data: { title: 'Not Found', status: 404, code: 'RESOURCE_NOT_FOUND', detail: 'Task was not found' },
        }
        throw error
      }
      if (payload.clientSessionId === deadSession.clientSessionId && payload.taskId === null) {
        return {
          data: {
            id: 'srv-dead-repaired',
            userSeq: 11,
            clientSessionId: deadSession.clientSessionId,
            taskId: null,
            startedAt: deadSession.startedAt,
            endedAt: deadSession.endedAt,
            durationSeconds: 600,
            completed: false,
            createdAt: deadSession.endedAt,
          },
          status: 200, statusText: 'OK', headers: {}, config,
        }
      }
      if (payload.clientSessionId === conflictSession.clientSessionId) {
        const error = new Error('Conflict')
        error.config = config
        error.response = {
          status: 409, headers: {}, config,
          data: { title: 'Conflict', status: 409, code: 'RESOURCE_VERSION_CONFLICT', detail: 'Focus session conflict' },
        }
        throw error
      }
    }
    if (url === '/api/focus-sessions' && config.method?.toUpperCase() === 'GET') {
      const afterSeq = Number(config.params?.afterSeq ?? 0)
      if (afterSeq === 0) {
        return {
          data: {
            items: [{
              id: 'srv-conflict-authoritative',
              userSeq: 3,
              clientSessionId: conflictSession.clientSessionId,
              taskId: null,
              startedAt: conflictSession.startedAt,
              endedAt: conflictSession.endedAt,
              durationSeconds: 1200,
              completed: true,
              createdAt: conflictSession.endedAt,
            }],
            nextSeq: 3,
            hasMore: false,
          },
          status: 200, statusText: 'OK', headers: {}, config,
        }
      }
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  useAuthStore().setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-404-409', refreshToken: 'ref-404-409' },
    sessionId: 'sess-404-409',
    serverDeviceId: deviceId,
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())
  await store.initialize()
  const activeRuntime = getActivePcSessionRuntime()
  assert.ok(activeRuntime)

  const flushed = await activeRuntime.focusSyncService.flushPending(activeRuntime.scopeTicket)
  assert.equal(flushed.sent, 2)
  assert.deepEqual(await focusRepo.listPending(), [])
  assert.equal(store.pendingSessions.length, 0)
  assert.equal(await focusRepo.getFocusSyncSeq(), 10, '409 reconciliation must preserve pull focus_sync_seq cursor')

  const postForDead = postPayloads.filter((item) => item.clientSessionId === deadSession.clientSessionId)
  assert.equal(postForDead.length, 2)
  assert.equal(postForDead[0].taskId, deadTaskId)
  assert.equal(postForDead[1].taskId, null)

  const all = await focusRepo.listAllAccountSessions()
  const reconciled = all.find((item) => item.clientSessionId === conflictSession.clientSessionId)
  assert.equal(reconciled?.syncStatus, 'synced')
  assert.equal(reconciled?.durationSeconds, 1200)
})

test('pullRemoteSessions refreshes localSessions and publishes STATS when page 2 fails after page 1 commits', async (t) => {
  const originalAdapter = activeFocusAdapter
  t.after(() => { activeFocusAdapter = originalAdapter })

  const now = new Date()
  const startIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 0, 0).toISOString()
  const endIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 25, 0).toISOString()

  activeFocusAdapter = async (config) => {
    if (config.url === '/api/focus-sessions' && config.method?.toUpperCase() === 'GET') {
      const afterSeq = Number(config.params?.afterSeq ?? 0)
      if (afterSeq === 0) {
        return {
          data: {
            items: [{
              id: 'srv-page1',
              userSeq: 1,
              clientSessionId: '01950000-0000-7000-8000-000000000401',
              taskId: null,
              startedAt: startIso,
              endedAt: endIso,
              durationSeconds: 1500,
              completed: true,
              createdAt: endIso,
            }],
            nextSeq: 1,
            hasMore: true,
          },
          status: 200, statusText: 'OK', headers: {}, config,
        }
      }
      const error = new Error('Page 2 timeout')
      error.config = config
      error.response = { status: 503, headers: {}, config, data: { title: 'Service Unavailable', status: 503, code: 'SERVICE_UNAVAILABLE' } }
      throw error
    }
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }

  setActivePinia(createPinia())
  useAuthStore().setSession({
    user: { id: 'focus-partial-pull-owner', email: 'partial-pull@example.test' },
    tokens: { accessToken: 'tok-pp', refreshToken: 'ref-pp' },
    sessionId: 'sess-pp',
    serverDeviceId: 'dev-pp',
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())
  await store.initialize()
  const activeRuntime = getActivePcSessionRuntime()
  assert.ok(activeRuntime)

  const statsEvents = []
  const unsubscribe = subscribeProjectionChange((event) => {
    if (event.resourceTypes?.has('STATS')) statsEvents.push(event)
  })
  t.after(unsubscribe)

  const revisionBefore = store.syncRevision
  await assert.rejects(activeRuntime.focusSyncService.pullRemoteSessions(activeRuntime.scopeTicket))

  assert.equal(store.localSessions.length, 1)
  assert.equal(store.focusSecondsToday, 1500)
  assert.equal(store.completedToday, 1)
  assert.equal(store.syncRevision, revisionBefore + 1)
  assert.ok(statsEvents.length >= 1)
})

test('start and paused break resume roll back SQLite runtime when scope changes mid-saveRuntime', async (t) => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const userId = 'focus-rollback-owner'
  const deviceId = 'focus-rollback-device'

  let saveCalls = 0
  let saveStarted = createDeferred()
  let releaseSave = createDeferred()
  let trappedRepo = null
  let restoreTrappedSave = null
  const trapSaveRuntime = async () => {
    restoreTrappedSave?.()
    const target = await getFocusSessionRepository(userId, deviceId)
    const originalSave = target.saveRuntime.bind(target)
    trappedRepo = target
    target.saveRuntime = async (runtime) => {
      saveCalls += 1
      if (saveCalls === 1) {
        saveStarted.resolve()
        await releaseSave.promise
      }
      return originalSave(runtime)
    }
    restoreTrappedSave = () => {
      if (trappedRepo === target) {
        target.saveRuntime = originalSave
        trappedRepo = null
      }
    }
  }
  t.after(() => {
    releaseSave.resolve()
    restoreTrappedSave?.()
  })

  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-rb', refreshToken: 'ref-rb' },
    sessionId: 'sess-rb-1',
    serverDeviceId: deviceId,
  })
  const store = usePomodoroStore()
  t.after(() => store.$dispose())
  await store.initialize()
  await trapSaveRuntime()

  const startPromise = store.start('task-rb')
  await waitForSignal(saveStarted.promise, 'start saveRuntime')
  authStore.clearSession()
  releaseSave.resolve()

  await assert.rejects(startPromise, /FOCUS_SESSION_SCOPE_CHANGED/)
  const focusRepoAfterStart = new FocusSessionRepository(userId, deviceId, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  })
  const savedAfterStartAbort = await focusRepoAfterStart.loadRuntime()
  assert.equal(savedAfterStartAbort?.runStartedAtMs ?? null, null,
    'aborted start must roll back running timer so next login cannot fabricate a session')
  assert.equal(savedAfterStartAbort?.activeSession ?? null, null)

  // Now verify break resume also rolls back without fabricating, whereas pause mid-logout stays paused.
  const pausedBreak = {
    phase: 'break',
    completedInCycle: 1,
    phaseDurationSeconds: 300,
    elapsedBeforeRunMs: 10_000,
    runStartedAtMs: null,
    activeSession: null,
    durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
  }
  await new FocusSessionRepository(userId, deviceId, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  }).saveRuntime(pausedBreak)
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-rb-2', refreshToken: 'ref-rb-2' },
    sessionId: 'sess-rb-2',
    serverDeviceId: deviceId,
  })
  await store.initialize()

  saveCalls = 0
  saveStarted = createDeferred()
  releaseSave = createDeferred()
  await trapSaveRuntime()
  const resumePromise = store.resume()
  await waitForSignal(saveStarted.promise, 'break resume saveRuntime')
  authStore.clearSession()
  releaseSave.resolve()
  await resumePromise
  const savedAfterBreakAbort = await new FocusSessionRepository(userId, deviceId, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  }).loadRuntime()
  assert.equal(savedAfterBreakAbort?.runStartedAtMs ?? null, null,
    'aborted break resume must restore paused break instead of leaving a running timer in SQLite')

  // Running pause mid-logout must keep paused runtime, NOT roll back to running.
  const runningFocus = {
    phase: 'focus',
    completedInCycle: 0,
    phaseDurationSeconds: 1500,
    elapsedBeforeRunMs: 5_000,
    runStartedAtMs: Date.now() - 2_000,
    activeSession: {
      clientSessionId: '01950000-0000-7000-8000-000000000501',
      taskId: null,
      startedAt: new Date(Date.now() - 7_000).toISOString(),
    },
    durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
  }
  await new FocusSessionRepository(userId, deviceId, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  }).saveRuntime(runningFocus)
  authStore.setSession({
    user: { id: userId, email: `${userId}@example.test` },
    tokens: { accessToken: 'tok-rb-3', refreshToken: 'ref-rb-3' },
    sessionId: 'sess-rb-3',
    serverDeviceId: deviceId,
  })
  await store.initialize()

  saveCalls = 0
  saveStarted = createDeferred()
  releaseSave = createDeferred()
  await trapSaveRuntime()
  const pausePromise = store.pause()
  await waitForSignal(saveStarted.promise, 'pause saveRuntime')
  authStore.clearSession()
  releaseSave.resolve()
  await pausePromise
  const savedAfterPause = await new FocusSessionRepository(userId, deviceId, {
    sql: await localDb.init(),
    schemaReady: Promise.resolve(),
  }).loadRuntime()
  assert.equal(savedAfterPause?.runStartedAtMs ?? null, null,
    'pause mid-logout must not roll back to running')
})

test('FocusSessionRepository.hasPendingTaskDependency and FocusSessionSyncService work cleanly from local-core without Pinia', async () => {
  const {
    createPomodoroRuntime,
    FocusSessionRepository,
    FocusSessionSyncService,
    LocalRepository,
  } = await import('../../packages/local-core/src/index.ts')

  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'pure-focus-core-user'
    const deviceId = 'pure-focus-core-dev'
    const focusRepo = new FocusSessionRepository(userId, deviceId, { sql: sqlite })
    const localRepo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const rt = createPomodoroRuntime()

    // 1. No pending sessions -> false
    assert.equal(await focusRepo.hasPendingTaskDependency(), false)

    // 2. Pending free-study session (taskId === null) -> false
    await focusRepo.finalize(rt, {
      clientSessionId: '01950000-0000-7000-8000-000000000601',
      taskId: null,
      startedAt: '2026-12-09T01:00:00.000Z',
      endedAt: '2026-12-09T01:10:00.000Z',
      durationSeconds: 600,
      completed: false,
    })
    assert.equal(await focusRepo.hasPendingTaskDependency(), false)

    // 3. Pending session linked to synced active task -> false
    await localRepo.upsert('TASK', 'task-synced-focus', {
      id: 'task-synced-focus',
      subjectId: 'subj-1',
      title: 'Synced Task',
      status: 'TODO',
      version: 1,
    }, { version: 1, deletedAt: null, syncStatus: 'synced' })
    await focusRepo.finalize(rt, {
      clientSessionId: '01950000-0000-7000-8000-000000000602',
      taskId: 'task-synced-focus',
      startedAt: '2026-12-09T02:00:00.000Z',
      endedAt: '2026-12-09T02:10:00.000Z',
      durationSeconds: 600,
      completed: false,
    })
    assert.equal(await focusRepo.hasPendingTaskDependency(), false)

    // 4. Pending session linked to unpushed TASK/CREATE -> true
    await localRepo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-pending-create',
      value: { id: 'task-pending-create', subjectId: 'subj-1', title: 'Pending', status: 'TODO', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-pending-focus-task',
        resourceType: 'TASK',
        resourceId: 'task-pending-create',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: 'task-pending-create', subjectId: 'subj-1', title: 'Pending', status: 'TODO' },
      },
    })
    await focusRepo.finalize(rt, {
      clientSessionId: '01950000-0000-7000-8000-000000000603',
      taskId: 'task-pending-create',
      startedAt: '2026-12-09T03:00:00.000Z',
      endedAt: '2026-12-09T03:10:00.000Z',
      durationSeconds: 600,
      completed: false,
    })
    assert.equal(await focusRepo.hasPendingTaskDependency(), true)

    // 5. Pure FocusSessionSyncService push + 409 conflict reconciliation + pull via injected FocusSessionApiPort
    const deltas = []
    const syncService = new FocusSessionSyncService({
      repository: focusRepo,
      isOnline: () => true,
      onChanged: (delta) => { deltas.push(delta) },
      api: {
        async create(event) {
          if (event.clientSessionId === '01950000-0000-7000-8000-000000000602') {
            throw { status: 409, problem: { status: 409, code: 'RESOURCE_VERSION_CONFLICT', detail: 'exists' } }
          }
          return {
            id: `srv-${event.clientSessionId}`,
            userSeq: 12,
            clientSessionId: event.clientSessionId,
            taskId: event.taskId,
            startedAt: event.startedAt,
            endedAt: event.endedAt,
            durationSeconds: event.durationSeconds,
            completed: event.completed,
            createdAt: event.endedAt,
          }
        },
        async list({ afterSeq }) {
          if ((afterSeq ?? 0) === 0) {
            return {
              items: [
                {
                  id: 'srv-conflict-602',
                  userSeq: 9,
                  clientSessionId: '01950000-0000-7000-8000-000000000602',
                  taskId: 'task-synced-focus',
                  startedAt: '2026-12-09T02:00:00.000Z',
                  endedAt: '2026-12-09T02:10:00.000Z',
                  durationSeconds: 540,
                  completed: true,
                  createdAt: '2026-12-09T02:10:00.000Z',
                },
                {
                  id: 'srv-remote-604',
                  userSeq: 13,
                  clientSessionId: '01950000-0000-7000-8000-000000000604',
                  taskId: null,
                  startedAt: '2026-12-09T04:00:00.000Z',
                  endedAt: '2026-12-09T04:25:00.000Z',
                  durationSeconds: 1500,
                  completed: true,
                  createdAt: '2026-12-09T04:25:00.000Z',
                },
              ],
              nextSeq: 13,
              hasMore: false,
            }
          }
          return { items: [], nextSeq: 13, hasMore: false }
        },
      },
    })

    const scope = { key: Symbol('pure-focus'), isCurrent: () => true }
    const flushRes = await syncService.flushPending(scope)
    assert.equal(flushRes.sent, 3)
    assert.equal((await focusRepo.listPending()).length, 0)

    const pullRes = await syncService.pullRemoteSessions(scope)
    assert.equal(pullRes.pulled, 2)
    assert.equal(await focusRepo.getFocusSyncSeq(), 13)
    assert.deepEqual(deltas, [
      { sent: 3, pulled: 0, detached: false },
      { sent: 0, pulled: 2, detached: false },
    ])

    const allSessions = await focusRepo.listAllAccountSessions()
    assert.equal(allSessions.find((s) => s.clientSessionId === '01950000-0000-7000-8000-000000000602')?.durationSeconds, 540)
    assert.equal(allSessions.find((s) => s.clientSessionId === '01950000-0000-7000-8000-000000000604')?.durationSeconds, 1500)
  } finally {
    sqlite.close()
  }
})

test('Commit 4B: resumePomodoro refuses to run focus phase when activeSession is null', () => {
  assert.ok(runtimeModule)
  const { createPomodoroRuntime, resumePomodoro } = runtimeModule
  const idleFocus = createPomodoroRuntime()
  assert.equal(idleFocus.phase, 'focus')
  assert.equal(idleFocus.activeSession, null)
  assert.equal(idleFocus.runStartedAtMs, null)

  const afterResume = resumePomodoro(idleFocus, 1_700_000_000_000)
  assert.equal(afterResume.runStartedAtMs, null)
  assert.deepEqual(afterResume, idleFocus)
})
