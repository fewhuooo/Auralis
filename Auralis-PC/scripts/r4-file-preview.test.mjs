import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { parse } from '@vue/compiler-sfc'
import {
  SUPPORTED_UPLOAD_EXTENSIONS,
  canPreviewFile,
  getPreviewSourceIdentity,
  resolveFileCapability,
  validateUploadFile,
} from '../src/utils/filePreview.ts'
import { isSafeExternalHttpUrl } from '../src/utils/externalLink.ts'
import { PreviewRequestGate } from '../src/components/preview/PreviewRequestGate.ts'
import { setLocale, t } from '../src/i18n.ts'

test('rejects Excel before upload intent', () => {
  assert.throws(
    () => validateUploadFile({
      name: 'grades.xlsx',
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 10,
    }),
    /Excel/,
  )
})

test('maps DOCX to the File Viewer office renderer', () => {
  assert.deepEqual(resolveFileCapability({ name: 'lesson.docx', type: '' }), {
    allowedForUpload: true,
    kind: 'office',
    renderer: 'file-viewer',
    extension: 'docx',
  })
})

test('accepts every parser-supported document format for upload', () => {
  for (const name of ['lesson.pdf', 'lesson.doc', 'lesson.docx', 'slides.ppt', 'slides.pptx']) {
    const capability = validateUploadFile({ name, type: '', size: 10 })
    assert.equal(capability.allowedForUpload, true, `${name} must be uploadable`)
  }
})

test('maps direct preview formats to the shared renderer', () => {
  for (const [name, kind] of [
    ['lesson.pdf', 'pdf'],
    ['diagram.png', 'image'],
    ['notes.md', 'text'],
    ['records.csv', 'csv'],
  ]) {
    const capability = resolveFileCapability({ name, type: '' })
    assert.equal(capability.allowedForUpload, name.endsWith('.pdf'))
    assert.equal(capability.kind, kind)
    assert.equal(capability.renderer, 'file-viewer')
  }
})

test('rejects preview-only image and text formats before creating an upload intent', () => {
  for (const name of ['diagram.png', 'notes.md', 'records.csv']) {
    assert.throws(
      () => validateUploadFile({ name, type: '', size: 10 }),
      /仅支持上传 PDF、DOC、DOCX、PPT、PPTX/,
    )
  }
})

test('FilePreview can render preview-only image, text, and CSV sources', () => {
  for (const [name, type] of [
    ['diagram.png', 'image/png'],
    ['notes.md', 'text/markdown'],
    ['records.csv', 'text/csv'],
  ]) {
    assert.equal(canPreviewFile({ name, type }), true)
  }
})

test('preview source identity ignores a display title while tracking replacement assets', async () => {
  const filePreview = await import('../src/utils/filePreview.ts')
  const getPreviewSourceIdentity = filePreview.getPreviewSourceIdentity
  assert.equal(typeof getPreviewSourceIdentity, 'function', 'Must expose a stable source identity for preview reloads')

  const original = { id: 'source-1', assetId: 'asset-1', fileType: 'application/pdf', name: 'Before.pdf' }
  assert.equal(
    getPreviewSourceIdentity(original),
    getPreviewSourceIdentity({ ...original, name: 'After' }),
    'Removing the title extension must not fetch the same asset again',
  )
  assert.notEqual(
    getPreviewSourceIdentity(original),
    getPreviewSourceIdentity({ ...original, assetId: 'asset-2' }),
    'Replacing the underlying asset must reload the preview',
  )
  assert.equal(
    getPreviewSourceIdentity(original),
    getPreviewSourceIdentity({ ...original, name: 'Before.docx' }),
    'The extension in a display title does not change the underlying file format',
  )

  const component = fs.readFileSync(path.resolve('src/components/FilePreview.vue'), 'utf8')
  const watchedSources = component.match(/watch\(\s*\[([\s\S]*?)\]\s*,\s*\(\) => \{ void loadPreview\(\) \}/)?.[1]
  assert.ok(watchedSources, 'FilePreview must watch a source identity for reloads')
  assert.match(watchedSources, /getPreviewSourceIdentity/)
  assert.doesNotMatch(watchedSources, /props\.file\.name/)
})

test('keeps PowerPoint compatible with the Office renderer', () => {
  assert.equal(resolveFileCapability({ name: 'slides.pptx', type: '' }).kind, 'office')
  assert.equal(resolveFileCapability({ name: 'slides.ppt', type: '' }).kind, 'office')
})

test('rejects unknown extensions before upload intent', () => {
  assert.throws(
    () => validateUploadFile({ name: 'payload.bin', type: 'application/octet-stream', size: 10 }),
    /仅支持上传 PDF、DOC、DOCX、PPT、PPTX/,
  )
})

test('rejects files over the existing 50 MB limit', () => {
  assert.throws(
    () => validateUploadFile({ name: 'large.pdf', type: 'application/pdf', size: 50 * 1024 * 1024 + 1 }),
    /超过上限 50 MB/,
  )
})

test('exposes the single upload accept list', () => {
  assert.deepEqual(SUPPORTED_UPLOAD_EXTENSIONS, [
    '.pdf', '.doc', '.docx', '.ppt', '.pptx',
  ])
  assert.equal(SUPPORTED_UPLOAD_EXTENSIONS.includes('.xls'), false)
  assert.equal(SUPPORTED_UPLOAD_EXTENSIONS.includes('.xlsx'), false)
})

test('FilePreview owns the shared loading and signed-url lifecycle', () => {
  const filePreviewPath = path.resolve('src/components/FilePreview.vue')
  const source = fs.readFileSync(filePreviewPath, 'utf8')
  assert.match(source, /FileViewerRenderer/)
  assert.match(source, /downloadAssetInfo/)
  assert.match(source, /isLoading/)
  assert.match(source, /preview-error/)
  assert.match(source, /PreviewRequestGate/)
  assert.match(source, /previewRequests\.isCurrent\(requestId\)/)
  assert.doesNotMatch(source, /\.xls[x]?\b/)
})

test('preview request gate rejects a late signed-url response for a previously selected file', () => {
  const gate = new PreviewRequestGate()
  const first = gate.begin()
  const second = gate.begin()

  assert.equal(gate.isCurrent(first), false)
  assert.equal(gate.isCurrent(second), true)
  gate.invalidate()
  assert.equal(gate.isCurrent(second), false)
})

test('FilePreview aborts superseded binary downloads before starting another renderer load', () => {
  const filePreviewPath = path.resolve('src/components/FilePreview.vue')
  const source = fs.readFileSync(filePreviewPath, 'utf8')

  assert.match(source, /AbortController/)
  assert.match(source, /\.abort\(\)/)
  assert.match(source, /fetch\(url, \{ signal:/)
  assert.match(source, /setTimeout/)
})

test('FilePreview resolves owner-scoped local bytes before signed-url fallback and revokes temporary download URLs', () => {
  const filePreviewPath = path.resolve('src/components/FilePreview.vue')
  const source = fs.readFileSync(filePreviewPath, 'utf8')

  assert.match(source, /assetStore\.resolveLocalFile\(assetId[,)]/)
  assert.match(source, /URL\.createObjectURL\(localFile\)/)
  assert.match(source, /URL\.revokeObjectURL\(/)
  assert.match(source, /activeLocalCleanup/)
  assert.match(source, /onUnmounted\(\(\) => \{[\s\S]*previewRequests\.invalidate\(\)[\s\S]*activePreviewAbort\?\.abort\(\)[\s\S]*cleanupActiveInput\(\)/)
  assert.match(source, /\(\) => authStore\.user\?\.id/)
  assert.match(source, /\(\) => authStore\.serverDeviceId/)
})

test('File Viewer adapter is isolated behind a renderer component', () => {
  const rendererPath = path.resolve('src/components/preview/FileViewerRenderer.vue')
  const source = fs.readFileSync(rendererPath, 'utf8')
  assert.match(source, /FileViewer as BaseFileViewer[^\n]*from '@file-viewer\/vue3'/)
  assert.match(source, /withFullViewerOptions[^\n]*from '@file-viewer\/vue3-full'/)
  assert.match(source, /<BaseFileViewer/)
  assert.doesNotMatch(source, /import \{ FileViewer \} from '@file-viewer\/vue3-full'/)
  assert.match(source, /styleIsolation/)
})

test('File Viewer renderer disables internal toolbars and exposes an API that is not gated by load-complete', () => {
  const rendererPath = path.resolve('src/components/preview/FileViewerRenderer.vue')
  const source = fs.readFileSync(rendererPath, 'utf8')

  assert.match(source, /toolbar:\s*false/)
  assert.match(source, /pdf:\s*\{\s*toolbar:\s*false/)
  assert.doesNotMatch(source, /\.pdf-shell/)
  assert.doesNotMatch(source, /flex-direction:\s*column-reverse/)
  assert.match(source, /zoomIn:\s*\(\) => runViewerAction\(\(\) => zoomIn\(\)\)/)
  assert.match(source, /viewer\.zoomIn\(\)/)
  assert.match(source, /viewer\.zoomOut\(\)/)
  assert.match(source, /viewer\.resetZoom\(\)/)
  assert.match(source, /applyViewState/)
  assert.doesNotMatch(source, /function changeZoom/)
  assert.match(source, /if \(!viewerRef\.value\)/)
  assert.doesNotMatch(source, /if \(!viewerRef\.value \|\| !isReady\.value\)/)
  assert.match(source, /applyViewState\(\{ rotation/)
  assert.match(source, /rotate/)
  assert.match(source, /ready-change/)
  assert.match(source, /image-toolbar/)
  assert.match(source, /display: none !important/)
})

test('File preview only queues controls before component refs exist and keeps the paper clear of chrome', () => {
  const previewPath = path.resolve('src/components/FilePreview.vue')
  const previewSource = fs.readFileSync(previewPath, 'utf8')
  const rendererPath = path.resolve('src/components/preview/FileViewerRenderer.vue')
  const rendererSource = fs.readFileSync(rendererPath, 'utf8')
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const workspaceSource = fs.readFileSync(workspacePath, 'utf8')
  const centerHeaderSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceCenterHeader.vue'), 'utf8')
  const previewPaneSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceFilePreviewPane.vue'), 'utf8')

  assert.match(previewSource, /pendingRendererActions/)
  assert.match(previewSource, /control-ready/)
  assert.match(previewSource, /padding: 12px 16px/)
  assert.match(previewSource, /if \(!rendererRef\.value\)/)
  assert.doesNotMatch(previewSource, /if \(!rendererRef\.value \|\| !isRendererReady\.value\)/)
  assert.doesNotMatch(previewSource, /file-preview-loading-overlay/)
  assert.match(rendererSource, /@zoom-change="onZoomChange"/)
  assert.match(rendererSource, /file-viewer-rotation-layer/)
  assert.match(rendererSource, /rotateLeft:/)
  assert.match(rendererSource, /rotateRight:/)
  assert.match(centerHeaderSource, /box-shadow: 0 2px 10px/)
  assert.match(previewPaneSource, /box-shadow: 0 -2px 10px/)
  assert.match(workspaceSource, /previewControlsReady/)
})

test('SubjectWorkspace uses FilePreview and passes the shared upload extensions list to FileRegisterDialog', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const dialogPath = path.resolve('src/components/asset/FileRegisterDialog.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const drawerSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceTier2Drawer.vue'), 'utf8')
  const previewPaneSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceFilePreviewPane.vue'), 'utf8')
  const dialogSource = fs.readFileSync(dialogPath, 'utf8')
  assert.match(previewPaneSource, /FilePreview/)
  assert.match(source, /SUPPORTED_UPLOAD_EXTENSIONS/)
  assert.match(source, /:accepted-extensions="SUPPORTED_UPLOAD_EXTENSIONS"/)
  assert.match(dialogSource, /:accept="acceptedExtensions\.join\('\,'\)"/)
  assert.match(source, /validateUploadFile/)
  assert.match(drawerSource, /@click="emit\('selectFile', file\.id\)/)
  assert.match(source, /@select-file="selectFile"/)
})

test('SubjectWorkspace keeps preview controls outside the bare renderer', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const headerSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceCenterHeader.vue'), 'utf8')
  const previewPaneSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceFilePreviewPane.vue'), 'utf8')
  assert.match(headerSource, /class="preview-status-controls"/)
  assert.match(headerSource, /preview-control-group preview-zoom-controls/)
  assert.match(headerSource, /preview-control-group preview-rotation-controls/)
  assert.match(source, /filePreviewRef\?\.zoomIn\(\)/)
  assert.match(headerSource, /preview-zoom-value/)
  assert.match(source, /rotateLeft\(\)/)
  assert.match(source, /rotateRight\(\)/)
  assert.doesNotMatch(headerSource, /:disabled="!previewControlsReady"/)
  assert.doesNotMatch(source, /:disabled="!previewControlsReady"/)
  assert.match(previewPaneSource, /class="preview-page-footer"/)
  assert.match(source, /filePreviewRef\?\.prevPage\(\)/)
  assert.match(source, /@page-change="handlePreviewPageChange"/)
})

test('SubjectWorkspace keeps files flat and exposes file deletion', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const drawerSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceTier2Drawer.vue'), 'utf8')
  assert.doesNotMatch(source, /const workspaceFiles = computed/)
  assert.doesNotMatch(source, /summaryMarkdownFor/)
  assert.doesNotMatch(source, /isSummary-file/)
  assert.match(drawerSource, /v-for="file in activeSourceFiles"/)
  assert.match(source, /@delete-file="handleDeleteFile"/)
  assert.match(source, /subjectStore\.deleteSourceFile\(file\.id\)/)
  assert.match(drawerSource, /class="drawer-item-delete"/)
  assert.match(source, /ApiProblemError/)
  assert.match(source, /RESOURCE_VERSION_CONFLICT/)
  assert.match(source, /RESOURCE_NOT_FOUND/)
  assert.match(drawerSource, /\.drawer-item:hover \.drawer-item-delete[\s\S]*opacity:\s*1;/)
  assert.match(drawerSource, /\.drawer-item-delete \{[^}]*opacity:\s*0;/)
  assert.match(source, /el-message-box\.css/)
})

test('SubjectWorkspace file rows omit decorative file type icons', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const drawerSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceTier2Drawer.vue'), 'utf8')
  const source = fs.readFileSync(workspacePath, 'utf8')

  assert.doesNotMatch(drawerSource, /class="drawer-item-icon"/)
  assert.doesNotMatch(source, /class="drawer-item-icon"/)
  assert.doesNotMatch(source, /const getFileIcon = \(t: string\)/)
})

test('useSourceStore deletes files locally before background sync', () => {
  const storePath = path.resolve('src/store/useSourceStore.ts')
  const source = fs.readFileSync(storePath, 'utf8')
  assert.match(source, /await repo\.commitMutation(?:Unlocked)?\(/)
  assert.match(source, /mutationType: 'DELETE'/)
  assert.match(source, /scheduleSync\(\)/)
  assert.doesNotMatch(source, /await useSourceApi\.delete/)
  assert.match(source, /documentScheduler\?\.discard\(row\.id\)/)
})

test('SubjectWorkspace falls back after local deletion while Overview refresh is still pending', { timeout: 2000 }, async () => {
  const source = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/index.vue'), 'utf8')
  const { descriptor } = parse(source)
  const script = ts.createSourceFile('workspace.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const names = new Set(['overviewCacheRefreshGeneration', 'refreshOverviewCache', 'selectFile', 'handleDeleteFile'])
  const statements = script.statements.filter(statement => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some(declaration => names.has(declaration.name.getText(script)))
    }
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
    const call = statement.expression
    return call.expression.getText(script) === 'watch' && call.arguments[0].getText(script) === 'activeSourceFiles'
  }).map(statement => statement.getText(script)).join('\n')
  const execute = new Function(...[
    'subjectId', 'activeSourceFiles', 'selectedFileId', 'centerView', 'deletingFileId',
    'subjectStore', 'ElMessageBox', 'ElMessage', 'watch', 'overviewRepository', 'fileOverviewRecords',
    'subjectOverviewRecord', 'isSubjectOverviewStale', 'authStore', 'isOutlineComposer', 'isScopeLocked',
    'LocalQueryService', 'localDb',
  ], ts.transpileModule(`
    let isComponentMounted = true
    let currentSubjectSwitchGen = 0
    let fileSelectionGen = 0
    ${statements}
    return handleDeleteFile
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)

  const first = { id: 'first', subjectId: 'a', name: 'First' }
  const second = { id: 'second', subjectId: 'a', name: 'Second' }
  const third = { id: 'third', subjectId: 'b', name: 'Third' }
  for (const scenario of [
    { files: [first, second], next: second, view: 'preview' },
    { files: [first], next: null, view: 'overview' },
    { files: [first, second], choose: second, next: second, view: 'note' },
    { files: [first, second], choose: third, next: third, view: 'note' },
  ]) {
    const commit = Promise.withResolvers()
    const refresh = Promise.withResolvers()
    const refreshing = Promise.withResolvers()
    const subjectId = ref('a')
    const activeSourceFiles = ref(scenario.files)
    const selectedFileId = ref(first.id)
    const centerView = ref('note')
    const deletingFileId = ref(null)
    const messages = []
    const unwatch = []
    const handleDeleteFile = execute(
      subjectId, activeSourceFiles, selectedFileId, centerView, deletingFileId,
      { async deleteSourceFile(id) {
        await commit.promise
        activeSourceFiles.value = activeSourceFiles.value.filter(file => file.id !== id)
      } },
      { async confirm() {} },
      { success: message => messages.push(message), error: message => messages.push(message) },
      (...args) => { unwatch.push(watch(...args)) },
      {
        userId: 'user',
        serverDeviceId: 'device',
        async getLatestFileOverview() { return null },
        async getSubjectOverview() {
          refreshing.resolve()
          return refresh.promise
        },
      },
      ref({}), ref(null), ref(false), { user: { id: 'user' }, serverDeviceId: 'device', loginGeneration: 1 },
      ref(false), ref(true),
      class {
        async getSubjectOverviewStaleness() {
          return { isStale: false, reason: 'CURRENT', readyFileCount: 0, currentFingerprint: null, cachedFingerprint: null }
        }
      },
      { init: async () => ({}) },
    )
    try {
      const deleting = handleDeleteFile(first)
      await Promise.resolve()
      assert.equal(deletingFileId.value, first.id)
      if (scenario.choose) {
        subjectId.value = scenario.choose.subjectId
        selectedFileId.value = scenario.choose.id
        if (scenario.choose.subjectId === 'b') activeSourceFiles.value = [third]
      }
      commit.resolve()
      await refreshing.promise
      await deleting
      assert.equal(selectedFileId.value, scenario.next?.id ?? null)
      assert.equal(centerView.value, scenario.view)
      assert.equal(deletingFileId.value, null)
      assert.deepEqual(messages, ['已删除文件'])
    } finally {
      refresh.resolve(null)
      for (const stop of unwatch) stop()
    }
  }
})

test('SubjectWorkspace fallback cannot generate file Overviews without the runtime gate', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const fallback = source.slice(source.indexOf('new OverviewGenerationService({'))
  assert.match(fallback, /isFileGenerationEligible:\s*async\s*\(\)\s*=>\s*false/)
  assert.match(fallback, /getLocalFileGenerationRevision:\s*async\s*\(\)\s*=>\s*null/)
})

test('SubjectWorkspace promotes a subject-only fallback when the matching runtime starts later', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const ensureStart = source.indexOf('const ensureOverviewRuntime')
  const ensureSource = source.slice(ensureStart, ensureStart + 1800)
  assert.match(ensureSource, /runtime\?\.userId === userId && runtime\.serverDeviceId === serverDeviceId/)
  assert.match(ensureSource, /const matchingRuntime = runtime\?\.userId === userId && runtime\.serverDeviceId === serverDeviceId/)
  assert.match(ensureSource, /if \(overviewGeneration !== matchingRuntime\.overviewGeneration\) overviewGeneration = matchingRuntime\.overviewGeneration/)
})

test('SubjectWorkspace renders files directly and supports switching into full-screen Markdown notes', () => {
  const workspacePath = path.resolve('src/views/SubjectWorkspace/index.vue')
  const source = fs.readFileSync(workspacePath, 'utf8')
  const previewPaneSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceFilePreviewPane.vue'), 'utf8')
  const previewSource = fs.readFileSync(path.resolve('src/components/FilePreview.vue'), 'utf8')
  assert.match(source, /centerView === 'preview'/)
  assert.match(previewPaneSource, /:bare="true"/)
  assert.match(previewSource, /<header v-if="!bare" class="file-preview-header">/)
  assert.match(source, /centerView\.value\s*=\s*'preview'/)
  assert.match(source, /centerView === 'note'/)
  assert.match(source, /WorkspaceNoteEditor/)
  assert.doesNotMatch(source, /Markdown 文件/)
})

test('PdfViewer component does not exist', () => {
  const pdfViewerPath = path.resolve('src/components/subject/PdfViewer.vue')
  assert.equal(fs.existsSync(pdfViewerPath), false, 'PdfViewer.vue must be deleted')
})

test('Dashboard has no legacy PDF companion references', () => {
  const dashboardPath = path.resolve('src/views/Dashboard/index.vue')
  const dashboardSource = fs.readFileSync(dashboardPath, 'utf8')
  assert.doesNotMatch(dashboardSource, /PdfViewer/)
  assert.doesNotMatch(dashboardSource, /activeTab/)
  assert.doesNotMatch(dashboardSource, /openPdfCompanion/)
  assert.doesNotMatch(dashboardSource, /PDF伴读/)
  assert.doesNotMatch(dashboardSource, /pdf-tab/)
})

test('unused Home and Settings views are removed', () => {
  assert.equal(fs.existsSync(path.resolve('src/views/Home/index.vue')), false)
  assert.equal(fs.existsSync(path.resolve('src/views/Settings/index.vue')), false)
})

test('Asset view uses FilePreview with assetId and fileType and removes legacy preview branches', () => {
  const assetPath = path.resolve('src/views/Asset/index.vue')
  const drawerPath = path.resolve('src/views/Asset/components/AssetPreviewDrawer.vue')
  const assetSource = fs.readFileSync(assetPath, 'utf8')
  const drawerSource = fs.readFileSync(drawerPath, 'utf8')
  for (const content of [assetSource, drawerSource]) {
    assert.doesNotMatch(content, /PdfViewer/)
    assert.doesNotMatch(content, /selected\.filePath/)
    assert.doesNotMatch(content, /filePath:/)
    assert.doesNotMatch(content, /selected\.markdown/)
    assert.doesNotMatch(content, /markdown-preview/)
  }
  assert.match(drawerSource, /import FilePreview from ['"]@\/components\/FilePreview\.vue['"]/)
  assert.match(assetSource, /previewFile/)
  assert.match(drawerSource, /<FilePreview[\s\S]*?:file="previewFile"[\s\S]*?:bare="false"/)
  assert.match(assetSource, /assetId/)
  assert.match(assetSource, /fileType/)
})

test('FilePreview executes downloadOriginal, commitPageInput, and cleanupActiveInput behaviorally and omits openExternal chrome', async () => {
  const previewSource = fs.readFileSync(path.resolve('src/components/FilePreview.vue'), 'utf8')
  const workspaceSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/index.vue'), 'utf8')
  const previewPaneSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/components/WorkspaceFilePreviewPane.vue'), 'utf8')
  assert.doesNotMatch(previewSource, /openExternal/)
  assert.doesNotMatch(workspaceSource, /filePreviewRef\?\.openExternal/)
  assert.doesNotMatch(workspaceSource, /filePreviewRef\?\.downloadOriginal/)
  assert.doesNotMatch(previewPaneSource, /openExternal/)
  assert.doesNotMatch(previewPaneSource, /downloadOriginal/)

  const parsed = parse(previewSource)
  const scriptContent = parsed.descriptor.scriptSetup?.content
  assert.ok(scriptContent)

  const ast = ts.createSourceFile('FilePreview.ts', scriptContent, ts.ScriptTarget.Latest, true)
  const statements = ast.statements
    .filter(statement => !ts.isImportDeclaration(statement) && !ts.isTypeAliasDeclaration(statement) && !ts.isInterfaceDeclaration(statement))
    .map(statement => statement.getText(ast))
    .join('\n')

  const emittedEvents = []
  const clickedLinks = []
  const createdUrls = []
  const revokedUrls = []
  const scheduledTimers = []
  const clearedTimers = []
  const rendererGoToCalls = []
  let nextTimerId = 1

  const mockWindow = {
    setTimeout(fn, delay) {
      const id = nextTimerId++
      scheduledTimers.push({ id, fn, delay, active: true })
      return id
    },
    clearTimeout(id) {
      clearedTimers.push(id)
      const entry = scheduledTimers.find(item => item.id === id)
      if (entry) entry.active = false
    },
    getSelection: () => null,
  }
  const mockDocument = {
    createElement(tag) {
      assert.equal(tag, 'a')
      const link = {
        href: '',
        download: '',
        rel: '',
        target: '',
        clicked: false,
        click() {
          link.clicked = true
          clickedLinks.push({ href: link.href, download: link.download, rel: link.rel, target: link.target })
        },
      }
      return link
    },
  }
  const mockUrl = {
    createObjectURL(file) {
      const url = `blob:mock-${createdUrls.length + 1}-${file.name}`
      createdUrls.push(url)
      return url
    },
    revokeObjectURL(url) {
      revokedUrls.push(url)
    },
  }

  const prevGlobalWindow = globalThis.window
  globalThis.window = mockWindow
  try {
    const propsObj = {
      file: { id: 'src-1', name: 'archive.zip', assetId: 'asset-1', fileType: 'zip' },
      compact: false,
      bare: false,
    }
    const emitFn = (event, ...args) => emittedEvents.push({ event, args })

    const buildController = new Function(
      'computed',
      'onUnmounted',
      'ref',
      'watch',
      'withDefaults',
      'defineProps',
      'defineEmits',
      'defineExpose',
      'ElButton',
      't',
      'useAssetStore',
      'useAuthStore',
      'subscribeProjectionChange',
      'isSafeExternalHttpUrl',
      'getPreviewSourceIdentity',
      'resolveFileCapability',
      'FileViewerRenderer',
      'UnsupportedPreview',
      'PreviewRequestGate',
      'window',
      'document',
      'URL',
      'rendererGoToCalls',
      ts.transpile(`
        ${statements}
        rendererRef.value = { goToPage: (page) => { rendererGoToCalls.push(page); return Promise.resolve() } }
        return {
          downloadableFile,
          previewFile,
          originalName,
          signedUrl,
          errorMessage,
          canPreview,
          canDownloadOriginal,
          currentPage,
          totalPages,
          pageInput,
          rendererRef,
          isRendererReady,
          runRendererAction,
          handleRendererLoadComplete,
          loadPreview,
          downloadOriginal,
          handlePageChange,
          commitPageInput,
          cleanupActiveInput,
        }
      `, { target: ts.ScriptTarget.ES2022 }),
    )

    let downloadInfoMock = async () => ({})
    const authMock = reactive({ isAuthenticated: true, loginGeneration: 1, user: { id: 'u1' }, serverDeviceId: 'd1' })
    const projectionListeners = []
    const downloadInfoCalls = []
    const ctrl = buildController(
      computed,
      () => {},
      ref,
      () => () => {},
      (_def, _defaults) => propsObj,
      () => propsObj,
      () => emitFn,
      () => {},
      {},
      t,
      () => ({
        downloadAssetInfo: (...args) => {
          downloadInfoCalls.push(args)
          return downloadInfoMock(...args)
        },
        resolveLocalFile: async () => null,
      }),
      () => authMock,
      (cb) => {
        projectionListeners.push(cb)
        return () => {}
      },
      isSafeExternalHttpUrl,
      getPreviewSourceIdentity,
      resolveFileCapability,
      {},
      {},
      PreviewRequestGate,
      mockWindow,
      mockDocument,
      mockUrl,
      rendererGoToCalls,
    )

    // 1. Unsupported format stays downloadable via UnsupportedPreview
    const localZip = { name: 'archive.zip', size: 64, type: 'application/zip' }
    ctrl.originalName.value = 'archive.zip'
    ctrl.downloadableFile.value = localZip
    assert.equal(ctrl.canPreview.value, false)
    assert.equal(ctrl.canDownloadOriginal.value, true)

    // 2. downloadOriginal schedules 60s URL revocation without target="_blank" on blob URLs
    ctrl.downloadOriginal()
    assert.equal(clickedLinks.length, 1)
    assert.equal(clickedLinks[0].download, 'archive.zip')
    assert.equal(clickedLinks[0].target, '')
    assert.equal(revokedUrls.length, 0)
    assert.equal(emittedEvents.some(e => e.event === 'download'), true)
    assert.equal(scheduledTimers.length, 1)
    assert.equal(scheduledTimers[0].delay, 60_000)
    scheduledTimers[0].fn()
    assert.deepEqual(revokedUrls, [clickedLinks[0].href])

    // 3. cleanupActiveInput preserves active download blob URL until its timer fires
    ctrl.downloadOriginal()
    assert.equal(revokedUrls.length, 1)
    ctrl.cleanupActiveInput()
    assert.equal(revokedUrls.length, 1)
    scheduledTimers[1].fn()
    assert.equal(revokedUrls.length, 2)

    // 4. Unsafe signedUrl schemes are blocked for downloadOriginal, safe external URL uses target="_blank"
    ctrl.downloadableFile.value = null
    ctrl.previewFile.value = null
    ctrl.signedUrl.value = 'javascript:alert(1)'
    ctrl.downloadOriginal()
    assert.equal(clickedLinks.length, 2)

    ctrl.signedUrl.value = 'https://cdn.example.com/manual.pdf?sig=ok'
    ctrl.downloadOriginal()
    assert.equal(clickedLinks.length, 3)
    assert.equal(clickedLinks[2].href, 'https://cdn.example.com/manual.pdf?sig=ok')
    assert.equal(clickedLinks[2].target, '_blank')

    // 5. Actions before rendererRef mounts queue and flush on load-complete; commitPageInput clamps bounds
    ctrl.handlePageChange(3, 10)
    assert.equal(ctrl.pageInput.value, '3')
    const savedRendererRef = ctrl.rendererRef.value
    ctrl.rendererRef.value = null
    ctrl.pageInput.value = '0'
    ctrl.commitPageInput()
    assert.equal(ctrl.pageInput.value, '1')
    assert.equal(rendererGoToCalls.length, 0)
    ctrl.rendererRef.value = savedRendererRef
    ctrl.previewFile.value = { name: 'manual.pdf' }
    await ctrl.handleRendererLoadComplete(ctrl.previewFile.value)
    assert.equal(ctrl.isRendererReady.value, true)
    assert.equal(rendererGoToCalls.at(-1), 1)

    ctrl.pageInput.value = '99'
    ctrl.commitPageInput()
    assert.equal(ctrl.pageInput.value, '10')
    assert.equal(rendererGoToCalls.at(-1), 10)

    const countBeforeInvalid = rendererGoToCalls.length
    ctrl.pageInput.value = 'abc'
    ctrl.commitPageInput()
    assert.equal(ctrl.pageInput.value, '3')
    assert.equal(rendererGoToCalls.length, countBeforeInvalid)

    // 6. loadPreview passes { signal } as 3rd arg, skips unauthenticated state, and validates signed URLs (A-F8)
    const prevFetch = globalThis.fetch
    const fetchedUrls = []
    globalThis.fetch = async (url) => {
      fetchedUrls.push(url)
      return new Response('pdf-bytes', { status: 200 })
    }
    const origSetTimeout = mockWindow.setTimeout
    mockWindow.setTimeout = (fn) => { fn(); return nextTimerId++ }
    try {
      authMock.isAuthenticated = false
      propsObj.file = { id: 'src-pdf', name: 'lecture.pdf', assetId: 'asset-unauth', fileType: 'pdf' }
      await ctrl.loadPreview()
      assert.equal(downloadInfoCalls.length, 0)
      assert.equal(ctrl.errorMessage.value, null)

      authMock.isAuthenticated = true
      propsObj.file = { id: 'src-pdf', name: 'lecture.pdf', assetId: 'asset-unsafe', fileType: 'pdf' }
      downloadInfoMock = async () => ({ url: 'javascript:alert(1)', originalName: 'lecture.pdf', mimeType: 'application/pdf' })
      await ctrl.loadPreview()
      assert.equal(downloadInfoCalls.at(-1)[1], undefined)
      assert.ok(downloadInfoCalls.at(-1)[2]?.signal)
      assert.deepEqual(fetchedUrls, [])
      assert.equal(ctrl.signedUrl.value, null)
      assert.equal(ctrl.errorMessage.value, '无效的文件下载地址')

      downloadInfoMock = async () => ({ url: 'file:///etc/passwd', originalName: 'lecture.pdf', mimeType: 'application/pdf' })
      await ctrl.loadPreview()
      assert.deepEqual(fetchedUrls, [])
      assert.equal(ctrl.signedUrl.value, null)
      assert.equal(ctrl.errorMessage.value, '无效的文件下载地址')

      downloadInfoMock = async () => ({ url: 'https://cdn.example.com/lecture.pdf', originalName: 'lecture.pdf', mimeType: 'application/pdf' })
      await ctrl.loadPreview()
      assert.deepEqual(fetchedUrls, ['https://cdn.example.com/lecture.pdf'])
      assert.equal(ctrl.errorMessage.value, null)
      assert.equal(ctrl.previewFile.value?.name, 'lecture.pdf')
    } finally {
      mockWindow.setTimeout = origSetTimeout
      globalThis.fetch = prevFetch
    }
  } finally {
    globalThis.window = prevGlobalWindow
  }
})

test('FileViewerRenderer fitMode/goToPage and SubjectWorkspace commitWorkspacePageJump clamp and delegate page actions', async () => {
  const rendererSource = fs.readFileSync(path.resolve('src/components/preview/FileViewerRenderer.vue'), 'utf8')
  const rendererScript = parse(rendererSource).descriptor.scriptSetup?.content
  assert.ok(rendererScript)

  const rendererAst = ts.createSourceFile('FileViewerRenderer.ts', rendererScript, ts.ScriptTarget.Latest, true)
  const rendererNames = new Set(['fitMode', 'goToPage', 'applyPage'])
  const rendererFns = rendererAst.statements
    .filter(statement => ts.isFunctionDeclaration(statement) && rendererNames.has(statement.name?.text))
    .map(statement => statement.getText(rendererAst))
    .join('\n')

  const fitCalls = []
  const appliedPages = []
  const zoomUpdates = []
  const buildRendererCtrl = new Function(
    'ref',
    'onZoomChange',
    'fitCalls',
    'appliedPages',
    ts.transpile(`
      const viewerRef = ref({
        fitToView: async (mode) => { fitCalls.push(mode) },
        getZoomState: () => ({ scale: 1.25, label: '125%' }),
        applyViewState: async (state) => { appliedPages.push(state); return state },
      })
      const currentState = ref({ page: 1, pageCount: 8, rotation: 0 })
      ${rendererFns}
      return { fitMode, goToPage }
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  const rendererCtrl = buildRendererCtrl(ref, state => zoomUpdates.push(state), fitCalls, appliedPages)

  await rendererCtrl.fitMode('width')
  await rendererCtrl.fitMode('contain')
  assert.deepEqual(fitCalls, ['width', 'contain'])
  assert.equal(zoomUpdates.length, 2)
  assert.equal(zoomUpdates[0].label, '125%')

  await rendererCtrl.goToPage(0)
  await rendererCtrl.goToPage(99)
  assert.deepEqual(appliedPages, [
    { page: 1, pageCount: 8 },
    { page: 8, pageCount: 8 },
  ])

  // SubjectWorkspace page jump clamping & invalid reset
  const workspaceSource = fs.readFileSync(path.resolve('src/views/SubjectWorkspace/index.vue'), 'utf8')
  const workspaceScript = parse(workspaceSource).descriptor.scriptSetup?.content
  assert.ok(workspaceScript)

  const workspaceAst = ts.createSourceFile('SubjectWorkspace.ts', workspaceScript, ts.ScriptTarget.Latest, true)
  const targetNames = new Set([
    'filePreviewRef',
    'previewPage',
    'previewPageCount',
    'previewPageInput',
    'commitWorkspacePageJump',
    'handlePreviewPageChange',
  ])
  const workspaceStatements = workspaceAst.statements
    .filter(statement => statement.declarationList?.declarations.some(d => targetNames.has(d.name.text)))
    .map(statement => statement.getText(workspaceAst))
    .join('\n')

  const jumpedPages = []
  const buildWorkspacePageCtrl = new Function(
    'ref',
    'jumpedPages',
    ts.transpile(`
      ${workspaceStatements}
      filePreviewRef.value = { goToPage: (page) => { jumpedPages.push(page); return Promise.resolve() } }
      return { previewPage, previewPageCount, previewPageInput, commitWorkspacePageJump, handlePreviewPageChange }
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  const workspaceCtrl = buildWorkspacePageCtrl(ref, jumpedPages)

  workspaceCtrl.handlePreviewPageChange(4, 12)
  assert.equal(workspaceCtrl.previewPageInput.value, '4')
  workspaceCtrl.previewPageInput.value = '-2'
  workspaceCtrl.commitWorkspacePageJump()
  assert.equal(workspaceCtrl.previewPageInput.value, '1')
  assert.equal(jumpedPages.at(-1), 1)

  workspaceCtrl.previewPageInput.value = '50'
  workspaceCtrl.commitWorkspacePageJump()
  assert.equal(workspaceCtrl.previewPageInput.value, '12')
  assert.equal(jumpedPages.at(-1), 12)

  const countBeforeInvalid = jumpedPages.length
  workspaceCtrl.previewPageInput.value = 'not-a-number'
  workspaceCtrl.commitWorkspacePageJump()
  assert.equal(workspaceCtrl.previewPageInput.value, '4')
  assert.equal(jumpedPages.length, countBeforeInvalid)

  workspaceCtrl.previewPageInput.value = '7'
  workspaceCtrl.commitWorkspacePageJump()
  assert.equal(workspaceCtrl.previewPageInput.value, '7')
  assert.equal(jumpedPages.at(-1), 7)
})

test('components declaration has no PdfViewer entry', () => {
  const dtsPath = path.resolve('components.d.ts')
  const dtsSource = fs.readFileSync(dtsPath, 'utf8')
  assert.doesNotMatch(dtsSource, /PdfViewer/)
})

test('FileViewerRenderer runViewerAction queues actions before viewerRef mounts and flushes on load complete', async () => {
  const rendererSource = fs.readFileSync(path.resolve('src/components/preview/FileViewerRenderer.vue'), 'utf8')
  const rendererScript = parse(rendererSource).descriptor.scriptSetup?.content
  assert.ok(rendererScript)

  const rendererAst = ts.createSourceFile('FileViewerRendererReady.ts', rendererScript, ts.ScriptTarget.Latest, true)
  const targetNames = new Set(['runViewerAction', 'flushPendingActions'])
  const fns = rendererAst.statements
    .filter(statement => ts.isFunctionDeclaration(statement) && targetNames.has(statement.name?.text))
    .map(statement => statement.getText(rendererAst))
    .join('\n')

  const factory = new Function(
    'ref',
    ts.transpile(`
      const viewerRef = ref(null)
      const pendingActions = []
      ${fns}
      return { viewerRef, pendingActions, runViewerAction, flushPendingActions }
    `, { target: ts.ScriptTarget.ES2022 }),
  )

  const ctrl = factory(ref)
  const executed = []
  await ctrl.runViewerAction(() => executed.push('zoom-before-ref'))
  assert.deepEqual(executed, [])
  assert.equal(ctrl.pendingActions.length, 1)

  ctrl.viewerRef.value = {}
  await ctrl.flushPendingActions()
  assert.deepEqual(executed, ['zoom-before-ref'])
  assert.equal(ctrl.pendingActions.length, 0)
})

test('resolveFileCapability blocks Object.prototype keys and validateUploadFile honors locale', () => {
  for (const name of ['a.constructor', 'a.__proto__', 'a.toString']) {
    const cap = resolveFileCapability({ name, type: '' })
    assert.equal(cap.kind, 'unsupported')
    assert.equal(cap.renderer, 'unsupported')
    assert.equal(cap.allowedForUpload, false)
  }

  try {
    setLocale('en')
    assert.throws(
      () => validateUploadFile({ name: 'grades.xlsx', type: '', size: 10 }),
      /Excel files are not supported yet/,
    )
    assert.throws(
      () => validateUploadFile({ name: 'payload.bin', type: '', size: 10 }),
      /Only PDF, DOC, DOCX, PPT, and PPTX files can be uploaded/,
    )
  } finally {
    setLocale('zh-CN')
  }
})
