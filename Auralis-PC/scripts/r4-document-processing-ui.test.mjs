import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { useDocumentProcessingStore } from '../src/store/useDocumentProcessingStore.ts'
import { sourceDetailLabel, sourcePhaseLabel } from '../src/utils/documentProcessingStatus.ts'
import { resumeActionErrorMessage, runManualSourceResume } from '../src/services/documentProcessing/manualSourceResume.ts'
import { copyOcrDiagnostics, formatOcrDiagnostics, updateCopyFeedback } from '../src/utils/ocrDiagnostics.ts'

const root = path.resolve(import.meta.dirname, '..')
const source = (file) => readFile(path.join(root, file), 'utf8')

test('document processing exposes a compact status dot and profile progress center', async () => {
  assert.equal(sourcePhaseLabel('AWAITING_CLIENT'), '等待桌面端处理')
  assert.equal(sourcePhaseLabel('VALIDATING'), '服务端校验')
  assert.equal(sourcePhaseLabel('PENDING'), '服务端排队')
  assert.equal(sourcePhaseLabel('PARSING'), '服务端解析')
  assert.equal(sourcePhaseLabel('INDEXING'), '服务端建立索引')
  assert.equal(sourcePhaseLabel('FAILED'), '服务端失败')
  assert.equal(sourceDetailLabel('AWAITING_CLIENT'), '等待桌面端开始处理')
  assert.equal(sourceDetailLabel('VALIDATING'), '服务端正在校验解析结果')
  assert.equal(sourceDetailLabel('PENDING'), '等待服务端开始处理')
  assert.equal(sourceDetailLabel('PARSING'), '服务端正在解析文件')
  assert.equal(sourceDetailLabel('INDEXING'), '服务端正在建立索引')
  assert.equal(sourceDetailLabel('FAILED'), '服务端处理失败')
  assert.equal(sourcePhaseLabel(undefined), '等待状态同步')
  assert.equal(sourcePhaseLabel('UNKNOWN'), '等待状态同步')
  assert.equal(sourceDetailLabel(undefined), '处理状态尚未同步，请稍后刷新')
  assert.equal(sourceDetailLabel('UNKNOWN'), '处理状态尚未同步，请稍后刷新')
  assert.equal(sourcePhaseLabel('READY'), '处理完成')
  assert.equal(sourceDetailLabel('READY'), '处理完成')
  const dot = await source('src/components/documentProcessing/DocumentProcessingDot.vue')
  assert.match(dot, /v-if="visible"/)
  assert.match(dot, /phase !== 'READY'/)
  assert.match(dot, /FAILED_SERVER/)
  assert.match(dot, /useSourceStore/)
  assert.match(dot, /source\.value\?\.ingestionStatus/)
  assert.match(dot, /import \{ sourceDetailLabel \} from ['"]@\/utils\/documentProcessingStatus['"]/)
  assert.match(dot, /sourceDetailLabel\(sourcePhase\.value\)/)
  assert.doesNotMatch(dot, /等待桌面端处理|服务端正在校验解析结果|服务端正在处理文件|服务端正在建立索引/)
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  assert.match(center, /v-if="!store\.isRuntimeAvailable"/)
  assert.match(center, /仅可在 Auralis 桌面端运行/)
  assert.match(center, /serverProcessingSources/)
  assert.match(center, /sourceDetailLabel\(source\.ingestionStatus\)/)
  assert.match(center, /documentProcessingStatus/)
  assert.match(center, /sourceStore\.loadSources\(\)/)
  assert.match(center, /开始本机处理/)
  assert.match(center, /sourceStore\.resumeDocumentProcessing/)
  assert.match(center, /:disabled="resumingSourceIds\.has\(source\.id\)"/)
  assert.match(center, /正在同步资料/)
  assert.match(center, /正在启动本机处理/)
  assert.match(center, /if \(resumingSourceIds\.value\.has\(sourceId\)\) return/)
  assert.match(center, /sourceActionResults\[source\.id\]/)
  assert.match(center, /SOURCE_NOT_FOUND/)
  assert.match(center, /ALREADY_READY/)
  assert.match(center, /resumeActionErrorMessage\(error, stage\)/)
  assert.match(center, /resumeScopeGeneration/)
  assert.match(center, /if \(!isCurrentAction\(\)\) return/)
  const resumeAction = center.slice(center.indexOf('const resumeSource ='), center.indexOf('const retrySource ='))
  assert.doesNotMatch(resumeAction, /error\.message|String\(error\)/,
    'manual resume must not render raw exception details')
  assert.match(center, /store\.retry/)
  assert.match(center, /store\.cancel/)
  assert.match(center, /v-else-if="source\.ingestionStatus === 'FAILED'"/)
  assert.match(center, /retrySource\(source\.id\)/)
  assert.doesNotMatch(center, /blockOrdinal > 0|已处理 .*内容块/)
  assert.match(center, /serverProcessingSources\.value\.length && \+\+sourcePollTicks/)
  assert.match(center, /@click="resumeDraft\(sourceId\)">\{\{ t\(messages\.continue\) \}\}/)
  assert.match(center, /min-width: 0/)
  assert.match(center, /html\.dark/)
  assert.match(center, /准备中|正在处理/)
  const processingStore = await source('src/store/useDocumentProcessingStore.ts')
  assert.match(processingStore, /attachScheduler\(/)
  assert.match(processingStore, /scheduler\.retry\(jobId\)/)
  assert.doesNotMatch(processingStore, /return this\.runner\.retry\(jobId\)/)
  const sourceStore = await source('src/store/useSourceStore.ts')
  assert.match(sourceStore, /async function resumeDocumentProcessing\([\s\S]*?onProgress\?\:/)
  assert.match(sourceStore, /async function retrySourceProcessing\(sourceId: string\)/)
  assert.match(sourceStore, /useSourceApi\.reingest\(sourceId, \{ baseVersion \}\)/)
  assert.match(sourceStore, /retrySourceProcessing,/)
  assert.match(sourceStore, /DOCUMENT_JOB_RUNNER_UNAVAILABLE/)
  const resumeIndex = sourceStore.indexOf('async function resumeDocumentProcessing(')
  assert.ok(resumeIndex >= 0, 'Source Store must expose the manual resume action')
  assert.match(sourceStore, /schedule\(sourceId, \{ revalidateNotFound: true \}\)/)
  assert.match(sourceStore, /const userId = authStore\.user\?\.id/)
  assert.match(sourceStore, /const serverDeviceId = authStore\.serverDeviceId/)
  assert.match(sourceStore, /const scheduler = documentScheduler/)
  assert.match(sourceStore, /sessionId === sessionId[\s\S]*documentScheduler === scheduler/)
  assert.match(sourceStore, /runManualSourceResume\(/)
  const resumeHelper = await source('src/services/documentProcessing/manualSourceResume.ts')
  assert.match(resumeHelper, /onProgress\?\.\('sync'\)/)
  assert.match(resumeHelper, /onProgress\?\.\('schedule'\)/)
  assert.match(resumeHelper, /await options\.flushSync\(\)[\s\S]*assertCurrentScope\(\)[\s\S]*await options\.readLocalSource\(\)[\s\S]*assertCurrentScope\(\)[\s\S]*options\.assertSourceSynced\(source\)[\s\S]*options\.schedule\(\)/)
  assert.match(sourceStore, /acceptHMRUpdate/)
  assert.match(sourceStore, /import\.meta\.hot\.accept\(acceptHMRUpdate\(useSourceStore, import\.meta\.hot\)\)/)
  const profile = await source('src/views/Profile/index.vue')
  const asset = await source('src/views/Asset/index.vue')
  assert.doesNotMatch(profile, /DocumentProcessingCenter/)
  assert.match(asset, /DocumentProcessingCenter/)
  assert.match(center, /grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(profile, /\.studio-left\s*\{[\s\S]*?overflow-x:\s*hidden/)
  const workspace = await source('src/views/SubjectWorkspace/index.vue')
  assert.match(workspace, /DocumentProcessingDot/)
  assert.match(workspace, /DocumentNotReadyDialog/)
  assert.match(workspace, /showProcessingRequired/)
  assert.match(workspace, /selectedFile\.ingestionStatus === 'FAILED'/)
  assert.match(workspace, /handleRetryFileProcessing\(selectedFile\.id\)/)
})

test('processing center shows current server indexing and failures after local READY, and keeps paused drafts actionable', async () => {
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  const projection = center.slice(center.indexOf('const pausedDraftSourceIds ='), center.indexOf('const sourceActionErrors ='))
  const sourceStore = { sources: [
    { id: 'file-indexing', type: 'FILE', ingestionStatus: 'INDEXING', ingestionRevision: 'current' },
    { id: 'file-failed', type: 'FILE', ingestionStatus: 'FAILED', ingestionRevision: 'current' },
    { id: 'file-draft', type: 'FILE', ingestionStatus: 'AWAITING_CLIENT' },
    { id: 'file-uploading', type: 'FILE', ingestionStatus: 'AWAITING_CLIENT', ingestionRevision: 'current' },
  ] }
  const store = {
    jobs: [
      { sourceId: 'file-indexing', ingestionRevision: 'old', phase: 'FAILED_LOCAL' },
      { sourceId: 'file-indexing', ingestionRevision: 'current', phase: 'READY' },
      { sourceId: 'file-failed', ingestionRevision: 'current', phase: 'READY' },
      { sourceId: 'file-draft', ingestionRevision: 'old', phase: 'FAILED_LOCAL' },
      { sourceId: 'file-uploading', ingestionRevision: 'current', phase: 'UPLOADING' },
    ],
    pausedDraftSourceIds: ['file-draft'],
  }
  const result = runInNewContext(`${projection}
    JSON.stringify({
      server: serverProcessingSources.value.map((source) => source.id),
      jobs: jobs.value.map((job) => job.sourceId),
      drafts: pausedDraftSourceIds.value,
    })`, { store, sourceStore, computed: (read) => ({ get value() { return read() } }) })

  assert.deepEqual(JSON.parse(result), {
    server: ['file-indexing', 'file-failed'],
    jobs: ['file-uploading'],
    drafts: ['file-draft'],
  })
})

test('manual resume does not read or schedule after logout, account/device switch, or scheduler replacement during sync', async () => {
  const variants = [
    ['logout', (scope) => { scope.authenticated = false }],
    ['account switch', (scope) => { scope.userId = 'user-2' }],
    ['device switch', (scope) => { scope.deviceId = 'device-2' }],
    ['scheduler replacement', (scope) => { scope.scheduler = {} }],
  ]

  for (const [name, changeScope] of variants) {
    const current = { authenticated: true, userId: 'user-1', deviceId: 'device-1', sessionId: 'session-1', scheduler: {} }
    const expected = { ...current }
    let releaseSync
    let startSync
    const syncGate = new Promise((resolve) => { releaseSync = resolve })
    const syncStarted = new Promise((resolve) => { startSync = resolve })
    let reads = 0
    let schedules = 0
    let notFoundFence = true
    const attempt = runManualSourceResume({
      isScopeCurrent: () => current.authenticated
        && current.userId === expected.userId
        && current.deviceId === expected.deviceId
        && current.sessionId === expected.sessionId
        && current.scheduler === expected.scheduler,
      flushSync: async () => { startSync(); await syncGate },
      readLocalSource: async () => { reads += 1; return { syncStatus: 'synced' } },
      assertSourceSynced: (source) => { assert.equal(source?.syncStatus, 'synced') },
      schedule: async () => { schedules += 1; notFoundFence = false; return { status: 'READY' } },
    })
    await syncStarted
    changeScope(current)
    releaseSync()

    await assert.rejects(attempt, /DOCUMENT_PROCESSING_SCOPE_CHANGED/, name)
    assert.equal(reads, 0, `${name}: must not read a different scope`)
    assert.equal(schedules, 0, `${name}: must not invoke the replacement scheduler`)
    assert.equal(notFoundFence, true, `${name}: must not clear the scheduler's cached not-found fence`)
  }
})

test('manual resume exception labels allow known errors and never echo unknown details', () => {
  assert.equal(resumeActionErrorMessage(new Error('SOURCE_SYNC_CONFLICT'), 'sync')['zh-CN'], '资料同步发生版本冲突，请刷新后重试。')
  assert.equal(resumeActionErrorMessage({ status: 503, detail: 'server-secret /private/path' }, 'schedule')['zh-CN'], '服务暂时不可用，请稍后重试。')
  const unknown = resumeActionErrorMessage(new Error('parser-token /private/path/source.pdf'), 'schedule')['zh-CN']
  assert.equal(unknown, '本机处理暂未启动，请刷新后重试。')
  assert.doesNotMatch(unknown, /parser-token|private\/path|source\.pdf/)
})

test('DocumentProcessingStore.start schedules by Source instead of starting the Runner directly', async () => {
  setActivePinia(createPinia())
  const store = useDocumentProcessingStore()
  const calls = []
  store.attachRunner({
    list: async () => [{ jobId: 'job-1', sourceId: 'source-1', phase: 'QUEUED' }],
    start: async () => { calls.push('runner.start') },
  })
  store.attachScheduler({
    schedule: async (sourceId) => { calls.push(`scheduler.schedule:${sourceId}`) },
  })

  await store.start('job-1')

  assert.deepEqual(calls, ['scheduler.schedule:source-1'])
})

test('DocumentProcessingStore.resumePending routes recoverable jobs through the Source scheduler', async () => {
  setActivePinia(createPinia())
  const store = useDocumentProcessingStore()
  const calls = []
  store.attachRunner({
    list: async () => [
      { jobId: 'job-1', sourceId: 'source-1', phase: 'QUEUED' },
      { jobId: 'job-2', sourceId: 'source-2', phase: 'FAILED_LOCAL' },
      { jobId: 'job-3', sourceId: 'source-3', phase: 'PAUSED_NETWORK' },
    ],
    resumePending: async () => { calls.push('runner.resumePending') },
  })
  store.attachScheduler({
    resume: async (sourceIds) => { calls.push(`scheduler.resume:${sourceIds.join(',')}`) },
  })

  await store.resumePending()

  assert.deepEqual(calls, ['scheduler.resume:source-1'])
})

test('Source row prefers local OCR page progress and falls back to its existing detail label', async () => {
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  assert.match(center, /import type \{ SourceFileModel \} from ['"]@\/services\/domainMappers['"]/
  )
  assert.match(center, /const sourceDetail = \(source: SourceFileModel\): string => \{[\s\S]*const progress = store\.localOcrProgressBySource\[source\.id\][\s\S]*return progress[\s\S]*t\(messages\.ocrProgress, \{ current: progress\.currentPage, total: progress\.totalPages \}\)[\s\S]*sourceDetailLabel\(source\.ingestionStatus\)/
  )
  assert.match(center, /<span v-else>\{\{ sourceDetail\(source\) \}\}<\/span>/
  )
  assert.doesNotMatch(center, /<DocumentProcessingProgress\b|class="[^"]*processing-progress[^"]*"/)
})

test('OCR diagnostics formatter exposes safe progress and empty-page warning', () => {
  const formatted = formatOcrDiagnostics({
    phase: 'OCR_RUNNING',
    checkpoint: {
      pageNumber: 2,
      blockOrdinal: 1,
      diagnostic: {
        pageNumber: 2,
        totalPages: 5,
        imageBytes: 2048,
        rawLineCount: 0,
        normalizedLineCount: 0,
        totalMs: 120,
        outcome: 'empty',
      },
    },
    errorCode: null,
    errorDetail: null,
  })
  assert.equal(formatted.progressLabel, '正在识别第 2/5 页')
  assert.equal(formatted.warning, '第 2/5 页未识别到文字')
  assert.match(formatted.clipboardText, /本页结果：未识别到文字/)
  assert.match(formatted.clipboardText, /图片大小：2048 bytes/)
})

test('OCR diagnostics formatter exposes running page details', () => {
  const formatted = formatOcrDiagnostics({
    phase: 'OCR_RUNNING',
    checkpoint: { pageNumber: 3, blockOrdinal: 0, diagnostic: { pageNumber: 3, totalPages: 8, imageBytes: 99, outcome: 'running' } },
  })
  assert.equal(formatted.progressLabel, '正在识别第 3/8 页')
  assert.equal(formatted.warning, null)
  assert.equal(formatted.rows.find((row) => row.label === '本页结果')?.value, '识别中')
})

test('OCR diagnostics formatter exposes allowlisted failure detail', () => {
  const formatted = formatOcrDiagnostics({
    phase: 'FAILED_LOCAL', checkpoint: { pageNumber: 1, blockOrdinal: 0 },
    errorCode: 'OCR_TIMEOUT', errorDetail: 'sidecar timeout',
  })
  assert.equal(formatted.errorDetail, 'sidecar timeout')
  assert.match(formatted.clipboardText, /错误代码：OCR_TIMEOUT/)
  assert.match(formatted.clipboardText, /错误说明：sidecar timeout/)
})

test('OCR diagnostics localizes exact parsed-document upload failure tokens', () => {
  const labels = {
    connect: '连接失败',
    timeout: '请求超时',
    body: '响应体传输失败',
    request: '请求失败',
    client: '客户端传输失败',
    'retryable-response': '服务暂时不可用',
  }
  for (const [reason, label] of Object.entries(labels)) {
    const formatted = formatOcrDiagnostics({
      phase: 'PAUSED_NETWORK', checkpoint: null,
      errorCode: 'NETWORK_OFFLINE',
      errorDetail: `PARSED_DOCUMENT_UPLOAD_PAUSED:upload:${reason}`,
    })
    assert.equal(formatted.errorDetail, label)
    assert.match(formatted.clipboardText, new RegExp(`错误说明：${label}`))
    assert.doesNotMatch(formatted.clipboardText, /PARSED_DOCUMENT_UPLOAD_PAUSED/)
  }
})

test('OCR diagnostics rejects malformed upload details without echoing them', () => {
  const formatted = formatOcrDiagnostics({
    phase: 'PAUSED_NETWORK', checkpoint: null,
    errorCode: 'NETWORK_OFFLINE',
    errorDetail: 'PARSED_DOCUMENT_UPLOAD_PAUSED:upload:connect https://storage.example/upload?sig=secret Authorization:Bearer token',
  })
  assert.equal(formatted.errorDetail, '上传暂时无法继续，请稍后重试')
  assert.doesNotMatch(formatted.clipboardText, /storage\.example|sig=secret|Authorization|Bearer|PARSED_DOCUMENT_UPLOAD_PAUSED/)
})

test('clipboard boundary handles resolve, reject, unsupported writers, and LAN HTTP execCommand fallback', async (t) => {
  let copied = ''
  assert.equal(await copyOcrDiagnostics('safe', async (text) => { copied = text }), 'copied')
  assert.equal(copied, 'safe')
  assert.equal(await copyOcrDiagnostics('safe', async () => { throw new Error('denied') }), 'failed')
  assert.equal(await copyOcrDiagnostics('safe', undefined), 'failed')

  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })

  let appendedEl = null
  let execCopyCalled = 0
  const fakeBody = {
    appendChild(el) { appendedEl = el },
    removeChild(el) { if (appendedEl === el) appendedEl = null },
  }
  globalThis.window = { isSecureContext: false, getSelection: () => null }
  globalThis.document = {
    activeElement: null,
    body: fakeBody,
    createElement() {
      return {
        value: '',
        style: {},
        setAttribute() {},
        select() {},
        setSelectionRange() {},
      }
    },
    execCommand(cmd) {
      if (cmd === 'copy') {
        execCopyCalled += 1
        copied = appendedEl?.value ?? ''
        return true
      }
      return false
    },
  }

  assert.equal(await copyOcrDiagnostics('lan-diag'), 'copied')
  assert.equal(execCopyCalled, 1)
  assert.equal(copied, 'lan-diag')
})

test('copy feedback stays isolated by job id', () => {
  const first = updateCopyFeedback({}, 'job-a', 'copied')
  const second = updateCopyFeedback(first, 'job-b', 'failed')
  assert.deepEqual(second, { 'job-a': 'copied', 'job-b': 'failed' })
})

test('OCR diagnostics formatter ignores unknown raw keys', () => {
  const formatted = formatOcrDiagnostics({
    phase: 'FAILED_LOCAL',
    checkpoint: {
      pageNumber: 1,
      blockOrdinal: 0,
      diagnostic: {
        pageNumber: 1,
        totalPages: 1,
        imageBytes: 12,
        outcome: 'failed',
        secret: 'do-not-render',
        rawJson: '{"token":"do-not-render"}',
      },
    },
    errorCode: 'OCR_SIDECAR_UNAVAILABLE',
    errorDetail: '模型启动失败',
    raw: { token: 'do-not-render' },
  })
  assert.doesNotMatch(formatted.clipboardText, /do-not-render|rawJson|secret|token/)
  assert.match(formatted.clipboardText, /错误代码：OCR_SIDECAR_UNAVAILABLE/)
})

test('processing center has accessible disclosure and guarded copy action', async () => {
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  assert.match(center, /<details/)
  assert.match(center, /复制诊断/)
  assert.match(center, /copyOcrDiagnostics/)
  assert.match(center, /catch/)
  assert.match(center, /aria-expanded|summary/)
})

test('processing center and dot exclude soft-deleted sources and stale jobs while showing paused drafts', async () => {
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  const projection = center.slice(center.indexOf('const pausedDraftSourceIds ='), center.indexOf('const sourceActionErrors ='))
  const sourceStore = {
    sources: [
      { id: 'file-deleted', type: 'FILE', ingestionStatus: 'FAILED', ingestionRevision: 'r1', deletedAt: '2026-11-30T00:00:00Z' },
      { id: 'file-ready-stale-draft', type: 'FILE', ingestionStatus: 'READY', ingestionRevision: 'r2', deletedAt: null },
      { id: 'file-ready-stale-job', type: 'FILE', ingestionStatus: 'READY', ingestionRevision: 'r4', deletedAt: null },
      { id: 'file-active-draft', type: 'FILE', ingestionStatus: 'AWAITING_CLIENT', ingestionRevision: 'r1', deletedAt: null },
      { id: 'file-active-job', type: 'FILE', ingestionStatus: 'INDEXING', ingestionRevision: 'r3', deletedAt: null },
    ],
  }
  const store = {
    jobs: [
      { sourceId: 'file-deleted', ingestionRevision: 'r1', phase: 'FAILED_LOCAL' },
      { sourceId: 'file-ready-stale-job', ingestionRevision: 'r4', phase: 'FAILED_LOCAL' },
      { sourceId: 'file-active-job', ingestionRevision: 'r2', phase: 'FAILED_LOCAL' },
      { sourceId: 'file-active-job', ingestionRevision: 'r3', phase: 'OCR_RUNNING' },
    ],
    pausedDraftSourceIds: ['file-deleted', 'file-ready-stale-draft', 'file-active-draft'],
  }

  const centerResult = JSON.parse(runInNewContext(`${projection}
    JSON.stringify({
      server: serverProcessingSources.value.map((s) => s.id),
      jobs: jobs.value.map((j) => j.sourceId + ':' + j.ingestionRevision),
      drafts: pausedDraftSourceIds.value,
    })`, { store, sourceStore, computed: (read) => ({ get value() { return read() } }) }))

  assert.deepEqual(centerResult.server, [])
  assert.deepEqual(centerResult.jobs.map((x) => x.trim()), ['file-active-job:r3'])
  assert.deepEqual(centerResult.drafts, ['file-active-draft'])

  const dot = await source('src/components/documentProcessing/DocumentProcessingDot.vue')
  const dotLogic = dot.slice(dot.indexOf('const source ='), dot.indexOf('const label ='))
  const evalDot = (sourceId) => runInNewContext(`
    const props = ${JSON.stringify({ sourceId })};
    ${dotLogic}
    JSON.stringify({ visible: visible.value, failed: failed.value })
  `, {
    store,
    sourceStore,
    computed: (read) => ({ get value() { return read() } }),
  })

  assert.deepEqual(JSON.parse(evalDot('file-deleted')), { visible: false, failed: false })
  assert.deepEqual(JSON.parse(evalDot('file-ready-stale-draft')), { visible: false, failed: false })
  assert.deepEqual(JSON.parse(evalDot('file-ready-stale-job')), { visible: false, failed: false })
  assert.deepEqual(JSON.parse(evalDot('file-active-draft')), { visible: true, failed: false })
  assert.deepEqual(JSON.parse(evalDot('file-active-job')), { visible: true, failed: false })
})

test('shared processing dot polling starts when runner attaches after dot mounts and stops cleanly', async (t) => {
  const { setImmediate: nextTurn } = await import('node:timers/promises')
  t.mock.timers.enable({ apis: ['setInterval'] })
  setActivePinia(createPinia())
  const store = useDocumentProcessingStore()
  const dotKey = Symbol('pre-runner-dot')
  let listCalls = 0

  try {
    store.setProcessingDotActive(dotKey, true, false)
    t.mock.timers.tick(5000)
    await nextTurn()
    assert.equal(listCalls, 0)

    store.attachRunner({
      list: async () => {
        listCalls += 1
        return []
      },
    })

    t.mock.timers.tick(2500)
    await nextTurn()
    assert.equal(listCalls, 1)

    t.mock.timers.tick(2500)
    await nextTurn()
    assert.equal(listCalls, 2)

    store.setProcessingDotActive(dotKey, false, false)
    t.mock.timers.tick(5000)
    await nextTurn()
    assert.equal(listCalls, 2)
  } finally {
    store.attachRunner(null)
  }
})

test('shared processing dot polling stays single-timer and stops cleanly under per-call action proxy wrapping and scope disposal', async (t) => {
  const { setImmediate: nextTurn } = await import('node:timers/promises')
  const { createApp } = await import('vue')
  t.mock.timers.enable({ apis: ['setInterval'] })
  const pinia = createPinia()
  createApp({ render: () => null }).use(pinia)
  // Mimic Pinia dev-mode devtoolsPlugin patchActionForGrouping passing a fresh Proxy as `this` per action call.
  pinia.use(({ store, options }) => {
    const originals = Object.fromEntries(
      Object.keys(options.actions || {}).map((actionName) => [actionName, store[actionName]]),
    )
    for (const [actionName, original] of Object.entries(originals)) {
      store[actionName] = function (...args) {
        const trackedStore = new Proxy(store, {
          get: (...proxyArgs) => Reflect.get(...proxyArgs),
          set: (...proxyArgs) => Reflect.set(...proxyArgs),
        })
        return original.apply(trackedStore, args)
      }
    }
  })
  setActivePinia(pinia)
  const store = useDocumentProcessingStore(pinia)
  const dotKey = Symbol('proxy-wrapped-dot')
  let listCalls = 0

  try {
    store.attachRunner({
      list: async () => {
        listCalls += 1
        return []
      },
    })

    for (let i = 0; i < 5; i += 1) {
      store.setProcessingDotActive(dotKey, true, false)
    }

    t.mock.timers.tick(2500)
    await nextTurn()
    assert.equal(listCalls, 1)

    store.setProcessingDotActive(dotKey, false, false)
    t.mock.timers.tick(5000)
    await nextTurn()
    assert.equal(listCalls, 1)

    store.setProcessingDotActive(dotKey, true, false)
    t.mock.timers.tick(2500)
    await nextTurn()
    assert.equal(listCalls, 2)

    pinia._e.stop()
    t.mock.timers.tick(5000)
    await nextTurn()
    assert.equal(listCalls, 2)
  } finally {
    pinia._e.stop()
  }
})

test('DocumentProcessingCenter retrySource deduplicates clicks and fences stale auth-scope errors (A-F7)', async () => {
  const { reactive, ref, watch } = await import('vue')
  const ts = (await import('typescript')).default
  const center = await source('src/components/documentProcessing/DocumentProcessingCenter.vue')
  const scriptMatch = center.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)
  assert.ok(scriptMatch)
  const retrySnippet = center.slice(
    center.indexOf('const sourceActionErrors ='),
    center.indexOf('const jobViews ='),
  )
  const scopeWatch = center.slice(
    center.indexOf('watch('),
    center.indexOf('const sourceName ='),
  )
  const retryFn = center.slice(
    center.indexOf('const retrySource ='),
    center.indexOf('onMounted('),
  )

  const authStore = reactive({
    isAuthenticated: true,
    user: { id: 'user-a' },
    serverDeviceId: 'dev-a',
    sessionId: 'sess-a',
  })
  let rejectRetry = null
  let retryCalls = 0
  let refreshCalls = 0
  const sourceStore = {
    retrySourceProcessing: () => {
      retryCalls += 1
      return new Promise((_resolve, reject) => {
        rejectRetry = reject
      })
    },
  }

  const factory = new Function(
    'ref',
    'watch',
    'authStore',
    'sourceStore',
    'refresh',
    ts.transpile(`
      ${retrySnippet}
      ${scopeWatch}
      ${retryFn}
      return { sourceActionErrors, retryingSourceIds, retrySource }
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  const ctrl = factory(ref, watch, authStore, sourceStore, async () => { refreshCalls += 1 })

  const first = ctrl.retrySource('src-1')
  const dup = ctrl.retrySource('src-1')
  assert.equal(retryCalls, 1)
  assert.equal(ctrl.retryingSourceIds.value.has('src-1'), true)

  // Auth switch clears retryingSourceIds immediately and fences late error/refresh
  authStore.user = { id: 'user-b' }
  assert.equal(ctrl.retryingSourceIds.value.has('src-1'), false)

  rejectRetry(new Error('late error from user-a'))
  await Promise.all([first, dup])
  assert.equal(ctrl.sourceActionErrors.value['src-1'], undefined)
  assert.equal(refreshCalls, 0)
})

test('DocumentProcessingCenter polling gates idle/failed states, hidden tabs, in-flight overlap, and source sync cadence', async (t) => {
  const { reactive, ref } = await import('vue')
  const ts = (await import('typescript')).default
  const center = (await source('src/components/documentProcessing/DocumentProcessingCenter.vue')).replaceAll('\r\n', '\n')

  const timerStart = center.indexOf('let timer:')
  const timerEnd = center.indexOf('\n', center.indexOf('let pollingInFlight =', timerStart)) + 1
  const isActiveStart = center.indexOf('const isActive =')
  const isActiveEnd = center.indexOf('\n', isActiveStart) + 1
  const helperStart = center.indexOf('const hasActiveQueueWork =')
  const tickStart = center.indexOf('const tickQueuePolling =', helperStart)
  const helperEnd = center.indexOf('\n}\n', tickStart) + 3
  const mountedStart = center.indexOf('onMounted(() => {')
  const unmountedStart = center.indexOf('onUnmounted(() => {', mountedStart)
  const mountedEnd = center.indexOf('\n})\n', unmountedStart) + 4

  assert.ok(timerStart >= 0 && timerEnd > timerStart)
  assert.ok(isActiveStart >= 0 && isActiveEnd > isActiveStart)
  assert.ok(helperStart >= 0 && tickStart > helperStart && helperEnd > tickStart)
  assert.ok(mountedStart >= 0 && unmountedStart > mountedStart && mountedEnd > unmountedStart)

  t.mock.timers.enable({ apis: ['setInterval'] })
  let storeRefreshCalls = 0
  let sourceRefreshCalls = 0
  let mountRefreshCalls = 0
  let resolveStoreRefresh = null
  const mockDocument = { visibilityState: 'visible' }
  const jobs = ref([])
  const serverProcessingSources = ref([])
  const store = reactive({
    hasPendingJobs: false,
    refresh: () => {
      storeRefreshCalls += 1
      return new Promise((resolve) => {
        resolveStoreRefresh = resolve
      })
    },
  })

  let mountedCb = null
  let unmountedCb = null
  const onMounted = (fn) => { mountedCb = fn }
  const onUnmounted = (fn) => { unmountedCb = fn }
  const refresh = async () => { mountRefreshCalls += 1 }
  const refreshSources = async () => { sourceRefreshCalls += 1 }

  const factory = new Function(
    'store',
    'jobs',
    'serverProcessingSources',
    'document',
    'onMounted',
    'onUnmounted',
    'refresh',
    'refreshSources',
    ts.transpile(`
      ${center.slice(timerStart, timerEnd)}
      ${center.slice(isActiveStart, isActiveEnd)}
      ${center.slice(helperStart, helperEnd)}
      ${center.slice(mountedStart, mountedEnd)}
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  factory(store, jobs, serverProcessingSources, mockDocument, onMounted, onUnmounted, refresh, refreshSources)
  const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve))

  mountedCb()
  assert.equal(mountRefreshCalls, 1)

  t.mock.timers.tick(6000)
  assert.equal(storeRefreshCalls, 0)
  assert.equal(sourceRefreshCalls, 0)

  jobs.value = [
    { sourceId: 's-fail-local', phase: 'FAILED_LOCAL' },
    { sourceId: 's-fail-srv', phase: 'FAILED_SERVER' },
  ]
  serverProcessingSources.value = [{ id: 's-failed', ingestionStatus: 'FAILED' }]
  t.mock.timers.tick(6000)
  assert.equal(storeRefreshCalls, 0)
  assert.equal(sourceRefreshCalls, 0)

  jobs.value = [{ sourceId: 's-active', phase: 'PARSING' }]
  mockDocument.visibilityState = 'hidden'
  t.mock.timers.tick(1500)
  assert.equal(storeRefreshCalls, 0)

  mockDocument.visibilityState = 'visible'
  serverProcessingSources.value = [{ id: 's-srv', ingestionStatus: 'PARSING' }]
  t.mock.timers.tick(1500)
  assert.equal(storeRefreshCalls, 1)
  assert.equal(sourceRefreshCalls, 0)

  t.mock.timers.tick(3000)
  assert.equal(storeRefreshCalls, 1)

  resolveStoreRefresh()
  await flushMicrotasks()

  for (let i = 0; i < 3; i += 1) {
    t.mock.timers.tick(1500)
    resolveStoreRefresh()
    await flushMicrotasks()
  }
  assert.equal(storeRefreshCalls, 4)
  assert.equal(sourceRefreshCalls, 1)

  unmountedCb()
  t.mock.timers.tick(6000)
  assert.equal(storeRefreshCalls, 4)
})

test('DocumentProcessingStore.cancel routes through scheduler.cancel when attached and falls back to runner.cancel', async () => {
  setActivePinia(createPinia())
  const store = useDocumentProcessingStore()
  const calls = []
  store.attachRunner({
    list: async () => [],
    cancel: async (jobId) => { calls.push(`runner.cancel:${jobId}`) },
  })
  store.attachScheduler({
    schedule: async () => ({ status: 'SKIPPED' }),
    resume: async () => [],
    retry: async () => ({ status: 'SKIPPED' }),
    resumePausedDraft: async () => ({ status: 'SKIPPED' }),
    cancel: async (jobId) => { calls.push(`scheduler.cancel:${jobId}`) },
  })

  await store.cancel('job-sched')
  assert.deepEqual(calls, ['scheduler.cancel:job-sched'])

  store.attachScheduler(null)
  await store.cancel('job-runner')
  assert.deepEqual(calls, ['scheduler.cancel:job-sched', 'runner.cancel:job-runner'])
})
