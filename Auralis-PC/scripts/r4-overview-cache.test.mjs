import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'
import { createRawTestSqlite, createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs'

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

const { OverviewRepository, computeSubjectInputFingerprint } = await import('../src/services/overviewRepository.ts')
const { createVersionedLocalSchema, LOCAL_SCHEMA_VERSION } = await import('../src/services/localSchema.ts')
const { subscribeOverviewCacheUpdated } = await import('../src/services/overviewSyncWakeup.ts')

const outlineMarkdown = '## Limits\n- Sequence limits'
const summaryMarkdown = 'Calculus overview'

test('SQLite overview cache isolates user and device scopes', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const owner = new OverviewRepository('user-a', 'device-a', { sql, now: () => '2026-09-10T00:00:00.000Z' })
    const otherUser = new OverviewRepository('user-b', 'device-a', { sql })
    const otherDevice = new OverviewRepository('user-a', 'device-b', { sql })

    await owner.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'ALL', response: { schemaVersion: 2, title: 'File', outlineMarkdown, summaryMarkdown } })

    assert.equal((await owner.getFileOverview('source-1', 'rev-1'))?.title, 'File')
    assert.equal(await otherUser.getFileOverview('source-1', 'rev-1'), null)
    assert.equal(await otherDevice.getFileOverview('source-1', 'rev-1'), null)
  } finally {
    sql.close()
  }
})

test('SQLite overview cache isolates revisions and replaces only the requested part', async () => {
  const sql = await createTestSqlDatabase()
  let transactionCount = 0
  const originalTransaction = sql.transaction
  sql.transaction = (operation) => {
    transactionCount += 1
    return originalTransaction(operation)
  }
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql, now: () => '2026-09-10T00:00:00.000Z' })
    await repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'ALL', response: { schemaVersion: 2, title: 'File', outlineMarkdown, summaryMarkdown } })
    await repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'SUMMARY', response: { schemaVersion: 2, title: 'File', outlineMarkdown: null, summaryMarkdown: 'New summary' } })

    const stored = await repository.getFileOverview('source-1', 'rev-1')
    assert.equal(stored?.outlineMarkdown, outlineMarkdown)
    assert.equal(stored?.summaryMarkdown, 'New summary')
    assert.equal(await repository.getFileOverview('source-1', 'rev-2'), null)
    assert.equal(transactionCount, 2)
  } finally { sql.close() }
})

test('reopening the current SQLite schema preserves Markdown overview content', async () => {
  const sql = createRawTestSqlite()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    await repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-14', mode: 'ALL',
      response: { schemaVersion: 2, title: 'Markdown round trip', outlineMarkdown, summaryMarkdown } })
    await createVersionedLocalSchema(sql)
    const reopened = new OverviewRepository('user-a', 'device-a', { sql })
    const roundTrip = await reopened.getFileOverview('source-1', 'rev-14')
    assert.equal(roundTrip.schemaVersion, 2)
    assert.equal(roundTrip.outlineMarkdown, outlineMarkdown)
    assert.equal(roundTrip.summaryMarkdown, summaryMarkdown)
    assert.deepEqual(sql.raw.prepare('SELECT version FROM local_schema_migrations').all().map(row => row.version), [LOCAL_SCHEMA_VERSION])
  } finally { sql.close() }
})

test('failed regeneration preserves successful content and records safe diagnostics', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    await repository.saveSubjectOverviewPart({ subjectId: 'subject-1', mode: 'ALL', inputFingerprint: 'fingerprint-1', response: { schemaVersion: 2, title: 'Subject', outlineMarkdown, summaryMarkdown } })
    await repository.markSubjectOverviewFailed('subject-1', 'SUMMARY', 'MODEL_UNAVAILABLE', 'Try again later')

    const stored = await repository.getSubjectOverview('subject-1')
    assert.equal(stored?.outlineMarkdown, outlineMarkdown)
    assert.equal(stored?.summaryMarkdown, summaryMarkdown)
    assert.equal(stored?.status, 'FAILED')
    assert.equal(stored?.errorCode, 'MODEL_UNAVAILABLE')
  } finally { sql.close() }
})

test('subject fingerprint is stable across file order and changes with content', async () => {
  const first = { sourceId: 'b', ingestionRevision: '2', outlineMarkdown, summaryMarkdown }
  const second = { sourceId: 'a', ingestionRevision: '1', outlineMarkdown, summaryMarkdown }
  const forward = await computeSubjectInputFingerprint([first, second])
  const reverse = await computeSubjectInputFingerprint([second, first])
  const changed = await computeSubjectInputFingerprint([second, { ...first, ingestionRevision: '3' }])
  assert.equal(forward, reverse)
  assert.notEqual(forward, changed)
})

test('scoped deletion removes only the requested overview', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    await repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'ALL', response: { schemaVersion: 2, title: 'File 1', outlineMarkdown, summaryMarkdown } })
    await repository.saveFileOverviewPart({ sourceId: 'source-2', ingestionRevision: 'rev-1', mode: 'ALL', response: { schemaVersion: 2, title: 'File 2', outlineMarkdown, summaryMarkdown } })
    await repository.removeFileOverviews('source-1')
    assert.equal(await repository.getFileOverview('source-1', 'rev-1'), null)
    assert.equal((await repository.getFileOverview('source-2', 'rev-1'))?.title, 'File 2')
  } finally { sql.close() }
})

test('committed Subject Overview removal refreshes only the active owner and device', async () => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const target = new EventTarget()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target })
  const sql = await createTestSqlDatabase()
  const repository = new OverviewRepository('removed-user', 'removed-device', { sql })
  const otherDevice = new OverviewRepository(repository.userId, 'other-device', { sql })
  const subjectId = 'subject-for-cache-removal'
  const removed = []
  const refreshed = []
  const unsubscribe = subscribeOverviewCacheUpdated(target,
    detail => detail.userId === repository.userId && detail.serverDeviceId === repository.serverDeviceId,
    detail => {
      if (detail.removed) {
        removed.push(detail)
        refreshed.push(repository.getSubjectOverview(detail.scopeId))
      }
    })
  try {
    const input = { subjectId, mode: 'ALL', inputFingerprint: 'fingerprint',
      response: { schemaVersion: 2, title: 'Subject', outlineMarkdown, summaryMarkdown } }
    await repository.saveSubjectOverviewPart(input)
    await otherDevice.saveSubjectOverviewPart(input)
    await otherDevice.removeSubjectOverview(subjectId)
    assert.deepEqual(removed, [])
    assert.equal((await repository.getSubjectOverview(subjectId))?.title, 'Subject')

    await repository.removeSubjectOverview(subjectId)
    assert.deepEqual(removed, [{
      userId: repository.userId, serverDeviceId: repository.serverDeviceId, scopeType: 'SUBJECT',
      scopeId: subjectId, revisionKey: 'subject-v1', removed: true,
    }])
    assert.deepEqual(await Promise.all(refreshed), [null])

    await repository.saveSubjectOverviewPart(input)
    repository.completeScopeDeletion(repository.beginScopeDeletion('SUBJECT', subjectId))
    await repository.removeSubjectOverview(subjectId)
    assert.equal(await repository.getSubjectOverview(subjectId), null)
    assert.equal(removed.length, 1, 'deleting the Subject itself does not request an Overview refresh')
  } finally {
    unsubscribe()
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else delete globalThis.window
    sql.close()
  }
})

test('concurrent outline and summary saves preserve both successful parts', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    const outlineResponse = { schemaVersion: 2, title: 'File', outlineMarkdown, summaryMarkdown: null }
    const summaryResponse = { schemaVersion: 2, title: 'File', outlineMarkdown: null, summaryMarkdown }

    await Promise.all([
      repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'OUTLINE', response: outlineResponse }),
      repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'SUMMARY', response: summaryResponse }),
    ])

    const stored = await repository.getFileOverview('source-1', 'rev-1')
    assert.equal(stored?.outlineMarkdown, outlineMarkdown)
    assert.equal(stored?.summaryMarkdown, summaryMarkdown)
  } finally { sql.close() }
})

test('two repository instances serialize writes to the same SQLite scope', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const first = new OverviewRepository('user-a', 'device-a', { sql })
    const second = new OverviewRepository('user-a', 'device-a', { sql })
    await Promise.all([
      first.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'OUTLINE', response: { schemaVersion: 2, title: 'File', outlineMarkdown, summaryMarkdown: null } }),
      second.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'SUMMARY', response: { schemaVersion: 2, title: 'File', outlineMarkdown: null, summaryMarkdown } }),
    ])
    const stored = await first.getFileOverview('source-1', 'rev-1')
    assert.equal(stored?.outlineMarkdown, outlineMarkdown)
    assert.equal(stored?.summaryMarkdown, summaryMarkdown)
  } finally { sql.close() }
})

test('a queued delete after a save cannot be undone by that older save', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    const saving = repository.saveFileOverviewPart({ sourceId: 'source-1', ingestionRevision: 'rev-1', mode: 'ALL', response: { schemaVersion: 2, title: 'File', outlineMarkdown, summaryMarkdown } })
    const removing = repository.removeFileOverviews('source-1')
    await Promise.all([saving, removing])
    assert.equal(await repository.getFileOverview('source-1', 'rev-1'), null)
  } finally { sql.close() }
})

test('delete rejects a blank scope id', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    await assert.rejects(() => repository.removeFileOverviews(' '), /OVERVIEW_SCOPE_INVALID/)
    await assert.rejects(() => repository.removeSubjectOverview(' '), /OVERVIEW_SCOPE_INVALID/)
  } finally { sql.close() }
})

test('invalid scope ids and revisions are rejected consistently before persistence', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql })
    await assert.rejects(() => repository.getFileOverview(' ', 'rev-1'), /OVERVIEW_SCOPE_INVALID/)
    await assert.rejects(() => repository.getFileOverview('source-1', ' '), /OVERVIEW_REVISION_INVALID/)
    await assert.rejects(() => repository.getFileOverview('source-1', 'subject-v1'), /OVERVIEW_REVISION_INVALID/)
  } finally { sql.close() }
})

test('first file generation failure persists bounded diagnostics without successful content', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repository = new OverviewRepository('user-a', 'device-a', { sql, now: () => '2026-09-10T01:00:00.000Z' })
    await repository.markFileOverviewFailed('source-1', 'rev-1', 'SUMMARY', 'MODEL_UNAVAILABLE', 'retry later')
    const stored = await repository.getFileOverview('source-1', 'rev-1')
    assert.equal(stored?.status, 'FAILED')
    assert.equal(stored?.outlineMarkdown, null)
    assert.equal(stored?.errorCode, 'MODEL_UNAVAILABLE')
    assert.equal(stored?.errorDetail, 'retry later')
  } finally { sql.close() }
})
