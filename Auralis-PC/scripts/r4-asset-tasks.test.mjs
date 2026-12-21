import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import ts from 'typescript'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

const srcRoot = new URL('../src/', import.meta.url)

function registerTsHooks() {
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) {
        return nextResolve(new URL(withExtension.slice(2), srcRoot).href, context)
      }
      if (specifier.startsWith('.') && context.parentURL?.startsWith(srcRoot.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
}

test('useSourceStore.updateSourceFile handles synced updates, local drafts, deleted subjects, and deleteSourceFile', async () => {
  const loader = registerTsHooks()
  let cleanupSync = () => {}
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
    const { useSourceStore } = await import('../src/store/useSourceStore.ts')
    const { useSyncStore } = await import('../src/store/useSyncStore.ts')
    const { getLocalRepository, getLocalAssetRepository } = await import('../src/services/localDb.ts')
    const { withLocalAssetLifecycleLock } = await import('../src/services/localAssetLifecycleLock.ts')

    setActivePinia(createPinia())
    const syncStore = useSyncStore()
    const originalRequestBackgroundSync = syncStore.requestBackgroundSync
    syncStore.requestBackgroundSync = () => {}
    const auth = useAuthStore()
    cleanupSync = () => {
      syncStore.requestBackgroundSync = originalRequestBackgroundSync
      auth.clearSession()
    }
    auth.setSession({
      user: { id: 'asset-source-user', username: 'asset-tester' },
      tokens: { accessToken: 'access-token', refreshToken: 'refresh-token' },
      sessionId: 'asset-session',
      serverDeviceId: 'asset-source-device',
    })

    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
    const assetRepo = await getLocalAssetRepository(auth.user.id, auth.serverDeviceId)
    const subjectStore = useSubjectStore()
    const sourceStore = useSourceStore()

    await repo.upsert('SUBJECT', 'sub-math', {
      id: 'sub-math',
      name: '高等数学',
      icon: 'math',
      description: '',
      version: 1,
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SUBJECT', 'sub-cs', {
      id: 'sub-cs',
      name: '数据结构',
      icon: 'code',
      description: '',
      version: 1,
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SUBJECT', 'sub-deleted', {
      id: 'sub-deleted',
      name: '已删除学科',
      icon: 'book',
      description: '',
      version: 1,
    }, { version: 1, syncStatus: 'synced' })
    await repo.tombstone('SUBJECT', 'sub-deleted', {
      version: 2,
      deletedAt: '2026-11-20T00:00:00.000Z',
      syncStatus: 'synced',
    })

    await repo.upsert('ASSET', 'asset-synced', {
      id: 'asset-synced',
      originalFilename: 'ch1.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      sha256: 'b'.repeat(64),
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SOURCE', 'src-synced', {
      id: 'src-synced',
      subjectId: 'sub-math',
      type: 'FILE',
      title: '微积分第一章.pdf',
      assetId: 'asset-synced',
      outline: '[]',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-1',
      version: 3,
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z',
    }, { version: 3, syncStatus: 'synced' })

    await subjectStore.loadSubjects()
    await sourceStore.loadSources()

    // 1. Synced update (rename + move subject) enqueues SOURCE/UPDATE with baseVersion
    const updatedSynced = await sourceStore.updateSourceFile('src-synced', {
      title: '数据结构导论.pdf',
      subjectId: 'sub-cs',
    })
    assert.equal(updatedSynced.name, '数据结构导论.pdf')
    assert.equal(updatedSynced.subjectId, 'sub-cs')
    assert.equal(sourceStore.sources.find(s => s.id === 'src-synced')?.name, '数据结构导论.pdf')
    assert.equal(sourceStore.sources.find(s => s.id === 'src-synced')?.subjectId, 'sub-cs')

    const pendingAfterSynced = await repo.listPending('SOURCE')
    assert.equal(pendingAfterSynced.length, 1)
    assert.equal(pendingAfterSynced[0].mutationType, 'UPDATE')
    assert.equal(pendingAfterSynced[0].resourceId, 'src-synced')
    assert.equal(pendingAfterSynced[0].payload.baseVersion, 3)
    assert.equal(pendingAfterSynced[0].payload.title, '数据结构导论.pdf')
    assert.equal(pendingAfterSynced[0].payload.subjectId, 'sub-cs')

    // 2. Deleted target subject is rejected cleanly without mutation
    await assert.rejects(
      sourceStore.updateSourceFile('src-synced', { subjectId: 'sub-deleted' }),
      /RESOURCE_DELETED/,
    )
    assert.equal(sourceStore.sources.find(s => s.id === 'src-synced')?.subjectId, 'sub-cs')

    // 3. Draft source update updates source draft & projection without creating premature SOURCE/UPDATE outbox entry
    await assetRepo.createAssetFile({
      localAssetId: 'asset-draft',
      originalName: 'draft.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 512,
      sha256: 'a'.repeat(64),
      state: 'READY_LOCAL',
    })
    await assetRepo.createSourceDraft({
      localSourceId: 'src-draft',
      localAssetId: 'asset-draft',
      subjectId: 'sub-math',
      title: '草稿原名.pdf',
      localContentRevision: 'local-rev-1',
      state: 'DRAFT',
    })
    await repo.upsert('SOURCE', 'src-draft', {
      id: 'src-draft',
      subjectId: 'sub-math',
      type: 'FILE',
      title: '草稿原名.pdf',
      assetId: 'asset-draft',
      outline: '[]',
      ingestionStatus: 'AWAITING_CLIENT',
      version: 0,
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-20T09:00:00.000Z',
    }, { version: 0, syncStatus: 'pending' })
    await sourceStore.loadSources()

    const updatedDraft = await sourceStore.updateSourceFile('src-draft', {
      title: '草稿新名.pdf',
      subjectId: 'sub-cs',
    })
    assert.equal(updatedDraft.name, '草稿新名.pdf')
    assert.equal(updatedDraft.subjectId, 'sub-cs')
    const draftAfter = await assetRepo.getSourceDraft('src-draft')
    assert.equal(draftAfter?.title, '草稿新名.pdf')
    assert.equal(draftAfter?.subjectId, 'sub-cs')
    const pendingAfterDraft = await repo.listPending('SOURCE')
    assert.equal(pendingAfterDraft.some(item => item.resourceId === 'src-draft'), false)

    // 4. deleteSourceFile removes synced source from active list and writes DELETE outbox entry
    await sourceStore.deleteSourceFile('src-synced')
    assert.equal(sourceStore.sources.some(s => s.id === 'src-synced' && !s.deletedAt), false)
    const pendingAfterDelete = await repo.listPending('SOURCE')
    assert.equal(
      pendingAfterDelete.some(item => item.resourceId === 'src-synced' && item.mutationType === 'DELETE'),
      true,
    )

    // 5. deleteSourceFile on a local-only draft serializes under withLocalAssetLifecycleLock without deadlock
    const trace = []
    let gateDraftRead = true
    let releaseDraftRead
    const origGetSourceDraft = assetRepo.getSourceDraft.bind(assetRepo)
    assetRepo.getSourceDraft = async (sourceId) => {
      trace.push(`read-draft:${sourceId}`)
      if (gateDraftRead && sourceId === 'src-draft') {
        gateDraftRead = false
        await new Promise((resolve) => { releaseDraftRead = resolve })
      }
      return origGetSourceDraft(sourceId)
    }
    const deleteDraftPromise = sourceStore.deleteSourceFile('src-draft').then(() => {
      trace.push('delete-done')
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const concurrentLockPromise = withLocalAssetLifecycleLock(auth.user.id, auth.serverDeviceId, async () => {
      trace.push('concurrent-lock')
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(trace, ['read-draft:src-draft'])
    releaseDraftRead?.()
    await Promise.all([deleteDraftPromise, concurrentLockPromise])
    assert.ok(
      trace.lastIndexOf('read-draft:src-draft') >= 1
      && trace.indexOf('concurrent-lock') > trace.lastIndexOf('read-draft:src-draft'),
      `expected both draft reads before concurrent lock, got ${JSON.stringify(trace)}`,
    )
    assert.ok(trace.includes('delete-done'))
    assert.equal((await origGetSourceDraft('src-draft'))?.state, 'DELETED')
    const tombstoneRow = await repo.read('SOURCE', 'src-draft')
    assert.ok(tombstoneRow?.deletedAt)
  } finally {
    cleanupSync()
    loader.deregister()
  }
})

test('Asset desktop file manager drives selection, preview reactivity, status badges, and 1/N sequential import queue', async () => {
  const loader = registerTsHooks()
  const scope = effectScope()
  try {
    const { validateUploadFile, getFileExtension, SUPPORTED_UPLOAD_EXTENSIONS } = await import('../src/utils/filePreview.ts')
    const { sourcePhaseLabel } = await import('../src/utils/documentProcessingStatus.ts')
    const { isSafeExternalHttpUrl } = await import('../src/utils/externalLink.ts')
    const { renderMarkdown } = await import('../src/utils/markdown.ts')
    const { dedupeActiveSubjectSources } = await import('../src/utils/statsMetrics.ts')
    const {
      isValidRegistrationTitle,
      sanitizeRegistrationTitle,
      uploadAndRegisterFileSource,
    } = await import('../src/composables/useFileRegistration.ts')
    const { subscribeProjectionChange, publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
    const { t, locale } = await import('../src/i18n.ts')

    const assetIndexUrl = new URL('../src/views/Asset/index.vue', import.meta.url)
    const assetDir = dirname(fileURLToPath(assetIndexUrl))
    const assetSource = await readFile(assetIndexUrl, 'utf8')
    const assetSidebarSource = await readFile(new URL('../src/views/Asset/components/AssetSidebar.vue', import.meta.url), 'utf8')
    const assetProcessingDrawerSource = await readFile(new URL('../src/views/Asset/components/AssetProcessingDrawer.vue', import.meta.url), 'utf8')
    assert.doesNotMatch(assetSource, /KnowledgeGraph/)
    assert.doesNotMatch(assetSource, /useTaskStore/)
    assert.doesNotMatch(assetSource, /useKnowledgeStore/)
    assert.match(assetSource, /AssetProcessingDrawer/)
    assert.match(assetProcessingDrawerSource, /DocumentProcessingCenter/)

    const { content: compiledScript } = compileScript(parse(assetSource).descriptor, { id: 'asset-explorer-test' })
    const { outputText: compiledOutput } = ts.transpileModule(compiledScript, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })

    const notifications = []
    const createdCalls = []
    const routePushes = []
    let docRefreshCalls = 0
    let sourceLoadCalls = 0
    const exportClicks = []
    const exportCreatedUrls = []
    const exportRevokedUrls = []
    const exportTimers = []
    const exportClearedTimers = []
    const authMock = reactive({ loginGeneration: 1, user: { id: 'u1' }, serverDeviceId: 'd1' })
    let openModalFlag = false
    let externalOverlayFlag = false
    const cleanedUnreferencedAssets = []
    const assetMock = {
      upload: async (file, onProgress) => {
        onProgress?.(50, '上传中')
        onProgress?.(100, '完成')
        return { id: `asset-${file.name}`, sizeBytes: file.size || 100 }
      },
      cleanupUnreferencedAsset: async (id, scope) => {
        cleanedUnreferencedAssets.push({ id, scope })
        return true
      },
      resolveLocalFile: async () => null,
      downloadAssetInfo: async () => ({ url: '', originalName: '' }),
      resolveSourceInput: async (assetId, options) => {
        const local = await assetMock.resolveLocalFile(assetId, options)
        if (local) return local
        const download = await assetMock.downloadAssetInfo(assetId)
        const safeUrl = isSafeExternalHttpUrl(download.url)
        if (!safeUrl) throw new Error('ASSET_UNSAFE_DOWNLOAD_URL')
        const response = await currentFetch(safeUrl, { signal: options?.signal })
        if (!response.ok) throw new Error(`ASSET_DOWNLOAD_FAILED_${response.status}`)
        const blob = await response.blob()
        return {
          file: new File([blob], download.originalName, { type: blob.type || 'application/octet-stream' }),
          cleanup: () => undefined,
        }
      },
    }
    const mockFetch = async () => ({ ok: true, blob: async () => new Blob(['cloud-data']) })
    let timerSeq = 1
    const mockWindow = {
      setTimeout(fn, delay) {
        const id = timerSeq++
        exportTimers.push({ id, fn, delay })
        return id
      },
      clearTimeout(id) {
        exportClearedTimers.push(id)
      },
      addEventListener() {},
      removeEventListener() {},
    }
    const mockDocument = {
      body: { appendChild: () => {} },
      createElement(tag) {
        assert.equal(tag, 'a')
        const anchor = {
          href: '',
          download: '',
          rel: '',
          click() {
            exportClicks.push({ href: anchor.href, download: anchor.download, rel: anchor.rel })
          },
          remove() {},
        }
        return anchor
      },
    }
    const mockUrl = {
      createObjectURL() {
        const url = `blob:asset-export-${exportCreatedUrls.length + 1}`
        exportCreatedUrls.push(url)
        return url
      },
      revokeObjectURL(url) {
        exportRevokedUrls.push(url)
      },
    }
    const mockSubjects = ref([
      { id: 'sub-empty', name: '1_空学科', icon: 'book', description: '' },
      { id: 'sub-1', name: '高等数学', icon: 'math', description: '' },
      { id: 'sub-2', name: '操作系统', icon: 'computer', description: '' },
    ])
    const mockSources = ref([
      {
        id: 'file-ready',
        subjectId: 'sub-1',
        type: 'FILE',
        name: '高数上册',
        fileType: 'pdf',
        assetId: 'a-1',
        fileSize: 1024,
        ingestionRevision: 'rev-cur',
        version: 1,
        createdAt: '2026-11-20T08:00:00.000Z',
        updatedAt: '2026-11-20T08:00:00.000Z',
        deletedAt: null,
        ingestionStatus: 'READY',
      },
      {
        id: 'file-pending',
        subjectId: 'sub-1',
        type: 'FILE',
        name: '高数习题',
        fileType: 'pdf',
        assetId: 'a-2',
        fileSize: 2048,
        version: 1,
        createdAt: '2026-11-20T09:00:00.000Z',
        updatedAt: '2026-11-20T09:00:00.000Z',
        deletedAt: null,
        ingestionStatus: 'PARSING',
      },
      {
        id: 'file-failed',
        subjectId: 'sub-2',
        type: 'FILE',
        name: '实验指导',
        fileType: 'docx',
        assetId: 'a-3',
        fileSize: 3072,
        version: 1,
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-20T10:00:00.000Z',
        deletedAt: null,
        ingestionStatus: 'FAILED',
      },
    ])
    const mockNotes = ref([
      {
        id: 'note-ai-sub1',
        subjectId: 'sub-1',
        noteKind: 'SUBJECT_AI',
        title: '高等数学 · 总览笔记',
        contentMarkdown: '# 总览\n\n$E=mc^2$',
        version: 1,
        createdAt: '2026-11-20T07:00:00.000Z',
        updatedAt: '2026-11-20T09:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'note-std-sub1',
        subjectId: 'sub-1',
        noteKind: 'STANDALONE',
        title: '期中错题整理',
        contentMarkdown: '## 第一题\n\n注意边界值',
        version: 1,
        createdAt: '2026-11-20T07:30:00.000Z',
        updatedAt: '2026-11-20T08:30:00.000Z',
        deletedAt: null,
      },
    ])
    const mockDocJobs = ref([])
    const mockPausedDraftSourceIds = ref([])
    const resumeCalls = []
    const resumePausedDraftCalls = []
    const docRetryCalls = []
    const dotCalls = []
    const retryCalls = []
    let nextPausedDraftResult = { status: 'STARTED' }
    let nextDocRetryResult = { status: 'STARTED' }
    const mountedHooks = []
    const unmountedHooks = []

    const noteStoreMock = {
      notes: mockNotes.value,
      loadLocalNotes: async () => mockNotes.value,
      updateNote: async (id, patch) => {
        const target = mockNotes.value.find(item => item.id === id)
        if (!target) return null
        if (patch.subjectId !== undefined) {
          if (target.noteKind !== 'STANDALONE') throw new Error('NOTE_SUBJECT_MOVE_UNSUPPORTED')
          target.subjectId = patch.subjectId
        }
        if (patch.title !== undefined) target.title = patch.title
        return target
      },
      deleteNote: async (id) => {
        const idx = mockNotes.value.findIndex(item => item.id === id)
        if (idx >= 0) mockNotes.value.splice(idx, 1)
        return true
      },
    }

    const sourceStoreMock = {
      sources: mockSources.value,
      loadSources: async () => {
        sourceLoadCalls += 1
        return mockSources.value
      },
      createFileSource: async (subjectId, name, assetId, _outline, assetSizeBytes) => {
        const nextItem = {
          id: `created-${createdCalls.length + 1}`,
          subjectId,
          type: 'FILE',
          name,
          fileType: 'pdf',
          assetId,
          fileSize: assetSizeBytes ?? 0,
          version: 1,
          createdAt: '2026-11-21T00:00:00.000Z',
          updatedAt: '2026-11-21T00:00:00.000Z',
          deletedAt: null,
          ingestionStatus: 'PENDING',
        }
        createdCalls.push(nextItem)
        mockSources.value.push(nextItem)
        return nextItem.id
      },
      updateSourceFile: async (id, patch) => {
        const target = mockSources.value.find(item => item.id === id)
        if (!target) throw new Error('not found')
        if (patch.title) target.name = patch.title
        if (patch.subjectId) target.subjectId = patch.subjectId
        return target
      },
      deleteSourceFile: async (id) => {
        const idx = mockSources.value.findIndex(item => item.id === id)
        if (idx >= 0) mockSources.value.splice(idx, 1)
      },
      resumeDocumentProcessing: async (id) => { resumeCalls.push(id) },
      retrySourceProcessing: async (id) => { retryCalls.push(id) },
    }

    let currentFetch = mockFetch
    const modules = {
      vue: {
        computed,
        defineComponent: (comp) => comp,
        nextTick,
        onMounted: fn => mountedHooks.push(fn),
        onUnmounted: fn => unmountedHooks.push(fn),
        reactive,
        ref,
        watch,
      },
      'vue-router': {
        useRouter: () => ({ push: target => routePushes.push(target) }),
      },
      'element-plus': {
        ElNotification: note => notifications.push(note),
      },
      '@/i18n': { t, locale },
      '@/components/modal/modalManager': {
        hasOpenModals: () => openModalFlag,
        hasVisibleExternalOverlay: () => externalOverlayFlag,
      },
      '@/store/useAuthStore': {
        useAuthStore: () => authMock,
      },
      '@/store/useSubjectStore': {
        useSubjectStore: () => ({ get subjects() { return mockSubjects.value }, loadSubjects: async () => mockSubjects.value }),
      },
      '@/store/useSourceStore': {
        useSourceStore: () => sourceStoreMock,
      },
      '@/store/useNoteStore': {
        useNoteStore: () => noteStoreMock,
      },
      '@/store/useAssetStore': {
        useAssetStore: () => assetMock,
      },
      '@/store/useDocumentProcessingStore': {
        useDocumentProcessingStore: () => ({
          get jobs() { return mockDocJobs.value },
          get pausedDraftSourceIds() { return mockPausedDraftSourceIds.value },
          localOcrProgressBySource: {},
          refresh: async () => {
            docRefreshCalls += 1
          },
          resumePausedDraft: async (id) => {
            resumePausedDraftCalls.push(id)
            return nextPausedDraftResult
          },
          retry: async (jobId) => {
            docRetryCalls.push(jobId)
            return nextDocRetryResult
          },
          setProcessingDotActive: (key, active, serverActive) => {
            dotCalls.push({ key, active, serverActive })
          },
        }),
      },
      '@/services/localProjectionEvents': { subscribeProjectionChange },
      '@/utils/documentProcessingStatus': { sourcePhaseLabel },
      '@/utils/filePreview': { getFileExtension, SUPPORTED_UPLOAD_EXTENSIONS, validateUploadFile },
      '@/utils/markdown': { renderMarkdown },
      '@/utils/statsMetrics': { dedupeActiveSubjectSources },
      '@/utils/subjectIcon': { getSubjectIconComponent: () => 'IconMock' },
      '@/composables/useFileRegistration': {
        isValidRegistrationTitle,
        sanitizeRegistrationTitle,
        uploadAndRegisterFileSource,
      },
    }

    const sandboxBase = {
      Error,
      File,
      Blob,
      Symbol,
      Set,
      Map,
      Promise,
      Date,
      Math,
      Number,
      Boolean,
      String,
      Array,
      JSON,
      Object,
      TextEncoder,
      window: mockWindow,
      document: mockDocument,
      URL: mockUrl,
      fetch: (...args) => currentFetch(...args),
      setTimeout: mockWindow.setTimeout,
      clearTimeout: mockWindow.clearTimeout,
      console,
    }
    const localModuleCache = new Map()
    const loadLocalModule = (baseDir, specifier) => {
      const candidate = resolve(baseDir, specifier)
      const filePath = candidate.endsWith('.ts') ? candidate : `${candidate}.ts`
      if (localModuleCache.has(filePath)) return localModuleCache.get(filePath)
      const source = readFileSync(filePath, 'utf8')
      const transpiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText
      const modExports = {}
      localModuleCache.set(filePath, modExports)
      runInNewContext(transpiled, {
        ...sandboxBase,
        exports: modExports,
        require: (name) => {
          if (name.startsWith('./') || name.startsWith('../')) {
            if (name.endsWith('.vue') || name.endsWith('.css')) return {}
            return loadLocalModule(dirname(filePath), name)
          }
          return modules[name] ?? {}
        },
      })
      return modExports
    }

    const formatters = loadLocalModule(assetDir, './assetFormatters')
    const setupResult = scope.run(() => {
      const exports = {}
      runInNewContext(compiledOutput, {
        ...sandboxBase,
        exports,
        require: (name) => {
          if (name.startsWith('./') || name.startsWith('../')) {
            if (name.endsWith('.vue') || name.endsWith('.css')) return {}
            return loadLocalModule(assetDir, name)
          }
          return modules[name] ?? {}
        },
      })
      return exports.default.setup({}, { expose() {}, emit: assert.fail })
    })
    const plain = (value) => JSON.parse(JSON.stringify(value))
    const ctrl = { ...formatters, ...setupResult }

    // Root shows only folders when search is empty, puts recently updated folders first, includes notes in folder meta, and surfaces files + notes on search or folder entry
    assert.deepEqual(plain(ctrl.displayedItems.value), [])
    assert.deepEqual(plain(ctrl.visibleSubjectFolders.value.map(s => s.id)), ['sub-2', 'sub-1', 'sub-empty'])
    assert.equal(ctrl.formatFolderMeta('sub-1'), '2 个文件 · 2 篇笔记')
    assert.equal(ctrl.formatFolderMeta('sub-2'), '1 个文件')
    assert.equal(ctrl.formatFolderMeta('sub-empty'), '0 项')

    ctrl.searchQuery.value = '高数'
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), ['file:file-pending', 'file:file-ready'])
    ctrl.searchQuery.value = '错题'
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), ['note:note-std-sub1'])
    ctrl.searchQuery.value = 'do'
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), ['file:file-failed'])
    ctrl.searchQuery.value = 'ma'
    assert.deepEqual(plain(ctrl.displayedItems.value), [])
    ctrl.searchQuery.value = 'md'
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), ['note:note-ai-sub1', 'note:note-std-sub1'])
    ctrl.searchQuery.value = '笔记'
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), ['note:note-ai-sub1', 'note:note-std-sub1'])
    ctrl.searchQuery.value = ''

    ctrl.enterSubjectFolder('sub-1')
    assert.deepEqual(plain(ctrl.displayedItems.value.map(i => i.key)), [
      'note:note-ai-sub1',
      'file:file-pending',
      'note:note-std-sub1',
      'file:file-ready',
    ])
    ctrl.navigateToAll()

    // Custom sort dropdown updates sortField & closes menu
    ctrl.showSortMenu.value = true
    ctrl.selectSortField('name')
    assert.equal(ctrl.sortField.value, 'name')
    assert.equal(ctrl.showSortMenu.value, false)

    // Ingestion badges ignore finished READY jobs, stale revisions, and missing ingestionStatus, while surfacing FAILED_LOCAL
    mockDocJobs.value = [
      { jobId: 'j-ready', sourceId: 'file-ready', phase: 'READY', ingestionRevision: 'rev-cur' },
      { jobId: 'j-stale', sourceId: 'file-ready', phase: 'PARSING', ingestionRevision: 'rev-old' },
    ]
    assert.equal(ctrl.getIngestionStateKind(mockSources.value[0]), null)
    assert.equal(ctrl.getIngestionStateKind({ id: 'file-nostatus', subjectId: 'sub-1', type: 'FILE', name: 'legacy', fileType: 'pdf' }), null)
    assert.equal(ctrl.getIngestionStateKind(mockSources.value[1]), 'processing')
    assert.equal(ctrl.getIngestionStateKind(mockSources.value[2]), 'failed')
    assert.deepEqual(plain(ctrl.queueStats.value), { active: 1, failed: 1, total: 2 })

    // READY sources ignore stale non-READY local jobs (A-F6), while non-READY sources surface FAILED_LOCAL
    mockDocJobs.value = [
      { jobId: 'j-fail-ready', sourceId: 'file-ready', phase: 'FAILED_LOCAL', ingestionRevision: 'rev-cur' },
      { jobId: 'j-fail-pending', sourceId: 'file-pending', phase: 'FAILED_LOCAL' },
    ]
    assert.equal(ctrl.getIngestionStateKind(mockSources.value[0]), null)
    assert.equal(ctrl.getIngestionStateKind(mockSources.value[1]), 'failed')
    mockDocJobs.value = []

    // + 导入 opens FileRegisterDialog directly and validates unsupported selections inside handleRegisterSubmit
    ctrl.openImportDialog('sub-2')
    assert.equal(ctrl.showRegisterModal.value, true)
    assert.equal(ctrl.activeImportFile.value, null)
    assert.equal(ctrl.importDefaultSubjectId.value, 'sub-2')
    await ctrl.handleRegisterSubmit({ file: { name: 'bad.xlsx', size: 10 }, name: 'bad.xlsx', subjectId: 'sub-2' })
    assert.equal(ctrl.uploadProgress.value, 0)
    assert.equal(notifications.at(-1).title, '导入失败')
    ctrl.showRegisterModal.value = false

    // Single click selects without opening preview; double-click opens preview drawer
    ctrl.handleItemClick({ ctrlKey: false, metaKey: false, shiftKey: false }, ctrl.wrapFileItem(mockSources.value[0]))
    assert.deepEqual(plain(ctrl.selectedItemKeys.value), ['file:file-ready'])
    assert.equal(ctrl.previewFile.value, null)

    ctrl.openFilePreview(mockSources.value[0])
    assert.equal(ctrl.previewFile.value?.name, '高数上册')

    // Reactive rename & move reflect on previewSource/previewFile immediately
    await ctrl.runCtxRename({ kind: 'file', id: 'file-ready', title: '高数上册' })
    ctrl.renameDraft.value = '高等数学精讲'
    await ctrl.submitRename()
    assert.equal(ctrl.previewFile.value?.name, '高等数学精讲')

    await ctrl.moveItemsToSubject(['file:file-ready'], 'sub-2')
    assert.equal(ctrl.previewSource.value?.subjectId, 'sub-2')

    // Deleting previewed file automatically closes preview drawer
    ctrl.runCtxRequestDelete([ctrl.wrapFileItem(mockSources.value[0])])
    await ctrl.confirmDeleteItems()
    await nextTick()
    assert.equal(ctrl.previewFile.value, null)

    // MD note: double-click previews rendered HTML, workspace button deep-links noteId, rename/move/export/delete work
    ctrl.openItemPreview(ctrl.wrapNoteItem(mockNotes.value[1]))
    assert.equal(ctrl.previewFile.value, null)
    assert.equal(ctrl.previewNote.value?.title, '期中错题整理')
    assert.match(ctrl.renderedPreviewNoteHtml.value, /注意边界值/)

    ctrl.openNoteInWorkspace(ctrl.previewNote.value)
    assert.deepEqual(plain(routePushes.at(-1)), { path: '/subject/sub-1', query: { noteId: 'note-std-sub1' } })

    await ctrl.runCtxRename({ kind: 'note', id: 'note-std-sub1', title: '期中错题整理' })
    ctrl.renameDraft.value = '期末重点公式'
    await ctrl.submitRename()
    assert.equal(ctrl.previewNote.value?.title, '期末重点公式')

    await ctrl.moveItemsToSubject(['note:note-std-sub1', 'note:note-ai-sub1'], 'sub-2')
    assert.equal(ctrl.previewNote.value?.subjectId, 'sub-2')
    assert.equal(mockNotes.value.find(n => n.id === 'note-ai-sub1')?.subjectId, 'sub-1')

    await ctrl.runCtxExportItems([ctrl.wrapNoteItem(ctrl.previewNote.value)])
    assert.equal(exportClicks.at(-1).download, '期末重点公式.md')

    ctrl.runCtxRequestDelete([ctrl.wrapNoteItem(ctrl.previewNote.value)])
    await ctrl.confirmDeleteItems()
    await nextTick()
    assert.equal(ctrl.previewNote.value, null)

    // Sequential 1 / 2 -> 2 / 2 import queue
    const file1 = { name: 'lecture1.pdf', size: 1200, type: 'application/pdf' }
    const file2 = { name: 'slides2.pptx', size: 2400, type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
    await ctrl.enqueueImportFiles([file1, file2], 'sub-2')

    assert.equal(ctrl.showRegisterModal.value, true)
    assert.equal(ctrl.importDefaultSubjectId.value, 'sub-2')
    assert.equal(ctrl.registerDialogTitle.value, '导入文件 (1 / 2)')
    assert.equal(ctrl.registerDialogSubmitText.value, '确认并继续下一个')
    assert.equal(ctrl.activeImportFile.value.name, 'lecture1.pdf')

    await ctrl.handleRegisterSubmit({ file: file1, name: '第一讲讲义', subjectId: 'sub-2' })
    assert.equal(createdCalls.length, 1)
    assert.equal(ctrl.showRegisterModal.value, true)
    assert.equal(ctrl.registerDialogTitle.value, '导入文件 (2 / 2)')
    assert.equal(ctrl.registerDialogSubmitText.value, '确认导入')
    assert.equal(ctrl.activeImportFile.value.name, 'slides2.pptx')

    await ctrl.handleRegisterSubmit({ file: file2, name: '第二讲课件', subjectId: 'sub-1' })
    assert.equal(createdCalls.length, 2)
    assert.equal(ctrl.showRegisterModal.value, false)
    assert.equal(ctrl.activeImportFile.value, null)

    // Scroll listener ignores scroll inside context menu submenu, closes outside
    const insideNode = { id: 'submenu-scroller' }
    const outsideNode = { id: 'grid-scroller' }
    ctrl.contextMenuRef.value = { contains: node => node === insideNode }
    ctrl.contextMenu.value = { kind: 'file', x: 10, y: 10, file: mockSources.value[0] }
    ctrl.handleWindowScroll({ target: insideNode })
    assert.ok(ctrl.contextMenu.value, 'scrolling inside contextMenu must keep menu open')
    ctrl.handleWindowScroll({ target: outsideNode })
    assert.equal(ctrl.contextMenu.value, null)

    // Export falls back to cloud download, isolates failures, defers blob revoke, and enforces loginGeneration fence
    const cleanedAssets = []
    assetMock.resolveLocalFile = async (assetId) => {
      if (assetId === 'a-error') throw new Error('LOCAL_ASSET_HASH_MISMATCH')
      if (assetId === 'a-cloud' || assetId === 'a-unsafe') return null
      return {
        file: new File(['local'], 'local.pdf', { type: 'application/pdf' }),
        cleanup: () => cleanedAssets.push(assetId),
      }
    }
    assetMock.downloadAssetInfo = async (assetId) => {
      if (assetId === 'a-unsafe') return { url: 'javascript:alert(1)', originalName: 'bad.pdf' }
      return { url: 'https://cdn.example.com/cloud.pdf?sig=1', originalName: 'cloud-original.pdf' }
    }
    const fetchedUrls = []
    currentFetch = async (url) => {
      fetchedUrls.push(url)
      return { ok: true, blob: async () => new Blob(['cloud-bytes']) }
    }

    await ctrl.runCtxExportItems([
      ctrl.wrapFileItem({ id: 's-err', subjectId: 'sub-1', type: 'FILE', name: '损坏文件', fileType: 'pdf', assetId: 'a-error' }),
      ctrl.wrapFileItem({ id: 's-unsafe', subjectId: 'sub-1', type: 'FILE', name: '非法链接', fileType: 'pdf', assetId: 'a-unsafe' }),
      ctrl.wrapFileItem({ id: 's-cloud', subjectId: 'sub-1', type: 'FILE', name: '云端讲义', fileType: 'pdf', assetId: 'a-cloud' }),
    ])

    assert.deepEqual(fetchedUrls, ['https://cdn.example.com/cloud.pdf?sig=1'])
    assert.equal(exportClicks.at(-1).download, '云端讲义.pdf')
    assert.equal(notifications.at(-1).title, '部分项目导出失败')
    const revokesBeforeTimeout = exportRevokedUrls.length
    exportTimers.forEach(t => t.fn())
    assert.equal(exportRevokedUrls.includes(exportClicks.at(-1).href), true)
    assert.ok(exportRevokedUrls.length > revokesBeforeTimeout)

    // Mid-export account switch fences further downloads and cleans resolved handle
    const clicksBeforeStale = exportClicks.length
    assetMock.resolveLocalFile = async (assetId) => {
      authMock.loginGeneration = 2
      return {
        file: new File(['stale'], 'stale.pdf', { type: 'application/pdf' }),
        cleanup: () => cleanedAssets.push(`stale:${assetId}`),
      }
    }
    await ctrl.runCtxExportItems([
      ctrl.wrapFileItem({ id: 's-stale', subjectId: 'sub-1', type: 'FILE', name: '切号前文件', fileType: 'pdf', assetId: 'a-stale' }),
    ])
    assert.equal(exportClicks.length, clicksBeforeStale)
    assert.equal(cleanedAssets.includes('stale:a-stale'), true)

    // Bottom-left slide-up queue drawer toggles cleanly without altering activeNav or previewTarget, and closes on outside click or Escape
    ctrl.enterSubjectFolder('sub-1')
    ctrl.openItemPreview(ctrl.wrapFileItem(mockSources.value[0]))
    ctrl.showSortMenu.value = true
    ctrl.contextMenu.value = { kind: 'file', x: 10, y: 10, file: mockSources.value[0] }

    ctrl.toggleQueueDrawer()
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    assert.deepEqual(plain(ctrl.activeNav.value), { kind: 'subject', subjectId: 'sub-1' })
    assert.ok(ctrl.previewTarget.value, 'opening queue drawer must preserve active preview drawer')
    assert.equal(ctrl.showSortMenu.value, false)
    assert.equal(ctrl.contextMenu.value, null)

    const insideDrawerNode = { id: 'queue-drawer-item' }
    const triggerNode = { id: 'queue-trigger-btn' }
    const outsideDrawerNode = { id: 'grid-canvas' }
    ctrl.queueDrawerRef.value = { contains: node => node === insideDrawerNode }
    ctrl.queueTriggerRef.value = { contains: node => node === triggerNode }

    ctrl.handleWindowPointerDown({ target: insideDrawerNode })
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.handleWindowPointerDown({ target: triggerNode })
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.handleWindowPointerDown({ target: outsideDrawerNode })
    assert.equal(ctrl.isQueueDrawerOpen.value, false)

    ctrl.toggleQueueDrawer()
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.handleWindowKeydown({ key: 'Escape', isComposing: true })
    assert.equal(ctrl.isQueueDrawerOpen.value, true, 'IME composing Escape must not close queue drawer')
    ctrl.handleWindowKeydown({ key: 'Escape', keyCode: 229 })
    assert.equal(ctrl.isQueueDrawerOpen.value, true, 'IME keyCode 229 Escape must not close queue drawer')
    ctrl.handleWindowKeydown({ key: 'Escape' })
    assert.equal(ctrl.isQueueDrawerOpen.value, false)
    assert.ok(ctrl.previewTarget.value, 'Escape closes queue drawer first without closing preview underneath')

    ctrl.toggleQueueDrawer()
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    const docRefreshBefore = docRefreshCalls
    const sourceLoadBefore = sourceLoadCalls
    await ctrl.refreshQueueDrawer()
    assert.equal(docRefreshCalls, docRefreshBefore + 1)
    assert.equal(sourceLoadCalls, sourceLoadBefore + 1)
    assert.equal(ctrl.isRefreshingQueue.value, false)
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.toggleQueueDrawer()
    assert.equal(ctrl.isQueueDrawerOpen.value, false)

    ctrl.toggleQueueDrawer()
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.navigateToAll()
    assert.equal(ctrl.isQueueDrawerOpen.value, false)

    // Canonical label, orphan subject exclusion, alias source dedup, and 3-way queue parity
    assert.match(assetSidebarSource, /<span class="nav-label">\{\{ t\(\{ 'zh-CN': '全部资料'/)
    const cleanSourcesCountBefore = ctrl.activeSources.value.length
    const cleanNotesCountBefore = ctrl.activeNotes.value.length
    mockSources.value.push(
      {
        id: 'file-orphan-sub',
        subjectId: 'sub-deleted-orphan',
        type: 'FILE',
        name: '已删学科文件',
        fileType: 'pdf',
        ingestionStatus: 'FAILED',
        deletedAt: null,
      },
      {
        id: 'file-dup-srv-alias',
        subjectId: 'sub-2',
        type: 'FILE',
        name: '重复别名文件',
        fileType: 'pdf',
        ingestionStatus: 'READY',
        serverSourceId: 'file-pending',
        deletedAt: null,
      },
      {
        id: 'file-ready-draft-stale',
        subjectId: 'sub-2',
        type: 'FILE',
        name: '已就绪文件',
        fileType: 'pdf',
        ingestionStatus: 'READY',
        ingestionRevision: 'rev-new',
        deletedAt: null,
      },
      {
        id: 'file-awaiting-active',
        subjectId: 'sub-2',
        type: 'FILE',
        name: '待本地解析',
        fileType: 'pdf',
        ingestionStatus: 'AWAITING_CLIENT',
        ingestionRevision: 'rev-await',
        deletedAt: null,
      },
      {
        id: 'file-paused-active',
        subjectId: 'sub-2',
        type: 'FILE',
        name: '暂停草稿',
        fileType: 'pdf',
        ingestionStatus: 'AWAITING_CLIENT',
        deletedAt: null,
      },
    )
    mockNotes.value.push({
      id: 'note-orphan-sub',
      subjectId: 'sub-deleted-orphan',
      noteKind: 'STANDALONE',
      title: '孤儿笔记',
      contentMarkdown: '# Orphan',
      deletedAt: null,
    })
    assert.equal(ctrl.activeSources.value.length, cleanSourcesCountBefore + 3)
    assert.equal(ctrl.activeNotes.value.length, cleanNotesCountBefore)
    assert.equal(ctrl.totalItemCount.value, ctrl.activeSources.value.length + ctrl.activeNotes.value.length)
    assert.equal(ctrl.activeSources.value.some((item) => item.id === 'file-orphan-sub'), false)
    assert.equal(ctrl.activeSources.value.some((item) => item.id === 'file-dup-srv-alias'), false)

    const readyStaleFile = mockSources.value.find((item) => item.id === 'file-ready-draft-stale')
    const awaitingActiveFile = mockSources.value.find((item) => item.id === 'file-awaiting-active')
    const pausedActiveFile = mockSources.value.find((item) => item.id === 'file-paused-active')
    const failedFile = mockSources.value.find((item) => item.id === 'file-failed')
    mockPausedDraftSourceIds.value = ['file-ready-draft-stale', 'file-paused-active', 'file-orphan-sub']
    assert.equal(ctrl.getIngestionStateKind(readyStaleFile), null)
    assert.equal(ctrl.getIngestionStateKind(pausedActiveFile), 'processing')
    assert.equal(ctrl.canReparseFile(readyStaleFile), false)
    assert.equal(ctrl.canReparseFile(awaitingActiveFile), true)
    assert.equal(ctrl.canReparseFile(pausedActiveFile), true)
    assert.equal(ctrl.canReparseFile(failedFile), true)

    // READY files cannot be re-ingested (A-B1 Option B); AWAITING_CLIENT routes to resumeDocumentProcessing (A-F5); FAILED routes to retrySourceProcessing
    await ctrl.runCtxReparse(readyStaleFile)
    assert.deepEqual(retryCalls, [])
    await ctrl.runCtxReparse(pausedActiveFile)
    await ctrl.runCtxReparse(awaitingActiveFile)
    await ctrl.runCtxReparse(failedFile)
    assert.deepEqual(resumePausedDraftCalls, ['file-paused-active'])
    assert.deepEqual(resumeCalls, ['file-awaiting-active'])
    assert.deepEqual(retryCalls, ['file-failed'])
    assert.equal(notifications.at(-1).type, 'success')

    nextPausedDraftResult = { status: 'PAUSED_NETWORK' }
    await ctrl.runCtxReparse(pausedActiveFile)
    assert.equal(notifications.at(-1).type, 'warning')
    nextPausedDraftResult = { status: 'STARTED' }

    // READY sources ignore stale FAILED_LOCAL & SERVER_INDEXING jobs (A-F6), while non-READY sources surface them and retry via docStore.retry
    mockDocJobs.value = [
      { jobId: 'j-ready-fail', sourceId: 'file-ready-draft-stale', phase: 'FAILED_LOCAL', ingestionRevision: 'rev-new' },
      { jobId: 'j-awaiting-fail', sourceId: 'file-awaiting-active', phase: 'FAILED_LOCAL', ingestionRevision: 'rev-await' },
    ]
    assert.equal(ctrl.getIngestionStateKind(readyStaleFile), null)
    assert.equal(ctrl.getIngestionStateKind(awaitingActiveFile), 'failed')
    await ctrl.runCtxReparse(readyStaleFile)
    assert.deepEqual(docRetryCalls, [])
    await ctrl.runCtxReparse(awaitingActiveFile)
    assert.deepEqual(docRetryCalls, ['j-awaiting-fail'])
    assert.equal(notifications.at(-1).type, 'success')

    nextDocRetryResult = { status: 'FAILED_LOCAL' }
    await ctrl.runCtxReparse(awaitingActiveFile)
    assert.equal(notifications.at(-1).type, 'error')
    nextDocRetryResult = { status: 'STARTED' }

    mockDocJobs.value = [
      { jobId: 'j-server-fail', sourceId: 'file-awaiting-active', phase: 'FAILED_SERVER', ingestionRevision: 'rev-await' },
    ]
    await ctrl.runCtxReparse(awaitingActiveFile)
    assert.deepEqual(docRetryCalls, ['j-awaiting-fail', 'j-awaiting-fail', 'j-server-fail'])
    assert.equal(notifications.at(-1).type, 'success')

    // Dot polling activates on active local/server jobs for non-READY sources and ignores READY sources (A-F6)
    const savedStatuses = mockSources.value.map((item) => [item, item.ingestionStatus])
    for (const item of mockSources.value) item.ingestionStatus = 'READY'
    mockDocJobs.value = [{ jobId: 'j-srv-ready', sourceId: 'file-ready-draft-stale', phase: 'SERVER_INDEXING', ingestionRevision: 'rev-new' }]
    await nextTick()
    assert.equal(dotCalls.at(-1)?.active, false)

    awaitingActiveFile.ingestionStatus = 'AWAITING_CLIENT'
    mockDocJobs.value = [{ jobId: 'j-srv-await', sourceId: 'file-awaiting-active', phase: 'SERVER_INDEXING', ingestionRevision: 'rev-await' }]
    await nextTick()
    assert.equal(dotCalls.at(-1)?.active, true)
    assert.equal(dotCalls.at(-1)?.serverActive, true)
    for (const [item, prevStatus] of savedStatuses) item.ingestionStatus = prevStatus
    mockDocJobs.value = []
    mockPausedDraftSourceIds.value = []

    // Failed createFileSource cleans up the uploaded orphan asset (A-F4)
    const origCreateFileSource = sourceStoreMock.createFileSource
    sourceStoreMock.createFileSource = async () => { throw new Error('SOURCE_CREATE_FAILED') }
    await ctrl.handleRegisterSubmit({ file: { name: 'orphan.pdf', size: 120 }, name: 'orphan.pdf', subjectId: 'sub-2' })
    assert.equal(cleanedUnreferencedAssets.some((entry) => entry.id === 'asset-orphan.pdf'), true)
    assert.equal(ctrl.uploadProgress.value, 0)
    assert.equal(ctrl.isUploading.value, false)
    sourceStoreMock.createFileSource = origCreateFileSource

    // Concurrent drop/import is rejected while uploading, and loginGeneration resets transient locks/flags (A-F7)
    ctrl.isUploading.value = true
    ctrl.showRegisterModal.value = false
    ctrl.importQueue.value = []
    ctrl.openImportDialog('sub-1')
    await ctrl.enqueueImportFiles([file1], 'sub-1')
    await ctrl.handleStageDrop({ dataTransfer: { files: [file1] } })
    await ctrl.handleDropOnSubject({ dataTransfer: { files: [file1] } }, 'sub-1')
    assert.equal(ctrl.showRegisterModal.value, false)
    assert.deepEqual(plain(ctrl.importQueue.value), [])

    ctrl.isRenaming.value = true
    ctrl.isDeleting.value = true
    ctrl.isRefreshingQueue.value = true
    ctrl.reparsingSourceIds.value = new Set(['file-failed'])
    authMock.loginGeneration = 99
    assert.equal(ctrl.isUploading.value, false)
    assert.equal(ctrl.isRenaming.value, false)
    assert.equal(ctrl.isDeleting.value, false)
    assert.equal(ctrl.isRefreshingQueue.value, false)
    assert.equal(ctrl.reparsingSourceIds.value.size, 0)

    // Export filenames sanitize forbidden path/Windows filename characters (A-F8)
    assert.equal(
      ctrl.buildDownloadFilename({ id: 'x', name: 'Unit 1: Intro/Plan*?', fileType: 'pdf' }, 'fallback.pdf'),
      'Unit 1_ Intro_Plan__.pdf',
    )

    // Mount hooks enable origin=reset cleanup & deleted-subject activeNav fallback
    for (const hook of mountedHooks) await hook()
    ctrl.enterSubjectFolder('sub-1')
    ctrl.showRegisterModal.value = true
    assert.deepEqual(plain(ctrl.activeNav.value), { kind: 'subject', subjectId: 'sub-1' })

    mockSubjects.value = mockSubjects.value.filter((subject) => subject.id !== 'sub-1')
    await nextTick()
    assert.deepEqual(plain(ctrl.activeNav.value), { kind: 'all' })

    ctrl.enterSubjectFolder('sub-2')
    publishProjectionChange({ origin: 'reset', resourceTypes: new Set(['SOURCE']) })
    assert.deepEqual(plain(ctrl.activeNav.value), { kind: 'all' })
    assert.equal(ctrl.showRegisterModal.value, false)

    // Verify modal guards block Escape & Ctrl+A, external drag highlights folder, partial delete prunes deleted items, and active export survives unmount until 60s timer
    ctrl.toggleQueueDrawer()
    openModalFlag = true
    ctrl.handleWindowKeydown({ key: 'Escape' })
    assert.equal(ctrl.isQueueDrawerOpen.value, true)
    ctrl.handleWindowKeydown({ key: 'a', ctrlKey: true, preventDefault: () => {} })
    assert.deepEqual(plain(ctrl.selectedItemKeys.value), [])
    openModalFlag = false
    ctrl.toggleQueueDrawer()

    const dragEvent = { dataTransfer: { types: ['Files'], dropEffect: '' } }
    ctrl.handleSubjectDragOver(dragEvent, 'sub-2')
    assert.equal(dragEvent.dataTransfer.dropEffect, 'copy')
    assert.equal(ctrl.dragOverSubjectId.value, 'sub-2')

    const partialItem1 = ctrl.wrapNoteItem({
      id: 'partial-note-1',
      subjectId: 'sub-2',
      noteKind: 'STANDALONE',
      title: 'Note 1',
      contentMarkdown: 'body',
      version: 1,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
      deletedAt: null,
    })
    const partialItem2 = ctrl.wrapFileItem({
      id: 'partial-file-2',
      subjectId: 'sub-2',
      type: 'FILE',
      name: 'Fail File',
      fileType: 'pdf',
      assetId: 'a-fail',
      fileSize: 100,
      version: 1,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
      deletedAt: null,
      ingestionStatus: 'READY',
    })
    mockNotes.value.push(partialItem1.note)
    mockSources.value.push(partialItem2.file)
    const origDeleteSourceFile = sourceStoreMock.deleteSourceFile
    sourceStoreMock.deleteSourceFile = async () => { throw new Error('DELETE_FAILED') }
    ctrl.selectedItemKeys.value = [partialItem1.key, partialItem2.key]
    ctrl.runCtxRequestDelete([partialItem1, partialItem2])
    await ctrl.confirmDeleteItems()
    sourceStoreMock.deleteSourceFile = origDeleteSourceFile
    assert.deepEqual(plain(ctrl.selectedItemKeys.value), [partialItem2.key])
    assert.equal(ctrl.isDeleting.value, false)

    // Re-trigger export before unmount and ensure unmount preserves active export URL until 60s timer
    const exportTimersBeforeUnmount = exportTimers.length
    await ctrl.runCtxExportItems([ctrl.wrapNoteItem({
      id: 'keep-export-note',
      subjectId: 'sub-2',
      noteKind: 'STANDALONE',
      title: 'Keep Export',
      contentMarkdown: '# Hi',
      version: 1,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
      deletedAt: null,
    })])
    assert.equal(exportTimers.length, exportTimersBeforeUnmount + 1)
    assert.equal(exportTimers.at(-1).delay, 60_000)
    const revokesAtUnmount = exportRevokedUrls.length
    for (const hook of unmountedHooks) hook()
    assert.equal(exportRevokedUrls.length, revokesAtUnmount)
    exportTimers.at(-1).fn()
    assert.equal(exportRevokedUrls.length, revokesAtUnmount + 1)
    assert.equal(dotCalls.at(-1)?.active, false)
  } finally {
    scope.stop()
    loader.deregister()
  }
})

test('useAssetStore.upload rolls back native asset and skips enqueueSyncJob & repo.upsert when reset epoch or auth changes mid-import (A14)', async () => {
  const loader = registerTsHooks()
  const { getLocalAssetRepository, getLocalRepository, localDb } = await import('../src/services/localDb.ts')
  const { LocalAssetRepository } = await import('../src/services/localAssetRepository.ts')
  const { createLocalRepository } = await import('../src/services/localRepository.ts')
  const { LocalAssetService } = await import('../src/services/localAssetService.ts')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useAssetStore } = await import('../src/store/useAssetStore.ts')
  const { bumpLocalAssetResetEpoch } = await import('../src/services/localAssetLifecycleLock.ts')
  const originalImportAsset = LocalAssetService.prototype.importAsset
  const originalRollback = LocalAssetService.prototype.rollbackImportedAssetUnlocked
  const rolledBackIds = []

  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.setSession({
    user: { id: 'asset-fence-user', username: 'asset-fence' },
    tokens: { accessToken: 'access-f', refreshToken: 'refresh-f' },
    sessionId: 'sess-f',
    serverDeviceId: 'asset-fence-device',
  })

  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  try {
    const localAssetRepo = await getLocalAssetRepository(auth.user.id, auth.serverDeviceId)
    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            if (cmd === 'import_local_asset_bytes') {
              assert.ok(args instanceof Uint8Array)
              const view = new DataView(args.buffer, args.byteOffset, args.byteLength)
              const headerLength = view.getUint32(0, false)
              const header = JSON.parse(new TextDecoder('utf-8').decode(args.subarray(4, 4 + headerLength)))
              return {
                localAssetId: header.localAssetId,
                safeExtension: header.safeExtension,
                sizeBytes: header.expectedSize,
                sha256: header.expectedSha256,
                absolutePath: `C:/AppData/assets/${header.userScope}/${header.deviceId}/${header.localAssetId}/content.${header.safeExtension}`,
              }
            }
            if (cmd === 'delete_local_asset') {
              return undefined
            }
            throw new Error(`Unexpected Tauri invoke in test: ${cmd}`)
          },
        },
      },
    })
    const assetStore = useAssetStore()

    // Case 1: Reset epoch bumps while importAsset is running -> rollback imported asset, zero sync job, zero ASSET projection
    LocalAssetService.prototype.importAsset = async function (input) {
      const handle = await originalImportAsset.call(this, input)
      bumpLocalAssetResetEpoch(auth.user.id, auth.serverDeviceId)
      return handle
    }
    LocalAssetService.prototype.rollbackImportedAssetUnlocked = async function (id) {
      rolledBackIds.push(id)
      return originalRollback.call(this, id)
    }

    const fileA = new File(['reset fence bytes'], 'reset-fence.pdf', { type: 'application/pdf' })
    await assert.rejects(() => assetStore.upload(fileA), /ASSET_IDENTITY_CHANGED/)
    assert.equal(rolledBackIds.length, 1)
    assert.equal(await localAssetRepo.getAssetFile(rolledBackIds[0]), null)
    assert.equal((await localAssetRepo.listAssetFiles()).length, 0)
    assert.equal(await repo.read('ASSET', rolledBackIds[0]), null)
    assert.deepEqual(assetStore.assets, [])

    // Case 2: Auth logout/switch mid-import -> same clean rollback & zero orphan ASSET
    LocalAssetService.prototype.importAsset = async function (input) {
      const handle = await originalImportAsset.call(this, input)
      auth.clearSession()
      return handle
    }

    const fileB = new File(['auth fence bytes'], 'auth-fence.pdf', { type: 'application/pdf' })
    await assert.rejects(() => assetStore.upload(fileB), /ASSET_IDENTITY_CHANGED/)
    assert.equal(rolledBackIds.length, 2)
    const sql = await localDb.init()
    const postLogoutAssetRepo = new LocalAssetRepository('asset-fence-user', 'asset-fence-device', {
      sql,
      schemaReady: Promise.resolve(),
    })
    const postLogoutRepo = createLocalRepository('asset-fence-user', 'asset-fence-device', {
      sql,
      schemaReady: Promise.resolve(),
    })
    assert.equal(await postLogoutAssetRepo.getAssetFile(rolledBackIds[1]), null)
    assert.equal(await postLogoutRepo.read('ASSET', rolledBackIds[1]), null)
  } finally {
    LocalAssetService.prototype.importAsset = originalImportAsset
    LocalAssetService.prototype.rollbackImportedAssetUnlocked = originalRollback
    if (originalWindowDescriptor) Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
    else delete globalThis.window
    auth.clearSession()
    loader.deregister()
  }
})

test('useSourceStore.loadLocalSourceFiles re-reads SQLite instead of committing stale rows after concurrent deleteSourceFile', async () => {
  const loader = registerTsHooks()
  let cleanup = () => {}
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const { useSourceStore } = await import('../src/store/useSourceStore.ts')
    const { useSyncStore } = await import('../src/store/useSyncStore.ts')
    const { getLocalRepository } = await import('../src/services/localDb.ts')

    setActivePinia(createPinia())
    const syncStore = useSyncStore()
    const originalRequestBackgroundSync = syncStore.requestBackgroundSync
    syncStore.requestBackgroundSync = () => {}

    const auth = useAuthStore()
    auth.setSession({
      user: { id: 'source-reload-fence-user', username: 'reload-fence' },
      tokens: { accessToken: 'access-token', refreshToken: 'refresh-token' },
      sessionId: 'reload-fence-session',
      serverDeviceId: 'source-reload-fence-device',
    })

    const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
    const originalList = repo.list
    cleanup = () => {
      repo.list = originalList
      syncStore.requestBackgroundSync = originalRequestBackgroundSync
      auth.clearSession()
    }

    await repo.upsert('SUBJECT', 'sub-math', {
      id: 'sub-math',
      name: '高等数学',
      icon: 'math',
      description: '',
      version: 1,
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SOURCE', 'src-keep', {
      id: 'src-keep',
      subjectId: 'sub-math',
      type: 'FILE',
      title: '保留资料.pdf',
      assetId: 'asset-keep',
      outline: '[]',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-keep',
      version: 1,
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z',
    }, { version: 1, syncStatus: 'synced' })
    await repo.upsert('SOURCE', 'src-delete-race', {
      id: 'src-delete-race',
      subjectId: 'sub-math',
      type: 'FILE',
      title: '并发删除资料.pdf',
      assetId: 'asset-delete-race',
      outline: '[]',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-del',
      version: 1,
      createdAt: '2026-11-20T09:00:00.000Z',
      updatedAt: '2026-11-20T09:00:00.000Z',
    }, { version: 1, syncStatus: 'synced' })

    const sourceStore = useSourceStore()
    await sourceStore.loadLocalSourceFiles('sub-math')
    assert.deepEqual(
      sourceStore.activeSourceFiles.map((item) => item.id).sort(),
      ['src-delete-race', 'src-keep'],
    )

    let sourceListCalls = 0
    let triggerConcurrentDelete = true
    repo.list = async function (type, options) {
      if (type === 'SOURCE' && options?.includeDeleted === false) {
        sourceListCalls += 1
      }
      const rows = await originalList.call(this, type, options)
      if (triggerConcurrentDelete && type === 'SOURCE' && options?.includeDeleted === false) {
        triggerConcurrentDelete = false
        await sourceStore.deleteSourceFile('src-delete-race')
      }
      return rows
    }

    const loaded = await sourceStore.loadLocalSourceFiles('sub-math')
    assert.equal(sourceListCalls, 2)
    assert.deepEqual(loaded.map((item) => item.id), ['src-keep'])
    assert.deepEqual(sourceStore.activeSourceFiles.map((item) => item.id), ['src-keep'])
    assert.equal(sourceStore.sources.some((item) => item.id === 'src-delete-race'), false)
  } finally {
    cleanup()
    loader.deregister()
  }
})
