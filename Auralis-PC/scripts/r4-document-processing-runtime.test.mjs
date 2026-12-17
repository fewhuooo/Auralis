import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import path from 'node:path'
import { register } from 'node:module'

const root = path.resolve(import.meta.dirname, '..')

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}'
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, root).href, context)
  }
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const parentUrl = context.parentURL
    if (parentUrl && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      return nextResolve(new URL(specifier + '.ts', parentUrl).href, context)
    }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
const { createPinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useSourceStore } = await import('../src/store/useSourceStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { getLocalRepository } = await import('../src/services/localDb.ts')
const { DocumentProcessingJobRepository } = await import('../src/services/localRepository.ts')
const { DocumentJobRunner } = await import('../src/services/documentProcessing/DocumentJobRunner.ts')
const { SourceJobScheduler } = await import('../src/services/documentProcessing/sourceJobScheduler.ts')
const { DocumentProcessingRuntime } = await import('../src/services/documentProcessing/runtime.ts')

function sourceModel(id, ingestionStatus) {
  return {
    id,
    subjectId: 'subject-1',
    type: 'FILE',
    name: id,
    filePath: '',
    fileType: 'pdf',
    fileSize: 1,
    catalogJson: '[]',
    blockCount: 0,
    ingestionStatus,
    ingestionRevision: 'revision-1',
    version: 1,
    deletedAt: null,
  }
}

async function source(relativePath) {
  return readFile(path.join(root, relativePath), 'utf8')
}

test('runtime discovers processing Sources once, shares one bounded sync cycle, and stops each terminal state', async () => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-1', username: 'runtime' },
    tokens: { accessToken: 'access', refreshToken: 'refresh' },
    sessionId: 'session-1',
    serverDeviceId: 'device-1',
  })
  const sourceStore = useSourceStore()
  const syncStore = useSyncStore()
  let models = [sourceModel('source-ready', 'INDEXING'), sourceModel('source-failed', 'PARSING'), sourceModel('source-deleted', 'PENDING')]
  sourceStore.sources = models
  let syncCalls = 0
  let hydrateCalls = 0
  let loadSourcesCalls = 0
  syncStore.flushBackground = async () => {
    syncCalls += 1
    models = syncCalls === 1
      ? [sourceModel('source-ready', 'READY'), sourceModel('source-failed', 'FAILED'), sourceModel('source-added-mid-cycle', 'INDEXING')]
      : [sourceModel('source-ready', 'READY'), sourceModel('source-failed', 'FAILED'), sourceModel('source-added-mid-cycle', 'READY')]
    sourceStore.sources = models
  }
  sourceStore.refreshLocalProjection = async () => {
    hydrateCalls += 1
    sourceStore.sources = models
    return models
  }
  sourceStore.loadSources = async () => {
    loadSourcesCalls += 1
    throw new Error('reconciliation must not schedule a second SourceStore sync')
  }

  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 3, sourceReconciliationWaitMs: 0 })
  const resumeIds = []
  runtime.snapshot = {
    userId: 'user-1',
    serverDeviceId: 'device-1',
    runner: null,
    repository: { list: async () => [] },
    scheduler: { resume: async (ids) => { resumeIds.push(ids) } },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }

  await Promise.all([runtime.resumePending(), runtime.resumePending()])
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(resumeIds[0].sort(), ['source-deleted', 'source-failed', 'source-ready'])
  assert.equal(syncCalls, 2, 'one sync per shared cycle, including a Source added mid-cycle')
  assert.equal(hydrateCalls, 2, 'each shared cycle hydrates the local projection once')
  assert.equal(loadSourcesCalls, 0)
  assert.deepEqual(sourceStore.sources.map((source) => source.ingestionStatus), ['READY', 'FAILED', 'READY'])
  runtime.stop()
  authStore.clearSession()
})

test('resumePending does not wait for overview generation before Source reconciliation', async () => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-overview', username: 'overview' },
    tokens: { accessToken: 'access', refreshToken: 'refresh' },
    sessionId: 'session-overview',
    serverDeviceId: 'device-overview',
  })
  const sourceStore = useSourceStore()
  const syncStore = useSyncStore()
  sourceStore.sources = [sourceModel('source-overview', 'INDEXING')]
  let syncCalls = 0
  let resolveOverview
  const overviewPending = new Promise((resolve) => { resolveOverview = resolve })
  syncStore.flushBackground = async () => { syncCalls += 1 }
  sourceStore.refreshLocalProjection = async () => sourceStore.sources

  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  runtime.snapshot = {
    userId: 'user-overview',
    serverDeviceId: 'device-overview',
    runner: null,
    repository: { list: async () => [] },
    scheduler: { resume: async () => {} },
    overviewGeneration: { resumePending: async () => overviewPending, cancelAll() {} },
  }

  const pending = runtime.resumePending()
  const completedBeforeOverview = await Promise.race([
    pending.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 30)),
  ])
  assert.equal(completedBeforeOverview, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(syncCalls, 1)

  resolveOverview()
  await pending
  runtime.stop()
  authStore.clearSession()
})

test('runtime stop cancels a pending reconciliation timer and prevents later sync or hydration', async () => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-1', username: 'runtime' },
    tokens: { accessToken: 'access', refreshToken: 'refresh' },
    sessionId: 'session-1',
    serverDeviceId: 'device-1',
  })
  const sourceStore = useSourceStore()
  const syncStore = useSyncStore()
  const models = [sourceModel('source-stuck', 'INDEXING')]
  sourceStore.sources = models
  let syncCalls = 0
  let hydrateCalls = 0
  syncStore.flushBackground = async () => { syncCalls += 1 }
  sourceStore.refreshLocalProjection = async () => { hydrateCalls += 1; return models }

  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 3, sourceReconciliationWaitMs: 10 })
  runtime.snapshot = {
    userId: 'user-1',
    serverDeviceId: 'device-1',
    runner: null,
    repository: { list: async () => [] },
    scheduler: { resume: async () => {} },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }
  await runtime.resumePending()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(syncCalls, 1)

  runtime.stop()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(syncCalls, 1)
  assert.equal(hydrateCalls, 1)
  authStore.clearSession()
})

test('runtime scope change prevents an old reconciliation cycle from syncing again', async () => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-old', username: 'old' },
    tokens: { accessToken: 'access-old', refreshToken: 'refresh-old' },
    sessionId: 'session-old',
    serverDeviceId: 'device-old',
  })
  const sourceStore = useSourceStore()
  const syncStore = useSyncStore()
  const models = [sourceModel('source-old-scope', 'INDEXING')]
  sourceStore.sources = models
  let syncCalls = 0
  let hydrateCalls = 0
  syncStore.flushBackground = async () => { syncCalls += 1 }
  sourceStore.refreshLocalProjection = async () => { hydrateCalls += 1; return models }

  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 3, sourceReconciliationWaitMs: 10 })
  runtime.snapshot = {
    userId: 'user-old',
    serverDeviceId: 'device-old',
    runner: null,
    repository: { list: async () => [] },
    scheduler: { resume: async () => {} },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }

  await runtime.resumePending()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(syncCalls, 1)
  assert.equal(hydrateCalls, 1)
  authStore.setSession({
    user: { id: 'user-new', username: 'new' },
    tokens: { accessToken: 'access-new', refreshToken: 'refresh-new' },
    sessionId: 'session-new',
    serverDeviceId: 'device-new',
  })
  await new Promise((resolve) => setTimeout(resolve, 30))

  assert.equal(syncCalls, 1)
  assert.equal(hydrateCalls, 1)
  runtime.stop()
  authStore.clearSession()
})

test('resumePending does not start reconciliation after stop during an in-flight repository read', async () => {
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-resume', username: 'resume' },
    tokens: { accessToken: 'access', refreshToken: 'refresh' },
    sessionId: 'session-resume',
    serverDeviceId: 'device-resume',
  })
  let resolveList
  let schedulerCalls = 0
  const runtime = new DocumentProcessingRuntime({ sourceReconciliationWaitMs: 0 })
  runtime.snapshot = {
    userId: 'user-resume',
    serverDeviceId: 'device-resume',
    runner: null,
    repository: { list: async () => new Promise((resolve) => { resolveList = resolve }) },
    scheduler: { resume: async () => { schedulerCalls += 1 } },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }

  const pending = runtime.resumePending()
  await new Promise((resolve) => setTimeout(resolve, 0))
  runtime.stop()
  resolveList([])
  await pending

  assert.equal(schedulerCalls, 0)
})

test('refreshLocalProjection keeps the newer auth scope during a real repository hydration race', async () => {
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
      clear: () => values.clear(),
    },
  })
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'user-scope-a', username: 'scope-a' },
    tokens: { accessToken: 'access-a', refreshToken: 'refresh-a' },
    sessionId: 'session-a',
    serverDeviceId: 'device-a',
  })
  const repository = await getLocalRepository('user-scope-a', 'device-a')
  await repository.upsert('SOURCE', 'source-a', {
    id: 'source-a', subjectId: 'subject-a', type: 'FILE', title: 'A', assetId: 'asset-a',
    outline: '[]', version: 1, createdAt: '2026-09-18', updatedAt: '2026-09-18', ingestionStatus: 'INDEXING',
  }, { version: 1, syncStatus: 'synced' })

  const sourceStore = useSourceStore()
  sourceStore.sources = [sourceModel('visible-a', 'INDEXING')]
  const originalList = repository.list.bind(repository)
  let releaseRead
  repository.list = async (...args) => {
    await new Promise((resolve) => { releaseRead = resolve })
    return originalList(...args)
  }
  const refresh = sourceStore.refreshLocalProjection({ userId: 'user-scope-a', serverDeviceId: 'device-a' })
  for (let attempt = 0; attempt < 10 && !releaseRead; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  authStore.setSession({
    user: { id: 'user-scope-b', username: 'scope-b' },
    tokens: { accessToken: 'access-b', refreshToken: 'refresh-b' },
    sessionId: 'session-b',
    serverDeviceId: 'device-b',
  })
  sourceStore.sources = [sourceModel('visible-b', 'READY')]
  releaseRead()
  await refresh

  assert.deepEqual(sourceStore.sources.map((source) => source.id), ['visible-b'])
  authStore.clearSession()
})

test('runtime parser reopens the same PDF after a retryable package error and the scheduler releases the input', async () => {
  const content = 'BT /F1 12 Tf 40 180 Td (Auralis document retry test) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  const xref = pdf.length
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const file = new File([pdf], 'retry.pdf', { type: 'application/pdf' })
  const sql = await createTestSqlDatabase()
  try {
    const repository = new DocumentProcessingJobRepository('retry-user', 'retry-device', { sql })
    const runtime = new DocumentProcessingRuntime()
    const parserInputs = runtime.parserInputs
    const sourceAssetSha256 = 'c'.repeat(64)
    const parsedText = []
    const runner = new DocumentJobRunner({
      repository,
      parserFactory: (job) => runtime.createParser(job, parserInputs),
      packager: {
        begin: async () => 'retry-package',
        append: async (_packageId, block) => {
          parsedText.push(block.text)
          if (parsedText.length === 1) throw new Error('CACHE_WRITE_FAILED')
        },
        finish: async () => ({
          cacheId: 'retry-cache', envelopeVersion: 1, chunkCount: 1, encryptedBytes: 64,
          plainTextSha256: 'a'.repeat(64), payloadSha256: 'b'.repeat(64), payloadBytes: 32,
          payloadFormat: 'parsed-document-v1', sourceAssetSha256, parserId: 'auralis-document-parser',
          parserVersion: '1.0.0', normalizationVersion: 'nfkc-lf-trim', ocrModelVersion: null,
        }),
      },
    })
    const scheduler = new SourceJobScheduler({
      repository,
      sourceApi: { get: async () => ({ ...sourceModel('retry-source', 'AWAITING_CLIENT'), assetId: 'retry-asset' }) },
      upload: {
        upload: async (jobId) => {
          assert.equal(parserInputs.has(jobId), false)
          await repository.transition(jobId, 'UPLOADING')
          await repository.transition(jobId, 'SERVER_VALIDATING')
          await repository.transition(jobId, 'SERVER_INDEXING')
          await repository.transition(jobId, 'READY')
          return { status: 'READY' }
        },
      },
      downloadAsset: async () => ({ file }),
      hashFile: async () => sourceAssetSha256,
      prepareInput: async (job, _source, input) => { parserInputs.set(job.jobId, input) },
      runJob: (jobId, metadata) => runner.start(jobId, metadata),
      discardPreparedInput: (jobId) => { parserInputs.delete(jobId) },
      idFactory: () => 'retry-job',
    })

    assert.deepEqual(await scheduler.schedule('retry-source'), { status: 'READY', jobId: 'retry-job' })
    assert.deepEqual(parsedText, ['Auralis document retry test', 'Auralis document retry test'])
    assert.equal((await repository.get('retry-job')).attempt, 1)
    assert.equal(parserInputs.size, 0)
  } finally {
    sql.close()
  }
})

test('Tauri document runtime composes the durable repository, parser, package, upload and scheduler', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  for (const dependency of [
    'getDocumentProcessingJobRepository',
    'DocumentJobRunner',
    'SourceJobScheduler',
    'ParsedDocumentUploadCoordinator',
    'documentPackageBegin',
    'documentPackageAppend',
    'documentPackageFinish',
    'documentCacheDelete',
    'parseDocument',
    'TauriOcrAdapter',
    'openPdfDocument',
    'FileViewerParserBridge',
  ]) {
    assert.match(runtime, new RegExp(dependency))
  }
  assert.match(runtime, /sourceStore\.attachDocumentScheduler\(scheduler\)/)
  assert.match(runtime, /processingStore\.attachScheduler\(scheduler\)/)
  assert.match(runtime, /processingStore\.attachRunner\(runner\)/)
  const jobChanged = runtime.match(/onJobChanged:\s*async \(\) => \{([\s\S]*?)\n\s*\},/)
  assert.ok(jobChanged)
  assert.match(jobChanged[1], /processingStore\.refresh\(\)/)
  assert.doesNotMatch(jobChanged[1], /sourceStore\.loadSources\(\)/)
  assert.match(runtime, /parserInputs\.clear\(\)/)
  assert.match(runtime, /await ocrWarmup\(\)/)
  assert.match(runtime, /OCR warmup deferred/)
  assert.doesNotMatch(runtime, /localStorage\.setItem|uploadUrl\s*:/)
})

test('runtime wires accepted document completion to one background read sync request', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  const upload = runtime.match(/const upload = new ParsedDocumentUploadCoordinator\(\{([\s\S]*?)\n\s*\}\)/)
  assert.ok(upload)
  assert.match(upload[1], /onCompleteAccepted\s*:/)
  assert.match(upload[1], /useSyncStore\(\)\.requestBackgroundSync\(['"]read['"]\)/)
  assert.doesNotMatch(upload[1], /triggerSync|loadSources|sourceApi|repository\.transition/)
})

test('runtime passes parser progress into the durable document runner', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  assert.match(runtime, /parseDocument\(input, sink, \{\s*onProgress,\s*signal\s*\}\)/)
})

test('runtime forwards the scheduler-owned Asset SHA without hashing the parser input again', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  const runJob = runtime.match(/runJob:\s*async \(jobId, metadata\) => \{([\s\S]*?)\r?\n\s*\},\r?\n\s*cancelJob/)
  assert.ok(runJob)
  assert.match(runJob[1], /sourceAssetSha256:\s*metadata\.sourceAssetSha256/)
  assert.doesNotMatch(runJob[1], /sha256File\(/)
})

test('runtime uses the owner-scoped local-first Asset input resolver for parser and online fallback paths', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  assert.match(runtime, /resolveLocalInput:[\s\S]*assetStore\.resolveLocalFile\(/)
  assert.match(runtime, /downloadAsset:[\s\S]*assetStore\.resolveSourceInput\(/)
  assert.match(runtime, /expectedAssetSha256:[\s\S]*assetStore\.getAssetSha256\(/)
  assert.doesNotMatch(runtime, /assetStore\.getLocalFile\(/)
})

test('Tauri document runtime flushes pending sync mutations before bootstrapping sources', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  assert.match(runtime, /import\s+\{\s*useSyncStore\s*\}\s+from\s+'@\/store\/useSyncStore'/)
  const syncIndex = runtime.indexOf("await useSyncStore().flushBackground(['asset', 'core'])")
  const sourceBootstrapIndex = runtime.indexOf('await sourceStore.loadSources().catch', syncIndex)
  assert.ok(syncIndex >= 0, 'runtime must attempt an initial sync cycle')
  assert.ok(sourceBootstrapIndex > syncIndex, 'source bootstrap must run after the initial sync attempt')
})

test('Tauri document runtime initializes encryption before creating document packages', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  assert.match(runtime, /import\s+\{\s*e2ee\s*\}\s+from\s+'@\/api\/e2ee'/)
  assert.match(runtime, /private async ensureEncryptionReady\(repository: DocumentProcessingJobRepository\)/)
  assert.match(runtime, /jobs\.some\(\(job\) => job\.payloadCacheId !== null \|\| job\.payloadReceipt !== null\)/)
  assert.match(runtime, /DOCUMENT_ENCRYPTION_KEY_RECOVERY_REQUIRED/)
  assert.match(runtime, /const initialized = await e2ee\.initialize\(\)/)
  assert.match(runtime, /DOCUMENT_ENCRYPTION_INITIALIZATION_FAILED/)

  const encryptionIndex = runtime.indexOf('await this.ensureEncryptionReady(repository)')
  const packagerIndex = runtime.indexOf('const packager = {', encryptionIndex)
  assert.ok(encryptionIndex >= 0, 'runtime must initialize encryption before composing the runner')
  assert.ok(packagerIndex > encryptionIndex, 'package commands must be composed after encryption initialization')
})

test('native package creation guarantees a master key at the Rust security boundary', async () => {
  const crypto = await source('src-tauri/src/crypto.rs')
  const packager = await source('src-tauri/src/document_packager.rs')
  assert.match(crypto, /pub\(crate\) fn ensure_master_key_bytes\(\) -> Result<\[u8; MASTER_KEY_BYTES\], String>/)
  assert.match(crypto, /Err\(keyring::Error::NoEntry\)/)
  assert.match(packager, /fn store_for_new_package\(&self\) -> Result<DocumentCacheStore, String> \{[\s\S]*crypto::ensure_master_key_bytes\(\)/)
  assert.match(packager, /document_package_begin[\s\S]*PackageBuilder::begin\(state\.store_for_new_package\(\)\?/)
})

test('Cargo enables the Windows-native keyring backend without changing the master-key identity', async () => {
  const cargo = await source('src-tauri/Cargo.toml')
  assert.match(cargo, /keyring\s*=\s*\{\s*version\s*=\s*"3"\s*,\s*features\s*=\s*\[\s*"windows-native"\s*\]\s*\}/)
  const crypto = await source('src-tauri/src/crypto.rs')
  assert.match(crypto, /const KEYRING_SERVICE:\s*&str\s*=\s*"auralis"/)
  assert.match(crypto, /const KEYRING_USER:\s*&str\s*=\s*"master_key"/)
})

test('Rust runtime test verifies native keyring persistence across fresh entries', async () => {
  const crypto = await source('src-tauri/src/crypto.rs')
  assert.match(crypto, /#\[cfg\(windows\)\][\s\S]*#\[test\][\s\S]*keyring_persists_across_fresh_entries/)
  assert.match(crypto, /Entry::new\(&service,\s*&user\)/)
  assert.match(crypto, /first[\s\S]*set_password\(&secret\)/)
  assert.match(crypto, /second[\s\S]*get_password\(\)/)
  assert.match(crypto, /delete_credential\(\)/)
})

test('Tauri SQL capability permits durable document job writes', async () => {
  const capability = JSON.parse(await source('src-tauri/capabilities/default.json'))
  assert.ok(capability.permissions.includes('sql:allow-execute'))
})

test('App mounts one hidden parser host and starts/stops document runtime with auth', async () => {
  const app = await source('src/App.vue')
  const host = await source('src/services/documentParser/backgroundParserHost.ts')
  assert.match(app, /BackgroundParserHost ref="backgroundParserHost"/)
  assert.match(app, /setBackgroundParserHost\(backgroundParserHost\.value\)/)
  assert.match(app, /documentProcessingRuntime\.start\(\)/)
  assert.match(app, /documentProcessingRuntime\.stop\(\)/)
  assert.match(host, /getBackgroundParserHost/)
  assert.match(host, /setBackgroundParserHost/)
})

test('public auth routes do not mount the authenticated shell or trigger sidebar requests', async () => {
  const app = await source('src/App.vue')
  const sidebar = await source('src/components/layout/AppSidebar.vue')
  const router = await source('src/router/index.ts')
  const login = await source('src/views/Login/index.vue')
  const authStore = await source('src/store/useAuthStore.ts')

  assert.match(app, /const route = useRoute\(\)/)
  assert.match(app, /isAuthenticatedRoute/)
  assert.match(app, /v-if="isAuthenticatedRoute"[\s\S]*AppSidebar/)
  assert.match(sidebar, /const authStore = useAuthStore\(\)/)
  assert.match(sidebar, /if \(!authStore\.isAuthenticated\) return/)
  assert.match(sidebar, /try \{[\s\S]*subjectStore\.loadSubjects\(\)[\s\S]*catch \(/)
  assert.match(router, /const hasSession = authStore\.isAuthenticated/)
  assert.match(login, /if \(authStore\.isAuthenticated\)/)
  assert.match(authStore, /isAuthenticated = computed\(\(\) => Boolean\([\s\S]*serverDeviceId\.value[\s\S]*\)\)/)
})

test('Office bitmap fallback reports unsupported input when the renderer has no page count', async () => {
  const runtime = await source('src/services/documentProcessing/runtime.ts')
  assert.doesNotMatch(runtime, /OFFICE_PAGE_COUNT_UNAVAILABLE/)
  assert.match(runtime, /throw new Error\('DOCUMENT_FILE_TYPE_UNSUPPORTED'\)/)
})

test('useDocumentProcessingStore clears jobs, OCR progress, and paused drafts on detach/reset and refreshes them on resumePending', async () => {
  const { useDocumentProcessingStore } = await import('../src/store/useDocumentProcessingStore.ts')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')

  setActivePinia(createPinia())
  const docStore = useDocumentProcessingStore()

  let currentPhase = 'OCR_RUNNING'
  let currentPaused = false
  docStore.attachRunner({
    list: async () => [{ jobId: 'job-1', sourceId: 'src-1', ingestionRevision: 'rev-1', phase: currentPhase }],
    pauseForNetwork: async () => {},
    cancel: async () => {},
  })
  docStore.attachScheduler({
    schedule: async () => ({ status: 'STARTED' }),
    resume: async () => {},
    retry: async () => ({ status: 'STARTED' }),
    resumePausedDraft: async () => ({ status: 'PAUSED_NETWORK' }),
  })
  docStore.attachLocalOcrProgressReader({
    list: async () => [{
      localSourceId: 'src-1',
      attempt: 1,
      localContentRevision: 'local-1',
      checkpointJson: currentPaused ? null : JSON.stringify({ type: 'before-recognize', pageNumber: 2, totalPages: 5 }),
      pausedDraft: currentPaused,
    }],
  })

  await docStore.refresh()
  assert.equal(docStore.jobs.length, 1)
  assert.deepEqual(docStore.localOcrProgressBySource['src-1'], { currentPage: 2, totalPages: 5 })
  assert.deepEqual(docStore.pausedDraftSourceIds, [])

  currentPaused = true
  docStore.lastError = 'stale error'
  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  const authStore = useAuthStore()
  authStore.setSession({
    user: { id: 'doc-reset-user', username: 'doc-tester' },
    tokens: { accessToken: 'acc', refreshToken: 'ref' },
    sessionId: 'sess-doc-1',
    serverDeviceId: 'dev-doc-1',
  })
  runtime.snapshot = {
    userId: 'doc-reset-user',
    serverDeviceId: 'dev-doc-1',
    runner: docStore.runner,
    repository: { list: async () => [{ jobId: 'job-1', sourceId: 'src-1', ingestionRevision: 'rev-1', phase: 'PAUSED_NETWORK' }] },
    scheduler: { resume: async () => {} },
    overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
  }
  await runtime.resumePending()
  assert.deepEqual(docStore.pausedDraftSourceIds, ['src-1'])
  assert.deepEqual(docStore.localOcrProgressBySource, {})

  docStore.resetLocalState()
  assert.deepEqual(docStore.jobs, [])
  assert.deepEqual(docStore.pausedDraftSourceIds, [])
  assert.deepEqual(docStore.localOcrProgressBySource, {})
  assert.equal(docStore.lastError, null)

  await docStore.refresh()
  assert.deepEqual(docStore.pausedDraftSourceIds, ['src-1'])
  docStore.attachRunner(null)
  assert.deepEqual(docStore.jobs, [])
  assert.deepEqual(docStore.pausedDraftSourceIds, [])
  assert.deepEqual(docStore.localOcrProgressBySource, {})
  assert.equal(docStore.lastError, null)

  publishProjectionChange({ origin: 'reset', resourceTypes: new Set(['SOURCE']) })
  runtime.stop()
  authStore.clearSession()
})

test('DocumentProcessingRuntime.stopForReset drains SourceJobScheduler resume loop and fences early startup resets', async () => {
  const { e2ee } = await import('../src/api/e2ee.ts')
  const { resetOverviewScopeLifecycle } = await import('../src/services/overviewRepository.ts')
  const { getLocalRepository } = await import('../src/services/localDb.ts')

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const userId = `runtime-stop-reset-${Date.now()}`
  const serverDeviceId = `dev-stop-reset-${Date.now()}`
  authStore.setSession({
    user: { id: userId, username: 'runtime-stop' },
    tokens: { accessToken: 'acc', refreshToken: 'ref' },
    sessionId: 'sess-rt-1',
    serverDeviceId,
  })
  const syncStore = useSyncStore()
  const storageMap = new Map()
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalIsEnabled = e2ee.isEnabled
  const originalInit = e2ee.initialize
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
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  })

  try {
    // 1. Active snapshot with SourceJobScheduler.resume(['src-1', 'src-2']) mid-flight on sourceApi.get
    const scheduledSources = []
    let src1Started
    let releaseSrc1Get
    const waitSrc1Started = new Promise((res) => { src1Started = res })
    const src1GetBlocked = new Promise((res) => { releaseSrc1Get = res })
    let repoCreateCalls = 0
    let failCalls = 0
    const repository = {
      list: async () => [],
      get: async () => null,
      create: async () => {
        repoCreateCalls += 1
        throw new Error('NO_CREATE_AFTER_STOP')
      },
      transition: async () => {
        failCalls += 1
        throw new Error('NO_TRANSITION_AFTER_STOP')
      },
    }
    const scheduler = new SourceJobScheduler({
      repository,
      sourceApi: {
        get: async (sourceId) => {
          scheduledSources.push(sourceId)
          if (sourceId === 'src-1') {
            src1Started()
            await src1GetBlocked
            return sourceModel('src-1', 'AWAITING_CLIENT')
          }
          return sourceModel(sourceId, 'AWAITING_CLIENT')
        },
      },
      upload: { async upload() {} },
      downloadAsset: async () => ({ file: new File(['x'], 'x.pdf') }),
      hashFile: async () => 'a'.repeat(64),
      prepareInput: async () => {},
      runJob: async () => {},
    })
    const runner = new DocumentJobRunner({
      repository,
      packager: { begin: async () => 'p', append: async () => {}, finish: async () => ({}) },
      parserFactory: async () => async () => {},
    })
    const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
    runtime.snapshot = {
      userId,
      serverDeviceId,
      repository,
      runner,
      localParsedCoordinator: { cancelAllActive: async () => {} },
      scheduler,
      overviewGeneration: { resumePending: async () => {}, cancelAll() {} },
    }

    const resumePromise = scheduler.resume(['src-1', 'src-2'])
    await waitSrc1Started

    let stopResolved = false
    const stopPromise = runtime.stopForReset({ userId, serverDeviceId }).then((restartFn) => {
      stopResolved = true
      return restartFn
    })
    await Promise.resolve()
    assert.equal(stopResolved, false, 'stopForReset must wait for in-flight scheduler sourceApi.get to drain')

    releaseSrc1Get()
    const [resumeResults, restartFn] = await Promise.all([resumePromise, stopPromise])
    assert.equal(stopResolved, true)
    assert.deepEqual(scheduledSources, ['src-1'], 'stopped scheduler must NOT proceed to src-2')
    assert.equal(resumeResults.length, 1)
    assert.equal(resumeResults[0].reason, 'SCHEDULER_STOPPED')
    assert.equal(repoCreateCalls, 0)
    assert.equal(failCalls, 0)
    assert.equal(typeof restartFn, 'function')

    // 2. Early startInternal phase before this.key is set still registers offlineResetRuntimeHooks
    let e2eeEntered
    let releaseE2ee
    let e2eeInitCalls = 0
    const waitE2eeEntered = new Promise((res) => { e2eeEntered = res })
    const e2eeBlocked = new Promise((res) => { releaseE2ee = res })
    await getLocalRepository(userId, serverDeviceId)
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        __TAURI__: true,
        localStorage: globalThis.localStorage,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true },
      },
    })
    e2ee.isEnabled = async () => true
    e2ee.initialize = async () => {
      e2eeInitCalls += 1
      if (e2eeInitCalls === 1) {
        e2eeEntered()
        await e2eeBlocked
      }
      return true
    }

    const earlyRuntime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
    const startPromise = earlyRuntime.start()
    await waitE2eeEntered

    const earlyResetPromise = syncStore.resetOfflineData()
    releaseE2ee()
    await Promise.all([startPromise, earlyResetPromise])
    await new Promise((res) => setTimeout(res, 10))
    assert.ok(e2eeInitCalls >= 2, 'resetOfflineData must abort initial early start AND restart runtime afterward')
    earlyRuntime.stop()
    resetOverviewScopeLifecycle(userId, serverDeviceId)
  } finally {
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInit
    authStore.clearSession()
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
  }
})

test('DocumentProcessingRuntime wires native abort, deleteCache, and upload cancel commands into live components (A12/A13)', async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const storageMap = new Map()
  const tauriCalls = []
  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const sourceStore = useSourceStore()
  const { e2ee } = await import('../src/api/e2ee.ts')
  const originalIsEnabled = e2ee.isEnabled
  const originalInitialize = e2ee.initialize
  const originalLoadSources = sourceStore.loadSources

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
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      get: () => ({ onLine: false }),
    })

    const userId = `runtime-abort-user-${Date.now()}`
    const serverDeviceId = `runtime-abort-dev-${Date.now()}`
    authStore.setSession({
      user: { id: userId, email: 'rt-abort@example.test' },
      tokens: { accessToken: 'tok-rt', refreshToken: 'ref-rt' },
      sessionId: 'sess-rt',
      serverDeviceId,
    })
    sourceStore.loadSources = async () => {}
    await getLocalRepository(userId, serverDeviceId)

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        __TAURI_INTERNALS__: {
          invoke: async (cmd, args) => {
            tauriCalls.push({ cmd, args })
            return undefined
          },
        },
        localStorage: globalThis.localStorage,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true },
      },
    })
    e2ee.isEnabled = async () => true
    e2ee.initialize = async () => true

    const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
    await runtime.start()
    tauriCalls.length = 0

    assert.ok(runtime.snapshot)
    await runtime.snapshot.runner['packager'].abort('pkg-rt-1')
    await runtime.snapshot.runner['deleteCache']('cache-rt-1')
    await runtime.snapshot.scheduler['upload'].cancel('job-rt-1')
    runtime.stop()

    assert.deepEqual(tauriCalls, [
      { cmd: 'document_package_abort', args: { packageId: 'pkg-rt-1' } },
      { cmd: 'document_cache_delete', args: { cacheId: 'cache-rt-1' } },
      { cmd: 'document_upload_cancel', args: { jobId: 'job-rt-1' } },
    ])
  } finally {
    sourceStore.loadSources = originalLoadSources
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInitialize
    authStore.clearSession()
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
  }
})

test('BackgroundParserHost settles pending prepare promises on dispose, unmount, and early load errors', async () => {
  const { ref } = await import('vue')
  const ts = (await import('typescript')).default
  const sfc = (await source('src/components/preview/BackgroundParserHost.vue')).replaceAll('\r\n', '\n')
  const scriptStart = sfc.indexOf('const activeFile = ref')
  const scriptEnd = sfc.indexOf('defineExpose<')
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart)
  const hostBody = sfc.slice(scriptStart, scriptEnd)

  let destroyedCount = 0
  let unmountHook = null
  let nextTickHook = null
  const mockViewer = {
    destroy: () => { destroyedCount += 1 },
    getDocumentTextChunks: () => [],
    collectDocumentAnchors: async () => [],
    applyViewState: async () => undefined,
    getViewState: () => ({ pageCount: 1 }),
  }

  const factory = new Function(
    'ref',
    'nextTick',
    'onUnmounted',
    'withFullViewerOptions',
    ts.transpile(`
      ${hostBody}
      return { parserHost, viewerRef, rejectLoad, activeFile }
    `, { target: ts.ScriptTarget.ES2022 }),
  )

  const ctrl = factory(
    ref,
    async () => { await nextTickHook?.() },
    (fn) => { unmountHook = fn },
    (options) => options,
  )

  // Case 1: dispose() rejects an in-flight prepare() instead of hanging forever
  nextTickHook = () => { ctrl.viewerRef.value = mockViewer }
  const pending1 = ctrl.parserHost.prepare(new File(['a'], 'a.docx'))
  await new Promise(resolve => setImmediate(resolve))
  ctrl.parserHost.dispose()
  await assert.rejects(pending1, /BackgroundParserHost disposed/)
  assert.equal(destroyedCount, 1)
  assert.equal(ctrl.activeFile.value, null)

  // Case 2: component unmount triggers dispose() and rejects an active prepare()
  nextTickHook = () => { ctrl.viewerRef.value = mockViewer }
  const pending2 = ctrl.parserHost.prepare(new File(['b'], 'b.docx'))
  await new Promise(resolve => setImmediate(resolve))
  unmountHook?.()
  await assert.rejects(pending2, /BackgroundParserHost disposed/)

  // Case 3: early @load-error during nextTick rejects immediately without hanging in Promise constructor
  nextTickHook = () => {
    ctrl.viewerRef.value = mockViewer
    ctrl.rejectLoad(new Error('EARLY_LOAD_FAILURE'))
  }
  await assert.rejects(ctrl.parserHost.prepare(new File(['c'], 'c.docx')), /EARLY_LOAD_FAILURE/)
})

test('BackgroundParserHost detects FileViewer DOM error panel, settles immediately on abort, and recovers cleanly for the next file', async () => {
  const { ref } = await import('vue')
  const ts = (await import('typescript')).default
  const sfc = (await source('src/components/preview/BackgroundParserHost.vue')).replaceAll('\r\n', '\n')
  const scriptStart = sfc.indexOf('const activeFile = ref')
  const scriptEnd = sfc.indexOf('defineExpose<')
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart)
  const hostBody = sfc.slice(scriptStart, scriptEnd)

  let destroyedCount = 0
  let errorText = null
  const observers = []
  const OriginalMutationObserver = globalThis.MutationObserver
  globalThis.MutationObserver = class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.disconnected = false
      observers.push(this)
    }
    observe() {}
    disconnect() {
      this.disconnected = true
    }
    trigger() {
      if (!this.disconnected) this.callback([], this)
    }
  }

  let nextTickHook = null
  const mockViewer = {
    destroy: () => { destroyedCount += 1 },
    getDocumentTextChunks: () => [],
    collectDocumentAnchors: async () => [],
    applyViewState: async () => undefined,
    getViewState: () => ({ pageCount: 1 }),
  }

  const factory = new Function(
    'ref',
    'nextTick',
    'onUnmounted',
    'withFullViewerOptions',
    ts.transpile(`
      ${hostBody}
      return { parserHost, hostRoot, viewerRef, activeFile, handleLoadComplete }
    `, { target: ts.ScriptTarget.ES2022 }),
  )

  try {
    const ctrl = factory(
      ref,
      async () => { await nextTickHook?.() },
      () => {},
      (options) => options,
    )
    ctrl.hostRoot.value = {
      querySelector: (selector) => errorText && selector.includes('error-panel')
        ? { textContent: errorText }
        : null,
    }

    // Case 1: DOM error panel rendered asynchronously via MutationObserver rejects instead of hanging
    nextTickHook = () => {
      ctrl.viewerRef.value = mockViewer
      errorText = null
    }
    const pendingCorrupt = ctrl.parserHost.prepare(new File(['bad'], 'corrupt.docx'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(observers.length, 1)
    errorText = 'Failed to parse encrypted DOCX'
    observers[0].trigger()
    await assert.rejects(pendingCorrupt, /OFFICE_DOCUMENT_LOAD_FAILED: Failed to parse encrypted DOCX/)
    assert.equal(observers[0].disconnected, true)
    assert.equal(destroyedCount, 1)
    assert.equal(ctrl.activeFile.value, null)

    // Case 2: Subsequent valid Office file still resolves cleanly once @load-complete arrives
    errorText = null
    nextTickHook = () => { ctrl.viewerRef.value = mockViewer }
    const pendingValid = ctrl.parserHost.prepare(new File(['ok'], 'valid.docx'))
    await new Promise(resolve => setImmediate(resolve))
    ctrl.handleLoadComplete()
    await pendingValid
    assert.equal(observers[1].disconnected, true)

    // Case 3: AbortSignal rejects an active prepare() cleanly without waiting for timeout
    const controller = new AbortController()
    nextTickHook = () => { ctrl.viewerRef.value = mockViewer }
    const pendingAbort = ctrl.parserHost.prepare(new File(['slow'], 'slow.doc'), controller.signal)
    await new Promise(resolve => setImmediate(resolve))
    controller.abort()
    await assert.rejects(pendingAbort, /DOCUMENT_CANCELLED/)
    assert.equal(observers[2].disconnected, true)
    assert.equal(destroyedCount, 3)
    assert.equal(ctrl.activeFile.value, null)
  } finally {
    globalThis.MutationObserver = OriginalMutationObserver
  }
})

test('BackgroundParserHost isolates viewer generations across prepare/dispose and selects page-matched bitmap canvas', async () => {
  const { ref } = await import('vue')
  const ts = (await import('typescript')).default
  const sfc = (await source('src/components/preview/BackgroundParserHost.vue')).replaceAll('\r\n', '\n')
  const scriptStart = sfc.indexOf('const activeFile = ref')
  const scriptEnd = sfc.indexOf('defineExpose<')
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart)
  const hostBody = sfc.slice(scriptStart, scriptEnd)

  let destroyedCount = 0
  const appliedPages = []
  const mockViewer = {
    destroy: () => { destroyedCount += 1 },
    getDocumentTextChunks: () => [],
    collectDocumentAnchors: async () => [],
    applyViewState: async (state) => { appliedPages.push(state.page) },
    getViewState: () => ({ pageCount: 2 }),
  }

  let nextTickHook = null
  const factory = new Function(
    'ref',
    'nextTick',
    'onUnmounted',
    'withFullViewerOptions',
    ts.transpile(`
      ${hostBody}
      return { parserHost, hostRoot, viewerRef, activeFile, viewerMountKey, handleLoadStart, handleLoadComplete, handleUnloadComplete }
    `, { target: ts.ScriptTarget.ES2022 }),
  )

  const ctrl = factory(
    ref,
    async () => { await nextTickHook?.() },
    () => {},
    (options) => options,
  )

  // Stale events while no viewer is active are ignored
  ctrl.handleLoadComplete()
  ctrl.handleUnloadComplete()

  nextTickHook = () => { ctrl.viewerRef.value = mockViewer }
  const p1 = ctrl.parserHost.prepare(new File(['one'], 'one.docx'))
  await new Promise(resolve => setImmediate(resolve))
  const firstMountKey = ctrl.viewerMountKey.value
  ctrl.handleLoadComplete()
  await p1

  const page1Canvas = { width: 100, height: 100, dataset: { pageNumber: '1' }, toBlob: (cb) => cb(new Blob(['page1'])) }
  const page2Canvas = { width: 100, height: 100, dataset: { pageNumber: '2' }, toBlob: (cb) => cb(new Blob(['page2'])) }
  ctrl.hostRoot.value = {
    querySelector: (selector) => selector.includes('data-page-number="2"')
      ? { querySelectorAll: () => [page2Canvas] }
      : null,
    querySelectorAll: () => [page1Canvas, page2Canvas],
  }
  const blob2 = await ctrl.parserHost.renderPageBitmap(2)
  assert.equal(await blob2.text(), 'page2')
  assert.deepEqual(appliedPages, [2])

  // Fallback to indexed rendered canvas when DOM page containers lack data attributes
  ctrl.hostRoot.value = {
    querySelector: () => null,
    querySelectorAll: () => [
      { width: 80, height: 80, dataset: {}, toBlob: (cb) => cb(new Blob(['pos1'])) },
      { width: 80, height: 80, dataset: {}, toBlob: (cb) => cb(new Blob(['pos2'])) },
    ],
  }
  const blob2Fallback = await ctrl.parserHost.renderPageBitmap(2)
  assert.equal(await blob2Fallback.text(), 'pos2')

  // Prepare next file bumps viewerMountKey; post-dispose callbacks are ignored and render rejects
  const p2 = ctrl.parserHost.prepare(new File(['two'], 'two.docx'))
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(ctrl.viewerMountKey.value > firstMountKey)
  ctrl.handleLoadComplete()
  await p2
  ctrl.parserHost.dispose()
  ctrl.handleUnloadComplete()
  ctrl.handleLoadComplete()
  await assert.rejects(ctrl.parserHost.renderPageBitmap(1), /OFFICE_TEXT_UNAVAILABLE/)

  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(ctrl.parserHost.renderPageBitmap(1, aborted.signal), /DOCUMENT_CANCELLED/)
  assert.equal(destroyedCount >= 2, true)
})

test('DocumentJobRunner.cancelAndWait aborts an in-flight blocked parser via AbortSignal cleanly', async () => {
  const { DocumentJobRunner } = await import('../src/services/documentProcessing/DocumentJobRunner.ts')
  let jobState = {
    jobId: 'job-abort-office',
    userId: 'user-1',
    serverDeviceId: 'dev-1',
    sourceId: 'src-abort-office',
    ingestionRevision: 'rev-1',
    phase: 'QUEUED',
    attempt: 0,
    checkpoint: { pageNumber: 0, blockOrdinal: 0 },
    payloadCacheId: null,
    payloadReceipt: null,
    errorCode: null,
    errorDetail: null,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
  }
  const repository = {
    async get(jobId) { return jobId === jobState.jobId ? { ...jobState } : null },
    async list() { return [{ ...jobState }] },
    async transition(jobId, phase, options = {}) {
      assert.equal(jobId, jobState.jobId)
      jobState = { ...jobState, phase, ...options }
      return { ...jobState }
    },
  }
  let parserStartedResolve
  const parserStarted = new Promise(resolve => { parserStartedResolve = resolve })
  let observedSignal = null
  const abortedPackages = []
  const packager = {
    async begin() { return 'pkg-abort-1' },
    async append() {},
    async finish() { throw new Error('unexpected finish') },
    async abort(packageId) { abortedPackages.push(packageId) },
  }
  const runner = new DocumentJobRunner({
    repository,
    packager,
    parserFactory: (_job, signal) => async () => {
      observedSignal = signal
      parserStartedResolve()
      await new Promise((_, reject) => {
        if (signal?.aborted) reject(new Error('DOCUMENT_CANCELLED'))
        else signal?.addEventListener('abort', () => reject(new Error('DOCUMENT_CANCELLED')), { once: true })
      })
    },
  })

  const runPromise = runner.start(jobState.jobId, { sourceAssetSha256: 'a'.repeat(64) })
  await parserStarted
  await Promise.race([
    runner.cancelAndWait(jobState.jobId),
    new Promise((_, reject) => setTimeout(() => reject(new Error('CANCEL_AND_WAIT_DEADLOCK')), 1000)),
  ])
  await runPromise
  assert.equal(observedSignal?.aborted, true)
  assert.deepEqual(abortedPackages, ['pkg-abort-1'])
  assert.equal(jobState.phase, 'FAILED_LOCAL')
  assert.equal(jobState.errorCode, 'DOCUMENT_CANCELLED')
})

test('LocalParsedDocumentCoordinator.cancelAndWait aborts an in-flight blocked parser via AbortSignal cleanly', async () => {
  const { LocalParsedDocumentCoordinator } = await import('../src/services/documentProcessing/LocalParsedDocumentCoordinator.ts')
  let recordState = null
  const repository = {
    userId: 'user-1',
    serverDeviceId: 'dev-1',
    async get(localSourceId, localContentRevision) {
      return recordState && recordState.localSourceId === localSourceId && recordState.localContentRevision === localContentRevision
        ? { ...recordState }
        : null
    },
    async create(input) {
      recordState = {
        ...input,
        phase: input.phase ?? 'QUEUED',
        attempt: 0,
        checkpointPage: 0,
        checkpointOrdinal: 0,
        checkpointJson: null,
        localCacheId: null,
        localReceipt: null,
        serverCacheId: null,
        serverReceipt: null,
        safeErrorCode: null,
        safeErrorDetail: null,
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z',
      }
      return { ...recordState }
    },
    async updatePhase(_localSourceId, _localContentRevision, phase, options = {}) {
      recordState = { ...recordState, phase, ...options }
      return { ...recordState }
    },
    async markFailed(_localSourceId, _localContentRevision, safeErrorCode, safeErrorDetail) {
      recordState = { ...recordState, phase: 'FAILED_LOCAL', safeErrorCode, safeErrorDetail }
      return { ...recordState }
    },
  }

  let parserStartedResolve
  const parserStarted = new Promise(resolve => { parserStartedResolve = resolve })
  let observedSignal = null
  const abortedPackages = []
  const sha = 'b'.repeat(64)

  const coordinator = new LocalParsedDocumentCoordinator({
    repository,
    readAssetBytes: async () => ({
      receipt: {
        localAssetId: 'local-asset-1',
        safeExtension: 'docx',
        sizeBytes: 3,
        sha256: sha,
      },
      bytes: new Uint8Array([1, 2, 3]),
    }),
    packager: {
      async begin() { return 'local-pkg-abort-1' },
      async append() {},
      async finish() { throw new Error('unexpected finish') },
      async abort(packageId) { abortedPackages.push(packageId) },
    },
    parserFactory: (_record, _file, signal) => async () => {
      observedSignal = signal
      parserStartedResolve()
      await new Promise((_, reject) => {
        if (signal?.aborted) reject(new Error('DOCUMENT_CANCELLED'))
        else signal?.addEventListener('abort', () => reject(new Error('DOCUMENT_CANCELLED')), { once: true })
      })
    },
  })

  const runPromise = coordinator.coordinate({
    localSourceId: 'local-src-abort',
    localContentRevision: 'rev-1',
    localAssetId: 'local-asset-1',
    sourceAssetSha256: sha,
    originalName: 'draft.docx',
  })

  await parserStarted
  await Promise.race([
    coordinator.cancelAndWait('local-src-abort'),
    new Promise((_, reject) => setTimeout(() => reject(new Error('LOCAL_COORDINATOR_CANCEL_DEADLOCK')), 1000)),
  ])
  const finalRecord = await runPromise
  assert.equal(observedSignal?.aborted, true)
  assert.deepEqual(abortedPackages, ['local-pkg-abort-1'])
  assert.equal(finalRecord.phase, 'FAILED_LOCAL')
  assert.equal(finalRecord.safeErrorCode, 'DOCUMENT_CANCELLED')
})

test('DocumentProcessingRuntime.stop cancels all active document workers and resets processing store on logout (Stage 0)', async () => {
  const { useDocumentProcessingStore } = await import('../src/store/useDocumentProcessingStore.ts')
  setActivePinia(createPinia())
  const processingStore = useDocumentProcessingStore()

  let schedulerCancelCalls = 0
  let runnerCancelCalls = 0
  let localCoordinatorCancelCalls = 0
  let overviewCancelCalls = 0
  processingStore.attachRunner({
    cancelAndWait: async () => {},
    cancelAllActive: async () => {},
  })
  processingStore.jobs = [{
    jobId: 'job-logout-1',
    userId: 'user-logout',
    serverDeviceId: 'dev-logout',
    sourceId: 'src-logout',
    ingestionRevision: 'rev-1',
    phase: 'PARSING',
    attempt: 1,
    checkpoint: { pageNumber: 1, blockOrdinal: 0 },
    payloadCacheId: null,
    payloadReceipt: null,
    errorCode: null,
    errorDetail: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  }]

  const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  runtime.snapshot = {
    userId: 'user-logout',
    serverDeviceId: 'dev-logout',
    repository: { list: async () => [] },
    scheduler: {
      cancelAllActive: async () => { schedulerCancelCalls += 1 },
    },
    runner: {
      cancelAllActive: async () => { runnerCancelCalls += 1 },
    },
    localParsedCoordinator: {
      cancelAllActive: async () => { localCoordinatorCancelCalls += 1 },
    },
    overviewGeneration: {
      cancelAll: () => { overviewCancelCalls += 1 },
    },
  }

  runtime.stop()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(runtime.getSnapshot(), null)
  assert.equal(schedulerCancelCalls, 1)
  assert.equal(runnerCancelCalls, 1)
  assert.equal(localCoordinatorCancelCalls, 1)
  assert.equal(overviewCancelCalls, 1)
  assert.equal(processingStore.jobs.length, 0)
  assert.equal(processingStore.isRuntimeAvailable, false)
})

test('DocumentProcessingRuntime.start requires key recovery when local_parsed_documents has encrypted cache without master key', async () => {
  const { e2ee } = await import('../src/api/e2ee.ts')
  const { getLocalParsedDocumentRepository } = await import('../src/services/localDb.ts')

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalIsEnabled = e2ee.isEnabled
  const originalInitialize = e2ee.initialize
  const storageMap = new Map()
  let initializeCalled = 0

  setActivePinia(createPinia())
  const authStore = useAuthStore()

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
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      get: () => ({ onLine: false }),
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        __TAURI_INTERNALS__: {
          invoke: async () => undefined,
        },
        localStorage: globalThis.localStorage,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true },
      },
    })

    const userId = `parsed-e2ee-user-${Date.now()}`
    const serverDeviceId = `parsed-e2ee-dev-${Date.now()}`
    authStore.setSession({
      user: { id: userId, email: 'parsed-e2ee@example.test' },
      tokens: { accessToken: 'tok-e2ee', refreshToken: 'ref-e2ee' },
      sessionId: 'sess-e2ee',
      serverDeviceId,
    })

    const localParsedRepo = await getLocalParsedDocumentRepository(userId, serverDeviceId)
    const sha = 'c'.repeat(64)
    await localParsedRepo.create({
      localSourceId: 'local-src-e2ee-1',
      localContentRevision: 'rev-e2ee-1',
      localAssetId: 'local-asset-e2ee-1',
      sourceAssetSha256: sha,
      parserId: 'pdf-parser',
      parserVersion: '1.0.0',
      normalizationVersion: '1',
      localCacheId: 'local-cache-e2ee-1',
      phase: 'LOCAL_PARSED_READY',
    })

    e2ee.isEnabled = async () => false
    e2ee.initialize = async () => {
      initializeCalled += 1
      return true
    }

    const runtime = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
    await assert.rejects(() => runtime.start(), /DOCUMENT_ENCRYPTION_KEY_RECOVERY_REQUIRED/)
    assert.equal(initializeCalled, 0)
  } finally {
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInitialize
    authStore.clearSession()
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
  }
})

test('DocumentProcessingRuntime stopForReset handles null sessionId, registers listeners before async start, isolates RESUME_BOOTSTRAP failure, and forwards active scopeTicket', async (t) => {
  const { e2ee } = await import('../src/api/e2ee.ts')
  const { useSourceApi } = await import('../src/api/useSourceApi.ts')
  const { useDocumentProcessingStore } = await import('../src/store/useDocumentProcessingStore.ts')
  const { pcSessionRuntimeManager } = await import('../src/services/sessionRuntime.ts')

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalIsEnabled = e2ee.isEnabled
  const originalInitialize = e2ee.initialize
  const originalSourceGet = useSourceApi.get
  const storageMap = new Map()
  const listeners = new Map()
  let navigatorOnline = false

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  t.after(() => {
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInitialize
    useSourceApi.get = originalSourceGet
    authStore.clearSession()
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
  })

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
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: navigatorOnline }),
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: { invoke: async () => undefined },
      localStorage: globalThis.localStorage,
      addEventListener(type, fn) {
        const set = listeners.get(type) ?? new Set()
        set.add(fn)
        listeners.set(type, set)
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn)
      },
      dispatchEvent() { return true },
    },
  })

  const userId = `doc-rt-hardening-${Date.now()}`
  const serverDeviceId = `dev-rt-hardening-${Date.now()}`
  authStore.setSession({
    user: { id: userId, email: 'doc-rt@example.test' },
    tokens: { accessToken: 'tok-rt', refreshToken: 'ref-rt' },
    sessionId: 'sess-rt-1',
    serverDeviceId,
  })
  useDocumentProcessingStore()

  // 1. stopForReset cancels snapshot whose sessionId is null
  let cancelCount = 0
  const rtNullSession = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  rtNullSession.snapshot = {
    userId,
    serverDeviceId,
    sessionId: null,
    repository: { list: async () => [] },
    scheduler: { cancelAllActive: async () => { cancelCount += 1 } },
    runner: { cancelAllActive: async () => undefined },
    localParsedCoordinator: { cancelAllActive: async () => undefined },
    overviewGeneration: { cancelAll: () => undefined },
  }
  const restart = await rtNullSession.stopForReset({ userId, serverDeviceId, sessionId: 'sess-rt-1' })
  assert.equal(typeof restart, 'function')
  assert.equal(cancelCount, 1)
  assert.equal(rtNullSession.getSnapshot(), null)

  // 2. Startup isolates resumePending('RESUME_BOOTSTRAP') failure, attaches online listener before bootstrap resolves, and forwards active scopeTicket
  e2ee.isEnabled = async () => true
  e2ee.initialize = async () => true
  const observedSourceScopes = []
  useSourceApi.get = async (_sourceId, scope) => {
    observedSourceScopes.push(scope)
    throw new Error('STOP_AFTER_CAPTURE')
  }

  const rtBoot = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  const originalResumePending = rtBoot.resumePending.bind(rtBoot)
  let sawOnlineListenerInsideBootstrap = false
  rtBoot.resumePending = async (trigger) => {
    sawOnlineListenerInsideBootstrap = (listeners.get('online')?.size ?? 0) > 0
    if (trigger === 'RESUME_BOOTSTRAP') {
      throw new Error('BOOTSTRAP_RESUME_TRANSIENT')
    }
    return originalResumePending(trigger)
  }

  try {
    await rtBoot.start()
    assert.equal(sawOnlineListenerInsideBootstrap, true, 'online listener must register before RESUME_BOOTSTRAP')
    assert.ok(rtBoot.getSnapshot(), 'bootstrap resumePending error must not clear or fail runtime startup')
    await rtBoot.getSnapshot().scheduler.schedule('src-scope-forward').catch(() => undefined)
    assert.equal(observedSourceScopes.length, 1)
    assert.equal(observedSourceScopes[0], pcSessionRuntimeManager.getCurrentFor(userId, serverDeviceId, 'sess-rt-1')?.scopeTicket)
  } finally {
    rtBoot.stop()
    await new Promise((resolve) => setImmediate(resolve))
  }
})

test('DocumentProcessingRuntime allows manual overview for synced READY FILE source without local job row, forwards active scopeTicket, and keeps listReadyFiles local-jobs-only', async (t) => {
  const { e2ee } = await import('../src/api/e2ee.ts')
  const { useOverviewApi } = await import('../src/api/useOverviewApi.ts')
  const { useSourceApi } = await import('../src/api/useSourceApi.ts')
  const { useDocumentProcessingStore } = await import('../src/store/useDocumentProcessingStore.ts')
  const { pcSessionRuntimeManager } = await import('../src/services/sessionRuntime.ts')
  const { setAutoOverviewEnabled } = await import('../src/services/desktopPreferences.ts')

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originalIsEnabled = e2ee.isEnabled
  const originalInitialize = e2ee.initialize
  const originalSourceGet = useSourceApi.get
  const originalGenOverview = useOverviewApi.generateSourceOverview
  const storageMap = new Map()
  const listeners = new Map()

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const sourceStore = useSourceStore()
  const syncStore = useSyncStore()
  const originalFlush = syncStore.flushBackground
  const originalLoadSources = sourceStore.loadSources

  t.after(() => {
    setAutoOverviewEnabled(true)
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInitialize
    useSourceApi.get = originalSourceGet
    useOverviewApi.generateSourceOverview = originalGenOverview
    syncStore.flushBackground = originalFlush
    sourceStore.loadSources = originalLoadSources
    authStore.clearSession()
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
  })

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
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    get: () => ({ onLine: false }),
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: { invoke: async () => undefined },
      localStorage: globalThis.localStorage,
      addEventListener(type, fn) {
        const set = listeners.get(type) ?? new Set()
        set.add(fn)
        listeners.set(type, set)
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn)
      },
      dispatchEvent() { return true },
    },
  })

  const userId = `doc-rt-synced-${Date.now()}`
  const serverDeviceId = `dev-rt-synced-${Date.now()}`
  authStore.setSession({
    user: { id: userId, email: 'doc-synced@example.test' },
    tokens: { accessToken: 'tok-synced', refreshToken: 'ref-synced' },
    sessionId: 'sess-synced-1',
    serverDeviceId,
  })
  useDocumentProcessingStore()
  e2ee.isEnabled = async () => true
  e2ee.initialize = async () => true
  syncStore.flushBackground = async () => undefined
  sourceStore.loadSources = async () => undefined

  const localRepo = await getLocalRepository(userId, serverDeviceId)
  await localRepo.upsert('SUBJECT', 'subj-sync-1', { id: 'subj-sync-1', name: 'Synced Subject' }, { version: 1, syncStatus: 'synced' })
  await localRepo.upsert('SOURCE', 'sync-ready-src', {
    id: 'sync-ready-src', subjectId: 'subj-sync-1', type: 'FILE', title: 'Synced.pdf',
    ingestionStatus: 'READY', ingestionRevision: 'rev-sync-1', version: 1,
  }, { version: 1, syncStatus: 'synced' })
  sourceStore.sources = [{
    id: 'sync-ready-src',
    subjectId: 'subj-sync-1',
    type: 'FILE',
    name: 'Synced.pdf',
    filePath: '',
    fileType: 'pdf',
    fileSize: 1024,
    catalogJson: '[]',
    blockCount: 0,
    ingestionStatus: 'READY',
    ingestionRevision: 'rev-sync-1',
    version: 1,
    deletedAt: null,
  }]

  useSourceApi.get = async (sourceId) => ({
    id: sourceId,
    subjectId: 'subj-sync-1',
    type: 'FILE',
    title: 'Synced.pdf',
    ingestionStatus: 'READY',
    ingestionRevision: 'rev-sync-1',
    version: 1,
  })
  const overviewScopes = []
  useOverviewApi.generateSourceOverview = async (_req, context) => {
    overviewScopes.push(context?.scope)
    return {
      schemaVersion: 2,
      title: 'Synced Overview',
      outlineMarkdown: '## 第一章\n- 小节',
      summaryMarkdown: '已同步资料总结',
    }
  }

  const rt = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  try {
    await rt.start()
    const overviewGen = rt.getSnapshot()?.overviewGeneration
    assert.ok(overviewGen)

    setAutoOverviewEnabled(true)
    const resumeResults = await overviewGen.resumePending('RESUME_BOOTSTRAP')
    assert.deepEqual(resumeResults, [], 'listReadyFiles must stay scoped to local jobs only')
    assert.equal(overviewScopes.length, 0)

    const manual = await overviewGen.regenerateFileOverview('sync-ready-src', 'ALL')
    assert.equal(manual.status, 'STARTED')
    assert.equal(overviewScopes.length, 1)
    assert.equal(overviewScopes[0], pcSessionRuntimeManager.getCurrentFor(userId, serverDeviceId, 'sess-synced-1')?.scopeTicket)
  } finally {
    rt.stop()
    await new Promise((resolve) => setImmediate(resolve))
  }
})

test('DocumentProcessingRuntime hashes source files with pure-JS SHA-256 fallback when crypto.subtle is absent (LAN HTTP)', async (t) => {
  const { createHash } = await import('node:crypto')
  const { e2ee } = await import('../src/api/e2ee.ts')
  const { useSourceApi } = await import('../src/api/useSourceApi.ts')
  const { useDocumentProcessingStore } = await import('../src/store/useDocumentProcessingStore.ts')
  const { useAssetStore } = await import('../src/store/useAssetStore.ts')
  const { useSourceStore } = await import('../src/store/useSourceStore.ts')
  const { useSyncStore } = await import('../src/store/useSyncStore.ts')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { getLocalRepository } = await import('../src/services/localDb.ts')
  const { DocumentProcessingRuntime } = await import('../src/services/documentProcessing/runtime.ts')

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const prevCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const originalIsEnabled = e2ee.isEnabled
  const originalInitialize = e2ee.initialize
  const originalSourceGet = useSourceApi.get
  const storageMap = new Map()

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const syncStore = useSyncStore()
  const sourceStore = useSourceStore()
  const assetStore = useAssetStore()
  const originalFlushBackground = syncStore.flushBackground
  const originalLoadSources = sourceStore.loadSources
  const originalResolveLocalFile = assetStore.resolveLocalFile
  const originalGetAssetSha256 = assetStore.getAssetSha256

  t.after(() => {
    e2ee.isEnabled = originalIsEnabled
    e2ee.initialize = originalInitialize
    useSourceApi.get = originalSourceGet
    syncStore.flushBackground = originalFlushBackground
    sourceStore.loadSources = originalLoadSources
    assetStore.resolveLocalFile = originalResolveLocalFile
    assetStore.getAssetSha256 = originalGetAssetSha256
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else delete globalThis.navigator
    if (prevCrypto) Object.defineProperty(globalThis, 'crypto', prevCrypto)
    else delete globalThis.crypto
  })

  const storage = {
    getItem: (key) => storageMap.get(key) ?? null,
    setItem: (key, value) => { storageMap.set(key, String(value)) },
    removeItem: (key) => { storageMap.delete(key) },
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI__: true,
      localStorage: storage,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true },
    },
  })
  // Simulate LAN non-secure HTTP context where crypto.subtle is unavailable.
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: prevCrypto?.value?.getRandomValues
      ? { getRandomValues: prevCrypto.value.getRandomValues.bind(prevCrypto.value) }
      : {},
  })

  const userId = `doc-lan-http-${Date.now()}`
  const serverDeviceId = `dev-lan-http-${Date.now()}`
  authStore.setSession({
    user: { id: userId, email: 'lan-http@example.test' },
    tokens: { accessToken: 'tok-lan', refreshToken: 'ref-lan' },
    sessionId: 'sess-lan-1',
    serverDeviceId,
  })
  useDocumentProcessingStore()
  e2ee.isEnabled = async () => true
  e2ee.initialize = async () => true
  syncStore.flushBackground = async () => undefined
  sourceStore.loadSources = async () => undefined

  const fileBytes = new TextEncoder().encode('lan-http-fallback-bytes')
  const expectedSha = createHash('sha256').update(fileBytes).digest('hex')
  assetStore.resolveLocalFile = async () => ({
    file: {
      name: 'lan.pdf',
      type: 'application/pdf',
      size: fileBytes.byteLength,
      arrayBuffer: async () => fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength),
    },
  })
  assetStore.getAssetSha256 = async () => expectedSha

  const localRepo = await getLocalRepository(userId, serverDeviceId)
  await localRepo.upsert('SUBJECT', 'subj-lan-1', { id: 'subj-lan-1', name: 'LAN Subject' }, { version: 1, syncStatus: 'synced' })
  await localRepo.upsert('SOURCE', 'lan-src-1', {
    id: 'lan-src-1',
    subjectId: 'subj-lan-1',
    type: 'FILE',
    title: 'lan.pdf',
    assetId: 'asset-lan-1',
    ingestionStatus: 'AWAITING_CLIENT',
    ingestionRevision: 'rev-lan-1',
    version: 1,
  }, { version: 1, syncStatus: 'synced' })
  useSourceApi.get = async (sourceId) => ({
    id: sourceId,
    subjectId: 'subj-lan-1',
    type: 'FILE',
    title: 'lan.pdf',
    assetId: 'asset-lan-1',
    ingestionStatus: 'AWAITING_CLIENT',
    ingestionRevision: 'rev-lan-1',
    version: 1,
  })

  const rt = new DocumentProcessingRuntime({ sourceReconciliationMaxAttempts: 1, sourceReconciliationWaitMs: 0 })
  try {
    await rt.start()
    const snapshot = rt.getSnapshot()
    assert.ok(snapshot)
    let seenMetadataSha = null
    const originalRun = snapshot.runner.start.bind(snapshot.runner)
    snapshot.runner.start = async (_jobId, metadata) => {
      seenMetadataSha = metadata?.sourceAssetSha256 ?? null
      throw new Error('STOP_AFTER_HASH_CHECK')
    }
    try {
      await snapshot.scheduler.schedule('lan-src-1').catch(() => undefined)
    } finally {
      snapshot.runner.start = originalRun
    }
    assert.equal(seenMetadataSha, expectedSha)
  } finally {
    rt.stop()
    await new Promise((resolve) => setImmediate(resolve))
  }
})
