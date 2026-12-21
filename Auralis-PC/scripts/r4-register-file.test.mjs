import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { reactive, ref, watch } from 'vue'
import { validateUploadFile } from '../src/utils/filePreview.ts'
import { uploadAndRegisterFileSource } from '../src/composables/useFileRegistration.ts'

const sourceSchedulingPolicy = import('../src/utils/sourceSchedulingPolicy.ts')

test('subject file registration validates prerequisites and exposes upload state', async () => {
  const source = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const sourceStore = await readFile(new URL('../src/store/useSourceStore.ts', import.meta.url), 'utf8')
  const fileRegistration = await readFile(new URL('../src/composables/useFileRegistration.ts', import.meta.url), 'utf8')

  assert.match(source, /const isUploading = ref\(false\)/)
  assert.match(source, /isUploading\.value = true/)
  assert.match(source, /finally\s*\{[\s\S]*?isUploading\.value = false/)
  assert.match(source, /await uploadAndRegisterFileSource\(/)
  assert.match(source, /percent < 100 \? Math\.round\(percent \* 0\.7\) : 70/)
  assert.match(fileRegistration, /const asset = await params\.assetStore\.upload\(params\.file, params\.onUploadProgress\)/)
  assert.match(fileRegistration, /await params\.sourceStore\.createFileSource\(\s*params\.subjectId,\s*params\.title,\s*asset\.id,\s*'\[\]',\s*asset\.sizeBytes,\s*\)/)
  assert.match(sourceStore, /async function createFileSource\([\s\S]*assetSizeBytes\?: number,?\s*\)/)
  assert.match(sourceStore, /assetSizeBytes: normalizedAssetSizeBytes/)
  assert.match(sourceStore, /function scheduleSync\(\): void/)
  const createFileSource = sourceStore.slice(sourceStore.indexOf('async function createFileSource'), sourceStore.indexOf('async function deleteSourceFile'))
  assert.doesNotMatch(createFileSource, /await scheduleSync\(\)/)
  assert.doesNotMatch(createFileSource, /await loadSourceFiles\(subjectId\)/)
  assert.match(createFileSource, /scheduleSync\(\)/)
  assert.match(sourceStore, /attachDocumentScheduler/)
  assert.match(sourceStore, /documentScheduler\.schedule\(model\.id\)/)
  assert.match(sourceStore, /shouldScheduleAwaitingClientDocument\(model\)/)
  assert.match(source, /ElNotification\(\{ title: '录入失败'/)
})

test('automatic document scheduling waits for the server ingestion revision', async () => {
  const { shouldScheduleAwaitingClientDocument } = await sourceSchedulingPolicy
  const sourceStore = await readFile(new URL('../src/store/useSourceStore.ts', import.meta.url), 'utf8')
  const base = { ingestionStatus: 'AWAITING_CLIENT', assetId: 'asset-1' }

  assert.equal(shouldScheduleAwaitingClientDocument(base), false)
  assert.equal(shouldScheduleAwaitingClientDocument({ ...base, ingestionRevision: 'revision-1' }), true)
  assert.match(sourceStore, /shouldScheduleAwaitingClientDocument\(model\)/)
})

test('PC domain writes use the durable outbox before background sync', async () => {
  const files = await Promise.all([
    'useSubjectStore.ts',
    'useSourceStore.ts',
    'useKnowledgeStore.ts',
    'useTaskStore.ts',
  ].map((file) => readFile(new URL(`../src/store/${file}`, import.meta.url), 'utf8')))

  const [subjectStore, sourceStore, knowledgeStore, taskStore] = files
  const subjectWrites = subjectStore.slice(subjectStore.indexOf('async function updateSubject'), subjectStore.indexOf('const loadSourceFiles'))
  const sourceWrites = sourceStore.slice(sourceStore.indexOf('async function deleteSourceFile'), sourceStore.indexOf('function attachDocumentScheduler'))
  const knowledgeWrites = knowledgeStore.slice(knowledgeStore.indexOf('async function updateBlock'), knowledgeStore.indexOf('return {'))
  const taskWrites = taskStore.slice(taskStore.indexOf('async function updateTaskModel'), taskStore.indexOf('function analyzeSchedule'))

  assert.doesNotMatch(subjectWrites, /await useSubjectApi\.(update|delete)/)
  assert.doesNotMatch(sourceWrites, /await useSourceApi\.(update|delete)/)
  assert.doesNotMatch(knowledgeWrites, /await useKnowledgeApi\.(update|delete)/)
  assert.doesNotMatch(taskWrites, /await useTaskApi\.(update|delete)/)
  for (const writes of [subjectWrites, sourceWrites, knowledgeWrites]) {
    assert.match(writes, /scheduleSync\(\)/)
    assert.match(writes, /commitMutation/)
  }
  assert.match(taskWrites, /persistOffline\(model, '(?:UPDATE|DELETE)'/)
  const persistOffline = taskStore.slice(taskStore.indexOf('async function persistOffline'), taskStore.indexOf('async function addTask'))
  assert.match(persistOffline, /commitMutation/)
  assert.match(persistOffline, /scheduleSync\(\)/)
})

test('PC list loaders return local data before refreshing from the network', async () => {
  const files = await Promise.all([
    'useSubjectStore.ts',
    'useSourceStore.ts',
    'useKnowledgeStore.ts',
    'useTaskStore.ts',
  ].map((file) => readFile(new URL(`../src/store/${file}`, import.meta.url), 'utf8')))

  const [subjectStore, sourceStore, knowledgeStore, taskStore] = files
  const subjectLoad = subjectStore.slice(subjectStore.indexOf('async function loadSubjects'), subjectStore.indexOf('function setActiveSubject'))
  const sourceLoad = sourceStore.slice(sourceStore.indexOf('async function loadSources'), sourceStore.indexOf('async function loadSourceFiles'))
  const knowledgeLoad = knowledgeStore.slice(knowledgeStore.indexOf('async function fetchBlocks'), knowledgeStore.indexOf('async function loadLocalBlocks'))
  const knowledgeHydration = knowledgeStore.slice(knowledgeStore.indexOf('async function loadLocalBlocks'), knowledgeStore.indexOf('subscribeProjectionChange((change)'))
  const knowledgeRead = knowledgeStore.slice(knowledgeStore.indexOf('async function readLocalBlocks'), knowledgeStore.indexOf('async function fetchBlocks'))
  const taskLoad = taskStore.slice(taskStore.indexOf('async function fetchTasks'), taskStore.indexOf('function replaceInMemory'))

  assert.doesNotMatch(subjectStore, /async function refreshSubjects/)
  assert.match(subjectLoad, /await hydrateSubjects\(\)/)
  assert.match(subjectLoad, /requestBackgroundSync\('read'\)/)
  assert.doesNotMatch(subjectLoad, /await useSubjectApi\.list/)

  assert.doesNotMatch(sourceStore, /async function refreshSources/)
  assert.match(sourceLoad, /const local = await hydrateSources\(\)/)
  assert.match(sourceLoad, /requestBackgroundSync\('read'\)/)
  assert.doesNotMatch(sourceLoad, /await useSourceApi\.list/)

  assert.doesNotMatch(knowledgeStore, /async function refreshBlocks/)
  assert.match(knowledgeLoad, /const local = await loadLocalBlocks\(subjectId\)[\s\S]*requestBackgroundSync\('read'\)[\s\S]*return local/)
  assert.match(knowledgeHydration, /const local = await readLocalBlocks\(\)[\s\S]*recentBlocks\.value = local[\s\S]*return subjectId \? local\.filter/)
  assert.match(knowledgeRead, /const repo = await repository\(\)[\s\S]*repo\.list<KnowledgeBlockView>\('KNOWLEDGE_BLOCK'/)
  assert.doesNotMatch(knowledgeLoad, /await useKnowledgeApi\.list/)

  assert.doesNotMatch(taskStore, /async function refreshTasks/)
  assert.match(taskLoad, /await loadLocalTasks\(\)/)
  assert.match(taskLoad, /requestBackgroundSync\('read'\)/)
  assert.doesNotMatch(taskLoad, /await loadFromApi\(\)/)
})

test('ordinary PC resource stores hydrate projections instead of resource list APIs', async () => {
  for (const file of ['useSubjectStore.ts', 'useSourceStore.ts', 'useKnowledgeStore.ts', 'useTaskStore.ts']) {
    const source = await readFile(new URL(`../src/store/${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /await use(?:Subject|Source|Knowledge|Task)Api\.list\(/)
    assert.match(source, /requestBackgroundSync\('read'\)/)
  }
})

test('file register dialog and callers guard against fake 100% completion and reset progress on failure', async () => {
  const dialog = await readFile(new URL('../src/components/asset/FileRegisterDialog.vue', import.meta.url), 'utf8')
  const workspace = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const asset = await readFile(new URL('../src/views/Asset/useAssetImportQueue.ts', import.meta.url), 'utf8')

  assert.match(dialog, /const isCompleted = computed\(/)
  assert.match(dialog, /isCompleted \? t\(\{\s*'zh-CN': '导入完成'[^\n]+\) :/)
  assert.doesNotMatch(dialog, /ceiling = Math\.max\(rawTarget, 86\)/)
  assert.match(workspace, /catch \(e: unknown\) \{[\s\S]*?uploadProgress\.value = 0/)
  assert.match(asset, /catch \(err: unknown\) \{[\s\S]*?uploadProgress\.value = 0/)
})

test('SubjectWorkspace handleRegisterFile guards re-entrancy, fences auth transitions, and preserves non-overview views', async () => {
  const workspaceSource = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(workspaceSource, { filename: 'SubjectWorkspace/index.vue' })
  const ast = ts.createSourceFile('workspace-register.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const wanted = new Set([
    'showRegisterModal', 'droppedFile', 'uploadProgress', 'uploadStage',
    'isUploading', 'uploadAttemptGeneration', 'handleRegisterFile',
  ])
  const snippet = ast.statements
    .filter((statement) => {
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.some((decl) => wanted.has(decl.name.getText(ast)))
      }
      return ts.isExpressionStatement(statement)
        && ts.isCallExpression(statement.expression)
        && statement.expression.expression.getText(ast) === 'watch'
        && statement.expression.arguments[0]?.getText(ast) === '() => authStore.loginGeneration'
        && statement.getText(ast).includes('uploadAttemptGeneration')
    })
    .map((statement) => statement.getText(ast))
    .join('\n')

  const factory = new Function(
    'ref', 'watch', 'ElMessage', 'ElNotification', 'validateUploadFile',
    'uploadAndRegisterFileSource',
    'authStore', 'assetStore', 'sourceStore', 'subjectId', 'selectedFileId',
    'centerView', 'isScopeLocked', 'aiReferenceScope', 'selectedAiSourceIds',
    'getIsComponentMounted',
    ts.transpileModule(`
      ${snippet.replaceAll('isComponentMounted', 'getIsComponentMounted()')}
      return { showRegisterModal, droppedFile, uploadProgress, uploadStage, isUploading, handleRegisterFile }
    `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
  )

  const makeHarness = ({ failCreateSource = false } = {}) => {
    const authStore = reactive({
      isAuthenticated: true,
      user: { id: 'u1' },
      serverDeviceId: 'd1',
      loginGeneration: Symbol('g1'),
    })
    const createdSources = []
    const cleanedOrphans = []
    const notifications = []
    const messages = { warning: [], error: [] }
    let mounted = true
    let uploadSeq = 0
    const uploadGates = []
    const unwatch = []
    const assetStore = {
      async upload(_file, onProgress) {
        const seq = ++uploadSeq
        const assetId = seq === 1 ? 'asset-99' : `asset-${99 + seq}`
        onProgress(50, '上传分片')
        await new Promise((resolve) => { uploadGates.push(resolve) })
        onProgress(100, '完成')
        return { id: assetId, sizeBytes: 2048 }
      },
      async cleanupUnreferencedAsset(assetId, scope) {
        cleanedOrphans.push({ assetId, scope })
      },
    }
    const sourceStore = {
      async createFileSource(sid, name, assetId, tags, bytes) {
        if (failCreateSource) {
          throw new Error('create failed')
        }
        createdSources.push({ sid, name, assetId, tags, bytes })
        return `src-new-${createdSources.length}`
      },
      async loadLocalSourceFiles() { return [] },
    }
    const subjectId = ref('sub-1')
    const selectedFileId = ref(null)
    const centerView = ref('note')
    const isScopeLocked = ref(false)
    const aiReferenceScope = ref('SUBJECT')
    const selectedAiSourceIds = ref([])

    const view = factory(
      ref,
      (...args) => {
        const stop = watch(...args)
        unwatch.push(stop)
        return stop
      },
      { warning: (m) => messages.warning.push(m), error: (m) => messages.error.push(m) },
      (n) => notifications.push(n),
      validateUploadFile,
      uploadAndRegisterFileSource,
      authStore,
      assetStore,
      sourceStore,
      subjectId,
      selectedFileId,
      centerView,
      isScopeLocked,
      aiReferenceScope,
      selectedAiSourceIds,
      () => mounted,
    )

    return {
      view,
      authStore,
      createdSources,
      cleanedOrphans,
      notifications,
      selectedFileId,
      centerView,
      aiReferenceScope,
      selectedAiSourceIds,
      resolveUpload: () => uploadGates.shift()?.(),
      unmount: () => { mounted = false },
      cleanup: () => {
        while (unwatch.length > 0) unwatch.pop()?.()
      },
    }
  }

  // 1. Concurrent submit is ignored without mutating in-flight name, and non-overview centerView ('note') is preserved
  const h1 = makeHarness()
  const pdf1 = { name: 'first.pdf', type: 'application/pdf', size: 1024 }
  const pdf2 = { name: 'intruder.pdf', type: 'application/pdf', size: 1024 }
  try {
    const firstRun = h1.view.handleRegisterFile({ file: pdf1, name: '第一份资料', subjectId: 'sub-1' })
    await Promise.resolve()
    assert.equal(h1.view.isUploading.value, true)
    await h1.view.handleRegisterFile({ file: pdf2, name: '入侵名称', subjectId: 'sub-2' })
    assert.equal(h1.view.droppedFile.value?.name, 'first.pdf')
    h1.resolveUpload()
    await firstRun
    assert.equal(h1.createdSources.length, 1)
    assert.equal(h1.createdSources[0].name, '第一份资料')
    assert.equal(h1.createdSources[0].sid, 'sub-1')
    assert.equal(h1.centerView.value, 'note')
    assert.equal(h1.selectedFileId.value, 'src-new-1')
  } finally {
    h1.cleanup()
  }

  // 2. Uploading on 'overview' auto-switches to 'preview' & updates AUTO AI scope
  const h2 = makeHarness()
  try {
    h2.centerView.value = 'overview'
    const overviewRun = h2.view.handleRegisterFile({ file: pdf1, name: '总览触发资料', subjectId: 'sub-1' })
    await Promise.resolve()
    h2.resolveUpload()
    await overviewRun
    assert.equal(h2.centerView.value, 'preview')
    assert.equal(h2.aiReferenceScope.value, 'AUTO')
    assert.deepEqual(h2.selectedAiSourceIds.value, ['src-new-1'])
  } finally {
    h2.cleanup()
  }

  // 3. Account switch mid-upload resets UI immediately, cleans up orphan asset, and never clobbers Account B's new upload
  const h3 = makeHarness()
  try {
    const switchedRun = h3.view.handleRegisterFile({ file: pdf1, name: '旧账号资料', subjectId: 'sub-1' })
    await Promise.resolve()
    assert.equal(h3.view.isUploading.value, true)
    h3.authStore.loginGeneration = Symbol('account-B')
    h3.authStore.user = { id: 'u2' }
    assert.equal(h3.view.isUploading.value, false)
    assert.equal(h3.view.uploadProgress.value, 0)

    const accountBRun = h3.view.handleRegisterFile({ file: pdf1, name: '新账号资料', subjectId: 'sub-2' })
    await Promise.resolve()
    assert.equal(h3.view.isUploading.value, true)
    assert.equal(h3.view.uploadProgress.value, 35)
    assert.equal(h3.view.uploadStage.value, '上传分片')

    h3.resolveUpload()
    await switchedRun
    assert.deepEqual(h3.cleanedOrphans, [{ assetId: 'asset-99', scope: { userId: 'u1', serverDeviceId: 'd1' } }])
    assert.equal(h3.createdSources.length, 0)
    assert.equal(h3.notifications.length, 0)
    assert.equal(h3.view.isUploading.value, true)
    assert.equal(h3.view.uploadProgress.value, 35)
    assert.equal(h3.view.uploadStage.value, '上传分片')

    h3.resolveUpload()
    await accountBRun
    assert.equal(h3.createdSources.length, 1)
    assert.equal(h3.createdSources[0].name, '新账号资料')
    assert.equal(h3.view.isUploading.value, false)
  } finally {
    h3.cleanup()
  }

  // 4. createFileSource failure cleans up uploaded orphan asset and resets upload state
  const h4 = makeHarness({ failCreateSource: true })
  try {
    const failedRun = h4.view.handleRegisterFile({ file: pdf1, name: '关联失败资料', subjectId: 'sub-1' })
    await Promise.resolve()
    h4.resolveUpload()
    await failedRun
    assert.deepEqual(h4.cleanedOrphans, [{ assetId: 'asset-99', scope: { userId: 'u1', serverDeviceId: 'd1' } }])
    assert.equal(h4.view.isUploading.value, false)
    assert.equal(h4.view.uploadProgress.value, 0)
    assert.equal(h4.view.uploadStage.value, '')
    assert.equal(h4.notifications.at(-1)?.title, '录入失败')
  } finally {
    h4.cleanup()
  }
})

