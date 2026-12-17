import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, '${srcRootUrl}').href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { runStartupBootstrap } = await import('../src/services/startupBootstrap.ts')
const { applyPersistedThemeEarly } = await import('../src/services/startupTheme.ts')
const {
  createRoutePreloader,
  isDynamicImportFetchError,
  recoverFromDynamicImportError,
  resolveSafeSameOriginPath,
} = await import('../src/router/routePreload.ts')

test('runStartupBootstrap drives stages in order and honors minimum display time', async () => {
  const stages = []
  const order = []

  const result = await runStartupBootstrap({
    isScopeCurrent: () => true,
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    hydrateLocalData: async () => {
      order.push('hydrate')
    },
    syncCloudData: async () => {
      order.push('sync')
    },
    preloadRoutes: async () => {
      order.push('preload')
    },
    onStageChange: (stage) => {
      stages.push(stage)
    },
    minDisplayMs: 30,
    maxSyncWaitMs: 500,
    maxPreloadWaitMs: 500,
  })

  assert.deepEqual(stages, ['hydrating', 'syncing', 'warming', 'ready'])
  assert.deepEqual(result, { completed: true, syncTimedOut: false, syncSkipped: false })
  assert.ok(order.includes('hydrate'))
  assert.ok(order.includes('sync'))
  assert.ok(order.includes('preload'))
  assert.ok(order.indexOf('hydrate') < order.indexOf('sync'))
})

test('runStartupBootstrap bounds slow cloud sync with maxSyncWaitMs', async () => {
  const stages = []
  let neverEndingResolved = false

  const result = await runStartupBootstrap({
    isScopeCurrent: () => true,
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    hydrateLocalData: async () => undefined,
    syncCloudData: () => new Promise(() => {
      // Intentionally unsettled to verify timeout bound.
    }).then(() => {
      neverEndingResolved = true
    }),
    preloadRoutes: async () => undefined,
    onStageChange: (stage) => {
      stages.push(stage)
    },
    minDisplayMs: 0,
    maxSyncWaitMs: 25,
    maxPreloadWaitMs: 100,
  })

  assert.equal(neverEndingResolved, false)
  assert.deepEqual(result, { completed: true, syncTimedOut: true, syncSkipped: false })
  assert.deepEqual(stages, ['hydrating', 'syncing', 'warming', 'ready'])
})

test('runStartupBootstrap skips cloud sync when offline or auto-sync is paused', async () => {
  for (const scenario of [
    { online: false, autoSync: true },
    { online: true, autoSync: false },
  ]) {
    let syncCalls = 0
    const stages = []

    const result = await runStartupBootstrap({
      isScopeCurrent: () => true,
      isOnline: () => scenario.online,
      isAutoSyncEnabled: () => scenario.autoSync,
      hydrateLocalData: async () => undefined,
      syncCloudData: async () => {
        syncCalls += 1
      },
      preloadRoutes: async () => undefined,
      onStageChange: (stage) => {
        stages.push(stage)
      },
      minDisplayMs: 0,
      maxSyncWaitMs: 200,
      maxPreloadWaitMs: 200,
    })

    assert.equal(syncCalls, 0)
    assert.deepEqual(result, { completed: true, syncTimedOut: false, syncSkipped: true })
    assert.deepEqual(stages, ['hydrating', 'warming', 'ready'])
  }
})

test('runStartupBootstrap bounds hung preloadRoutes and aborts cleanly during warming or minDisplayMs delay', async () => {
  const hungPreloadResult = await runStartupBootstrap({
    isScopeCurrent: () => true,
    isOnline: () => false,
    isAutoSyncEnabled: () => false,
    hydrateLocalData: async () => undefined,
    syncCloudData: async () => undefined,
    preloadRoutes: () => new Promise(() => {
      // Intentionally unsettled to verify maxPreloadWaitMs bound.
    }),
    minDisplayMs: 0,
    maxPreloadWaitMs: 25,
  })
  assert.equal(hungPreloadResult.completed, true)

  let scopeActive = true
  const abortStages = []
  const abortedResult = await runStartupBootstrap({
    isScopeCurrent: () => scopeActive,
    isOnline: () => false,
    isAutoSyncEnabled: () => false,
    hydrateLocalData: async () => undefined,
    syncCloudData: async () => undefined,
    preloadRoutes: async () => undefined,
    onStageChange: (stage) => {
      abortStages.push(stage)
      if (stage === 'warming') {
        scopeActive = false
      }
    },
    minDisplayMs: 30,
    maxPreloadWaitMs: 200,
  })
  assert.equal(abortedResult.completed, false)
  assert.deepEqual(abortStages, ['hydrating', 'warming'])
})

test('runStartupBootstrap aborts cleanly when auth scope becomes stale mid-hydration or mid-sync', async () => {
  let scopeActive = true
  let syncCalls = 0

  const abortedDuringHydrate = await runStartupBootstrap({
    isScopeCurrent: () => scopeActive,
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    hydrateLocalData: async () => {
      scopeActive = false
    },
    syncCloudData: async () => {
      syncCalls += 1
    },
    preloadRoutes: async () => undefined,
    minDisplayMs: 0,
  })

  assert.equal(abortedDuringHydrate.completed, false)
  assert.equal(syncCalls, 0)

  let scopeDuringSync = true
  const stages = []
  const abortedDuringSync = await runStartupBootstrap({
    isScopeCurrent: () => scopeDuringSync,
    isOnline: () => true,
    isAutoSyncEnabled: () => true,
    hydrateLocalData: async () => undefined,
    syncCloudData: async () => {
      scopeDuringSync = false
    },
    preloadRoutes: async () => undefined,
    onStageChange: (stage) => {
      stages.push(stage)
    },
    minDisplayMs: 0,
  })

  assert.equal(abortedDuringSync.completed, false)
  assert.deepEqual(stages, ['hydrating', 'syncing'])
})

test('dynamic import recovery reloads once per cooldown, ignores non-chunk errors, and strips off-origin targets', () => {
  assert.equal(
    isDynamicImportFetchError(new TypeError('Failed to fetch dynamically imported module: /src/views/SubjectWorkspace/index.vue')),
    true,
  )
  assert.equal(isDynamicImportFetchError(new Error('Network Timeout')), false)

  assert.equal(resolveSafeSameOriginPath('/subject/123?tab=overview#top', 'https://app.local'), '/subject/123?tab=overview#top')
  assert.equal(resolveSafeSameOriginPath('//external.example/evil', 'https://app.local'), null)
  assert.equal(resolveSafeSameOriginPath('/\\external.example/evil', 'https://app.local'), null)
  assert.equal(resolveSafeSameOriginPath('https://external.example/subject/123', 'https://app.local'), null)

  const store = new Map()
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  }
  const reloads = []

  assert.equal(
    recoverFromDynamicImportError(new Error('regular navigation error'), '/subject/123', {
      storage,
      reload: (path) => reloads.push(path),
    }),
    false,
  )

  // Corrupt storage JSON must still write a fresh timestamp and proceed with one-shot reload.
  store.set('auralis:pc:chunk-reload', '{not-valid-json')
  assert.equal(
    recoverFromDynamicImportError(
      new TypeError('Failed to fetch dynamically imported module: /src/views/SubjectWorkspace/index.vue'),
      '//external.example/subject/123',
      {
        storage,
        cooldownMs: 15_000,
        reload: (path) => reloads.push(path),
      },
    ),
    true,
  )

  assert.equal(
    recoverFromDynamicImportError(
      new TypeError('Failed to fetch dynamically imported module: /src/views/SubjectWorkspace/index.vue'),
      '/subject/123',
      {
        storage,
        cooldownMs: 15_000,
        reload: (path) => reloads.push(path),
      },
    ),
    false,
  )

  // Unsafe target path is sanitized to '' (triggers plain reload rather than external assign).
  assert.deepEqual(reloads, [''])
  assert.equal(JSON.parse(store.get('auralis:pc:chunk-reload')).targetPath, '')

  // Unavailable or throwing storage must NOT fall through to unbounded reloads.
  const abortedReloads = []
  assert.equal(
    recoverFromDynamicImportError(
      new TypeError('Failed to fetch dynamically imported module: /src/views/Dashboard/index.vue'),
      '/dashboard',
      { storage: null, reload: (path) => abortedReloads.push(path) },
    ),
    false,
  )
  assert.equal(
    recoverFromDynamicImportError(
      new TypeError('Failed to fetch dynamically imported module: /src/views/Dashboard/index.vue'),
      '/dashboard',
      {
        storage: {
          getItem: () => null,
          setItem: () => { throw new Error('QuotaExceededError') },
        },
        reload: (path) => abortedReloads.push(path),
      },
    ),
    false,
  )
  assert.deepEqual(abortedReloads, [])
})

test('createRoutePreloader deduplicates concurrent/cached preloads and evicts rejected entries for retry', async () => {
  let attempts = 0
  let releasePending
  const preloader = createRoutePreloader(
    {
      Dashboard: () => {
        attempts += 1
        if (attempts === 1) return Promise.reject(new Error('504 Outdated Optimize Dep'))
        return new Promise((resolve) => {
          releasePending = () => resolve({ ok: true })
        })
      },
    },
    ['Dashboard'],
  )

  await assert.rejects(() => preloader.preloadRoute('Dashboard'), /504 Outdated Optimize Dep/)

  const firstRetry = preloader.preloadRoute('Dashboard')
  const secondRetry = preloader.preloadRoute('Dashboard')
  assert.equal(firstRetry, secondRetry)
  assert.equal(attempts, 2)
  releasePending()
  await preloader.preloadAuthenticatedRoutes()
  assert.equal(attempts, 2)
})

test('applyPersistedThemeEarly toggles html.dark safely and tolerates malformed storage JSON', () => {
  const classes = new Set()
  const storageValues = new Map()
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key) => storageValues.get(key) ?? null,
      },
    },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: {
        classList: {
          toggle: (name, force) => {
            if (force) classes.add(name)
            else classes.delete(name)
          },
        },
      },
    },
  })

  try {
    storageValues.set('settings', JSON.stringify({ isDark: true }))
    assert.equal(applyPersistedThemeEarly(), true)
    assert.equal(classes.has('dark'), true)

    storageValues.set('settings', '{bad-json')
    assert.equal(applyPersistedThemeEarly(), false)
    assert.equal(classes.has('dark'), false)
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
    if (originalDocument === undefined) delete globalThis.document
    else Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument })
  }
})

test('App startup syncCloudData flushes ALL_SYNC_CHANNELS including review, overview, focus, and asset', async (t) => {
  const { readFile } = await import('node:fs/promises')
  const { runInNewContext } = await import('node:vm')
  const { computed, effectScope, reactive, ref, watch } = await import('vue')
  const { compileScript, parse } = await import('@vue/compiler-sfc')
  const ts = (await import('typescript')).default
  const { ALL_SYNC_CHANNELS } = await import('../src/services/localCore.ts')

  const appSource = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(appSource)
  const { content } = compileScript(descriptor, { id: 'app-startup-channels' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })

  const flushCalls = []
  const capturedBootstraps = []
  const mountCallbacks = []
  const unmountCallbacks = []
  const authStore = reactive({ isAuthenticated: true, loginGeneration: Symbol('boot-1') })
  const modules = {
    vue: {
      computed,
      defineComponent: (comp) => comp,
      onMounted(cb) { mountCallbacks.push(cb) },
      onUnmounted(cb) { unmountCallbacks.push(cb) },
      ref,
      watch,
    },
    'vue-router': {
      useRoute: () => ({ path: '/', matched: [{ path: '/' }], meta: { requiresAuth: true } }),
      useRouter: () => ({ replace: async () => undefined }),
    },
    'element-plus': { ElConfigProvider: {} },
    'element-plus/es/locale/lang/en': { default: {} },
    'element-plus/es/locale/lang/ja': { default: {} },
    'element-plus/es/locale/lang/zh-cn': { default: {} },
    '@/i18n': { locale: ref('zh-CN') },
    '@/components/layout/AppSidebar.vue': { default: {} },
    '@/components/layout/AppHeader.vue': { default: {} },
    '@/components/layout/navigationMessages': { getConnectionStatusMessages: () => ({}) },
    '@/components/SearchPalette.vue': { default: {} },
    '@/components/preview/BackgroundParserHost.vue': { default: {} },
    '@/components/StartupSplashScreen.vue': { default: {} },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/store/useSyncStore': {
      useSyncStore: () => ({
        isSyncing: false,
        lastSyncError: null,
        lastSyncErrorCode: null,
        flushBackground: async (channels) => {
          flushCalls.push(channels)
          return { outcomes: {} }
        },
        flushNow: async () => undefined,
      }),
    },
    '@/store/useTaskStore': { useTaskStore: () => ({ fetchTasks: async () => [] }) },
    '@/store/useSubjectStore': { useSubjectStore: () => ({ loadSubjects: async () => [] }) },
    '@/store/useSourceStore': { useSourceStore: () => ({ loadSources: async () => [] }) },
    '@/store/useKnowledgeStore': { useKnowledgeStore: () => ({ fetchBlocks: async () => [] }) },
    '@/store/useNoteStore': { useNoteStore: () => ({ fetchNotes: async () => [] }) },
    '@/store/usePomodoroStore': { usePomodoroStore: () => ({ initialize: async () => undefined }) },
    '@/router/routePreload': { preloadAuthenticatedRoutes: async () => undefined },
    '@/services/localCore': { ALL_SYNC_CHANNELS },
    '@/services/startupBootstrap': {
      runStartupBootstrap: async (deps) => {
        capturedBootstraps.push(deps)
        await deps.syncCloudData()
        return { completed: true, syncTimedOut: false, syncSkipped: false }
      },
    },
    '@/services/realtimeController': { realtimeController: { getStatus: () => 'disconnected', reconnect() {}, stop() {} } },
    '@/services/connectionStatusProjection': { projectConnectionStatus: () => ({}) },
    '@/services/desktopPreferences': { autoSyncEnabled: ref(true) },
    '@/services/serviceAvailability': { serviceUnavailable: ref(false) },
    '@/services/documentProcessing/runtime': { documentProcessingRuntime: { start: async () => undefined, stop() {} } },
    '@/services/documentParser/backgroundParserHost': { setBackgroundParserHost() {} },
  }

  const exports = {}
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(modules, name), `Unexpected App.vue import: ${name}`)
      return modules[name]
    },
    window: { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) },
    navigator: { onLine: true },
    console,
    setTimeout,
    clearTimeout,
  })

  const scope = effectScope()
  t.after(() => {
    for (const cb of unmountCallbacks) cb()
    scope.stop()
  })
  scope.run(() => exports.default.setup({}, { expose() {}, emit: () => undefined }))
  for (const cb of mountCallbacks) cb()
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(capturedBootstraps.length, 1)
  assert.deepEqual(flushCalls, [ALL_SYNC_CHANNELS])
  assert.deepEqual([...ALL_SYNC_CHANNELS], ['asset', 'core', 'review', 'overview', 'focus'])
})

test('router catch-all fallback redirects unknown paths safely for authenticated and unauthenticated sessions', async () => {
  const [{ readFile }, { runInNewContext }, ts, vueRouter, { reactive }, authGuard] = await Promise.all([
    import('node:fs/promises'),
    import('node:vm'),
    import('typescript'),
    import('vue-router'),
    import('vue'),
    import('../src/auth/authGuard.ts'),
  ])
  const routerSource = await readFile(new URL('../src/router/index.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(routerSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })

  const authStore = reactive({ isAuthenticated: false })
  const dummyComponent = { template: '<div />' }
  const modules = {
    'vue-router': {
      createRouter: vueRouter.createRouter,
      createWebHistory: vueRouter.createMemoryHistory,
    },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/auth/authGuard': authGuard,
    '@/router/routePreload': {
      recoverFromDynamicImportError: () => false,
      routeLoaders: {
        Login: dummyComponent,
        Dashboard: dummyComponent,
        SubjectHall: dummyComponent,
        SubjectWorkspace: dummyComponent,
        Asset: dummyComponent,
        Timeline: dummyComponent,
        Profile: dummyComponent,
        Pomodoro: dummyComponent,
      },
    },
  }

  const exports = {}
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(modules, name), `Unexpected router import: ${name}`)
      return modules[name]
    },
  })
  const router = exports.default

  // Unauthenticated push to an unknown path redirects cleanly to /login without preserving bogus redirect query.
  await router.push('/unknown/deep/path')
  await router.isReady()
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(router.currentRoute.value.query.redirect, undefined)

  // Login return-path check keeps treating unknown paths as non-protected.
  const isProtectedRoute = (target) => router.resolve(target).matched.some((record) => record.meta.requiresAuth === true)
  assert.equal(authGuard.resolveLoginReturnPath('/unknown/deep/path', isProtectedRoute), '/')
  assert.equal(authGuard.resolveLoginReturnPath('/subject/sub-1', isProtectedRoute), '/subject/sub-1')

  // Authenticated push to an unknown path settles on Dashboard '/'.
  authStore.isAuthenticated = true
  await router.push('/unknown/deep/path')
  assert.equal(router.currentRoute.value.path, '/')

  // Case/trailing-slash login paths follow the exact same auth redirect policy as /login.
  assert.equal(authGuard.resolveAuthRedirect('/login/', false, true), '/')
  assert.equal(authGuard.resolveAuthRedirect('/LOGIN?redirect=/asset', false, true), '/')
  assert.equal(authGuard.resolveAuthRedirect('/LOGIN', false, false), null)
})

test('DesktopDatabaseStartup handles DB failure, post-DB chunk reload, app failure recovery, and retry reentrancy', async (t) => {
  const { readFile } = await import('node:fs/promises')
  const { runInNewContext } = await import('node:vm')
  const vue = await import('vue')
  const { compileScript, parse } = await import('@vue/compiler-sfc')
  const ts = (await import('typescript')).default
  const { t: translate } = await import('../src/i18n.ts')

  const source = await readFile(new URL('../src/DesktopDatabaseStartup.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source)
  const { content } = compileScript(descriptor, { id: 'desktop-db-startup', inlineTemplate: true })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })

  const mountCallbacks = []
  let dbInitImpl = async () => undefined
  const recoveryCalls = []
  let recoveryReturn = false
  const StartupSplashScreenStub = { name: 'StartupSplashScreen' }

  const modules = {
    vue: {
      ...vue,
      onMounted(cb) { mountCallbacks.push(cb) },
    },
    '@/i18n': { t: translate },
    '@/router/routePreload': {
      recoverFromDynamicImportError: (err, target) => {
        recoveryCalls.push({ err, target })
        return recoveryReturn
      },
    },
    '@/components/StartupSplashScreen.vue': { default: StartupSplashScreenStub },
    '@/services/localDb': { localDb: { init: () => dbInitImpl() } },
  }

  const exports = {}
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(modules, name), `Unexpected DesktopDatabaseStartup import: ${name}`)
      return modules[name]
    },
    window: { location: { pathname: '/subject/1', search: '?view=notes', hash: '#top' } },
    console: { ...console, error() {} },
  })

  const component = exports.default
  const scope = vue.effectScope()
  t.after(() => scope.stop())

  const setupComponent = (props) => {
    mountCallbacks.length = 0
    const render = scope.run(() => component.setup(props, { expose() {}, emit() {} }))
    return { render, runMounted: () => mountCallbacks[0]() }
  }

  // 1. Database init failure shows database error state, then retry recovers into onReady.
  let onReadyCalls = 0
  let dbCalls = 0
  dbInitImpl = async () => {
    dbCalls += 1
    if (dbCalls === 1) throw new Error('SQLITE_OPEN_FAILED')
  }
  const case1 = setupComponent({
    onReady: async () => { onReadyCalls += 1 },
  })
  await case1.runMounted()
  let vnode = case1.render({}, [])
  assert.equal(vnode.props.failed, true)
  assert.equal(vnode.props['error-title'], '无法打开本地数据库')
  assert.equal(onReadyCalls, 0)

  await vnode.props.onRetry()
  vnode = case1.render({}, [])
  assert.equal(dbCalls, 2)
  assert.equal(onReadyCalls, 1)
  assert.equal(vnode.props.failed, false)

  // 2. Post-DB dynamic import error invokes recoverFromDynamicImportError; when reload happens, stays non-failed.
  dbInitImpl = async () => undefined
  recoveryCalls.length = 0
  recoveryReturn = true
  const chunkError = new TypeError('Failed to fetch dynamically imported module: /assets/App.js')
  const case2 = setupComponent({
    onReady: async () => { throw chunkError },
  })
  await case2.runMounted()
  vnode = case2.render({}, [])
  assert.equal(recoveryCalls.length, 1)
  assert.equal(recoveryCalls[0].target, '/subject/1?view=notes#top')
  assert.equal(vnode.props.failed, false)

  // 3. Non-recoverable post-DB onReady error switches to app failure state and allows retry; concurrent retries are guarded.
  recoveryCalls.length = 0
  recoveryReturn = false
  let appAttempts = 0
  let releaseSecondReady
  const case3 = setupComponent({
    onReady: async () => {
      appAttempts += 1
      if (appAttempts === 1) throw new Error('CONFIG_INVALID')
      await new Promise((resolve) => { releaseSecondReady = resolve })
    },
  })
  await case3.runMounted()
  vnode = case3.render({}, [])
  assert.equal(vnode.props.failed, true)
  assert.equal(vnode.props['error-title'], '无法启动应用')
  assert.equal(vnode.props['error-message'], '应用界面加载失败，请重试。')

  const pendingRetry1 = vnode.props.onRetry()
  await new Promise((resolve) => setImmediate(resolve))
  await vnode.props.onRetry()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(appAttempts, 2, 'concurrent retry while initialization is running must be ignored')
  releaseSecondReady()
  await pendingRetry1
  vnode = case3.render({}, [])
  assert.equal(vnode.props.failed, false)
})
