import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import axios from 'axios';
import { createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs';

let activeRequestAdapter = async (config) => ({
  data: {},
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
});
axios.defaults.adapter = (config) => activeRequestAdapter(config);

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function axiosResponse(config, data = {}) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function axiosUnauthorized(config, data = {}) {
  return new axios.AxiosError('adapter returned 401', axios.AxiosError.ERR_BAD_REQUEST, config, undefined, {
    status: 401, data, headers: {}, config,
  });
}

function requestAuthorization(config) {
  return typeof config.headers?.get === 'function'
    ? config.headers.get('Authorization')
    : config.headers?.Authorization;
}

function requestPayload(config) {
  return typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
}

async function waitForSignal(promise, label, timeoutMs = 300) {
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const signaled = promise.then(() => true);
  const result = await Promise.race([signaled, timedOut]);
  clearTimeout(timer);
  assert.equal(result, true, `Timed out waiting for ${label}`);
}

const srcRootUrl = new URL('../src/', import.meta.url).href;
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const parentUrl = context.parentURL;
    if (parentUrl && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      return nextResolve(new URL(specifier + '.ts', parentUrl).href, context);
    }
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url);

const { useSyncApi } = await import('../src/api/useSyncApi.ts');
const { default: request } = await import('../src/api/request.ts');

test('pullChanges uses an empty cursor for first pull and normalizes reset response', async () => {
  const originalGet = request.get;
  const calls = [];
  try {
    request.get = async (url, config) => {
      calls.push({ url, config });
      return {
        changes: [{
          cursor: 'c-1',
          resourceType: 'TASK',
          resourceId: 'task-1',
          mutationType: 'DELETE',
          version: 3,
          deletedAt: '2026-08-20T00:00:00Z',
          payload: null,
          createdAt: '2026-08-20T00:00:00Z',
        }],
        nextCursor: 'c-1',
        hasMore: false,
        resetRequired: true,
      };
    };

    const response = await useSyncApi.pullChanges({ limit: 100 });
    assert.deepEqual(calls[0], { url: '/api/sync/pull', config: { params: { limit: 100 } } });
    assert.equal(response.resetRequired, true);
    assert.equal(response.changes[0].deletedAt, '2026-08-20T00:00:00Z');
  } finally {
    request.get = originalGet;
  }
});

test('pushChanges sends only the server mutation DTO and preserves partial decisions', async () => {
  const originalPost = request.post;
  const calls = [];
  try {
    request.post = async (url, data) => {
      calls.push({ url, data });
      return {
        results: [
          { clientMutationId: 'm-applied', decision: 'APPLIED', resourceType: 'TASK', resourceId: 'task-1' },
          { clientMutationId: 'm-conflict', decision: 'CONFLICT', resourceType: 'TASK', resourceId: 'task-2', code: 'RESOURCE_VERSION_CONFLICT' },
        ],
        serverCursor: 'c-2',
      };
    };

    const response = await useSyncApi.pushChanges({
    serverDeviceId: 'device-1',
      mutations: [
        {
          clientMutationId: 'm-applied', userId: 'user-a', resourceType: 'TASK', resourceId: 'task-1',
          mutationType: 'UPDATE', baseVersion: 2, payload: { title: 'Done' }, createdAt: 'now', status: 'pending',
        },
        {
          clientMutationId: 'm-conflict', userId: 'user-a', resourceType: 'TASK', resourceId: 'task-2',
          mutationType: 'UPDATE', baseVersion: 1, payload: { title: 'Conflict' }, createdAt: 'now', status: 'pending',
        },
      ],
    });

    assert.equal(calls[0].url, '/api/sync/push');
    assert.deepEqual(calls[0].data, {
      serverDeviceId: 'device-1',
      mutations: [
        { clientMutationId: 'm-applied', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 2, payload: { title: 'Done' } },
        { clientMutationId: 'm-conflict', resourceType: 'TASK', resourceId: 'task-2', mutationType: 'UPDATE', baseVersion: 1, payload: { title: 'Conflict' } },
      ],
    });
    assert.equal(response.results[0].decision, 'APPLIED');
    assert.equal(response.results[1].decision, 'CONFLICT');
    assert.equal(response.serverCursor, 'c-2');
  } finally {
    request.post = originalPost;
  }
});

test('snapshot aggregates paginated resource streams and anchors snapshotCursor from page 1', async () => {
  const originalGet = request.get;
  const pageRequests = [];
  try {
    request.get = async (url, config) => {
      assert.equal(url, '/api/sync/snapshot/pages');
      const { resourceType, cursor } = config.params;
      pageRequests.push({ resourceType, cursor: cursor ?? null });
      if (resourceType === 'SUBJECT' && !cursor) {
        return {
          latestCursor: 'snapshot-anchor-1',
          resourceType: 'SUBJECT',
          items: [{ id: 'subject-1', deletedAt: '2026-08-20T00:00:00Z' }],
          nextCursor: 'sub-page-2',
          hasMore: true,
        };
      }
      if (resourceType === 'SUBJECT' && cursor === 'sub-page-2') {
        return {
          latestCursor: 'snapshot-later-99',
          resourceType: 'SUBJECT',
          items: [{ id: 'subject-2', deletedAt: null }],
          nextCursor: null,
          hasMore: false,
        };
      }
      return {
        latestCursor: 'snapshot-later-99',
        resourceType,
        items: [],
        nextCursor: null,
        hasMore: false,
      };
    };
    const snapshot = await useSyncApi.getSnapshot();
    assert.equal(snapshot.snapshotCursor, 'snapshot-anchor-1',
      'snapshotCursor must remain anchored to the first page latestCursor while paging');
    assert.equal(snapshot.subjects.length, 2);
    assert.equal(snapshot.subjects[0].deletedAt, '2026-08-20T00:00:00Z');
    assert.equal(snapshot.subjects[1].id, 'subject-2');
    assert.deepEqual(snapshot.tasks, []);
    assert.deepEqual(snapshot.notes, []);
    assert.ok(pageRequests.some((entry) => entry.resourceType === 'SUBJECT' && entry.cursor === 'sub-page-2'));
    assert.ok(pageRequests.some((entry) => entry.resourceType === 'NOTE'));
  } finally {
    request.get = originalGet;
  }
});

test('core sync refresh for B does not join A refresh, and stale A success cannot replace B tokens', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const setSession = (id, accessToken, refreshToken) => {
    authStore.user = { id, email: `${id}@example.com` };
    authStore.tokens = { accessToken, refreshToken };
    authStore.sessionId = `session-${id}`;
    authStore.serverDeviceId = `device-${id}`;
    authStore.authStatus = 'authenticated';
  };
  const scopeFor = (sessionId) => ({
    key: Symbol(sessionId),
    isCurrent: () => authStore.sessionId === sessionId,
  });
  const startedRefreshA = createDeferred();
  const startedRefreshB = createDeferred();
  const releaseRefreshA = createDeferred();
  const releaseRefreshB = createDeferred();
  const calls = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    const authorization = requestAuthorization(config);
    calls.push({ url, authorization, payload: requestPayload(config) });
    if (url === '/api/auth/refresh') {
      const refreshToken = requestPayload(config)?.refreshToken;
      if (refreshToken === 'refresh-a') {
        startedRefreshA.resolve();
        return releaseRefreshA.promise;
      }
      if (refreshToken === 'refresh-b') {
        startedRefreshB.resolve();
        return releaseRefreshB.promise;
      }
      assert.fail(`Unexpected refresh token: ${refreshToken}`);
    }
    if (url === '/api/sync/push') {
      if (authorization === 'Bearer token-b2') return axiosResponse(config, { results: [], serverCursor: 'b-cursor' });
      return Promise.reject(axiosUnauthorized(config));
    }
    return axiosResponse(config);
  };

  try {
    setSession('user-a', 'token-a', 'refresh-a');
    const scopeA = scopeFor('session-user-a');
    const requestA = useSyncApi.pushChanges({ serverDeviceId: 'device-user-a', mutations: [] }, scopeA);
    await waitForSignal(startedRefreshA.promise, 'A refresh dispatch');

    setSession('user-b', 'token-b', 'refresh-b');
    const scopeB = scopeFor('session-user-b');
    const requestB = useSyncApi.pushChanges({ serverDeviceId: 'device-user-b', mutations: [] }, scopeB);
    await waitForSignal(startedRefreshB.promise, 'B refresh dispatch while A refresh is pending');

    releaseRefreshB.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-b2', refreshToken: 'refresh-b2' },
      sessionId: 'session-b2',
    }));
    await requestB;
    assert.equal(authStore.token, 'token-b2');

    releaseRefreshA.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-a2', refreshToken: 'refresh-a2' },
      sessionId: 'session-a2',
    }));
    await assert.rejects(requestA, /SYNC_SCOPE_CHANGED/);
    assert.equal(authStore.sessionId, 'session-user-b');
    assert.equal(authStore.token, 'token-b2');
    assert.equal(authStore.refreshToken, 'refresh-b2');
    assert.deepEqual(calls.filter((call) => call.url === '/api/sync/push').map((call) => call.authorization), [
      'Bearer token-a',
      'Bearer token-b',
      'Bearer token-b2',
    ]);
  } finally {
    releaseRefreshA.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-a2', refreshToken: 'refresh-a2' },
      sessionId: 'session-a2',
    }));
    releaseRefreshB.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-b2', refreshToken: 'refresh-b2' },
      sessionId: 'session-b2',
    }));
    activeRequestAdapter = originalAdapter;
  }
});

test('core sync requests in the same session share refresh and retry with the rotated access token', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.user = { id: 'user-same-scope-refresh', email: 'same-scope@example.com' };
  authStore.tokens = { accessToken: 'token-same-scope', refreshToken: 'refresh-same-scope' };
  authStore.sessionId = 'session-same-scope-refresh';
  authStore.serverDeviceId = 'device-same-scope-refresh';
  authStore.authStatus = 'authenticated';
  const scope = { key: Symbol('same-scope-refresh'), isCurrent: () => authStore.sessionId === 'session-same-scope-refresh' };
  const refreshStarted = createDeferred();
  const releaseRefresh = createDeferred();
  const twoInitialPushes = createDeferred();
  let refreshCalls = 0;
  let initialPushCalls = 0;
  const retriedAuthorization = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    if (config.url === '/api/auth/refresh') {
      refreshCalls += 1;
      refreshStarted.resolve();
      return releaseRefresh.promise;
    }
    if (config.url === '/api/sync/push') {
      const authorization = requestAuthorization(config);
      if (authorization === 'Bearer token-same-scope-v2') {
        retriedAuthorization.push(authorization);
        return axiosResponse(config, { results: [], serverCursor: 'same-scope-cursor' });
      }
      initialPushCalls += 1;
      if (initialPushCalls === 2) twoInitialPushes.resolve();
      return Promise.reject(axiosUnauthorized(config));
    }
    return axiosResponse(config);
  };

  try {
    const first = useSyncApi.pushChanges({ serverDeviceId: 'device-same-scope-refresh', mutations: [] }, scope);
    await waitForSignal(refreshStarted.promise, 'same-session refresh dispatch');
    const second = useSyncApi.pushChanges({ serverDeviceId: 'device-same-scope-refresh', mutations: [] }, scope);
    await waitForSignal(twoInitialPushes.promise, 'both same-session requests to receive 401');
    await new Promise((resolve) => setImmediate(resolve));
    releaseRefresh.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-same-scope-v2', refreshToken: 'refresh-same-scope-v2' },
      sessionId: 'session-same-scope-v2',
    }));
    await Promise.all([first, second]);

    assert.equal(refreshCalls, 1, 'same scope requests must share one refresh promise');
    assert.deepEqual(retriedAuthorization, ['Bearer token-same-scope-v2', 'Bearer token-same-scope-v2']);
    assert.equal(authStore.token, 'token-same-scope-v2');
    assert.equal(authStore.refreshToken, 'refresh-same-scope-v2');
  } finally {
    releaseRefresh.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-same-scope-v2', refreshToken: 'refresh-same-scope-v2' },
      sessionId: 'session-same-scope-v2',
    }));
    activeRequestAdapter = originalAdapter;
  }
});

test('stale core sync refresh failure cannot clear the newly authenticated account', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const setSession = (id, accessToken, refreshToken) => {
    authStore.user = { id, email: `${id}@example.com` };
    authStore.tokens = { accessToken, refreshToken };
    authStore.sessionId = `session-${id}`;
    authStore.serverDeviceId = `device-${id}`;
    authStore.authStatus = 'authenticated';
  };
  const startedRefresh = createDeferred();
  const releaseRefresh = createDeferred();
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    if (config.url === '/api/auth/refresh') {
      startedRefresh.resolve();
      return releaseRefresh.promise;
    }
    if (config.url === '/api/sync/push') return Promise.reject(axiosUnauthorized(config));
    return axiosResponse(config);
  };

  try {
    setSession('user-a-failure', 'token-a', 'refresh-a');
    const scopeA = { key: Symbol('stale-refresh-failure'), isCurrent: () => authStore.sessionId === 'session-user-a-failure' };
    const pending = useSyncApi.pushChanges({ serverDeviceId: 'device-user-a-failure', mutations: [] }, scopeA);
    await waitForSignal(startedRefresh.promise, 'A failing refresh dispatch');

    setSession('user-b-after-failure', 'token-b', 'refresh-b');
    releaseRefresh.reject(new Error('REFRESH_A_FAILED'));
    await assert.rejects(pending, /SYNC_SCOPE_CHANGED/);
    assert.equal(authStore.sessionId, 'session-user-b-after-failure');
    assert.equal(authStore.token, 'token-b');
    assert.equal(authStore.refreshToken, 'refresh-b');
    assert.equal(authStore.requiresReauthentication, false);
  } finally {
    releaseRefresh.reject(new Error('REFRESH_A_FAILED'));
    activeRequestAdapter = originalAdapter;
  }
});

test('stale core sync scope is rejected by the request interceptor before authorization or dispatch', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.user = { id: 'user-current', email: 'current@example.com' };
  authStore.tokens = { accessToken: 'token-current', refreshToken: 'refresh-current' };
  authStore.sessionId = 'session-current';
  authStore.serverDeviceId = 'device-current';
  authStore.authStatus = 'authenticated';
  let dispatches = 0;
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    dispatches += 1;
    return axiosResponse(config, { changes: [], nextCursor: null, hasMore: false, resetRequired: false });
  };

  try {
    const staleScope = { key: Symbol('already-stale'), isCurrent: () => false };
    await assert.rejects(useSyncApi.pullChanges({ limit: 1 }, staleScope), /SYNC_SCOPE_CHANGED/);
    assert.equal(dispatches, 0);
  } finally {
    activeRequestAdapter = originalAdapter;
  }
});

test('sync API rejects a resource outside the current server contract', async () => {
  const originalPost = request.post;
  try {
    request.post = async () => ({ results: [], serverCursor: null });
    await assert.rejects(
      useSyncApi.pushChanges({
        serverDeviceId: 'device-1',
        mutations: [{
          clientMutationId: 'bad', userId: 'user-a', resourceType: 'ASSET', resourceId: 'asset-1',
          mutationType: 'CREATE', baseVersion: 0, payload: {}, createdAt: 'now', status: 'pending',
        }],
      }),
      /Unsupported sync resourceType/,
    );
  } finally {
    request.post = originalPost;
  }
});

test('realtime sync signals request background synchronization', () => {
  const source = fs.readFileSync(new URL('../src/services/realtimeController.ts', import.meta.url), 'utf8');
  assert.match(source, /syncStore\.requestBackgroundSync\('realtime'\)/);
  assert.doesNotMatch(source, /await syncStore\.triggerSync\(\)/);
  assert.doesNotMatch(source, /pullChanges\(\{ reason: 'realtime' \}\)/);
});

test('sync cycle reruns when a mutation is queued during an active cycle', () => {
  const source = fs.readFileSync(new URL('../../packages/local-core/src/syncCoordinator.ts', import.meta.url), 'utf8');
  assert.match(source, /this\.syncRequested\s*=\s*true/);
  assert.match(source, /while\s*\(\(this\.syncRequested\s*\|\|\s*this\.dirtyChannels\.size\s*>\s*0\)\s*&&\s*this\.options\.isOnline\(\)/);
});

test('automatic sync pauses queued work, manual sync can drain it, and re-enabling resumes pending writes', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { nextTick } = await import('vue');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore, SyncOfflineError } = await import('../src/store/useSyncStore.ts');
  const { setAutoSyncEnabled } = await import('../src/services/desktopPreferences.ts');
  const { getLocalRepository } = await import('../src/services/localDb.ts');
  const pinia = createPinia();
  setActivePinia(pinia);
  const userId = 'sync-preference-user';
  const deviceId = 'sync-preference-device';
  const authStore = useAuthStore();
  authStore.setSession({
    user: { id: userId, email: 'sync-preference@example.test' },
    tokens: { accessToken: 'test-token', refreshToken: 'test-refresh' },
    sessionId: 'sync-preference-session', serverDeviceId: deviceId,
  });
  const repository = await getLocalRepository(userId, deviceId);
  const syncStore = useSyncStore();
  const pendingIds = async () => (await repository.listUnresolved()).map(mutation => mutation.clientMutationId);
  const write = async (id) => {
    const task = { id, title: id, version: 1 };
    await repository.upsert('TASK', id, task, { version: task.version });
    await repository.enqueueMutation({ clientMutationId: id, resourceType: 'TASK', resourceId: id,
      mutationType: 'UPDATE', baseVersion: task.version, payload: task });
  };
  await repository.saveCursor('preference-cursor');
  const uploaded = [];
  let pulls = 0;
  t.mock.method(useSyncApi, 'pushChanges', async ({ mutations }) => {
    uploaded.push(...mutations.map(mutation => mutation.clientMutationId));
    return { results: mutations.map(mutation => ({ clientMutationId: mutation.clientMutationId,
      resourceType: 'TASK', resourceId: mutation.resourceId, mutationType: mutation.mutationType, decision: 'APPLIED',
      current: { ...mutation.payload, version: 2 } })) };
  });
  t.mock.method(useSyncApi, 'pullChanges', async () => {
    pulls += 1;
    return { changes: [], nextCursor: 'preference-cursor', hasMore: false, resetRequired: false };
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await write('manual');
    syncStore.requestBackgroundSync('startup');
    setAutoSyncEnabled(false);
    syncStore.requestBackgroundSync('write');
    syncStore.requestBackgroundSync('online');
    syncStore.requestBackgroundSync('realtime');
    t.mock.timers.tick(500);
    await syncStore.flushBackground();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(uploaded, []);
    assert.equal(pulls, 0);
    assert.equal((await repository.read('TASK', 'manual')).value.title, 'manual');
    assert.deepEqual(await pendingIds(), ['manual']);

    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
    try {
      await assert.rejects(syncStore.flushNow(), SyncOfflineError);
      assert.deepEqual(await pendingIds(), ['manual']);
    } finally {
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      else delete globalThis.navigator;
    }
    await syncStore.flushNow();
    assert.deepEqual(uploaded, ['manual']);
    assert.deepEqual(await pendingIds(), []);

    await write('automatic');
    setAutoSyncEnabled(true);
    await nextTick();
    t.mock.timers.tick(500);
    for (let attempt = 0; attempt < 50 && (pulls < 2 || syncStore.isSyncing); attempt += 1) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(uploaded, ['manual', 'automatic']);
    assert.deepEqual(await pendingIds(), []);
    assert.equal(pulls, 2);
  } finally {
    setAutoSyncEnabled(true);
    disposePinia(pinia);
  }
});

test('Pinia sync store delegates transport and projection reconciliation to the shared cycle', () => {
  const source = fs.readFileSync(new URL('../src/store/useSyncStore.ts', import.meta.url), 'utf8');
  assert.match(source, /new SyncCoordinator\(/);
  assert.match(source, /runSyncCycle\(/);
  assert.doesNotMatch(source, /async function applyPushResult/);
  assert.doesNotMatch(source, /async function pullLoop/);
});

test('background scheduler coalesces several requests into one delayed cycle', async () => {
  const { createSyncScheduler } = await import('../src/services/localCore.ts');
  let calls = 0;
  const scheduler = createSyncScheduler({ delayMs: 1, run: async () => { calls += 1; } });
  scheduler.request();
  scheduler.request();
  scheduler.request();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1);
  scheduler.dispose();
});

test('sync cycle settles only its claimed mutation and preserves later pending work', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const settlements = [];
  const repository = {
    resource: { syncStatus: 'pending' },
    async claimPending() {
      return [{ clientMutationId: 'm-1', userId: 'user-a', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 1, payload: { title: 'first' }, createdAt: '2026-09-04T00:00:00.000Z', status: 'inflight' }];
    },
    async settleMutation(input) { settlements.push(input); return true; },
    async releaseInflight() { assert.fail('successful push must not release the claimed mutation'); },
    async getSyncState() { return { cursor: 'c-1', resetRequired: false, schemaVersion: 6 }; },
    async saveCursor() {},
    async listUnresolved() { return [{ clientMutationId: 'm-2', resourceType: 'TASK', resourceId: 'task-1', status: 'pending' }]; },
    async read() { return { id: 'task-1', resourceType: 'TASK', userId: 'user-a', version: 1, deletedAt: null, syncStatus: 'pending', value: { title: 'second' } }; },
    async upsert() { assert.fail('the older server response must not overwrite the later local projection'); },
    async replaceSnapshotPreservingPending() { assert.fail('pull did not request a snapshot'); },
  };
  const api = {
    async pushChanges({ mutations }) {
      assert.deepEqual(mutations.map((mutation) => mutation.clientMutationId), ['m-1']);
      return { results: [
        { clientMutationId: 'unclaimed', decision: 'APPLIED', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE' },
        { clientMutationId: 'm-1', decision: 'APPLIED', resourceType: 'TASK', resourceId: 'task-2', mutationType: 'UPDATE' },
        { clientMutationId: 'm-1', decision: 'APPLIED', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'DELETE' },
        { clientMutationId: 'm-1', decision: 'APPLIED', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', current: { id: 'task-1', title: 'first', version: 2 } },
      ], serverCursor: 'c-2' };
    },
    async pullChanges() { return { changes: [], nextCursor: 'c-2', hasMore: false, resetRequired: false }; },
    async getSnapshot() { assert.fail('pull did not require a snapshot'); },
  };

  await runSyncCycle({ repository, api, serverDeviceId: 'device-1' });
  assert.deepEqual(settlements.map((item) => item.clientMutationId), ['m-1']);
  assert.equal(repository.resource.syncStatus, 'pending');
});

test('a new local sync scope bootstraps from a snapshot without losing unresolved writes', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('user-a', 'new-device', { sql });
    const otherScope = new LocalRepository('user-b', 'existing-device', { sql });

    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-local',
      value: { id: 'task-local', title: 'Offline edit', status: 'TODO' },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mutation-local',
        resourceType: 'TASK',
        resourceId: 'task-local',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: 'task-local', title: 'Offline edit', status: 'TODO' },
      },
    });
    await otherScope.saveCursor('other-scope-cursor', false);
    await otherScope.upsert('TASK', 'other-task', { id: 'other-task', title: 'Other user' }, {
      version: 1,
      deletedAt: null,
      syncStatus: 'synced',
    });

    let pullCalls = 0;
    let snapshotCalls = 0;
    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'new-device',
      api: {
        async pushChanges({ mutations }) {
          assert.deepEqual(mutations.map((item) => item.clientMutationId), ['mutation-local']);
          return { results: [{ clientMutationId: 'mutation-local', decision: 'PROCESSING' }], serverCursor: null };
        },
        async pullChanges() {
          pullCalls += 1;
          return {
            changes: [{ cursor: 'c-80', resourceType: 'TASK', resourceId: 'recent-task', mutationType: 'CREATE', version: 1, payload: { id: 'recent-task', title: 'Recent' } }],
            nextCursor: 'c-80',
            hasMore: false,
            resetRequired: false,
          };
        },
        async getSnapshot() {
          snapshotCalls += 1;
          return {
            snapshotCursor: 'snapshot-c-80',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [
              { id: 'old-task', title: 'Changed before changelog retention', version: 3, deletedAt: null },
              { id: 'recent-task', title: 'Recent', version: 1, deletedAt: null },
              { id: 'task-local', title: 'Server copy', status: 'TODO', version: 1, deletedAt: null },
            ],
            notes: [],
          };
        },
      },
    });

    assert.equal(snapshotCalls, 1);
    assert.equal(pullCalls, 0);
    assert.deepEqual([...result.changedResourceTypes].sort(), [
      'KNOWLEDGE_BLOCK',
      'NOTE',
      'SOURCE',
      'SUBJECT',
      'TASK',
    ]);
    const state = await repository.getSyncState();
    assert.deepEqual({ cursor: state.cursor, resetRequired: state.resetRequired }, {
      cursor: 'snapshot-c-80',
      resetRequired: false,
    });
    assert.equal((await repository.read('TASK', 'old-task'))?.value.title, 'Changed before changelog retention');
    assert.equal((await repository.read('TASK', 'recent-task'))?.value.title, 'Recent');
    assert.equal((await repository.read('TASK', 'task-local'))?.value.title, 'Offline edit');
    assert.deepEqual((await repository.listUnresolved()).map((item) => item.clientMutationId), ['mutation-local']);
    assert.deepEqual(await otherScope.getSyncState().then(({ cursor, resetRequired }) => ({ cursor, resetRequired })), {
      cursor: 'other-scope-cursor',
      resetRequired: false,
    });
    assert.equal((await otherScope.read('TASK', 'other-task'))?.value.title, 'Other user');
  } finally {
    sql.close();
  }
});

test('pull writes only the last cursor record for a resource', async () => {
  const { applyPullPage } = await import('../src/services/syncCycle.ts');
  const writes = [];
  const records = new Map();
  const repository = {
    async listUnresolved() { return []; },
    async read(resourceType, resourceId) { return records.get(`${resourceType}:${resourceId}`) ?? null; },
    async upsert(resourceType, resourceId, value, options) {
      writes.push({ resourceType, resourceId, value, options });
      records.set(`${resourceType}:${resourceId}`, { value, ...options });
    },
    async upsertFromSync(resourceType, resourceId, value, options) {
      writes.push({ resourceType, resourceId, value, options });
      records.set(`${resourceType}:${resourceId}`, { value, ...options });
      return true;
    },
  };

  await applyPullPage(repository, [
    { cursor: 'c-10', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', version: 2, payload: { id: 'task-1', title: 'old', version: 2 } },
    { cursor: 'c-11', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', version: 3, payload: { id: 'task-1', title: 'latest', version: 3 } },
  ]);

  assert.equal(writes.length, 1);
  assert.equal(records.get('TASK:task-1').value.title, 'latest');
  assert.equal(records.get('TASK:task-1').version, 3);
});

test('pull cannot overwrite a local mutation created after its unresolved snapshot', async () => {
  const { applyPullPage } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  try {
    const backing = new LocalRepository('user-a', 'device-pull-race', { sql });
    await backing.upsert('TASK', 'task-1', { id: 'task-1', status: 'TODO', title: 'Remote v4' }, { version: 4, syncStatus: 'synced' });
    let injectedLocalMutation = false;
    const repository = {
      async listUnresolved(resourceType) {
        const initial = await backing.listUnresolved(resourceType);
        if (!injectedLocalMutation) {
          injectedLocalMutation = true;
          await backing.commitMutation({
            resourceType: 'TASK', resourceId: 'task-1', value: { id: 'task-1', status: 'DONE', title: 'Auto complete' },
            version: 4, deletedAt: null,
            mutation: { clientMutationId: 'automatic-completion', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 4, payload: { status: 'DONE' } },
          });
        }
        return initial;
      },
      read: backing.read.bind(backing),
      upsertFromSync: backing.upsertFromSync.bind(backing),
    };

    const changed = await applyPullPage(repository, [
      { cursor: 'c-5', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', version: 5, payload: { id: 'task-1', status: 'TODO', title: 'Remote v5' } },
    ]);

    assert.equal(changed.has('TASK'), false);
    assert.equal((await backing.read('TASK', 'task-1'))?.value.status, 'DONE');
    assert.equal((await backing.read('TASK', 'task-1'))?.value.title, 'Auto complete');
  } finally {
    sql.close();
  }
});

test('remote tombstone removes a settled projection but not a locally unresolved one', async () => {
  const { applyPullPage } = await import('../src/services/syncCycle.ts');
  const record = { value: { id: 'task-1', title: 'local' }, version: 1, deletedAt: null, syncStatus: 'synced' };
  const repository = {
    unresolved: [],
    async listUnresolved() { return this.unresolved; },
    async read() { return record; },
    async upsert(_resourceType, _resourceId, value, options) { Object.assign(record, { value, ...options }); },
    async upsertFromSync(_resourceType, _resourceId, value, options) {
      if (this.unresolved.some((mutation) => mutation.resourceType === _resourceType && mutation.resourceId === _resourceId)) return false;
      Object.assign(record, { value, ...options });
      return true;
    },
  };
  const tombstone = [{ cursor: 'c-4', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'DELETE', version: 4, deletedAt: '2026-09-04T10:00:00Z', payload: null }];

  await applyPullPage(repository, tombstone);
  assert.equal(record.deletedAt, '2026-09-04T10:00:00Z');
  repository.unresolved = [{ resourceType: 'TASK', resourceId: 'task-1', status: 'pending' }];
  record.deletedAt = null;
  await applyPullPage(repository, tombstone);
  assert.equal(record.deletedAt, null);
});

test('sync cycle releases a claimed mutation when its push response completes after scope invalidation', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const mutation = {
    clientMutationId: 'mutation-scope-push',
    userId: 'user-scope-push',
    resourceType: 'SUBJECT',
    resourceId: 'subject-scope-push',
    mutationType: 'CREATE',
    baseVersion: 0,
    payload: { id: 'subject-scope-push' },
    createdAt: '2026-10-07T00:00:00.000Z',
    status: 'inflight',
  };
  const pushStarted = createDeferred();
  const pushResponse = createDeferred();
  let current = true;
  const settled = [];
  const released = [];
  const repository = {
    async claimPending() { return [mutation]; },
    async settleMutation(value) { settled.push(value); },
    async releaseInflight(values) { released.push(...values); },
    async listUnresolved() { return []; },
    async read() { return null; },
    async upsert() {},
    async upsertFromSync() { return false; },
    async replaceSnapshotPreservingPending() {},
    async getSyncState() { return { cursor: null, resetRequired: false, schemaVersion: 6 }; },
    async saveCursor() {},
  };
  const api = {
    async pushChanges() {
      pushStarted.resolve();
      return pushResponse.promise;
    },
    async pullChanges() { return { changes: [], nextCursor: null, hasMore: false, resetRequired: false }; },
    async getSnapshot() { return { snapshotCursor: 'stale-snapshot', subjects: [], sources: [], knowledgeBlocks: [], tasks: [] }; },
  };

  const pending = runSyncCycle({ repository, api, serverDeviceId: 'device-scope-push', isCurrent: () => current });
  await pushStarted.promise;
  current = false;
  pushResponse.resolve({ results: [{
    clientMutationId: mutation.clientMutationId,
    decision: 'APPLIED',
    resourceType: 'SUBJECT',
    resourceId: mutation.resourceId,
    current: { id: mutation.resourceId, version: 1 },
  }], serverCursor: 'stale-push-cursor' });

  await assert.rejects(pending, /SYNC_SCOPE_CHANGED/);
  assert.deepEqual(settled, []);
  assert.deepEqual(released, [], 'the unconfirmed ordinary request remains frozen for its original scope');
});

test('sync cycle does not apply or save a snapshot that returns after scope invalidation', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const snapshotStarted = createDeferred();
  const snapshotResponse = createDeferred();
  let current = true;
  const writes = [];
  const repository = {
    async claimPending() { return []; },
    async releaseInflight() {},
    async getSyncState() { return { cursor: null, resetRequired: false, schemaVersion: 6 }; },
    async replaceSnapshotPreservingPending(values) { writes.push({ type: 'snapshot', values }); },
    async saveCursor(cursor, resetRequired) { writes.push({ type: 'cursor', cursor, resetRequired }); },
  };
  const api = {
    async pushChanges() { assert.fail('there are no pending mutations'); },
    async pullChanges() { assert.fail('a fresh scope must request a snapshot'); },
    async getSnapshot() {
      snapshotStarted.resolve();
      return snapshotResponse.promise;
    },
  };

  const pending = runSyncCycle({ repository, api, serverDeviceId: 'device-scope-snapshot', isCurrent: () => current });
  await snapshotStarted.promise;
  current = false;
  snapshotResponse.resolve({ snapshotCursor: 'stale-snapshot-cursor', subjects: [], sources: [], knowledgeBlocks: [], tasks: [] });

  await assert.rejects(pending, /SYNC_SCOPE_CHANGED/);
  assert.deepEqual(writes, []);
});

test('sync cycle does not apply a pull page or persist its cursor after scope invalidation', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const pullStarted = createDeferred();
  const pullResponse = createDeferred();
  let current = true;
  const writes = [];
  const repository = {
    async claimPending() { return []; },
    async getSyncState() { return { cursor: 'cursor-before', resetRequired: false, schemaVersion: 6 }; },
    async listUnresolved() { return []; },
    async read() { return null; },
    async upsertFromSync(...args) { writes.push({ type: 'resource', args }); return true; },
    async saveCursor(cursor, resetRequired) { writes.push({ type: 'cursor', cursor, resetRequired }); },
  };
  const api = {
    async pushChanges() { assert.fail('there are no pending mutations'); },
    async pullChanges() {
      pullStarted.resolve();
      return pullResponse.promise;
    },
    async getSnapshot() { assert.fail('the response does not require a snapshot'); },
  };

  const pending = runSyncCycle({ repository, api, serverDeviceId: 'device-scope-pull', isCurrent: () => current });
  await pullStarted.promise;
  current = false;
  pullResponse.resolve({
    changes: [{ cursor: 'cursor-after', resourceType: 'TASK', resourceId: 'task-scope-pull', mutationType: 'CREATE', version: 1, payload: { id: 'task-scope-pull' } }],
    nextCursor: 'cursor-after',
    hasMore: false,
    resetRequired: false,
  });

  await assert.rejects(pending, /SYNC_SCOPE_CHANGED/);
  assert.deepEqual(writes, []);
});

test('ordinary and core sync 401s in the same session share one rotating refresh token', async () => {
  const { createPinia } = await import('pinia');
  const { createApp, watch, nextTick } = await import('vue');
  const { createPersistedState } = await import('pinia-plugin-persistedstate');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const initial = {
    user: { id: 'user-shared-refresh', hasAvatar: false },
    tokens: { accessToken: 'token-shared-refresh', refreshToken: 'refresh-shared-refresh' },
    sessionId: 'session-shared-refresh',
    serverDeviceId: 'device-shared-refresh',
  };
  const storage = new Map([['auralis_auth_session', JSON.stringify(initial)]]);
  const openAuthStore = () => {
    const pinia = createPinia().use(createPersistedState({
      storage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    }));
    createApp({}).use(pinia);
    return useAuthStore(pinia);
  };
  const authStore = openAuthStore();
  const generation = authStore.loginGeneration;
  const seenCredentials = [];
  const stop = watch(() => [authStore.token, authStore.serverSessionId], (credentials) => {
    seenCredentials.push(credentials);
  }, { flush: 'sync' });
  const scope = {
    key: Symbol('shared-refresh-scope'),
    isCurrent: () => authStore.sessionId === 'session-shared-refresh',
  };
  const bothInitialRequests = createDeferred();
  const firstRefreshStarted = createDeferred();
  let initialRequestCount = 0;
  let refreshCalls = 0;
  const refreshTokens = [];
  const retriedRequests = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    const authorization = requestAuthorization(config);
    if (url === '/api/ordinary') {
      if (authorization === 'Bearer token-shared-refresh-v2') {
        retriedRequests.push({ url, authorization });
        return axiosResponse(config, { ok: true });
      }
      initialRequestCount += 1;
      if (initialRequestCount === 2) bothInitialRequests.resolve();
      await bothInitialRequests.promise;
      return Promise.reject(axiosUnauthorized(config));
    }
    if (url === '/api/sync/push') {
      if (authorization === 'Bearer token-shared-refresh-v2') {
        retriedRequests.push({ url, authorization });
        return axiosResponse(config, { results: [], serverCursor: null });
      }
      initialRequestCount += 1;
      if (initialRequestCount === 2) bothInitialRequests.resolve();
      await bothInitialRequests.promise;
      return Promise.reject(axiosUnauthorized(config));
    }
    if (url === '/api/auth/refresh') {
      refreshCalls += 1;
      refreshTokens.push(requestPayload(config)?.refreshToken);
      if (refreshCalls > 1) {
        return Promise.reject(axiosUnauthorized(config));
      }
      firstRefreshStarted.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      return axiosResponse(config, {
        user: authStore.user,
        tokens: { accessToken: 'token-shared-refresh-v2', refreshToken: 'refresh-shared-refresh-v2' },
        sessionId: 'session-shared-refresh-next',
        serverDeviceId: 'device-shared-refresh',
      });
    }
    return axiosResponse(config);
  };

  try {
    const ordinary = request.get('/api/ordinary');
    const coreSync = useSyncApi.pushChanges({ serverDeviceId: 'device-shared-refresh', mutations: [] }, scope);
    await waitForSignal(firstRefreshStarted.promise, 'the shared session refresh request');
    const outcomes = await Promise.allSettled([ordinary, coreSync]);

    assert.equal(refreshCalls, 1, 'ordinary Axios and core sync must share one refresh for this session');
    assert.deepEqual(refreshTokens, ['refresh-shared-refresh']);
    assert.deepEqual(outcomes.map((outcome) => outcome.status), ['fulfilled', 'fulfilled']);
    assert.deepEqual(retriedRequests.map((item) => item.authorization), [
      'Bearer token-shared-refresh-v2',
      'Bearer token-shared-refresh-v2',
    ]);
    assert.equal(authStore.token, 'token-shared-refresh-v2');
    assert.equal(authStore.refreshToken, 'refresh-shared-refresh-v2');
    assert.equal(authStore.loginGeneration, generation);
    assert.equal(authStore.sessionId, initial.sessionId);
    assert.deepEqual(seenCredentials, [['token-shared-refresh-v2', 'session-shared-refresh-next']]);
    await nextTick();
    assert.deepEqual(JSON.parse(storage.get('auralis_auth_session')), {
      ...initial,
      tokens: authStore.tokens,
      sessionId: 'session-shared-refresh-next',
    });
    const hydrated = openAuthStore();
    assert.equal(hydrated.token, authStore.token);
    assert.equal(hydrated.serverSessionId, authStore.serverSessionId);
    assert.equal(hydrated.sessionId, authStore.serverSessionId);
    assert.equal(hydrated.authStatus, 'authenticated');
  } finally {
    stop();
    activeRequestAdapter = originalAdapter;
  }
});

test('ordinary requests retain their login generation across account switches and same-account re-login', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useAuthApi } = await import('../src/api/useAuthApi.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const loginA = {
    user: { id: 'ordinary-a', hasAvatar: false },
    tokens: { accessToken: 'token-a', refreshToken: 'refresh-a' },
    sessionId: 'session-a',
    serverDeviceId: 'device-a',
  };
  const loginB = {
    user: { id: 'ordinary-b', hasAvatar: false },
    tokens: { accessToken: 'token-b', refreshToken: 'refresh-b' },
    sessionId: 'session-b',
    serverDeviceId: 'device-b',
  };
  const lateWrite = createDeferred();
  const lateRead = createDeferred();
  const bothStarted = createDeferred();
  const received = new Map();
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = (config) => {
    received.set(config.url, config);
    if (received.size === 2) bothStarted.resolve();
    if (config.url === '/api/auth/me') return lateWrite.promise;
    if (config.url === '/api/ai/settings') return lateRead.promise;
    assert.fail(`Unexpected dispatch: ${config.url}`);
  };

  try {
    authStore.setSession(loginA);
    const writeRejected = assert.rejects(useAuthApi.updateProfile({ baseVersion: 1, displayName: 'A only' }), { code: 'SYNC_SCOPE_CHANGED' });
    const readRejected = assert.rejects(request.get('/api/ai/settings'), { code: 'SYNC_SCOPE_CHANGED' });
    await waitForSignal(bothStarted.promise, 'ordinary A read and write dispatches');
    const beforeDispatchRejected = assert.rejects(request.put('/api/auth/me?queued=true', { baseVersion: 1, displayName: 'A only' }), { code: 'SYNC_SCOPE_CHANGED' });
    queueMicrotask(() => {
      authStore.clearSession();
      authStore.setSession(loginB);
    });
    const beforeInterceptorRejected = assert.rejects(request.get('/api/tasks'), { code: 'SYNC_SCOPE_CHANGED' });
    await Promise.all([beforeDispatchRejected, beforeInterceptorRejected]);

    const writeConfig = received.get('/api/auth/me');
    const readConfig = received.get('/api/ai/settings');
    assert.equal(requestAuthorization(writeConfig), 'Bearer token-a');
    assert.equal(requestAuthorization(readConfig), 'Bearer token-a');
    lateWrite.reject(axiosUnauthorized(writeConfig));
    await writeRejected;
    assert.equal(authStore.token, 'token-b');
    assert.equal(authStore.refreshToken, 'refresh-b');

    authStore.clearSession();
    authStore.setSession({ ...loginA, tokens: { accessToken: 'token-a-new-login', refreshToken: 'refresh-a-new-login' } });
    lateRead.resolve(axiosResponse(readConfig, { owner: 'ordinary-a', data: 'old login' }));
    await readRejected;
    assert.deepEqual([...received.keys()], ['/api/auth/me', '/api/ai/settings']);
    assert.equal(authStore.token, 'token-a-new-login');
  } finally {
    lateWrite.resolve(axiosResponse(received.get('/api/auth/me')));
    lateRead.resolve(axiosResponse(received.get('/api/ai/settings')));
    activeRequestAdapter = originalAdapter;
  }
});

test('an ordinary A refresh cannot join or overwrite a core sync B refresh', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const setSession = (id, accessToken, refreshToken) => {
    authStore.user = { id, email: `${id}@example.com` };
    authStore.tokens = { accessToken, refreshToken };
    authStore.sessionId = `session-${id}`;
    authStore.serverDeviceId = `device-${id}`;
    authStore.authStatus = 'authenticated';
  };
  const scopeFor = (sessionId) => ({
    key: Symbol(sessionId),
    isCurrent: () => authStore.sessionId === sessionId,
  });
  setSession('user-ordinary-a', 'token-a', 'refresh-a');
  const startedRefreshA = createDeferred();
  const startedRefreshB = createDeferred();
  const releaseRefreshA = createDeferred();
  const releaseRefreshB = createDeferred();
  const refreshTokens = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    const authorization = requestAuthorization(config);
    if (url === '/api/ordinary-a') return Promise.reject(axiosUnauthorized(config));
    if (url === '/api/sync/push') {
      if (authorization === 'Bearer token-b2') return axiosResponse(config, { results: [], serverCursor: 'b-cursor' });
      return Promise.reject(axiosUnauthorized(config));
    }
    if (url === '/api/auth/refresh') {
      const refreshToken = requestPayload(config)?.refreshToken;
      refreshTokens.push(refreshToken);
      if (refreshToken === 'refresh-a') {
        startedRefreshA.resolve();
        return releaseRefreshA.promise;
      }
      if (refreshToken === 'refresh-b') {
        startedRefreshB.resolve();
        return releaseRefreshB.promise;
      }
      assert.fail(`Unexpected refresh token: ${refreshToken}`);
    }
    return axiosResponse(config);
  };

  try {
    const requestA = request.get('/api/ordinary-a');
    await waitForSignal(startedRefreshA.promise, 'ordinary A refresh dispatch');
    setSession('user-core-b', 'token-b', 'refresh-b');
    const requestB = useSyncApi.pushChanges(
      { serverDeviceId: 'device-user-core-b', mutations: [] },
      scopeFor('session-user-core-b'),
    );
    await waitForSignal(startedRefreshB.promise, 'core sync B refresh while ordinary A refresh is pending');

    releaseRefreshB.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-b2', refreshToken: 'refresh-b2' },
      sessionId: 'session-b2',
    }));
    await requestB;
    releaseRefreshA.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-a2', refreshToken: 'refresh-a2' },
      sessionId: 'session-a2',
    }));
    await assert.rejects(requestA, /SYNC_SCOPE_CHANGED/);

    assert.deepEqual(refreshTokens.sort(), ['refresh-a', 'refresh-b']);
    assert.equal(authStore.sessionId, 'session-user-core-b');
    assert.equal(authStore.token, 'token-b2');
    assert.equal(authStore.refreshToken, 'refresh-b2');
  } finally {
    releaseRefreshA.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-a2', refreshToken: 'refresh-a2' },
      sessionId: 'session-a2',
    }));
    releaseRefreshB.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'token-b2', refreshToken: 'refresh-b2' },
      sessionId: 'session-b2',
    }));
    activeRequestAdapter = originalAdapter;
  }
});

function installLoginNavigationRecorder(navigations, location = { pathname: '/' }) {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { ...location, assign: (path) => navigations.push(path) } },
  });
  return () => {
    if (previousWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
  };
}

function makeAuthScope(authStore, userId, deviceId, sessionId) {
  return {
    key: Symbol(`scope-${sessionId}`),
    isCurrent: () => authStore.authStatus === 'authenticated'
      && authStore.user?.id === userId
      && authStore.serverDeviceId === deviceId
      && authStore.sessionId === sessionId,
  };
}

test('changing a password preserves login for a wrong current password and refreshes an expired bearer', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useAuthApi } = await import('../src/api/useAuthApi.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.setSession({
    user: { id: 'password-owner', hasAvatar: false },
    tokens: { accessToken: 'password-access', refreshToken: 'password-refresh' },
    sessionId: 'password-sid', serverDeviceId: 'password-device',
  });
  const generation = auth.loginGeneration;
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const dispatches = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    dispatches.push(config.url);
    if (config.url === '/api/auth/refresh') {
      return axiosResponse(config, {
        tokens: { accessToken: 'password-access-rotated', refreshToken: 'password-refresh-rotated' },
        sessionId: 'password-sid-rotated',
      });
    }
    assert.equal(config.url, '/api/auth/password');
    if (requestPayload(config).currentPassword === 'wrong') {
      throw axiosUnauthorized(config, { title: 'Unauthorized', status: 401, code: 'UNAUTHENTICATED', detail: 'Invalid credentials' });
    }
    if (requestAuthorization(config) === 'Bearer password-access') {
      throw axiosUnauthorized(config, { title: 'Unauthorized', status: 401, code: 'UNAUTHENTICATED', detail: 'Authentication is required' });
    }
    assert.equal(requestAuthorization(config), 'Bearer password-access-rotated');
    return axiosResponse(config);
  };
  const input = { baseVersion: 0, currentPassword: 'wrong', newPassword: 'new password' };
  try {
    await assert.rejects(useAuthApi.changePassword(input), (error) => error.problem?.detail === 'Invalid credentials');
    assert.deepEqual(dispatches, ['/api/auth/password']);
    assert.equal(auth.authStatus, 'authenticated');
    assert.equal(auth.loginGeneration, generation);
    await useAuthApi.changePassword({ ...input, currentPassword: 'correct' });
    assert.deepEqual(dispatches, ['/api/auth/password', '/api/auth/password', '/api/auth/refresh', '/api/auth/password']);
    assert.deepEqual(navigations, []);
  } finally {
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('native Chat rejects late 401s, late events and unopened streams from the previous login', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { retryChatRun, streamAiMessage } = await import('../src/api/aiClient.ts');
  const { AiStreamController } = await import('../src/services/aiStreamController.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  const login = (id) => auth.setSession({
    user: { id, hasAvatar: false },
    tokens: { accessToken: `access-${id}`, refreshToken: `refresh-${id}` },
    sessionId: `session-${id}`, serverDeviceId: `device-${id}`,
  });
  login('a');
  const originalFetch = globalThis.fetch;
  const originalAdapter = activeRequestAdapter;
  const unauthorized = createDeferred();
  const event = createDeferred();
  const bothStarted = createDeferred();
  const dispatches = [];
  activeRequestAdapter = async (config) => {
    assert.fail(`Old Chat must not dispatch ${config.url}`);
  };
  globalThis.fetch = async (url, init) => {
    dispatches.push([url, init.headers.Authorization]);
    if (dispatches.length === 2) bothStarted.resolve();
    if (url.endsWith('/stream')) return unauthorized.promise;
    return event.promise;
  };
  const command = { protocolVersion: 1, action: 'turn', conversationId: 'a-conv', requestId: 'a-request', content: 'question' };
  try {
    const unopened = streamAiMessage(command);
    const turn = streamAiMessage(command)[Symbol.asyncIterator]().next();
    const retry = retryChatRun('a-conv', 'a-run', 'a-retry')[Symbol.asyncIterator]().next();
    const finished = Promise.all([assert.rejects(turn, /SYNC_SCOPE_CHANGED/), assert.rejects(retry, /SYNC_SCOPE_CHANGED/)]);
    await waitForSignal(bothStarted.promise, 'both original Chat fetches');
    const pendingDefaultStream = assert.rejects(new AiStreamController().run(command), /SYNC_SCOPE_CHANGED/);
    auth.clearSession();
    login('b');
    unauthorized.resolve(Response.json({ code: 'UNAUTHENTICATED', status: 401 }, { status: 401 }));
    event.resolve(new Response('event: run.started\ndata: {"event":"run.started","protocolVersion":1}\n\n'));
    await finished;
    await pendingDefaultStream;
    await assert.rejects(unopened[Symbol.asyncIterator]().next(), /SYNC_SCOPE_CHANGED/);
    assert.deepEqual(dispatches.map(([, authorization]) => authorization), ['Bearer access-a', 'Bearer access-a']);
    assert.equal(auth.token, 'access-b');
  } finally {
    activeRequestAdapter = originalAdapter;
    globalThis.fetch = originalFetch;
  }
});

test('a failed native Chat refresh clears only its current login and navigates once', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { streamAiMessage } = await import('../src/api/aiClient.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.setSession({
    user: { id: 'chat-user', hasAvatar: false },
    tokens: { accessToken: 'chat-access', refreshToken: 'chat-refresh' },
    sessionId: 'chat-sid', serverDeviceId: 'chat-device',
  });
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalFetch = globalThis.fetch;
  const originalAdapter = activeRequestAdapter;
  const refreshStarted = createDeferred();
  const releaseRefresh = createDeferred();
  let refreshCalls = 0;
  globalThis.fetch = async () => Response.json({ code: 'UNAUTHENTICATED', status: 401 }, { status: 401 });
  activeRequestAdapter = async (config) => {
    assert.equal(config.url, '/api/auth/refresh');
    refreshCalls++;
    refreshStarted.resolve();
    await releaseRefresh.promise;
    throw axiosUnauthorized(config);
  };
  const command = { protocolVersion: 1, action: 'turn', conversationId: 'conv', requestId: 'request', content: 'question' };
  try {
    const first = streamAiMessage(command)[Symbol.asyncIterator]().next();
    const second = streamAiMessage({ ...command, requestId: 'request-2' })[Symbol.asyncIterator]().next();
    const finished = Promise.all([assert.rejects(first, { code: 'AUTHENTICATION_REQUIRED' }), assert.rejects(second, { code: 'AUTHENTICATION_REQUIRED' })]);
    await waitForSignal(refreshStarted.promise, 'Chat refresh dispatch');
    await new Promise((resolve) => setImmediate(resolve));
    releaseRefresh.resolve();
    await finished;
    assert.equal(refreshCalls, 1);
    assert.equal(auth.authStatus, 'reauthentication-required');
    assert.equal(auth.serverSessionId, null);
    assert.deepEqual(navigations, ['/login']);
  } finally {
    releaseRefresh.resolve();
    activeRequestAdapter = originalAdapter;
    globalThis.fetch = originalFetch;
    restoreWindow();
  }
});

test('transient refresh errors preserve login across Axios, Chat and Overview requests', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { streamAiMessage } = await import('../src/api/aiClient.ts');
  const { postOverviewSse } = await import('../src/api/overviewSse.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.setSession({
    user: { id: 'transient-refresh-owner', hasAvatar: false },
    tokens: { accessToken: 'existing-access', refreshToken: 'existing-refresh' },
    sessionId: 'existing-session', serverDeviceId: 'existing-device',
  });
  const startingGeneration = auth.loginGeneration;
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalFetch = globalThis.fetch;
  const originalAdapter = activeRequestAdapter;
  const unauthorized = async () => Response.json({ code: 'UNAUTHENTICATED', status: 401 }, { status: 401 });
  globalThis.fetch = unauthorized;
  const command = { protocolVersion: 1, action: 'turn', conversationId: 'conv', requestId: 'request', content: 'question' };
  const cases = [
    { run: () => request.get('/api/auth/me'), code: axios.AxiosError.ERR_NETWORK },
    { run: () => streamAiMessage(command)[Symbol.asyncIterator]().next(), code: axios.AxiosError.ECONNABORTED },
    { run: () => postOverviewSse('/api/ai/overview', { mode: 'ALL' }, undefined, { fetch: unauthorized }), status: 503 },
  ];
  try {
    for (const { run, code, status } of cases) {
      activeRequestAdapter = async (config) => {
        if (config.url !== '/api/auth/refresh') throw axiosUnauthorized(config);
        assert.equal(requestPayload(config).refreshToken, 'existing-refresh');
        throw new axios.AxiosError('unavailable', code, config, {}, status === undefined
          ? undefined : { status, data: {}, headers: {}, config });
      };
      await assert.rejects(run(), {
        name: 'ApiProblemError',
        status: status ?? 0,
        message: '暂时无法续期登录，请检查网络或稍后重试。',
      });
      assert.equal(auth.isAuthenticated, true);
      assert.equal(auth.loginGeneration, startingGeneration);
      assert.equal(auth.token, 'existing-access');
      assert.equal(auth.refreshToken, 'existing-refresh');
      assert.equal(auth.serverSessionId, 'existing-session');
    }
    assert.deepEqual(navigations, []);
  } finally {
    activeRequestAdapter = originalAdapter;
    globalThis.fetch = originalFetch;
    restoreWindow();
  }
});

test('Overview refresh rejection returns to login with the original protected route', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { postOverviewSse } = await import('../src/api/overviewSse.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.setSession({
    user: { id: 'overview-owner', hasAvatar: false },
    tokens: { accessToken: 'overview-access', refreshToken: 'overview-refresh' },
    sessionId: 'overview-session', serverDeviceId: 'overview-device',
  });
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations, {
    pathname: '/subject/overview', search: '?tab=overview', hash: '#outline',
  });
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    assert.equal(config.url, '/api/auth/refresh');
    throw axiosUnauthorized(config);
  };
  try {
    await assert.rejects(postOverviewSse('/api/ai/overview', { mode: 'ALL' }, undefined, {
      fetch: async () => Response.json({ code: 'UNAUTHENTICATED', status: 401 }, { status: 401 }),
    }), { code: 'AUTHENTICATION_REQUIRED' });
    assert.equal(auth.requiresReauthentication, true);
    assert.equal(auth.serverSessionId, null);
    assert.deepEqual(navigations, ['/login?redirect=%2Fsubject%2Foverview%3Ftab%3Doverview%23outline']);
  } finally {
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('a late ordinary refresh failure cannot clear or navigate away from the new login', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const setSession = (id) => authStore.setSession({
    user: { id, hasAvatar: false },
    tokens: { accessToken: `token-${id}`, refreshToken: `refresh-${id}` },
    sessionId: `session-${id}`,
    serverDeviceId: `device-${id}`,
  });
  const refreshStarted = createDeferred();
  const lateRefresh = createDeferred();
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalAdapter = activeRequestAdapter;
  const dispatches = [];
  activeRequestAdapter = (config) => {
    dispatches.push(config.url);
    if (config.url === '/api/auth/refresh') {
      refreshStarted.resolve(config);
      return lateRefresh.promise;
    }
    return Promise.reject(axiosUnauthorized(config));
  };

  try {
    setSession('a');
    const rejected = assert.rejects(request.get('/api/auth/me'), { code: 'SYNC_SCOPE_CHANGED' });
    await waitForSignal(refreshStarted.promise, 'ordinary A refresh dispatch');
    const refreshConfig = await refreshStarted.promise;
    assert.equal(requestPayload(refreshConfig).refreshToken, 'refresh-a');
    setSession('b');
    lateRefresh.reject(axiosUnauthorized(refreshConfig));
    await rejected;
    assert.deepEqual(dispatches, ['/api/auth/me', '/api/auth/refresh']);
    assert.equal(authStore.user.id, 'b');
    assert.equal(authStore.token, 'token-b');
    assert.equal(authStore.refreshToken, 'refresh-b');
    assert.equal(authStore.requiresReauthentication, false);
    assert.deepEqual(navigations, []);
  } finally {
    lateRefresh.resolve(axiosResponse(undefined));
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('email verification and recovery requests keep their own 401 results without sending the active bearer', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.setSession({
    user: { id: 'active-owner', hasAvatar: false },
    tokens: { accessToken: 'active-access', refreshToken: 'active-refresh' },
    sessionId: 'active-session', serverDeviceId: 'active-device',
  });
  const paths = [
    '/api/auth/register/email-code',
    '/api/auth/password/reset/email-code',
    '/api/auth/password/reset',
  ];
  const dispatches = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    dispatches.push([config.url, requestAuthorization(config)]);
    throw axiosUnauthorized(config, { title: 'Unauthorized', status: 401, detail: 'Invalid verification code' });
  };
  try {
    for (const path of paths) {
      await assert.rejects(request.post(path, {}), { status: 401, message: 'Invalid verification code' });
    }
    assert.deepEqual(dispatches, paths.map((path) => [path, undefined]));
    assert.equal(auth.isAuthenticated, true);
    assert.equal(auth.token, 'active-access');
  } finally {
    activeRequestAdapter = originalAdapter;
  }
});

test('explicit logout refreshes an expired bearer once and always clears only the originating login', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalAdapter = activeRequestAdapter;
  const login = {
    user: { id: 'logout-owner', hasAvatar: false },
    tokens: { accessToken: 'expired-access', refreshToken: 'existing-refresh' },
    sessionId: 'logout-session', serverDeviceId: 'logout-device',
  };
  const logoutPath = '/api/auth/logout';
  const refreshPath = '/api/auth/refresh';
  const cases = [
    { label: 'expired bearer', firstStatus: 401, expectedPaths: [logoutPath, refreshPath, logoutPath] },
    { label: 'invalid refresh', firstStatus: 401, refreshStatus: 401, expectedPaths: [logoutPath, refreshPath] },
    { label: 'unavailable refresh', firstStatus: 401, refreshStatus: 503, errorStatus: 503, expectedPaths: [logoutPath, refreshPath] },
    { label: 'unavailable logout', firstStatus: 503, errorStatus: 503, expectedPaths: [logoutPath] },
    { label: 'rejected rotated bearer', firstStatus: 401, retryStatus: 401, errorStatus: 401, expectedPaths: [logoutPath, refreshPath, logoutPath] },
  ];
  try {
    for (const { label, firstStatus, refreshStatus, retryStatus, errorStatus, expectedPaths } of cases) {
      setActivePinia(createPinia());
      const auth = useAuthStore();
      auth.setSession(login);
      const dispatches = [];
      activeRequestAdapter = async (config) => {
        dispatches.push(config.url);
        if (config.url === refreshPath) {
          assert.equal(requestPayload(config).refreshToken, 'existing-refresh');
          if (!refreshStatus) return axiosResponse(config, {
            tokens: { accessToken: 'rotated-access', refreshToken: 'rotated-refresh' },
            sessionId: 'rotated-session',
          });
        }
        const isFirst = dispatches.length === 1;
        if (config.url === logoutPath) {
          assert.equal(requestAuthorization(config), isFirst ? 'Bearer expired-access' : 'Bearer rotated-access');
        }
        const status = config.url === refreshPath ? refreshStatus : (isFirst ? firstStatus : retryStatus);
        if (status) throw new axios.AxiosError('request rejected', undefined, config, {}, { status, data: {}, headers: {}, config });
        return axiosResponse(config);
      };
      if (errorStatus) {
        await assert.rejects(auth.logout(), { status: errorStatus });
      } else {
        await auth.logout();
      }
      assert.deepEqual(dispatches, expectedPaths, label);
      assert.equal(auth.authStatus, 'anonymous', label);
      assert.equal(auth.token, null, label);
    }
    assert.deepEqual(navigations, [], 'the explicit logout UI owns navigation');
  } finally {
    restoreWindow();
    activeRequestAdapter = originalAdapter;
  }
});

test('logout refresh from an older login cannot retry using the new login', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const auth = useAuthStore();
  const ownerA = {
    user: { id: 'logout-owner-a', hasAvatar: false },
    tokens: { accessToken: 'logout-a', refreshToken: 'refresh-a' },
    sessionId: 'session-a', serverDeviceId: 'device-a',
  };
  const ownerB = {
    user: { id: 'logout-owner-b', hasAvatar: false },
    tokens: { accessToken: 'logout-b', refreshToken: 'refresh-b' },
    sessionId: 'session-b', serverDeviceId: 'device-b',
  };
  const refreshStarted = createDeferred();
  const releaseRefresh = createDeferred();
  const originalAdapter = activeRequestAdapter;
  const dispatches = [];
  activeRequestAdapter = (config) => {
    dispatches.push([config.url, requestAuthorization(config)]);
    if (config.url === '/api/auth/logout') return Promise.reject(axiosUnauthorized(config));
    assert.equal(config.url, '/api/auth/refresh');
    refreshStarted.resolve(config);
    return releaseRefresh.promise;
  };
  try {
    auth.setSession(ownerA);
    const oldLogout = assert.rejects(auth.logout(), { code: 'SYNC_SCOPE_CHANGED' });
    await waitForSignal(refreshStarted.promise, 'logout refresh dispatch');
    const config = await refreshStarted.promise;
    auth.setSession(ownerB);
    releaseRefresh.resolve(axiosResponse(config, {
      tokens: { accessToken: 'rotated-logout-a', refreshToken: 'rotated-refresh-a' },
      sessionId: 'rotated-session-a',
    }));
    await oldLogout;
    assert.deepEqual(dispatches, [['/api/auth/logout', 'Bearer logout-a'], ['/api/auth/refresh', undefined]]);
    assert.equal(auth.isAuthenticated, true);
    assert.equal(auth.token, 'logout-b');
  } finally {
    releaseRefresh.resolve(axiosResponse(undefined));
    activeRequestAdapter = originalAdapter;
  }
});

test('a public login can recover while an older logout is in flight', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  const loginA = {
    user: { id: 'logout-a', hasAvatar: false },
    tokens: { accessToken: 'token-logout-a', refreshToken: 'refresh-logout-a' },
    sessionId: 'session-logout-a',
    serverDeviceId: 'device-logout-a',
  };
  const loginB = {
    user: { id: 'login-b', hasAvatar: false },
    tokens: { accessToken: 'token-login-b', refreshToken: 'refresh-login-b' },
    sessionId: 'session-login-b',
    serverDeviceId: 'device-login-b',
  };
  const logoutStarted = createDeferred();
  const lateLogout = createDeferred();
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = (config) => {
    if (config.url === '/api/auth/logout') {
      logoutStarted.resolve(config);
      return lateLogout.promise;
    }
    if (config.url === '/api/auth/login') return Promise.resolve(axiosResponse(config, loginB));
    assert.fail(`Unexpected dispatch: ${config.url}`);
  };

  try {
    authStore.setSession(loginA);
    const rejected = assert.rejects(authStore.logout(), { code: 'SYNC_SCOPE_CHANGED' });
    await waitForSignal(logoutStarted.promise, 'A logout dispatch');
    const logoutConfig = await logoutStarted.promise;
    assert.equal(requestAuthorization(logoutConfig), 'Bearer token-logout-a');
    authStore.requireReauthentication();
    await authStore.login({ username: 'login-b', password: 'synthetic-password' });
    lateLogout.resolve(axiosResponse(logoutConfig));
    await rejected;
    assert.equal(authStore.user.id, 'login-b');
    assert.equal(authStore.token, 'token-login-b');
    assert.equal(authStore.authStatus, 'authenticated');
  } finally {
    lateLogout.resolve(axiosResponse(undefined));
    activeRequestAdapter = originalAdapter;
  }
});

test('a scoped refresh HTTP failure preserves the failed session route after reauthentication clears scope', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.setSession({
    user: { id: 'user-refresh-failed-a', email: 'refresh-failed-a@example.com' },
    tokens: { accessToken: 'token-refresh-failed-a', refreshToken: 'refresh-refresh-failed-a' },
    sessionId: 'session-refresh-failed-a',
    serverDeviceId: 'device-refresh-failed-a',
  });
  const scope = makeAuthScope(authStore, 'user-refresh-failed-a', 'device-refresh-failed-a', 'session-refresh-failed-a');
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalAdapter = activeRequestAdapter;
  const dispatched = [];
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    dispatched.push(url);
    if (url === '/api/scoped-refresh-failure') return Promise.reject(axiosUnauthorized(config));
    if (url === '/api/auth/refresh') return Promise.reject(axiosUnauthorized(config));
    return axiosResponse(config);
  };

  try {
    await assert.rejects(
      request.get('/api/scoped-refresh-failure', { __auralisSyncScope: scope }),
    );

    assert.deepEqual(dispatched.filter((url) => url !== '/api/auth/me/avatar'), ['/api/scoped-refresh-failure', '/api/auth/refresh']);
    assert.equal(authStore.authStatus, 'reauthentication-required');
    assert.deepEqual(navigations, ['/login'], 'the failed A session must retain its login navigation');
  } finally {
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('core push and pull finish while the asset upload queue is still pending', async () => {
  const { SyncCoordinator } = await import('../src/services/localCore.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  const queueWake = createDeferred();
  let coordinator;
  let coreRun;
  try {
    const repository = new LocalRepository('user-queue-barrier', 'device-queue-barrier', { sql });
    await repository.saveCursor('queue-barrier-before');
    await repository.upsert('SUBJECT', 'subject-queue-barrier', { id: 'subject-queue-barrier', name: 'Subject' }, { version: 1 });
    await repository.enqueueMutation({
      resourceType: 'SUBJECT', resourceId: 'subject-queue-barrier', clientMutationId: 'subject-queue-barrier-create',
      mutationType: 'UPDATE', baseVersion: 1, payload: { id: 'subject-queue-barrier', name: 'Subject' },
    });
    const coreRequests = [];
    const scope = { key: Symbol('queue-barrier'), isCurrent: () => true };
    coordinator = new SyncCoordinator({
      scope,
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: String(err), code: 'SYNC_FAILED' }),
      runAsset: () => queueWake.promise,
      runCore: async () => {
        const result = await runSyncCycle({
          repository,
          serverDeviceId: 'device-queue-barrier',
          api: {
            async pushChanges({ mutations }) {
              coreRequests.push({ type: 'push', mutations });
              return { results: [{ clientMutationId: 'subject-queue-barrier-create', decision: 'APPLIED', resourceType: 'SUBJECT', resourceId: 'subject-queue-barrier', mutationType: 'UPDATE' }], serverCursor: 'queue-barrier-pushed' };
            },
            async pullChanges() {
              coreRequests.push({ type: 'pull' });
              return { changes: [], nextCursor: 'queue-barrier-after', hasMore: false, resetRequired: false };
            },
            async getSnapshot() { assert.fail('the repository already has a cursor'); },
          },
        });
        return {
          cursor: result.cursor,
          changedResourceTypes: result.changedResourceTypes,
          ordinarySettled: result.ordinarySettled,
          hasMorePending: false,
          hadSnapshotReset: result.hadSnapshotReset,
          sourceReadyOrDeletedChanged: result.sourceReadyOrDeletedChanged,
        };
      },
    });
    coreRun = coordinator.flushBackground(['asset', 'core']);

    const outcome = await Promise.race([
      coreRun.then(() => 'completed'),
      new Promise((resolve) => setTimeout(() => resolve('blocked-by-asset-queue'), 300)),
    ]);
    assert.equal(outcome, 'completed', 'core sync must not await the network-bound upload queue');
    assert.deepEqual(coreRequests.map((request) => request.type), ['push', 'pull']);
  } finally {
    queueWake.resolve();
    await coordinator?.disposeAndWait();
    await coreRun;
    sql.close();
  }
});

test('a Source released after upload is sent by the next core cycle', async () => {
  const { SyncCoordinator } = await import('../src/services/localCore.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  const queueWake = createDeferred();
  let coordinator;
  try {
    const repository = new LocalRepository('user-queue-source', 'device-queue-source', { sql });
    await repository.saveCursor('queue-source-before');
    const queueSource = fs.readFileSync(new URL('../src/services/localAssetSyncQueue.ts', import.meta.url), 'utf8');
    const draftSource = fs.readFileSync(new URL('../src/services/localSourceDraftService.ts', import.meta.url), 'utf8');
    const createDraftBody = draftSource.slice(draftSource.indexOf('async createDraft'), draftSource.indexOf('async releaseDraftsForAsset'));
    assert.doesNotMatch(createDraftBody, /enqueueMutation/, 'creating a local draft must not make a Source syncable before Asset completion');
    assert.match(queueSource, /if\s*\(released\.length\s*>\s*0\s*&&\s*this\.onWakeup\s*&&\s*!this\.disposed\)\s*\{\s*this\.assertNotDisposed\(\)\s*this\.onWakeup\(\)/,
      'the existing queue requests a later sync only after it releases at least one draft');
    const sourceReleased = createDeferred();
    const calls = [];
    let released = false;
    let followupCycle;
    const sourceCreate = async () => {
      await repository.upsert('SOURCE', 'source-after-upload', { id: 'source-after-upload', name: 'Uploaded PDF' }, { version: 0 });
      await repository.enqueueMutation({
        resourceType: 'SOURCE', resourceId: 'source-after-upload', clientMutationId: 'source-after-upload-create',
        mutationType: 'CREATE', baseVersion: 0, payload: { id: 'source-after-upload', name: 'Uploaded PDF' },
      });
      sourceReleased.resolve();
    };
    const scope = { key: Symbol('queue-source'), isCurrent: () => true };
    coordinator = new SyncCoordinator({
      scope,
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (err) => ({ message: String(err), code: 'SYNC_FAILED' }),
      runAsset: async () => {
        if (released) return;
        await queueWake.promise;
        released = true;
        await sourceCreate();
        followupCycle = coordinator.flushBackground(['core']);
      },
      runCore: async () => {
        const result = await runSyncCycle({
          repository,
          serverDeviceId: 'device-queue-source',
          api: {
            async pushChanges({ mutations }) {
              calls.push(...mutations);
              return {
                results: mutations.map((mutation) => ({
                  clientMutationId: mutation.clientMutationId, decision: 'APPLIED',
                  resourceType: mutation.resourceType, resourceId: mutation.resourceId, mutationType: mutation.mutationType,
                })),
                serverCursor: 'queue-source-pushed',
              };
            },
            async pullChanges() { return { changes: [], nextCursor: 'queue-source-after', hasMore: false, resetRequired: false }; },
            async getSnapshot() { assert.fail('the repository already has a cursor'); },
          },
        });
        return {
          cursor: result.cursor,
          changedResourceTypes: result.changedResourceTypes,
          ordinarySettled: result.ordinarySettled,
          hasMorePending: false,
          hadSnapshotReset: result.hadSnapshotReset,
          sourceReadyOrDeletedChanged: result.sourceReadyOrDeletedChanged,
        };
      },
    });

    await coordinator.flushBackground(['asset', 'core']);
    assert.deepEqual(calls, [], 'a local draft must not create a Source mutation before Asset completion');
    queueWake.resolve();
    await waitForSignal(sourceReleased.promise, 'the Asset completion Source release');
    await followupCycle;
    assert.deepEqual(calls.map((mutation) => mutation.clientMutationId), ['source-after-upload-create']);
  } finally {
    queueWake.resolve();
    await coordinator?.disposeAndWait();
    sql.close();
  }
});

test('a current-scope asset queue rejection is consumed without failing core sync', async () => {
  const { SyncCoordinator } = await import('../src/services/localCore.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  const queueWake = createDeferred();
  const warnings = [];
  let coordinator;
  try {
    const repository = new LocalRepository('user-queue-error', 'device-queue-error', { sql });
    await repository.saveCursor('queue-error-before');
    const scope = { key: Symbol('queue-error'), isCurrent: () => true };
    coordinator = new SyncCoordinator({
      scope,
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (error) => ({
        code: 'SYNC_FAILED',
        message: error instanceof Error ? error.message : String(error),
      }),
      logDeferredError: (channel, _error, safe) => {
        warnings.push([channel, safe]);
      },
      runAsset: () => queueWake.promise,
      runCore: async () => {
        const result = await runSyncCycle({
          repository,
          serverDeviceId: 'device-queue-error',
          api: {
            async pushChanges() { return { results: [], serverCursor: 'queue-error-pushed' }; },
            async pullChanges() { return { changes: [], nextCursor: 'queue-error-after', hasMore: false, resetRequired: false }; },
            async getSnapshot() { assert.fail('the repository already has a cursor'); },
          },
        });
        return {
          cursor: result.cursor,
          changedResourceTypes: result.changedResourceTypes,
          ordinarySettled: result.ordinarySettled,
          hasMorePending: false,
          hadSnapshotReset: result.hadSnapshotReset,
          sourceReadyOrDeletedChanged: result.sourceReadyOrDeletedChanged,
        };
      },
    });
    await coordinator.flushBackground(['asset', 'core']);
    queueWake.reject(new Error('retryable upload failure'));
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(warnings.length, 1);
    assert.deepEqual(warnings[0], ['asset', { code: 'SYNC_FAILED', message: 'retryable upload failure' }]);
    assert.equal((await repository.getSyncState()).cursor, 'queue-error-after', 'the core cycle remains successful');
  } finally {
    queueWake.resolve();
    await coordinator?.disposeAndWait();
    sql.close();
  }
});

test('late asset queue rejection from an old scope is consumed without a sync error', async () => {
  const { SyncCoordinator } = await import('../src/services/localCore.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  const queueWake = createDeferred();
  let scopeIsCurrent = true;
  const warnings = [];
  let coordinator;
  try {
    const repository = new LocalRepository('user-queue-stale', 'device-queue-stale', { sql });
    await repository.saveCursor('queue-stale-before');
    const scope = { key: Symbol('queue-stale'), isCurrent: () => scopeIsCurrent };
    coordinator = new SyncCoordinator({
      scope,
      isOnline: () => true,
      isAutoSyncEnabled: () => true,
      classifyError: (error) => ({
        code: 'SYNC_FAILED',
        message: error instanceof Error ? error.message : String(error),
      }),
      logDeferredError: (channel, _error, safe) => {
        warnings.push([channel, safe]);
      },
      runAsset: () => queueWake.promise,
      runCore: async () => {
        const result = await runSyncCycle({
          repository,
          serverDeviceId: 'device-queue-stale',
          api: {
            async pushChanges() { return { results: [], serverCursor: 'queue-stale-pushed' }; },
            async pullChanges() { return { changes: [], nextCursor: 'queue-stale-after', hasMore: false, resetRequired: false }; },
            async getSnapshot() { assert.fail('the repository already has a cursor'); },
          },
        });
        return {
          cursor: result.cursor,
          changedResourceTypes: result.changedResourceTypes,
          ordinarySettled: result.ordinarySettled,
          hasMorePending: false,
          hadSnapshotReset: result.hadSnapshotReset,
          sourceReadyOrDeletedChanged: result.sourceReadyOrDeletedChanged,
        };
      },
    });
    await coordinator.flushBackground(['asset', 'core']);
    scopeIsCurrent = false;
    queueWake.reject(new Error('old account upload failed'));
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.deepEqual(warnings, [], 'a stale queue rejection must not be reported into the current session');
    assert.equal((await repository.getSyncState()).cursor, 'queue-stale-after', 'the successful core cycle remains committed');
  } finally {
    queueWake.resolve();
    await coordinator?.disposeAndWait();
    sql.close();
  }
});

test('a scoped protected request with no refresh token requires login without dispatching refresh', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.user = { id: 'user-no-refresh-a', email: 'no-refresh-a@example.com' };
  authStore.tokens = { accessToken: 'token-no-refresh-a' };
  authStore.sessionId = 'session-no-refresh-a';
  authStore.serverDeviceId = 'device-no-refresh-a';
  authStore.authStatus = 'authenticated';
  const scope = makeAuthScope(authStore, 'user-no-refresh-a', 'device-no-refresh-a', 'session-no-refresh-a');
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalAdapter = activeRequestAdapter;
  const dispatched = [];
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    dispatched.push(url);
    if (url === '/api/no-refresh-token') return Promise.reject(axiosUnauthorized(config));
    return axiosResponse(config);
  };

  try {
    await assert.rejects(request.get('/api/no-refresh-token', { __auralisSyncScope: scope }));

    assert.deepEqual(dispatched, ['/api/no-refresh-token'], 'a missing refresh token must not make a refresh request');
    assert.equal(authStore.authStatus, 'reauthentication-required');
    assert.deepEqual(navigations, ['/login']);
  } finally {
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('an A refresh failure followed by B setSession before the outer catch cannot navigate or clear B', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.setSession({
    user: { id: 'user-delayed-failure-a', email: 'delayed-failure-a@example.com' },
    tokens: { accessToken: 'token-delayed-failure-a', refreshToken: 'refresh-delayed-failure-a' },
    sessionId: 'session-delayed-failure-a',
    serverDeviceId: 'device-delayed-failure-a',
  });
  const scope = makeAuthScope(authStore, 'user-delayed-failure-a', 'device-delayed-failure-a', 'session-delayed-failure-a');
  const navigations = [];
  const restoreWindow = installLoginNavigationRecorder(navigations);
  const originalAdapter = activeRequestAdapter;
  const originalRequireReauthentication = authStore.requireReauthentication.bind(authStore);
  activeRequestAdapter = async (config) => {
    const url = config.url ?? '';
    if (url === '/api/delayed-refresh-failure') return Promise.reject(axiosUnauthorized(config));
    if (url === '/api/auth/refresh') return Promise.reject(axiosUnauthorized(config));
    if (url === '/api/auth/me/avatar') return axiosResponse(config, new Blob([]));
    return axiosResponse(config);
  };
  authStore.requireReauthentication = (reason) => {
    originalRequireReauthentication(reason);
    queueMicrotask(() => {
      authStore.setSession({
        user: { id: 'user-delayed-failure-b', email: 'delayed-failure-b@example.com' },
        tokens: { accessToken: 'token-delayed-failure-b', refreshToken: 'refresh-delayed-failure-b' },
        sessionId: 'session-delayed-failure-b',
        serverDeviceId: 'device-delayed-failure-b',
      });
    });
  };

  try {
    await assert.rejects(request.get('/api/delayed-refresh-failure', { __auralisSyncScope: scope }));

    assert.equal(authStore.user?.id, 'user-delayed-failure-b');
    assert.equal(authStore.sessionId, 'session-delayed-failure-b');
    assert.equal(authStore.token, 'token-delayed-failure-b');
    assert.equal(authStore.authStatus, 'authenticated');
    assert.deepEqual(navigations, [], 'an old A failure must not navigate after B has authenticated');
  } finally {
    authStore.requireReauthentication = originalRequireReauthentication;
    activeRequestAdapter = originalAdapter;
    restoreWindow();
  }
});

test('ordinary TASK UPDATE conflict and null-snapshot rejection auto-converge in runSyncCycle without blocking later pulls', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('task-race-converge', 'device', { sql });
    await repository.saveCursor('cursor-0');
    await repository.upsert('TASK', 't-race', { id: 't-race', title: 'Scheduled Task', status: 'IN_PROGRESS', version: 1 }, { version: 1 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-race',
      value: { id: 't-race', title: 'Scheduled Task', status: 'DONE', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-overdue-complete',
        resourceType: 'TASK',
        resourceId: 't-race',
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { status: 'DONE', baseVersion: 1 },
      },
    });

    let pullPass = 0;
    const firstCycle = await runSyncCycle({
      repository,
      serverDeviceId: 'device',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: [{
              clientMutationId: mutations[0].clientMutationId,
              decision: 'CONFLICT',
              resourceType: 'TASK',
              resourceId: 't-race',
              mutationType: 'UPDATE',
              code: 'RESOURCE_VERSION_CONFLICT',
              current: { id: 't-race', title: 'Mobile Won', status: 'DONE', version: 2, deletedAt: null },
            }],
            serverCursor: 'cursor-1',
          };
        },
        async pullChanges() {
          pullPass += 1;
          return {
            changes: [{
              cursor: 'cursor-2',
              resourceType: 'TASK',
              resourceId: 't-race',
              mutationType: 'UPDATE',
              version: 3,
              deletedAt: null,
              payload: { id: 't-race', title: 'Later Cloud Edit', status: 'DONE', version: 3 },
              createdAt: null,
            }],
            nextCursor: 'cursor-2',
            hasMore: false,
            resetRequired: false,
          };
        },
        async getSnapshot() {
          assert.fail('valid CONFLICT current must converge without snapshot fallback');
        },
      },
    });

    assert.equal(pullPass, 1);
    assert.equal(firstCycle.changedResourceTypes.has('TASK'), true);
    assert.deepEqual(await repository.listUnresolved('TASK'), []);
    const pulledRow = await repository.read('TASK', 't-race');
    assert.equal(pulledRow.version, 3);
    assert.equal(pulledRow.syncStatus, 'synced');
    assert.equal(pulledRow.value.title, 'Later Cloud Edit');

    // Ordinary non-CREATE TASK rejection with null current falls back to snapshot while preserving unrelated pending writes
    await repository.upsert('TASK', 't-keep', { id: 't-keep', title: 'Pending Local', status: 'TODO', version: 1 }, { version: 1 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-keep',
      value: { id: 't-keep', title: 'Pending Local Edit', status: 'DONE', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-keep-proc',
        resourceType: 'TASK',
        resourceId: 't-keep',
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { title: 'Pending Local Edit', baseVersion: 1 },
      },
    });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-race',
      value: { id: 't-race', title: 'Invalid Edit', status: 'DONE', version: 3 },
      version: 3,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-val-fail',
        resourceType: 'TASK',
        resourceId: 't-race',
        mutationType: 'UPDATE',
        baseVersion: 3,
        payload: { title: 'Invalid Edit', baseVersion: 3 },
      },
    });

    let snapshotCalls = 0;
    await runSyncCycle({
      repository,
      serverDeviceId: 'device',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => (m.clientMutationId === 'pc-val-fail'
              ? {
                  clientMutationId: m.clientMutationId,
                  decision: 'REJECTED',
                  resourceType: 'TASK',
                  resourceId: 't-race',
                  mutationType: 'UPDATE',
                  code: 'VALIDATION_FAILED',
                  current: null,
                }
              : {
                  clientMutationId: m.clientMutationId,
                  decision: 'PROCESSING',
                  resourceType: m.resourceType,
                  resourceId: m.resourceId,
                  mutationType: m.mutationType,
                })),
            serverCursor: 'cursor-3',
          };
        },
        async getSnapshot() {
          snapshotCalls += 1;
          return {
            snapshotCursor: 'cursor-snap',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [
              { id: 't-race', title: 'Authoritative Task', status: 'DONE', version: 4 },
              { id: 't-keep', title: 'Server Older Task', status: 'TODO', version: 1 },
            ],
          };
        },
        async pullChanges({ cursor }) {
          assert.equal(cursor, 'cursor-snap');
          return { changes: [], nextCursor: 'cursor-snap', hasMore: false, resetRequired: false };
        },
      },
    });

    assert.equal(snapshotCalls, 1);
    assert.equal((await repository.read('TASK', 't-race')).value.title, 'Authoritative Task');
    assert.equal((await repository.read('TASK', 't-race')).syncStatus, 'synced');
    assert.equal((await repository.read('TASK', 't-keep')).value.title, 'Pending Local Edit');
    assert.equal((await repository.listUnresolved('TASK')).length, 1);
  } finally {
    sql.close();
  }
});

test('runSyncCycle defers settlement until snapshot succeeds, preserves mid-snapshot successors, and recovers stale-version CONFLICT', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('task-deferred-snapshot', 'device', { sql });
    await repository.saveCursor('c-0');
    await repository.upsert('TASK', 't-err', { id: 't-err', title: 'Initial', status: 'TODO', version: 2 }, { version: 2 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-err',
      value: { id: 't-err', title: 'Rejected Update', status: 'DONE', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-err-1',
        resourceType: 'TASK',
        resourceId: 't-err',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { title: 'Rejected Update', baseVersion: 2 },
      },
    });

    // 1. Transient getSnapshot() failure must keep m-err-1 inflight so the retry reclaims and reconciles it
    let snapshotAttempts = 0;
    let midSnapshotEnqueue = false;
    await assert.rejects(
      runSyncCycle({
        repository,
        serverDeviceId: 'device',
        api: {
          async pushChanges({ mutations }) {
            return {
              results: [{
                clientMutationId: mutations[0].clientMutationId,
                decision: 'REJECTED',
                resourceType: 'TASK',
                resourceId: 't-err',
                mutationType: 'UPDATE',
                code: 'VALIDATION_FAILED',
                current: null,
              }],
            };
          },
          async getSnapshot() {
            snapshotAttempts += 1;
            throw new Error('snapshot unreachable');
          },
          async pullChanges() {
            assert.fail('pull must not run when snapshot reconcile failed');
          },
        },
      }),
      /snapshot unreachable/,
    );
    assert.equal(snapshotAttempts, 1);
    assert.deepEqual((await repository.listUnresolved('TASK')).map(m => [m.clientMutationId, m.status]), [['m-err-1', 'inflight']]);

    // 2. Retry succeeds while a successor m-succ-2 arrives mid-snapshot -> m-err-1 archives without clobbering m-succ-2
    const retryResult = await runSyncCycle({
      repository,
      serverDeviceId: 'device',
      api: {
        async pushChanges({ mutations }) {
          assert.equal(mutations[0].clientMutationId, 'm-err-1');
          return {
            results: [{
              clientMutationId: 'm-err-1',
              decision: 'REJECTED',
              resourceType: 'TASK',
              resourceId: 't-err',
              mutationType: 'UPDATE',
              code: 'VALIDATION_FAILED',
              current: null,
            }],
          };
        },
        async getSnapshot() {
          if (!midSnapshotEnqueue) {
            midSnapshotEnqueue = true;
            await repository.commitMutation({
              resourceType: 'TASK',
              resourceId: 't-err',
              value: { id: 't-err', title: 'Newer Successor Edit', status: 'IN_PROGRESS', version: 2 },
              version: 2,
              deletedAt: null,
              mutation: {
                clientMutationId: 'm-succ-2',
                resourceType: 'TASK',
                resourceId: 't-err',
                mutationType: 'UPDATE',
                baseVersion: 2,
                payload: { title: 'Newer Successor Edit', baseVersion: 2 },
              },
            });
          }
          return {
            snapshotCursor: 'c-snap-1',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [{ id: 't-err', title: 'Server V3', status: 'TODO', version: 3 }],
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
      },
    });

    assert.deepEqual(retryResult.rejectedTaskIds, ['t-err']);
    assert.equal((await repository.read('TASK', 't-err')).value.title, 'Newer Successor Edit');
    assert.equal((await repository.read('TASK', 't-err')).syncStatus, 'pending');
    assert.deepEqual((await repository.listUnresolved('TASK')).map(m => [m.clientMutationId, m.status]), [['m-succ-2', 'pending']]);

    // Settle m-succ-2 cleanly first, then test stale-version inline CONFLICT fallback to getSnapshot
    await runSyncCycle({
      repository,
      serverDeviceId: 'device',
      api: {
        async pushChanges({ mutations }) {
          assert.equal(mutations[0].clientMutationId, 'm-succ-2');
          return {
            results: [{
              clientMutationId: 'm-succ-2',
              decision: 'APPLIED',
              resourceType: 'TASK',
              resourceId: 't-err',
              mutationType: 'UPDATE',
              current: { id: 't-err', title: 'Newer Successor Edit', status: 'IN_PROGRESS', version: 4 },
            }],
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() { assert.fail('unexpected snapshot'); },
      },
    });

    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-err',
      value: { id: 't-err', title: 'Concurrent Local', status: 'DONE', version: 4 },
      version: 4,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-stale-conf',
        resourceType: 'TASK',
        resourceId: 't-err',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { title: 'Concurrent Local', baseVersion: 4 },
      },
    });

    let staleFallbackCalls = 0;
    await runSyncCycle({
      repository,
      serverDeviceId: 'device',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: [{
              clientMutationId: mutations[0].clientMutationId,
              decision: 'CONFLICT',
              resourceType: 'TASK',
              resourceId: 't-err',
              mutationType: 'UPDATE',
              code: 'RESOURCE_VERSION_CONFLICT',
              current: { id: 't-err', title: 'Stale Inline Payload', status: 'TODO', version: 2 },
            }],
          };
        },
        async getSnapshot() {
          staleFallbackCalls += 1;
          return {
            snapshotCursor: 'c-snap-2',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [{ id: 't-err', title: 'Snapshot V5 Winner', status: 'DONE', version: 5 }],
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
      },
    });

    assert.equal(staleFallbackCalls, 1);
    const finalRow = await repository.read('TASK', 't-err');
    assert.equal(finalRow.version, 5);
    assert.equal(finalRow.syncStatus, 'synced');
    assert.equal(finalRow.value.title, 'Snapshot V5 Winner');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);
  } finally {
    sql.close();
  }
});

test('useSyncStore.resetOfflineData clears current scope recent learning history and preserves other scopes', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { readRecentLearningEntries, recordRecentFileVisit, recordRecentSubjectVisit } = await import('../src/services/recentLearningTracker.ts');

  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storeMap = new Map();
  const memoryStorage = {
    getItem: (key) => storeMap.get(String(key)) ?? null,
    setItem: (key, value) => storeMap.set(String(key), String(value)),
    removeItem: (key) => storeMap.delete(String(key)),
    key: (index) => [...storeMap.keys()][index] ?? null,
    get length() { return storeMap.size; },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage });

  const pinia = createPinia();
  setActivePinia(pinia);
  const currentScope = { userId: 'reset-recent-user', serverDeviceId: 'reset-recent-device' };
  const otherScope = { userId: 'other-recent-user', serverDeviceId: 'reset-recent-device' };
  const authStore = useAuthStore();
  authStore.setSession({
    user: { id: currentScope.userId, email: 'reset-recent@example.test' },
    tokens: { accessToken: 'test-token', refreshToken: 'test-refresh' },
    sessionId: 'reset-recent-session',
    serverDeviceId: currentScope.serverDeviceId,
  });

  t.mock.method(useSyncApi, 'getSnapshot', async () => ({
    snapshotCursor: 'reset-snap-1',
    subjects: [],
    sources: [],
    knowledgeBlocks: [],
    tasks: [],
  }));
  t.mock.method(useSyncApi, 'pullChanges', async () => ({
    changes: [],
    nextCursor: 'reset-snap-1',
    hasMore: false,
    resetRequired: false,
  }));

  try {
    recordRecentFileVisit(currentScope, 'subj-a', 'src-a');
    recordRecentSubjectVisit(otherScope, 'subj-b');
    assert.equal(readRecentLearningEntries(currentScope).length, 1);
    assert.equal(readRecentLearningEntries(otherScope).length, 1);

    const syncStore = useSyncStore();
    await syncStore.resetOfflineData();

    assert.deepEqual(readRecentLearningEntries(currentScope), []);
    assert.equal(readRecentLearningEntries(otherScope).length, 1);
  } finally {
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
  }
});

test('runSyncCycle converges rejected SUBJECT UPDATE without inline current via snapshot', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('subj-reject-user', 'subj-reject-device', {
      sql,
      now: () => '2026-11-19T02:00:00Z',
    });
    await repository.saveCursor('cursor-subj-1', false);
    await repository.upsert('SUBJECT', 'subj-err', {
      id: 'subj-err',
      name: 'Original Valid Name',
      description: 'Orig',
      iconKey: 'book',
      version: 2,
    }, { version: 2, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subj-err',
      value: {
        id: 'subj-err',
        name: 'Rejected Local Edit',
        description: 'Local edit',
        iconKey: 'book',
        version: 2,
      },
      version: 2,
      deletedAt: null,
      expectedLocalVersion: 2,
      requireActiveResource: true,
      mutation: {
        clientMutationId: 'm-subj-rejected',
        resourceType: 'SUBJECT',
        resourceId: 'subj-err',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { name: 'Rejected Local Edit', baseVersion: 2 },
      },
    });

    let snapshotCalls = 0;
    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'subj-reject-device',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: [{
              clientMutationId: mutations[0].clientMutationId,
              decision: 'REJECTED',
              resourceType: 'SUBJECT',
              resourceId: 'subj-err',
              mutationType: 'UPDATE',
              code: 'VALIDATION_FAILED',
              current: null,
            }],
          };
        },
        async getSnapshot() {
          snapshotCalls += 1;
          return {
            snapshotCursor: 'cursor-subj-2',
            subjects: [{
              id: 'subj-err',
              name: 'Server Valid Name',
              description: 'From server',
              iconKey: 'book',
              version: 3,
            }],
            sources: [],
            knowledgeBlocks: [],
            tasks: [],
            notes: [],
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
      },
    });

    assert.equal(snapshotCalls, 1);
    assert.equal(result.changedResourceTypes.has('SUBJECT'), true);
    assert.equal(result.cursor, 'cursor-subj-2');
    const finalRow = await repository.read('SUBJECT', 'subj-err');
    assert.equal(finalRow?.version, 3);
    assert.equal(finalRow?.syncStatus, 'synced');
    assert.equal(finalRow?.value.name, 'Server Valid Name');
    assert.deepEqual(await repository.listUnresolved('SUBJECT'), []);
  } finally {
    sql.close();
  }
});

test('useSyncStore.resetOfflineData clears overview/focus SQLite tables, refreshes pomodoroStore offline, and emits STATS', async () => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { usePomodoroStore } = await import('../src/store/usePomodoroStore.ts');
  const { getLocalRepository, getFocusSessionRepository, getOverviewRepository } = await import('../src/services/localDb.ts');
  const { subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts');

  const storageMap = new Map();
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });

  const pinia = createPinia();
  setActivePinia(pinia);
  const emittedTypes = [];
  const unsubscribe = subscribeProjectionChange((change) => {
    emittedTypes.push(...change.resourceTypes);
  });

  try {
    const userId = `offline-reset-user-${Date.now()}`;
    const deviceId = `offline-reset-device-${Date.now()}`;
    const authStore = useAuthStore();
    authStore.setSession({
      user: { id: userId, email: 'offline-reset@example.test' },
      tokens: { accessToken: 'tok-reset', refreshToken: 'ref-reset' },
      sessionId: 'sess-reset',
      serverDeviceId: deviceId,
    });

    const repository = await getLocalRepository(userId, deviceId);
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'sub-reset-offline',
      value: { id: 'sub-reset-offline', name: 'Local Offline Subject', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-reset-offline',
        resourceType: 'SUBJECT',
        resourceId: 'sub-reset-offline',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { name: 'Local Offline Subject' },
      },
    });

    const focusRepo = await getFocusSessionRepository(userId, deviceId);
    const nowMs = Date.now();
    await focusRepo.finalize({
      phase: 'focus',
      completedInCycle: 1,
      phaseDurationSeconds: 1500,
      elapsedBeforeRunMs: 0,
      runStartedAtMs: null,
      activeSession: null,
      durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
    }, {
      clientSessionId: 'cli-focus-reset-1',
      taskId: null,
      startedAt: new Date(nowMs - 1500_000).toISOString(),
      endedAt: new Date(nowMs).toISOString(),
      durationSeconds: 1500,
      completed: true,
    });

    const overviewRepo = await getOverviewRepository(userId, deviceId);
    await overviewRepo.saveSubjectOverviewPart({
      subjectId: 'sub-reset-offline',
      mode: 'ALL',
      inputFingerprint: 'fp-reset-1',
      response: {
        schemaVersion: 2,
        title: 'Offline Overview',
        outlineMarkdown: '- Item 1',
        summaryMarkdown: 'Offline summary',
      },
    });
    await overviewRepo.saveOverviewSyncState({
      scopeType: 'SUBJECT',
      scopeId: 'sub-reset-offline',
      revisionKey: 'subject-v1',
      version: 2,
      outlineVersion: 2,
      summaryVersion: 2,
      outlineSourceManifest: null,
      summarySourceManifest: null,
      outlineInputFingerprint: 'fp-reset-1',
      summaryInputFingerprint: 'fp-reset-1',
      updatedAt: '2026-11-19T00:00:00Z',
    });

    const pomodoroStore = usePomodoroStore();
    await pomodoroStore.refreshSessionsFromStorage();
    assert.equal(pomodoroStore.localSessions.length, 1);
    assert.equal(pomodoroStore.pendingSessions.length, 1);
    assert.equal((await overviewRepo.listCachedOverviews()).length, 1);
    assert.equal((await overviewRepo.listOverviewOutbox()).length, 1);
    assert.ok(await overviewRepo.getOverviewSyncState('SUBJECT', 'sub-reset-offline', 'subject-v1'));

    const syncStore = useSyncStore();
    await syncStore.resetOfflineData();

    assert.equal(pomodoroStore.localSessions.length, 0);
    assert.equal(pomodoroStore.pendingSessions.length, 0);
    assert.equal(pomodoroStore.focusSecondsToday, 0);
    assert.equal(pomodoroStore.completedToday, 0);
    assert.equal(emittedTypes.includes('STATS'), true);
    assert.equal(emittedTypes.includes('SUBJECT'), true);
    assert.equal(emittedTypes.includes('REVIEW_STATE'), true);
    assert.equal(syncStore.resetRequired, true);
    const postResetFocusRepo = await getFocusSessionRepository(userId, deviceId);
    const postResetOverviewRepo = await getOverviewRepository(userId, deviceId);
    const postResetRepo = await getLocalRepository(userId, deviceId);
    assert.deepEqual(await postResetFocusRepo.listAllAccountSessions(), []);
    assert.deepEqual(await postResetFocusRepo.listPending(), []);
    assert.deepEqual(await postResetOverviewRepo.listCachedOverviews(), []);
    assert.deepEqual(await postResetOverviewRepo.listOverviewOutbox(), []);
    assert.equal(await postResetOverviewRepo.getOverviewSyncState('SUBJECT', 'sub-reset-offline', 'subject-v1'), null);
    assert.equal(await postResetRepo.read('SUBJECT', 'sub-reset-offline'), null);
    assert.equal((await postResetRepo.getSyncState()).resetRequired, true);
  } finally {
    unsubscribe();
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  }
});

test('replaceSnapshotPreservingPending keeps DRAFT source rows and local assets intact', async () => {
  const { createLocalRepository } = await import('../src/services/localRepository.ts');
  const { LocalAssetRepository } = await import('../src/services/localAssetRepository.ts');
  const sqlite = await createTestSqlDatabase();
  try {
    const userId = 'snap-draft-user';
    const deviceId = 'snap-draft-dev';
    const repo = createLocalRepository(userId, deviceId, { sql: sqlite, now: () => '2026-10-08T00:00:00.000Z' });
    const assetRepo = new LocalAssetRepository(userId, deviceId, { sql: sqlite, now: () => '2026-10-08T00:00:00.000Z' });

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: 'S1' }, { version: 1 });
    await repo.upsert('ASSET', 'asset-1', { id: 'asset-1', originalName: 'local.pdf', sizeBytes: 123, status: 'READY' }, { version: 1 });
    await repo.upsert('SOURCE', 'draft-src-1', {
      id: 'draft-src-1', subjectId: 'sub-1', type: 'FILE', title: 'Draft PDF', localAssetId: 'local-asset-1', localSourceId: 'draft-src-1',
    }, { version: 0, syncStatus: 'pending' });
    await assetRepo.createAssetFile({ localAssetId: 'local-asset-1', originalName: 'local.pdf', mimeType: 'application/pdf', sizeBytes: 123, sha256: 'a'.repeat(64) });
    await assetRepo.createSourceDraft({
      localSourceId: 'draft-src-1', localAssetId: 'local-asset-1', subjectId: 'sub-1', title: 'Draft PDF',
      localContentRevision: '11111111-1111-4111-8111-111111111111',
    });

    await repo.replaceSnapshotPreservingPending([
      { resourceType: 'SUBJECT', resourceId: 'sub-1', version: 2, deletedAt: null, value: { id: 'sub-1', name: 'S1 Cloud' } },
      { resourceType: 'SOURCE', resourceId: 'cloud-src-1', version: 1, deletedAt: null, value: { id: 'cloud-src-1', subjectId: 'sub-1', type: 'TEXT', title: 'Cloud Note' } },
    ]);

    const draftSource = await repo.read('SOURCE', 'draft-src-1');
    const keptAsset = await repo.read('ASSET', 'asset-1');
    const cloudSource = await repo.read('SOURCE', 'cloud-src-1');
    assert.ok(draftSource, 'DRAFT source row must survive snapshot replacement without a SOURCE mutation');
    assert.equal(draftSource.value.title, 'Draft PDF');
    assert.ok(keptAsset, 'ASSETS rows must not be wiped during snapshot replacement');
    assert.equal(keptAsset.value.originalName, 'local.pdf');
    assert.ok(cloudSource);
  } finally {
    sqlite.close();
  }
});

test('useSyncStore.resetOfflineData cancels/awaits in-flight sync cycle, wipes derived tables, and resets Pinia stores', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts');
  const { useReviewStore } = await import('../src/store/useReviewStore.ts');
  const { useAssetStore } = await import('../src/store/useAssetStore.ts');
  const { useStatsStore } = await import('../src/store/useStatsStore.ts');
  const { useNoteStore } = await import('../src/store/useNoteStore.ts');
  const { usePomodoroStore } = await import('../src/store/usePomodoroStore.ts');
  const { getLocalRepository, localDb, getLocalAssetRepository, getDocumentProcessingJobRepository } = await import('../src/services/localDb.ts');
  const { LocalParsedDocumentRepository } = await import('../src/services/localParsedDocumentRepository.ts');

  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    activeRequestAdapter = originalAdapter;
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  let online = false;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: online }),
  });

  const pinia = createPinia();
  setActivePinia(pinia);
  let userId = '';
  let deviceId = '';
  try {
    userId = `race-reset-user-${Date.now()}`;
    deviceId = `race-reset-dev-${Date.now()}`;
    const authStore = useAuthStore();
    authStore.setSession({
      user: { id: userId, email: 'race-reset@example.test' },
      tokens: { accessToken: 'tok-1', refreshToken: 'ref-1' },
      sessionId: 'sess-1',
      serverDeviceId: deviceId,
    });

    const repo = await getLocalRepository(userId, deviceId);
    const assetRepo = await getLocalAssetRepository(userId, deviceId);
    const jobRepo = await getDocumentProcessingJobRepository(userId, deviceId);
    const sql = await localDb.init();
    const parsedRepo = new LocalParsedDocumentRepository(userId, deviceId, { sql, schemaReady: Promise.resolve() });

    await repo.upsert('SUBJECT', 'sub-r1', { id: 'sub-r1', name: 'Old Subj', version: 1 }, { version: 1 });
    await repo.saveCursor('cur-stale', false);
    await assetRepo.createAssetFile({ localAssetId: 'la-1', originalName: 'f.pdf', mimeType: 'application/pdf', sizeBytes: 5, sha256: 'b'.repeat(64) });
    await assetRepo.createSourceDraft({ localSourceId: 'ls-1', localAssetId: 'la-1', subjectId: 'sub-r1', title: 'f.pdf', localContentRevision: '22222222-2222-4222-8222-222222222222' });
    await assetRepo.enqueueSyncJob('la-1');
    await parsedRepo.create({
      localSourceId: 'ls-1',
      localAssetId: 'la-1',
      localContentRevision: '22222222-2222-4222-8222-222222222222',
      sourceAssetSha256: 'b'.repeat(64),
      parserId: 'pdf',
      parserVersion: '1',
      normalizationVersion: '1',
    });
    await jobRepo.create({ jobId: 'job-1', sourceId: 's-1', ingestionRevision: 'rev-1' });

    const subjectStore = useSubjectStore();
    const reviewStore = useReviewStore();
    const assetStore = useAssetStore();
    const statsStore = useStatsStore();
    const noteStore = useNoteStore();
    const pomodoroStore = usePomodoroStore();

    await subjectStore.loadSubjects();
    await noteStore.loadLocalNotes();
    await noteStore.syncOverviewToInitialNote({ subjectId: 'sub-r1', scope: 'SUBJECT', title: 'Old Subj', outlineMarkdown: 'Out', summaryMarkdown: 'Sum' });
    await statsStore.loadOverview();
    await pomodoroStore.start();
    assert.equal(subjectStore.subjects.length, 1);
    assert.equal(noteStore.notes.length, 1);
    assert.equal(pomodoroStore.isRunning, true);
    reviewStore.subjectStatesBySubjectId['sub-r1'] = [{
      knowledgeBlockId: 'kb-1',
      subjectId: 'sub-r1',
      knowledgeBlockVersion: 1,
      state: 'REVIEW',
      difficulty: 5.0,
      stability: 5.0,
      dueAt: '2026-10-08T00:00:00.000Z',
      lastReviewedAt: '2026-10-05T00:00:00.000Z',
      reps: 1,
      lapses: 0,
      lastEventId: null,
      contentHash: 'a'.repeat(64),
      syncSeq: 1,
      version: 1,
      updatedAt: '2026-10-05T00:00:00.000Z',
    }];
    assetStore.assets.push({ id: 'asset-mem-1', originalName: 'x.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: 'c'.repeat(64), status: 'READY' });
    assert.ok(storageMap.has(`auralis:note-ai-baselines:${userId}:${deviceId}`));

    const pullStarted = createDeferred();
    const pullRelease = createDeferred();
    let syncStep = 0;
    activeRequestAdapter = async (config) => {
      syncStep += 1;
      if (config.url?.includes('/api/sync/pull')) {
        pullStarted.resolve();
        await pullRelease.promise;
        return axiosResponse(config, {
          changes: [{ resourceType: 'SUBJECT', resourceId: 'sub-stale', mutationType: 'CREATE', version: 1, deletedAt: null, payload: { id: 'sub-stale', name: 'Stale' } }],
          nextCursor: 'cur-stale-win',
          hasMore: false,
          resetRequired: false,
        });
      }
      if (config.url?.includes('/api/overview-results/subjects/status')) {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
      const subjectIds = Array.isArray(body?.subjectIds) ? body.subjectIds : []
      return axiosResponse(config, {
        items: subjectIds.map((subjectId) => ({ subjectId, status: 'MISSING' })),
      });
    }
    if (config.url?.includes('/api/sync/push')) {
        return axiosResponse(config, { results: [], serverCursor: 'cur-stale' });
      }
      return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
    };

    const syncStore = useSyncStore();
    online = true;
    const inFlight = syncStore.flushNow();
    await waitForSignal(pullStarted.promise, 'in-flight pull start');

    online = false;
    const resetting = syncStore.resetOfflineData();
    await new Promise((resolve) => setTimeout(resolve, 15));
    // Reset waits for in-flight sync cycle to unwind; resolve stale HTTP response now.
    pullRelease.resolve();
    await resetting;
    await inFlight.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));

    const postResetRepo = await getLocalRepository(userId, deviceId);
    assert.equal(await postResetRepo.read('SUBJECT', 'sub-stale'), null, 'interrupted pre-reset sync must not commit stale remote changes after reset');
    assert.equal(await postResetRepo.read('SUBJECT', 'sub-r1'), null);
    assert.deepEqual(await sql.select('SELECT * FROM local_source_drafts WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);
    assert.deepEqual(await sql.select('SELECT * FROM local_asset_sync_jobs WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);
    assert.deepEqual(await sql.select('SELECT * FROM local_asset_files WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);
    assert.deepEqual(await sql.select('SELECT * FROM local_parsed_documents WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);
    assert.deepEqual(await sql.select('SELECT * FROM document_processing_jobs WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);
    assert.deepEqual(await sql.select('SELECT * FROM pomodoro_timer_state WHERE user_id = $1 AND device_id = $2', [userId, deviceId]), []);

    assert.deepEqual(subjectStore.subjects, []);
    assert.deepEqual(noteStore.notes, []);
    assert.equal(storageMap.has(`auralis:note-ai-baselines:${userId}:${deviceId}`), false);
    assert.deepEqual(reviewStore.subjectStatesBySubjectId, {});
    assert.deepEqual(assetStore.assets, []);
    assert.equal(statsStore.overview.activeSources, 0);
    assert.equal(pomodoroStore.isRunning, false);
    assert.equal(pomodoroStore.runtime.activeSession, null);
  } finally {
    const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');
    if (userId && deviceId) await releaseLocalAssetSyncQueueAndWait(userId, deviceId);
    disposePinia(pinia);
  }
});

test('useSyncStore.resetOfflineData restores activeSyncScope and clears isSyncing when resetOfflineStorage throws', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { getLocalRepository } = await import('../src/services/localDb.ts');

  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalResetOfflineStorage = LocalRepository.prototype.resetOfflineStorage;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let online = false;
  let userId = '';
  let deviceId = '';
  const pinia = createPinia();

  t.after(async () => {
    const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');
    if (userId && deviceId) await releaseLocalAssetSyncQueueAndWait(userId, deviceId);
    LocalRepository.prototype.resetOfflineStorage = originalResetOfflineStorage;
    activeRequestAdapter = originalAdapter;
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: online }),
  });

  setActivePinia(pinia);
  userId = `reset-err-user-${Date.now()}`;
  deviceId = `reset-err-dev-${Date.now()}`;
  useAuthStore().setSession({
    user: { id: userId, email: 'reset-err@example.test' },
    tokens: { accessToken: 'tok-err', refreshToken: 'ref-err' },
    sessionId: 'sess-err',
    serverDeviceId: deviceId,
  });

  let shouldFailReset = true;
  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    if (shouldFailReset) {
      shouldFailReset = false;
      throw new Error('DISK_IO_BUSY');
    }
    return originalResetOfflineStorage.apply(this, args);
  };

  let pullCalled = false;
  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/sync/pull')) {
      pullCalled = true;
      return axiosResponse(config, {
        changes: [],
        nextCursor: 'cur-after-recovery',
        hasMore: false,
        resetRequired: false,
      });
    }
    if (config.url?.includes('/api/sync/snapshot/pages')) {
      return axiosResponse(config, { latestCursor: 'cur-after-recovery', resourceType: config.params?.resourceType ?? 'SUBJECT', items: [], nextCursor: null, hasMore: false });
    }
    return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
  };

  const repo = await getLocalRepository(userId, deviceId);
  await repo.saveCursor('cur-before-fail', false);

  const syncStore = useSyncStore();
  await assert.rejects(syncStore.resetOfflineData(), /DISK_IO_BUSY/);
  assert.equal(syncStore.isSyncing, false);

  online = true;
  await syncStore.flushNow();
  assert.equal(pullCalled, true, 'activeSyncScope must be restored in finally so subsequent flushes still run');
});

test('useSyncStore.resetOfflineData drains in-flight Pomodoro remote pull before wiping SQLite', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { usePomodoroStore } = await import('../src/store/usePomodoroStore.ts');
  const { getFocusSessionRepository } = await import('../src/services/localDb.ts');

  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let online = true;
  let userId = '';
  let deviceId = '';
  const pinia = createPinia();

  t.after(async () => {
    const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');
    if (userId && deviceId) await releaseLocalAssetSyncQueueAndWait(userId, deviceId);
    activeRequestAdapter = originalAdapter;
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: online }),
  });

  setActivePinia(pinia);
  userId = `reset-pomo-drain-user-${Date.now()}`;
  deviceId = `reset-pomo-drain-dev-${Date.now()}`;
  useAuthStore().setSession({
    user: { id: userId, email: 'reset-pomo@example.test' },
    tokens: { accessToken: 'tok-pomo', refreshToken: 'ref-pomo' },
    sessionId: 'sess-pomo',
    serverDeviceId: deviceId,
  });

  const focusPullStarted = createDeferred();
  const releaseFocusPull = createDeferred();
  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/focus-sessions')) {
      focusPullStarted.resolve();
      await releaseFocusPull.promise;
      return axiosResponse(config, {
        items: [{
          id: 'srv-focus-stale-7',
          userSeq: 7,
          clientSessionId: 'cli-focus-stale-7',
          taskId: null,
          startedAt: '2026-10-08T10:00:00.000Z',
          endedAt: '2026-10-08T10:25:00.000Z',
          durationSeconds: 1500,
          completed: true,
          createdAt: '2026-10-08T10:25:00.000Z',
        }],
        nextSeq: 7,
        hasMore: false,
      });
    }
    return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
  };

  const { getActivePcSessionRuntime } = await import('../src/services/sessionRuntime.ts');
  const pomodoroStore = usePomodoroStore();
  const syncStore = useSyncStore();
  await pomodoroStore.initialize();
  const activeRuntime = getActivePcSessionRuntime();
  assert.ok(activeRuntime);
  const inFlightPull = activeRuntime.focusSyncService.pullRemoteSessions(activeRuntime.scopeTicket).catch(() => ({ pulled: 0 }));
  await waitForSignal(focusPullStarted.promise, 'in-flight Pomodoro pull start');

  online = false;
  const resetting = syncStore.resetOfflineData();
  await new Promise((resolve) => setTimeout(resolve, 15));
  releaseFocusPull.resolve();
  await resetting;
  await inFlightPull;
  await new Promise((resolve) => setTimeout(resolve, 20));

  const focusRepo = await getFocusSessionRepository(userId, deviceId);
  assert.deepEqual(await focusRepo.listAllAccountSessions(), [],
    'in-flight Pomodoro pull must drain before resetOfflineStorage() so stale sessions do not repopulate SQLite');
  assert.equal(await focusRepo.getFocusSyncSeq(), null,
    'focus_sync_seq must remain cleared after resetOfflineStorage()');
  assert.deepEqual(pomodoroStore.localSessions, []);
});

test('runSyncCycle emits rejectedSubjectCreates and SUBJECT change on rejected or conflicted SUBJECT CREATE', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('subj-create-reject-user', 'subj-create-reject-dev', {
      sql,
      now: () => '2026-12-02T10:00:00Z',
    });
    await repository.saveCursor('cursor-sc-1', false);

    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subj-dup-1',
      value: { id: 'subj-dup-1', name: 'Calculus Conflict', description: '', iconKey: 'book', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-subj-create-conflict',
        resourceType: 'SUBJECT',
        resourceId: 'subj-dup-1',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { name: 'Calculus Conflict', iconKey: 'book' },
      },
    });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subj-bad-2',
      value: { id: 'subj-bad-2', name: 'Bad Name\0', description: '', iconKey: 'book', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-subj-create-reject',
        resourceType: 'SUBJECT',
        resourceId: 'subj-bad-2',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { name: 'Bad Name\0', iconKey: 'book' },
      },
    });

    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'subj-create-reject-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => ({
              clientMutationId: m.clientMutationId,
              decision: m.resourceId === 'subj-dup-1' ? 'CONFLICT' : 'REJECTED',
              resourceType: 'SUBJECT',
              resourceId: m.resourceId,
              mutationType: 'CREATE',
              code: m.resourceId === 'subj-dup-1' ? 'SUBJECT_NAME_EXISTS' : 'VALIDATION_FAILED',
              current: null,
            })),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          throw new Error('unexpected snapshot');
        },
      },
    });

    assert.equal(result.changedResourceTypes.has('SUBJECT'), true);
    assert.deepEqual(result.rejectedSubjectCreates, [
      { id: 'subj-dup-1', name: 'Calculus Conflict', code: 'SUBJECT_NAME_EXISTS' },
      { id: 'subj-bad-2', name: 'Bad Name\0', code: 'VALIDATION_FAILED' },
    ]);
    assert.deepEqual(await repository.listUnresolved('SUBJECT'), []);
  } finally {
    sql.close();
  }
});

test('runSyncCycle converges conflicted/rejected SOURCE UPDATE, DELETE, and CREATE mutations to server authority (A-F1)', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('source-sync-user', 'source-sync-dev', {
      sql,
      now: () => '2026-12-03T10:00:00Z',
    });
    await repository.saveCursor('cursor-src-1', false);

    // Seed 1) SOURCE UPDATE conflict with inline snapshot; 2) SOURCE DELETE rejection without inline current; 3) SOURCE CREATE rejection
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-inline-upd',
      value: { id: 'src-inline-upd', subjectId: 'sub-1', type: 'FILE', title: 'Local Rename', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-src-inline-upd',
        resourceType: 'SOURCE',
        resourceId: 'src-inline-upd',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { title: 'Local Rename' },
      },
    });
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-snap-del',
      value: { id: 'src-snap-del', subjectId: 'sub-1', type: 'FILE', title: 'Keep Alive On Server', version: 4, deletedAt: '2026-12-03T10:00:00Z' },
      version: 4,
      deletedAt: '2026-12-03T10:00:00Z',
      mutation: {
        clientMutationId: 'm-src-snap-del',
        resourceType: 'SOURCE',
        resourceId: 'src-snap-del',
        mutationType: 'DELETE',
        baseVersion: 4,
        payload: { id: 'src-snap-del' },
      },
    });
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-create-rej',
      value: { id: 'src-create-rej', subjectId: 'sub-deleted', type: 'FILE', title: 'Orphan Upload', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-src-create-rej',
        resourceType: 'SOURCE',
        resourceId: 'src-create-rej',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: 'src-create-rej', subjectId: 'sub-deleted', type: 'FILE', title: 'Orphan Upload', baseVersion: 0 },
      },
    });

    const serverInlineSource = {
      id: 'src-inline-upd',
      subjectId: 'sub-1',
      type: 'FILE',
      title: 'Server Authority Title',
      ingestionStatus: 'READY',
      version: 5,
      deletedAt: null,
    };
    const serverSnapshotSource = {
      id: 'src-snap-del',
      subjectId: 'sub-1',
      type: 'FILE',
      title: 'Keep Alive On Server',
      ingestionStatus: 'READY',
      version: 6,
      deletedAt: null,
    };
    let snapshotCalls = 0;

    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'source-sync-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => {
              if (m.resourceId === 'src-inline-upd') {
                return {
                  clientMutationId: m.clientMutationId,
                  decision: 'CONFLICT',
                  resourceType: 'SOURCE',
                  resourceId: m.resourceId,
                  mutationType: 'UPDATE',
                  code: 'RESOURCE_VERSION_CONFLICT',
                  current: serverInlineSource,
                };
              }
              if (m.resourceId === 'src-snap-del') {
                return {
                  clientMutationId: m.clientMutationId,
                  decision: 'REJECTED',
                  resourceType: 'SOURCE',
                  resourceId: m.resourceId,
                  mutationType: 'DELETE',
                  code: 'MUTATION_REJECTED',
                  current: null,
                };
              }
              return {
                clientMutationId: m.clientMutationId,
                decision: 'REJECTED',
                resourceType: 'SOURCE',
                resourceId: m.resourceId,
                mutationType: 'CREATE',
                code: 'RESOURCE_DELETED',
                current: null,
              };
            }),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          snapshotCalls += 1;
          return {
            snapshotCursor: 'cursor-src-snap-2',
            subjects: [],
            sources: [serverInlineSource, serverSnapshotSource],
            knowledgeBlocks: [],
            tasks: [],
            notes: [],
          };
        },
      },
    });

    assert.equal(snapshotCalls, 1);
    assert.equal(result.changedResourceTypes.has('SOURCE'), true);
    assert.deepEqual(await repository.listUnresolved('SOURCE'), []);

    const convergedInline = await repository.read('SOURCE', 'src-inline-upd');
    assert.equal(convergedInline?.syncStatus, 'synced');
    assert.equal(convergedInline?.version, 5);
    assert.equal(convergedInline?.value?.title, 'Server Authority Title');

    const convergedSnapshot = await repository.read('SOURCE', 'src-snap-del');
    assert.equal(convergedSnapshot?.syncStatus, 'synced');
    assert.equal(convergedSnapshot?.version, 6);
    assert.equal(convergedSnapshot?.deletedAt, null);

    // After getSnapshot convergence removes stale synced-only rows not in server snapshot,
    // verify standalone SOURCE CREATE rejection tombstones locally when push settles without a snapshot reset.
    assert.equal(await repository.read('SOURCE', 'src-create-rej'), null);

    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-create-rej-2',
      value: { id: 'src-create-rej-2', subjectId: 'sub-deleted', type: 'FILE', title: 'Orphan Upload 2', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-src-create-rej-2',
        resourceType: 'SOURCE',
        resourceId: 'src-create-rej-2',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: 'src-create-rej-2', subjectId: 'sub-deleted', type: 'FILE', title: 'Orphan Upload 2', baseVersion: 0 },
      },
    });
    const pushOnlyResult = await runSyncCycle({
      repository,
      serverDeviceId: 'source-sync-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => ({
              clientMutationId: m.clientMutationId,
              decision: 'REJECTED',
              resourceType: 'SOURCE',
              resourceId: m.resourceId,
              mutationType: 'CREATE',
              code: 'RESOURCE_DELETED',
              current: null,
            })),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          throw new Error('unexpected snapshot');
        },
      },
    });
    assert.equal(pushOnlyResult.changedResourceTypes.has('SOURCE'), true);
    assert.deepEqual(await repository.listUnresolved('SOURCE'), []);
    const rejectedCreate = await repository.read('SOURCE', 'src-create-rej-2');
    assert.equal(rejectedCreate?.syncStatus, 'synced');
    assert.notEqual(rejectedCreate?.deletedAt, null);
  } finally {
    sql.close();
  }
});

test('runSyncCycle restores live SOURCE on SOURCE UPDATE RESOURCE_NOT_FOUND when target subject was deleted (A-F1)', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('source-notfound-user', 'source-notfound-dev', {
      sql,
      now: () => '2026-12-03T11:00:00Z',
    });
    await repository.saveCursor('cursor-nf-1', false);

    // 1) Move SOURCE to a deleted target subject -> server rejects with RESOURCE_NOT_FOUND, current: null, but SOURCE stays alive in snapshot
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-live-move',
      value: { id: 'src-live-move', subjectId: 'sub-deleted', type: 'FILE', title: 'Live File', version: 3 },
      version: 3,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-src-live-move',
        resourceType: 'SOURCE',
        resourceId: 'src-live-move',
        mutationType: 'UPDATE',
        baseVersion: 3,
        payload: { subjectId: 'sub-deleted', title: 'Live File', baseVersion: 3 },
      },
    });

    const authoritativeSource = {
      id: 'src-live-move',
      subjectId: 'sub-original',
      type: 'FILE',
      title: 'Live File',
      ingestionStatus: 'READY',
      version: 3,
      deletedAt: null,
    };

    const resLive = await runSyncCycle({
      repository,
      serverDeviceId: 'source-notfound-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => ({
              clientMutationId: m.clientMutationId,
              decision: 'REJECTED',
              resourceType: 'SOURCE',
              resourceId: m.resourceId,
              mutationType: 'UPDATE',
              code: 'RESOURCE_NOT_FOUND',
              current: null,
            })),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          return {
            snapshotCursor: 'cursor-nf-2',
            subjects: [],
            sources: [authoritativeSource],
            knowledgeBlocks: [],
            tasks: [],
            notes: [],
          };
        },
      },
    });

    assert.equal(resLive.changedResourceTypes.has('SOURCE'), true);
    assert.deepEqual(await repository.listUnresolved('SOURCE'), []);
    const restored = await repository.read('SOURCE', 'src-live-move');
    assert.equal(restored?.syncStatus, 'synced');
    assert.equal(restored?.deletedAt, null);
    assert.equal(restored?.value?.subjectId, 'sub-original');

    // 2) Update SOURCE that truly no longer exists on server -> snapshot lacks it, so local row is cleared/tombstoned
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: 'src-gone',
      value: { id: 'src-gone', subjectId: 'sub-original', type: 'FILE', title: 'Renamed Locally', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-src-gone',
        resourceType: 'SOURCE',
        resourceId: 'src-gone',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { subjectId: 'sub-original', title: 'Renamed Locally', baseVersion: 2 },
      },
    });

    await runSyncCycle({
      repository,
      serverDeviceId: 'source-notfound-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => ({
              clientMutationId: m.clientMutationId,
              decision: 'REJECTED',
              resourceType: 'SOURCE',
              resourceId: m.resourceId,
              mutationType: 'UPDATE',
              code: 'RESOURCE_NOT_FOUND',
              current: null,
            })),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          return {
            snapshotCursor: 'cursor-nf-3',
            subjects: [],
            sources: [authoritativeSource],
            knowledgeBlocks: [],
            tasks: [],
            notes: [],
          };
        },
      },
    });

    assert.deepEqual(await repository.listUnresolved('SOURCE'), []);
    assert.equal(await repository.read('SOURCE', 'src-gone'), null);
  } finally {
    sql.close();
  }
});

test('resetOverviewScopeLifecycle fences both generation-0 and previously-deleted pre-reset overview tokens', async () => {
  const { OverviewRepository, resetOverviewScopeLifecycle } = await import('../src/services/overviewRepository.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repo = new OverviewRepository('overview-reset-u', 'overview-reset-dev', { sql });
    await repo.saveFileOverviewPart({
      sourceId: 'src-gen0',
      ingestionRevision: 'rev-1',
      mode: 'ALL',
      response: { schemaVersion: 2, title: 'T0', outlineMarkdown: '- a', summaryMarkdown: 's0' },
    });
    const gen0Token = repo.captureScopeFenceToken('FILE', 'src-gen0');
    const ticket = repo.beginScopeDeletion('SUBJECT', 'sub-genN');
    repo.cancelScopeDeletion(ticket);
    const genNToken = repo.captureScopeFenceToken('SUBJECT', 'sub-genN');

    assert.equal(repo.isScopeFenceTokenCurrent(gen0Token), true);
    assert.equal(repo.isScopeFenceTokenCurrent(genNToken), true);

    resetOverviewScopeLifecycle(repo.userId, repo.serverDeviceId);

    assert.equal(repo.isScopeFenceTokenCurrent(gen0Token), false, 'generation-0 token captured before reset must be invalidated');
    assert.equal(repo.isScopeFenceTokenCurrent(genNToken), false, 'generation-N token captured before reset must be invalidated');

    const postResetToken = repo.captureScopeFenceToken('FILE', 'src-gen0');
    assert.equal(repo.isScopeFenceTokenCurrent(postResetToken), true, 'post-reset tokens must remain valid');
  } finally {
    sql.close();
  }
});

test('useSyncStore.resetOfflineData stops document runtime before wiping assets, skips native purge on reset failure, and localizes reviewSyncError', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore, attachOfflineResetRuntime } = await import('../src/store/useSyncStore.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { LocalAssetService } = await import('../src/services/localAssetService.ts');
  const { getLocalRepository, getLocalAssetRepository, getScopedSqlDatabase } = await import('../src/services/localDb.ts');
  const { ReviewSyncService } = await import('../src/services/reviewSyncService.ts');
  const { setLocale } = await import('../src/i18n.ts');

  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalReviewSync = ReviewSyncService.prototype.syncAllPending;
  const originalResetOfflineStorage = LocalRepository.prototype.resetOfflineStorage;
  const originalPurgeNative = LocalAssetService.prototype.purgeNativeAssetsForReset;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let online = false;
  let userId = '';
  let deviceId = '';
  const pinia = createPinia();

  t.after(() => {
    attachOfflineResetRuntime(null);
    ReviewSyncService.prototype.syncAllPending = originalReviewSync;
    LocalRepository.prototype.resetOfflineStorage = originalResetOfflineStorage;
    LocalAssetService.prototype.purgeNativeAssetsForReset = originalPurgeNative;
    activeRequestAdapter = originalAdapter;
    setLocale('zh-CN');
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: online }),
  });

  setActivePinia(pinia);
  userId = `reset-hooks-user-${Date.now()}`;
  deviceId = `reset-hooks-dev-${Date.now()}`;
  useAuthStore().setSession({
    user: { id: userId, email: 'hooks@example.test' },
    tokens: { accessToken: 'tok-hooks', refreshToken: 'ref-hooks' },
    sessionId: 'sess-hooks',
    serverDeviceId: deviceId,
  });

  const events = [];
  attachOfflineResetRuntime({
    stopForReset: async () => {
      events.push('stopForReset');
      return async () => {
        events.push('restartRuntime');
      };
    },
  });

  const assetRepo = await getLocalAssetRepository(userId, deviceId);
  await assetRepo.createAssetFile({ localAssetId: 'la-purge-1', originalName: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64) });
  await getLocalRepository(userId, deviceId);

  const purgedBatches = [];
  LocalAssetService.prototype.purgeNativeAssetsForReset = async function (ids) {
    events.push(`purgeNative:${ids.join(',')}`);
    purgedBatches.push([...ids]);
  };

  // 1. Failing resetOfflineStorage must NOT purge native files and still restarts runtime
  let throwOnce = true;
  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    events.push('resetOfflineStorage');
    if (throwOnce) {
      throwOnce = false;
      throw new Error('DISK_IO_BUSY');
    }
    return originalResetOfflineStorage.apply(this, args);
  };

  const syncStore = useSyncStore();
  await assert.rejects(syncStore.resetOfflineData(), /DISK_IO_BUSY/);
  assert.deepEqual(events, ['stopForReset', 'resetOfflineStorage', 'restartRuntime']);
  assert.equal(purgedBatches.length, 0);

  // 2. Successful reset stops runtime BEFORE resetOfflineStorage, purges local_asset_files & native files AFTER, then restarts
  events.length = 0;
  await syncStore.resetOfflineData();
  assert.deepEqual(events, ['stopForReset', 'resetOfflineStorage', 'purgeNative:la-purge-1', 'restartRuntime']);
  assert.deepEqual(
    await getScopedSqlDatabase(userId, deviceId).select('SELECT * FROM local_asset_files WHERE user_id = $1 AND device_id = $2', [userId, deviceId]),
    [],
  );

  // 3. reviewSyncError updates dynamically across locales
  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/sync/snapshot/pages')) {
      return axiosResponse(config, { latestCursor: 'cur-loc', resourceType: config.params?.resourceType ?? 'SUBJECT', items: [], nextCursor: null, hasMore: false });
    }
    if (config.url?.includes('/api/sync/pull')) {
      return axiosResponse(config, { changes: [], nextCursor: 'cur-loc', hasMore: false, resetRequired: false });
    }
    if (config.url?.includes('/api/overview-results/subjects/status')) {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
      const subjectIds = Array.isArray(body?.subjectIds) ? body.subjectIds : []
      return axiosResponse(config, {
        items: subjectIds.map((subjectId) => ({ subjectId, status: 'MISSING' })),
      });
    }
    if (config.url?.includes('/api/sync/push')) {
      return axiosResponse(config, { results: [], serverCursor: 'cur-loc' });
    }
    return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
  };
  online = true;
  ReviewSyncService.prototype.syncAllPending = async () => ({ protocolBlocked: true, conflictCount: 0 });
  await syncStore.flushNow();
  setLocale('zh-CN');
  assert.match(syncStore.reviewSyncError, /复习同步协议 v2/);
  setLocale('en');
  assert.match(syncStore.reviewSyncError, /review sync protocol v2/);
  setLocale('ja');
  assert.match(syncStore.reviewSyncError, /復習同期プロトコル v2/);
});

test('performRefresh preserves rotated refresh token when sync scope is invalidated mid-refresh without logout (A7)', async () => {
  const { setActivePinia, createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { default: requestInstance, SyncScopeChangedError } = await import('../src/api/request.ts');
  setActivePinia(createPinia());
  const authStore = useAuthStore();
  authStore.setSession({
    user: { id: 'user-reset-mid-refresh', email: 'reset-mid-refresh@example.test', hasAvatar: false },
    tokens: { accessToken: 'access-old', refreshToken: 'refresh-old' },
    sessionId: 'session-old',
    serverDeviceId: 'device-reset-mid-refresh',
  });

  let syncEpoch = 1;
  const syncScope = {
    key: Symbol('sync-epoch-reset'),
    isCurrent: () => syncEpoch === 1,
  };
  const refreshStarted = createDeferred();
  const releaseRefresh = createDeferred();
  const observedTokens = [];
  const originalAdapter = activeRequestAdapter;
  activeRequestAdapter = async (config) => {
    if (config.url === '/api/auth/refresh') {
      assert.equal(requestPayload(config).refreshToken, 'refresh-old');
      refreshStarted.resolve();
      return releaseRefresh.promise;
    }
    if (config.url === '/api/sync/push') {
      return Promise.reject(axiosUnauthorized(config));
    }
    if (config.url === '/api/subjects') {
      observedTokens.push(requestAuthorization(config));
      return axiosResponse(config, []);
    }
    return axiosResponse(config);
  };

  try {
    const syncPushPromise = useSyncApi.pushChanges(
      { serverDeviceId: 'device-reset-mid-refresh', mutations: [] },
      syncScope,
    );
    await waitForSignal(refreshStarted.promise, 'refresh to start for sync scope');
    syncEpoch += 1;
    releaseRefresh.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'access-rotated', refreshToken: 'refresh-rotated' },
      sessionId: 'session-rotated',
    }));

    await assert.rejects(syncPushPromise, (err) => err instanceof SyncScopeChangedError);
    assert.equal(authStore.token, 'access-rotated');
    assert.equal(authStore.refreshToken, 'refresh-rotated');
    assert.equal(authStore.isAuthenticated, true);

    await requestInstance.get('/api/subjects');
    assert.deepEqual(observedTokens, ['Bearer access-rotated']);
  } finally {
    releaseRefresh.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
      tokens: { accessToken: 'access-rotated', refreshToken: 'refresh-rotated' },
      sessionId: 'session-rotated',
    }));
    activeRequestAdapter = originalAdapter;
  }
});

test('runSyncCycle converges SUBJECT UPDATE CONFLICT and NOTE DELETE RESOURCE_VERSION_CONFLICT cleanly (A8)', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('subj-note-conflict-user', 'subj-note-conflict-device', {
      sql,
      now: () => '2026-11-19T02:00:00Z',
    });
    await repository.saveCursor('cursor-sn-1', false);

    await repository.upsert('SUBJECT', 'subj-conflict', {
      id: 'subj-conflict',
      name: 'Original Subject',
      description: 'Orig',
      iconKey: 'book',
      version: 2,
    }, { version: 2, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subj-conflict',
      value: {
        id: 'subj-conflict',
        name: 'Local Rename',
        description: 'Local',
        iconKey: 'book',
        version: 2,
      },
      version: 2,
      deletedAt: null,
      expectedLocalVersion: 2,
      requireActiveResource: true,
      mutation: {
        clientMutationId: 'm-subj-conflict',
        resourceType: 'SUBJECT',
        resourceId: 'subj-conflict',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { name: 'Local Rename', baseVersion: 2 },
      },
    });

    await repository.upsert('NOTE', 'note-del-conflict', {
      id: 'note-del-conflict',
      subjectId: 'subj-conflict',
      sourceId: null,
      noteKind: 'STANDALONE',
      title: 'Existing Note',
      contentMarkdown: 'orig',
      version: 3,
      deletedAt: null,
    }, { version: 3, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'NOTE',
      resourceId: 'note-del-conflict',
      value: {
        id: 'note-del-conflict',
        subjectId: 'subj-conflict',
        sourceId: null,
        noteKind: 'STANDALONE',
        title: 'Existing Note',
        contentMarkdown: 'orig',
        version: 3,
        deletedAt: '2026-11-19T01:30:00Z',
      },
      version: 3,
      deletedAt: '2026-11-19T01:30:00Z',
      expectedLocalVersion: 3,
      requireActiveResource: true,
      mutation: {
        clientMutationId: 'm-note-del-conflict',
        resourceType: 'NOTE',
        resourceId: 'note-del-conflict',
        mutationType: 'DELETE',
        baseVersion: 3,
        payload: { baseVersion: 3 },
      },
    });

    const serverSubject = {
      id: 'subj-conflict',
      name: 'Remote Subject v5',
      description: 'Remote wins',
      iconKey: 'book',
      version: 5,
      deletedAt: null,
    };
    const serverNote = {
      id: 'note-del-conflict',
      subjectId: 'subj-conflict',
      sourceId: null,
      noteKind: 'STANDALONE',
      title: 'Server Restored Note v4',
      contentMarkdown: 'updated remote body',
      version: 4,
      deletedAt: null,
    };

    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'subj-note-conflict-device',
      api: {
        async pushChanges() {
          return {
            results: [
              {
                clientMutationId: 'm-subj-conflict',
                decision: 'CONFLICT',
                resourceType: 'SUBJECT',
                resourceId: 'subj-conflict',
                mutationType: 'UPDATE',
                code: 'RESOURCE_VERSION_CONFLICT',
                current: serverSubject,
              },
              {
                clientMutationId: 'm-note-del-conflict',
                decision: 'CONFLICT',
                resourceType: 'NOTE',
                resourceId: 'note-del-conflict',
                mutationType: 'DELETE',
                code: 'RESOURCE_VERSION_CONFLICT',
                current: serverNote,
              },
            ],
          };
        },
        async pullChanges() {
          return {
            changes: [{
              cursor: 'cursor-sn-2',
              resourceType: 'NOTE',
              resourceId: 'note-del-conflict',
              mutationType: 'UPDATE',
              version: 4,
              deletedAt: null,
              payload: serverNote,
            }],
            nextCursor: 'cursor-sn-2',
            hasMore: false,
            resetRequired: false,
          };
        },
      },
    });

    assert.equal(result.syncError ?? null, null);
    assert.deepEqual(await repository.listUnresolved(), []);
    const storedSubj = await repository.read('SUBJECT', 'subj-conflict');
    assert.equal(storedSubj.version, 5);
    assert.equal(storedSubj.syncStatus, 'synced');
    assert.equal(storedSubj.value.name, 'Remote Subject v5');

  const storedNote = await repository.read('NOTE', 'note-del-conflict');
    assert.equal(storedNote.version, 4);
    assert.equal(storedNote.deletedAt, null);
    assert.equal(storedNote.syncStatus, 'synced');
    assert.equal(storedNote.value.title, 'Server Restored Note v4');
  } finally {
    sql.close();
  }
});

test('useSyncStore.resetOfflineData cancels active asset queue before native purge and deletes job & local-parsed caches (A11)', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { LocalAssetService } = await import('../src/services/localAssetService.ts');
  const { LocalSourceDraftService } = await import('../src/services/localSourceDraftService.ts');
  const { getOrCreateLocalAssetSyncQueue } = await import('../src/services/localAssetSyncQueue.ts');
  const {
    getDocumentProcessingJobRepository,
    getLocalAssetRepository,
    getLocalParsedDocumentRepository,
    getLocalRepository,
  } = await import('../src/services/localDb.ts');

  const pinia = createPinia();
  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalUploadAssetToRemote = LocalAssetService.prototype.uploadAssetToRemote;
  const originalPurgeNative = LocalAssetService.prototype.purgeNativeAssetsForReset;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');

  t.after(() => {
    LocalAssetService.prototype.uploadAssetToRemote = originalUploadAssetToRemote;
    LocalAssetService.prototype.purgeNativeAssetsForReset = originalPurgeNative;
    activeRequestAdapter = originalAdapter;
    disposePinia(pinia);
    if (originalWindowDesc) Object.defineProperty(globalThis, 'window', originalWindowDesc);
    else delete globalThis.window;
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: false }),
  });

  setActivePinia(pinia);
  const userId = `reset-a11-user-${Date.now()}`;
  const deviceId = `reset-a11-dev-${Date.now()}`;
  useAuthStore().setSession({
    user: { id: userId, email: 'reset-a11@example.test' },
    tokens: { accessToken: 'tok-a11', refreshToken: 'ref-a11' },
    sessionId: 'sess-a11',
    serverDeviceId: deviceId,
  });

  const assetRepo = await getLocalAssetRepository(userId, deviceId);
  const localRepo = await getLocalRepository(userId, deviceId);
  const jobRepo = await getDocumentProcessingJobRepository(userId, deviceId);
  const parsedRepo = await getLocalParsedDocumentRepository(userId, deviceId);

  const sha = 'd'.repeat(64);
  await assetRepo.createAssetFile({
    localAssetId: 'la-a11-1',
    originalName: 'a11.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 256,
    sha256: sha,
    state: 'READY_LOCAL',
  });
  await assetRepo.enqueueSyncJob('la-a11-1');

  await jobRepo.create({ jobId: 'job-a11-1', sourceId: 'src-a11-1', ingestionRevision: 'rev-a11-1' });
  await jobRepo.transition('job-a11-1', 'EXTRACTING');
  await jobRepo.transition('job-a11-1', 'PACKAGING', {
    payloadCacheId: 'srv-cache-job-a11',
    payloadReceipt: {
      cacheId: 'srv-cache-job-a11',
      envelopeVersion: 1,
      chunkCount: 1,
      encryptedBytes: 64,
      plainTextSha256: sha,
      payloadSha256: sha,
      payloadBytes: 32,
      payloadFormat: 'parsed-document-v1',
      sourceAssetSha256: sha,
      parserId: 'p',
      parserVersion: '1',
      normalizationVersion: '1',
      ocrModelVersion: null,
    },
  });

  await parsedRepo.create({
    localSourceId: 'loc-src-a11',
    localContentRevision: 'loc-rev-a11',
    localAssetId: 'la-a11-1',
    sourceAssetSha256: sha,
    parserId: 'p',
    parserVersion: '1',
    normalizationVersion: '1',
  });
  await parsedRepo.updatePhase('loc-src-a11', 'loc-rev-a11', 'EXTRACTING');
  await parsedRepo.updatePhase('loc-src-a11', 'loc-rev-a11', 'LOCAL_PARSED_READY', {
    localCacheId: 'loc-cache-a11',
    localReceipt: {
      cacheId: 'loc-cache-a11',
      envelopeVersion: 1,
      chunkCount: 1,
      encryptedBytes: 64,
      plainTextSha256: sha,
      payloadSha256: sha,
      payloadBytes: 32,
      localSourceId: 'loc-src-a11',
      localContentRevision: 'loc-rev-a11',
      sourceAssetSha256: sha,
      payloadFormat: 'parsed-document-local-v1',
      parserId: 'p',
      parserVersion: '1',
      normalizationVersion: '1',
      ocrModelVersion: null,
    },
  });
  await parsedRepo.updatePhase('loc-src-a11', 'loc-rev-a11', 'WAITING_SERVER_REVISION');
  await parsedRepo.bindServerRevision({
    localSourceId: 'loc-src-a11',
    localContentRevision: 'loc-rev-a11',
    serverSourceId: 'src-a11-1',
    serverIngestionRevision: 'rev-a11-2',
    sourceAssetSha256: sha,
  });
  await parsedRepo.updatePhase('loc-src-a11', 'loc-rev-a11', 'REPACKAGING');
  await parsedRepo.updatePhase('loc-src-a11', 'loc-rev-a11', 'UPLOADING', {
    serverCacheId: 'srv-cache-parsed-a11',
    serverReceipt: {
      cacheId: 'srv-cache-parsed-a11',
      envelopeVersion: 1,
      chunkCount: 1,
      encryptedBytes: 64,
      plainTextSha256: sha,
      payloadSha256: sha,
      payloadBytes: 32,
      payloadFormat: 'parsed-document-v1',
      sourceAssetSha256: sha,
      parserId: 'p',
      parserVersion: '1',
      normalizationVersion: '1',
      ocrModelVersion: null,
    },
  });

  const events = [];
  let releaseUploadCancel;
  const uploadStarted = createDeferred();
  const uploadBlocked = new Promise((_, reject) => {
    releaseUploadCancel = () => reject(new Error('LOCAL_ASSET_UPLOAD_CANCELLED'));
  });
  const deletedServerCaches = [];
  const deletedLocalCaches = [];

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (cmd, args) => {
          events.push(`invoke:${cmd}`);
          if (cmd === 'local_asset_upload_cancel' && args?.localAssetId === 'la-a11-1') {
            releaseUploadCancel();
          } else if (cmd === 'document_cache_delete') {
            deletedServerCaches.push(args.cacheId);
          } else if (cmd === 'document_local_cache_delete') {
            deletedLocalCaches.push(args.cacheId);
          } else if (cmd === 'reconcile_local_assets') {
            return { files: [], removedStagingFiles: 0, quarantinedFiles: [] };
          }
          return undefined;
        },
      },
      localStorage: globalThis.localStorage,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true },
    },
  });

  LocalAssetService.prototype.uploadAssetToRemote = async () => {
    uploadStarted.resolve();
    try {
      await uploadBlocked;
    } finally {
      events.push('upload:unwound');
    }
  };
  LocalAssetService.prototype.purgeNativeAssetsForReset = async (ids) => {
    events.push(`purgeNative:${ids.join(',')}`);
  };

  const queue = await getOrCreateLocalAssetSyncQueue({
    assetRepository: assetRepo,
    assetService: new LocalAssetService(assetRepo),
    draftService: new LocalSourceDraftService(assetRepo, localRepo),
    api: {
      async createUploadIntent() {
        return { assetId: 'srv-a11-1', uploadStatus: 'UPLOADING', uploadUrl: 'https://storage.example/up', headers: {} };
      },
      async uploadToObjectStorage() {},
      async completeUpload() { return {}; },
    },
    wakeOnOnline: false,
  });
  const queueRun = queue.processQueue();
  await waitForSignal(uploadStarted.promise, 'asset upload to enter remote PUT');

  await useSyncStore().resetOfflineData();
  await queueRun;

  const cancelIdx = events.indexOf('invoke:local_asset_upload_cancel');
  const unwoundIdx = events.indexOf('upload:unwound');
  const purgeIdx = events.indexOf('purgeNative:la-a11-1');
  assert.ok(cancelIdx >= 0 && unwoundIdx > cancelIdx && purgeIdx > unwoundIdx,
    `Expected cancel -> unwound -> purge order, got ${JSON.stringify(events)}`);
  assert.deepEqual(deletedServerCaches.sort(), ['srv-cache-job-a11', 'srv-cache-parsed-a11']);
  assert.deepEqual(deletedLocalCaches, ['loc-cache-a11']);
});

test('useSyncStore.getAssetQueue reconciles native assets when isTauriEnvironment() is true and skips native reconcile outside Tauri', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');
  const { getLocalAssetRepository, getLocalRepository } = await import('../src/services/localDb.ts');

  const pinia = createPinia();
  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const suffix = Date.now();
  const userA = `non-tauri-reconcile-user-${suffix}`;
  const devA = `non-tauri-reconcile-dev-${suffix}`;
  const userB = `tauri-reconcile-user-${suffix}`;
  const devB = `tauri-reconcile-dev-${suffix}`;

  t.after(async () => {
    await releaseLocalAssetSyncQueueAndWait(userA, devA);
    await releaseLocalAssetSyncQueueAndWait(userB, devB);
    activeRequestAdapter = originalAdapter;
    disposePinia(pinia);
    if (originalWindowDesc) Object.defineProperty(globalThis, 'window', originalWindowDesc);
    else delete globalThis.window;
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: true }),
  });

  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/sync/snapshot/pages')) {
      return axiosResponse(config, {
        latestCursor: 'cur-reconcile',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      });
    }
    if (config.url?.includes('/api/sync/pull')) {
      return axiosResponse(config, { changes: [], nextCursor: 'cur-reconcile', hasMore: false, resetRequired: false });
    }
    if (config.url?.includes('/api/overview-results/subjects/status')) {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
      const subjectIds = Array.isArray(body?.subjectIds) ? body.subjectIds : []
      return axiosResponse(config, {
        items: subjectIds.map((subjectId) => ({ subjectId, status: 'MISSING' })),
      });
    }
    if (config.url?.includes('/api/sync/push')) {
      return axiosResponse(config, { results: [], serverCursor: 'cur-reconcile' });
    }
    return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
  };

  setActivePinia(pinia);
  await Promise.all([
    getLocalAssetRepository(userA, devA),
    getLocalRepository(userA, devA),
    getLocalAssetRepository(userB, devB),
    getLocalRepository(userB, devB),
  ]);

  const authStore = useAuthStore();
  const syncStore = useSyncStore();
  const invokedCmds = [];

  // 1. Outside Tauri (`isTauriEnvironment() === false`): skips native `reconcile_local_assets`
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: globalThis.localStorage,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    },
  });
  authStore.setSession({
    user: { id: userA, email: 'non-tauri@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a',
    serverDeviceId: devA,
  });
  await syncStore.flushNow();
  assert.equal(invokedCmds.length, 0);

  // 2. Inside Tauri (`isTauriEnvironment() === true`): invokes `reconcile_local_assets` for active scope
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (cmd, args) => {
          invokedCmds.push({ cmd, args });
          if (cmd === 'reconcile_local_assets') {
            return { files: [], removedStagingFiles: 0, quarantinedFiles: [] };
          }
          return undefined;
        },
      },
      localStorage: globalThis.localStorage,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    },
  });
  authStore.setSession({
    user: { id: userB, email: 'tauri@example.test' },
    tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
    sessionId: 'sess-b',
    serverDeviceId: devB,
  });
  await syncStore.flushNow();
  assert.equal(
    invokedCmds.some((entry) => entry.cmd === 'reconcile_local_assets'
      && entry.args?.command?.userScope === userB
      && entry.args?.command?.deviceId === devB),
    true,
  );
});

test('createSyncScheduler timer catches background run errors while preserving explicit flushNow rejections and recovery', async () => {
  const { createSyncScheduler } = await import('../src/services/localCore.ts');
  const unhandled = [];
  const onUnhandled = (reason) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);

  let mode = 'timer-fail';
  let runs = 0;
  const scheduler = createSyncScheduler({
    delayMs: 1,
    run: async () => {
      runs += 1;
      if (mode === 'timer-fail') throw new Error('TIMER_SYNC_FAILED');
      if (mode === 'flush-fail') throw new Error('EXPLICIT_FLUSH_ERR');
    },
  });

  try {
    scheduler.request();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(runs, 1);
    assert.equal(unhandled.length, 0);

    mode = 'ok';
    await scheduler.flushNow();
    assert.equal(runs, 2);

    mode = 'flush-fail';
    await assert.rejects(() => scheduler.flushNow(), /EXPLICIT_FLUSH_ERR/);
    assert.equal(unhandled.length, 0);
  } finally {
    scheduler.dispose();
    process.off('unhandledRejection', onUnhandled);
  }
});

test('useSyncStore.resetOfflineData stops before resetOfflineStorage and skips stale cursor/repository updates when session logs out or switches mid-reset', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { LocalParsedDocumentRepository } = await import('../src/services/localParsedDocumentRepository.ts');
  const { getLocalRepository, localDb } = await import('../src/services/localDb.ts');
  const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');

  const pinia = createPinia();
  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalDbInit = localDb.init;
  const originalListAll = LocalParsedDocumentRepository.prototype.listAll;
  const originalGetSyncState = LocalRepository.prototype.getSyncState;
  const originalResetOfflineStorage = LocalRepository.prototype.resetOfflineStorage;
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const suffix = Date.now();
  const userA = `reset-race-a-${suffix}`;
  const devA = `reset-dev-a-${suffix}`;
  const userB = `reset-race-b-${suffix}`;
  const devB = `reset-dev-b-${suffix}`;

  t.after(async () => {
    localDb.init = originalDbInit;
    LocalParsedDocumentRepository.prototype.listAll = originalListAll;
    LocalRepository.prototype.getSyncState = originalGetSyncState;
    LocalRepository.prototype.resetOfflineStorage = originalResetOfflineStorage;
    activeRequestAdapter = originalAdapter;
    await releaseLocalAssetSyncQueueAndWait(userA, devA);
    await releaseLocalAssetSyncQueueAndWait(userB, devB);
    disposePinia(pinia);
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: true }),
  });

  const pullCursorsSeen = [];
  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/sync/snapshot/pages')) {
      return axiosResponse(config, {
        latestCursor: 'cur-snapshot',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      });
    }
    if (config.url?.includes('/api/sync/pull')) {
      const requestedCursor = config.params?.cursor ?? null;
      pullCursorsSeen.push(requestedCursor);
      return axiosResponse(config, {
        changes: [],
        nextCursor: requestedCursor ?? 'cur-pulled',
        hasMore: false,
        resetRequired: false,
      });
    }
    if (config.url?.includes('/api/overview-results/subjects/status')) {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
      const subjectIds = Array.isArray(body?.subjectIds) ? body.subjectIds : []
      return axiosResponse(config, {
        items: subjectIds.map((subjectId) => ({ subjectId, status: 'MISSING' })),
      });
    }
    if (config.url?.includes('/api/sync/push')) {
      return axiosResponse(config, { results: [], serverCursor: 'cur-pushed' });
    }
    return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
  };

  setActivePinia(pinia);
  const authStore = useAuthStore();
  const syncStore = useSyncStore();

  const repoA = await getLocalRepository(userA, devA);
  await repoA.saveCursor('cur-user-a', false);

  const repoB = await getLocalRepository(userB, devB);
  await repoB.saveCursor('cur-user-b', false);
  await repoB.upsert('SUBJECT', 'sub-b', {
    id: 'sub-b',
    name: 'B学科',
    icon: 'book',
    description: '',
    version: 1,
  }, { version: 1, syncStatus: 'synced' });

  // Case 1: Logout while `getLocalRepository` inside `resetOfflineData` awaits
  authStore.setSession({
    user: { id: userA, email: 'user-a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a',
    serverDeviceId: devA,
  });
  await syncStore.flushNow();
  assert.equal(syncStore.cursor, 'cur-user-a');

  let armLogoutOnDbInit = false;
  let logoutOnDbInit = false;
  let trackGetSyncState = false;
  let getSyncStateCalls = 0;
  let resetStorageCalls = 0;

  LocalRepository.prototype.getSyncState = async function (...args) {
    if (trackGetSyncState) getSyncStateCalls += 1;
    return originalGetSyncState.apply(this, args);
  };
  LocalParsedDocumentRepository.prototype.listAll = async function (...args) {
    const rows = await originalListAll.apply(this, args);
    if (armLogoutOnDbInit) {
      armLogoutOnDbInit = false;
      logoutOnDbInit = true;
    }
    return rows;
  };
  localDb.init = async function (...args) {
    if (logoutOnDbInit) {
      logoutOnDbInit = false;
      authStore.clearSession();
    }
    return originalDbInit.apply(this, args);
  };
  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    resetStorageCalls += 1;
    return originalResetOfflineStorage.apply(this, args);
  };

  armLogoutOnDbInit = true;
  trackGetSyncState = true;
  await syncStore.resetOfflineData();
  trackGetSyncState = false;

  assert.equal(resetStorageCalls, 0);
  assert.equal(getSyncStateCalls, 0);
  assert.equal(syncStore.cursor, null);
  assert.equal(syncStore.resetRequired, false);

  // Case 2: Switch session from userA to userB while `resetOfflineStorage` awaits
  authStore.setSession({
    user: { id: userA, email: 'user-a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a-2',
    serverDeviceId: devA,
  });
  await syncStore.flushNow();

  let switchToUserBInReset = true;
  LocalRepository.prototype.resetOfflineStorage = async function (...args) {
    await originalResetOfflineStorage.apply(this, args);
    if (switchToUserBInReset) {
      switchToUserBInReset = false;
      authStore.setSession({
        user: { id: userB, email: 'user-b@example.test' },
        tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
        sessionId: 'sess-b',
        serverDeviceId: devB,
      });
      await syncStore.flushNow();
    }
  };

  await syncStore.resetOfflineData();
  assert.equal(syncStore.cursor, 'cur-user-b');
  assert.equal(syncStore.resetRequired, false);

  pullCursorsSeen.length = 0;
  await syncStore.flushNow();
  assert.deepEqual(pullCursorsSeen, ['cur-user-b']);
  const userBSubject = await (await getLocalRepository(userB, devB)).read('SUBJECT', 'sub-b');
  assert.equal(userBSubject?.value?.name, 'B学科');
});

test('useSyncStore cancels active native local_asset_upload_put on session logout', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncStore } = await import('../src/store/useSyncStore.ts');
  const { getLocalAssetRepository, getLocalRepository } = await import('../src/services/localDb.ts');
  const { releaseLocalAssetSyncQueueAndWait } = await import('../src/services/localAssetSyncQueue.ts');

  const pinia = createPinia();
  const storageMap = new Map();
  const originalAdapter = activeRequestAdapter;
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const suffix = Date.now();
  const userId = `logout-cancel-asset-user-${suffix}`;
  const serverDeviceId = `logout-cancel-asset-dev-${suffix}`;
  const localAssetId = `la-logout-cancel-${suffix}`;
  const sha = 'd'.repeat(64);

  t.after(async () => {
    await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId);
    activeRequestAdapter = originalAdapter;
    disposePinia(pinia);
    if (originalWindowDesc) Object.defineProperty(globalThis, 'window', originalWindowDesc);
    else delete globalThis.window;
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc);
    else delete globalThis.localStorage;
    if (originalNavigatorDesc) Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    else delete globalThis.navigator;
  });

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storageMap.get(String(key)) ?? null,
      setItem: (key, value) => storageMap.set(String(key), String(value)),
      removeItem: (key) => storageMap.delete(String(key)),
      clear: () => storageMap.clear(),
      key: (index) => [...storageMap.keys()][index] ?? null,
      get length() { return storageMap.size; },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: true }),
  });

  const putStarted = createDeferred();
  let rejectPut;
  const cancelledAssetIds = [];
  const descriptor = {
    localAssetId,
    safeExtension: 'pdf',
    sizeBytes: 128,
    sha256: sha,
    absolutePath: `C:/AppData/assets/${userId}/${serverDeviceId}/${localAssetId}/content.pdf`,
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (cmd, args) => {
          if (cmd === 'reconcile_local_assets') {
            return { files: [descriptor], removedStagingFiles: 0, quarantinedFiles: [] };
          }
          if (cmd === 'local_asset_upload_put') {
            putStarted.resolve();
            return new Promise((_, reject) => {
              rejectPut = () => reject(new Error('LOCAL_ASSET_UPLOAD_CANCELLED'));
            });
          }
          if (cmd === 'local_asset_upload_cancel') {
            cancelledAssetIds.push(args?.localAssetId);
            rejectPut?.();
            return undefined;
          }
          return undefined;
        },
      },
      localStorage: globalThis.localStorage,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
    },
  });

  activeRequestAdapter = async (config) => {
    if (config.url?.includes('/api/assets/upload-intents')) {
      return axiosResponse(config, {
        assetId: `srv-${localAssetId}`,
        uploadStatus: 'UPLOADING',
        uploadUrl: 'https://storage.example/upload-cancel',
        headers: { 'Content-Type': 'application/pdf' },
      });
    }
    if (config.url?.includes('/api/sync/snapshot/pages')) {
      return axiosResponse(config, {
        latestCursor: 'cur-logout-asset',
        resourceType: config.params?.resourceType ?? 'SUBJECT',
        items: [],
        nextCursor: null,
        hasMore: false,
      });
    }
    if (config.url?.includes('/api/sync/pull')) {
      return axiosResponse(config, { changes: [], nextCursor: 'cur-logout-asset', hasMore: false, resetRequired: false });
    }
    if (config.url?.includes('/api/overview-results/subjects/status')) {
      const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
      const subjectIds = Array.isArray(body?.subjectIds) ? body.subjectIds : []
      return axiosResponse(config, {
        items: subjectIds.map((subjectId) => ({ subjectId, status: 'MISSING' })),
      });
    }
    if (config.url?.includes('/api/sync/push')) {
      return axiosResponse(config, { results: [], serverCursor: 'cur-logout-asset' });
    }
    if (config.url?.includes('/api/focus-sessions')) {
      return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
    }
    if (config.url?.includes('/api/reviews/lifecycle/changes')) {
      return axiosResponse(config, { items: [], nextSeq: 0, hasMore: false });
    }
    return axiosResponse(config, {});
  };

  setActivePinia(pinia);
  const authStore = useAuthStore();
  const syncStore = useSyncStore();

  const [assetRepo] = await Promise.all([
    getLocalAssetRepository(userId, serverDeviceId),
    getLocalRepository(userId, serverDeviceId),
  ]);
  await assetRepo.createAssetFile({
    localAssetId,
    originalName: 'logout-cancel.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 128,
    sha256: sha,
    state: 'READY_LOCAL',
  });
  await assetRepo.enqueueSyncJob(localAssetId);

  authStore.setSession({
    user: { id: userId, email: 'logout-asset@example.test' },
    tokens: { accessToken: 'tok-la', refreshToken: 'ref-la' },
    sessionId: 'sess-la',
    serverDeviceId,
  });

  const flushPromise = syncStore.flushNow();
  await waitForSignal(putStarted.promise, 'local_asset_upload_put in-flight during flushNow', 1000);
  authStore.clearSession();

  await assert.rejects(flushPromise, /SYNC_SCOPE_CHANGED|QueueReleasedError/);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(cancelledAssetIds.includes(localAssetId), 'logout must cancel active native asset PUT');
});

test('runSyncCycle reports hadSnapshotReset and sourceReadyOrDeletedChanged accurately across snapshot and incremental pulls', async () => {
  const { LocalRepository, runSyncCycle } = await import('../../packages/local-core/src/index.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('cycle-flags-user', 'cycle-flags-dev', { sql });
    let mode = 'snapshot';

    const api = {
      async pushChanges() {
        return { results: [], serverCursor: 'cur-1' };
      },
      async getSnapshot() {
        return {
          snapshotCursor: 'cur-1',
          subjects: [{ id: 'subj-1', name: 'Subject 1', version: 1, deletedAt: null }],
          sources: [{
            id: 'src-1',
            subjectId: 'subj-1',
            type: 'FILE',
            title: 'Doc 1',
            ingestionStatus: 'INDEXING',
            ingestionRevision: 'rev-1',
            version: 1,
            deletedAt: null,
          }],
          knowledgeBlocks: [],
          tasks: [],
          notes: [],
        };
      },
      async pullChanges() {
        if (mode === 'task-only') {
          return {
            changes: [{
              cursor: 'cur-2',
              resourceType: 'TASK',
              resourceId: 'task-1',
              mutationType: 'CREATE',
              version: 1,
              deletedAt: null,
              createdAt: '2026-12-09T01:00:00Z',
              payload: { id: 'task-1', subjectId: 'subj-1', title: 'Task 1', status: 'TODO', version: 1 },
            }],
            nextCursor: 'cur-2',
            hasMore: false,
            resetRequired: false,
          };
        }
        if (mode === 'source-ready') {
          return {
            changes: [{
              cursor: 'cur-3',
              resourceType: 'SOURCE',
              resourceId: 'src-1',
              mutationType: 'UPDATE',
              version: 2,
              deletedAt: null,
              createdAt: '2026-12-09T02:00:00Z',
              payload: {
                id: 'src-1',
                subjectId: 'subj-1',
                type: 'FILE',
                title: 'Doc 1',
                ingestionStatus: 'READY',
                ingestionRevision: 'rev-2',
                version: 2,
                deletedAt: null,
              },
            }],
            nextCursor: 'cur-3',
            hasMore: false,
            resetRequired: false,
          };
        }
        return { changes: [], nextCursor: 'cur-3', hasMore: false, resetRequired: false };
      },
    };

    // 1. Cold-start snapshot reset sets both flags true
    const snapResult = await runSyncCycle({ repository, api, serverDeviceId: 'cycle-flags-dev' });
    assert.equal(snapResult.hadSnapshotReset, true);
    assert.equal(snapResult.sourceReadyOrDeletedChanged, true);

    // 2. Task-only incremental pull keeps both flags false
    mode = 'task-only';
    const taskResult = await runSyncCycle({ repository, api, serverDeviceId: 'cycle-flags-dev' });
    assert.equal(taskResult.hadSnapshotReset, false);
    assert.equal(taskResult.sourceReadyOrDeletedChanged, false);
    assert.equal(taskResult.changedResourceTypes.has('TASK'), true);

    // 3. Incremental SOURCE transition to READY marks sourceReadyOrDeletedChanged = true without snapshot reset
    mode = 'source-ready';
    const sourceResult = await runSyncCycle({ repository, api, serverDeviceId: 'cycle-flags-dev' });
    assert.equal(sourceResult.hadSnapshotReset, false);
    assert.equal(sourceResult.sourceReadyOrDeletedChanged, true);
    assert.equal(sourceResult.changedResourceTypes.has('SOURCE'), true);
  } finally {
    sql.close();
  }
});

test('refreshInSession aborts wait promptly on scope.signal abort and ERR_CANCELED rethrows without HTTP 500 wrapping', async (t) => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useSyncApi } = await import('../src/api/useSyncApi.ts');
  const { SyncScopeChangedError } = await import('../src/services/localCore.ts');
  const request = (await import('../src/api/request.ts')).default;

  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  const originalAdapter = activeRequestAdapter;
  t.after(() => {
    activeRequestAdapter = originalAdapter;
    auth.clearSession();
    disposePinia(pinia);
  });

  auth.setSession({
    user: { id: 'abort-user-1', email: 'abort@example.test' },
    tokens: { accessToken: 'tok-abort-1', refreshToken: 'ref-abort-1' },
    sessionId: 'sess-abort-1',
    serverDeviceId: 'dev-abort-1',
  });

  const refreshStarted = createDeferred();
  const releaseRefresh = createDeferred();
  activeRequestAdapter = async (config) => {
    if (config.url === '/api/auth/refresh') {
      refreshStarted.resolve();
      return releaseRefresh.promise;
    }
    if (config.url === '/api/sync/pull') {
      return Promise.reject(axiosUnauthorized(config));
    }
    if (config.url === '/api/canceled-probe') {
      return Promise.reject(new axios.AxiosError('canceled', 'ERR_CANCELED', config));
    }
    return axiosResponse(config);
  };

  // 1. Aborting scope.signal settles pullChanges immediately with SyncScopeChangedError while refresh stays unsettled
  const abortController = new AbortController();
  const scope = {
    key: Symbol('abort-scope'),
    isCurrent: () => !abortController.signal.aborted,
    signal: abortController.signal,
  };
  const pendingPull = useSyncApi.pullChanges({ cursor: 'c0' }, scope);
  await waitForSignal(refreshStarted.promise, 'refresh to enter flight');
  abortController.abort();
  await assert.rejects(
    () => Promise.race([
      pendingPull,
      new Promise((_, reject) => setTimeout(() => reject(new Error('ABORT_TIMED_OUT')), 300)),
    ]),
    (err) => err instanceof SyncScopeChangedError,
  );
  releaseRefresh.resolve(axiosResponse({ url: '/api/auth/refresh' }, {
    tokens: { accessToken: 'tok-abort-2', refreshToken: 'ref-abort-2' },
    sessionId: 'sess-abort-2',
  }));
  await Promise.resolve();

  // 2. Canceled Axios error rethrows with ERR_CANCELED instead of converting to HTTP 500 ApiProblemError
  await assert.rejects(
    () => request.get('/api/canceled-probe'),
    (err) => err?.code === 'ERR_CANCELED' && err?.name !== 'ApiProblemError',
  );
});

test('Commit 4B: runSyncCycle restores live TASK on TASK UPDATE RESOURCE_NOT_FOUND and emits rejectedTaskIds', async () => {
  const { LocalRepository } = await import('../src/services/localRepository.ts');
  const { runSyncCycle } = await import('../src/services/syncCycle.ts');
  const sql = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('task-notfound-user', 'task-notfound-dev', {
      sql,
      now: () => '2026-12-12T10:00:00Z',
    });
    await repository.saveCursor('cursor-task-nf-1', false);

    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-live-move',
      value: { id: 'task-live-move', subjectId: 'sub-deleted', title: 'Move me', status: 'TODO', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-task-live-move',
        resourceType: 'TASK',
        resourceId: 'task-live-move',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { subjectId: 'sub-deleted', title: 'Move me', baseVersion: 2 },
      },
    });

    const authoritativeTask = {
      id: 'task-live-move',
      subjectId: 'sub-original',
      title: 'Move me',
      status: 'TODO',
      version: 2,
      deletedAt: null,
    };

    const result = await runSyncCycle({
      repository,
      serverDeviceId: 'task-notfound-dev',
      api: {
        async pushChanges({ mutations }) {
          return {
            results: mutations.map((m) => ({
              clientMutationId: m.clientMutationId,
              decision: 'REJECTED',
              resourceType: 'TASK',
              resourceId: m.resourceId,
              mutationType: 'UPDATE',
              code: 'RESOURCE_NOT_FOUND',
              current: null,
            })),
          };
        },
        async pullChanges({ cursor }) {
          return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false };
        },
        async getSnapshot() {
          return {
            snapshotCursor: 'cursor-task-nf-2',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [authoritativeTask],
            notes: [],
          };
        },
      },
    });

    assert.equal(result.changedResourceTypes.has('TASK'), true);
    assert.deepEqual(result.rejectedTaskIds, ['task-live-move']);
    assert.deepEqual(await repository.listUnresolved('TASK'), []);
    const restored = await repository.read('TASK', 'task-live-move');
    assert.equal(restored?.syncStatus, 'synced');
    assert.equal(restored?.deletedAt, null);
    assert.equal(restored?.value?.subjectId, 'sub-original');
  } finally {
    sql.close();
  }
});
