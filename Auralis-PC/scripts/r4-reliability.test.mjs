import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  createStableMutation,
  isOfflineTransportFailure,
} from '../src/services/offlineWritePolicy.ts'
import {
  classifyClientError,
  SafeClientError,
} from '../src/services/clientErrorPolicy.ts'
import { e2ee } from '../src/api/e2ee.ts'
import { streamWithAccessTokenRefresh } from '../src/api/authenticatedSse.ts'
import { toApiProblem } from '../src/api/httpError.ts'

test('queues only transport failures and never mistakes a 5xx write response for offline state', () => {
  assert.equal(isOfflineTransportFailure({ status: 503 }), false)
  assert.equal(isOfflineTransportFailure({ status: 409 }), false)
  assert.equal(isOfflineTransportFailure({ status: 0 }), true)
  assert.equal(isOfflineTransportFailure(new TypeError('network unavailable')), true)
  assert.equal(toApiProblem({ request: {} }).status, 0)
})

test('keeps the resource and client mutation identities stable across an outbox retry', () => {
  const first = createStableMutation({
    resourceType: 'SUBJECT',
    resourceId: '0198b05b-4bde-7000-8000-000000000001',
    mutationType: 'CREATE',
    baseVersion: 0,
    clientMutationId: '0198b05b-4bde-7000-8000-000000000002',
    payload: { name: 'Algorithms' },
  })

  const retry = createStableMutation(first)
  assert.deepEqual(retry, first)
  assert.notEqual(retry.payload, first.payload)
})

test('refreshes once and retries an SSE request with the same logical stream', async () => {
  const tokens = []
  let refreshes = 0
  const open = async function* (token) {
    tokens.push(token)
    if (tokens.length === 1) throw { status: 401 }
    yield 'connected'
  }

  const received = []
  for await (const event of streamWithAccessTokenRefresh('expired', open, async () => {
    refreshes += 1
    return 'fresh'
  })) received.push(event)

  assert.deepEqual(tokens, ['expired', 'fresh'])
  assert.equal(refreshes, 1)
  assert.deepEqual(received, ['connected'])
})

test('keeps BYOK credentials out of browser request headers and browser storage', async () => {
  const [requestSource, profileSource, accountSecuritySource] = await Promise.all([
    readFile(new URL('../src/api/request.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/Profile/components/ProfileAccountSecurityCard.vue', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(requestSource, /X-User-(Api-Key|Base-Url)|auralis_custom_api_key/i)
  assert.match(profileSource, /\bgetAiSettings\b/)
  assert.match(profileSource, /\bupdateAiSettings\b/)
  assert.match(profileSource, /const loadAiSettings = async \(\) => \{[\s\S]*?await getAiSettings\(\)/)
  assert.match(profileSource, /const handleSaveAiSettings = async \(\) => \{[\s\S]*?await updateAiSettings\(\{/)
  assert.match(profileSource, /apiKey:\s*key \|\| undefined/)
  assert.match(profileSource, /customApiKey\.value = ''/)
  assert.doesNotMatch(profileSource, /auralis_custom_(api_key|base_url)/i)
  const aiGroup = profileSource.match(/<section[^>]+aria-labelledby="profile-ai-title"[^>]*>([\s\S]*?)<\/section>/)?.[1]
  assert.ok(aiGroup, 'Profile must render a dedicated AI settings group')
  assert.match(aiGroup, /@click="handleToggle\(autoOverviewSetting\)"/)
  assert.match(aiGroup, /t\(profileMessages\.aiUsage\)/)
  assert.match(aiGroup, /t\(profileMessages\.modelsAndServices\)/)
  assert.match(aiGroup, /@click="handleSaveAiSettings"/)
  assert.equal([...`${profileSource}\n${accountSecuritySource}`.matchAll(/class="danger-zone"/g)].length, 1)
})

test('persists stable clientRequestId and submissionId without automatic offline chargeable replay', async () => {
  const source = await readFile(new URL('../src/store/useChatStore.ts', import.meta.url), 'utf8')

  assert.match(source, /clientRequestId:\s*uuidv7\(\)/)
  assert.match(source, /(?:message\.)?submissionId\s*=\s*uuidv7\(\)/)
  assert.match(source, /requestId:\s*message\.clientRequestId/)
  // Protocol 1: offline turns must not automatically replay chargeable requests
  assert.doesNotMatch(source, /window\.addEventListener\('online'/)
  assert.doesNotMatch(source, /recoverOfflineSessions/)
})

test('streamWithAccessTokenRefresh rejects immediately with AbortError when signal aborts during refresh wait', async () => {
  const controller = new AbortController()
  let refreshStartedResolve
  const refreshStarted = new Promise((resolve) => { refreshStartedResolve = resolve })

  const open = async function* () {
    throw { status: 401 }
  }
  const hangingRefresh = () => {
    refreshStartedResolve()
    return new Promise(() => {
      // Never settles to prove signal abort breaks the wait immediately.
    })
  }

  const iterator = streamWithAccessTokenRefresh('expired-token', open, hangingRefresh, controller.signal)[Symbol.asyncIterator]()
  const nextPromise = iterator.next()
  await refreshStarted
  controller.abort()

  await assert.rejects(
    () => Promise.race([
      nextPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('SSE_ABORT_TIMED_OUT')), 300)),
    ]),
    (err) => err?.name === 'AbortError',
  )
})

test('classifyClientError distinguishes 401 AUTH_REQUIRED from 403 PERMISSION_DENIED and preserves SafeClientError retryAfterSeconds', () => {
  const unauth = classifyClientError({ status: 401 }, 'CHAT')
  assert.equal(unauth.code, 'AUTH_REQUIRED')
  assert.equal(unauth.retryable, false)

  const forbidden = classifyClientError({ status: 403 }, 'CHAT')
  assert.equal(forbidden.code, 'PERMISSION_DENIED')
  assert.equal(forbidden.retryable, false)
  assert.equal(forbidden.message, '无权执行此操作')

  const rateLimited = new SafeClientError({
    code: 'RATE_LIMITED',
    message: '请求过于频繁，请稍后重试',
    detail: '429',
    offline: false,
    retryable: true,
    retryAfterSeconds: 45,
    resetAt: '2026-12-12T12:00:00Z',
  })
  const remapped = classifyClientError(rateLimited, 'AI_STREAM')
  assert.equal(remapped.retryAfterSeconds, 45)
  assert.equal(remapped.resetAt, '2026-12-12T12:00:00Z')
})

test('e2ee.initialize returns true when concurrent key generation reports false but key now exists', async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let hasKeyChecks = 0
  let generateCalls = 0
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (cmd) => {
          if (cmd === 'crypto_has_master_key') {
            hasKeyChecks += 1
            return hasKeyChecks >= 2
          }
          if (cmd === 'crypto_generate_master_key') {
            generateCalls += 1
            return false
          }
          throw new Error(`Unexpected invoke: ${cmd}`)
        },
      },
    },
  })
  try {
    const initialized = await e2ee.initialize()
    assert.equal(initialized, true)
    assert.equal(generateCalls, 1)
    assert.equal(hasKeyChecks, 2)
  } finally {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
  }
})
