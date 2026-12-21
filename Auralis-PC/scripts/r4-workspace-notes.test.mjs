import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import { composeInitialNoteMarkdown, mapNoteView } from '../src/services/domainMappers.ts'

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
    && context.parentURL && !/\\.(?:ts|js|mjs)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context);
  }
  return nextResolve(specifier, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
const { createPinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { useNoteStore } = await import('../src/store/useNoteStore.ts')
const { useWorkspaceNavStore } = await import('../src/store/useWorkspaceNavStore.ts')
const { getLocalRepository } = await import('../src/services/localDb.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')
const { runSyncCycle } = await import('../src/services/syncCycle.ts')
const { orderMutationsForPush } = await import('../src/services/localCore.ts')

let fixtureSeq = 0

async function createNoteFixture(tag = 'notes') {
  const id = ++fixtureSeq
  const userId = `${tag}-user-${id}-${Date.now()}`
  const serverDeviceId = `${tag}-device-${id}-${Date.now()}`
  setActivePinia(createPinia())

  const authStore = useAuthStore()
  authStore.user = { id: userId, email: `${userId}@example.test` }
  authStore.tokens = { accessToken: 'note-access', refreshToken: 'note-refresh' }
  authStore.authStatus = 'authenticated'
  authStore.serverDeviceId = serverDeviceId

  const syncStore = useSyncStore()
  const syncRequests = []
  syncStore.requestBackgroundSync = (reason) => syncRequests.push(reason)

  const repository = await getLocalRepository(userId, serverDeviceId)
  const noteStore = useNoteStore()
  return { authStore, syncStore, syncRequests, repository, noteStore, userId, serverDeviceId }
}

test('composeInitialNoteMarkdown places outline before summary cleanly and returns empty when blank', () => {
  assert.equal(composeInitialNoteMarkdown({ title: 'Alg', outlineMarkdown: '  ', summaryMarkdown: null }), '')

  const merged = composeInitialNoteMarkdown({
    title: '图论基础',
    summaryMarkdown: '最短路算法核心要点与复杂度对比。',
    outlineMarkdown: '- Dijkstra\n- Bellman-Ford',
  })
  assert.match(merged, /^# 图论基础/)
  assert.match(merged, /## 结构大纲/)
  assert.match(merged, /## 核心总结/)
  assert.match(merged, /- Dijkstra/)
  assert.ok(merged.indexOf('## 结构大纲') < merged.indexOf('## 核心总结'), 'outline section must precede summary section')

  const mergedWithHeadings = composeInitialNoteMarkdown({
    title: '图论基础',
    outlineMarkdown: '# 图论\n## 最短路\n- Dijkstra',
    summaryMarkdown: '## 核心结论\n最短路总结',
  })
  assert.match(mergedWithHeadings, /^# 图论/)
  assert.doesNotMatch(mergedWithHeadings, /^# 图论基础/)
  assert.ok(mergedWithHeadings.indexOf('## 最短路') < mergedWithHeadings.indexOf('## 核心结论'))

  const mapped = mapNoteView({
    id: 'n-1',
    subjectId: 's-1',
    sourceId: 'src-1',
    noteKind: 'FILE_AI',
    title: '图论笔记',
    contentMarkdown: merged,
    sourceIngestionRevision: 'rev-1',
    version: 2,
  })
  assert.equal(mapped.noteKind, 'FILE_AI')
  assert.equal(mapped.sourceId, 'src-1')
  assert.equal(mapped.version, 2)
})

test('useNoteStore persists CRUD locally with NOTE mutations, survives reload, and tombstones on subject cascade', async () => {
  const { repository, noteStore, syncRequests } = await createNoteFixture('crud')

  const subjectNote = await noteStore.createNote({
    subjectId: 'subj-1',
    noteKind: 'SUBJECT_AI',
    title: '数据结构 · 总览笔记',
    contentMarkdown: '# 总览\n\n初始正文',
  })
  const standalone = await noteStore.createNote({
    subjectId: 'subj-1',
    noteKind: 'STANDALONE',
    title: '错题总结',
    contentMarkdown: '第一条思考',
  })

  assert.equal(syncRequests.length, 2)
  assert.deepEqual(
    noteStore.notesForSubject('subj-1').map((n) => n.id),
    [subjectNote.id, standalone.id],
  )

  await noteStore.appendToNote(standalone.id, '补充边界情况')
  assert.equal(noteStore.getNoteById(standalone.id)?.contentMarkdown, '第一条思考\n\n补充边界情况')

  await noteStore.updateNote(standalone.id, { title: '错题深入总结' })
  const rowsAfterUpdate = await repository.list('NOTE', { includeDeleted: false })
  assert.equal(rowsAfterUpdate.length, 2)
  const pendingMutations = await repository.listUnresolved('NOTE')
  assert.equal(pendingMutations.some((m) => m.resourceType === 'NOTE' && m.resourceId === standalone.id), true)

  // Deleting standalone removes it from reactive notes and writes DELETE mutation
  const deleted = await noteStore.deleteNote(standalone.id)
  assert.equal(deleted, true)
  assert.equal(noteStore.getNoteById(standalone.id), null)

  // Cascading subject delete tombstones remaining SUBJECT_AI note locally
  const impacted = await repository.tombstoneSubjectChildren('subj-1')
  assert.ok(impacted.some((item) => item.resourceType === 'NOTE' && item.id === subjectNote.id))
  await noteStore.loadLocalNotes()
  assert.equal(noteStore.notesForSubject('subj-1').length, 0)
})

test('useNoteStore clears notes and pending AI updates synchronously when loginGeneration switches', async () => {
  const { authStore, noteStore } = await createNoteFixture('auth-switch')

  const created = await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-auth',
    scope: 'FILE',
    sourceId: 'src-auth',
    title: '编译原理',
    summaryMarkdown: '初始总结',
    sourceIngestionRevision: 'rev-1',
  })
  assert.ok(created)
  await noteStore.updateNote(created.id, { contentMarkdown: '手动修改过的内容' })
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-auth',
    scope: 'FILE',
    sourceId: 'src-auth',
    title: '编译原理',
    summaryMarkdown: '更新后的 AI 总结',
    sourceIngestionRevision: 'rev-2',
  })
  assert.ok(noteStore.pendingAiUpdates[created.id])

  authStore.user = { id: 'another-user', email: 'other@example.test' }
  authStore.serverDeviceId = 'another-device'
  authStore.loginGeneration = Symbol('next-login')

  // Must be cleared synchronously on flush without waiting an async tick
  assert.equal(noteStore.notes.length, 0)
  assert.deepEqual(noteStore.pendingAiUpdates, {})
})

test('syncOverviewToInitialNote bridges AI output non-destructively across create, auto-update, conflict banner, append/replace, and dismiss', async () => {
  const { noteStore } = await createNoteFixture('bridge')

  // 1. Creates FILE_AI note when missing
  const created = await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    outlineMarkdown: '- 进程\n- 内存',
    summaryMarkdown: '第一版总结',
    sourceIngestionRevision: 'rev-1',
    generatedAt: 't1',
  })
  assert.ok(created)
  assert.equal(created.noteKind, 'FILE_AI')
  assert.equal(created.sourceId, 'src-b')
  assert.equal(created.title, '操作系统 · 笔记')
  assert.match(created.contentMarkdown, /第一版总结/)
  assert.ok(created.contentMarkdown.indexOf('进程') < created.contentMarkdown.indexOf('第一版总结'))

  // 2. Auto-updates in place when user has not edited
  const updated = await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    outlineMarkdown: '- 进程\n- 内存\n- 文件系统',
    summaryMarkdown: '第二版总结',
    sourceIngestionRevision: 'rev-2',
    generatedAt: 't2',
  })
  assert.ok(updated)
  assert.equal(updated.id, created.id)
  assert.match(updated.contentMarkdown, /第二版总结/)
  assert.equal(noteStore.pendingAiUpdates[created.id], undefined)

  // 3. Protects manual edits by queuing pendingAiUpdates instead of overwriting
  await noteStore.updateNote(created.id, { contentMarkdown: '我手写的课堂重点笔记' })
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    summaryMarkdown: '第三版 AI 总结',
    sourceIngestionRevision: 'rev-3',
    generatedAt: 't3',
  })
  assert.equal(noteStore.getNoteById(created.id)?.contentMarkdown, '我手写的课堂重点笔记')
  assert.ok(noteStore.pendingAiUpdates[created.id])
  assert.match(noteStore.pendingAiUpdates[created.id].contentMarkdown, /第三版 AI 总结/)

  // 4. Dismiss hides the exact same AI version without re-triggering
  noteStore.dismissPendingAiUpdate(created.id)
  assert.equal(noteStore.pendingAiUpdates[created.id], undefined)
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    summaryMarkdown: '第三版 AI 总结',
    sourceIngestionRevision: 'rev-3',
    generatedAt: 't3',
  })
  assert.equal(noteStore.pendingAiUpdates[created.id], undefined)

  // 5. Newer AI version triggers banner again; APPEND keeps manual text and adds AI content
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    summaryMarkdown: '第四版 AI 总结',
    sourceIngestionRevision: 'rev-4',
    generatedAt: 't4',
  })
  assert.ok(noteStore.pendingAiUpdates[created.id])
  await noteStore.applyPendingAiUpdate(created.id, 'APPEND')
  const afterAppend = noteStore.getNoteById(created.id)?.contentMarkdown ?? ''
  assert.match(afterAppend, /我手写的课堂重点笔记/)
  assert.match(afterAppend, /第四版 AI 总结/)
  assert.equal(noteStore.pendingAiUpdates[created.id], undefined)

  // 6. Newer AI version with REPLACE replaces body cleanly
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-b',
    scope: 'FILE',
    sourceId: 'src-b',
    title: '操作系统',
    summaryMarkdown: '第五版 AI 全量重写',
    sourceIngestionRevision: 'rev-5',
    generatedAt: 't5',
  })
  await noteStore.applyPendingAiUpdate(created.id, 'REPLACE')
  const afterReplace = noteStore.getNoteById(created.id)?.contentMarkdown ?? ''
  assert.doesNotMatch(afterReplace, /我手写的课堂重点笔记/)
  assert.match(afterReplace, /第五版 AI 全量重写/)
})

test('syncOrdering orders NOTE mutations accurately and runSyncCycle bootstraps NOTE snapshots', async () => {
  const orderedCreate = orderMutationsForPush([
    { clientMutationId: 'm-note', resourceType: 'NOTE', resourceId: 'n1', mutationType: 'CREATE', baseVersion: 0, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:00Z' },
    { clientMutationId: 'm-subj', resourceType: 'SUBJECT', resourceId: 's1', mutationType: 'CREATE', baseVersion: 0, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:01Z' },
    { clientMutationId: 'm-src', resourceType: 'SOURCE', resourceId: 'f1', mutationType: 'CREATE', baseVersion: 0, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:02Z' },
  ])
  assert.deepEqual(orderedCreate.map((m) => m.resourceType), ['SUBJECT', 'SOURCE', 'NOTE'])

  const orderedDelete = orderMutationsForPush([
    { clientMutationId: 'd-subj', resourceType: 'SUBJECT', resourceId: 's1', mutationType: 'DELETE', baseVersion: 1, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:00Z' },
    { clientMutationId: 'd-note', resourceType: 'NOTE', resourceId: 'n1', mutationType: 'DELETE', baseVersion: 1, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:01Z' },
    { clientMutationId: 'd-src', resourceType: 'SOURCE', resourceId: 'f1', mutationType: 'DELETE', baseVersion: 1, payload: {}, status: 'pending', createdAt: '2026-01-01T00:00:02Z' },
  ])
  assert.deepEqual(orderedDelete.map((m) => m.resourceType), ['NOTE', 'SOURCE', 'SUBJECT'])

  const sql = await createTestSqlDatabase()
  try {
    const repository = new LocalRepository('note-sync-user', 'note-sync-device', { sql })
    const syncResult = await runSyncCycle({
      repository,
      serverDeviceId: 'note-sync-device',
      api: {
        async pushChanges() { return { results: [], serverCursor: null } },
        async pullChanges() { return { changes: [], nextCursor: null, hasMore: false, resetRequired: false } },
        async getSnapshot() {
          return {
            snapshotCursor: 'cursor-notes-1',
            subjects: [],
            sources: [],
            knowledgeBlocks: [],
            tasks: [],
            notes: [{ id: 'n-snap', subjectId: 's1', noteKind: 'STANDALONE', title: 'Snap', contentMarkdown: 'Body', version: 1, deletedAt: null }],
          }
        },
      },
    })
    assert.ok(syncResult.changedResourceTypes.has('NOTE'))
    assert.equal((await repository.read('NOTE', 'n-snap'))?.value.title, 'Snap')
  } finally {
    sql.close()
  }
})

test('useWorkspaceNavStore defaults drawer closed, toggles pin, coordinates hover preview, and emits monotonic nav commands', async () => {
  setActivePinia(createPinia())
  const nav = useWorkspaceNavStore()

  assert.equal(nav.drawerOpen, false)
  assert.equal(nav.drawerPinned, false)
  assert.equal(nav.drawerHoverActive, false)
  assert.equal(nav.drawerHoverMode, null)

  nav.enterWorkspace('subj-9', '离散数学')
  assert.equal(nav.subjectId, 'subj-9')
  assert.equal(nav.subjectName, '离散数学')

  nav.beginDrawerHover('files')
  assert.equal(nav.drawerHoverActive, true)
  assert.equal(nav.drawerHoverMode, 'files')

  // keepDrawerHover cancels a scheduled hover close before it fires
  nav.scheduleDrawerHoverClose(20)
  nav.keepDrawerHover()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(nav.drawerHoverActive, true)
  assert.equal(nav.drawerHoverMode, 'files')

  // After scheduling close without cancelling, hover closes cleanly
  nav.scheduleDrawerHoverClose(20)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(nav.drawerHoverActive, false)
  assert.equal(nav.drawerHoverMode, null)

  // leaveWorkspace cancels any pending close timer and resets hover state
  nav.beginDrawerHover('notes')
  nav.scheduleDrawerHoverClose(30)
  nav.leaveWorkspace()
  assert.equal(nav.drawerHoverActive, false)
  assert.equal(nav.drawerHoverMode, null)
  await new Promise((resolve) => setTimeout(resolve, 45))
  assert.equal(nav.drawerHoverActive, false)
  assert.equal(nav.drawerHoverMode, null)

  nav.enterWorkspace('subj-9', '离散数学')
  nav.togglePin()
  assert.equal(nav.drawerPinned, true)

  nav.requestDrawer('notes')
  const seq1 = nav.command?.seq ?? 0
  nav.requestDrawer('notes')
  assert.equal(nav.command?.seq, seq1 + 1)
  assert.equal(nav.command?.type, 'drawer')

  nav.requestSection('review')
  assert.equal(nav.command?.type, 'section')
  assert.equal(nav.command?.section, 'review')

  nav.leaveWorkspace()
  assert.equal(nav.subjectId, null)
  assert.equal(nav.subjectName, '')
  assert.equal(nav.drawerOpen, false)
  assert.equal(nav.drawerPinned, false)
  assert.equal(nav.drawerHoverActive, false)
  assert.equal(nav.drawerHoverMode, null)
})

test('useNoteStore prevents duplicate FILE_AI and SUBJECT_AI notes under concurrent creation before loadLocalNotes hydrates', async () => {
  const { repository, noteStore } = await createNoteFixture('dedup-ai')

  // Seed existing AI note directly into repository while in-memory store is still empty
  await repository.commitMutation({
    resourceType: 'NOTE',
    resourceId: 'existing-subj-ai',
    value: {
      id: 'existing-subj-ai',
      subjectId: 'subj-dup',
      noteKind: 'SUBJECT_AI',
      title: '编译原理 · 总览笔记',
      contentMarkdown: '已有笔记内容',
      version: 0,
      createdAt: '2026-11-27T10:00:00Z',
      updatedAt: '2026-11-27T10:00:00Z',
      deletedAt: null,
    },
    version: 0,
    deletedAt: null,
    mutation: {
      clientMutationId: 'seed-subj-ai',
      resourceType: 'NOTE',
      resourceId: 'existing-subj-ai',
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: {
        baseVersion: 0,
        subjectId: 'subj-dup',
        noteKind: 'SUBJECT_AI',
        title: '编译原理 · 总览笔记',
        contentMarkdown: '已有笔记内容',
      },
    },
  })

  // Concurrent callers before loadLocalNotes() runs must reuse existing SUBJECT_AI and deduplicate new FILE_AI creation
  const [fromBridge, fromAppend, fromCreate, fileA, fileB] = await Promise.all([
    noteStore.syncOverviewToInitialNote({
      subjectId: 'subj-dup',
      scope: 'SUBJECT',
      title: '编译原理',
      summaryMarkdown: '新生成的学科总结',
      generatedAt: 't-dup',
    }),
    noteStore.appendToAiNote({
      subjectId: 'subj-dup',
      noteKind: 'SUBJECT_AI',
      title: '编译原理 · 总览笔记',
      snippet: 'AI 对话补充段落',
    }),
    noteStore.createNote({
      subjectId: 'subj-dup',
      noteKind: 'SUBJECT_AI',
      title: '不应重复创建的学科笔记',
      contentMarkdown: '',
    }),
    noteStore.createNote({
      subjectId: 'subj-dup',
      sourceId: 'src-dup-1',
      noteKind: 'FILE_AI',
      title: '材料一 · 笔记',
      contentMarkdown: '首份内容',
    }),
    noteStore.createNote({
      subjectId: 'subj-dup',
      sourceId: 'src-dup-1',
      noteKind: 'FILE_AI',
      title: '材料一 · 笔记（并发）',
      contentMarkdown: '并发重复请求',
    }),
  ])

  assert.equal(fromBridge?.id, 'existing-subj-ai')
  assert.equal(fromAppend?.id, 'existing-subj-ai')
  assert.equal(fromCreate.id, 'existing-subj-ai')
  assert.equal(fileA.id, fileB.id)
  assert.match(noteStore.getNoteById('existing-subj-ai')?.contentMarkdown ?? '', /AI 对话补充段落/)
  assert.ok(noteStore.pendingAiUpdates['existing-subj-ai'])

  const storedRows = await repository.list('NOTE', { includeDeleted: false })
  const subjectAiRows = storedRows.filter((row) => row.value?.noteKind === 'SUBJECT_AI')
  const fileAiRows = storedRows.filter((row) => row.value?.noteKind === 'FILE_AI' && row.value?.sourceId === 'src-dup-1')
  assert.equal(subjectAiRows.length, 1)
  assert.equal(fileAiRows.length, 1)
})

test('useNoteStore captures NOTE version conflicts and resolves via ACCEPT_REMOTE and KEEP_LOCAL', async () => {
  const { repository, noteStore, syncRequests } = await createNoteFixture('note-conflict')

  const initial = {
    id: 'n-conf-1',
    subjectId: 'subj-c',
    noteKind: 'STANDALONE',
    title: '初版标题',
    contentMarkdown: '初版正文',
    version: 1,
    createdAt: '2026-11-27T08:00:00Z',
    updatedAt: '2026-11-27T08:00:00Z',
    deletedAt: null,
  }
  await repository.upsert('NOTE', initial.id, initial, { version: 1, syncStatus: 'synced' })
  await noteStore.loadLocalNotes()

  await noteStore.updateNote(initial.id, { title: '本机修改标题', contentMarkdown: '本机修改正文' })
  const pending = (await repository.listUnresolved('NOTE')).find((m) => m.resourceId === initial.id)
  assert.ok(pending)

  const remoteSnapshot = {
    ...initial,
    title: '云端最新标题',
    contentMarkdown: '云端最新正文',
    version: 3,
    updatedAt: '2026-11-27T09:00:00Z',
  }
  await repository.claimPending(10)
  await repository.settleMutation({
    resourceType: 'NOTE',
    resourceId: initial.id,
    clientMutationId: pending.clientMutationId,
    mutationType: 'UPDATE',
    status: 'conflict',
    error: 'RESOURCE_VERSION_CONFLICT',
    remoteValue: remoteSnapshot,
    remoteVersion: 3,
  })

  await noteStore.loadLocalNotes()
  assert.equal(noteStore.getNoteById(initial.id)?.sync_status, 'conflict')
  assert.ok(noteStore.noteConflicts[initial.id])
  await assert.rejects(
    noteStore.updateNote(initial.id, { contentMarkdown: '冲突未解决时禁止继续更新' }),
    /同步冲突/,
  )

  const kept = await noteStore.resolveNoteConflict(initial.id, 'KEEP_LOCAL')
  assert.equal(kept?.version, 3)
  assert.equal(kept?.title, '本机修改标题')
  assert.equal(kept?.sync_status, 'pending_update')
  assert.equal(noteStore.noteConflicts[initial.id], undefined)
  assert.ok(syncRequests.length >= 2)

  // Now simulate a second conflict resolved with ACCEPT_REMOTE
  const retryMutation = (await repository.listUnresolved('NOTE')).find((m) => m.resourceId === initial.id)
  assert.ok(retryMutation)
  const remoteSnapshotV4 = { ...remoteSnapshot, title: '云端 v4 标题', contentMarkdown: '云端 v4 正文', version: 4 }
  await repository.claimPending(10)
  await repository.settleMutation({
    resourceType: 'NOTE',
    resourceId: initial.id,
    clientMutationId: retryMutation.clientMutationId,
    mutationType: 'UPDATE',
    status: 'conflict',
    error: 'RESOURCE_VERSION_CONFLICT',
    remoteValue: remoteSnapshotV4,
    remoteVersion: 4,
  })
  await noteStore.loadLocalNotes()
  assert.ok(noteStore.noteConflicts[initial.id])

  const accepted = await noteStore.resolveNoteConflict(initial.id, 'ACCEPT_REMOTE')
  assert.equal(accepted?.version, 4)
  assert.equal(accepted?.title, '云端 v4 标题')
  assert.equal(accepted?.contentMarkdown, '云端 v4 正文')
  assert.equal(accepted?.sync_status, 'synced')
  assert.equal(noteStore.noteConflicts[initial.id], undefined)
})

test('runSyncCycle emits NOTE change on conflict settlement and refreshes remote NOTE conflict snapshot on pull', async () => {
  const { repository, noteStore } = await createNoteFixture('note-sync-conflict-pull')
  const baseNote = {
    id: 'n-sync-conf-1',
    subjectId: 'subj-sync',
    noteKind: 'STANDALONE',
    title: '初始标题',
    contentMarkdown: '初始内容',
    version: 1,
    createdAt: '2026-11-30T08:00:00Z',
    updatedAt: '2026-11-30T08:00:00Z',
    deletedAt: null,
  }
  await repository.upsert('NOTE', baseNote.id, baseNote, { version: 1, syncStatus: 'synced' })
  await repository.saveCursor('c-0', false)
  await noteStore.loadLocalNotes()
  await noteStore.updateNote(baseNote.id, { title: '本机编辑', contentMarkdown: '本机正文' })

  const remoteV2 = { ...baseNote, title: '远端 v2', contentMarkdown: '远端正文 v2', version: 2, updatedAt: '2026-11-30T08:05:00Z' }
  const firstCycle = await runSyncCycle({
    repository,
    serverDeviceId: 'dev-note-sync-conflict-pull',
    api: {
      async pushChanges(input) {
        return {
          results: input.mutations.map((m) => ({
            clientMutationId: m.clientMutationId,
            decision: 'CONFLICT',
            mutationType: m.mutationType,
            resourceType: 'NOTE',
            resourceId: baseNote.id,
            code: 'RESOURCE_VERSION_CONFLICT',
            current: remoteV2,
          })),
          serverCursor: 'c-1',
        }
      },
      async pullChanges() {
        return { changes: [], nextCursor: 'c-1', hasMore: false, resetRequired: false }
      },
      async getSnapshot() {
        throw new Error('snapshot not expected')
      },
    },
  })

  assert.equal(firstCycle.changedResourceTypes.has('NOTE'), true)
  await noteStore.loadLocalNotes()
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.version, 2)
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.title, '远端 v2')

  // Subsequent pull delivering v3 must refresh the conflict snapshot without losing unresolved status
  const remoteV3 = { ...baseNote, title: '远端 v3', contentMarkdown: '远端正文 v3', version: 3, updatedAt: '2026-11-30T08:10:00Z' }
  const secondCycle = await runSyncCycle({
    repository,
    serverDeviceId: 'dev-note-sync-conflict-pull',
    api: {
      async pushChanges() {
        return { results: [], serverCursor: 'c-2' }
      },
      async pullChanges() {
        return {
          changes: [{
            resourceType: 'NOTE',
            resourceId: baseNote.id,
            mutationType: 'UPDATE',
            version: 3,
            deletedAt: null,
            payload: remoteV3,
          }],
          nextCursor: 'c-2',
          hasMore: false,
          resetRequired: false,
        }
      },
      async getSnapshot() {
        throw new Error('snapshot not expected')
      },
    },
  })

  assert.equal(secondCycle.changedResourceTypes.has('NOTE'), true)
  await noteStore.loadLocalNotes()
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.version, 3)
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.title, '远端 v3')
  assert.equal(noteStore.getNoteById(baseNote.id)?.sync_status, 'conflict')

  // Subsequent pull delivering a DELETE tombstone refreshes conflict snapshot, blocks KEEP_LOCAL data loss, and allows ACCEPT_REMOTE
  const deletedAt = '2026-11-30T08:15:00Z'
  const remoteV4Deleted = { ...baseNote, title: '远端已删 v4', contentMarkdown: '远端正文 v4', version: 4, deletedAt }
  const deletePullCycle = await runSyncCycle({
    repository,
    serverDeviceId: 'dev-note-sync-conflict-pull',
    api: {
      async pushChanges() {
        return { results: [], serverCursor: 'c-3' }
      },
      async pullChanges() {
        return {
          changes: [{
            resourceType: 'NOTE',
            resourceId: baseNote.id,
            mutationType: 'DELETE',
            version: 4,
            deletedAt,
            payload: remoteV4Deleted,
          }],
          nextCursor: 'c-3',
          hasMore: false,
          resetRequired: false,
        }
      },
      async getSnapshot() {
        throw new Error('snapshot not expected')
      },
    },
  })

  assert.equal(deletePullCycle.changedResourceTypes.has('NOTE'), true)
  await noteStore.loadLocalNotes()
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.version, 4)
  assert.equal(noteStore.noteConflicts[baseNote.id]?.remote.deletedAt, deletedAt)

  await assert.rejects(
    noteStore.resolveNoteConflict(baseNote.id, 'KEEP_LOCAL'),
    /云端笔记已删除/,
  )
  assert.equal(noteStore.getNoteById(baseNote.id)?.title, '本机编辑')
  assert.equal(noteStore.getNoteById(baseNote.id)?.contentMarkdown, '本机正文')
  assert.equal((await repository.read('NOTE', baseNote.id))?.deletedAt, null)
  assert.ok(noteStore.noteConflicts[baseNote.id])

  const acceptedDelete = await noteStore.resolveNoteConflict(baseNote.id, 'ACCEPT_REMOTE')
  assert.equal(acceptedDelete, null)
  assert.equal(noteStore.getNoteById(baseNote.id), null)
  assert.equal(noteStore.noteConflicts[baseNote.id], undefined)
  assert.equal((await repository.read('NOTE', baseNote.id))?.deletedAt, deletedAt)
})

test('useNoteStore.updateNote moves STANDALONE notes to active subjects, clears stale sourceId, and rejects AI or deleted-subject moves', async () => {
  const { repository, noteStore } = await createNoteFixture('note-move')

  await repository.upsert('SUBJECT', 'subj-a', {
    id: 'subj-a',
    name: '高等数学',
    icon: 'math',
    description: '',
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SUBJECT', 'subj-b', {
    id: 'subj-b',
    name: '线性代数',
    icon: 'math',
    description: '',
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  await repository.upsert('SUBJECT', 'subj-deleted', {
    id: 'subj-deleted',
    name: '已删除学科',
    icon: 'book',
    description: '',
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  await repository.tombstone('SUBJECT', 'subj-deleted', {
    version: 2,
    deletedAt: '2026-11-28T00:00:00.000Z',
    syncStatus: 'synced',
  })

  await repository.upsert('NOTE', 'note-standalone', {
    id: 'note-standalone',
    subjectId: 'subj-a',
    sourceId: 'src-old',
    noteKind: 'STANDALONE',
    title: '微积分公式整理',
    contentMarkdown: '# 泰勒展开',
    version: 2,
    createdAt: '2026-11-28T01:00:00.000Z',
    updatedAt: '2026-11-28T01:00:00.000Z',
  }, { version: 2, syncStatus: 'synced' })
  await repository.upsert('NOTE', 'note-ai', {
    id: 'note-ai',
    subjectId: 'subj-a',
    noteKind: 'SUBJECT_AI',
    title: '高等数学 · 总览笔记',
    contentMarkdown: 'AI 生成总览',
    version: 1,
    createdAt: '2026-11-28T01:00:00.000Z',
    updatedAt: '2026-11-28T01:00:00.000Z',
  }, { version: 1, syncStatus: 'synced' })
  await noteStore.loadLocalNotes()

  const moved = await noteStore.updateNote('note-standalone', { subjectId: 'subj-b' })
  assert.equal(moved?.subjectId, 'subj-b')
  assert.equal(moved?.sourceId, undefined)
  assert.equal(noteStore.getNoteById('note-standalone')?.subjectId, 'subj-b')

  const pending = (await repository.listPending('NOTE')).find((item) => item.resourceId === 'note-standalone')
  assert.ok(pending)
  assert.equal(pending.mutationType, 'UPDATE')
  assert.equal(pending.payload.baseVersion, 2)
  assert.equal(pending.payload.subjectId, 'subj-b')
  assert.equal(pending.payload.sourceId ?? undefined, undefined)

  await assert.rejects(
    noteStore.updateNote('note-standalone', { subjectId: 'subj-deleted' }),
    /RESOURCE_DELETED/,
  )
  await assert.rejects(
    noteStore.updateNote('note-ai', { subjectId: 'subj-b' }),
    /NOTE_SUBJECT_MOVE_UNSUPPORTED/,
  )
})

test('AppSidebar keeps SubjectWorkspace fixed without hover expansion while keeping drawer expansion on other routes', async (t) => {
  const { readFile } = await import('node:fs/promises')
  const { createRenderer, defineComponent, h, nextTick, reactive } = await import('vue')
  const vue = await import('vue')
  const { compileScript, parse } = await import('@vue/compiler-sfc')
  const ts = (await import('typescript')).default

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.user = { id: 'sidebar-user', email: 'sidebar@example.test', username: 'SidebarUser' }
  authStore.tokens = { accessToken: 'access', refreshToken: 'refresh' }
  authStore.authStatus = 'authenticated'
  authStore.serverDeviceId = 'sidebar-device'

  const windowListeners = new Map()
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  globalThis.window = {
    addEventListener(type, fn) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
  }
  globalThis.document = { activeElement: null }
  t.after(() => {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
  })

  const routeState = reactive({
    name: 'Subjects',
    path: '/subjects',
    fullPath: '/subjects',
  })
  const pushedPaths = []
  const iconStub = defineComponent({ render: () => null })

  const source = await readFile(new URL('../src/components/layout/AppSidebar.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'AppSidebar.vue' })
  const compiled = compileScript(descriptor, { id: 'app-sidebar-workspace-rail-test', inlineTemplate: false })
  const javascript = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText

  const moduleStub = { exports: {} }
  const modalState = { open: false, external: false }
  const mockedRequire = (specifier) => {
    if (specifier === 'vue') return vue
    if (specifier === 'vue-router') {
      return {
        useRoute: () => routeState,
        useRouter: () => ({ push: async (target) => { pushedPaths.push(target) } }),
      }
    }
    if (specifier === '@tabler/icons-vue') {
      return new Proxy({}, { get: () => iconStub })
    }
    if (specifier === '@/i18n') return { t: (entry) => entry?.['zh-CN'] ?? entry?.en ?? '' }
    if (specifier === '@/assets/auralis-logo.png') return 'logo.png'
    if (specifier === './navigationMessages') {
      return {
        navigationMessages: {
          home: { 'zh-CN': '首页', en: 'Home' },
          subjects: { 'zh-CN': '学科', en: 'Subjects' },
          timeline: { 'zh-CN': '时间线', en: 'Timeline' },
          focus: { 'zh-CN': '专注', en: 'Focus' },
          assets: { 'zh-CN': '资料库', en: 'Assets' },
          settings: { 'zh-CN': '设置', en: 'Settings' },
        },
      }
    }
    if (specifier === '@/store/useAuthStore') return { useAuthStore: () => authStore }
    if (specifier === '@/store/useSettingsStore') {
      return { useSettingsStore: () => ({ isDark: false, toggleDark: () => {} }) }
    }
    if (specifier === '@/store/useSubjectStore') {
      return { useSubjectStore: () => ({ loadSubjects: async () => [] }) }
    }
    if (specifier === '@/store/useWorkspaceNavStore') return { useWorkspaceNavStore }
    if (specifier === '@/components/modal/modalManager') {
      return {
        hasOpenModals: () => modalState.open,
        hasVisibleExternalOverlay: () => modalState.external,
      }
    }
    throw new Error(`Unexpected module request in AppSidebar test: ${specifier}`)
  }

  new Function('require', 'module', 'exports', javascript)(mockedRequire, moduleStub, moduleStub.exports)
  const AppSidebar = moduleStub.exports.default

  let sidebarSetup = null
  const originalSetup = AppSidebar.setup
  AppSidebar.setup = (props, ctx) => {
    const state = originalSetup(props, ctx)
    sidebarSetup = state
    return state
  }
  AppSidebar.render = () => null

  const makeNode = (type, text = '') => ({ type, text, props: {}, children: [], parent: null })
  const renderer = createRenderer({
    createElement: (type) => makeNode(type),
    createText: (text) => makeNode('#text', text),
    createComment: (text) => makeNode('#comment', text),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.text = text; node.children = [] },
    patchProp: (node, key, _prev, value) => { node.props[key] = value },
    insert: (node, parent, anchor = null) => {
      if (node.parent) {
        const idx = node.parent.children.indexOf(node)
        if (idx >= 0) node.parent.children.splice(idx, 1)
      }
      node.parent = parent
      const idx = anchor ? parent.children.indexOf(anchor) : -1
      parent.children.splice(idx < 0 ? parent.children.length : idx, 0, node)
    },
    remove: (node) => {
      if (!node.parent) return
      const idx = node.parent.children.indexOf(node)
      if (idx >= 0) node.parent.children.splice(idx, 1)
      node.parent = null
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent ? node.parent.children[node.parent.children.indexOf(node) + 1] ?? null : null,
  })

  const app = renderer.createApp(defineComponent({
    setup() {
      return () => h(AppSidebar, {
        connectionProjection: { level: 'ready', message: '已同步', retryable: false },
      })
    },
  }))
  app.mount(makeNode('root'))
  try {
    await nextTick()
    const navStore = useWorkspaceNavStore()
    const slotEl = {
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 68, height: 800 }),
      contains: () => false,
    }
    sidebarSetup.sidebarSlotRef.value = slotEl

    const makeHoverEvent = (top = 120, focusVisible = false) => {
      const target = {
        closest: () => slotEl,
        getBoundingClientRect: () => ({ top, height: 48 }),
        matches: (selector) => selector === ':focus-visible' && focusVisible,
      }
      return { currentTarget: target, target }
    }

    // 1. Non-workspace route expands on hover & focus-visible, and never sets workspace hoverTooltip
    assert.equal(sidebarSetup.isExpanded.value, false)
    sidebarSetup.handleSidebarEnter()
    await new Promise((resolve) => setTimeout(resolve, 75))
    assert.equal(sidebarSetup.isExpanded.value, true)

    sidebarSetup.handleWorkspaceTooltipEnter(makeHoverEvent(120), { type: 'nav', item: 'brand' })
    assert.equal(sidebarSetup.hoverTooltip.value, null)

    sidebarSetup.handleSidebarLeave()
    await new Promise((resolve) => setTimeout(resolve, 210))
    assert.equal(sidebarSetup.isExpanded.value, false)

    sidebarSetup.handleSidebarFocusIn(makeHoverEvent(120, true))
    assert.equal(sidebarSetup.isExpanded.value, true)

    // 1.5. Primary nav active indicator tracks routes and retains offset when fading out on /profile
    assert.equal(sidebarSetup.activePrimaryNavIndex.value, 1)
    assert.equal(sidebarSetup.primaryIndicatorStyle.value.transform, 'translateY(62px)')
    assert.equal(sidebarSetup.navTransitionName.value, 'sidebar-nav-out')

    routeState.name = 'Timeline'
    routeState.path = '/timeline'
    routeState.fullPath = '/timeline'
    await nextTick()
    assert.equal(sidebarSetup.activePrimaryNavIndex.value, 2)
    assert.equal(sidebarSetup.primaryIndicatorStyle.value.transform, 'translateY(112px)')

    routeState.name = 'Profile'
    routeState.path = '/profile'
    routeState.fullPath = '/profile'
    await nextTick()
    assert.equal(sidebarSetup.activePrimaryNavIndex.value, -1)
    assert.equal(sidebarSetup.primaryIndicatorStyle.value.transform, 'translateY(112px)')

    routeState.name = 'Subjects'
    routeState.path = '/subjects'
    routeState.fullPath = '/subjects'
    await nextTick()

    // 2. Switching to SubjectWorkspace collapses sidebar immediately, plays drill-in nav transition, and keeps rail fixed
    routeState.name = 'SubjectWorkspace'
    routeState.path = '/subject/subj-1'
    routeState.fullPath = '/subject/subj-1'
    await nextTick()
    assert.equal(sidebarSetup.isExpanded.value, false)
    assert.equal(sidebarSetup.navTransitionName.value, 'sidebar-nav-in')

    sidebarSetup.handleSidebarEnter()
    await new Promise((resolve) => setTimeout(resolve, 75))
    assert.equal(sidebarSetup.isExpanded.value, false)

    sidebarSetup.handleSidebarFocusIn(makeHoverEvent(120, true))
    assert.equal(sidebarSetup.isExpanded.value, false)

    // Hovering workspace Materials triggers drawerHoverActive preview WITHOUT expanding sidebar
    sidebarSetup.handleWorkspaceDrawerEnter(makeHoverEvent(160), 'files', 'wsMaterials')
    assert.equal(navStore.drawerHoverActive, true)
    assert.equal(navStore.drawerHoverMode, 'files')
    assert.equal(sidebarSetup.isExpanded.value, false)
    assert.equal(sidebarSetup.hoverTooltip.value, null)

    // Pinned drawer shows floating tooltip on wsMaterials hover
    navStore.togglePin()
    sidebarSetup.handleWorkspaceDrawerEnter(makeHoverEvent(160), 'files', 'wsMaterials')
    assert.equal(sidebarSetup.hoverTooltip.value?.title, '材料')
    assert.equal(sidebarSetup.hoverTop.value, 184)

    // Workspace items show floating tooltip and clear on Escape or route change
    sidebarSetup.handleWorkspaceTooltipEnter(makeHoverEvent(240), { type: 'nav', item: 'wsBlocks' })
    assert.equal(sidebarSetup.hoverTooltip.value?.title, '知识块')
    assert.equal(sidebarSetup.hoverTop.value, 264)

    // Escape must be ignored when a modal or external overlay is active
    modalState.open = true
    for (const listener of windowListeners.get('keydown') ?? []) {
      listener({ key: 'Escape' })
    }
    assert.equal(sidebarSetup.hoverTooltip.value?.title, '知识块')
    modalState.open = false

    modalState.external = true
    for (const listener of windowListeners.get('keydown') ?? []) {
      listener({ key: 'Escape' })
    }
    assert.equal(sidebarSetup.hoverTooltip.value?.title, '知识块')
    modalState.external = false

    for (const listener of windowListeners.get('keydown') ?? []) {
      listener({ key: 'Escape' })
    }
    assert.equal(sidebarSetup.hoverTooltip.value, null)
    assert.equal(navStore.drawerHoverActive, false)

    sidebarSetup.handleWorkspaceTooltipEnter(makeHoverEvent(240), { type: 'nav', item: 'wsReview' })
    assert.equal(sidebarSetup.hoverTooltip.value?.title, '复习')
    routeState.name = 'Home'
    routeState.path = '/'
    routeState.fullPath = '/'
    await nextTick()
    assert.equal(sidebarSetup.hoverTooltip.value, null)
    assert.equal(sidebarSetup.navTransitionName.value, 'sidebar-nav-out')
    assert.equal(sidebarSetup.activePrimaryNavIndex.value, 0)
    assert.equal(sidebarSetup.primaryIndicatorStyle.value.transform, 'translateY(12px)')
    assert.deepEqual(pushedPaths, [])
  } finally {
    app.unmount()
  }
})

test('useNoteStore applyPendingAiUpdate APPEND preserves handwritten baseline, retains pending on write failure, and surfaces deleted NOTE conflicts', async () => {
  const { authStore, repository, noteStore } = await createNoteFixture('append-baseline')

  const created = await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-ab',
    scope: 'FILE',
    sourceId: 'src-ab',
    title: '离散数学',
    summaryMarkdown: '第一版 AI 总结',
    sourceIngestionRevision: 'rev-1',
    generatedAt: 't1',
  })
  assert.ok(created)

  await noteStore.updateNote(created.id, { contentMarkdown: '我手写的图论重点' })
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-ab',
    scope: 'FILE',
    sourceId: 'src-ab',
    title: '离散数学',
    summaryMarkdown: '第二版 AI 总结',
    sourceIngestionRevision: 'rev-2',
    generatedAt: 't2',
  })
  assert.ok(noteStore.pendingAiUpdates[created.id])

  const appended = await noteStore.applyPendingAiUpdate(created.id, 'APPEND')
  assert.ok(appended)
  assert.match(appended.contentMarkdown, /我手写的图论重点/)
  assert.match(appended.contentMarkdown, /第二版 AI 总结/)
  assert.equal(noteStore.pendingAiUpdates[created.id], undefined)

  // A subsequent AI overview refresh must NOT treat user-appended handwritten text as unedited
  await noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-ab',
    scope: 'FILE',
    sourceId: 'src-ab',
    title: '离散数学',
    summaryMarkdown: '第三版 AI 总结',
    sourceIngestionRevision: 'rev-3',
    generatedAt: 't3',
  })
  assert.match(noteStore.getNoteById(created.id)?.contentMarkdown ?? '', /我手写的图论重点/)
  assert.ok(noteStore.pendingAiUpdates[created.id], 'subsequent overview after APPEND must queue pending update instead of overwriting handwritten edits')
  assert.match(noteStore.pendingAiUpdates[created.id].contentMarkdown, /第三版 AI 总结/)

  // Failed applyPendingAiUpdate must leave pending banner & note body intact
  const originalCommit = repository.commitMutation.bind(repository)
  repository.commitMutation = async () => {
    throw new Error('simulated disk write failure')
  }
  await assert.rejects(noteStore.applyPendingAiUpdate(created.id, 'APPEND'), /simulated disk write failure/)
  repository.commitMutation = originalCommit
  assert.ok(noteStore.pendingAiUpdates[created.id], 'pending AI update must stay queued after failed apply')
  assert.match(noteStore.getNoteById(created.id)?.contentMarkdown ?? '', /我手写的图论重点/)

  // Cross-generation queued writes must abort with SyncScopeChangedError and avoid mutating new scope
  let releaseBlocker
  let markFirstEntered
  const firstEntered = new Promise((resolve) => { markFirstEntered = resolve })
  const blocker = new Promise((resolve) => { releaseBlocker = resolve })
  const firstCommit = repository.commitMutation.bind(repository)
  let blockFirst = true
  repository.commitMutation = async (...args) => {
    if (blockFirst) {
      blockFirst = false
      markFirstEntered()
      await blocker
    }
    return firstCommit(...args)
  }
  const inFlightUpdate = noteStore.updateNote(created.id, { title: '并发更新1' })
  await firstEntered
  const queuedUpdate = assert.rejects(
    noteStore.updateNote(created.id, { title: '跨登录世代过期写入' }),
    { name: 'SyncScopeChangedError' },
  )
  const queuedSync = noteStore.syncOverviewToInitialNote({
    subjectId: 'subj-ab',
    scope: 'FILE',
    sourceId: 'src-ab',
    title: '离散数学',
    summaryMarkdown: '过期总览',
    sourceIngestionRevision: 'rev-4',
    generatedAt: 't4',
  })
  authStore.user = { id: 'next-user', email: 'next@example.test' }
  authStore.serverDeviceId = 'next-device'
  authStore.loginGeneration = Symbol('switched-gen')
  releaseBlocker()
  await inFlightUpdate
  await queuedUpdate
  assert.equal(await queuedSync, null)
  assert.equal(noteStore.notes.length, 0)
  repository.commitMutation = firstCommit
})

test('useNoteStore surfaces terminal error NOTE tombstone conflicts and clears them on ACCEPT_REMOTE', async () => {
  const { repository, noteStore } = await createNoteFixture('note-deleted-error')
  const baseNote = {
    id: 'n-del-err-1',
    subjectId: 'subj-err',
    noteKind: 'STANDALONE',
    title: '远端已删笔记',
    contentMarkdown: '原始内容',
    version: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    deletedAt: null,
  }
  await repository.upsert('NOTE', baseNote.id, baseNote, { version: 1, syncStatus: 'synced' })
  await noteStore.loadLocalNotes()
  await noteStore.updateNote(baseNote.id, { contentMarkdown: '本机修改 1' })

  const [mutation] = await repository.listUnresolved('NOTE')
  assert.ok(mutation)
  await repository.claimPending(10)
  // Enqueue a follow-up local edit while the first UPDATE is inflight so RESOURCE_DELETED leaves the local row conflicted instead of auto-archiving
  await noteStore.updateNote(baseNote.id, { contentMarkdown: '本机修改 2' })
  await repository.settleMutation({
    resourceType: 'NOTE',
    resourceId: baseNote.id,
    clientMutationId: mutation.clientMutationId,
    mutationType: 'UPDATE',
    status: 'error',
    error: 'RESOURCE_DELETED',
    remoteValue: { ...baseNote, version: 2, deletedAt: '2026-12-01T01:00:00Z' },
    remoteVersion: 2,
  })

  await noteStore.loadLocalNotes()
  assert.ok(noteStore.noteConflicts[baseNote.id], 'RESOURCE_DELETED terminal error with remote deletedAt must surface conflict')
  assert.equal(noteStore.getNoteById(baseNote.id)?.sync_status, 'conflict')

  // Single terminal error mutation with remote tombstone snapshot resolves cleanly via ACCEPT_REMOTE
  const tombstonedNote = {
    ...baseNote,
    id: 'n-del-err-2',
    title: '远端终态已删笔记',
  }
  await repository.upsert('NOTE', tombstonedNote.id, tombstonedNote, { version: 1, syncStatus: 'synced' })
  await noteStore.loadLocalNotes()
  await noteStore.updateNote(tombstonedNote.id, { contentMarkdown: '待决本机修改' })
  const unresolved2 = (await repository.listUnresolved('NOTE')).filter((m) => m.resourceId === tombstonedNote.id)
  assert.equal(unresolved2.length, 1)
  await repository.claimPending(10)
  await repository.settleMutation({
    resourceType: 'NOTE',
    resourceId: tombstonedNote.id,
    clientMutationId: unresolved2[0].clientMutationId,
    mutationType: 'UPDATE',
    status: 'error',
    error: 'RESOURCE_VERSION_CONFLICT',
    remoteValue: { ...tombstonedNote, version: 2, deletedAt: '2026-12-01T02:00:00Z' },
    remoteVersion: 2,
  })

  await noteStore.loadLocalNotes()
  assert.ok(noteStore.noteConflicts[tombstonedNote.id])
  assert.equal(noteStore.getNoteById(tombstonedNote.id)?.sync_status, 'conflict')
  await assert.rejects(noteStore.resolveNoteConflict(tombstonedNote.id, 'KEEP_LOCAL'), /云端笔记已删除/)

  const accepted = await noteStore.resolveNoteConflict(tombstonedNote.id, 'ACCEPT_REMOTE')
  assert.equal(accepted, null)
  assert.equal(noteStore.noteConflicts[tombstonedNote.id], undefined)
  assert.equal(noteStore.getNoteById(tombstonedNote.id), null)
})

test('useWorkspaceNavStore clears subject context, commands, and hover timers on logout, loginGeneration change, and offline reset', async () => {
  const { createPinia, disposePinia, setActivePinia } = await import('pinia')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storageMap = new Map()
  const pinia = createPinia()

  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => storageMap.get(String(key)) ?? null,
        setItem: (key, value) => storageMap.set(String(key), String(value)),
        removeItem: (key) => storageMap.delete(String(key)),
        clear: () => storageMap.clear(),
        key: (index) => [...storageMap.keys()][index] ?? null,
        get length() { return storageMap.size },
      },
    })

    setActivePinia(pinia)
    const authStore = useAuthStore()
    const nav = useWorkspaceNavStore()

    authStore.setSession({
      user: { id: 'nav-user-1', email: 'nav1@example.test' },
      tokens: { accessToken: 'tok-1', refreshToken: 'ref-1' },
      sessionId: 'sess-1',
      serverDeviceId: 'dev-1',
    })

    // 1. Logout clears workspace navigation state and cancels pending hover close timer
    nav.enterWorkspace('subj-a', '高等数学')
    nav.togglePin()
    nav.requestDrawer('notes')
    nav.beginDrawerHover('files')
    nav.scheduleDrawerHoverClose(40)
    authStore.clearSession()
    assert.equal(nav.subjectId, null)
    assert.equal(nav.subjectName, '')
    assert.equal(nav.drawerPinned, false)
    assert.equal(nav.command, null)
    assert.equal(nav.drawerHoverActive, false)
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(nav.drawerHoverActive, false)

    // 2. Switching account / loginGeneration clears workspace navigation state synchronously
    authStore.setSession({
      user: { id: 'nav-user-1', email: 'nav1@example.test' },
      tokens: { accessToken: 'tok-2', refreshToken: 'ref-2' },
      sessionId: 'sess-2',
      serverDeviceId: 'dev-1',
    })
    nav.enterWorkspace('subj-b', '数据结构')
    nav.requestSection('review')
    authStore.setSession({
      user: { id: 'nav-user-2', email: 'nav2@example.test' },
      tokens: { accessToken: 'tok-3', refreshToken: 'ref-3' },
      sessionId: 'sess-3',
      serverDeviceId: 'dev-2',
    })
    assert.equal(nav.subjectId, null)
    assert.equal(nav.subjectName, '')
    assert.equal(nav.command, null)

    // 3. Offline reset projection event clears workspace navigation state
    nav.enterWorkspace('subj-c', '线性代数')
    nav.requestDrawer('files')
    publishProjectionChange({ origin: 'reset', resourceTypes: new Set(['SUBJECT']) })
    assert.equal(nav.subjectId, null)
    assert.equal(nav.subjectName, '')
    assert.equal(nav.command, null)
  } finally {
    disposePinia(pinia)
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
  }
})
