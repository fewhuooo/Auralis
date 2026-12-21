import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createRawTestSqlite, createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs';

const srcRootUrl = new URL('../src/', import.meta.url).href;
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url);

const {
  LocalConflictError,
  LocalRepository,
} = await import('../src/services/localRepository.ts');
const { createVersionedLocalSchema } = await import('../src/services/localSchema.ts');
const { LOCAL_CORE_SCHEMA_VERSION } = await import('../src/services/localCore.ts');
const { serializeLocalSqlDatabase } = await import('../src/services/localSqlQueue.ts');
const { LocalDatabaseRuntime } = await import('../src/services/localDatabaseRuntime.ts');
const { runSyncCycle } = await import('../src/services/syncCycle.ts');

test('knowledge conflict retains the local draft and requires explicit resolution against the latest cloud version', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('knowledge-conflict-owner', 'device', { sql: sqlite });
    const block = { id: 'block', subjectId: 'subject', title: 'Original', content: 'Original body', version: 2 };
    const local = { ...block, title: 'Draft title', content: 'Draft body' };
    const conflict = { ...block, title: 'Cloud edit', version: 3 };
    const newer = { ...conflict, subjectId: 'moved-subject', sourceId: 'new-source', version: 4 };
    const receipt = { clientMutationId: 'original-update', resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      mutationType: 'UPDATE' };
    const originalPayload = { subjectId: block.subjectId, title: local.title, content: local.content };
    await repository.upsert('KNOWLEDGE_BLOCK', block.id, block, { version: block.version });
    await repository.commitMutation({ resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      value: local, version: block.version, deletedAt: null, expectedLocalVersion: block.version,
      requireActiveResource: true, mutation: { ...receipt, baseVersion: block.version, payload: originalPayload } });
    await repository.claimPending(1);
    await repository.settleMutation({ ...receipt, status: 'conflict', error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: conflict, remoteVersion: conflict.version });
    await repository.upsertFromSync('KNOWLEDGE_BLOCK', block.id, newer,
      { version: newer.version, deletedAt: null, syncStatus: 'synced' });
    assert.deepEqual((await repository.read('KNOWLEDGE_BLOCK', block.id)).value, local);
    assert.equal((await repository.listUnresolved('KNOWLEDGE_BLOCK'))[0].remoteVersion, 4);
    const resolution = { blockId: block.id, clientMutationId: receipt.clientMutationId, local };
    await assert.rejects(repository.resolveKnowledgeBlockConflict({ ...resolution, remote: conflict }), LocalConflictError);
    assert.deepEqual((await repository.listUnresolved('KNOWLEDGE_BLOCK'))[0].payload, originalPayload);
    await repository.resolveKnowledgeBlockConflict({ ...resolution, remote: newer, retryId: 'fresh-update' });
    const pending = await repository.listUnresolved('KNOWLEDGE_BLOCK');
    assert.equal(pending.length, 1);
    assert.equal(pending[0].clientMutationId, 'fresh-update');
    assert.equal(pending[0].baseVersion, 4);
    assert.equal(pending[0].payload.subjectId, newer.subjectId);
    assert.equal(pending[0].payload.sourceId, newer.sourceId);
    assert.equal(pending[0].payload.content, local.content);
    const updated = await repository.read('KNOWLEDGE_BLOCK', block.id);
    assert.equal(updated.value.title, local.title);
    assert.equal(updated.version, 4);
    await repository.claimPending(1);
    const cloud = { ...newer, title: 'Another cloud edit', version: 5 };
    await repository.settleMutation({ ...receipt, clientMutationId: 'fresh-update', status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT', remoteValue: cloud, remoteVersion: cloud.version });
    await repository.resolveKnowledgeBlockConflict({ blockId: block.id, clientMutationId: 'fresh-update',
      local: updated.value, remote: cloud });
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
    assert.deepEqual((await repository.read('KNOWLEDGE_BLOCK', block.id)).value, cloud);
    assert.equal(await repository.upsertFromSync('KNOWLEDGE_BLOCK', block.id, newer,
      { version: newer.version, deletedAt: null, syncStatus: 'synced' }), false);
    const lastDraft = { ...cloud, content: 'Draft after cloud edit' };
    await repository.commitMutation({ resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      value: lastDraft, version: cloud.version, deletedAt: null, expectedLocalVersion: cloud.version,
      requireActiveResource: true, mutation: { ...receipt, clientMutationId: 'deleted-update',
        baseVersion: cloud.version, payload: { ...originalPayload, content: lastDraft.content } } });
    await repository.claimPending(1);
    await repository.settleMutation({ ...receipt, clientMutationId: 'deleted-update', status: 'error', error: 'RESOURCE_NOT_FOUND' });
    const deletedAt = '2026-11-13T00:00:00Z';
    const tombstone = { ...cloud, version: 6, deletedAt };
    await repository.upsertFromSync('KNOWLEDGE_BLOCK', block.id, tombstone,
      { version: tombstone.version, deletedAt, syncStatus: 'synced' });
    assert.deepEqual((await repository.read('KNOWLEDGE_BLOCK', block.id)).value, lastDraft);
    const deletionResolution = { blockId: block.id, clientMutationId: 'deleted-update', local: lastDraft, remote: tombstone };
    await assert.rejects(repository.resolveKnowledgeBlockConflict({ ...deletionResolution, retryId: 'bad-update' }), LocalConflictError);
    await repository.resolveKnowledgeBlockConflict(deletionResolution);
    assert.equal((await repository.read('KNOWLEDGE_BLOCK', block.id)).deletedAt, deletedAt);
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
    const archived = sqlite.raw.prepare('SELECT status, base_version, payload FROM local_mutations WHERE client_mutation_id = ?')
      .get(receipt.clientMutationId);
    assert.equal(archived.status, 'rejected');
    assert.equal(archived.base_version, block.version);
    assert.deepEqual(JSON.parse(archived.payload), originalPayload);
  } finally {
    sqlite.close();
  }
});

test('knowledge delete rejects a stale local view and restores the active cloud version after remote rejection', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('knowledge-delete-owner', 'device', { sql: sqlite });
    const block = { id: 'block', subjectId: 'subject', title: 'Original', content: 'Original body', version: 2 };
    const deletedAt = '2026-11-13T00:00:00Z';
    const receipt = { clientMutationId: 'stale-delete', resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      mutationType: 'DELETE' };
    const commitDelete = (version) => repository.commitMutation({ resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      value: { ...block, deletedAt }, version, deletedAt, expectedLocalVersion: version, requireActiveResource: true,
      mutation: { ...receipt, baseVersion: version, payload: { id: block.id } } });
    await repository.upsert('KNOWLEDGE_BLOCK', block.id, block, { version: block.version });
    await assert.rejects(commitDelete(1), LocalConflictError);
    assert.equal((await repository.read('KNOWLEDGE_BLOCK', block.id)).deletedAt, null);
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
    await commitDelete(block.version);
    await repository.claimPending(1);
    const current = { ...block, title: 'Current cloud title', version: 3 };
    await repository.settleMutation({ ...receipt, status: 'conflict', error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: current, remoteVersion: current.version });
    const restored = await repository.read('KNOWLEDGE_BLOCK', block.id);
    assert.equal(restored.deletedAt, null);
    assert.equal(restored.syncStatus, 'synced');
    assert.deepEqual(restored.value, current);
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
    await repository.commitMutation({ resourceType: 'KNOWLEDGE_BLOCK', resourceId: block.id,
      value: { ...current, deletedAt }, version: current.version, deletedAt, expectedLocalVersion: current.version,
      requireActiveResource: true, mutation: { ...receipt, clientMutationId: 'new-delete', baseVersion: current.version,
        payload: { id: block.id } } });
    await repository.claimPending(1);
    await repository.settleMutation({ ...receipt, clientMutationId: 'new-delete', status: 'error', error: 'RESOURCE_NOT_FOUND' });
    assert.equal((await repository.read('KNOWLEDGE_BLOCK', block.id)).deletedAt, deletedAt);
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
  } finally {
    sqlite.close();
  }
});

test('SQLite schema and repository keep user predicates and user rows isolated', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const first = new LocalRepository('user-a', 'device-1', { sql: sqlite });
    const second = new LocalRepository('user-b', 'device-1', { sql: sqlite });

    await first.upsert('TASK', 'task-1', { title: 'Read' }, { version: 2 });
    await second.upsert('TASK', 'task-1', { title: 'Write' }, { version: 4 });
    await first.enqueueMutation({ clientMutationId: 'same-id', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 2, payload: { title: 'Read more' } });
    await second.enqueueMutation({ clientMutationId: 'same-id', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 4, payload: { title: 'Write more' } });

    assert.equal((await first.read('TASK', 'task-1'))?.value.title, 'Read');
    assert.equal((await second.read('TASK', 'task-1'))?.value.title, 'Write');
    assert.equal((await first.listPending())[0]?.userId, 'user-a');
    assert.equal((await second.listPending())[0]?.userId, 'user-b');

    const tables = sqlite.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name);
    assert.ok(tables.includes('sync_metadata'));
    assert.ok(tables.includes('subjects'));
    assert.ok(tables.includes('sources'));
    assert.ok(tables.includes('knowledge_blocks'));
    assert.ok(tables.includes('tasks'));
    assert.ok(tables.includes('notes'));
    assert.equal(tables.includes('relations'), false);
    assert.ok(tables.includes('assets'));
    assert.ok(tables.includes('review_states'));
    assert.ok(tables.includes('focus_sessions'));
    assert.ok(tables.includes('local_mutations'));

    const metadataColumns = sqlite.raw
      .prepare('PRAGMA table_info(sync_metadata)')
      .all()
      .map((row) => row.name);
    assert.deepEqual(metadataColumns.slice(0, 5), ['user_id', 'device_id', 'cursor', 'focus_sync_seq', 'review_sync_seq']);
  } finally {
    sqlite.close();
  }
});

test('preinitialized SQLite schema is reused by repositories without repeating DDL', async () => {
  const sqlite = createRawTestSqlite();
  let schemaMigrationWrites = 0;
  const originalExecute = sqlite.execute;
  const countedSql = {
    ...sqlite,
    execute(query, bindValues) {
      if (query.includes('INSERT OR IGNORE INTO local_schema_migrations')) schemaMigrationWrites += 1;
      return originalExecute(query, bindValues);
    },
  };
  try {
    await createVersionedLocalSchema(countedSql);
    const schemaReady = Promise.resolve();
    const first = new LocalRepository('user-a', 'device-1', { sql: countedSql, schemaReady });
    const second = new LocalRepository('user-b', 'device-1', { sql: countedSql, schemaReady });

    await Promise.all([
      first.upsert('TASK', 'task-1', { title: 'One' }),
      second.upsert('TASK', 'task-2', { title: 'Two' }),
    ]);

    assert.equal(schemaMigrationWrites, 1);
  } finally {
    sqlite.close();
  }
});

test('serialized local SQL adapter never executes concurrent commands', async () => {
  let active = 0;
  let maxActive = 0;
  const events = [];
  const raw = {
    async execute(sql) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push(`start:${sql}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`end:${sql}`);
      active -= 1;
    },
    async select() {
      return [];
    },
  };

  const sql = serializeLocalSqlDatabase(raw);
  await Promise.all([sql.execute('first'), sql.execute('second')]);

  assert.equal(maxActive, 1);
  assert.deepEqual(events, ['start:first', 'end:first', 'start:second', 'end:second']);
});

test('local database runtime loads once and returns one repository per scope', async () => {
  const runtime = new LocalDatabaseRuntime();
  let loads = 0;
  const load = async () => {
    loads += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { name: 'auralis.db' };
  };

  const [firstDatabase, secondDatabase] = await Promise.all([runtime.initialize(load), runtime.initialize(load)]);
  const firstRepository = runtime.getOrCreate('user-a:device-1', () => ({ id: 'first' }));
  const secondRepository = runtime.getOrCreate('user-a:device-1', () => ({ id: 'second' }));

  assert.equal(loads, 1);
  assert.equal(firstDatabase, secondDatabase);
  assert.equal(firstRepository, secondRepository);
});

test('saveCursor persists the current local schema version', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('user-a', 'device-1', { sql: sqlite });
    await repository.saveCursor('cursor-1');

    const row = sqlite.raw
      .prepare('SELECT schema_version FROM sync_metadata WHERE user_id = ? AND device_id = ?')
      .get('user-a', 'device-1');
    assert.equal(row.schema_version, LOCAL_CORE_SCHEMA_VERSION);
  } finally {
    sqlite.close();
  }
});


test('PC SQLite startup retries failed schema initialization and initializes v18 structured schema', async (t) => {
  const sqlite = createRawTestSqlite();
  const previousWindow = globalThis.window;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    sqlite.close();
  });

  const sqliteBusy = new Error('database is locked');
  let loads = 0;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      async invoke(command, args) {
        switch (command) {
          case 'plugin:sql|load':
            loads += 1;
            return args.db;
          case 'initialize_local_database_pool':
            return;
          case 'plugin:sql|execute':
            if (loads === 1 && args.query.includes('INSERT OR IGNORE INTO local_schema_migrations')) throw sqliteBusy;
            await sqlite.execute(args.query, args.values);
            return [0, null];
          case 'plugin:sql|select':
            return sqlite.select(args.query, args.values);
          default:
            throw new Error(`Unexpected Tauri command: ${command}`);
        }
      },
    },
  };

  const { getLocalAssetRepository, getLocalRepository, getScopedSqlDatabase } = await import('../src/services/localDb.ts');
  await assert.rejects(getLocalAssetRepository('user-a', 'device-1'), sqliteBusy);
  assert.throws(() => getScopedSqlDatabase('user-a', 'device-1'), /LOCAL_DATABASE_NOT_INITIALIZED/);
  const repository = await getLocalRepository('user-a', 'device-1');
  assert.equal(loads, 2);
  await repository.upsert('SUBJECT', 'current-1', { name: 'Active' }, { version: 1 });

  assert.equal((await repository.read('SUBJECT', 'current-1'))?.value.name, 'Active');
  assert.equal((await sqlite.select('SELECT version FROM local_schema_migrations'))[0]?.version, LOCAL_CORE_SCHEMA_VERSION);
  assert.deepEqual(
    (await sqlite.select('SELECT subject_id, name FROM subjects')).map((row) => ({ ...row })),
    [{ subject_id: 'current-1', name: 'Active' }],
  );
  const tables = (await sqlite.select("SELECT name FROM sqlite_master WHERE type = 'table'")).map((row) => row.name);
  assert.ok(tables.includes('knowledge_blocks'));
  const retiredTables = ['legacy_sync_metadata', 'legacy_local_mutations', 'task_blocks', 'chat_sessions', 'chat_messages', 'source_files'];
  assert.deepEqual(tables.filter((name) => retiredTables.includes(name)), []);
});

test('tombstone remains readable and stale baseVersion returns a conflict', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const first = new LocalRepository('user-a', 'device-1', { sql: sqlite, now: () => '2026-08-20T00:00:00.000Z' });
    await first.upsert('KNOWLEDGE_BLOCK', 'block-1', { title: 'Limits' }, { version: 7 });

    const tombstone = await first.tombstone('KNOWLEDGE_BLOCK', 'block-1', {
      baseVersion: 7,
      deletedAt: '2026-08-20T01:00:00.000Z',
    });
    assert.equal(tombstone.deletedAt, '2026-08-20T01:00:00.000Z');
    assert.equal(tombstone.syncStatus, 'pending');
    assert.equal((await first.list('KNOWLEDGE_BLOCK')).length, 1);
    assert.equal((await first.list('KNOWLEDGE_BLOCK', { includeDeleted: false })).length, 0);

    await assert.rejects(
      first.upsert('KNOWLEDGE_BLOCK', 'block-1', { title: 'Stale update' }, { baseVersion: 6 }),
      (error) => error instanceof LocalConflictError && error.code === 'LOCAL_VERSION_CONFLICT',
    );
  } finally {
    sqlite.close();
  }
});

test('snapshot reset replaces remote rows while preserving pending payload and mutation', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const first = new LocalRepository('user-a', 'device-1', { sql: sqlite, now: () => '2026-08-20T00:00:00.000Z' });
    await first.upsert('TASK', 'task-1', { title: 'Local edit' }, { version: 5, syncStatus: 'pending' });
    await first.enqueueMutation({
      clientMutationId: 'mutation-1',
      resourceType: 'TASK',
      resourceId: 'task-1',
      mutationType: 'UPDATE',
      baseVersion: 5,
      payload: { title: 'Local edit' },
    });

    await first.replaceSnapshotPreservingPending([
      { resourceType: 'TASK', resourceId: 'task-1', version: 6, deletedAt: null, value: { title: 'Remote edit' } },
      { resourceType: 'SUBJECT', resourceId: 'subject-1', version: 2, deletedAt: null, value: { name: 'Physics' } },
    ]);

    assert.equal((await first.read('TASK', 'task-1'))?.value.title, 'Local edit');
    assert.equal((await first.read('SUBJECT', 'subject-1'))?.value.name, 'Physics');
    assert.deepEqual((await first.listPending()).map((item) => item.clientMutationId), ['mutation-1']);
  } finally {
    sqlite.close();
  }
});

test('SQL snapshot reset replaces remote rows through the repository transaction', async () => {
  const sqlite = createRawTestSqlite();
  try {
    await createVersionedLocalSchema(sqlite);
    const repository = new LocalRepository('user-a', 'device-1', {
      sql: serializeLocalSqlDatabase(sqlite),
      schemaReady: Promise.resolve(),
    });
    const snapshot = [
      { resourceType: 'SUBJECT', resourceId: 'subject-1', version: 1, deletedAt: null, value: { name: 'Physics' } },
    ];

    await repository.replaceSnapshotPreservingPending(snapshot);

    assert.equal((await repository.read('SUBJECT', 'subject-1'))?.value.name, 'Physics');
  } finally {
    sqlite.close();
  }
});

test('coalesces pending local writes per resource without changing their server base version', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const first = new LocalRepository('user-a', 'device-1', { sql: sqlite, now: () => '2026-08-20T00:00:00.000Z' });

    await first.enqueueMutation({
      clientMutationId: 'update-1', resourceType: 'TASK', resourceId: 'task-1',
      mutationType: 'UPDATE', baseVersion: 4, payload: { title: 'First local edit' },
    });
    await first.enqueueMutation({
      clientMutationId: 'update-2', resourceType: 'TASK', resourceId: 'task-1',
      mutationType: 'UPDATE', baseVersion: 4, payload: { title: 'Latest local edit' },
    });
    await first.enqueueMutation({
      clientMutationId: 'delete-1', resourceType: 'TASK', resourceId: 'task-1',
      mutationType: 'DELETE', baseVersion: 4, payload: { id: 'task-1' },
    });

    const taskMutations = await first.listPending('TASK');
    assert.deepEqual(taskMutations.map((mutation) => ({
      clientMutationId: mutation.clientMutationId,
      mutationType: mutation.mutationType,
      baseVersion: mutation.baseVersion,
      payload: mutation.payload,
    })), [{
      clientMutationId: 'update-1', mutationType: 'DELETE', baseVersion: 4, payload: { id: 'task-1', _localCrudPredecessor: null },
    }]);

    await first.enqueueMutation({
      clientMutationId: 'create-1', resourceType: 'SOURCE', resourceId: 'source-1',
      mutationType: 'CREATE', baseVersion: 0, payload: { title: 'Original title' },
    });
    await first.enqueueMutation({
      clientMutationId: 'update-3', resourceType: 'SOURCE', resourceId: 'source-1',
      mutationType: 'UPDATE', baseVersion: 0, payload: { title: 'Latest title' },
    });

    const sourceMutations = await first.listPending('SOURCE');
    assert.deepEqual(sourceMutations.map((mutation) => ({
      clientMutationId: mutation.clientMutationId,
      mutationType: mutation.mutationType,
      baseVersion: mutation.baseVersion,
      payload: mutation.payload,
    })), [{
      clientMutationId: 'create-1', mutationType: 'CREATE', baseVersion: 0, payload: { title: 'Latest title', _localCrudPredecessor: null },
    }]);
  } finally {
    sqlite.close();
  }
});

test('server swap batch rolls back the first task when the second write fails, then cursor pull repairs both', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('user-a', 'device-1', { sql: sqlite });
    const originalSource = { id: 'source-task', title: 'Source', status: 'TODO', scheduledAt: '2026-09-27T09:00:00.000Z' };
    const originalTarget = { id: 'target-task', title: 'Target', status: 'TODO', scheduledAt: '2026-09-27T10:00:00.000Z' };
    const swappedSource = { ...originalSource, scheduledAt: originalTarget.scheduledAt, version: 4 };
    const swappedTarget = { ...originalTarget, scheduledAt: originalSource.scheduledAt, version: 5 };
    await repository.upsert('TASK', originalSource.id, originalSource, { version: 3 });
    await repository.upsert('TASK', originalTarget.id, originalTarget, { version: 4 });
    await repository.upsert('TASK', 'unrelated-task', { id: 'unrelated-task', title: 'Keep local conflict' }, { version: 2 });
    await repository.saveCursor('cursor-before-swap');
    await repository.enqueueMutation({
      clientMutationId: 'unrelated-conflict', resourceType: 'TASK', resourceId: 'unrelated-task',
      mutationType: 'UPDATE', baseVersion: 2, payload: { title: 'Local conflict' },
    });
    const [claimed] = await repository.claimPending(1);
    await repository.settleMutation({
      ...claimed, status: 'conflict', error: 'RESOURCE_VERSION_CONFLICT', remoteVersion: 3,
    });
    const unresolvedBefore = await repository.listUnresolved();

    sqlite.raw.exec(`
      CREATE TRIGGER fail_second_task_upsert
      BEFORE INSERT ON tasks
      WHEN NEW.task_id = 'target-task'
      BEGIN SELECT RAISE(ABORT, 'injected second task write failure'); END;
    `);
    await assert.rejects(repository.upsertSyncedBatch([
      { resourceType: 'TASK', resourceId: originalSource.id, version: 4, deletedAt: null, value: swappedSource },
      { resourceType: 'TASK', resourceId: originalTarget.id, version: 5, deletedAt: null, value: swappedTarget },
    ]), /injected second task write failure/);

    assert.equal((await repository.read('TASK', originalSource.id)).value.scheduledAt, originalSource.scheduledAt);
    assert.equal((await repository.read('TASK', originalTarget.id)).value.scheduledAt, originalTarget.scheduledAt);
    assert.equal((await repository.getSyncState()).cursor, 'cursor-before-swap');
    assert.deepEqual(await repository.listUnresolved(), unresolvedBefore, 'failed local persistence must leave the outbox untouched');

    sqlite.raw.exec('DROP TRIGGER fail_second_task_upsert');
    const changes = [
      { cursor: 'cursor-swap-1', resourceType: 'TASK', resourceId: originalSource.id, mutationType: 'UPDATE', version: 4, deletedAt: null, payload: swappedSource, createdAt: null },
      { cursor: 'cursor-swap-2', resourceType: 'TASK', resourceId: originalTarget.id, mutationType: 'UPDATE', version: 5, deletedAt: null, payload: swappedTarget, createdAt: null },
    ];
    await runSyncCycle({
      repository,
      serverDeviceId: 'device-1',
      api: {
        async pushChanges() { return { results: [], serverCursor: 'cursor-swap-2' }; },
        async pullChanges(input) {
          assert.equal(input.cursor, 'cursor-before-swap');
          return { changes, nextCursor: 'cursor-after-swap', hasMore: false, resetRequired: false };
        },
        async getSnapshot() { assert.fail('existing cursor should recover through incremental pull'); },
      },
    });

    assert.equal((await repository.read('TASK', originalSource.id)).value.scheduledAt, swappedSource.scheduledAt);
    assert.equal((await repository.read('TASK', originalTarget.id)).value.scheduledAt, swappedTarget.scheduledAt);
    assert.equal((await repository.getSyncState()).cursor, 'cursor-after-swap');
    assert.deepEqual((await repository.listUnresolved()).map(({ clientMutationId, status }) => ({ clientMutationId, status })), [
      { clientMutationId: 'unrelated-conflict', status: 'conflict' },
    ]);
  } finally {
    sqlite.close();
  }
});

test('server batch refuses to overwrite either task when either has an unresolved outbox mutation', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('user-a', 'device-1', { sql: sqlite });
    const source = { id: 'source-task', scheduledAt: '2026-09-27T09:00:00.000Z' };
    const target = { id: 'target-task', scheduledAt: '2026-09-27T10:00:00.000Z' };
    await repository.upsert('TASK', source.id, source, { version: 3 });
    await repository.upsert('TASK', target.id, target, { version: 4 });
    await repository.saveCursor('cursor-before-swap');
    await repository.enqueueMutation({
      clientMutationId: 'target-edit', resourceType: 'TASK', resourceId: target.id,
      mutationType: 'UPDATE', baseVersion: 4, payload: { title: 'Offline edit' },
    });

    const persisted = await repository.upsertSyncedBatch([
      { resourceType: 'TASK', resourceId: source.id, version: 4, deletedAt: null, value: { ...source, scheduledAt: target.scheduledAt } },
      { resourceType: 'TASK', resourceId: target.id, version: 5, deletedAt: null, value: { ...target, scheduledAt: source.scheduledAt } },
    ]);

    assert.equal(persisted, false);
    assert.equal((await repository.read('TASK', source.id)).value.scheduledAt, source.scheduledAt);
    assert.equal((await repository.read('TASK', target.id)).value.scheduledAt, target.scheduledAt);
    assert.equal((await repository.getSyncState()).cursor, 'cursor-before-swap');
    assert.deepEqual((await repository.listUnresolved()).map(({ clientMutationId, status }) => ({ clientMutationId, status })), [
      { clientMutationId: 'target-edit', status: 'pending' },
    ]);
  } finally {
    sqlite.close();
  }
});

test('commitMutation writes the resource projection and outbox row together', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const first = new LocalRepository('user-a', 'device-1', { sql: sqlite, now: () => '2026-08-20T00:00:00.000Z' });

    await first.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-1',
      value: { id: 'task-1', title: 'Local' },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'task-create-1',
        resourceType: 'TASK',
        resourceId: 'task-1',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: 'task-1', title: 'Local' },
      },
    });

    assert.equal((await first.read('TASK', 'task-1'))?.syncStatus, 'pending');
    assert.deepEqual((await first.listPending()).map((item) => item.clientMutationId), ['task-create-1']);
  } finally {
    sqlite.close();
  }
});

test('commitMutation can fence an automatic completion against a newer local projection', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('user-a', 'device-sqlite', { sql: sqlite });

  try {
    await repository.upsert('TASK', 'task-1', { id: 'task-1', status: 'TODO', scheduledAt: '2026-09-25T09:00:00.000Z' }, {
      version: 5,
      syncStatus: 'synced',
    });

    await assert.rejects(repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-1',
      value: { id: 'task-1', status: 'DONE', scheduledAt: '2026-09-25T09:00:00.000Z' },
      version: 4,
      deletedAt: null,
      expectedLocalVersion: 4,
      mutation: {
        clientMutationId: 'stale-auto-completion',
        resourceType: 'TASK',
        resourceId: 'task-1',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { status: 'DONE' },
      },
    }), LocalConflictError);

    assert.equal((await repository.read('TASK', 'task-1'))?.version, 5);
    assert.equal((await repository.listPending('TASK')).length, 0);
  } finally {
    sqlite.close();
  }
});

test('commitMutation with requireActiveResource atomically rejects if the resource projection is deleted, keeping existing tombstone and outbox untouched', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('user-a', 'device-sqlite-active', { sql: sqlite });

  try {
    await repository.upsert('TASK', 'task-active-1', { id: 'task-active-1', status: 'TODO' }, { version: 5 });
    await repository.tombstone('TASK', 'task-active-1', { deletedAt: '2026-10-06T15:00:00.000Z', version: 5 });

    await assert.rejects(repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-active-1', value: { id: 'task-active-1', status: 'DONE' },
      version: 5, deletedAt: null, expectedLocalVersion: 5, requireActiveResource: true,
      mutation: { clientMutationId: 'stale-auto', resourceType: 'TASK', resourceId: 'task-active-1', mutationType: 'UPDATE', baseVersion: 5, payload: { status: 'DONE' } },
    }), LocalConflictError);

    assert.ok((await repository.read('TASK', 'task-active-1'))?.deletedAt);
    assert.deepEqual(await repository.listUnresolved('TASK'), []);

    await repository.upsert('TASK', 'task-active-2', { id: 'task-active-2', status: 'TODO' }, { version: 5 });
    await repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-active-2', value: { id: 'task-active-2', status: 'DONE' },
      version: 5, deletedAt: null, expectedLocalVersion: 5, requireActiveResource: true,
      mutation: { clientMutationId: 'valid-auto', resourceType: 'TASK', resourceId: 'task-active-2', mutationType: 'UPDATE', baseVersion: 5, payload: { status: 'DONE' } },
    });
    assert.equal((await repository.read('TASK', 'task-active-2'))?.value.status, 'DONE');

    await repository.upsert('TASK', 'task-active-3', { id: 'task-active-3', status: 'TODO' }, { version: 5 });
    await repository.tombstone('TASK', 'task-active-3', { deletedAt: '2026-10-06T15:00:00.000Z', version: 5 });
    await repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-active-3', value: { id: 'task-active-3', status: 'DONE' },
      version: 5, deletedAt: null, expectedLocalVersion: 5,
      mutation: { clientMutationId: 'no-option', resourceType: 'TASK', resourceId: 'task-active-3', mutationType: 'UPDATE', baseVersion: 5, payload: { status: 'DONE' } },
    });
    assert.equal((await repository.read('TASK', 'task-active-3'))?.deletedAt, null);
  } finally {
    sqlite.close();
  }
});

test('commitMutation atomically rejects auto completion after its pending mutation becomes inflight', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('user-a', 'device-sqlite-claim', { sql: sqlite });

  try {
    await repository.upsert('TASK', 'task-1', { id: 'task-1', status: 'TODO', title: 'Local edit' }, { version: 4 });
    await repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-1', value: { id: 'task-1', status: 'TODO', title: 'Local edit' },
      version: 4, deletedAt: null,
      mutation: { clientMutationId: 'user-edit', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 4, payload: { title: 'Local edit' } },
    });
    assert.deepEqual((await repository.claimPending(1)).map((item) => item.status), ['inflight']);

    await assert.rejects(repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-1', value: { id: 'task-1', status: 'DONE', title: 'Local edit' },
      version: 4, deletedAt: null,
      expectedLocalVersion: 4,
      rejectIfNonPendingMutation: true,
      mutation: { clientMutationId: 'automatic-completion', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 4, payload: { status: 'DONE' } },
    }), LocalConflictError);

    assert.equal((await repository.read('TASK', 'task-1'))?.value.status, 'TODO');
    assert.deepEqual((await repository.listUnresolved('TASK')).map((item) => item.clientMutationId), ['user-edit']);
  } finally {
    sqlite.close();
  }
});

test('upsertFromSync preserves a local mutation that appears after pull preflight', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('user-a', 'device-sqlite-pull', { sql: sqlite });

  try {
    await repository.upsert('TASK', 'task-1', { id: 'task-1', status: 'TODO', title: 'Remote v4' }, { version: 4, syncStatus: 'synced' });
    const applied = await repository.upsertFromSync('TASK', 'task-1', { id: 'task-1', status: 'TODO', title: 'Remote v5' }, {
      version: 5, deletedAt: null, syncStatus: 'synced',
    });
    assert.equal(applied, true);

    await repository.commitMutation({
      resourceType: 'TASK', resourceId: 'task-1', value: { id: 'task-1', status: 'DONE', title: 'Local v5' },
      version: 5, deletedAt: null,
      mutation: { clientMutationId: 'local-auto', resourceType: 'TASK', resourceId: 'task-1', mutationType: 'UPDATE', baseVersion: 5, payload: { status: 'DONE' } },
    });
    const pulledAgain = await repository.upsertFromSync('TASK', 'task-1', { id: 'task-1', status: 'TODO', title: 'Stale remote' }, {
      version: 6, deletedAt: null, syncStatus: 'synced',
    });

    assert.equal(pulledAgain, false);
    assert.equal((await repository.read('TASK', 'task-1'))?.value.status, 'DONE');
    assert.equal((await repository.read('TASK', 'task-1'))?.value.title, 'Local v5');
  } finally {
    sqlite.close();
  }
});

test('sqlite: ordinary sync replays an unknown request and only the first matching receipt advances its successor', async () => {
  const sqlite = await createTestSqlDatabase();
  const options = { sql: sqlite, now: () => '2026-11-11T04:00:00Z' };
  const open = () => new LocalRepository('ordinary-replay', 'device', options);
  const key = { resourceType: 'KNOWLEDGE_BLOCK', resourceId: 'block' };
  const edit = (repository, clientMutationId, title, version) => repository.commitMutation({
    ...key, value: { id: key.resourceId, subjectId: 'subject', title, content: title, version }, version, deletedAt: null,
    mutation: { ...key, clientMutationId, mutationType: 'UPDATE', baseVersion: version, payload: { subjectId: 'subject', title, content: title, baseVersion: version } },
  });
  const run = (repository, pushChanges) => runSyncCycle({ repository, serverDeviceId: 'device', api: {
    pushChanges,
    async pullChanges({ cursor }) { return { changes: [], nextCursor: cursor, hasMore: false, resetRequired: false }; },
    async getSnapshot() { assert.fail('unexpected snapshot'); },
  } });
  const receipt = (mutation, version, decision = 'APPLIED') => ({ results: [{ ...key,
    clientMutationId: mutation.clientMutationId, mutationType: 'UPDATE', decision,
    current: { id: key.resourceId, subjectId: 'subject', title: mutation.payload.title, content: mutation.payload.content, version },
    ...(decision === 'CONFLICT' ? { code: 'RESOURCE_VERSION_CONFLICT' } : {}),
  }] });

  try {
    const initial = open();
    await initial.saveCursor('before');
    await edit(initial, 'z-first', 'first edit', 4);
    let dispatched;
    await assert.rejects(run(initial, async ({ mutations }) => {
      [dispatched] = mutations;
      throw new Error('response lost');
    }), /response lost/);
    assert.deepEqual(dispatched.payload, { subjectId: 'subject', title: 'first edit', content: 'first edit', baseVersion: 4 });
    assert.equal((await initial.listUnresolved())[0].status, 'inflight');

    const reopened = open();
    const pushStarted = Promise.withResolvers();
    const lateResponse = Promise.withResolvers();
    const olderCycle = run(reopened, async ({ mutations }) => {
      pushStarted.resolve(mutations);
      return lateResponse.promise;
    });
    assert.deepEqual(await pushStarted.promise, [dispatched]);
    await edit(reopened, 'a-successor', 'second edit', 4);

    const firstSettlement = await run(open(), async ({ mutations }) => {
      assert.deepEqual(mutations, [dispatched], 'the same-millisecond successor cannot overtake its frozen predecessor');
      return receipt(dispatched, 5);
    });
    assert.equal(firstSettlement.ordinarySettled, 1);
    const pending = await reopened.read(key.resourceType, key.resourceId);
    assert.deepEqual([pending.syncStatus, pending.version, pending.value.version, pending.value.title], ['pending', 5, 5, 'second edit']);

    await run(open(), async ({ mutations }) => {
      assert.deepEqual(mutations.map(({ clientMutationId, baseVersion, payload }) => ({ clientMutationId, baseVersion, payload })),
        [{ clientMutationId: 'a-successor', baseVersion: 5, payload: { subjectId: 'subject', title: 'second edit', content: 'second edit', baseVersion: 5 } }]);
      return receipt(mutations[0], 6);
    });
    lateResponse.resolve(receipt(dispatched, 5));
    assert.equal((await olderCycle).ordinarySettled, 0);
    const synced = await reopened.read(key.resourceType, key.resourceId);
    assert.deepEqual([synced.syncStatus, synced.version, synced.value.title], ['synced', 6, 'second edit']);

    await edit(reopened, 'queued-after-ack', 'edit captured before the preceding ACK', pending.version);
    assert.equal((await reopened.read(key.resourceType, key.resourceId)).version, 6,
      'the exact prior local receipt prevents a version rollback if ACK enters the write boundary first');
    await run(reopened, async ({ mutations }) => {
      assert.equal(mutations[0].baseVersion, 6);
      assert.equal(mutations[0].payload.baseVersion, 6);
      return receipt(mutations[0], 7);
    });

    await reopened.upsertFromSync(key.resourceType, key.resourceId, { id: key.resourceId, subjectId: 'subject', title: 'other device', content: 'other device', version: 8 },
      { version: 8, deletedAt: null, syncStatus: 'synced' });
    await edit(reopened, 'remote-conflict', 'another local edit', 6);
    await run(reopened, async ({ mutations }) => receipt(mutations[0], 8, 'CONFLICT'));
    const [conflict] = await reopened.listUnresolved();
    assert.deepEqual([conflict.status, conflict.baseVersion, conflict.remoteVersion, conflict.error],
      ['conflict', 6, 8, 'RESOURCE_VERSION_CONFLICT']);
    assert.equal((await reopened.read(key.resourceType, key.resourceId)).value.title, 'another local edit');

    await edit(reopened, 'fresh-form', 'form based on remote v8', 8);
    await edit(reopened, 'stale-form', 'form still holding v6', 6);
    await run(reopened, async ({ mutations }) => {
      assert.deepEqual(mutations.map(({ clientMutationId, baseVersion }) => [clientMutationId, baseVersion]), [['fresh-form', 8]]);
      return receipt(mutations[0], 9);
    });
    assert.deepEqual((await reopened.listPending()).map(({ clientMutationId, baseVersion }) => [clientMutationId, baseVersion]),
      [['stale-form', 6]], 'an older form never inherits the newer, unrelated pending baseline');
  } finally { sqlite.close(); }
});

test('upsertSyncedBatch merges SQL members atomically without regressing versions or clearing tombstones', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('user-a', 'device-1', { sql: sqlite });
  try {
    const row = (id, marker) => ({ id, marker });
    const tombstoneAt = '2026-10-06T10:00:00.000Z';
    await repository.upsert('TASK', 'active-high', row('active-high', 'v5'), { version: 5, syncStatus: 'synced' });
    await repository.upsert('TASK', 'active-same', row('active-same', 'before'), { version: 3, syncStatus: 'synced' });
    await repository.upsert('TASK', 'active-to-delete', row('active-to-delete', 'before'), { version: 7, syncStatus: 'synced' });
    await repository.upsert('TASK', 'active-delete-stale', row('active-delete-stale', 'active-v5'), { version: 5, syncStatus: 'synced' });
    await repository.upsert('TASK', 'tombstone-high', row('tombstone-high', 'tomb-v5'), { version: 5, syncStatus: 'synced' });
    await repository.upsertFromSync('TASK', 'tombstone-high', row('tombstone-high', 'tomb-v5'), { version: 5, deletedAt: tombstoneAt, syncStatus: 'synced' });
    await repository.upsert('TASK', 'tombstone-stale', row('tombstone-stale', 'tomb-v5'), { version: 5, syncStatus: 'synced' });
    await repository.upsertFromSync('TASK', 'tombstone-stale', row('tombstone-stale', 'tomb-v5'), { version: 5, deletedAt: tombstoneAt, syncStatus: 'synced' });
    await repository.saveCursor('cursor-before-batch');

    const result = await repository.upsertSyncedBatch([
      { resourceType: 'TASK', resourceId: 'active-high', version: 4, deletedAt: null, value: row('active-high', 'stale-v4') },
      { resourceType: 'TASK', resourceId: 'active-same', version: 3, deletedAt: null, value: row('active-same', 'same-v3-update') },
      { resourceType: 'TASK', resourceId: 'active-to-delete', version: 7, deletedAt: tombstoneAt, value: row('active-to-delete', 'same-v7-delete') },
      { resourceType: 'TASK', resourceId: 'active-delete-stale', version: 4, deletedAt: tombstoneAt, value: row('active-delete-stale', 'stale-delete-v4') },
      { resourceType: 'TASK', resourceId: 'tombstone-high', version: 6, deletedAt: null, value: row('tombstone-high', 'active-v6') },
      { resourceType: 'TASK', resourceId: 'tombstone-stale', version: 4, deletedAt: tombstoneAt, value: row('tombstone-stale', 'tomb-v4') },
      { resourceType: 'TASK', resourceId: 'fresh', version: 1, deletedAt: null, value: row('fresh', 'new') },
    ]);

    assert.equal(result, true);
    const activeHigh = await repository.read('TASK', 'active-high');
    assert.equal(activeHigh.version, 5);
    assert.equal(activeHigh.value.marker, 'v5');
    assert.equal((await repository.read('TASK', 'active-same')).value.marker, 'same-v3-update');
    const activeToDelete = await repository.read('TASK', 'active-to-delete');
    assert.equal(activeToDelete.version, 7);
    assert.equal(activeToDelete.deletedAt, tombstoneAt);
    const activeDeleteStale = await repository.read('TASK', 'active-delete-stale');
    assert.equal(activeDeleteStale.version, 5);
    assert.equal(activeDeleteStale.deletedAt, null);
    assert.equal(activeDeleteStale.value.marker, 'active-v5');
    const tombstoneHigh = await repository.read('TASK', 'tombstone-high');
    assert.equal(tombstoneHigh.version, 5);
    assert.equal(tombstoneHigh.deletedAt, tombstoneAt);
    assert.equal(tombstoneHigh.value.marker, 'tomb-v5');
    const tombstoneStale = await repository.read('TASK', 'tombstone-stale');
    assert.equal(tombstoneStale.version, 5);
    assert.equal(tombstoneStale.deletedAt, tombstoneAt);
    assert.equal(tombstoneStale.value.marker, 'tomb-v5');
    assert.equal((await repository.read('TASK', 'fresh')).value.marker, 'new');
    assert.equal((await repository.getSyncState()).cursor, 'cursor-before-batch');
    assert.deepEqual(await repository.listPending('TASK'), []);
  } finally {
    sqlite.close();
  }
});

test('sqlite: ordinary TASK conflict/rejection settlements converge to cloud state without blocking future sync', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('task-converge-user', 'device-1', { sql: sqlite, now: () => '2026-11-19T01:00:00Z' });
  try {
    // 1. TASK UPDATE CONFLICT with valid remote TaskView converges cleanly and empties unresolved queue
    const initialTask = { id: 't-conf', title: 'Review Notes', status: 'IN_PROGRESS', version: 1 };
    const mobileDone = { id: 't-conf', title: 'Review Notes', status: 'DONE', version: 2, deletedAt: null };
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-conf',
      value: { ...initialTask, status: 'DONE' },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-overdue-done',
        resourceType: 'TASK',
        resourceId: 't-conf',
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { status: 'DONE', baseVersion: 1 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'pc-overdue-done',
      resourceType: 'TASK',
      resourceId: 't-conf',
      mutationType: 'UPDATE',
      status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: mobileDone,
      remoteVersion: 2,
    });
    const converged = await repository.read('TASK', 't-conf');
    assert.equal(converged.version, 2);
    assert.equal(converged.syncStatus, 'synced');
    assert.equal(converged.value.status, 'DONE');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);

    // 2. TASK UPDATE/DELETE RESOURCE_DELETED and TASK CREATE rejection tombstone locally
    await repository.upsert('TASK', 't-del', { id: 't-del', title: 'Removed', status: 'TODO', version: 3 }, { version: 3 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-del',
      value: { id: 't-del', title: 'Removed', status: 'DONE', version: 3 },
      version: 3,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-del-err',
        resourceType: 'TASK',
        resourceId: 't-del',
        mutationType: 'UPDATE',
        baseVersion: 3,
        payload: { status: 'DONE', baseVersion: 3 },
      },
    });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-phantom',
      value: { id: 't-phantom', title: 'Bad Create', status: 'TODO', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-bad-create',
        resourceType: 'TASK',
        resourceId: 't-phantom',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { title: 'Bad Create' },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'pc-del-err',
      resourceType: 'TASK',
      resourceId: 't-del',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'RESOURCE_DELETED',
    });
    await repository.settleMutation({
      clientMutationId: 'pc-bad-create',
      resourceType: 'TASK',
      resourceId: 't-phantom',
      mutationType: 'CREATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
    });
    assert.ok((await repository.read('TASK', 't-del')).deletedAt);
    assert.equal((await repository.read('TASK', 't-del')).syncStatus, 'synced');
    assert.ok((await repository.read('TASK', 't-phantom')).deletedAt);
    assert.equal((await repository.read('TASK', 't-phantom')).syncStatus, 'synced');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);

    // 3. resolveRejectedTaskMutation reconciles UPDATE stuck on error with null current from snapshot
    await repository.upsert('TASK', 't-err', { id: 't-err', title: 'Before Error', status: 'TODO', version: 4 }, { version: 4 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-err',
      value: { id: 't-err', title: 'Bad Schedule Edit', status: 'IN_PROGRESS', version: 4 },
      version: 4,
      deletedAt: null,
      mutation: {
        clientMutationId: 'pc-val-err',
        resourceType: 'TASK',
        resourceId: 't-err',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { title: 'Bad Schedule Edit', baseVersion: 4 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'pc-val-err',
      resourceType: 'TASK',
      resourceId: 't-err',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
    });
    assert.equal((await repository.listUnresolved('TASK')).length, 1);
    const staleIgnored = await repository.resolveRejectedTaskMutation({
      clientMutationId: 'pc-val-err',
      snapshotTask: { resourceType: 'TASK', resourceId: 't-err', version: 3, deletedAt: null, value: { id: 't-err', title: 'Stale', version: 3 } },
    });
    assert.equal(staleIgnored, false);
    const reconciled = await repository.resolveRejectedTaskMutation({
      clientMutationId: 'pc-val-err',
      snapshotTask: { resourceType: 'TASK', resourceId: 't-err', version: 5, deletedAt: null, value: { id: 't-err', title: 'Cloud Task', status: 'DONE', version: 5 } },
    });
    assert.equal(reconciled, true);
    const afterSnapshot = await repository.read('TASK', 't-err');
    assert.equal(afterSnapshot.version, 5);
    assert.equal(afterSnapshot.syncStatus, 'synced');
    assert.equal(afterSnapshot.value.title, 'Cloud Task');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);

    // 4. Rejected TASK UPDATE with queued successor archives predecessor cleanly without stranding or clobbering successor
    await repository.upsert('TASK', 't-succ', { id: 't-succ', title: 'Base', status: 'TODO', version: 6 }, { version: 6 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-succ',
      value: { id: 't-succ', title: 'Bad First', status: 'DONE', version: 6 },
      version: 6,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm1-bad',
        resourceType: 'TASK',
        resourceId: 't-succ',
        mutationType: 'UPDATE',
        baseVersion: 6,
        payload: { title: 'Bad First', baseVersion: 6 },
      },
    });
    await repository.claimPending(10);
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-succ',
      value: { id: 't-succ', title: 'Good Successor', status: 'DONE', version: 6 },
      version: 6,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm2-good',
        resourceType: 'TASK',
        resourceId: 't-succ',
        mutationType: 'UPDATE',
        baseVersion: 6,
        payload: { title: 'Good Successor', baseVersion: 6 },
      },
    });
    await repository.settleMutation({
      clientMutationId: 'm1-bad',
      resourceType: 'TASK',
      resourceId: 't-succ',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
    });
    const claimedSuccessor = await repository.claimPending(10);
    assert.deepEqual(claimedSuccessor.map(m => m.clientMutationId), ['m2-good']);
    await repository.settleMutation({
      clientMutationId: 'm2-good',
      resourceType: 'TASK',
      resourceId: 't-succ',
      mutationType: 'UPDATE',
      status: 'applied',
      remoteValue: { id: 't-succ', title: 'Good Successor', status: 'DONE', version: 7 },
      remoteVersion: 7,
    });
    const finalSucc = await repository.read('TASK', 't-succ');
    assert.equal(finalSucc.version, 7);
    assert.equal(finalSucc.syncStatus, 'synced');
    assert.equal(finalSucc.value.title, 'Good Successor');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);

    // 5. TASK UPDATE REJECTED (MUTATION_REJECTED e.g. hashMismatchResponse) with valid inline snapshot converges immediately
    await repository.upsert('TASK', 't-hash', { id: 't-hash', title: 'Local Old', status: 'TODO', version: 2 }, { version: 2 });
    await repository.commitMutation({
      resourceType: 'TASK',
      resourceId: 't-hash',
      value: { id: 't-hash', title: 'Local Mismatch', status: 'DONE', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-hash',
        resourceType: 'TASK',
        resourceId: 't-hash',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { title: 'Local Mismatch', baseVersion: 2 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'm-hash',
      resourceType: 'TASK',
      resourceId: 't-hash',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'MUTATION_REJECTED',
      remoteValue: { id: 't-hash', title: 'Authoritative Hash', status: 'DONE', version: 3 },
      remoteVersion: 3,
    });
    const convergedHash = await repository.read('TASK', 't-hash');
    assert.equal(convergedHash.version, 3);
    assert.equal(convergedHash.syncStatus, 'synced');
    assert.equal(convergedHash.value.title, 'Authoritative Hash');
    assert.deepEqual(await repository.listUnresolved('TASK'), []);
  } finally {
    sqlite.close();
  }
});

test('sqlite: SUBJECT conflict/rejection settlements converge to cloud state while preserving DELETE recovery', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('subject-converge-user', 'device-1', { sql: sqlite, now: () => '2026-11-19T01:00:00Z' });
  try {
    // 1. SUBJECT UPDATE REJECTED (MUTATION_REJECTED) with valid remote SubjectView converges cleanly, while CONFLICT retains conflict
    const remoteSubject = { id: 's-conf', name: 'Remote Subject', description: 'Server', iconKey: 'book', version: 2, deletedAt: null };
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-conf',
      value: { id: 's-conf', name: 'Local Subject', description: 'Local', iconKey: 'book', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'subj-conf-1',
        resourceType: 'SUBJECT',
        resourceId: 's-conf',
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { name: 'Local Subject', baseVersion: 1 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'subj-conf-1',
      resourceType: 'SUBJECT',
      resourceId: 's-conf',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'MUTATION_REJECTED',
      remoteValue: remoteSubject,
      remoteVersion: 2,
    });
    const converged = await repository.read('SUBJECT', 's-conf');
    assert.equal(converged.version, 2);
    assert.equal(converged.syncStatus, 'synced');
    assert.equal(converged.value.name, 'Remote Subject');
    assert.deepEqual(await repository.listUnresolved('SUBJECT'), []);

    // 2. SUBJECT CREATE conflict/error and SUBJECT UPDATE RESOURCE_DELETED tombstone cleanly
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-create-err',
      value: { id: 's-create-err', name: 'Duplicate Error', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'subj-create-err',
        resourceType: 'SUBJECT',
        resourceId: 's-create-err',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { name: 'Duplicate Error' },
      },
    });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-create-conf',
      value: { id: 's-create-conf', name: 'Duplicate Conflict', version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'subj-create-conf',
        resourceType: 'SUBJECT',
        resourceId: 's-create-conf',
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { name: 'Duplicate Conflict' },
      },
    });
    await repository.upsert('SUBJECT', 's-gone', { id: 's-gone', name: 'Removed', version: 3 }, { version: 3 });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-gone',
      value: { id: 's-gone', name: 'Edited', version: 3 },
      version: 3,
      deletedAt: null,
      mutation: {
        clientMutationId: 'subj-gone-upd',
        resourceType: 'SUBJECT',
        resourceId: 's-gone',
        mutationType: 'UPDATE',
        baseVersion: 3,
        payload: { name: 'Edited', baseVersion: 3 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'subj-create-err',
      resourceType: 'SUBJECT',
      resourceId: 's-create-err',
      mutationType: 'CREATE',
      status: 'error',
      error: 'SUBJECT_NAME_ALREADY_EXISTS',
    });
    await repository.settleMutation({
      clientMutationId: 'subj-create-conf',
      resourceType: 'SUBJECT',
      resourceId: 's-create-conf',
      mutationType: 'CREATE',
      status: 'conflict',
      error: 'SUBJECT_NAME_ALREADY_EXISTS',
    });
    await repository.settleMutation({
      clientMutationId: 'subj-gone-upd',
      resourceType: 'SUBJECT',
      resourceId: 's-gone',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'RESOURCE_DELETED',
    });
    assert.ok((await repository.read('SUBJECT', 's-create-err')).deletedAt);
    assert.ok((await repository.read('SUBJECT', 's-create-conf')).deletedAt);
    assert.ok((await repository.read('SUBJECT', 's-gone')).deletedAt);
    assert.deepEqual(await repository.listUnresolved('SUBJECT'), []);

    // 3. resolveRejectedSubjectMutation reconciles VALIDATION_FAILED UPDATE from snapshot and leaves DELETE to resolveRejectedSubjectDelete
    await repository.upsert('SUBJECT', 's-val', { id: 's-val', name: 'Before', version: 4 }, { version: 4 });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-val',
      value: { id: 's-val', name: 'Too Long', version: 4 },
      version: 4,
      deletedAt: null,
      mutation: {
        clientMutationId: 'subj-val-err',
        resourceType: 'SUBJECT',
        resourceId: 's-val',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { name: 'Too Long', baseVersion: 4 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'subj-val-err',
      resourceType: 'SUBJECT',
      resourceId: 's-val',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
    });
    const staleIgnored = await repository.resolveRejectedSubjectMutation({
      clientMutationId: 'subj-val-err',
      snapshotSubject: { resourceType: 'SUBJECT', resourceId: 's-val', version: 3, deletedAt: null, value: { id: 's-val', name: 'Stale', version: 3 } },
    });
    assert.equal(staleIgnored, false);
    const reconciled = await repository.resolveRejectedSubjectMutation({
      clientMutationId: 'subj-val-err',
      snapshotSubject: { resourceType: 'SUBJECT', resourceId: 's-val', version: 5, deletedAt: null, value: { id: 's-val', name: 'Cloud Valid', version: 5 } },
    });
    assert.equal(reconciled, true);
    assert.equal((await repository.read('SUBJECT', 's-val')).value.name, 'Cloud Valid');
    assert.equal((await repository.read('SUBJECT', 's-val')).syncStatus, 'synced');

    await repository.upsert('SUBJECT', 's-del-keep', { id: 's-del-keep', name: 'Keep', version: 2 }, { version: 2 });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-del-keep',
      value: { id: 's-del-keep', name: 'Keep', version: 2 },
      version: 2,
      deletedAt: '2026-11-19T01:00:00Z',
      mutation: {
        clientMutationId: 'subj-del-keep',
        resourceType: 'SUBJECT',
        resourceId: 's-del-keep',
        mutationType: 'DELETE',
        baseVersion: 2,
        payload: { id: 's-del-keep' },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'subj-del-keep',
      resourceType: 'SUBJECT',
      resourceId: 's-del-keep',
      mutationType: 'DELETE',
      status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: { id: 's-del-keep', name: 'Keep Remote', version: 3 },
      remoteVersion: 3,
    });
    assert.equal(await repository.resolveRejectedSubjectMutation({
      clientMutationId: 'subj-del-keep',
      snapshotSubject: { resourceType: 'SUBJECT', resourceId: 's-del-keep', version: 3, deletedAt: null, value: { id: 's-del-keep', name: 'Keep Remote', version: 3 } },
    }), false);
    assert.equal((await repository.listUnresolved('SUBJECT')).length, 1);
  } finally {
    sqlite.close();
  }
});

test('sqlite: upsertFromSync enforces monotonic version guard and prevents non-RESTORE tombstone clears across all resource types', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('sync-guard-user', 'device-1', { sql: sqlite, now: () => '2026-11-19T02:00:00Z' });
  try {
    const cases = [
      {
        resourceType: 'SUBJECT',
        resourceId: 's-guard',
        v3: { id: 's-guard', name: 'Subject V3', description: 'active', iconKey: 'book', version: 3 },
        stale: { id: 's-guard', name: 'Subject V2 Stale', description: 'stale', iconKey: 'book', version: 2 },
        v4: { id: 's-guard', name: 'Subject V4 Restored', description: 'restored', iconKey: 'book', version: 4 },
        label: (row) => row.value.name,
      },
      {
        resourceType: 'SOURCE',
        resourceId: 'src-guard',
        v3: { id: 'src-guard', subjectId: 's-guard', title: 'Source V3', type: 'TEXT', ingestionStatus: 'READY', version: 3 },
        stale: { id: 'src-guard', subjectId: 's-guard', title: 'Source V2 Stale', type: 'TEXT', ingestionStatus: 'READY', version: 2 },
        v4: { id: 'src-guard', subjectId: 's-guard', title: 'Source V4 Restored', type: 'TEXT', ingestionStatus: 'READY', version: 4 },
        label: (row) => row.value.title,
      },
      {
        resourceType: 'TASK',
        resourceId: 'task-guard',
        v3: { id: 'task-guard', subjectId: 's-guard', title: 'Task V3', status: 'TODO', version: 3 },
        stale: { id: 'task-guard', subjectId: 's-guard', title: 'Task V2 Stale', status: 'DONE', version: 2 },
        v4: { id: 'task-guard', subjectId: 's-guard', title: 'Task V4 Restored', status: 'IN_PROGRESS', version: 4 },
        label: (row) => row.value.title,
      },
      {
        resourceType: 'NOTE',
        resourceId: 'note-guard',
        v3: { id: 'note-guard', subjectId: 's-guard', noteKind: 'CUSTOM', title: 'Note V3', contentMarkdown: 'v3', version: 3 },
        stale: { id: 'note-guard', subjectId: 's-guard', noteKind: 'CUSTOM', title: 'Note V2 Stale', contentMarkdown: 'v2', version: 2 },
        v4: { id: 'note-guard', subjectId: 's-guard', noteKind: 'CUSTOM', title: 'Note V4 Restored', contentMarkdown: 'v4', version: 4 },
        label: (row) => row.value.title,
      },
    ];

    for (const item of cases) {
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, item.v3, { version: 3, deletedAt: null, syncStatus: 'synced' }),
        true,
      );

      // Older version cannot overwrite newer active row
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, item.stale, { version: 2, deletedAt: null, syncStatus: 'synced' }),
        false,
      );
      let stored = await repository.read(item.resourceType, item.resourceId);
      assert.equal(stored.version, 3);
      assert.equal(item.label(stored), item.label({ value: item.v3 }));

      // Same-version tombstone (soft delete) succeeds
      const tombstoneAt = '2026-11-19T02:05:00Z';
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, { ...item.v3, deletedAt: tombstoneAt }, { version: 3, deletedAt: tombstoneAt, syncStatus: 'synced' }),
        true,
      );
      stored = await repository.read(item.resourceType, item.resourceId);
      assert.equal(stored.deletedAt, tombstoneAt);

      // Same-version or stale-version active payload cannot clear tombstone without a RESTORE version bump
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, item.v3, { version: 3, deletedAt: null, syncStatus: 'synced' }),
        false,
      );
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, item.stale, { version: 2, deletedAt: null, syncStatus: 'synced' }),
        false,
      );
      stored = await repository.read(item.resourceType, item.resourceId);
      assert.equal(stored.deletedAt, tombstoneAt);
      assert.equal(stored.version, 3);

      // Higher-version RESTORE payload cleanly clears tombstone
      assert.equal(
        await repository.upsertFromSync(item.resourceType, item.resourceId, item.v4, { version: 4, deletedAt: null, syncStatus: 'synced' }),
        true,
      );
      stored = await repository.read(item.resourceType, item.resourceId);
      assert.equal(stored.deletedAt, null);
      assert.equal(stored.version, 4);
      assert.equal(item.label(stored), item.label({ value: item.v4 }));
    }
  } finally {
    sqlite.close();
  }
});

test('sqlite: settles SUBJECT UPDATE conflict and NOTE DELETE RESOURCE_VERSION_CONFLICT directly (A8)', async () => {
  const sqlite = await createTestSqlDatabase();
  const repository = new LocalRepository('a8-settle-user', 'a8-settle-device', {
    sql: sqlite,
    now: () => '2026-11-19T02:00:00Z',
  });
  try {
    await repository.upsert('SUBJECT', 's-upd-conflict', {
      id: 's-upd-conflict',
      name: 'Orig Subj',
      version: 2,
    }, { version: 2, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 's-upd-conflict',
      value: { id: 's-upd-conflict', name: 'Local Rename', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'm-s-upd-conflict',
        resourceType: 'SUBJECT',
        resourceId: 's-upd-conflict',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { name: 'Local Rename', baseVersion: 2 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'm-s-upd-conflict',
      resourceType: 'SUBJECT',
      resourceId: 's-upd-conflict',
      mutationType: 'UPDATE',
      status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: { id: 's-upd-conflict', name: 'Server Name', version: 6, deletedAt: null },
      remoteVersion: 6,
    });
    const settledSubj = await repository.read('SUBJECT', 's-upd-conflict');
    assert.equal(settledSubj.version, 6);
    assert.equal(settledSubj.syncStatus, 'synced');
    assert.equal(settledSubj.value.name, 'Server Name');
    assert.deepEqual(await repository.listUnresolved('SUBJECT'), []);

    await repository.upsert('NOTE', 'n-del-conflict', {
      id: 'n-del-conflict',
      subjectId: 's-upd-conflict',
      sourceId: null,
      noteKind: 'STANDALONE',
      title: 'Orig Note',
      contentMarkdown: 'body',
      version: 3,
      deletedAt: null,
    }, { version: 3, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'NOTE',
      resourceId: 'n-del-conflict',
      value: {
        id: 'n-del-conflict',
        subjectId: 's-upd-conflict',
        sourceId: null,
        noteKind: 'STANDALONE',
        title: 'Orig Note',
        contentMarkdown: 'body',
        version: 3,
        deletedAt: '2026-11-19T01:30:00Z',
      },
      version: 3,
      deletedAt: '2026-11-19T01:30:00Z',
      mutation: {
        clientMutationId: 'm-n-del-conflict',
        resourceType: 'NOTE',
        resourceId: 'n-del-conflict',
        mutationType: 'DELETE',
        baseVersion: 3,
        payload: { baseVersion: 3 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      clientMutationId: 'm-n-del-conflict',
      resourceType: 'NOTE',
      resourceId: 'n-del-conflict',
      mutationType: 'DELETE',
      status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: {
        id: 'n-del-conflict',
        subjectId: 's-upd-conflict',
        sourceId: null,
        noteKind: 'STANDALONE',
        title: 'Restored Remote Note',
        contentMarkdown: 'remote body',
        version: 4,
        deletedAt: null,
      },
      remoteVersion: 4,
    });
    const settledNote = await repository.read('NOTE', 'n-del-conflict');
    assert.equal(settledNote.version, 4);
    assert.equal(settledNote.deletedAt, null);
    assert.equal(settledNote.syncStatus, 'synced');
    assert.equal(settledNote.value.title, 'Restored Remote Note');
    assert.deepEqual(await repository.listUnresolved('NOTE'), []);
  } finally {
    sqlite.close();
  }
});

test('Commit 4A: single NOTE UPDATE RESOURCE_DELETED preserves conflict, duplicate commitMutation id is idempotent, and rejected CREATEs archive cleanly', async () => {
  const sqlite = await createTestSqlDatabase();
  try {
    const repository = new LocalRepository('commit-4a-user', 'dev-4a', { sql: sqlite, now: () => '2026-12-12T00:00:00Z' });

    // 1. Single offline NOTE UPDATE settled with RESOURCE_DELETED stays unresolved ('error') for upsertFromSync conflict capture,
    //    while NOTE DELETE with RESOURCE_NOT_FOUND still auto-archives cleanly.
    const activeNote = {
      id: 'note-upd-del-1',
      subjectId: 'subj-4a',
      noteKind: 'STANDALONE',
      title: 'Note',
      contentMarkdown: 'orig',
      version: 1,
      deletedAt: null,
    };
    await repository.upsert('NOTE', activeNote.id, activeNote, { version: 1, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'NOTE',
      resourceId: activeNote.id,
      value: { ...activeNote, contentMarkdown: 'offline edit' },
      version: 1,
      deletedAt: null,
      expectedLocalVersion: 1,
      requireActiveResource: true,
      mutation: {
        clientMutationId: 'mut-note-upd-del',
        resourceType: 'NOTE',
        resourceId: activeNote.id,
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { contentMarkdown: 'offline edit', baseVersion: 1 },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      resourceType: 'NOTE',
      resourceId: activeNote.id,
      clientMutationId: 'mut-note-upd-del',
      mutationType: 'UPDATE',
      status: 'error',
      error: 'RESOURCE_DELETED',
    });
    const afterError = await repository.read('NOTE', activeNote.id);
    assert.equal(afterError?.deletedAt, null);
    assert.equal(afterError?.syncStatus, 'error');
    const unresolvedAfterError = await repository.listUnresolved('NOTE');
    assert.equal(unresolvedAfterError.length, 1);
    assert.equal(unresolvedAfterError[0].status, 'error');

    const captured = await repository.upsertFromSync('NOTE', activeNote.id, {
      ...activeNote,
      version: 2,
      deletedAt: '2026-12-12T00:10:00Z',
    }, { version: 2, deletedAt: '2026-12-12T00:10:00Z', syncStatus: 'synced' });
    assert.equal(captured, true);
    const updatedUnresolved = await repository.listUnresolved('NOTE');
    assert.equal(updatedUnresolved[0]?.remoteVersion, 2);

    const deletedNote = { ...activeNote, id: 'note-del-404' };
    await repository.upsert('NOTE', deletedNote.id, deletedNote, { version: 1, syncStatus: 'synced' });
    await repository.commitMutation({
      resourceType: 'NOTE',
      resourceId: deletedNote.id,
      value: { ...deletedNote, deletedAt: '2026-12-12T00:05:00Z' },
      version: 1,
      deletedAt: '2026-12-12T00:05:00Z',
      mutation: {
        clientMutationId: 'mut-note-del-404',
        resourceType: 'NOTE',
        resourceId: deletedNote.id,
        mutationType: 'DELETE',
        baseVersion: 1,
        payload: { id: deletedNote.id },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      resourceType: 'NOTE',
      resourceId: deletedNote.id,
      clientMutationId: 'mut-note-del-404',
      mutationType: 'DELETE',
      status: 'error',
      error: 'RESOURCE_NOT_FOUND',
    });
    const settledDeletedNote = await repository.read('NOTE', deletedNote.id);
    assert.ok(settledDeletedNote?.deletedAt);
    assert.equal(settledDeletedNote?.syncStatus, 'synced');
    assert.equal((await repository.listUnresolved('NOTE')).some((m) => m.resourceId === deletedNote.id), false);

    // 2. Deterministic clientMutationId replay after settlement must not overwrite synced SOURCE back to version 0 pending.
    const syncedSource = { id: 'src-replay-1', subjectId: 'subj-4a', type: 'FILE', title: 'Doc.pdf', version: 1 };
    await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: syncedSource.id,
      value: { ...syncedSource, version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'stable-src-create-1',
        resourceType: 'SOURCE',
        resourceId: syncedSource.id,
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: syncedSource.id, subjectId: 'subj-4a', type: 'FILE', title: 'Doc.pdf' },
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      resourceType: 'SOURCE',
      resourceId: syncedSource.id,
      clientMutationId: 'stable-src-create-1',
      mutationType: 'CREATE',
      status: 'applied',
      remoteValue: syncedSource,
      remoteVersion: 1,
    });
    const replayed = await repository.commitMutation({
      resourceType: 'SOURCE',
      resourceId: syncedSource.id,
      value: { ...syncedSource, version: 0 },
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'stable-src-create-1',
        resourceType: 'SOURCE',
        resourceId: syncedSource.id,
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: { id: syncedSource.id, subjectId: 'subj-4a', type: 'FILE', title: 'Doc.pdf' },
      },
    });
    assert.equal(replayed.version, 1);
    assert.equal(replayed.syncStatus, 'synced');
    assert.equal((await repository.read('SOURCE', syncedSource.id))?.version, 1);
    assert.equal((await repository.read('SOURCE', syncedSource.id))?.syncStatus, 'synced');

    // 3. Terminal CREATE rejections for KNOWLEDGE_BLOCK and NOTE tombstone and archive cleanly.
    const badKb = { id: 'kb-bad-create', subjectId: 'subj-4a', title: 'Bad', content: 'Body' };
    await repository.commitMutation({
      resourceType: 'KNOWLEDGE_BLOCK',
      resourceId: badKb.id,
      value: badKb,
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-kb-bad-create',
        resourceType: 'KNOWLEDGE_BLOCK',
        resourceId: badKb.id,
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: badKb,
      },
    });
    const badNote = { id: 'note-bad-create', subjectId: 'subj-4a', noteKind: 'STANDALONE', title: 'Bad', contentMarkdown: '' };
    await repository.commitMutation({
      resourceType: 'NOTE',
      resourceId: badNote.id,
      value: badNote,
      version: 0,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-note-bad-create',
        resourceType: 'NOTE',
        resourceId: badNote.id,
        mutationType: 'CREATE',
        baseVersion: 0,
        payload: badNote,
      },
    });
    await repository.claimPending(10);
    await repository.settleMutation({
      resourceType: 'KNOWLEDGE_BLOCK',
      resourceId: badKb.id,
      clientMutationId: 'mut-kb-bad-create',
      mutationType: 'CREATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
      remoteValue: null,
    });
    await repository.settleMutation({
      resourceType: 'NOTE',
      resourceId: badNote.id,
      clientMutationId: 'mut-note-bad-create',
      mutationType: 'CREATE',
      status: 'error',
      error: 'VALIDATION_FAILED',
      remoteValue: null,
    });
    assert.ok((await repository.read('KNOWLEDGE_BLOCK', badKb.id))?.deletedAt);
    assert.equal((await repository.read('KNOWLEDGE_BLOCK', badKb.id))?.syncStatus, 'synced');
    assert.deepEqual(await repository.listUnresolved('KNOWLEDGE_BLOCK'), []);
    assert.ok((await repository.read('NOTE', badNote.id))?.deletedAt);
    assert.equal((await repository.read('NOTE', badNote.id))?.syncStatus, 'synced');
    assert.equal((await repository.listUnresolved('NOTE')).some((m) => m.resourceId === badNote.id), false);
  } finally {
    sqlite.close();
  }
});
