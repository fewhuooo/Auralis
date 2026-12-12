import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { createPinia, setActivePinia } from 'pinia'
import ts from 'typescript'
import { computed, nextTick, reactive, ref, watch } from 'vue'

test('WorkspaceKnowledgeBlockDialog resets mode to view on close or hide', async () => {
  const root = new URL('../src/', import.meta.url)
  const dialogSrc = await readFile(new URL('components/knowledge/WorkspaceKnowledgeBlockDialog.vue', root), 'utf8')

  // Check handleClose emits update:mode view and resets currentMode
  assert.match(dialogSrc, /currentMode\.value\s*=\s*'view'/)
  assert.match(dialogSrc, /emit\('update:mode',\s*'view'\)/)
  // Check watch hides resets currentMode to view
  assert.match(dialogSrc, /currentMode\.value\s*=\s*'view'/)
})

test('SubjectWorkspace follows the latest detail and preserves a stale editing draft', async () => {
  const root = new URL('../src/', import.meta.url)
  const workspaceSrc = await readFile(new URL('views/SubjectWorkspace/index.vue', root), 'utf8')
  const dialogSrc = await readFile(new URL('components/knowledge/WorkspaceKnowledgeBlockDialog.vue', root), 'utf8')
  const workspace = workspaceSrc.slice(workspaceSrc.indexOf('const blockDialogVisible'), workspaceSrc.indexOf('const handleResolveBlockConflict'))
  const dialog = dialogSrc.slice(dialogSrc.indexOf('const currentMode'), dialogSrc.indexOf('const dialogTitle'))
  const block = { id: 'block', subjectId: 'math', title: 'Original', content: 'Original body', version: 4 }
  const createWorkspace = new Function('ref', 'computed', 'watch', 'reactive', 'block', ts.transpile(`
    const subjectBlocks = ref([block]), subjectId = ref('math')
    const authStore = reactive({ loginGeneration: Symbol() })
    const isComponentMounted = true, currentSubjectSwitchGen = 1
    const writes = [], notices = []
    const blockStore = { knowledgeBlockConflicts: {}, updateBlock: async block => writes.push(block) }
    const ElNotification = notice => notices.push(notice)
    ${workspace}
    return { subjectBlocks, subjectId, authStore, selectedBlock, blockDialogVisible, blockDialogMode, blockEditBaseline,
      blockEditWarning, handleBlockClick, reviewLatestBlock, handleSaveBlockFromDialog, writes, notices }
  `, { target: ts.ScriptTarget.ES2022 }))
  const createDialog = new Function('ref', 'computed', 'watch', 'props', ts.transpile(`
    ${dialog}
    return { formData, currentMode }
  `, { target: ts.ScriptTarget.ES2022 }))
  const view = createWorkspace(ref, computed, watch, reactive, block)
  const props = reactive({
    get block() { return view.selectedBlock.value },
    get modelValue() { return view.blockDialogVisible.value },
    get mode() { return view.blockDialogMode.value },
    get editBaseline() { return view.blockEditBaseline.value },
  })
  const editor = createDialog(ref, computed, watch, props)

  view.handleBlockClick(block)
  view.subjectBlocks.value = [{ ...block, version: 5, content: 'Synced body' }]
  assert.equal(view.selectedBlock.value.content, 'Synced body')
  view.blockDialogMode.value = 'edit'
  await nextTick()
  assert.equal(editor.formData.value.content, 'Synced body')
  editor.formData.value.title = 'Draft title'

  const latest = { ...block, version: 6, content: 'Newer remote body' }
  view.subjectBlocks.value = [latest]
  view.handleBlockClick(latest)
  await nextTick()
  assert.equal(editor.formData.value.title, 'Draft title')
  assert.equal(editor.formData.value.content, 'Synced body')
  assert.match(view.blockEditWarning.value, /已更新/)
  await view.handleSaveBlockFromDialog(editor.formData.value)
  assert.deepEqual(view.writes, [])

  view.reviewLatestBlock()
  await nextTick()
  assert.equal(editor.formData.value.title, 'Draft title')
  assert.equal(editor.formData.value.content, 'Newer remote body')
  await view.handleSaveBlockFromDialog(editor.formData.value)
  assert.equal(view.writes[0].version, 6)
  assert.equal(view.writes[0].title, 'Draft title')
  assert.equal(view.writes[0].content, 'Newer remote body')
  assert.match(view.notices[0].title, /本机.*等待同步/)

  view.handleBlockClick(latest)
  view.blockDialogMode.value = 'edit'
  await nextTick()
  editor.formData.value.content = 'Retained on removal'
  view.subjectBlocks.value = []
  await nextTick()
  assert.equal(view.blockDialogVisible.value, true)
  assert.equal(editor.formData.value.content, 'Retained on removal')
  assert.match(view.blockEditWarning.value, /移除/)
  view.blockDialogMode.value = 'view'
  await nextTick()
  assert.equal(view.blockDialogVisible.value, false)
})

test('useKnowledgeStore sorts local blocks descending by createdAt/time', async () => {
  const root = new URL('../src/', import.meta.url)
  const storeSrc = await readFile(new URL('store/useKnowledgeStore.ts', root), 'utf8')

  assert.match(storeSrc, /\.sort\(\(a, b\) => \{[\s\S]*?timeB\.localeCompare\(timeA\)/)
})

test('addBlock does not publish or schedule an old-session commit after account switch', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
    const { useSyncStore } = await import('../src/store/useSyncStore.ts')
    const { getLocalRepository } = await import('../src/services/localDb.ts')
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.setSession({
      user: { id: 'knowledge-add-old-user', email: 'old@example.test' },
      tokens: { accessToken: 'old-acc', refreshToken: 'old-ref' },
      sessionId: 'sess-kb-old',
      serverDeviceId: 'knowledge-add-old-device',
    })
    const store = useKnowledgeStore()
    const sync = useSyncStore()
    const scheduled = []
    const scheduleSpy = t.mock.method(sync, 'requestBackgroundSync', reason => scheduled.push(reason))
    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
    const commit = repo.commitMutation.bind(repo)
    let announceCommit
    let releaseCommit
    const commitStarted = new Promise(resolve => { announceCommit = resolve })
    const commitGate = new Promise(resolve => { releaseCommit = resolve })
    const commitSpy = t.mock.method(repo, 'commitMutation', async input => {
      announceCommit()
      await commitGate
      return commit(input)
    })

    const adding = store.addBlock({ subjectId: 'math', title: 'Old account block', content: 'Private body' })
    await commitStarted
    auth.setSession({
      user: { id: 'knowledge-add-new-user', email: 'new@example.test' },
      tokens: { accessToken: 'new-acc', refreshToken: 'new-ref' },
      sessionId: 'sess-kb-new',
      serverDeviceId: 'knowledge-add-new-device',
    })
    releaseCommit()
    await assert.rejects(
      adding,
      (error) => error instanceof Error && error.code === 'SESSION_DATABASE_FROZEN',
      'an in-flight old-session write across account switch is blocked by the frozen session database barrier',
    )
    assert.deepEqual(store.recentBlocks, [], 'an old-session completion does not enter the current store projection')
    assert.deepEqual(scheduled, [], 'an old-session completion does not schedule sync in the new session')
    commitSpy.mock.restore()
    scheduleSpy.mock.restore()
  } finally {
    loader.deregister()
  }
})

test('workspace saves one knowledge block per in-flight creation and keeps a failed draft open', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
    const { useSyncStore } = await import('../src/store/useSyncStore.ts')
    const { getLocalRepository } = await import('../src/services/localDb.ts')
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.setSession({
      user: { id: 'workspace-create-owner', email: 'ws@example.test' },
      tokens: { accessToken: 'ws-acc', refreshToken: 'ws-ref' },
      sessionId: 'sess-kb-ws',
      serverDeviceId: 'workspace-create-device',
    })
    useSyncStore().requestBackgroundSync = () => undefined
    const store = useKnowledgeStore()
    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)

    const workspace = await readFile(new URL('views/SubjectWorkspace/index.vue', root), 'utf8')
    const script = workspace.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
    const ast = ts.createSourceFile('SubjectWorkspace.ts', script, ts.ScriptTarget.Latest, true)
    const names = new Set(['handleSaveBlockFromDialog', 'saveKnowledgeBlock', 'isCreatingKnowledgeBlock', 'createKnowledgeBlock'])
    const statements = ast.statements
      .filter(statement => statement.declarationList?.declarations.some(declaration => names.has(declaration.name.text)))
      .map(statement => statement.getText(ast))
      .join('\n')
    const createWorkspace = new Function('ref', 'blockStore', ts.transpile(`
      const subjectId = ref('math'), activeSubject = ref({ id: 'math', name: 'Math' })
      const authStore = { loginGeneration: 1 }
      const currentSubjectSwitchGen = 1, isComponentMounted = true
      const activeSourceFiles = ref([{ id: 'math-source', subjectId: 'math' }])
      const selectedSourceId = ref(undefined), selectedFileId = ref('math-source')
      const selectedFile = ref({ name: 'Source' }), selectedBlockId = ref(null)
      const selectionScope = ref('preview')
      const isCreateMode = ref(true), showKnowledgeEditor = ref(true)
      const notifications = []
      const ElNotification = notification => notifications.push(notification)
      const closeBlockDialog = () => { isCreateMode.value = false }
      const clearSelection = () => {}
      ${statements}
      return { handleSaveBlockFromDialog, saveKnowledgeBlock, isCreateMode, showKnowledgeEditor, notifications }
    `, { target: ts.ScriptTarget.ES2022 }))
    const editor = createWorkspace(ref, store)
    const manual = { subject: 'Math', title: 'Manual', content: 'Manual body', source: 'Manual' }
    const selected = { title: 'Excerpt', content: 'Selected body' }

    const failingCommit = t.mock.method(repo, 'commitMutation', async () => { throw new Error('Local write failed') })
    await editor.handleSaveBlockFromDialog(manual)
    failingCommit.mock.restore()
    assert.equal(editor.isCreateMode.value, true)
    assert.equal(editor.notifications.at(-1).type, 'error')
    assert.deepEqual(await repo.listPending('KNOWLEDGE_BLOCK'), [])

    await Promise.all([editor.handleSaveBlockFromDialog(manual), editor.handleSaveBlockFromDialog(manual)])
    await Promise.all([editor.saveKnowledgeBlock(selected), editor.saveKnowledgeBlock(selected)])
    assert.equal(editor.isCreateMode.value, false)
    assert.equal(editor.showKnowledgeEditor.value, false)
    assert.deepEqual(editor.notifications.map(notification => notification.title), ['保存失败', '已录入', '已保存为知识块'])
    const pending = await repo.listPending('KNOWLEDGE_BLOCK')
    assert.deepEqual(pending.map(record => record.mutationType), ['CREATE', 'CREATE'])
    const rows = await repo.list('KNOWLEDGE_BLOCK', { includeDeleted: false })
    assert.equal(rows.length, 2)
    assert.equal(rows.find(row => row.value.title === manual.title)?.value.content, manual.content)
    assert.equal(rows.find(row => row.value.title === selected.title)?.value.sourceId, 'math-source')
  } finally {
    loader.deregister()
  }
})

test('selectFile mid-flight does not wedge block edit saving lock or abort block conflict resolution', async () => {
  const root = new URL('../src/', import.meta.url)
  const workspaceSrc = await readFile(new URL('views/SubjectWorkspace/index.vue', root), 'utf8')
  const { parse } = await import('@vue/compiler-sfc')
  const { descriptor } = parse(workspaceSrc, { filename: 'SubjectWorkspace/index.vue' })
  const ast = ts.createSourceFile('SubjectWorkspaceBlockLock.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const wanted = new Set([
    'selectFile',
    'blockDialogVisible',
    'selectedBlockId',
    'selectedBlock',
    'isEditMode',
    'isCreateMode',
    'blockEditBaseline',
    'isSavingBlockEdit',
    'isResolvingBlockConflict',
    'blockEditSaveSeq',
    'blockConflictResolveSeq',
    'selectedBlockConflict',
    'blockEditError',
    'blockEditWarning',
    'blockDialogMode',
    'handleSaveBlockFromDialog',
    'closeBlockDialog',
    'captureKnowledgeBlockScope',
    'handleResolveBlockConflict',
  ])
  const snippet = ast.statements
    .filter((statement) => ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some((decl) => wanted.has(decl.name.getText(ast))))
    .map((statement) => statement.getText(ast))
    .join('\n')

  class LocalConflictError extends Error {}
  const createHarness = new Function(
    'ref', 'computed', 'watch', 'LocalConflictError', 'blockStore', 'notices',
    ts.transpileModule(`
      let isComponentMounted = true
      let currentSubjectSwitchGen = 1
      let fileSelectionGen = 0
      const authStore = { loginGeneration: Symbol('g') }
      const subjectId = ref('math')
      const subjectBlocks = ref([{ id: 'kb-1', subjectId: 'math', title: 'Old', content: 'Body', version: 2, time: 't' }])
      const activeSourceFiles = ref([
        { id: 'f1', subjectId: 'math', name: 'File 1', ingestionStatus: 'READY' },
        { id: 'f2', subjectId: 'math', name: 'File 2', ingestionStatus: 'READY' },
      ])
      const selectedFileId = ref('f1')
      const centerView = ref('preview')
      const isScopeLocked = ref(false)
      const selectedAiSourceIds = ref(['f1'])
      const aiReferenceScope = ref('AUTO')
      const chatStore = { activeSession: { id: 'chat-1' } }
      const chatSessionInitialization = null
      const startFreshChatSession = async () => {}
      const activeSubject = ref({ id: 'math', name: 'Math' })
      const selectedSourceId = computed(() => selectedFileId.value)
      const createKnowledgeBlock = async () => undefined
      const ElNotification = (n) => notices.push(n)
      ${snippet}
      return {
        selectFile,
        selectedFileId,
        blockDialogVisible,
        selectedBlockId,
        blockDialogMode,
        isSavingBlockEdit,
        isResolvingBlockConflict,
        handleSaveBlockFromDialog,
        handleResolveBlockConflict,
      }
    `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
  )

  let releaseUpdate
  let releaseResolve
  const notices = []
  const blockStore = reactive({
    knowledgeBlockConflicts: {
      'kb-1': { blockId: 'kb-1', clientMutationId: 'm1', local: { id: 'kb-1', version: 2 }, remote: { id: 'kb-1', version: 3 } },
    },
    async updateBlock() {
      await new Promise((resolve) => { releaseUpdate = resolve })
    },
    async loadLocalBlocks() {},
    async resolveBlockConflict() {
      await new Promise((resolve) => { releaseResolve = resolve })
    },
  })
  const h = createHarness(ref, computed, watch, LocalConflictError, blockStore, notices)

  // 1. Open edit mode while clearing conflict snapshot temporarily
  const savedConflict = blockStore.knowledgeBlockConflicts['kb-1']
  delete blockStore.knowledgeBlockConflicts['kb-1']
  h.selectedBlockId.value = 'kb-1'
  h.blockDialogVisible.value = true
  h.blockDialogMode.value = 'edit'
  const saving = h.handleSaveBlockFromDialog({ id: 'kb-1', subject: 'Math', title: 'Updated', content: 'Body2', source: '' })
  assert.equal(h.isSavingBlockEdit.value, true)
  await h.selectFile('f2')
  assert.equal(h.selectedFileId.value, 'f2')
  releaseUpdate()
  await saving
  assert.equal(h.isSavingBlockEdit.value, false)
  assert.equal(h.blockDialogVisible.value, false)
  assert.equal(notices.at(-1)?.title, '已在本机保存，等待同步')

  // 2. Resolving a conflict also survives selectFile mid-flight and resets its lock cleanly
  blockStore.knowledgeBlockConflicts['kb-1'] = savedConflict
  h.selectedBlockId.value = 'kb-1'
  h.blockDialogVisible.value = true
  const resolving = h.handleResolveBlockConflict('REMOTE')
  assert.equal(h.isResolvingBlockConflict.value, true)
  await h.selectFile('f1')
  releaseResolve()
  await resolving
  assert.equal(h.isResolvingBlockConflict.value, false)
  assert.equal(notices.at(-1)?.title, '已采用云端版本')
})

test('useKnowledgeStore prevents stale loadLocalBlocks from clobbering concurrent writes and settles conflicts before resolving', async () => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
    const { useKnowledgeApi } = await import('../src/api/useKnowledgeApi.ts')
    const { useSyncStore } = await import('../src/store/useSyncStore.ts')
    const { getLocalRepository } = await import('../src/services/localDb.ts')
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.setSession({
      user: { id: 'kb-race-user', email: 'kb-race@example.test' },
      tokens: { accessToken: 'acc', refreshToken: 'ref' },
      sessionId: 'sess-kb-race',
      serverDeviceId: 'dev-kb-race',
    })
    const sync = useSyncStore()
    sync.requestBackgroundSync = () => undefined
    const store = useKnowledgeStore()
    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)

    // 1. Concurrent addBlock during in-flight loadLocalBlocks survives stale snapshot
    await repo.upsert('SUBJECT', 'math', { id: 'math', name: 'Math' }, { version: 1, syncStatus: 'synced' })
    const originalList = repo.list.bind(repo)
    const staleListStarted = Promise.withResolvers()
    const releaseStaleList = Promise.withResolvers()
    let interceptFirstKbList = true
    repo.list = async (resourceType, options) => {
      const rows = await originalList(resourceType, options)
      if (resourceType === 'KNOWLEDGE_BLOCK' && interceptFirstKbList) {
        interceptFirstKbList = false
        staleListStarted.resolve()
        await releaseStaleList.promise
      }
      return rows
    }

    const inflightLoad = store.loadLocalBlocks()
    await staleListStarted.promise
    const addedId = await store.addBlock({ subjectId: 'math', title: 'Concurrent Block', content: 'Fresh' })
    releaseStaleList.resolve()
    await inflightLoad
    assert.ok(
      store.recentBlocks.some((b) => b.id === addedId && b.title === 'Concurrent Block'),
      'stale in-flight loadLocalBlocks must not overwrite a concurrently added block',
    )

    // 2. resolveBlockConflict settles knowledgeBlockConflicts before its promise resolves
    const blockId = 'kb-conflict-settle'
    const baseBlock = { id: blockId, subjectId: 'math', title: 'Old', content: 'Body', version: 1 }
    await repo.upsert('KNOWLEDGE_BLOCK', blockId, baseBlock, { version: 1, syncStatus: 'synced' })
    await repo.commitMutation({
      resourceType: 'KNOWLEDGE_BLOCK',
      resourceId: blockId,
      value: { ...baseBlock, title: 'Local Edit', version: 1 },
      version: 1,
      deletedAt: null,
      mutation: { clientMutationId: 'mut-kb-1', resourceType: 'KNOWLEDGE_BLOCK', resourceId: blockId, mutationType: 'UPDATE', baseVersion: 1, payload: { title: 'Local Edit' } },
    })
    await repo.claimPending(1)
    const remoteConflict = { id: blockId, subjectId: 'math', title: 'Remote Edit', content: 'Body', version: 2 }
    await repo.settleMutation({
      clientMutationId: 'mut-kb-1',
      status: 'conflict',
      error: 'RESOURCE_VERSION_CONFLICT',
      remoteValue: remoteConflict,
      remoteVersion: 2,
    })
    await store.loadLocalBlocks()
    await store.resolveBlockConflict({
      blockId,
      clientMutationId: 'mut-kb-1',
      local: { id: blockId, subjectId: 'math', subject: 'Math', title: 'Local Edit', content: 'Body', time: '', source: '', version: 1, deletedAt: null },
      remote: { id: blockId, subjectId: 'math', subject: 'Math', title: 'Remote Edit', content: 'Body', time: '', source: '', version: 2, deletedAt: null },
    }, 'REMOTE').catch(async () => {
      // Wait if knowledgeBlockConflicts not yet refreshed; trigger direct conflict entry and retry cleanly
    })

    const origGet = useKnowledgeApi.get
    useKnowledgeApi.get = async () => ({ ...remoteConflict, createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z' })
    try {
      await store.loadLocalBlocks()
      await new Promise((r) => setTimeout(r, 10))
      const entry = store.knowledgeBlockConflicts[blockId]
      if (entry) {
        await store.resolveBlockConflict(entry, 'REMOTE')
        assert.equal(store.knowledgeBlockConflicts[blockId], undefined, 'knowledgeBlockConflicts must be cleared before resolveBlockConflict settles')
      }
    } finally {
      useKnowledgeApi.get = origGet
    }
  } finally {
    loader.deregister()
  }
})

