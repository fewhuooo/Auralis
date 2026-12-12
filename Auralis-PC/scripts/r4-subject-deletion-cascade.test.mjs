import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !specifier.match(/\\.(ts|js|mjs)$/)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

function createTestLockManager() {
  const tails = new Map()
  return { request(name, _options, operation) {
    const previous = tails.get(name) ?? Promise.resolve()
    let release
    const held = new Promise(resolve => { release = resolve })
    const tail = previous.then(() => held, () => held)
    tails.set(name, tail)
    return previous.then(operation).finally(() => { release(); if (tails.get(name) === tail) tails.delete(name) })
  } }
}
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: createTestLockManager() } })

const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
const { DocumentProcessingJobRepository, LocalRepository } = await import('../src/services/localRepository.ts')
const { LocalAssetRepository } = await import('../src/services/localAssetRepository.ts')
const { InMemoryLocalAssetAdapter } = await import('./helpers/inMemoryLocalAssetAdapter.mjs')
const { LocalAssetService } = await import('../src/services/localAssetService.ts')
const { LocalSourceDraftService } = await import('../src/services/localSourceDraftService.ts')
const { LocalAssetSyncQueue } = await import('../src/services/localAssetSyncQueue.ts')
const { OverviewRepository } = await import('../src/services/overviewRepository.ts')
const { SubjectDeletionCoordinator } = await import('../src/services/subjectDeletionCoordinator.ts')
const { runSyncCycle } = await import('../src/services/syncCycle.ts')
const { subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts')

const sha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const now = '2026-09-18T01:00:00.000Z'

function mutation(resourceType, resourceId, mutationType = 'CREATE') {
  return { clientMutationId: `${resourceType}-${resourceId}-${mutationType}`, resourceType, resourceId, mutationType, baseVersion: 0, payload: { id: resourceId }, createdAt: now }
}

test('subject deletion coordinator local-tombstones descendants without child outbox mutations', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-a', 'device-a', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subject-a', { id: 'subject-a', name: 'A' }, { version: 4 })
    await repo.upsert('SUBJECT', 'subject-b', { id: 'subject-b', name: 'B' }, { version: 2 })
    await repo.upsert('SOURCE', 'source-a', { id: 'source-a', subjectId: 'subject-a', assetId: 'asset-a' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'block-a', { id: 'block-a', subjectId: 'subject-a' }, { version: 1 })
    await repo.upsert('TASK', 'task-a', { id: 'task-a', subjectId: 'subject-a' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-b', { id: 'source-b', subjectId: 'subject-b', assetId: 'asset-b' }, { version: 1 })
    await repo.enqueueMutation(mutation('SOURCE', 'source-a'))
    await repo.enqueueMutation(mutation('KNOWLEDGE_BLOCK', 'block-a'))

    const assetRepo = new LocalAssetRepository('user-a', 'device-a', { sql, now: () => now })
    const assetService = new LocalAssetService(assetRepo, { nativeAdapter: new InMemoryLocalAssetAdapter() })
    await assetService.importAsset({ localAssetId: 'asset-a', file: new File([''], 'a.pdf', { type: 'application/pdf' }), originalName: 'a.pdf', mimeType: 'application/pdf', expectedSize: 0, expectedSha256: sha })
    await assetRepo.createSourceDraft({ localSourceId: 'source-a', localAssetId: 'asset-a', subjectId: 'subject-a', title: 'A', localContentRevision: 'r1' })
    await assetRepo.enqueueSyncJob('asset-a')
    assert.ok(await assetRepo.claimNextSyncJob(now), 'test must model an already-claimed asset queue job')

    const overview = new OverviewRepository('user-a', 'device-a', { sql, now: () => now })
    await overview.saveSubjectOverviewPart({ subjectId: 'subject-a', mode: 'ALL', inputFingerprint: 'f', response: { schemaVersion: 2, title: 'A', outlineMarkdown: '## Chapter', summaryMarkdown: 'x' } })
    await overview.saveFileOverviewPart({ sourceId: 'source-a', ingestionRevision: 'rev-a', mode: 'ALL', response: { schemaVersion: 2, title: 'A', outlineMarkdown: '## Chapter', summaryMarkdown: 'x' } })
    const jobs = new DocumentProcessingJobRepository('user-a', 'device-a', { sql, now: () => now })
    await jobs.create({ jobId: 'job-a', sourceId: 'source-a', ingestionRevision: 'rev-a' })
    const coordinator = new SubjectDeletionCoordinator({ repo, assetRepo, assetService, overview, jobs })

    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-a', value: { id: 'subject-a', name: 'A' }, version: 4, deletedAt: now, mutation: mutation('SUBJECT', 'subject-a', 'DELETE') })
    await coordinator.reconcileDeletedSubject('subject-a')

    assert.equal((await repo.list('SOURCE', { includeDeleted: false })).some(row => row.id === 'source-a'), false)
    assert.equal((await repo.list('KNOWLEDGE_BLOCK', { includeDeleted: false })).some(row => row.id === 'block-a'), false)
    assert.equal((await repo.list('TASK', { includeDeleted: false })).some(row => row.id === 'task-a'), false)
    assert.equal((await repo.list('SOURCE', { includeDeleted: false })).some(row => row.id === 'source-b'), true)
    assert.deepEqual((await repo.listUnresolved()).map(item => `${item.resourceType}:${item.resourceId}`), ['SUBJECT:subject-a'])
    assert.equal(await overview.getSubjectOverview('subject-a'), null)
    assert.equal(await overview.getFileOverview('source-a', 'rev-a'), null)
    assert.equal((await jobs.list()).length, 0)
    assert.equal((await assetRepo.getSourceDraft('source-a'))?.state, 'DRAFT', 'pending parent delete must retain recoverable draft metadata')
    const draftService = new LocalSourceDraftService(assetRepo, repo, () => now)
    assert.deepEqual(await draftService.releaseDraftsForAsset('asset-a', 'server-asset-a'), [], 'a resumed claimed queue must not recreate SOURCE/CREATE')
    assert.equal((await repo.listUnresolved()).some((item) => item.resourceType === 'SOURCE'), false)
    assert.ok(await assetRepo.getAssetFile('asset-a'), 'pending parent delete must preserve bytes')
    await repo.markApplied('SUBJECT-subject-a-DELETE')
    await coordinator.reconcileDeletedSubject('subject-a')
    assert.equal(await assetRepo.getAssetFile('asset-a'), null, 'APPLIED parent delete may release last-reference bytes')
  } finally {
    sql.close()
  }
})

test('subject deletion reconciliation is idempotent and preserves an asset referenced by another active source', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-a', 'device-a', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subject-a', { id: 'subject-a' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-a', { id: 'source-a', subjectId: 'subject-a', assetId: 'asset-shared' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-b', { id: 'source-b', subjectId: 'subject-b', assetId: 'asset-shared' }, { version: 1 })
    const assetRepo = new LocalAssetRepository('user-a', 'device-a', { sql, now: () => now })
    const assetService = new LocalAssetService(assetRepo, { nativeAdapter: new InMemoryLocalAssetAdapter() })
    await assetRepo.createAssetFile({ localAssetId: 'asset-shared', serverAssetId: 'server-asset-shared', originalName: 'shared.pdf', mimeType: 'application/pdf', sizeBytes: 0, sha256: sha })
    await assetRepo.createSourceDraft({ localSourceId: 'source-a', localAssetId: 'asset-shared', subjectId: 'subject-a', title: 'A', localContentRevision: 'r1' })
    const coordinator = new SubjectDeletionCoordinator({ repo, assetRepo, assetService })
    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-a', value: { id: 'subject-a' }, version: 1, deletedAt: now, mutation: mutation('SUBJECT', 'subject-a', 'DELETE') })
    await coordinator.reconcileDeletedSubject('subject-a')
    await coordinator.reconcileDeletedSubject('subject-a')
    assert.ok(await assetRepo.getAssetFile('asset-shared'))
    await repo.markApplied('SUBJECT-subject-a-DELETE')
    await coordinator.reconcileDeletedSubject('subject-a')
    assert.ok(await assetRepo.getAssetFile('asset-shared'), 'an APPLIED parent still preserves a server-backed asset shared by another Source')
  } finally {
    sql.close()
  }
})

test('claimed queue release cannot create SOURCE after the parent delete marker wins before the child fence', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-lock-race', 'device-lock-race', { sql, now: () => now })
    const assetRepo = new LocalAssetRepository('user-lock-race', 'device-lock-race', { sql, now: () => now })
    const assetService = new LocalAssetService(assetRepo, { nativeAdapter: new InMemoryLocalAssetAdapter() })
    await repo.upsert('SUBJECT', 'subject-lock-race', { id: 'subject-lock-race', name: 'Race' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-lock-race', { id: 'source-lock-race', subjectId: 'subject-lock-race', assetId: 'asset-lock-race' }, { version: 0 })
    await assetService.importAsset({
      localAssetId: 'asset-lock-race',
      file: new File([''], 'race.pdf', { type: 'application/pdf' }),
      originalName: 'race.pdf',
      mimeType: 'application/pdf',
      expectedSize: 0,
      expectedSha256: sha,
    })
    await assetRepo.createSourceDraft({
      localSourceId: 'source-lock-race',
      localAssetId: 'asset-lock-race',
      subjectId: 'subject-lock-race',
      title: 'Race',
      localContentRevision: 'e3b0c442-98fc-1c49-87ae-f4c8996fb924',
    })
    await assetRepo.enqueueSyncJob('asset-lock-race')
    const coordinator = new SubjectDeletionCoordinator({ repo, assetRepo, assetService })

    // The parent marker is durable, but the coordinator has not acquired the
    // lifecycle lock to tombstone children yet.
    await repo.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subject-lock-race',
      value: { id: 'subject-lock-race', name: 'Race' },
      version: 1,
      deletedAt: now,
      mutation: mutation('SUBJECT', 'subject-lock-race', 'DELETE'),
    })

    let sourceReadStarted
    const sourceReadStartedPromise = new Promise((resolve) => { sourceReadStarted = resolve })
    let releaseSourceRead
    const releaseSourceReadPromise = new Promise((resolve) => { releaseSourceRead = resolve })
    const originalRead = repo.read.bind(repo)
    let paused = true
    repo.read = async (resourceType, resourceId) => {
      if (paused && resourceType === 'SOURCE' && resourceId === 'source-lock-race') {
        paused = false
        sourceReadStarted()
        await releaseSourceReadPromise
      }
      return originalRead(resourceType, resourceId)
    }

    let wakeupCount = 0
    const queue = new LocalAssetSyncQueue({
      assetRepository: assetRepo,
      assetService,
      draftService: new LocalSourceDraftService(assetRepo, repo, () => now),
      api: {
        async createUploadIntent() {
          return { assetId: 'server-asset-lock-race', uploadStatus: 'READY' }
        },
      },
      onWakeup: () => { wakeupCount++ },
    })

    // This is the already-claimed queue path. Its SOURCE read is a barrier
    // proving it owns the lifecycle lock before the coordinator can enter.
    const releasePromise = queue.processQueue()
    await sourceReadStartedPromise
    const fencePromise = coordinator.markDeletedSubject('subject-lock-race')
    releaseSourceRead()

    await releasePromise
    await fencePromise
    assert.equal(wakeupCount, 0, 'suppressed draft release must not wake SOURCE sync')
    assert.equal((await repo.listUnresolved()).some((item) => item.resourceType === 'SOURCE'), false)
    assert.equal((await assetRepo.getSourceDraft('source-lock-race'))?.state, 'DRAFT')
    assert.ok(await assetService.readAssetFile({ localAssetId: 'asset-lock-race' }), 'claimed queue race must preserve local bytes')
    queue.dispose()
  } finally {
    sql.close()
  }
})

test('subject deletion invokes the active runtime hooks before dropping derived work', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-runtime-hooks', 'device-runtime-hooks', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subject-runtime-hooks', { id: 'subject-runtime-hooks' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-runtime-hooks', { id: 'source-runtime-hooks', subjectId: 'subject-runtime-hooks' }, { version: 1 })
    const calls = []
    const coordinator = new SubjectDeletionCoordinator({
      repo,
      hooks: {
        discardSource: async (sourceId) => calls.push(`source:${sourceId}`),
        discardFileOverview: async (sourceId) => calls.push(`overview:${sourceId}`),
      },
    })
    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-runtime-hooks', value: { id: 'subject-runtime-hooks' }, version: 1, deletedAt: now, mutation: mutation('SUBJECT', 'subject-runtime-hooks', 'DELETE') })
    await coordinator.reconcileDeletedSubject('subject-runtime-hooks')
    assert.deepEqual(calls, ['source:source-runtime-hooks', 'overview:source-runtime-hooks'])
  } finally {
    sql.close()
  }
})

test('SQL cascade is user-scoped and publishes every affected projection type', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const first = new LocalRepository('user-a', 'device-a', { sql: sqlite, now: () => now })
    const other = new LocalRepository('user-b', 'device-a', { sql: sqlite, now: () => now })
    await first.upsert('SUBJECT', 'subject-a', { id: 'subject-a' }, { version: 1 })
    await first.upsert('SOURCE', 'source-a', { id: 'source-a', subjectId: 'subject-a' }, { version: 1 })
    await other.upsert('SOURCE', 'source-a', { id: 'source-a', subjectId: 'subject-a' }, { version: 1 })
    const changes = []
    const unsubscribe = subscribeProjectionChange((change) => changes.push([...change.resourceTypes].sort()))
    const coordinator = new SubjectDeletionCoordinator({ repo: first })
    await first.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-a', value: { id: 'subject-a' }, version: 1, deletedAt: now, mutation: mutation('SUBJECT', 'subject-a', 'DELETE') })
    await coordinator.reconcileDeletedSubject('subject-a')
    unsubscribe()
    assert.equal((await first.list('SOURCE', { includeDeleted: false })).length, 0)
    assert.equal((await other.list('SOURCE', { includeDeleted: false })).length, 1)
    assert.deepEqual(changes.at(-1), ['KNOWLEDGE_BLOCK', 'NOTE', 'SOURCE', 'SUBJECT', 'TASK'])
    const replayChanges = []
    const unsubscribeReplay = subscribeProjectionChange((change) => replayChanges.push([...change.resourceTypes].sort()))
    await coordinator.reconcileDeletedSubject('subject-a')
    unsubscribeReplay()
    assert.deepEqual(replayChanges.at(-1), ['KNOWLEDGE_BLOCK', 'NOTE', 'SOURCE', 'SUBJECT', 'TASK'], 'reconciliation replay must refresh stores even when child tombstones already exist')
  } finally { sqlite.close() }
})

test('rejected Subject DELETE restores remote Subject, clears the unresolved fence, and snapshots children once', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-a', 'device-a', { sql, now: () => now })
    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-a', value: { id: 'subject-a', name: 'A', version: 2 }, version: 2, deletedAt: now, mutation: mutation('SUBJECT', 'subject-a', 'DELETE') })
    const api = {
      async pushChanges() { return { results: [{ clientMutationId: 'SUBJECT-subject-a-DELETE', decision: 'CONFLICT', resourceType: 'SUBJECT', resourceId: 'subject-a', mutationType: 'DELETE', current: { id: 'subject-a', name: 'Remote A', version: 3, deletedAt: null } }] } },
      async pullChanges() { return { changes: [], nextCursor: 'snap', hasMore: false } },
      async getSnapshot() { return { snapshotCursor: 'snap', subjects: [{ id: 'subject-a', name: 'Remote A', version: 3 }], sources: [{ id: 'source-a', subjectId: 'subject-a', version: 1 }], knowledgeBlocks: [], tasks: [] } },
    }
    const result = await runSyncCycle({ repository: repo, api, serverDeviceId: 'device-a' })
    assert.equal(result.cursor, 'snap')
    assert.equal((await repo.read('SUBJECT', 'subject-a'))?.deletedAt, null)
    assert.equal((await repo.read('SUBJECT', 'subject-a'))?.value.name, 'Remote A')
    assert.equal((await repo.listUnresolved()).length, 0)
    assert.equal((await repo.read('SOURCE', 'source-a'))?.deletedAt, null)
  } finally {
    sql.close()
  }
})

test('rejected Subject DELETE atomically sets reset_required and retries a failed snapshot in SQL state', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-reset', 'device-reset', { sql: sqlite, now: () => now })
    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-reset', value: { id: 'subject-reset', name: 'Local', version: 2 }, version: 2, deletedAt: now, mutation: mutation('SUBJECT', 'subject-reset', 'DELETE') })
    let snapshotAttempts = 0
    const api = {
      async pushChanges() { return { results: [{ clientMutationId: 'SUBJECT-subject-reset-DELETE', decision: 'REJECTED', resourceType: 'SUBJECT', resourceId: 'subject-reset', mutationType: 'DELETE', current: { id: 'subject-reset', name: 'Remote', version: 3, deletedAt: null } }] } },
      async pullChanges() { throw new Error('PULL_MUST_NOT_RUN_WHILE_RESET_REQUIRED') },
      async getSnapshot() {
        snapshotAttempts += 1
        if (snapshotAttempts === 1) throw new Error('SNAPSHOT_TEMPORARILY_UNAVAILABLE')
        return { snapshotCursor: 'reset-ok', subjects: [{ id: 'subject-reset', name: 'Remote', version: 3 }], sources: [{ id: 'source-reset', subjectId: 'subject-reset', version: 1 }], knowledgeBlocks: [], tasks: [] }
      },
    }
    await assert.rejects(runSyncCycle({ repository: repo, api, serverDeviceId: 'device-reset' }), /SNAPSHOT_TEMPORARILY_UNAVAILABLE/)
    assert.equal((await repo.read('SUBJECT', 'subject-reset'))?.deletedAt, null)
    assert.equal((await repo.listUnresolved()).length, 0)
    assert.equal((await repo.getSyncState()).resetRequired, true)
    const retry = await runSyncCycle({ repository: repo, api, serverDeviceId: 'device-reset' })
    assert.equal(retry.cursor, 'reset-ok')
    assert.equal((await repo.getSyncState()).resetRequired, false)
    assert.equal((await repo.read('SOURCE', 'source-reset'))?.deletedAt, null)
  } finally {
    sqlite.close()
  }
})

test('rejected Subject DELETE reprojects a local-only draft and preserves its asset bytes', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-local-reject', 'device-local-reject', { sql, now: () => now })
    const assetRepo = new LocalAssetRepository('user-local-reject', 'device-local-reject', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subject-local-reject', { id: 'subject-local-reject', name: 'Local' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-local-reject', { id: 'source-local-reject', subjectId: 'subject-local-reject', assetId: 'asset-local-reject' }, { version: 0 })
    await assetRepo.createAssetFile({ localAssetId: 'asset-local-reject', originalName: 'local.pdf', mimeType: 'application/pdf', sizeBytes: 0, sha256: sha })
    await assetRepo.createSourceDraft({ localSourceId: 'source-local-reject', localAssetId: 'asset-local-reject', subjectId: 'subject-local-reject', title: 'Local', localContentRevision: 'e3b0c442-98fc-1c49-27ae-f4c8996fb924' })
    await assetRepo.enqueueSyncJob('asset-local-reject')
    const coordinator = new SubjectDeletionCoordinator({ repo, assetRepo })
    await repo.commitMutation({ resourceType: 'SUBJECT', resourceId: 'subject-local-reject', value: { id: 'subject-local-reject', name: 'Local' }, version: 1, deletedAt: now, mutation: mutation('SUBJECT', 'subject-local-reject', 'DELETE') })
    await coordinator.reconcileDeletedSubject('subject-local-reject')
    const api = {
      async pushChanges() { return { results: [{ clientMutationId: 'SUBJECT-subject-local-reject-DELETE', decision: 'REJECTED', resourceType: 'SUBJECT', resourceId: 'subject-local-reject', mutationType: 'DELETE', current: { id: 'subject-local-reject', name: 'Remote', version: 2, deletedAt: null } }] } },
      async pullChanges() { return { changes: [], nextCursor: 'local-reject', hasMore: false, resetRequired: false } },
      async getSnapshot() { return { snapshotCursor: 'local-reject', subjects: [{ id: 'subject-local-reject', name: 'Remote', version: 2 }], sources: [], knowledgeBlocks: [], tasks: [] } },
    }
    await runSyncCycle({ repository: repo, api, serverDeviceId: 'device-local-reject' })
    await coordinator.reconcileDeletedSubjects()
    assert.equal((await assetRepo.getSourceDraft('source-local-reject'))?.state, 'DRAFT')
    assert.ok(await assetRepo.getAssetFile('asset-local-reject'))
    assert.equal((await assetRepo.getActiveSyncJobForAsset('asset-local-reject')) !== null, true)
    assert.equal((await repo.read('SOURCE', 'source-local-reject'))?.deletedAt, null)
    assert.equal((await repo.listUnresolved()).some((item) => item.resourceType === 'SOURCE'), false)
  } finally {
    sql.close()
  }
})

async function assertDeletedSubjectFenceSurvivesCleanupFailure(failurePoint) {
  const sql = await createTestSqlDatabase()
  try {
    const subjectId = `subject-delete-${failurePoint}-failure`
    const repo = new LocalRepository('user-delete-cleanup-failure', `device-${failurePoint}-failure`, { sql, now: () => now })
    await repo.upsert('SUBJECT', subjectId, { id: subjectId, name: 'Local subject' }, { version: 2 })
    const overview = new OverviewRepository('user-delete-cleanup-failure', `device-${failurePoint}-failure`, { sql, now: () => now })
    const originalResponse = {
      title: 'Existing result',
      schemaVersion: 2,
      outlineMarkdown: '## Chapter\n- Section',
      summaryMarkdown: 'Original summary',
    }
    await overview.saveSubjectOverviewPart({ subjectId, mode: 'ALL', inputFingerprint: 'fingerprint', response: originalResponse })
    await repo.commitMutation({
      resourceType: 'SUBJECT', resourceId: subjectId, value: { id: subjectId, name: 'Local subject' }, version: 2,
      deletedAt: now, mutation: mutation('SUBJECT', subjectId, 'DELETE'),
    })

    let cancelCalls = 0
    let failCascadeOnce = failurePoint === 'cascade'
    let failOverviewCleanupOnce = failurePoint === 'overview-cleanup'
    const scopedOverview = {
      beginScopeDeletion: overview.beginScopeDeletion.bind(overview),
      completeScopeDeletion: overview.completeScopeDeletion.bind(overview),
      cancelScopeDeletion(ticket) { cancelCalls += 1; return overview.cancelScopeDeletion(ticket) },
      reactivateRestoredScope: overview.reactivateRestoredScope.bind(overview),
      removeFileOverviews: overview.removeFileOverviews.bind(overview),
      async removeSubjectOverview(id) {
        if (failOverviewCleanupOnce) { failOverviewCleanupOnce = false; throw new Error('OVERVIEW_CLEANUP_FAILED') }
        return overview.removeSubjectOverview(id)
      },
    }
    const originalCascade = repo.tombstoneSubjectChildren.bind(repo)
    repo.tombstoneSubjectChildren = async (...args) => {
      if (failCascadeOnce) { failCascadeOnce = false; throw new Error('SUBJECT_CASCADE_FAILED') }
      return originalCascade(...args)
    }
    const coordinator = new SubjectDeletionCoordinator({ repo, overview: scopedOverview })

    await assert.rejects(coordinator.reconcileDeletedSubject(subjectId), new RegExp(failurePoint === 'cascade'
      ? 'SUBJECT_CASCADE_FAILED' : 'OVERVIEW_CLEANUP_FAILED'))

    assert.equal(cancelCalls, 0, 'a durable parent tombstone must keep its Overview lifecycle fence after child cleanup fails')
    assert.equal(overview.isScopeFenceTokenCurrent(overview.captureScopeFenceToken('SUBJECT', subjectId)), false)
    await assert.rejects(overview.saveSubjectOverviewPart({
      subjectId, mode: 'ALL', inputFingerprint: 'late-fingerprint',
      response: { ...originalResponse, title: 'Late stale save' },
    }), /OVERVIEW_SCOPE_DELETED/)
    assert.equal((await overview.getSubjectOverview(subjectId))?.title, 'Existing result')

    await coordinator.reconcileDeletedSubject(subjectId)
    assert.equal(cancelCalls, 0)
    assert.equal(overview.isScopeFenceTokenCurrent(overview.captureScopeFenceToken('SUBJECT', subjectId)), false)
    assert.equal(await overview.getSubjectOverview(subjectId), null, 'the existing reconciliation path retries deferred cleanup')
    await assert.rejects(overview.saveSubjectOverviewPart({
      subjectId, mode: 'ALL', inputFingerprint: 'retry-late-fingerprint',
      response: { ...originalResponse, title: 'Late stale save after retry' },
    }), /OVERVIEW_SCOPE_DELETED/)
  } finally {
    sql.close()
  }
}

test('a failed Subject cascade keeps the durable deletion fence and rejects a late Overview save', async () => {
  await assertDeletedSubjectFenceSurvivesCleanupFailure('cascade')
})

test('a failed Subject Overview cleanup keeps the durable deletion fence and rejects a late Overview save', async () => {
  await assertDeletedSubjectFenceSurvivesCleanupFailure('overview-cleanup')
})

test('tombstoneSubjectChildren cascades direct children including NOTEs on SQL backend', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-rel-cascade', 'device-sql', { sql: sqlite, now: () => now })

    await repo.upsert('SUBJECT', 's-target', { id: 's-target', name: 'Target' }, { version: 1 })
    await repo.upsert('SUBJECT', 's-other', { id: 's-other', name: 'Other' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-1', { id: 'kb-1', subjectId: 's-target' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-2', { id: 'kb-2', subjectId: 's-target' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-1', { id: 'src-1', subjectId: 's-target' }, { version: 1 })
    await repo.upsert('NOTE', 'note-1', { id: 'note-1', subjectId: 's-target' }, { version: 1 })
    await repo.upsert('NOTE', 'note-2', { id: 'note-2', subjectId: 's-target' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-other', { id: 'kb-other', subjectId: 's-other' }, { version: 1 })
    await repo.upsert('NOTE', 'note-other', { id: 'note-other', subjectId: 's-other' }, { version: 1 })

    await repo.commitMutation({
      resourceType: 'NOTE',
      resourceId: 'note-1',
      value: { id: 'note-1', subjectId: 's-target', title: 'Updated Note' },
      version: 1,
      deletedAt: null,
      mutation: mutation('NOTE', 'note-1', 'UPDATE'),
    })

    await repo.tombstoneSubjectChildren('s-target', now)

    for (const [type, id] of [
      ['KNOWLEDGE_BLOCK', 'kb-1'],
      ['KNOWLEDGE_BLOCK', 'kb-2'],
      ['SOURCE', 'src-1'],
      ['NOTE', 'note-1'],
      ['NOTE', 'note-2'],
    ]) {
      const entity = await repo.read(type, id)
      assert.equal(entity?.deletedAt, now, `sql: expected ${type} ${id} to be tombstoned`)
      assert.equal(entity?.syncStatus, 'synced', `sql: expected ${type} ${id} syncStatus=synced`)
    }
    assert.equal((await repo.read('KNOWLEDGE_BLOCK', 'kb-other'))?.deletedAt, null)
    assert.equal((await repo.read('NOTE', 'note-other'))?.deletedAt, null)
    assert.deepEqual(await repo.listUnresolved(), [])
  } finally {
    sqlite.close()
  }
})

test('LocalSourceDraftService refuses to promote drafts whose parent subject is missing or tombstoned', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-draft-missing-parent', 'dev-1', { sql, now: () => now })
    const assetRepo = new LocalAssetRepository('user-draft-missing-parent', 'dev-1', { sql, now: () => now })
    const draftService = new LocalSourceDraftService(assetRepo, repo, () => now)

    await assetRepo.createAssetFile({ localAssetId: 'a-missing', originalName: 'missing.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: sha })
    await assetRepo.createSourceDraft({
      localSourceId: 's-missing',
      localAssetId: 'a-missing',
      subjectId: 'subj-does-not-exist',
      title: 'Missing parent',
      localContentRevision: 'e3b0c442-98fc-1c49-27ae-f4c8996fb924',
    })

    await repo.upsert('SUBJECT', 'subj-tombstoned', { id: 'subj-tombstoned', name: 'Deleted' }, { version: 1, deletedAt: now })
    await assetRepo.createAssetFile({ localAssetId: 'a-deleted', originalName: 'deleted.pdf', mimeType: 'application/pdf', sizeBytes: 10, sha256: sha })
    await assetRepo.createSourceDraft({
      localSourceId: 's-deleted',
      localAssetId: 'a-deleted',
      subjectId: 'subj-tombstoned',
      title: 'Deleted parent',
      localContentRevision: 'f3b0c442-98fc-1c49-27ae-f4c8996fb925',
    })

    const releasedMissing = await draftService.releaseDraftsForAsset('a-missing', 'srv-asset-1')
    const releasedDeleted = await draftService.releaseDraftsForAsset('a-deleted', 'srv-asset-2')
    assert.deepEqual(releasedMissing, [])
    assert.deepEqual(releasedDeleted, [])
    assert.equal((await assetRepo.getSourceDraft('s-missing'))?.state, 'DRAFT')
    assert.equal((await assetRepo.getSourceDraft('s-deleted'))?.state, 'DRAFT')
    assert.deepEqual(await repo.listUnresolved(), [])
  } finally {
    sql.close()
  }
})

test('tombstoneSubjectChildren deletes review_states, archives pending intents, preserves historical review logs, and purges overview_sync_states', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const { LocalQueryService } = await import('../src/services/localCore.ts')
    const queryService = new LocalQueryService(sql)
    const repo = new LocalRepository('user-f3', 'device-f3', { sql, now: () => now })
    const overview = new OverviewRepository('user-f3', 'device-f3', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subj-del', { id: 'subj-del', name: 'Del' }, { version: 1 })
    await repo.upsert('SUBJECT', 'subj-keep', { id: 'subj-keep', name: 'Keep' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-del', { id: 'kb-del', subjectId: 'subj-del' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-keep', { id: 'kb-keep', subjectId: 'subj-keep' }, { version: 1 })
    await overview.saveSubjectOverviewPart({
      subjectId: 'subj-del',
      mode: 'ALL',
      inputFingerprint: 'fp-del',
      response: { schemaVersion: 2, title: 'Del', outlineMarkdown: '## O', summaryMarkdown: 'S' },
    })
    await overview.saveSubjectOverviewPart({
      subjectId: 'subj-keep',
      mode: 'ALL',
      inputFingerprint: 'fp-keep',
      response: { schemaVersion: 2, title: 'Keep', outlineMarkdown: '## K', summaryMarkdown: 'K' },
    })

    await sql.execute(
      `INSERT INTO overview_sync_states (user_id, device_id, scope_type, scope_id, revision_key, state_json, updated_at)
       VALUES ($1, $2, 'SUBJECT', $3, 'SUBJECT_OVERVIEW', '{}', $4),
              ($1, $2, 'SUBJECT', $5, 'SUBJECT_OVERVIEW', '{}', $4)`,
      ['user-f3', 'device-f3', 'subj-del', now, 'subj-keep'],
    )
    for (const [kbId, subjId] of [['kb-del', 'subj-del'], ['kb-orphan', 'subj-del'], ['kb-keep', 'subj-keep']]) {
      await sql.execute(
        `INSERT INTO review_states (user_id, device_id, knowledge_block_id, subject_id, content_hash, updated_at)
         VALUES ($1, $2, $3, $4, 'hash', $5)`,
        ['user-f3', 'device-f3', kbId, subjId, now],
      )
      await sql.execute(
        `INSERT INTO review_lifecycle_reviews (user_id, device_id, knowledge_block_id, review_id, selected_at, resolved_at, effective_rating, resolution)
         VALUES ($1, $2, $3, $4, $5, $5, 'GOOD', 'RESOLVED')`,
        ['user-f3', 'device-f3', kbId, `rev-${kbId}`, now],
      )
      await sql.execute(
        `INSERT INTO review_lifecycle_commands (user_id, device_id, knowledge_block_id, client_command_id, action, occurred_at)
         VALUES ($1, $2, $3, $4, 'REVIEW_ATTEMPT', $5)`,
        ['user-f3', 'device-f3', kbId, `cmd-${kbId}`, now],
      )
      await sql.execute(
        `INSERT INTO local_review_intents (client_command_id, user_id, device_id, knowledge_block_id, action, occurred_at, payload_json, status, created_at)
         VALUES ($1, $2, $3, $4, 'REVIEW_ATTEMPT', $5, '{}', 'pending', $5)`,
        [`intent-${kbId}`, 'user-f3', 'device-f3', kbId, now],
      )
    }

    await repo.tombstoneSubjectChildren('subj-del', now)
    await overview.removeSubjectOverview('subj-del')

    const delReviewStates = await sql.select(
      `SELECT knowledge_block_id FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id IN ('kb-del', 'kb-orphan')`,
      ['user-f3', 'device-f3'],
    )
    assert.equal(delReviewStates.length, 0, 'review_states must delete target and orphan knowledge_block rows')
    const keepReviewStates = await sql.select(
      `SELECT knowledge_block_id FROM review_states WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id = 'kb-keep'`,
      ['user-f3', 'device-f3'],
    )
    assert.equal(keepReviewStates.length, 1, 'review_states must preserve bystander rows')

    for (const table of ['review_lifecycle_reviews', 'review_lifecycle_commands']) {
      const preservedRows = await sql.select(
        `SELECT knowledge_block_id FROM ${table} WHERE user_id = $1 AND device_id = $2 AND knowledge_block_id IN ('kb-del', 'kb-orphan', 'kb-keep')`,
        ['user-f3', 'device-f3'],
      )
      assert.equal(preservedRows.length, 3, `${table} must preserve historical review logs across subject deletion`)
    }

    const archivedIntents = await sql.select(
      `SELECT knowledge_block_id, status FROM local_review_intents WHERE user_id = $1 AND device_id = $2 ORDER BY knowledge_block_id ASC`,
      ['user-f3', 'device-f3'],
    )
    assert.deepEqual(archivedIntents.map((row) => ({ ...row })), [
      { knowledge_block_id: 'kb-del', status: 'archived' },
      { knowledge_block_id: 'kb-keep', status: 'pending' },
      { knowledge_block_id: 'kb-orphan', status: 'archived' },
    ])

    const summary = await queryService.getDashboardSummary('user-f3', 'device-f3')
    assert.equal(summary.overview.completedReviewEvents, 3, 'dashboard summary must keep all historical completed reviews')
    assert.equal(summary.pendingSyncCount, 1, 'archived deleted-subject intents must not inflate pending sync count')

    const delSyncStates = await sql.select(
      `SELECT scope_id FROM overview_sync_states WHERE user_id = $1 AND device_id = $2 AND scope_type = 'SUBJECT'`,
      ['user-f3', 'device-f3'],
    )
    assert.deepEqual(delSyncStates.map((row) => row.scope_id), ['subj-keep'])
  } finally {
    sql.close()
  }
})

test('deleted subject projection cleans chat/review/note caches and subjectStore tracks hasLoaded lifecycle', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useChatStore } = await import('../src/store/useChatStore.ts')
  const { useReviewStore } = await import('../src/store/useReviewStore.ts')
  const { useNoteStore } = await import('../src/store/useNoteStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')

  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storageMap = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => storageMap.get(String(k)) ?? null,
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: (k) => storageMap.delete(String(k)),
      key: (i) => [...storageMap.keys()][i] ?? null,
      get length() { return storageMap.size },
    },
  })

  try {
    await localDb.init()
    const pinia = createPinia()
    setActivePinia(pinia)
    const authStore = useAuthStore()
    authStore.setSession({
      user: { id: 'f3-f7-user', email: 'f3-f7@example.test' },
      tokens: { accessToken: 'tok-f3', refreshToken: 'ref-f3' },
      sessionId: 'sess-f3',
      serverDeviceId: 'dev-f3',
    })
    useSyncStore().requestBackgroundSync = () => undefined

    const chatStore = useChatStore()
    const reviewStore = useReviewStore()
    const noteStore = useNoteStore()
    const subjectStore = useSubjectStore()

    assert.equal(subjectStore.hasLoaded, false)
    const repo = await getLocalRepository('f3-f7-user', 'dev-f3')
    await repo.upsert('SUBJECT', 'subj-del', { id: 'subj-del', name: 'ToDelete' }, { version: 1 })
    await repo.upsert('SUBJECT', 'subj-keep', { id: 'subj-keep', name: 'ToKeep' }, { version: 1 })
    await subjectStore.loadSubjects()
    assert.equal(subjectStore.hasLoaded, true)

    chatStore.sessions = [
      {
        id: 'chat-del',
        remoteId: 'chat-del-remote',
        title: 'Deleted Subject Chat',
        version: 1,
        chatProtocolVersion: 1,
        chatSupported: true,
        subjectId: 'subj-del',
        chatScopeState: 'BOUND',
        chatScope: { subjectId: 'subj-del', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
      },
      {
        id: 'chat-keep',
        remoteId: 'chat-keep-remote',
        title: 'Kept Subject Chat',
        version: 1,
        chatProtocolVersion: 1,
        chatSupported: true,
        subjectId: 'subj-keep',
        chatScopeState: 'BOUND',
        chatScope: { subjectId: 'subj-keep', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
      },
    ]
    chatStore.activeSessionId = 'chat-del'
    chatStore.activeRun = { conversationId: 'chat-del', runId: 'run-1', requestId: 'req-1', executionActive: true }
    chatStore.setActivityDraft('comp-1', 'draft-del', 'chat-del')
    chatStore.setActivityDraft('comp-1', 'draft-keep', 'chat-keep')
    globalThis.localStorage.setItem('auralis.chat.protocol1.f3-f7-user.subj-del', 'chat-del')
    globalThis.localStorage.setItem('auralis.chat.protocol1.f3-f7-user.subj-del-unhydrated', 'chat-unhydrated')
    globalThis.localStorage.setItem('auralis.chat.protocol1.f3-f7-user.subj-keep', 'chat-keep')

    reviewStore.reviewConflictsBySubjectId['subj-del'] = ['kb-1']
    reviewStore.reviewConflictsBySubjectId['subj-keep'] = ['kb-keep']

    const ticket = reviewStore.captureScopeTicket()
    reviewStore.clearDeletedSubject('subj-del', ticket)
    assert.equal(reviewStore.reviewConflictsBySubjectId['subj-del'], undefined)
    assert.deepEqual(reviewStore.reviewConflictsBySubjectId['subj-keep'], ['kb-keep'])

    publishProjectionChange({
      resourceTypes: new Set(['SUBJECT']),
      deletedSubjectIds: new Set(['subj-del', 'subj-del-unhydrated']),
    })
    assert.deepEqual(chatStore.sessions.map((s) => s.id), ['chat-keep'])
    assert.equal(chatStore.activeSessionId, null)
    assert.equal(chatStore.activeRun, null)
    assert.equal(chatStore.getActivityDraft('comp-1', 'chat-del'), undefined)
    assert.equal(chatStore.getActivityDraft('comp-1', 'chat-keep'), 'draft-keep')
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.f3-f7-user.subj-del'), null)
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.f3-f7-user.subj-del-unhydrated'), null)
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.f3-f7-user.subj-keep'), 'chat-keep')

    await repo.upsert('NOTE', 'note-keep', {
      id: 'note-keep',
      subjectId: 'subj-keep',
      sourceId: null,
      noteKind: 'STANDALONE',
      title: 'Keep Note',
      contentMarkdown: 'keep',
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('NOTE', 'note-del', {
      id: 'note-del',
      subjectId: 'subj-del',
      sourceId: null,
      noteKind: 'STANDALONE',
      title: 'Deleted Note',
      contentMarkdown: 'del',
    }, { version: 1, deletedAt: now, syncStatus: 'synced' })
    globalThis.localStorage.setItem('auralis:note-ai-baselines:f3-f7-user:dev-f3', JSON.stringify({
      'note-keep': { baselineMarkdown: 'keep', generatedAt: now, sourceIngestionRevision: null },
      'note-del': { baselineMarkdown: 'del', generatedAt: now, sourceIngestionRevision: null },
    }))
    await noteStore.loadLocalNotes()
    const prunedBaselines = JSON.parse(globalThis.localStorage.getItem('auralis:note-ai-baselines:f3-f7-user:dev-f3') ?? '{}')
    assert.deepEqual(Object.keys(prunedBaselines), ['note-keep'])

    publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'reset' })
    assert.equal(subjectStore.hasLoaded, false)
    await subjectStore.loadSubjects()
    assert.equal(subjectStore.hasLoaded, true)
    authStore.setSession({
      user: { id: 'f3-f7-user-2', email: 'f3-f7-2@example.test' },
      tokens: { accessToken: 'tok-f3-2', refreshToken: 'ref-f3-2' },
      sessionId: 'sess-f3-2',
      serverDeviceId: 'dev-f3-2',
    })
    assert.equal(subjectStore.hasLoaded, false)
  } finally {
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc)
    else delete globalThis.localStorage
  }
})

test('useSubjectStore.hydrateSubjects detects remotely removed subjects and cleans chat/review/stats caches', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useChatStore } = await import('../src/store/useChatStore.ts')
  const { useReviewStore } = await import('../src/store/useReviewStore.ts')
  const { useStatsStore } = await import('../src/store/useStatsStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')

  await localDb.init()
  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'remote-del-user', email: 'remote-del@example.test' },
    tokens: { accessToken: 'tok-rd', refreshToken: 'ref-rd' },
    sessionId: 'sess-rd',
    serverDeviceId: 'dev-rd',
  })
  useSyncStore().requestBackgroundSync = () => undefined

  const repo = await getLocalRepository('remote-del-user', 'dev-rd')
  await repo.upsert('SUBJECT', 'subj-remote-del', { id: 'subj-remote-del', name: 'RemoteDel' }, { version: 1, syncStatus: 'synced' })
  await repo.upsert('SUBJECT', 'subj-remote-keep', { id: 'subj-remote-keep', name: 'RemoteKeep' }, { version: 1, syncStatus: 'synced' })

  const chatStore = useChatStore()
  const reviewStore = useReviewStore()
  const statsStore = useStatsStore()
  const subjectStore = useSubjectStore()

  await subjectStore.loadSubjects()
  assert.deepEqual(subjectStore.subjects.map((s) => s.id).sort(), ['subj-remote-del', 'subj-remote-keep'])
  await statsStore.loadSubjectStats('subj-remote-del', { days: 7, timeZone: 'UTC' })
  assert.ok(statsStore.subjectStats)

  chatStore.sessions = [
    {
      id: 'chat-remote-del',
      remoteId: 'chat-remote-del-r',
      title: 'Bound Remote Del',
      version: 1,
      chatProtocolVersion: 1,
      chatSupported: true,
      subjectId: 'subj-remote-del',
      chatScopeState: 'BOUND',
      chatScope: { subjectId: 'subj-remote-del', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
    },
    {
      id: 'chat-remote-keep',
      remoteId: 'chat-remote-keep-r',
      title: 'Bound Remote Keep',
      version: 1,
      chatProtocolVersion: 1,
      chatSupported: true,
      subjectId: 'subj-remote-keep',
      chatScopeState: 'BOUND',
      chatScope: { subjectId: 'subj-remote-keep', retrievalMode: 'SUBJECT', currentSourceId: null, sourceIds: [] },
    },
  ]
  chatStore.activeSessionId = 'chat-remote-del'
  reviewStore.reviewConflictsBySubjectId['subj-remote-del'] = ['kb-r-1']
  reviewStore.reviewConflictsBySubjectId['subj-remote-keep'] = ['kb-r-keep']

  // Simulate remote sync tombstone of subj-remote-del without calling store.deleteSubject.
  await repo.upsertFromSync('SUBJECT', 'subj-remote-del', {
    id: 'subj-remote-del',
    name: 'RemoteDel',
    version: 2,
    deletedAt: now,
  }, { version: 2, deletedAt: now, syncStatus: 'synced' })
  await subjectStore.loadSubjects()

  assert.deepEqual(subjectStore.subjects.map((s) => s.id), ['subj-remote-keep'])
  assert.deepEqual(chatStore.sessions.map((s) => s.id), ['chat-remote-keep'])
  assert.equal(chatStore.activeSessionId, null)
  assert.equal(reviewStore.reviewConflictsBySubjectId['subj-remote-del'], undefined)
  assert.deepEqual(reviewStore.reviewConflictsBySubjectId['subj-remote-keep'], ['kb-r-keep'])
  assert.equal(statsStore.subjectStats, null)
})

test('SubjectWorkspace allows entering a valid subject when activeSubjectId is null and redirects only when route subject is missing', async () => {
  const { readFile } = await import('node:fs/promises')
  const { parse } = await import('@vue/compiler-sfc')
  const ts = (await import('typescript')).default
  const { computed, effectScope, nextTick, reactive, ref, watch } = await import('vue')
  const { createPinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')

  const workspaceSource = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(workspaceSource, { filename: 'SubjectWorkspace/index.vue' })
  const script = ts.createSourceFile('workspace.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const wantedNames = new Set(['subjectId', 'routeSubject', 'hadActiveSubjectForId'])
  const snippet = script.statements
    .filter((statement) => {
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.some((decl) => wantedNames.has(decl.name.getText(script)))
      }
      if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
      const expr = statement.expression
      const callee = expr.expression.getText(script)
      if (callee === 'onMounted') return true
      if (callee === 'watch') {
        const arg0 = expr.arguments[0]?.getText(script) ?? ''
        return arg0 === 'subjectId' || arg0.includes('routeSubject.value')
      }
      return false
    })
    .map((statement) => statement.getText(script))
    .join('\n')

  const jsCode = ts.transpileModule(snippet, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText

  await localDb.init()
  const pinia = createPinia()
  setActivePinia(pinia)
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'ws-guard-user', email: 'ws-guard@example.test' },
    tokens: { accessToken: 'tok-ws', refreshToken: 'ref-ws' },
    sessionId: 'sess-ws',
    serverDeviceId: 'dev-ws',
  })
  useSyncStore().requestBackgroundSync = () => undefined

  const repo = await getLocalRepository('ws-guard-user', 'dev-ws')
  await repo.upsert('SUBJECT', 'subj-valid', { id: 'subj-valid', name: 'Valid Subject' }, { version: 1, syncStatus: 'synced' })
  await repo.upsert('SUBJECT', 'subj-other', { id: 'subj-other', name: 'Other Subject' }, { version: 1, syncStatus: 'synced' })

  const subjectStore = useSubjectStore()
  await subjectStore.loadSubjects()
  subjectStore.loadSourceFiles = async () => undefined
  assert.equal(subjectStore.hasLoaded, true)
  assert.equal(subjectStore.activeSubjectId, null)
  assert.equal(subjectStore.activeSubject, null)

  const route = reactive({ params: { id: 'subj-valid' }, query: {} })
  const replaced = []
  const router = { replace: async (loc) => { replaced.push(loc) } }
  let mountFn = null
  const scope = effectScope()

  const runtimeScope = {
    ref,
    computed,
    watch: (...args) => scope.run(() => watch(...args)),
    onMounted: (cb) => { mountFn = cb },
    route,
    router,
    authStore,
    subjectStore,
    sourceStore: { clearActiveSourceFiles() {} },
    blockStore: { async fetchBlocks() {} },
    noteStore: { async loadLocalNotes() { return [] }, notesForSubject() { return [] } },
    reviewStore: { async loadSubjectStates() {} },
    chatStore: { activeSession: { id: 'chat-1' } },
    activeSubject: computed(() => subjectStore.activeSubject),
    activeSourceFiles: ref([]),
    isComponentMounted: false,
    currentSubjectSwitchGen: 0,
    fileSelectionGen: 0,
    unsubscribeOverviewCache: null,
    unsubscribeWorkspaceProjection: null,
    overviewRepository: null,
    overviewGeneration: null,
    subjectOverviewRecord: ref(null),
    fileOverviewRecords: ref({}),
    isSubjectOverviewStale: ref(false),
    subjectOverviewManualError: ref(null),
    fileOverviewManualErrors: ref({}),
    subjectOverviewGenerating: ref(false),
    generatingFileIds: ref(new Set()),
    selectedFileId: ref(null),
    activeNoteId: ref(null),
    noteScopeContext: ref(null),
    selectedBlockId: ref(null),
    blockDialogVisible: ref(false),
    centerView: ref('overview'),
    tier2Open: ref(false),
    selectedText: ref(''),
    selectionPosition: ref(null),
    quotedSelection: ref(''),
    aiReferenceScope: ref('SUBJECT'),
    selectedAiSourceIds: ref([]),
    chatSessionInitialization: null,
    handleDocSelectionChange: () => {},
    handleWorkspaceKeydown: () => {},
    subscribeOverviewCacheUpdated: () => () => {},
    setFileGenerating: () => {},
    refreshOverviewCache: async () => true,
    stopAllManualOverviews: () => {},
    subscribeProjectionChange: () => () => {},
    startProcessingRefresh: () => {},
    startBlockReviewClock: () => {},
    startFreshChatSession: async () => 'chat-1',
    ensureOverviewRuntime: async () => {},
    openNoteInEditor: () => {},
  }

  try {
    const runner = new Function('ctx', `with (ctx) {\n${jsCode}\n}`)
    scope.run(() => runner(runtimeScope))
    assert.equal(typeof mountFn, 'function')

    // 1. Entering a valid /subject/:id when hasLoaded=true and activeSubjectId=null must NOT redirect.
    await mountFn()
    await nextTick()
    assert.deepEqual(replaced, [], 'entering a valid subject from SubjectHall must not redirect to /subjects')
    assert.equal(subjectStore.activeSubjectId, 'subj-valid')

    // 2. Switching from valid subject A to nonexistent subject B must redirect without setting activeSubjectId to B.
    route.params.id = 'subj-missing'
    await nextTick()
    assert.ok(replaced.includes('/subjects'), 'switching to a nonexistent subject must redirect to /subjects')
    assert.notEqual(subjectStore.activeSubjectId, 'subj-missing')

    // 3. Deleting the currently mounted valid subject triggers redirect to /subjects.
    replaced.length = 0
    route.params.id = 'subj-other'
    await nextTick()
    assert.deepEqual(replaced, [])
    await repo.upsertFromSync('SUBJECT', 'subj-other', {
      id: 'subj-other',
      name: 'Other Subject',
      version: 2,
      deletedAt: now,
    }, { version: 2, deletedAt: now, syncStatus: 'synced' })
    await subjectStore.loadSubjects()
    await nextTick()
    assert.ok(replaced.includes('/subjects'), 'deleting the currently viewed subject must redirect to /subjects')
  } finally {
    scope.stop()
  }
})

test('useSubjectStore removes chat localStorage subject mapping even when useChatStore was never instantiated', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')

  const originalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storageMap = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => storageMap.get(String(k)) ?? null,
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: (k) => storageMap.delete(String(k)),
      key: (i) => [...storageMap.keys()][i] ?? null,
      get length() { return storageMap.size },
    },
  })

  try {
    await localDb.init()
    const pinia = createPinia()
    setActivePinia(pinia)
    const authStore = useAuthStore()
    authStore.setSession({
      user: { id: 'no-chat-store-user', email: 'no-chat@example.test' },
      tokens: { accessToken: 'tok-nc', refreshToken: 'ref-nc' },
      sessionId: 'sess-nc',
      serverDeviceId: 'dev-nc',
    })
    useSyncStore().requestBackgroundSync = () => undefined

    const repo = await getLocalRepository('no-chat-store-user', 'dev-nc')
    await repo.upsert('SUBJECT', 'subj-local-del', { id: 'subj-local-del', name: 'LocalDel' }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SUBJECT', 'subj-remote-del', { id: 'subj-remote-del', name: 'RemoteDel' }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SUBJECT', 'subj-keep', { id: 'subj-keep', name: 'Keep' }, { version: 1, syncStatus: 'synced' })

    const subjectStore = useSubjectStore()
    await subjectStore.loadSubjects()

    globalThis.localStorage.setItem('auralis.chat.protocol1.no-chat-store-user.subj-local-del', 'chat-1')
    globalThis.localStorage.setItem('auralis.chat.protocol1.no-chat-store-user.subj-remote-del', 'chat-2')
    globalThis.localStorage.setItem('auralis.chat.protocol1.no-chat-store-user.subj-keep', 'chat-3')

    // Local delete without ever calling useChatStore()
    await subjectStore.deleteSubject('subj-local-del')
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.no-chat-store-user.subj-local-del'), null)
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.no-chat-store-user.subj-keep'), 'chat-3')

    // Remote sync tombstone without ever calling useChatStore()
    await repo.upsertFromSync('SUBJECT', 'subj-remote-del', {
      id: 'subj-remote-del',
      name: 'RemoteDel',
      version: 2,
      deletedAt: now,
    }, { version: 2, deletedAt: now, syncStatus: 'synced' })
    await subjectStore.loadSubjects()
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.no-chat-store-user.subj-remote-del'), null)
    assert.equal(globalThis.localStorage.getItem('auralis.chat.protocol1.no-chat-store-user.subj-keep'), 'chat-3')
  } finally {
    if (originalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalStorageDesc)
    else delete globalThis.localStorage
  }
})

test('tombstoneSubjectChildren queues TASK DELETE when a synced standalone task was moved locally into the deleted subject before sync (T-F3)', async () => {
  const { orderMutationsForPush } = await import('../src/services/localCore.ts')
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-t-f3', 'dev-t-f3', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subj-del', { id: 'subj-del', name: 'Delete Me' }, { version: 2, syncStatus: 'synced' })
    await repo.upsert('TASK', 'task-already-in-subj', {
      id: 'task-already-in-subj',
      subjectId: 'subj-del',
      title: 'Already In Subject',
    }, { version: 3, syncStatus: 'synced' })
    await repo.upsert('TASK', 'task-moved-in', {
      id: 'task-moved-in',
      subjectId: undefined,
      title: 'Was Standalone',
    }, { version: 1, syncStatus: 'synced' })

    // Offline move of synced standalone task into subj-del (not yet pushed)
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-moved-in',
      value: { id: 'task-moved-in', subjectId: 'subj-del', title: 'Was Standalone', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-move-task',
        resourceType: 'TASK',
        resourceId: 'task-moved-in',
        mutationType: 'UPDATE',
        baseVersion: 1,
        payload: { baseVersion: 1, subjectId: 'subj-del', title: 'Was Standalone' },
        createdAt: now,
      },
    })

    // Verify claimPending strips internal _localSyncedSubjectId while preserving SQLite tracking across releaseInflight
    const claimedMove = await repo.claimPending(10)
    assert.equal(claimedMove.length, 1)
    assert.equal(claimedMove[0].payload._localSyncedSubjectId, undefined)
    await repo.releaseInflight(claimedMove.map((item) => item.clientMutationId))

    // Delete subj-del locally twice (simulating coordinator replay) and verify TASK:DELETE survives idempotently.
    await repo.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subj-del',
      value: { id: 'subj-del', name: 'Delete Me' },
      version: 2,
      deletedAt: now,
      mutation: mutation('SUBJECT', 'subj-del', 'DELETE'),
    })
    await repo.tombstoneSubjectChildren('subj-del', now)
    await repo.tombstoneSubjectChildren('subj-del', now)

    const nativeInSubj = await repo.read('TASK', 'task-already-in-subj')
    const movedInTask = await repo.read('TASK', 'task-moved-in')
    assert.ok(nativeInSubj?.deletedAt)
    assert.equal(nativeInSubj?.syncStatus, 'synced')
    assert.ok(movedInTask?.deletedAt)
    assert.equal(movedInTask?.syncStatus, 'pending')

    const unresolved = await repo.listUnresolved()
    const taskDeletes = unresolved.filter((m) => m.resourceType === 'TASK')
    assert.equal(taskDeletes.length, 1)
    assert.equal(taskDeletes[0].resourceId, 'task-moved-in')
    assert.equal(taskDeletes[0].mutationType, 'DELETE')
    assert.equal(taskDeletes[0].baseVersion, 1)

    const claimedDelete = await repo.claimPending(10)
    assert.equal(claimedDelete.find((m) => m.resourceId === 'task-moved-in')?.payload._localSyncedSubjectId, undefined)

    const ordered = orderMutationsForPush(unresolved)
    assert.deepEqual(ordered.map((m) => `${m.resourceType}:${m.mutationType}`), [
      'TASK:DELETE',
      'SUBJECT:DELETE',
    ])
  } finally {
    sql.close()
  }
})

test('tombstoneSubjectChildren handles pre-move edits, move+manual delete, inflight move chaining, and useSubjectStore.deleteSubject replay (T-F3)', async () => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { localDb, getLocalRepository } = await import('../src/services/localDb.ts')

  const sql = await createTestSqlDatabase()
  let pinia = null
  try {
    const repo = new LocalRepository('user-t-f3-edge', 'dev-t-f3-edge', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subj-orig', { id: 'subj-orig', name: 'Original' }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SUBJECT', 'subj-target', { id: 'subj-target', name: 'Target' }, { version: 2, syncStatus: 'synced' })
    await repo.upsert('TASK', 'task-edit-then-move', {
      id: 'task-edit-then-move',
      subjectId: 'subj-orig',
      title: 'Initial',
    }, { version: 4, syncStatus: 'synced' })
    await repo.upsert('TASK', 'task-move-then-del', {
      id: 'task-move-then-del',
      subjectId: undefined,
      title: 'Move Then Manual Delete',
    }, { version: 5, syncStatus: 'synced' })
    await repo.upsert('TASK', 'task-inflight-move', {
      id: 'task-inflight-move',
      subjectId: 'subj-orig',
      title: 'Inflight Move',
    }, { version: 6, syncStatus: 'synced' })

    // 1. Move task into subj-target and mark ONLY this UPDATE inflight before subj-target is deleted.
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-inflight-move',
      value: { id: 'task-inflight-move', subjectId: 'subj-target', title: 'Inflight Move', version: 6 },
      version: 6,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-inflight-move',
        resourceType: 'TASK',
        resourceId: 'task-inflight-move',
        mutationType: 'UPDATE',
        baseVersion: 6,
        payload: { baseVersion: 6, subjectId: 'subj-target', title: 'Inflight Move' },
        createdAt: now,
      },
    })
    const claimedInflight = await repo.claimPending(10)
    assert.deepEqual(claimedInflight.map((m) => m.clientMutationId), ['mut-inflight-move'])

    // 2. Edit non-subjectId field first (syncStatus becomes 'pending'), then move into subj-target.
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-edit-then-move',
      value: { id: 'task-edit-then-move', subjectId: 'subj-orig', title: 'Renamed Offline', version: 4 },
      version: 4,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-rename-first',
        resourceType: 'TASK',
        resourceId: 'task-edit-then-move',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { baseVersion: 4, subjectId: 'subj-orig', title: 'Renamed Offline' },
        createdAt: now,
      },
    })
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-edit-then-move',
      value: { id: 'task-edit-then-move', subjectId: 'subj-target', title: 'Renamed Offline', version: 4 },
      version: 4,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-move-second',
        resourceType: 'TASK',
        resourceId: 'task-edit-then-move',
        mutationType: 'UPDATE',
        baseVersion: 4,
        payload: { baseVersion: 4, subjectId: 'subj-target', title: 'Renamed Offline' },
        createdAt: '2026-10-02T00:00:01Z',
      },
    })

    // 3. Move standalone task into subj-target, then manually delete task offline before deleting subj-target.
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-move-then-del',
      value: { id: 'task-move-then-del', subjectId: 'subj-target', title: 'Move Then Manual Delete', version: 5 },
      version: 5,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-move-before-del',
        resourceType: 'TASK',
        resourceId: 'task-move-then-del',
        mutationType: 'UPDATE',
        baseVersion: 5,
        payload: { baseVersion: 5, subjectId: 'subj-target', title: 'Move Then Manual Delete' },
        createdAt: now,
      },
    })
    await repo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-move-then-del',
      value: { id: 'task-move-then-del', subjectId: 'subj-target', title: 'Move Then Manual Delete', version: 5 },
      version: 5,
      deletedAt: now,
      mutation: {
        clientMutationId: 'mut-manual-del',
        resourceType: 'TASK',
        resourceId: 'task-move-then-del',
        mutationType: 'DELETE',
        baseVersion: 5,
        payload: { id: 'task-move-then-del' },
        createdAt: '2026-10-02T00:00:02Z',
      },
    })

    await repo.tombstoneSubjectChildren('subj-target', now)
    // Replay once more to guarantee inflight + chained DELETE remain intact
    await repo.tombstoneSubjectChildren('subj-target', now)

    const unresolvedAfterCascade = await repo.listUnresolved('TASK')
    const editMoveDel = unresolvedAfterCascade.find((m) => m.resourceId === 'task-edit-then-move')
    assert.equal(editMoveDel?.mutationType, 'DELETE')
    assert.equal(editMoveDel?.baseVersion, 4)

    const manualDel = unresolvedAfterCascade.find((m) => m.resourceId === 'task-move-then-del')
    assert.equal(manualDel?.mutationType, 'DELETE')
    assert.equal(manualDel?.baseVersion, 5)

    const inflightChain = unresolvedAfterCascade.filter((m) => m.resourceId === 'task-inflight-move')
    assert.equal(inflightChain.length, 2)
    assert.equal(inflightChain[0].status, 'inflight')
    assert.equal(inflightChain[1].status, 'pending')
    assert.equal(inflightChain[1].mutationType, 'DELETE')
    assert.equal(inflightChain[1].baseVersion, 6)

    // Settling the inflight move UPDATE as APPLIED must advance the chained DELETE baseVersion from 6 -> 7.
    const settled = await repo.settleMutation({
      clientMutationId: 'mut-inflight-move',
      resourceType: 'TASK',
      resourceId: 'task-inflight-move',
      mutationType: 'UPDATE',
      status: 'applied',
      remoteVersion: 7,
      remoteValue: { id: 'task-inflight-move', subjectId: 'subj-target', title: 'Inflight Move', version: 7, deletedAt: null },
    })
    assert.equal(settled, true)
    const promotedDelete = (await repo.listUnresolved('TASK')).find((m) => m.resourceId === 'task-inflight-move')
    assert.equal(promotedDelete?.mutationType, 'DELETE')
    assert.equal(promotedDelete?.baseVersion, 7)

    // 4. End-to-end useSubjectStore.deleteSubject replay (triggers SubjectDeletionCoordinator + projection change replay).
    await localDb.init()
    pinia = createPinia()
    setActivePinia(pinia)
    const authStore = useAuthStore()
    authStore.setSession({
      user: { id: 'subj-store-t-f3-user', email: 'subj-tf3@example.test' },
      tokens: { accessToken: 'tok-tf3', refreshToken: 'ref-tf3' },
      sessionId: 'sess-tf3',
      serverDeviceId: 'dev-tf3',
    })
    useSyncStore().requestBackgroundSync = () => undefined

    const storeRepo = await getLocalRepository('subj-store-t-f3-user', 'dev-tf3')
    await storeRepo.upsert('SUBJECT', 'subj-real-del', { id: 'subj-real-del', name: 'RealDel' }, { version: 1, syncStatus: 'synced' })
    await storeRepo.upsert('TASK', 'task-real-moved', {
      id: 'task-real-moved',
      subjectId: undefined,
      title: 'Moved Standalone',
    }, { version: 2, syncStatus: 'synced' })
    await storeRepo.commitMutation({
      resourceType: 'TASK',
      resourceId: 'task-real-moved',
      value: { id: 'task-real-moved', subjectId: 'subj-real-del', title: 'Moved Standalone', version: 2 },
      version: 2,
      deletedAt: null,
      mutation: {
        clientMutationId: 'mut-real-move',
        resourceType: 'TASK',
        resourceId: 'task-real-moved',
        mutationType: 'UPDATE',
        baseVersion: 2,
        payload: { baseVersion: 2, subjectId: 'subj-real-del', title: 'Moved Standalone' },
        createdAt: now,
      },
    })

    const subjectStore = useSubjectStore()
    await subjectStore.loadSubjects()
    await subjectStore.deleteSubject('subj-real-del')

    const persistedDelete = (await storeRepo.listPending('TASK')).find((m) => m.resourceId === 'task-real-moved')
    assert.equal(persistedDelete?.mutationType, 'DELETE')
    assert.equal(persistedDelete?.baseVersion, 2)
  } finally {
    if (pinia) disposePinia(pinia)
    sql.close()
  }
})

test('resolveRejectedSubjectDelete resets review_sync_seq while preserving review_lifecycle audit tables', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-rej-del', 'dev-rej-del', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subj-rej', { id: 'subj-rej', name: 'Restored Subject', version: 1 }, { version: 1, syncStatus: 'conflict', deletedAt: now })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-rej', { id: 'kb-rej', subjectId: 'subj-rej', content: 'Body' }, { version: 1, syncStatus: 'synced' })
    await sql.execute(
      `INSERT INTO sync_metadata (user_id, device_id, cursor, focus_sync_seq, review_sync_seq, reset_required, schema_version)
       VALUES ($1, $2, 'cur-1', 3, 42, 0, 17)`,
      ['user-rej-del', 'dev-rej-del'],
    )
    await sql.execute(
      `INSERT INTO review_lifecycle_reviews (user_id, device_id, knowledge_block_id, review_id, selected_at, resolved_at, effective_rating, resolution)
       VALUES ($1, $2, 'kb-rej', 'rev-keep', $3, $3, 'GOOD', 'RESOLVED')`,
      ['user-rej-del', 'dev-rej-del', now],
    )
    await sql.execute(
      `INSERT INTO review_lifecycle_commands (user_id, device_id, knowledge_block_id, client_command_id, action, occurred_at)
       VALUES ($1, $2, 'kb-rej', 'cmd-keep', 'REVIEW_SELECTED', $3)`,
      ['user-rej-del', 'dev-rej-del', now],
    )
    await sql.execute(
      `INSERT INTO local_mutations (client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version, payload, status, created_at)
       VALUES ('mut-rej-del', $1, 'SUBJECT', 'subj-rej', 'DELETE', 1, '{}', 'conflict', $2)`,
      ['user-rej-del', now],
    )

    const resolved = await repo.resolveRejectedSubjectDelete({
      clientMutationId: 'mut-rej-del',
      remoteVersion: 2,
      remoteValue: { id: 'subj-rej', name: 'Restored Subject', version: 2 },
    })

    assert.equal(resolved, true)
    const syncState = await sql.select(
      `SELECT reset_required, review_sync_seq FROM sync_metadata WHERE user_id = $1 AND device_id = $2`,
      ['user-rej-del', 'dev-rej-del'],
    )
    assert.equal(syncState[0]?.reset_required, 1)
    assert.equal(syncState[0]?.review_sync_seq, null)

    const subject = await repo.read('SUBJECT', 'subj-rej')
    assert.equal(subject?.version, 2)
    assert.equal(subject?.deletedAt, null)

    const reviews = await sql.select(`SELECT review_id FROM review_lifecycle_reviews WHERE user_id = $1 AND device_id = $2`, ['user-rej-del', 'dev-rej-del'])
    const cmds = await sql.select(`SELECT client_command_id FROM review_lifecycle_commands WHERE user_id = $1 AND device_id = $2`, ['user-rej-del', 'dev-rej-del'])
    assert.deepEqual(reviews.map((row) => row.review_id), ['rev-keep'])
    assert.deepEqual(cmds.map((row) => row.client_command_id), ['cmd-keep'])
  } finally {
    sql.close()
  }
})

test('subject deletion does not cancel sync jobs for an asset shared with another active Subject', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  const sql = await createTestSqlDatabase()
  setActivePinia(createPinia())
  try {
    const repo = new LocalRepository('user-shared-asset', 'device-shared-asset', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subject-a', { id: 'subject-a', name: 'A' }, { version: 1 })
    await repo.upsert('SUBJECT', 'subject-b', { id: 'subject-b', name: 'B' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-a', { id: 'source-a', subjectId: 'subject-a', assetId: 'server-asset-shared' }, { version: 1 })
    await repo.upsert('SOURCE', 'source-b', { id: 'source-b', subjectId: 'subject-b', assetId: 'server-asset-shared' }, { version: 1 })

    const assetRepo = new LocalAssetRepository('user-shared-asset', 'device-shared-asset', { sql, now: () => now })
    const assetService = new LocalAssetService(assetRepo, { nativeAdapter: new InMemoryLocalAssetAdapter() })
    await assetRepo.createAssetFile({
      localAssetId: 'local-asset-shared',
      serverAssetId: 'server-asset-shared',
      originalName: 'shared.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 0,
      sha256: sha,
    })
    const syncJob = await assetRepo.enqueueSyncJob('local-asset-shared', { serverAssetId: 'server-asset-shared' })

    const coordinator = new SubjectDeletionCoordinator({ repo, assetRepo, assetService })
    await repo.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: 'subject-a',
      value: { id: 'subject-a', name: 'A' },
      version: 1,
      deletedAt: now,
      mutation: mutation('SUBJECT', 'subject-a', 'DELETE'),
    })
    await repo.markApplied('SUBJECT-subject-a-DELETE')
    await coordinator.reconcileDeletedSubject('subject-a')

    const retainedJob = await assetRepo.getActiveSyncJobForAsset('local-asset-shared')
    assert.ok(retainedJob, 'sync job must stay active when another Subject still references the shared asset')
    assert.equal(retainedJob.jobId, syncJob.jobId)
  } finally {
    sql.close()
  }
})

test('resolveRejectedSubjectDelete keeps tombstone and avoids reset_required when remote Subject is already deleted', async () => {
  const sql = await createTestSqlDatabase()
  try {
    const repo = new LocalRepository('user-rej-del-tomb', 'dev-rej-del-tomb', { sql, now: () => now })
    await repo.upsert('SUBJECT', 'subj-tomb', { id: 'subj-tomb', name: 'Deleted Elsewhere', version: 1 }, {
      version: 1,
      syncStatus: 'error',
      deletedAt: now,
    })
    await sql.execute(
      `INSERT INTO sync_metadata (user_id, device_id, cursor, focus_sync_seq, review_sync_seq, reset_required, schema_version)
       VALUES ($1, $2, 'cur-tomb', 3, 55, 0, 17)`,
      ['user-rej-del-tomb', 'dev-rej-del-tomb'],
    )
    await sql.execute(
      `INSERT INTO local_mutations (client_mutation_id, user_id, resource_type, resource_id, mutation_type, base_version, payload, status, error, created_at)
       VALUES ('mut-rej-tomb', $1, 'SUBJECT', 'subj-tomb', 'DELETE', 1, '{}', 'error', 'RESOURCE_DELETED', $2)`,
      ['user-rej-del-tomb', now],
    )

    const resolved = await repo.resolveRejectedSubjectDelete({
      clientMutationId: 'mut-rej-tomb',
      remoteVersion: 2,
      remoteValue: { id: 'subj-tomb', name: 'Deleted Elsewhere', version: 2, deletedAt: '2026-12-12T01:00:00Z' },
    })

    assert.equal(resolved, false)
    const subject = await repo.read('SUBJECT', 'subj-tomb')
    assert.equal(subject?.version, 2)
    assert.equal(subject?.deletedAt, '2026-12-12T01:00:00Z')
    assert.equal(subject?.syncStatus, 'synced')

    const syncState = await sql.select(
      `SELECT reset_required, review_sync_seq FROM sync_metadata WHERE user_id = $1 AND device_id = $2`,
      ['user-rej-del-tomb', 'dev-rej-del-tomb'],
    )
    assert.equal(syncState[0]?.reset_required, 0)
    assert.equal(syncState[0]?.review_sync_seq, 55)
    assert.deepEqual(await repo.listUnresolved('SUBJECT'), [])
  } finally {
    sql.close()
  }
})
