import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dedupeEventKey,
  isNewerCursor,
  isProblemDetails,
  normalizeCursor,
  parseProblemDetails,
} from '../src/api/protocol.ts';
import { ApiProblemError, toApiProblem } from '../src/api/httpError.ts';
import { getRuntimeConfig, resolveWebsocketUrl } from '../src/config/runtime.ts';
import {
  formatDeviceName,
  getDeviceIdentity,
  getOrCreateClientDeviceKey,
  isValidUuid,
  resolveDevicePlatform,
} from '../src/auth/deviceIdentity.ts';
import { resolveAuthRedirect, resolveLoginReturnPath } from '../src/auth/authGuard.ts';
import { isValidSession } from '../src/auth/sessionValidation.ts';
import { RealtimeController } from '../src/services/realtimeController.ts';
import { register } from 'node:module';

const srcRootUrl = new URL('../src/', import.meta.url).href;
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') || subPath.endsWith('.vue') || subPath.endsWith('.mjs') || subPath.endsWith('.js') ? subPath : subPath + '.ts';
    const resolved = new URL(withExt, root).href;
    return nextResolve(resolved, context);
  }
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const parentUrl = context.parentURL;
    if (parentUrl && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs') && !specifier.endsWith('.json')) {
      const candidate = new URL(specifier + '.ts', parentUrl).href;
      try {
        return await nextResolve(candidate, context);
      } catch {
        // fallback
      }
    }
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url);

const { fetchSseStream, parseSseStream } = await import('../src/api/sse.ts');
const { streamWithAccessTokenRefresh } = await import('../src/api/authenticatedSse.ts');
const { reconcileProcessingSource } = await import('../src/services/documentProcessing/runtime.ts');
const {
  useReviewApi,
} = await import('../src/api/useReviewApi.ts');
const {
  useFocusSessionApi,
} = await import('../src/api/useFocusSessionApi.ts');
const {
  createUploadIntent,
  completeUpload,
  getDownloadUrl,
  validateFileSize,
} = await import('../src/api/useAssetApi.ts');
const {
  getAiSettings,
  updateAiSettings,
  listConversations,
  createConversation,
  getConversation,
  deleteConversation,
  streamAiMessage,
} = await import('../src/api/aiClient.ts');
const { default: request } = await import('../src/api/request.ts');
const { useSyncApi } = await import('../src/api/useSyncApi.ts');

test('sync push serializes standard TASK updates and rejects legacy schedule commands', async () => {
  const originalPost = request.post;
  let posted;
  request.post = async (_url, body) => {
    posted = body;
    return { results: [], serverCursor: null };
  };
  try {
    await useSyncApi.pushChanges({
      serverDeviceId: 'device-1',
      mutations: [{
        clientMutationId: 'task-update-1', userId: 'user-1', resourceType: 'TASK', resourceId: 'task-1',
        mutationType: 'UPDATE', baseVersion: 3, status: 'pending', createdAt: '2026-10-12T00:00:00Z',
        payload: { title: 'Focus', scheduledAt: '2026-10-12T09:00:00Z', subjectId: null, location: 'Room 201' },
      }],
    });

    assert.equal(posted.mutations[0].mutationType, 'UPDATE');
    assert.deepEqual(posted.mutations[0].payload, {
      title: 'Focus',
      scheduledAt: '2026-10-12T09:00:00Z',
      subjectId: null,
      location: 'Room 201',
    });

    await assert.rejects(
      useSyncApi.pushChanges({
        serverDeviceId: 'device-1',
        mutations: [{
          clientMutationId: 'legacy-schedule', userId: 'user-1', resourceType: 'TASK', resourceId: 'task-1',
          mutationType: 'SCHEDULE_INSERTION', baseVersion: 3, status: 'pending', createdAt: '2026-10-12T00:00:00Z',
          payload: {},
        }],
      }),
      /Unsupported sync mutationType: SCHEDULE_INSERTION/,
    );
  } finally {
    request.post = originalPost;
  }
});

test('sync pull rejects legacy schedule command types', async () => {
  const originalGet = request.get;
  request.get = async () => ({
    changes: [{ cursor: '1', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'SCHEDULE_SWAP' }],
  });
  try {
    await assert.rejects(useSyncApi.pullChanges(), /invalid resource identity or mutationType/);
  } finally {
    request.get = originalGet;
  }
});


test('parses RFC 9457 Problem Details with field-level validation details', () => {
  const problem = parseProblemDetails({
    type: 'https://auralis.dev/problems/validation',
    title: 'Validation failed',
    status: 422,
    detail: 'The subject name is required',
    instance: '/api/subjects',
    fieldErrors: [{ field: 'name', message: 'required' }],
  });

  assert.equal(isProblemDetails(problem), true);
  assert.equal(problem.status, 422);
  assert.deepEqual(problem.fieldErrors, [{ field: 'name', message: 'required' }]);
  assert.equal(isProblemDetails({ code: 200, data: { ok: true } }), false);
});

test('normalizes numeric cursors without losing opaque string cursors', () => {
  assert.equal(normalizeCursor(7), '7');
  assert.equal(normalizeCursor(' 0008 '), '0008');
  assert.equal(normalizeCursor(null), null);
  assert.equal(isNewerCursor('10', '9'), true);
  assert.equal(isNewerCursor('9', '10'), false);
  assert.equal(isNewerCursor('opaque-b', 'opaque-a'), true);
});

test('deduplicates realtime events by stable event identity', () => {
  const event = {
    type: 'UPDATED',
    resourceType: 'TASK',
    resourceId: 'task-1',
    cursor: 12,
    occurredAt: '2026-08-17T00:00:00Z',
  };

  assert.equal(dedupeEventKey(event), 'UPDATED:TASK:task-1:12');
  assert.equal(dedupeEventKey({ ...event, occurredAt: '2026-08-17T00:01:00Z' }), dedupeEventKey(event));
});

test('resolves Web and Tauri runtime addresses from environment values', () => {
  const web = getRuntimeConfig({ MODE: 'production', VITE_API_BASE_URL: 'https://api.example.test' });
  assert.equal(web.apiBaseUrl, 'https://api.example.test');
  assert.equal(web.isTauri, false);

  const tauri = getRuntimeConfig({
    MODE: 'production',
    TAURI_ENV: '1',
    VITE_API_BASE_URL: 'https://api.example.test',
    VITE_WS_BASE_URL: 'wss://api.example.test',
  });
  assert.equal(tauri.isTauri, true);
  assert.equal(resolveWebsocketUrl('/ws/events?ticket=ticket-1', tauri), 'wss://api.example.test/ws/events?ticket=ticket-1');
});

test('normalizes Problem Details from a failed HTTP response', () => {
  const problem = toApiProblem({
    response: {
      status: 409,
      data: { title: 'Conflict', status: 409, detail: 'Version mismatch' },
    },
  });

  assert.equal(problem.status, 409);
  assert.equal(problem.detail, 'Version mismatch');
});

test('validates UUID format and stable generation for device identity', () => {
  const storageMap = new Map();
  const mockStorage = {
    getItem: (key) => storageMap.get(key) ?? null,
    setItem: (key, value) => { storageMap.set(key, String(value)); },
    removeItem: (key) => { storageMap.delete(key); },
    clear: () => { storageMap.clear(); },
    key: (i) => Array.from(storageMap.keys())[i] ?? null,
    length: storageMap.size,
  };

  const id1 = getOrCreateClientDeviceKey(mockStorage);
  assert.equal(isValidUuid(id1), true);
  const id2 = getOrCreateClientDeviceKey(mockStorage);
  assert.equal(id1, id2);

  mockStorage.setItem('auralis_device_id', 'not-a-valid-uuid');
  const id3 = getOrCreateClientDeviceKey(mockStorage);
  assert.notEqual(id3, 'not-a-valid-uuid');
  assert.equal(isValidUuid(id3), true);
});

test('resolves device platform and formats device name under bounds', () => {
  assert.equal(resolveDevicePlatform(false), 'WEB');
  assert.equal(resolveDevicePlatform(true), 'WINDOWS');

  assert.equal(formatDeviceName(null, false), 'Web Browser');
  assert.equal(formatDeviceName(null, true), 'Windows Desktop');
  assert.equal(formatDeviceName('  My Custom Workstation  ', false), 'My Custom Workstation');

  const longName = 'A'.repeat(100);
  assert.equal(formatDeviceName(longName, false).length, 64);
});

test('constructs complete device identity without touching tokens', () => {
  const storageMap = new Map();
  const mockStorage = {
    getItem: (key) => storageMap.get(key) ?? null,
    setItem: (key, value) => { storageMap.set(key, String(value)); },
  };

  const identity = getDeviceIdentity({ storage: mockStorage, isTauri: false });
  assert.equal(isValidUuid(identity.clientDeviceKey), true);
  assert.equal(identity.platform, 'WEB');
  assert.equal(identity.deviceName, 'Web Browser');
  assert.equal(Object.prototype.hasOwnProperty.call(identity, 'token'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(identity, 'accessToken'), false);
});

test('resolves route redirects for public, protected, and login routes', () => {
  // Login route redirects to '/' if user already has an active session
  assert.equal(resolveAuthRedirect('/login', false, true), '/');
  assert.equal(resolveAuthRedirect('/login?redirect=%2Fsubjects', false, true), '/');
  // Login route allows unauthenticated users to enter
  assert.equal(resolveAuthRedirect('/login', false, false), null);

  // Protected routes require authentication; redirect unauthenticated users to '/login'
  assert.equal(resolveAuthRedirect('/', true, false), '/login');
  assert.equal(resolveAuthRedirect('/subjects', true, false), '/login');
  assert.equal(resolveAuthRedirect('/asset', true, false), '/login');
  assert.equal(resolveAuthRedirect('/subject/sub-1', true, false), '/login');

  // Protected routes allow authenticated users
  assert.equal(resolveAuthRedirect('/', true, true), null);
  assert.equal(resolveAuthRedirect('/subjects', true, true), null);
  assert.equal(resolveAuthRedirect('/asset', true, true), null);

  // Unprotected routes allow navigation regardless of session
  assert.equal(resolveAuthRedirect('/about', false, false), null);
  assert.equal(resolveAuthRedirect('/about', false, true), null);
});

test('returns from login only to a local protected route', () => {
  const isProtected = (path) => path.split(/[?#]/, 1)[0] === '/subject/one';
  assert.equal(resolveLoginReturnPath('/subject/one?tab=overview#outline', isProtected), '/subject/one?tab=overview#outline');
  assert.equal(resolveLoginReturnPath('/login', isProtected), '/');
  for (const path of [['/subject/one'], 'https://example.com', '//example.com', '/\\example.com', '/\u0009/example.com']) {
    assert.equal(resolveLoginReturnPath(path, () => assert.fail('must not resolve an invalid path')), '/');
  }
});

test('validates session hydration data and discards corrupted state', () => {
  const validUser = { id: 'u-123', username: 'alice', displayName: 'Alice' };
  const validTokens = { accessToken: 'token-abc', refreshToken: 'refresh-xyz' };

  assert.equal(isValidSession(validUser, validTokens), true);

  // Reject missing or incomplete objects
  assert.equal(isValidSession(null, validTokens), false);
  assert.equal(isValidSession(validUser, null), false);
  assert.equal(isValidSession({}, validTokens), false);
  assert.equal(isValidSession(validUser, {}), false);
  assert.equal(isValidSession({ id: '' }, validTokens), false);
  assert.equal(isValidSession(validUser, { accessToken: '', refreshToken: 'xyz' }), false);
  assert.equal(isValidSession(validUser, { accessToken: 'abc', refreshToken: '' }), false);
});

test('resolves realtime websocket URL from relative ticket response and prevents token leaking', () => {
  const webConfig = getRuntimeConfig({ VITE_API_BASE_URL: 'https://api.auralis.test' });
  const tauriConfig = getRuntimeConfig({
    TAURI_ENV: '1',
    VITE_API_BASE_URL: 'https://api.auralis.test',
    VITE_WS_BASE_URL: 'wss://ws.auralis.test',
  });

  const relativeUrl = '/ws/events?ticket=ticket-secret-123';
  const webResolved = resolveWebsocketUrl(relativeUrl, { ...webConfig, websocketBaseUrl: 'wss://api.auralis.test' });
  assert.equal(webResolved, 'wss://api.auralis.test/ws/events?ticket=ticket-secret-123');

  const tauriResolved = resolveWebsocketUrl(relativeUrl, tauriConfig);
  assert.equal(tauriResolved, 'wss://ws.auralis.test/ws/events?ticket=ticket-secret-123');

  // Verify access token is not in URL
  assert.equal(/[?&]token=/.test(webResolved), false);
  assert.equal(/[?&]token=/.test(tauriResolved), false);
});

class MockWebSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0; // CONNECTING
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    this.sent = [];
    MockWebSocket.instances.push(this);
  }

  static instances = [];
  static reset() {
    MockWebSocket.instances = [];
  }

  simulateOpen() {
    this.readyState = 1; // OPEN
    this.onopen?.({ type: 'open' });
  }

  simulateMessage(data) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }

  simulateClose(code = 1000, reason = '') {
    this.readyState = 3; // CLOSED
    this.onclose?.({ code, reason, wasClean: true });
  }

  simulateError(err = new Error('ws error')) {
    this.onerror?.(err);
  }

  send(data) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
    if (this.onclose) {
      const cb = this.onclose;
      this.onclose = null;
      cb({ code: 1000, reason: 'closed by client', wasClean: true });
    }
  }
}

test('RealtimeController connects with fresh ticket without leaking auth token into URL', async () => {
  MockWebSocket.reset();
  const ticketCalls = [];

  const controller = new RealtimeController({
    getServerDeviceId: () => 'server-device-uuid-1',
    requestTicket: async () => {
      ticketCalls.push('issued-from-bearer-token');
      return {
        ticket: 'ticket-alpha',
        websocketUrl: `/ws/events?ticket=ticket-alpha`,
      };
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
  });

  controller.start();
  // Wait for ticket resolution
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(ticketCalls.length, 1);
  assert.equal(ticketCalls[0], 'issued-from-bearer-token');
  assert.equal(MockWebSocket.instances.length, 1);

  const ws = MockWebSocket.instances[0];
  assert.equal(ws.url, 'wss://api.auralis.test/ws/events?ticket=ticket-alpha');
  assert.equal(/[?&]token=/.test(ws.url), false);

  ws.simulateOpen();
  assert.equal(controller.getStatus(), 'connected');

  controller.stop();
  assert.equal(controller.getStatus(), 'disconnected');
  assert.equal(ws.readyState, 3);
});

test('RealtimeController deduplicates events, advances cursor, and triggers sync signals', async () => {
  MockWebSocket.reset();
  const receivedEvents = [];
  const syncSignals = [];

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-2',
    requestTicket: async () => ({
      ticket: 'ticket-beta',
      websocketUrl: '/ws/events?ticket=ticket-beta',
    }),
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    onEvent: (event) => receivedEvents.push(event),
    onSyncSignal: (reason) => syncSignals.push(reason),
    initialCursor: '10',
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 10));

  const ws = MockWebSocket.instances[0];
  ws.simulateOpen();

  // 1. Send first event with cursor 15 (newer than 10)
  ws.simulateMessage({
    type: 'SYNC_CHANGED',
    resourceType: 'TASK',
    resourceId: 'task-100',
    cursor: 15,
    occurredAt: '2026-08-17T12:00:00Z',
  });

  assert.equal(receivedEvents.length, 1);
  assert.equal(syncSignals.length, 1);
  assert.equal(syncSignals[0], 'realtime');
  assert.equal(controller.getCursor(), '15');

  // 2. Send duplicate event (same type, resourceType, resourceId, cursor)
  ws.simulateMessage({
    type: 'SYNC_CHANGED',
    resourceType: 'TASK',
    resourceId: 'task-100',
    cursor: 15,
    occurredAt: '2026-08-17T12:05:00Z',
  });

  // Should be deduplicated - no new event or signal dispatched
  assert.equal(receivedEvents.length, 1);
  assert.equal(syncSignals.length, 1);
  assert.equal(controller.getCursor(), '15');

  // 3. Send event with older cursor (e.g. 12)
  ws.simulateMessage({
    type: 'SYNC_CHANGED',
    resourceType: 'SUBJECT',
    resourceId: 'sub-200',
    cursor: 12,
    occurredAt: '2026-08-17T12:06:00Z',
  });

  assert.equal(receivedEvents.length, 2);
  assert.equal(syncSignals.length, 2);
  // Cursor should NOT regress to 12
  assert.equal(controller.getCursor(), '15');

  // 4. Send event with newer cursor (e.g. 20)
  ws.simulateMessage({
    type: 'REVIEW_UPDATED',
    resourceType: 'KNOWLEDGE_BLOCK',
    resourceId: 'kb-300',
    cursor: 20,
    occurredAt: '2026-08-17T12:07:00Z',
  });

  assert.equal(receivedEvents.length, 3);
  assert.equal(syncSignals.length, 3);
  assert.equal(controller.getCursor(), '20');

  controller.stop();
});

test('RealtimeController requests a brand new ticket on reconnection without reusing old ticket', async () => {
  MockWebSocket.reset();
  let ticketCount = 0;

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-3',
    requestTicket: async () => {
      ticketCount++;
      return {
        ticket: `ticket-${ticketCount}`,
        websocketUrl: `/ws/events?ticket=ticket-${ticketCount}`,
      };
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 20, // fast retry for testing
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(MockWebSocket.instances.length, 1);
  const firstWs = MockWebSocket.instances[0];
  assert.equal(firstWs.url, 'wss://api.auralis.test/ws/events?ticket=ticket-1');
  firstWs.simulateOpen();

  // Simulate unexpected disconnect
  firstWs.simulateClose(1006, 'Abnormal closure');
  assert.equal(controller.getStatus(), 'reconnecting');

  // Wait for reconnect backoff timer (2^0 * 1000 is 1000ms, wait with lower backoff or trigger)
  // Let's verify ticketCount was 1 before timer fires
  assert.equal(ticketCount, 1);

  // Allow backoff to fire (since maxRetryDelayMs was set to 20ms)
  await new Promise((r) => setTimeout(r, 60));

  // A second ticket request MUST have been issued
  assert.equal(ticketCount, 2);
  assert.equal(MockWebSocket.instances.length, 2);
  const secondWs = MockWebSocket.instances[1];
  assert.equal(secondWs.url, 'wss://api.auralis.test/ws/events?ticket=ticket-2');

  controller.stop();
  assert.equal(controller.getStatus(), 'disconnected');
});

test('RealtimeController requests one background sync when a replacement socket opens so a READY Source converges', async () => {
  MockWebSocket.reset();
  let ticketCount = 0;
  let serverSourceStatus = 'INDEXING';
  let localSourceStatus = 'INDEXING';
  let backgroundSyncRequests = 0;

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-ready-reconnect',
    requestTicket: async () => {
      ticketCount += 1;
      return {
        ticket: `ticket-ready-${ticketCount}`,
        websocketUrl: `/ws/events?ticket=ticket-ready-${ticketCount}`,
      };
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 5,
    requestSync: () => {
      backgroundSyncRequests += 1;
      localSourceStatus = serverSourceStatus;
    },
  });

  controller.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const firstWs = MockWebSocket.instances[0];
  firstWs.simulateOpen();
  assert.equal(backgroundSyncRequests, 0);

  firstWs.simulateClose(1006, 'Abnormal closure');
  serverSourceStatus = 'READY';
  await new Promise((resolve) => setTimeout(resolve, 20));
  const replacementWs = MockWebSocket.instances[1];
  replacementWs.simulateOpen();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(backgroundSyncRequests, 1);
  assert.equal(localSourceStatus, 'READY');
  controller.stop();
});

test('RealtimeController tracks per-type cursors without cross-space pollution and forwards event context to requestSync', async () => {
  MockWebSocket.reset();
  const syncPayloads = [];

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-cursor-per-type',
    requestTicket: async () => ({
      ticket: 'ticket-cursor-types',
      websocketUrl: '/ws/events?ticket=ticket-cursor-types',
    }),
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 5,
    requestSync: (event) => {
      syncPayloads.push(event);
    },
  });

  controller.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const ws = MockWebSocket.instances[0];
  ws.simulateOpen();

  ws.simulateMessage({
    type: 'SYNC_CHANGED',
    resourceType: 'TASK',
    resourceId: 'task-1',
    cursor: 100,
  });
  ws.simulateMessage({
    type: 'REVIEW_UPDATED',
    resourceType: 'KNOWLEDGE_BLOCK',
    resourceId: 'kb-1',
    cursor: 3,
  });
  ws.simulateMessage({
    type: 'FOCUS_UPDATED',
    resourceType: 'FOCUS_SESSION',
    resourceId: 'focus-1',
    cursor: 7,
  });

  assert.equal(controller.getCursorForType('SYNC_CHANGED'), '100');
  assert.equal(controller.getCursorForType('REVIEW_UPDATED'), '3');
  assert.equal(controller.getCursorForType('FOCUS_UPDATED'), '7');
  assert.equal(controller.getCursorForType('OVERVIEW_UPDATED'), null);
  assert.deepEqual(
    syncPayloads.map((event) => [event?.type, event?.resourceType, event?.resourceId, event?.cursor]),
    [
      ['SYNC_CHANGED', 'TASK', 'task-1', '100'],
      ['REVIEW_UPDATED', 'KNOWLEDGE_BLOCK', 'kb-1', '3'],
      ['FOCUS_UPDATED', 'FOCUS_SESSION', 'focus-1', '7'],
    ],
  );

  // Reconnect triggers requestSync with undefined so coordinator can schedule a full convergence pass.
  ws.simulateClose(1006, 'disconnect');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const reconnectWs = MockWebSocket.instances[1];
  reconnectWs.simulateOpen();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(syncPayloads.length, 4);
  assert.equal(syncPayloads[3], undefined);

  controller.stop();
  assert.equal(controller.getCursorForType('SYNC_CHANGED'), null);
  assert.equal(controller.getCursorForType('REVIEW_UPDATED'), null);
  assert.equal(controller.getCursorForType('FOCUS_UPDATED'), null);
});

test('processing-owned reconciliation converges a missed READY Source without a realtime message', async () => {
  const localSource = { id: 'source-missed-ready', type: 'FILE', ingestionStatus: 'INDEXING' };
  const serverSource = { id: 'source-missed-ready', type: 'FILE', ingestionStatus: 'READY' };
  let readSyncRequests = 0;

  const result = await reconcileProcessingSource({
    sourceId: localSource.id,
    getSource: () => ({ ...localSource }),
    requestReadSync: () => {
      readSyncRequests += 1;
      localSource.ingestionStatus = serverSource.ingestionStatus;
    },
    maxAttempts: 3,
    waitMs: 0,
  });

  assert.equal(result, 'READY');
  assert.equal(readSyncRequests, 1);
  assert.equal(localSource.ingestionStatus, 'READY');
});

test('processing-owned reconciliation stops at FAILED or deletion and remains bounded', async () => {
  let failedSyncs = 0;
  let failedStatus = 'INDEXING';
  const failedResult = await reconcileProcessingSource({
    sourceId: 'source-failed',
    getSource: () => ({ id: 'source-failed', type: 'FILE', ingestionStatus: failedStatus }),
    requestReadSync: () => {
      failedSyncs += 1;
      failedStatus = 'FAILED';
    },
    maxAttempts: 3,
    waitMs: 0,
  });
  assert.equal(failedResult, 'FAILED');
  assert.equal(failedSyncs, 1);

  let deletedSyncs = 0;
  const deletedResult = await reconcileProcessingSource({
    sourceId: 'source-deleted',
    getSource: () => null,
    requestReadSync: () => { deletedSyncs += 1; },
    maxAttempts: 3,
    waitMs: 0,
  });
  assert.equal(deletedResult, 'DELETED');
  assert.equal(deletedSyncs, 0);

  let attempts = 0;
  const exhaustedResult = await reconcileProcessingSource({
    sourceId: 'source-stuck',
    getSource: () => ({ id: 'source-stuck', type: 'FILE', ingestionStatus: 'INDEXING' }),
    requestReadSync: () => { attempts += 1; },
    maxAttempts: 2,
    waitMs: 0,
  });
  assert.equal(exhaustedResult, 'EXHAUSTED');
  assert.equal(attempts, 2);
});

test('RealtimeController renews the ticket when its expiry is reached', async () => {
  MockWebSocket.reset();
  let ticketCount = 0;

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-expiry',
    requestTicket: async () => {
      ticketCount++;
      const ticket = `ticket-expiry-${ticketCount}`;
      return {
        ticket,
        expiresAt: new Date(Date.now() + 15).toISOString(),
        websocketUrl: `/ws/events?ticket=${ticket}`,
      };
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 5,
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 5));
  MockWebSocket.instances[0].simulateOpen();
  await new Promise((r) => setTimeout(r, 60));

  assert.ok(ticketCount >= 2);
  assert.ok(MockWebSocket.instances.length >= 2);
  assert.match(MockWebSocket.instances[1].url, /ticket-expiry-2/);
  controller.stop();
});

test('RealtimeController.stop() cleans up timers, listeners, and WebSocket', async () => {
  MockWebSocket.reset();

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-4',
    requestTicket: async () => ({
      ticket: 'ticket-stop-test',
      websocketUrl: '/ws/events?ticket=ticket-stop-test',
    }),
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 20,
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 10));

  const ws = MockWebSocket.instances[0];
  ws.simulateOpen();

  // Stop controller
  controller.stop();

  assert.equal(controller.getStatus(), 'disconnected');
  assert.equal(ws.readyState, 3);
  assert.equal(ws.onopen, null);
  assert.equal(ws.onmessage, null);
  assert.equal(ws.onerror, null);
  assert.equal(ws.onclose, null);

  // Even if ws close or retry was queued, no new socket should be created
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(MockWebSocket.instances.length, 1);
});

test('parseSseStream parses events, multiline data, comments, chunk splits, and abort signal', async () => {
  async function* makeChunks(chunks) {
    for (const chunk of chunks) {
      yield chunk;
    }
  }

  // 1. Basic SSE stream with multiple event types
  const chunks = [
    'event: feed.started\ndata: {"conversationId":"conv-1","messageId":"m-1"}\n\n',
    ': keepalive ping\n',
    'event: citation\ndata: {"sourceId":"s-10","chunkId":"c-10","ordinal":1,"similarity":0.92}\n\n',
    'event: feed.fragment\ndata: Hello \n\n',
    'event: feed.fragment\ndata: World!\n\n',
    'event: feed.completed\ndata: {"conversationId":"conv-1","messageId":"m-1","content":"Hello World!"}\n\n',
  ];

  const events = [];
  for await (const ev of parseSseStream(makeChunks(chunks))) {
    events.push(ev);
  }

  assert.equal(events.length, 5);
  assert.equal(events[0].event, 'feed.started');
  assert.deepEqual(events[0].data, { conversationId: 'conv-1', messageId: 'm-1' });
  assert.equal(events[1].event, 'citation');
  assert.deepEqual(events[1].data, { sourceId: 's-10', chunkId: 'c-10', ordinal: 1, similarity: 0.92 });
  assert.equal(events[2].event, 'feed.fragment');
  assert.equal(events[2].data, 'Hello ');
  assert.equal(events[3].event, 'feed.fragment');
  assert.equal(events[3].data, 'World!');
  assert.equal(events[4].event, 'feed.completed');
  assert.deepEqual(events[4].data, { conversationId: 'conv-1', messageId: 'm-1', content: 'Hello World!' });

  // 2. Chunks split across field and line boundaries
  const splitChunks = [
    'event: feed.',
    'fragment\ndata: split-',
    'chunk\n',
    '\n',
  ];
  const splitEvents = [];
  for await (const ev of parseSseStream(makeChunks(splitChunks))) {
    splitEvents.push(ev);
  }
  assert.equal(splitEvents.length, 1);
  assert.equal(splitEvents[0].event, 'feed.fragment');
  assert.equal(splitEvents[0].data, 'split-chunk');

  const crlfSplitEvents = [];
  for await (const ev of parseSseStream(makeChunks([
    'event: feed.fragment\r',
    '\ndata: CRLF\r\n\r',
    '\n',
  ]))) {
    crlfSplitEvents.push(ev);
  }
  assert.equal(crlfSplitEvents.length, 1);
  assert.equal(crlfSplitEvents[0].data, 'CRLF');

  // 3. Multiline data lines concatenated with \n
  const multilineChunks = ['data: first line\ndata: second line\n\n'];
  const multilineEvents = [];
  for await (const ev of parseSseStream(makeChunks(multilineChunks))) {
    multilineEvents.push(ev);
  }
  assert.equal(multilineEvents.length, 1);
  assert.equal(multilineEvents[0].data, 'first line\nsecond line');

  // 4. AbortSignal cleanly terminates stream
  const abortController = new AbortController();
  async function* infiniteStream() {
    let count = 0;
    while (true) {
      yield `event: feed.fragment\ndata: ${count++}\n\n`;
    }
  }
  const receivedWhileAborting = [];
  for await (const ev of parseSseStream(infiniteStream(), { signal: abortController.signal })) {
    receivedWhileAborting.push(ev);
    if (receivedWhileAborting.length === 2) {
      abortController.abort();
    }
  }
  assert.equal(receivedWhileAborting.length, 2);
});

test('Review API exposes FSRS-6 endpoints and removes legacy wrappers', () => {
  for (const method of ['recordReview', 'undoReview', 'updateSubjectSettings', 'getChanges']) {
    assert.equal(typeof useReviewApi[method], 'function', `${method} must exist`);
  }
  for (const method of ['getDueReviews', 'getReviewQueue', 'recordEvent', 'recordReviewEvent', 'getHistory', 'getReviewHistory', 'selectReview', 'getLifecycleHistory', 'getLifecycleChanges']) {
    assert.equal(method in useReviewApi, false, `${method} must be removed`);
  }
});

test('Unified sync snapshot pages, focus sessions, and FSRS-6 review changes adhere to OpenAPI contract', async () => {
  const calls = [];
  const origGet = request.get;

  try {
    request.get = async (url, config) => {
      calls.push({ method: 'GET', url, config });
      if (url === '/api/sync/snapshot/pages') {
        return {
          latestCursor: 'cur-10',
          resourceType: config.params?.resourceType ?? 'SUBJECT',
          items: [],
          nextCursor: null,
          hasMore: false,
        };
      }
      if (url === '/api/focus-sessions') {
        return { items: [], nextSeq: 7, hasMore: false };
      }
      return { states: [], subjectSettings: [], events: [], nextSeq: 12, hasMore: false };
    };

    const page = await useSyncApi.getSnapshotPage({ resourceType: 'TASK', cursor: 'cur-0', limit: 200 });
    assert.equal(calls[0].url, '/api/sync/snapshot/pages');
    assert.deepEqual(calls[0].config?.params, { resourceType: 'TASK', cursor: 'cur-0', limit: 200 });
    assert.equal(page.latestCursor, 'cur-10');

    const focusPage = await useFocusSessionApi.list({ afterSeq: 3, limit: 100 });
    assert.equal(calls[1].url, '/api/focus-sessions');
    assert.deepEqual(calls[1].config?.params, { afterSeq: 3, limit: 100 });
    assert.equal(focusPage.nextSeq, 7);

    const reviewChanges = await useReviewApi.getChanges({ afterSeq: 4, limit: 50 });
    assert.equal(calls[2].url, '/api/reviews/changes');
    assert.deepEqual(calls[2].config?.params, { afterSeq: 4, limit: 50 });
    assert.equal(reviewChanges.nextSeq, 12);
  } finally {
    request.get = origGet;
  }
});

test('Asset API upload-intent, complete, download-url and size validation contract', async () => {
  const calls = [];
  const origPost = request.post;

  try {
    request.post = async (url, data, config) => {
      calls.push({ method: 'POST', url, data, config });
      if (url === '/api/assets/upload-intents') {
        return {
          assetId: 'ast-100',
          uploadUrl: 'https://minio.auralis.test/bucket/ast-100',
          headers: { 'Content-Type': 'application/pdf' },
          expiresAt: '2026-08-20T13:00:00Z',
          uploadStatus: 'UPLOADING',
        };
      }
      if (url.endsWith('/complete')) {
        return { id: 'ast-100', uploadStatus: 'READY' };
      }
      if (url.endsWith('/download-url')) {
        return { url: 'https://minio.auralis.test/bucket/ast-100?sign=xyz', expiresAt: '2026-08-20T13:00:00Z' };
      }
      return {};
    };

    // createUploadIntent
    const intentPayload = {
      baseVersion: 0,
      clientImportId: '00000000-0000-4000-8000-000000000001',
      originalName: 'notes.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    };
    const intent = await createUploadIntent(intentPayload);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].url, '/api/assets/upload-intents');
    assert.deepEqual(calls[0].data, intentPayload);
    assert.equal(intent.assetId, 'ast-100');

    // completeUpload
    const completed = await completeUpload('ast-100');
    assert.equal(calls[1].method, 'POST');
    assert.equal(calls[1].url, '/api/assets/ast-100/complete');
    assert.equal(completed.id, 'ast-100');
    assert.equal(completed.uploadStatus, 'READY');

    // getDownloadUrl
    const download = await getDownloadUrl('ast-100');
    assert.equal(calls[2].method, 'POST');
    assert.equal(calls[2].url, '/api/assets/ast-100/download-url');
    assert.match(download.url ?? '', /minio/);

    // validateFileSize
    assert.throws(() => validateFileSize({ size: 55 * 1024 * 1024 }), /超过上限/);
    assert.doesNotThrow(() => validateFileSize({ size: 10 * 1024 * 1024 }));
  } finally {
    request.post = origPost;
  }
});

test('AI Client calls settings and conversations through direct DTO endpoints', async () => {
  const calls = [];
  const origGet = request.get;
  const origPost = request.post;
  const origPut = request.put;
  const origDelete = request.delete;

  try {
    request.get = async (url, config) => {
      calls.push({ method: 'GET', url, config });
      if (url === '/actuator/health') return { status: 'UP' };
      if (url === '/api/ai/settings') return [{ provider: 'DEEPSEEK', hasApiKey: true }];
      if (url === '/api/ai/conversations') return [{ id: 'conv-1', title: 'Chat 1' }];
      if (url.startsWith('/api/ai/conversations/')) return { id: 'conv-1', title: 'Chat 1', messages: [] };
      return {};
    };
    request.post = async (url, data, config) => {
      calls.push({ method: 'POST', url, data, config });
      if (url === '/api/ai/conversations') return { id: 'conv-created', title: data?.title };
      return {};
    };
    request.put = async (url, data, config) => {
      calls.push({ method: 'PUT', url, data, config });
      return { provider: data?.provider, hasApiKey: true };
    };
    request.delete = async (url, config) => {
      calls.push({ method: 'DELETE', url, config });
      return undefined;
    };

    // getAiSettings & updateAiSettings
    const settings = await getAiSettings();
    assert.equal(settings[0].provider, 'DEEPSEEK');
     await updateAiSettings({
       provider: 'DEEPSEEK',
       baseUrl: 'https://api.deepseek.com',
       chatModel: 'deepseek-chat',
       embeddingModel: 'text-embedding-3-small',
       apiKey: 'sk-test',
     });
    assert.equal(calls[1].method, 'PUT');
    assert.equal(calls[1].url, '/api/ai/settings');

    // listConversations & createConversation & getConversation & deleteConversation
    const convs = await listConversations();
    assert.equal(convs.length, 1);
    await createConversation({ baseVersion: 0, title: 'Math Help' });
    assert.equal(calls[3].method, 'POST');
    assert.equal(calls[3].url, '/api/ai/conversations');

    await getConversation('conv-1');
    assert.equal(calls[4].method, 'GET');
    assert.equal(calls[4].url, '/api/ai/conversations/conv-1');

    await deleteConversation('conv-1', 2);
    assert.equal(calls[5].method, 'DELETE');
    assert.equal(calls[5].url, '/api/ai/conversations/conv-1');
    assert.deepEqual(calls[5].config?.params, { baseVersion: 2 });

  } finally {
    request.get = origGet;
    request.post = origPost;
    request.put = origPut;
    request.delete = origDelete;
  }
});

test('AI Client streams protocol-1 envelopes from the message endpoint', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  setActivePinia(createPinia());
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestInit;
  const command = {
    protocolVersion: 1,
    action: 'turn',
    conversationId: 'conv-1',
    requestId: 'req-1',
    content: 'Hi',
  };
  const identifiers = {
    protocolVersion: 1,
    conversationId: 'conv-1',
    requestId: 'req-1',
    runId: 'run-1',
    attemptId: 'attempt-1',
    userMessageId: 'msg-user',
    replyMessageId: 'msg-reply',
  };
  const envelopes = [
    { ...identifiers, sequence: 1, event: 'run.started', payload: {} },
    { ...identifiers, sequence: 2, event: 'text.delta', payload: { text: 'Hello', publicTextDelta: 'Hello' } },
  ];

  globalThis.fetch = async (url, init) => {
    requestUrl = url;
    requestInit = init;
    return new Response(
      envelopes.map((envelope) => 'event: ' + envelope.event + '\ndata: ' + JSON.stringify(envelope) + '\n\n').join(''),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  };

  try {
    const events = [];
    for await (const event of streamAiMessage(command)) {
      events.push(event);
    }

    assert.match(requestUrl, /\/api\/ai\/messages\/stream$/);
    assert.equal(requestInit.method, 'POST');
    assert.equal(requestInit.headers.Accept, 'text/event-stream');
    // Provider is intentionally omitted; the server resolves AURALIS_AI_DEFAULT_PROVIDER.
    assert.deepEqual(JSON.parse(requestInit.body), command);
    assert.deepEqual(events, envelopes);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('subject chat restores its bound history and explicitly starts a new unbound conversation', async (t) => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { useAuthStore } = await import('../src/store/useAuthStore.ts');
  const { useChatStore } = await import('../src/store/useChatStore.ts');
  const previousStorage = globalThis.localStorage;
  const storage = new Map([['auralis.chat.protocol1.user-1.subject-1', 'conv-1']]);
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  t.after(() => {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
    setActivePinia(undefined);
  });
  setActivePinia(createPinia());
  useAuthStore().user = { id: 'user-1' };
  const boundConversation = {
    id: 'conv-1',
    title: 'Subject history',
    version: 1,
    chatProtocolVersion: 1,
    chatSupported: true,
    chatScopeState: 'BOUND',
    chatScope: { subjectId: 'subject-1', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
  };
  t.mock.method(request, 'get', async (url) => {
    if (url === '/api/ai/conversations') return [boundConversation];
    assert.equal(url, '/api/ai/conversations/conv-1');
    return { ...boundConversation, messages: [{ id: 'msg-1', role: 'USER', content: 'Earlier question' }] };
  });
  const create = t.mock.method(request, 'post', async (url) => {
    assert.equal(url, '/api/ai/conversations');
    return { id: 'conv-2', chatScopeState: 'UNBOUND' };
  });

  const chat = useChatStore();
  assert.equal(await chat.startSubjectConversation('subject-1'), 'conv-1');
  assert.equal(create.mock.callCount(), 0);
  assert.equal(chat.isBoundSession, true);
  assert.equal(chat.messages[0]?.content, 'Earlier question');
  assert.equal(await chat.startNewSubjectConversation('subject-1'), 'conv-2');
  assert.equal(create.mock.callCount(), 1);
  assert.equal(chat.activeSession.chatScopeState, 'UNBOUND');
  assert.deepEqual(chat.messages, []);
  assert.equal(storage.get('auralis.chat.protocol1.user-1.subject-1'), 'conv-2');
});

test('RealtimeController fences stale ticket rejections and stale socket close across reconnect (A9)', async () => {
  MockWebSocket.reset();
  let rejectTicket1;
  let ticketCall = 0;
  let reconnectTicketCount = 0;

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-uuid-a9',
    requestTicket: () => {
      ticketCall += 1;
      if (ticketCall === 1) {
        return new Promise((_, reject) => { rejectTicket1 = reject; });
      }
      reconnectTicketCount += 1;
      return Promise.resolve({
        ticket: `ticket-${ticketCall}`,
        websocketUrl: `/ws/events?ticket=ticket-${ticketCall}`,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 15,
  });

  controller.start();
  controller.stop();
  controller.start();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(MockWebSocket.instances.length, 1);
  const ws2 = MockWebSocket.instances[0];
  ws2.simulateOpen();
  assert.equal(controller.getStatus(), 'connected');

  // Late rejection of attempt 1 must not clobber healthy attempt 3 or schedule reconnect
  rejectTicket1(new Error('stale ticket failure'));
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(controller.getStatus(), 'connected');
  assert.equal(MockWebSocket.instances.length, 1);

  // Swap session via reconnect() while detaching ws2 safely; calling saved stale onclose must not affect ws3
  const savedWs2OnClose = ws2.onclose;
  controller.reconnect();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(MockWebSocket.instances.length, 2);
  const ws3 = MockWebSocket.instances[1];
  ws3.simulateOpen();
  assert.equal(controller.getStatus(), 'connected');

  savedWs2OnClose?.({ code: 1006, reason: 'stale close', wasClean: false });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(controller.getStatus(), 'connected');
  assert.equal(reconnectTicketCount, 2);
  controller.stop();
});

test('fetchSseStream maps non-JSON error Response via single read and triggers silent refresh on non-JSON 401', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('<html>502 Bad Gateway</html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    });

    await assert.rejects(
      async () => {
        for await (const _event of fetchSseStream('/api/ai/messages/stream', { method: 'POST' })) {
          // should not yield
        }
      },
      (error) => error instanceof ApiProblemError && error.status === 502,
    );

    const seenTokens = [];
    let refreshCount = 0;
    globalThis.fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      seenTokens.push(headers.get('Authorization'));
      if (seenTokens.length === 1) {
        return new Response('Unauthorized', {
          status: 401,
          headers: { 'content-type': 'text/plain' },
        });
      }
      return new Response('event: done\ndata: {"ok":true}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    };

    const events = [];
    for await (const event of streamWithAccessTokenRefresh(
      'expired-token',
      (token) => fetchSseStream('/api/ai/messages/stream', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }),
      async () => {
        refreshCount += 1;
        return 'fresh-token';
      },
    )) {
      events.push(event);
    }

    assert.equal(refreshCount, 1);
    assert.deepEqual(seenTokens, ['Bearer expired-token', 'Bearer fresh-token']);
    assert.deepEqual(events, [{ event: 'done', data: { ok: true }, id: undefined }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Commit 4A: Base64URL SyncCursor ordering, strict offline status check, and isolated projection events', async () => {
  const { isOfflineTransportFailure, publishProjectionChange, subscribeProjectionChange } = await import('../src/services/localCore.ts');

  const encodeSyncCursor = (value) => {
    const buf = Buffer.alloc(8);
    buf.writeBigInt64BE(BigInt(value));
    return buf.toString('base64url');
  };

  assert.equal(isNewerCursor(encodeSyncCursor(10), encodeSyncCursor(9)), true);
  assert.equal(isNewerCursor(encodeSyncCursor(9), encodeSyncCursor(10)), false);
  assert.equal(isNewerCursor(encodeSyncCursor(10), encodeSyncCursor(10)), false);
  assert.equal(isNewerCursor(encodeSyncCursor(1n << 40n), encodeSyncCursor((1n << 40n) - 1n)), true);
  assert.equal(isNewerCursor(encodeSyncCursor((1n << 40n) - 1n), encodeSyncCursor(1n << 40n)), false);

  assert.equal(isOfflineTransportFailure({ status: null }), false);
  assert.equal(isOfflineTransportFailure({ status: '' }), false);
  assert.equal(isOfflineTransportFailure({ status: false }), false);
  assert.equal(isOfflineTransportFailure({ status: 0 }), true);

  let secondListenerCalled = 0;
  const unsub1 = subscribeProjectionChange(() => {
    throw new Error('sync listener boom');
  });
  const unsub2 = subscribeProjectionChange(async () => {
    throw new Error('async listener boom');
  });
  const unsub3 = subscribeProjectionChange(() => {
    secondListenerCalled += 1;
  });
  try {
    publishProjectionChange({ resourceTypes: new Set(['TASK']) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(secondListenerCalled, 1);
  } finally {
    unsub1();
    unsub2();
    unsub3();
  }
});

test('Commit 4B: RealtimeController ignores local clock skew on expiresAt, syncs after start() during reconnect backoff, and absorbs async requestSync errors', async () => {
  MockWebSocket.reset();
  const syncArgs = [];
  let attempt = 0;

  const controller = new RealtimeController({
    getServerDeviceId: () => 'dev-clock-skew',
    requestTicket: async () => {
      attempt += 1;
      return {
        ticket: `ticket-skew-${attempt}`,
        // Past timestamp relative to skewed client clock; server still validates real TTL.
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        websocketUrl: `/ws/events?ticket=ticket-skew-${attempt}`,
      };
    },
    getRuntimeConfig: () => ({
      apiBaseUrl: 'https://api.auralis.test',
      websocketBaseUrl: 'wss://api.auralis.test',
      isTauri: false,
    }),
    websocketFactory: (url) => new MockWebSocket(url),
    maxRetryDelayMs: 200,
    requestSync: async (ev) => {
      syncArgs.push(ev);
      throw new Error('async sync boom');
    },
  });

  controller.start();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(MockWebSocket.instances.length, 1);
  const firstWs = MockWebSocket.instances[0];
  firstWs.simulateOpen();
  assert.equal(controller.getStatus(), 'connected');

  // Drop socket to enter reconnect backoff, then wake early via controller.start().
  firstWs.simulateClose(1006, 'drop');
  assert.equal(controller.getStatus(), 'reconnecting');

  controller.start();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(MockWebSocket.instances.length, 2);
  const secondWs = MockWebSocket.instances[1];
  secondWs.simulateOpen();
  secondWs.simulateMessage({ type: 'SYNC_CHANGED', resourceType: 'TASK', resourceId: 't-skew', cursor: 5 });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(controller.getStatus(), 'connected');
  assert.equal(syncArgs.length, 2);
  assert.equal(syncArgs[0], undefined, 'start() during reconnect backoff must still issue catch-up sync(undefined) on open');
  assert.equal(syncArgs[1]?.resourceId, 't-skew');
  controller.stop();
});
