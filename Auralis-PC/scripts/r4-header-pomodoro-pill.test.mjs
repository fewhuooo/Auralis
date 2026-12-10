import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { computed, defineComponent, effectScope, reactive, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { t } from '../src/i18n.ts'

const headerCode = await readFile(new URL('../src/components/layout/AppHeader.vue', import.meta.url), 'utf8')
const ringCode = await readFile(new URL('../src/components/pomodoro/PomodoroRing.vue', import.meta.url), 'utf8')

test('AppHeader integrates synchronized Pomodoro timer pill next to dark mode toggle', () => {
  assert.match(headerCode, /import\s*\{\s*usePomodoroStore\s*\}\s*from\s*'@\/store\/usePomodoroStore'/)
  assert.match(headerCode, /const\s+pomodoroStore\s*=\s*usePomodoroStore\(\)/)

  // Verify activation computed condition
  assert.match(headerCode, /const\s+isPomodoroActive\s*=\s*computed\(\(\)\s*=>\s*\{/)
  assert.match(headerCode, /pomodoroStore\.isRunning\s*\|\|\s*pomodoroStore\.runtime\.elapsedBeforeRunMs\s*>\s*0/)

  // Verify time formatting uses mm:ss
  assert.match(headerCode, /const\s+formattedRemainingTime\s*=\s*computed\(\(\)\s*=>\s*\{/)
  assert.match(headerCode, /Math\.floor\(totalSec\s*\/\s*60\)/)

  // Verify template structure
  assert.match(headerCode, /class="header-pomodoro-pill"/)
  assert.match(headerCode, /class="pomo-pill-svg"/)
  assert.match(headerCode, /class="pomo-track-path"/)
  assert.match(headerCode, /class="pomo-progress-path"/)
  assert.match(headerCode, /:stroke-dashoffset="strokeDashoffset"/)
  assert.match(headerCode, /class="pomo-time-display"/)

  // Verify bold stroke width and track styles aligned with PomodoroRing
  assert.match(headerCode, /stroke-width="3\.8"/)
  assert.match(headerCode, /transition:\s*stroke-dashoffset\s+1s\s+linear/)
  assert.match(headerCode, /stroke-linecap="round"/)

  // Verify floating shadow style
  assert.match(headerCode, /box-shadow:\s*0\s+4px\s+14px/)

  // Placed right before dark mode toggle in header-right
  const pillIndex = headerCode.indexOf('header-pomodoro-pill')
  const darkToggleIndex = headerCode.indexOf('dark-toggle')
  assert.ok(pillIndex > 0 && pillIndex < darkToggleIndex, 'Pomodoro pill must be placed before dark toggle')

  // Click navigates to /pomodoro
  assert.match(headerCode, /router\.push\('\/pomodoro'\)/)

  // Tabular numbers
  assert.match(headerCode, /font-variant-numeric:\s*tabular-nums/)
})

test('AppHeader pill and PomodoroRing distinguish paused breaks, scale 3-digit minutes, and keep paused progress stroke intact', (testContext) => {
  const scope = effectScope()
  testContext.after(() => scope.stop())

  const authStore = reactive({ isAuthenticated: false, loadAvatar: async () => {} })
  const pomodoroStore = reactive({
    isRunning: ref(false),
    isBreakPhase: ref(false),
    phaseDurationSeconds: ref(7200),
    remainingSeconds: ref(7200),
    runtime: ref({ elapsedBeforeRunMs: 1000 }),
  })

  const header = scope.run(() => {
    const { content } = compileScript(parse(headerCode).descriptor, { id: 'header-pill-behavior-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: { computed, defineComponent, onMounted() {}, onUnmounted() {}, ref },
      'vue-router': {
        useRoute: () => ({ path: '/dashboard', name: 'Dashboard', params: {} }),
        useRouter: () => ({ push: async () => {} }),
      },
      '@tabler/icons-vue': { IconSearch: {} },
      '@/i18n': { t },
      './navigationMessages': { navigationMessages: { home: { 'zh-CN': '首页', en: 'Home', ja: 'ホーム' } } },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/store/useSubjectStore': { useSubjectStore: () => ({ subjects: [] }) },
      '@/store/useWorkspaceNavStore': { useWorkspaceNavStore: () => ({ subjectName: '' }) },
      '@/api/tauri': {
        isTauriEnvironment: () => false,
        minimizeWindow: async () => {},
        toggleMaximizeWindow: async () => {},
        closeWindow: async () => {},
        isWindowMaximized: async () => false,
      },
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  // 120:00 triggers compact sizing; 25:00 returns to normal sizing.
  assert.equal(header.formattedRemainingTime.value, '120:00')
  assert.equal(header.isLongPomodoroTime.value, true)
  pomodoroStore.remainingSeconds = 1500
  assert.equal(header.formattedRemainingTime.value, '25:00')
  assert.equal(header.isLongPomodoroTime.value, false)

  // Paused focus vs paused break use distinct tooltip text.
  const pausedFocusTooltip = header.pomodoroTooltip.value
  pomodoroStore.isBreakPhase = true
  const pausedBreakTooltip = header.pomodoroTooltip.value
  assert.notEqual(pausedBreakTooltip, pausedFocusTooltip)
  assert.match(pausedBreakTooltip, /茶歇已暂停|Break paused/)

  // Paused pill style must not override stroke-dasharray with a short dash pattern.
  const pausedRule = headerCode.match(/\.header-pomodoro-pill\.is-paused\s+\.pomo-progress-path\s*\{[\s\S]*?\}/)?.[0] ?? ''
  assert.ok(pausedRule.length > 0)
  assert.equal(/stroke-dasharray/.test(pausedRule), false)

  // Paused pill stays visible when activeSession exists even if elapsedBeforeRunMs is 0 (e.g. backward clock skew).
  assert.equal(header.isPomodoroActive.value, true)
  pomodoroStore.runtime = { elapsedBeforeRunMs: 0, activeSession: { clientSessionId: 'cs-1', taskId: null, startedAt: '2026-11-28T12:00:00Z' } }
  assert.equal(header.isPomodoroActive.value, true)
  pomodoroStore.runtime = { elapsedBeforeRunMs: 0, activeSession: null }
  assert.equal(header.isPomodoroActive.value, false)

  // PomodoroRing scales long timers cleanly.
  const ringProps = reactive({
    totalSeconds: 7200,
    remainingSeconds: 7200,
    isRunning: false,
    color: '#6B7B5C',
  })
  const ring = scope.run(() => {
    const { content } = compileScript(parse(ringCode).descriptor, { id: 'ring-behavior-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => (name === 'vue' ? { computed, defineComponent } : {}) })
    return exports.default.setup(ringProps, { expose() {}, emit() {} })
  })
  assert.equal(ring.formattedTime.value, '120:00')
  assert.equal(ring.isLongTime.value, true)
  ringProps.remainingSeconds = 1500
  assert.equal(ring.isLongTime.value, false)
})

test('AppHeader syncs maximize state on debounced window resize, guards out-of-order resolves, and cleans up on unmount', async (testContext) => {
  const scope = effectScope()
  const mountCallbacks = []
  const unmountCallbacks = []
  const pendingTimers = new Map()
  let nextTimerId = 1
  const fakeWindow = new EventTarget()
  let removedResize = false
  const origRemoveEventListener = fakeWindow.removeEventListener.bind(fakeWindow)
  fakeWindow.removeEventListener = (type, listener, options) => {
    if (type === 'resize') removedResize = true
    return origRemoveEventListener(type, listener, options)
  }

  const resolvers = []
  let maximizedCallCount = 0
  const authStore = reactive({ isAuthenticated: false, loadAvatar: async () => {} })
  const pomodoroStore = reactive({
    isRunning: ref(false),
    isBreakPhase: ref(false),
    phaseDurationSeconds: ref(1500),
    remainingSeconds: ref(1500),
    runtime: ref({ elapsedBeforeRunMs: 0, activeSession: null }),
  })

  testContext.after(() => scope.stop())

  const header = scope.run(() => {
    const { content } = compileScript(parse(headerCode).descriptor, { id: 'header-resize-behavior-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        onMounted(cb) { mountCallbacks.push(cb) },
        onUnmounted(cb) { unmountCallbacks.push(cb) },
        ref,
      },
      'vue-router': {
        useRoute: () => ({ path: '/', name: 'Dashboard', params: {} }),
        useRouter: () => ({ push: async () => {} }),
      },
      '@tabler/icons-vue': { IconSearch: {} },
      '@/i18n': { t },
      './navigationMessages': { navigationMessages: { home: { 'zh-CN': '首页', en: 'Home', ja: 'ホーム' } } },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/store/useSubjectStore': { useSubjectStore: () => ({ subjects: [] }) },
      '@/store/useWorkspaceNavStore': { useWorkspaceNavStore: () => ({ subjectName: '' }) },
      '@/api/tauri': {
        isTauriEnvironment: () => true,
        minimizeWindow: async () => {},
        toggleMaximizeWindow: async () => {},
        closeWindow: async () => {},
        isWindowMaximized: () => {
          maximizedCallCount += 1
          return new Promise((resolve) => resolvers.push(resolve))
        },
      },
    }
    const exports = {}
    runInNewContext(outputText, {
      exports,
      require: (name) => modules[name] ?? {},
      window: fakeWindow,
      Event: globalThis.Event,
      setTimeout: (fn, ms) => {
        const id = nextTimerId++
        pendingTimers.set(id, { fn, ms })
        return id
      },
      clearTimeout: (id) => {
        pendingTimers.delete(id)
      },
    })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve))

  for (const cb of mountCallbacks) cb()
  assert.equal(maximizedCallCount, 1)
  resolvers[0](false)
  await flushMicrotasks()
  assert.equal(header.isMaximized.value, false)

  // Rapid resize events debounce to a single isWindowMaximized call after 120ms.
  fakeWindow.dispatchEvent(new Event('resize'))
  fakeWindow.dispatchEvent(new Event('resize'))
  assert.equal(pendingTimers.size, 1)
  assert.equal(maximizedCallCount, 1)
  const [debounceEntry] = [...pendingTimers.entries()]
  pendingTimers.delete(debounceEntry[0])
  debounceEntry[1].fn()
  assert.equal(maximizedCallCount, 2)
  resolvers[1](true)
  await flushMicrotasks()
  assert.equal(header.isMaximized.value, true)
  assert.equal(header.windowSizeLabel.value, t({ 'zh-CN': '向下还原', en: 'Restore window', ja: '元のサイズに戻す' }))

  // Out-of-order earlier resolution must not clobber a newer maximize query.
  fakeWindow.dispatchEvent(new Event('resize'))
  const [staleEntry] = [...pendingTimers.entries()]
  pendingTimers.delete(staleEntry[0])
  staleEntry[1].fn() // gen 3 -> resolvers[2]
  const togglePromise = header.handleWindowToggleMaximize() // gen 4 -> resolvers[3]
  await flushMicrotasks()
  assert.equal(maximizedCallCount, 4)
  resolvers[3](false)
  await togglePromise
  assert.equal(header.isMaximized.value, false)
  resolvers[2](true)
  await flushMicrotasks()
  assert.equal(header.isMaximized.value, false)

  // Pending debounce timers and resize listeners are cleared on unmount; post-unmount resolves are ignored.
  fakeWindow.dispatchEvent(new Event('resize'))
  assert.equal(pendingTimers.size, 1)
  for (const cb of unmountCallbacks) cb()
  assert.equal(removedResize, true)
  assert.equal(pendingTimers.size, 0)
  fakeWindow.dispatchEvent(new Event('resize'))
  assert.equal(pendingTimers.size, 0)
  assert.equal(maximizedCallCount, 4)
})
