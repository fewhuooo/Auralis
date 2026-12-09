import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

const srcRootUrl = new URL('../src/', import.meta.url).href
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
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { bindPositionalSql, createNodeSqliteDatabase } = await import('../src/services/nodeSqliteAdapter.ts')
const { createVersionedLocalSchema } = await import('../src/services/localSchema.ts')
const { LOCAL_CORE_SCHEMA_VERSION } = await import('../src/services/localCore.ts')
const { LocalRepository, DocumentProcessingJobRepository } = await import('../src/services/localRepository.ts')
const { OverviewRepository } = await import('../src/services/overviewRepository.ts')
const { FocusSessionRepository } = await import('../src/services/focusSessionRepository.ts')
const { LocalAssetRepository } = await import('../src/services/localAssetRepository.ts')
const { LocalParsedDocumentRepository } = await import('../src/services/localParsedDocumentRepository.ts')

test('nodeSqliteAdapter binds $N reused/out-of-order and ? positional params and normalizes undefined/boolean', () => {
  const dollarBound = bindPositionalSql(
    'SELECT $2 AS b, $1 AS a, $2 AS b_again, $3 AS u, $4 AS t, $5 AS f',
    ['first', 'second', undefined, true, false],
  )
  assert.equal(dollarBound.sql, 'SELECT ? AS b, ? AS a, ? AS b_again, ? AS u, ? AS t, ? AS f')
  assert.deepEqual(dollarBound.params, ['second', 'first', 'second', null, 1, 0])

  const qBound = bindPositionalSql(
    'SELECT ?, ?, ?, ?',
    ['ok', undefined, true, false],
  )
  assert.equal(qBound.sql, 'SELECT ?, ?, ?, ?')
  assert.deepEqual(qBound.params, ['ok', null, 1, 0])
})

test('createNodeSqliteDatabase creates schema and supports atomic transaction commit and rollback', async () => {
  const sql = await createNodeSqliteDatabase()
  await createVersionedLocalSchema(sql)

  const migrations = await sql.select('SELECT version FROM local_schema_migrations')
  assert.equal(migrations[0]?.version, LOCAL_CORE_SCHEMA_VERSION)

  await sql.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO sync_metadata (user_id, device_id, cursor, reset_required, schema_version)
       VALUES ($1, $2, $3, $4, $5)`,
      ['u-tx', 'd-tx', 'cur-1', false, LOCAL_CORE_SCHEMA_VERSION],
    )
  })
  const committed = await sql.select(
    'SELECT cursor, reset_required FROM sync_metadata WHERE user_id = ? AND device_id = ?',
    ['u-tx', 'd-tx'],
  )
  assert.equal(committed[0]?.cursor, 'cur-1')
  assert.equal(committed[0]?.reset_required, 0)

  await assert.rejects(
    () => sql.transaction(async (tx) => {
      await tx.execute(
        'UPDATE sync_metadata SET cursor = $1, reset_required = $2 WHERE user_id = $3 AND device_id = $4',
        [undefined, true, 'u-tx', 'd-tx'],
      )
      throw new Error('FORCE_ROLLBACK')
    }),
    /FORCE_ROLLBACK/,
  )

  const afterRollback = await sql.select(
    'SELECT cursor, reset_required FROM sync_metadata WHERE user_id = $1 AND device_id = $2',
    ['u-tx', 'd-tx'],
  )
  assert.equal(afterRollback[0]?.cursor, 'cur-1')
  assert.equal(afterRollback[0]?.reset_required, 0)
})

test('localDb.init rejects non-Tauri browser environments with DESKTOP_TAURI_REQUIRED', async () => {
  const { localDb } = await import('../src/services/localDb.ts?isolated=desktop-required')
  const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevProcessDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'process')

  let initPromise
  try {
    Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true })
    Object.defineProperty(globalThis, 'process', { value: {}, configurable: true, writable: true })
    initPromise = localDb.init()
  } finally {
    if (prevWindowDescriptor) Object.defineProperty(globalThis, 'window', prevWindowDescriptor)
    else delete globalThis.window
    if (prevProcessDescriptor) Object.defineProperty(globalThis, 'process', prevProcessDescriptor)
    else delete globalThis.process
  }

  await assert.rejects(() => initPromise, /DESKTOP_TAURI_REQUIRED/)
})

test('all six SQLite repositories require an initialized sql handle', () => {
  assert.throws(() => new LocalRepository('u', 'd', {}), /requires sql/i)
  assert.throws(() => new OverviewRepository('u', 'd', {}), /requires sql/i)
  assert.throws(() => new FocusSessionRepository('u', 'd', {}), /requires.*SQLite/i)
  assert.throws(() => new LocalAssetRepository('u', 'd', {}), /requires sql/i)
  assert.throws(() => new LocalParsedDocumentRepository('u', 'd', {}), /requires sql/i)
  assert.throws(() => new DocumentProcessingJobRepository('u', 'd', {}), /requires sql/i)
})
