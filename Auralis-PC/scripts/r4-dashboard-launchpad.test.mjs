import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { computed, createRenderer, defineComponent, effectScope, nextTick, reactive, ref, watch } from 'vue'
import * as vueNamespace from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { storeToRefs } from 'pinia'
import ts from 'typescript'
import { locale, setLocale, t } from '../src/i18n.ts'
import * as localProjectionEvents from '../src/services/localProjectionEvents.ts'
import * as recentTracker from '../src/services/recentLearningTracker.ts'
import * as taskSchedulePlanner from '../src/services/taskSchedulePlanner.ts'
import * as taskViewRules from '../src/services/taskViewRules.ts'
import * as filePreview from '../src/utils/filePreview.ts'
import * as statsMetrics from '../src/utils/statsMetrics.ts'
import { useZenTooltip } from '../src/composables/useZenTooltip.ts'
import {
  isValidRegistrationTitle,
  sanitizeRegistrationTitle,
  uploadAndRegisterFileSource,
} from '../src/composables/useFileRegistration.ts'

const dashboardSource = await readFile(new URL('../src/views/Dashboard/index.vue', import.meta.url), 'utf8')
const dashboardTodoCardSource = await readFile(new URL('../src/views/Dashboard/components/DashboardTodoCard.vue', import.meta.url), 'utf8')
const dashboardDir = dirname(fileURLToPath(new URL('../src/views/Dashboard/index.vue', import.meta.url)))
const pomodoroSource = await readFile(new URL('../src/views/Pomodoro/index.vue', import.meta.url), 'utf8')
const timerCoreSource = await readFile(new URL('../src/components/pomodoro/TimerCore.vue', import.meta.url), 'utf8')
const taskDialogSource = await readFile(new URL('../src/components/task/TaskCreateDialog.vue', import.meta.url), 'utf8')

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem(key) { return map.get(key) ?? null },
    setItem(key, value) { map.set(key, String(value)) },
    removeItem(key) { map.delete(key) },
  }
}

function setupDashboardHarness(testContext, options = {}) {
  const scope = effectScope()
  const unmountedHandlers = []
  const triggerUnmounted = () => {
    for (const fn of unmountedHandlers.splice(0)) fn()
  }
  testContext.after(() => {
    triggerUnmounted()
    scope.stop()
  })

  const notifications = []
  const confirmCalls = []
  const navigations = []
  const uploads = []
  const cleanedAssets = []
  const createdSources = []
  const windowListeners = new Map()

  const authStore = reactive({
    username: 'Learner',
    isAuthenticated: true,
    loginGeneration: Symbol('gen-initial'),
    user: { id: 'user-1' },
    serverDeviceId: 'device-1',
    sessionId: 'session-1',
    ...(options.authOverrides ?? {}),
  })

  const taskStore = reactive({
    allTasks: ref(options.tasks ?? []),
    pendingTasks: computed(() =>
      taskStore.allTasks.filter((task) => !task.scheduledAt && !taskViewRules.isCompletedTask(task) && task.status !== 'cancelled'),
    ),
    currentNow: new Date('2026-11-27T10:00:00Z'),
    fetchTasks: async () => taskStore.allTasks,
    addTask: options.addTask ?? (async () => 'new-task'),
    updateTaskStatus: options.updateTaskStatus ?? (async (id, status) => {
      taskStore.allTasks = taskStore.allTasks.map((item) => (item.id === id ? { ...item, status } : item))
    }),
    updateTaskDetails: options.updateTaskDetails ?? (async () => {}),
    scheduleTask: options.scheduleTask ?? (async () => {}),
    deleteTask: options.deleteTask ?? (async (id) => {
      taskStore.allTasks = taskStore.allTasks.filter((item) => item.id !== id)
    }),
    unscheduleTask: options.unscheduleTask ?? (async () => {}),
  })

  const knowledgeStore = reactive({
    recentBlocks: ref(options.blocks ?? []),
    fetchBlocks: options.fetchBlocks ?? (async () => []),
    loadLocalBlocks: options.loadLocalBlocks ?? (async () => []),
  })

  const subjectStore = reactive({
    subjects: ref(options.subjects ?? []),
    loadSubjects: options.loadSubjects ?? (async () => {}),
  })

  const sourceStore = reactive({
    sources: ref(options.sources ?? []),
    loadSources: async () => sourceStore.sources,
    createFileSource: options.createFileSource ?? (async (subjectId, name, assetId, outline, sizeBytes) => {
      const record = { subjectId, name, assetId, outline, sizeBytes }
      createdSources.push(record)
      return `source-${createdSources.length}`
    }),
  })

  const reviewStore = reactive({
    loadSubjectStates: options.loadSubjectStates ?? (async () => []),
    loadAllSubjectsDueSummary: options.loadAllSubjectsDueSummary ?? (async () => ({})),
  })

  const pomodoroStore = reactive({
    isRunning: ref(false),
    isBreakPhase: ref(false),
    focusSecondsToday: ref(1800),
    getCurrentElapsedFocusSeconds: () => 0,
    initialize: async () => {},
  })

  const assetStore = reactive({
    upload: options.upload ?? (async (file) => {
      uploads.push(file.name)
      return { id: `asset-${uploads.length}`, sizeBytes: file.size ?? 128 }
    }),
    cleanupUnreferencedAsset: async (assetId, scope) => {
      cleanedAssets.push({ assetId, scope })
      return true
    },
  })

  const confirmMock = options.confirm ?? (async (message, title) => {
    confirmCalls.push({ message, title })
    return 'confirm'
  })

  const route = reactive({ path: '/', query: { ...(options.routeQuery ?? {}) }, hash: '' })

  const modules = {
    vue: {
      computed,
      defineComponent,
      nextTick,
      reactive,
      ref,
      watch,
      onMounted(fn) {
        if (options.runMounted) void fn()
      },
      onUnmounted(fn) { unmountedHandlers.push(fn) },
    },
    'vue-router': {
      useRouter: () => ({
        push: async (location) => { navigations.push(location) },
        replace: async (next) => {
          if (next?.query !== undefined) route.query = { ...next.query }
        },
      }),
      useRoute: () => route,
    },
    pinia: { storeToRefs },
    '@/i18n': { locale, t },
    'element-plus': {
      ElNotification: (payload) => notifications.push(payload),
      ElMessageBox: { confirm: confirmMock },
    },
    '@tabler/icons-vue': {},
    '@/store/useKnowledgeStore': {
      useKnowledgeStore: () => knowledgeStore,
    },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
    '@/store/useTaskStore': {
      useTaskStore: () => taskStore,
    },
    '@/store/useSourceStore': { useSourceStore: () => sourceStore },
    '@/store/useReviewStore': { useReviewStore: () => reviewStore },
    '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
    '@/store/useAssetStore': { useAssetStore: () => assetStore },
    '@/services/taskViewRules': taskViewRules,
    '@/services/taskSchedulePlanner': taskSchedulePlanner,
    '@/services/recentLearningTracker': recentTracker,
    '@/services/localProjectionEvents': localProjectionEvents,
    '@/utils/filePreview': filePreview,
    '@/composables/useZenTooltip': { useZenTooltip },
    '@/composables/useFileRegistration': {
      isValidRegistrationTitle,
      sanitizeRegistrationTitle,
      uploadAndRegisterFileSource,
    },
    '@/utils/statsMetrics': statsMetrics,
    '@/utils/subjectIcon': { getSubjectIconComponent: () => ({}) },
    '@/components/timeline/TimelineMonthView.vue': {},
    '@/components/timeline/TimelineEventPopover.vue': {},
    '@/components/knowledge/KnowledgeBlockViewDialog.vue': {},
    '@/components/asset/FileRegisterDialog.vue': {},
  }

  const fakeWindow = {
    addEventListener(type, fn) { windowListeners.set(type, fn) },
    removeEventListener(type) { windowListeners.delete(type) },
    dispatchEvent(event) {
      const fn = windowListeners.get(event.type)
      if (fn) fn(event)
    },
  }

  let formatters = null
  const page = scope.run(() => {
    const { content } = compileScript(parse(dashboardSource).descriptor, { id: 'dashboard-launchpad-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const localModuleCache = new Map()
    const sandboxBase = {
      Error,
      window: fakeWindow,
      CustomEvent: class {
        constructor(type, init = {}) {
          this.type = type
          this.detail = init.detail
        }
      },
      console: { error() {}, warn() {} },
    }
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
    const exports = {}
    runInNewContext(outputText, {
      ...sandboxBase,
      exports,
      require: (name) => {
        if (name.startsWith('./') || name.startsWith('../')) {
          if (name.endsWith('.vue') || name.endsWith('.css')) return {}
          return loadLocalModule(dashboardDir, name)
        }
        return modules[name] ?? {}
      },
    })
    formatters = loadLocalModule(dashboardDir, './dashboardFormatters')
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  return {
    page,
    formatters,
    route,
    authStore,
    knowledgeStore,
    taskStore,
    subjectStore,
    sourceStore,
    pomodoroStore,
    notifications,
    confirmCalls,
    navigations,
    uploads,
    cleanedAssets,
    createdSources,
    fakeWindow,
    triggerUnmounted,
  }
}

test('recentLearningTracker isolates scopes safely and resolves deleted/deduped continue items', (testContext) => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const memoryStorage = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage })
  testContext.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
  })

  const scopeSlash = { userId: 'user/a', serverDeviceId: 'dev:1' }
  const scopeEncoded = { userId: 'user%2Fa', serverDeviceId: 'dev:1' }

  recentTracker.recordRecentSubjectVisit(scopeSlash, 'subj-empty')
  recentTracker.recordRecentSubjectVisit(scopeSlash, 'subj-math')
  recentTracker.recordRecentFileVisit(scopeSlash, 'subj-math', 'src-1')
  recentTracker.recordRecentFileVisit(scopeSlash, 'subj-math', 'src-deleted')
  recentTracker.recordRecentSubjectVisit(scopeSlash, 'subj-deleted')
  recentTracker.recordRecentFileVisit(scopeEncoded, 'subj-other', 'src-other')

  const entriesSlash = recentTracker.readRecentLearningEntries(scopeSlash)
  const entriesEncoded = recentTracker.readRecentLearningEntries(scopeEncoded)
  assert.equal(entriesEncoded.length, 1)
  assert.equal(entriesEncoded[0].subjectId, 'subj-other')
  assert.equal(entriesSlash.some((item) => item.subjectId === 'subj-other'), false)

  const cards = recentTracker.resolveContinueLearningItems({
    entries: entriesSlash,
    subjects: [
      { id: 'subj-math', name: '高等数学', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null, fileCount: 2, blockCount: 5 },
      { id: 'subj-empty', name: '线性代数', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null, fileCount: 0, blockCount: 0 },
      { id: 'subj-extra', name: '操作系统', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null, updatedAt: '2026-11-26T00:00:00Z', fileCount: 1, blockCount: 0 },
    ],
    sources: [
      { id: 'src-1', subjectId: 'subj-math', type: 'FILE', name: '微积分精讲.pdf', filePath: 'a1', fileType: 'application/octet-stream', fileSize: 100, version: 1, deletedAt: null, updatedAt: '2026-11-25T00:00:00Z' },
      { id: 'src-2', subjectId: 'subj-extra', type: 'FILE', name: '进程调度.pptx', filePath: 'a2', fileType: 'application/octet-stream', fileSize: 100, version: 1, deletedAt: null, updatedAt: '2026-11-27T00:00:00Z' },
    ],
    limit: 4,
  })

  assert.deepEqual(cards.map((card) => card.key), [
    'file:src-1',
    'subject:subj-empty',
    'file:src-2',
  ])
  assert.equal(cards.some((card) => card.subjectId === 'subj-deleted' || card.sourceId === 'src-deleted'), false)
  assert.equal(cards.some((card) => card.key === 'subject:subj-math'), false)
})

test('Dashboard pending todos support complete/revert, edit retry, delete confirmation, and Pomodoro launch', async (testContext) => {
  const writes = []
  const updates = []
  const deletes = []
  let confirmShouldResolve = false

  const todoTask = {
    id: 'todo-1',
    subjectId: 'subj-1',
    subject: '高等数学',
    title: '整理泰勒展开错题',
    description: '保留原始备注',
    status: 'pending',
    dueAt: '2026-11-28T23:59:59.999Z',
    durationMinutes: 60,
    version: 1,
    deletedAt: null,
  }

  const { page, notifications, navigations } = setupDashboardHarness(testContext, {
    tasks: [todoTask],
    subjects: [{ id: 'subj-1', name: '高等数学', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null }],
    updateTaskStatus: (id, status) => new Promise((resolve, reject) => writes.push({ id, status, resolve, reject })),
    updateTaskDetails: (id, changes) => new Promise((resolve, reject) => updates.push({ id, changes, resolve, reject })),
    deleteTask: (id) => new Promise((resolve, reject) => deletes.push({ id, resolve, reject })),
    confirm: async () => {
      if (!confirmShouldResolve) throw 'cancel'
      return 'confirm'
    },
  })

  // 1. Direct completion checkbox with optimistic calibration on error
  const checkbox = { checked: true }
  const togglePromise = page.toggleTaskCompletion(todoTask, { currentTarget: checkbox })
  await page.toggleTaskCompletion(todoTask, { currentTarget: checkbox })
  assert.equal(writes.length, 1)
  writes[0].reject(new Error('offline write failed'))
  await togglePromise
  assert.equal(checkbox.checked, false)
  assert.equal(notifications.at(-1).type, 'error')

  // 2. Edit pending task via popover retains open popover on failure and succeeds on retry
  page.openEditTaskDialog(todoTask)
  assert.equal(page.taskPopoverVisible.value, true)
  const editPayload = {
    mode: 'edit',
    taskId: 'todo-1',
    title: '整理高数二阶导数',
    description: todoTask.description,
    subjectId: null,
    location: '图书馆 3F',
    dueAt: todoTask.dueAt,
    scheduledAt: null,
    durationMinutes: 90,
    scheduleChanged: false,
  }
  const failedEdit = page.handleSavePopover(editPayload)
  assert.equal(updates.length, 1)
  updates[0].reject(new Error('edit failed'))
  await failedEdit
  assert.equal(page.taskPopoverVisible.value, true)
  assert.equal(page.editingTask.value?.id, 'todo-1')

  const retryEdit = page.handleSavePopover(editPayload)
  assert.equal(updates.length, 2)
  assert.equal(updates[1].changes.location, '图书馆 3F')
  assert.equal(updates[1].changes.subjectId, null)
  updates[1].resolve()
  await retryEdit
  assert.equal(page.taskPopoverVisible.value, false)
  assert.equal(notifications.at(-1).type, 'success')

  // 3. Delete confirmation abort vs execution with double-click guard
  const countBeforeCancel = notifications.length
  await page.handleDeleteTask(todoTask)
  assert.equal(deletes.length, 0)
  assert.equal(notifications.length, countBeforeCancel)

  confirmShouldResolve = true
  const deletePromise = page.handleDeleteTask(todoTask)
  await page.handleDeleteTask(todoTask)
  await nextTick()
  assert.equal(deletes.length, 1)
  assert.equal(deletes[0].id, 'todo-1')
  deletes[0].resolve()
  await deletePromise
  assert.equal(notifications.at(-1).type, 'success')

  // 4. Launch Pomodoro with taskId
  page.startFocusForTask(todoTask)
  assert.deepEqual(plain(navigations.at(-1)), { path: '/pomodoro', query: { taskId: 'todo-1' } })
})

test('Dashboard defaults to readonly month showcase, drills into selected day chronologically, and links to Timeline', async (testContext) => {
  const laterTask = {
    id: 'sched-later',
    title: '下午概率论习题',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 28, 15, 0).toISOString(),
    durationMinutes: 60,
    version: 1,
    deletedAt: null,
  }
  const overlappingEarlier = {
    id: 'sched-overlap',
    title: '午后重叠梳理',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 28, 14, 30).toISOString(),
    durationMinutes: 45,
    location: 'Library 2F',
    version: 1,
    deletedAt: null,
  }
  const crossMonthTask = {
    id: 'sched-next-month',
    title: '下月模拟测试',
    status: 'scheduled',
    scheduledAt: new Date(2026, 11, 15, 9, 30).toISOString(),
    durationMinutes: 45,
    version: 1,
    deletedAt: null,
  }
  const { page, navigations } = setupDashboardHarness(testContext, {
    tasks: [laterTask, overlappingEarlier, crossMonthTask],
  })

  assert.equal(page.dashboardViewMode.value, 'month')
  assert.equal(page.selectedDateKey.value, '2026-11-27')

  page.openDashboardDayView('2026-11-28')
  assert.equal(page.dashboardViewMode.value, 'day')
  assert.equal(page.selectedDateKey.value, '2026-11-28')
  assert.deepEqual(page.dayScheduledTasks.value.map((task) => task.id), ['sched-overlap', 'sched-later'])
  assert.equal(page.overlappingDayTaskIds.value.has('sched-overlap'), true)
  assert.equal(page.overlappingDayTaskIds.value.has('sched-later'), true)

  page.openDashboardDayView('2026-12-15')
  assert.deepEqual(page.dayScheduledTasks.value.map((task) => task.id), ['sched-next-month'])
  page.openDashboardDayView('2026-11-28')

  page.openTimelineForSelectedDate()
  assert.deepEqual(plain(navigations.at(-1)), { path: '/timeline', query: { date: '2026-11-28', view: 'day' } })

  page.returnToDashboardMonthView()
  assert.equal(page.dashboardViewMode.value, 'month')
  page.openTimelineForSelectedDate()
  assert.deepEqual(plain(navigations.at(-1)), { path: '/timeline', query: { date: '2026-11-28', view: 'month' } })
})

test('Dashboard due reviews summarize due + learning counts and discard stale loginGeneration reads', async (testContext) => {
  const deferredSummary = Promise.withResolvers()

  const { page, navigations } = setupDashboardHarness(testContext, {
    subjects: [
      { id: 'subj-math', name: '高等数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 4 },
      { id: 'subj-eng', name: '英语', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 1 },
      { id: 'subj-empty', name: '物理', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 0 },
    ],
    loadAllSubjectsDueSummary: async () => deferredSummary.promise,
  })

  const firstLoad = page.loadDueReviewsSummary()
  deferredSummary.resolve({
    'subj-math': { dueCount: 2, pendingLearningCount: 1 },
    'subj-eng': { dueCount: 0, pendingLearningCount: 0 },
  })
  await firstLoad

  assert.equal(page.reviewSubjects.value.length, 1)
  assert.equal(page.reviewSubjects.value[0].subjectId, 'subj-math')
  assert.equal(page.reviewSubjects.value[0].dueCount, 2)
  assert.equal(page.reviewSubjects.value[0].pendingLearningCount, 1)
  assert.equal(page.totalDueReviewCount.value, 3)

  page.openSubjectReview(page.reviewSubjects.value[0])
  assert.deepEqual(plain(navigations.at(-1)), {
    path: '/subject/subj-math',
    query: { view: 'review', reviewState: 'due' },
  })

  // Stale loginGeneration check: first read stalls on old generation while new generation returns empty
  const staleDeferred = Promise.withResolvers()
  const genBefore = Symbol('gen-before')
  const genAfter = Symbol('gen-after')
  let loadCalls = 0

  const staleHarness = setupDashboardHarness(testContext, {
    authOverrides: { loginGeneration: genBefore },
    subjects: [{ id: 'subj-math', name: '高等数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 1 }],
    loadAllSubjectsDueSummary: async () => {
      loadCalls += 1
      return loadCalls === 1 ? staleDeferred.promise : {}
    },
  })
  const staleLoad = staleHarness.page.loadDueReviewsSummary()
  staleHarness.authStore.loginGeneration = genAfter
  await nextTick()
  staleDeferred.resolve({ 'subj-math': { dueCount: 1, pendingLearningCount: 0 } })
  await staleLoad
  assert.equal(staleHarness.page.reviewSubjects.value.length, 0)
})

test('Dashboard due-review panel splits due vs 0-due subjects, resets collapse on loginGeneration change, and bounds ratio bar', async (testContext) => {
  const genBefore = Symbol('gen-before')
  const genAfter = Symbol('gen-after')

  const harness = setupDashboardHarness(testContext, {
    authOverrides: { loginGeneration: genBefore },
    subjects: [
      { id: 'subj-due', name: '编译原理', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 6 },
      { id: 'subj-new', name: '软件工程', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 3 },
    ],
    loadAllSubjectsDueSummary: async () => ({
      'subj-due': { dueCount: 1, pendingLearningCount: 1 },
      'subj-new': { dueCount: 0, pendingLearningCount: 2 },
    }),
  })

  await harness.page.loadDueReviewsSummary()

  assert.deepEqual(plain(harness.page.dueReviewSubjects.value.map((item) => item.subjectId)), ['subj-due'])
  assert.deepEqual(plain(harness.page.zeroDueReviewSubjects.value.map((item) => item.subjectId)), ['subj-new'])
  assert.equal(harness.page.totalDueOnlyCount.value, 1)
  assert.equal(harness.page.totalDueReviewCount.value, 4)

  assert.equal(harness.page.showZeroDueSubjects.value, false)
  harness.page.showZeroDueSubjects.value = true
  assert.equal(harness.page.showZeroDueSubjects.value, true)
  harness.authStore.loginGeneration = genAfter
  await nextTick()
  assert.equal(harness.page.showZeroDueSubjects.value, false)

  assert.equal(harness.page.getReviewDueBarPercent({ dueCount: 0, pendingLearningCount: 10 }), 0)
  assert.equal(harness.page.getReviewDueBarPercent({ dueCount: 10, pendingLearningCount: 0 }), 100)
  assert.equal(harness.page.getReviewDueBarPercent({ dueCount: 5, pendingLearningCount: 5 }), 50)
  assert.equal(harness.page.getReviewDueBarPercent({ dueCount: 1, pendingLearningCount: 100 }), 6)
  assert.equal(harness.page.getReviewDueBarPercent({ dueCount: 100, pendingLearningCount: 1 }), 94)
})

test('Dashboard hydrateDashboardData queries due summary once without duplicate watcher passes', async (testContext) => {
  let summaryCalls = 0
  let harnessRef = null

  const harness = setupDashboardHarness(testContext, {
    loadSubjects: async () => {
      harnessRef.subjectStore.subjects = [
        { id: 'subj-a', name: '高等数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 2 },
      ]
    },
    fetchBlocks: async () => {
      harnessRef.knowledgeStore.recentBlocks = [
        { id: 'kb-1', subjectId: 'subj-a', title: '极限定义', createdAt: '2026-11-27T00:00:00.000Z' },
      ]
      return harnessRef.knowledgeStore.recentBlocks
    },
    loadAllSubjectsDueSummary: async () => {
      summaryCalls += 1
      return {
        'subj-a': { dueCount: summaryCalls, pendingLearningCount: 1 },
      }
    },
  })
  harnessRef = harness

  await harness.page.hydrateDashboardData()
  assert.equal(summaryCalls, 1)
  assert.equal(harness.page.reviewSubjects.value.length, 1)
  assert.equal(harness.page.reviewSubjects.value[0].dueCount, 1)

  // Post-hydration knowledge block additions still trigger a fresh due summary read
  harness.knowledgeStore.recentBlocks = [
    ...harness.knowledgeStore.recentBlocks,
    { id: 'kb-2', subjectId: 'subj-a', title: '泰勒公式', createdAt: '2026-11-27T01:00:00.000Z' },
  ]
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(summaryCalls, 2)
  assert.equal(harness.page.reviewSubjects.value[0].dueCount, 2)

  // Replacing recentBlocks with the same length (e.g. in-place edit or balanced sync) also refreshes summary
  harness.knowledgeStore.recentBlocks = [
    { id: 'kb-1', subjectId: 'subj-a', title: '极限定义（修订）', createdAt: '2026-11-27T00:00:00.000Z' },
    harness.knowledgeStore.recentBlocks[1],
  ]
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(summaryCalls, 3)
  assert.equal(harness.page.reviewSubjects.value[0].dueCount, 3)
})

test('Dashboard sequential drag-and-drop prompts subject confirmation one file at a time', async (testContext) => {
  const { page, notifications, uploads, createdSources } = setupDashboardHarness(testContext, {
    subjects: [{ id: 'subj-1', name: '计算机网络', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }],
  })

  const fileA = { name: 'chapter1.pdf', size: 1024 }
  const fileB = { name: 'chapter2.pptx', size: 2048 }
  const badFile = { name: 'budget.xlsx', size: 512 }

  page.handlePageDrop({
    preventDefault() {},
    dataTransfer: { types: ['Files'], files: [badFile, fileA, fileB] },
  })

  assert.equal(notifications.at(-1).type, 'warning')
  assert.equal(page.showFileImportModal.value, true)
  assert.equal(page.activeImportFile.value?.name, 'chapter1.pdf')
  assert.match(page.fileImportModalTitle.value, /\(1\/2\)/)

  await page.handleImportFileSubmit({ file: fileA, name: 'chapter1.pdf', subjectId: 'subj-1' })
  assert.deepEqual(uploads, ['chapter1.pdf'])
  assert.equal(createdSources.length, 1)
  assert.equal(page.showFileImportModal.value, true)
  assert.equal(page.activeImportFile.value?.name, 'chapter2.pptx')
  assert.match(page.fileImportModalTitle.value, /\(2\/2\)/)

  await page.handleImportFileSubmit({ file: fileB, name: 'chapter2.pptx', subjectId: 'subj-1' })
  assert.deepEqual(uploads, ['chapter1.pdf', 'chapter2.pptx'])
  assert.equal(createdSources.length, 2)
  assert.equal(page.showFileImportModal.value, false)
  assert.equal(page.importFileQueue.value.length, 0)
})

test('Pomodoro accepts ?taskId for pending tasks and does not override an active running session', async (testContext) => {
  const scope = effectScope()
  testContext.after(() => scope.stop())

  const route = reactive({ path: '/pomodoro', query: { taskId: 'pending-1' }, hash: '' })
  const replaced = []
  const authStore = reactive({
    loginGeneration: Symbol('pomodoro-gen-1'),
  })
  const subjectStore = reactive({
    subjects: ref([{ id: 's1', name: '计算机体系结构', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }]),
    loadSubjects: async () => {},
  })
  const taskStore = reactive({
    currentNow: ref(new Date('2026-11-28T12:00:00Z')),
    allTasks: ref([
      { id: 'pending-1', subjectId: 's1', title: '精读论文导论', status: 'pending', durationMinutes: 45, version: 1, deletedAt: null },
      { id: 'sched-1', subjectId: 's1', title: '晚间复习', status: 'scheduled', scheduledAt: '2099-11-27T12:00:00Z', durationMinutes: 30, version: 1, deletedAt: null },
    ]),
    loadLocalTasks: async () => {},
    fetchTasks: async () => {},
    updateTaskStatus: async (id, status) => {
      taskStore.allTasks = taskStore.allTasks.map((item) => (item.id === id ? { ...item, status } : item))
    },
  })
  const syncedFocusDurations = []
  const pomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      elapsedBeforeRunMs: 0,
      activeSession: null,
      durations: { focusDurationSeconds: 1500 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    setFocusDurationSeconds: async (seconds) => {
      syncedFocusDurations.push(seconds)
      return true
    },
  })

  const setupPomodoro = () => scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-handoff-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: { computed, defineComponent, nextTick, reactive, ref, watch, onMounted() {}, onUnmounted() {} },
      'vue-router': {
        useRoute: () => route,
        useRouter: () => ({
          replace: async (loc) => {
            replaced.push(loc)
            route.query = loc.query
          },
        }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: () => {} },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => taskStore },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  const page = setupPomodoro()
  assert.equal(page.displayedTask.value.id, 'pending-1')
  assert.equal(page.displayedTask.value.isFreeStudy, false)
  assert.equal(page.displayedTask.value.isScheduled, false)
  assert.equal(page.displayedTask.value.subjectName, '计算机体系结构')
  assert.equal(syncedFocusDurations.at(-1), 45 * 60)
  assert.equal(replaced.length, 1)
  assert.equal(route.query.taskId, undefined)

  page.selectTaskOption('sched-1')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'sched-1')
  assert.equal(syncedFocusDurations.at(-1), 30 * 60)

  await page.markSelectedTaskComplete()
  await nextTick()
  assert.equal(taskStore.allTasks.find((item) => item.id === 'sched-1')?.status, 'completed')
  assert.equal(page.displayedTask.value.id, 'free-study')
  assert.equal(syncedFocusDurations.at(-1), 25 * 60)

  page.selectTaskOption('pending-1')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'pending-1')
  assert.equal(syncedFocusDurations.at(-1), 45 * 60)

  authStore.loginGeneration = Symbol('pomodoro-gen-2')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'free-study')
  assert.equal(syncedFocusDurations.at(-1), 25 * 60)

  const countBeforeActive = syncedFocusDurations.length
  pomodoroStore.runtime = {
    phase: 'focus',
    elapsedBeforeRunMs: 0,
    activeSession: { taskId: 'pending-1', clientSessionId: 'cs-1' },
    durations: { focusDurationSeconds: 1500 },
  }
  route.query = { taskId: 'sched-1' }
  assert.equal(page.applyRequestedTaskFromRoute(), false)
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'pending-1')
  assert.equal(syncedFocusDurations.length, countBeforeActive)
})

test('Pomodoro excludes naturally elapsed scheduled and overdue unscheduled tasks from task picker', async (testContext) => {
  const scope = effectScope()
  testContext.after(() => scope.stop())

  const route = reactive({ path: '/pomodoro', query: {}, hash: '' })
  const authStore = reactive({
    loginGeneration: Symbol('pomodoro-gen-elapsed'),
  })
  const subjectStore = reactive({
    subjects: ref([{ id: 's1', name: '计算机体系结构', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }]),
    loadSubjects: async () => {},
  })
  const taskStore = reactive({
    currentNow: ref(new Date('2026-11-28T12:00:00Z')),
    allTasks: ref([
      {
        id: 'sched-ended',
        subjectId: 's1',
        title: '上午限时训练',
        status: 'scheduled',
        scheduledAt: '2026-11-28T09:30:00Z',
        durationMinutes: 90,
        version: 1,
        deletedAt: null,
      },
      {
        id: 'sched-active',
        subjectId: 's1',
        title: '午间论文精读',
        status: 'scheduled',
        scheduledAt: '2026-11-28T11:30:00Z',
        durationMinutes: 60,
        version: 1,
        deletedAt: null,
      },
      {
        id: 'pending-overdue',
        subjectId: 's1',
        title: '昨日遗留整理',
        status: 'pending',
        dueAt: '2026-11-27T15:59:59.999Z',
        durationMinutes: 40,
        version: 1,
        deletedAt: null,
      },
      {
        id: 'pending-active',
        subjectId: 's1',
        title: '明日章节预习',
        status: 'pending',
        dueAt: '2026-11-29T15:59:59.999Z',
        durationMinutes: 45,
        version: 1,
        deletedAt: null,
      },
    ]),
    loadLocalTasks: async () => {},
    fetchTasks: async () => {},
    updateTaskStatus: async () => {},
  })
  const syncedFocusDurations = []
  const pomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      elapsedBeforeRunMs: 0,
      activeSession: null,
      durations: { focusDurationSeconds: 1500 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    setFocusDurationSeconds: async (seconds) => {
      syncedFocusDurations.push(seconds)
      return true
    },
  })

  const page = scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-elapsed-filter-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: { computed, defineComponent, nextTick, reactive, ref, watch, onMounted() {}, onUnmounted() {} },
      'vue-router': {
        useRoute: () => route,
        useRouter: () => ({ replace: async () => {} }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: () => {} },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => taskStore },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  assert.deepEqual(plain(page.timelineTasks.value.map((item) => item.id)), ['sched-active'])
  assert.deepEqual(plain(page.pendingFocusTasks.value.map((item) => item.id)), ['pending-active'])
  assert.equal(page.displayedTask.value.id, 'sched-active')
  assert.equal(syncedFocusDurations.at(-1), 60 * 60)

  route.query = { taskId: 'sched-ended' }
  assert.equal(page.applyRequestedTaskFromRoute(), false)
  assert.equal(page.displayedTask.value.id, 'sched-active')

  route.query = { taskId: 'pending-overdue' }
  assert.equal(page.applyRequestedTaskFromRoute(), false)
  assert.equal(page.displayedTask.value.id, 'sched-active')
  route.query = {}

  taskStore.currentNow = new Date('2026-11-28T12:30:00Z')
  await nextTick()
  assert.deepEqual(plain(page.timelineTasks.value.map((item) => item.id)), [])
  assert.equal(page.displayedTask.value.id, 'free-study')
  assert.equal(syncedFocusDurations.at(-1), 25 * 60)

  taskStore.currentNow = new Date('2026-11-28T12:00:00Z')
  await nextTick()
  pomodoroStore.runtime = {
    phase: 'focus',
    elapsedBeforeRunMs: 0,
    activeSession: { taskId: 'sched-active', clientSessionId: 'cs-active' },
    durations: { focusDurationSeconds: 3600 },
  }
  await nextTick()
  taskStore.currentNow = new Date('2026-11-28T12:45:00Z')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'sched-active')
})

test('TaskCreateDialog edit mode preserves untouched exact dueAt and clears on edit', async (testContext) => {
  const scope = effectScope()
  testContext.after(() => scope.stop())

  const emitted = []
  const originalDueAt = '2026-12-01T14:30:00.000Z'
  const props = reactive({
    modelValue: false,
    saving: false,
    subjects: [{ id: 's1', name: '高等数学', icon: 'book' }],
    initialName: '完成第三章习题',
    defaultSubjectId: 's1',
    defaultDuration: 90,
    defaultDue: '2026-12-01',
    originalDueAt,
    initialDesc: '原有备注',
  })

  const { content } = compileScript(parse(taskDialogSource).descriptor, { id: 'task-edit-dialog-test' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const modules = {
    vue: { computed, defineComponent, nextTick, reactive, ref, watch, onUnmounted() {} },
    '@/i18n': { t },
    'element-plus/theme-chalk/el-date-picker.css': {},
    'element-plus/theme-chalk/el-date-picker-panel.css': {},
    '@/components/modal/ModalShell.vue': {},
    '@/store/useSubjectStore': { useSubjectStore: () => ({ subjects: [] }) },
    '@/services/taskViewRules': taskViewRules,
    '@/utils/subjectIcon': { getSubjectIconComponent: () => ({}) },
  }
  const exports = {}
  runInNewContext(outputText, { exports, window: { addEventListener() {}, removeEventListener() {} }, require: (name) => modules[name] ?? {} })
  const dialog = scope.run(() => exports.default.setup(props, {
    expose() {},
    emit: (event, payload) => { if (event === 'submit') emitted.push(payload) },
  }))

  props.modelValue = true
  await nextTick()
  assert.equal(dialog.form.name, '完成第三章习题')
  assert.equal(dialog.form.duration, 90)
  assert.equal(dialog.form.due, '2026-12-01')

  dialog.form.name = '完成第三章错题'
  dialog.handleSubmit()
  assert.equal(emitted.at(-1).name, '完成第三章错题')
  assert.equal(emitted.at(-1).dueAt, originalDueAt)
  assert.equal(emitted.at(-1).desc, '原有备注')

  dialog.dueDateTouched.value = true
  dialog.form.due = '2026-12-02'
  dialog.handleSubmit()
  assert.equal(emitted.at(-1).dueAt, taskViewRules.localDateEndOfDay('2026-12-02').toISOString())

  dialog.form.due = ''
  dialog.handleSubmit()
  assert.equal(emitted.at(-1).dueAt, undefined)
})

test('Dashboard file import closes queue and suppresses notification if loginGeneration changes mid-upload', async (testContext) => {
  const uploadDeferred = Promise.withResolvers()
  const genBefore = Symbol('gen-before')
  const genAfter = Symbol('gen-after')

  const harness = setupDashboardHarness(testContext, {
    authOverrides: { loginGeneration: genBefore },
    subjects: [{ id: 'subj-1', name: '高等数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }],
    upload: async () => uploadDeferred.promise,
  })

  const fileA = { name: 'a.pdf', size: 1024 }
  const fileB = { name: 'b.pdf', size: 1024 }
  harness.page.handlePageDrop({
    preventDefault() {},
    dataTransfer: { types: ['Files'], files: [fileA, fileB] },
  })
  assert.equal(harness.page.showFileImportModal.value, true)

  const submitPromise = harness.page.handleImportFileSubmit({ file: fileA, name: 'a.pdf', subjectId: 'subj-1' })
  harness.authStore.loginGeneration = genAfter
  uploadDeferred.reject(new Error('ASSET_IDENTITY_CHANGED'))
  await submitPromise

  assert.equal(harness.page.showFileImportModal.value, false)
  assert.equal(harness.page.importFileQueue.value.length, 0)
  assert.equal(harness.notifications.filter((n) => n.type === 'error').length, 0)
})

test('Dashboard cleans up orphan uploaded asset if loginGeneration changes post-upload or createFileSource throws', async (testContext) => {
  const uploadDeferred = Promise.withResolvers()
  const genA = Symbol('gen-a')
  const genB = Symbol('gen-b')

  const staleHarness = setupDashboardHarness(testContext, {
    authOverrides: { loginGeneration: genA, user: { id: 'user-a' }, serverDeviceId: 'dev-a' },
    subjects: [{ id: 'subj-1', name: '高等数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }],
    upload: async () => uploadDeferred.promise,
  })
  const pending = staleHarness.page.handleImportFileSubmit({
    file: { name: 'orphan.pdf', size: 1024 },
    name: 'orphan.pdf',
    subjectId: 'subj-1',
  })
  staleHarness.authStore.loginGeneration = genB
  uploadDeferred.resolve({ id: 'asset-orphan-switch', sizeBytes: 1024 })
  await pending
  assert.equal(staleHarness.createdSources.length, 0)
  assert.deepEqual(plain(staleHarness.cleanedAssets), [
    { assetId: 'asset-orphan-switch', scope: { userId: 'user-a', serverDeviceId: 'dev-a' } },
  ])

  const failHarness = setupDashboardHarness(testContext, {
    authOverrides: { loginGeneration: genB, user: { id: 'user-b' }, serverDeviceId: 'dev-b' },
    subjects: [{ id: 'subj-1', name: '离散数学', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null }],
    upload: async () => ({ id: 'asset-orphan-err', sizeBytes: 512 }),
    createFileSource: async () => { throw new Error('SOURCE_CREATE_FAILED') },
  })
  await failHarness.page.handleImportFileSubmit({
    file: { name: 'err.pdf', size: 512 },
    name: 'err.pdf',
    subjectId: 'subj-1',
  })
  assert.deepEqual(plain(failHarness.cleanedAssets), [
    { assetId: 'asset-orphan-err', scope: { userId: 'user-b', serverDeviceId: 'dev-b' } },
  ])
})

test('SubjectWorkspace honors ?sourceId on mount even when activeSourceFiles starts populated, and supports in-place switch', async () => {
  const workspaceSource = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(workspaceSource, { filename: 'SubjectWorkspace/index.vue' })
  const script = ts.createSourceFile('workspace.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const wantedNames = new Set(['subjectId', 'activeSubject', 'activeSourceFiles', 'selectedFileId', 'selectedAiSourceIds', 'aiReferenceScope', 'centerView', 'tier2Open', 'selectFile'])
  const snippet = script.statements
    .filter((statement) => {
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.some((decl) => {
          const name = decl.name.getText(script)
          return wantedNames.has(name) || name === 'currentLearningScope'
        })
      }
      if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
      const expr = statement.expression
      const callee = expr.expression.getText(script)
      if (callee === 'onMounted') return true
      if (callee === 'watch') {
        const arg0 = expr.arguments[0]?.getText(script) ?? ''
        return arg0 === 'subjectId' || arg0.includes('route.query.sourceId') || arg0.includes('selectedFileId.value')
      }
      return false
    })
    .map((statement) => statement.getText(script))
    .join('\n')

  assert.ok(snippet.includes('requestedSourceId'), 'SubjectWorkspace lifecycle must resolve ?sourceId')

  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const memoryStorage = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage })

  try {
    const scope = effectScope()
    const filesForSubj1 = [
      { id: 'src-1', subjectId: 'subj-1', name: 'first.pdf', ingestionStatus: 'READY' },
      { id: 'src-2', subjectId: 'subj-1', name: 'target.pdf', ingestionStatus: 'READY' },
    ]
    const route = reactive({ params: { id: 'subj-1' }, query: { sourceId: 'src-2' } })
    const replaced = []
    const router = { replace: async (loc) => { replaced.push(loc); route.query = loc.query } }
    const activeSourceFiles = ref([
      { id: 'other-subj-file', subjectId: 'subj-other', name: 'stale-dashboard-list.pdf', ingestionStatus: 'READY' },
      ...filesForSubj1,
    ])
    const selectedFileId = ref(null)
    const selectedAiSourceIds = ref([])
    const aiReferenceScope = ref('SUBJECT')
    const centerView = ref('overview')
    const tier2Open = ref(false)
    const activeSubject = ref({ id: 'subj-1', fileCount: 2 })
    let mountFn = null

    const runtimeScope = {
      ref,
      computed,
      watch: (...args) => scope.run(() => watch(...args)),
      onMounted: (cb) => { mountFn = cb },
      route,
      router,
      authStore: { user: { id: 'u1' }, serverDeviceId: 'd1', isAuthenticated: true, loginGeneration: Symbol('g') },
      subjectStore: {
        setActiveSubject() {},
        async loadSourceFiles() { activeSourceFiles.value = filesForSubj1 },
      },
      sourceStore: { clearActiveSourceFiles() { activeSourceFiles.value = [] } },
      blockStore: { async fetchBlocks() {} },
      noteStore: {
        notes: ref([]),
        isLoading: false,
        async loadLocalNotes() { return [] },
        notesForSubject() { return [] },
      },
      openNoteInEditor: () => {},
      chatStore: { activeSession: { id: 'chat-1' } },
      ensureOverviewRuntime: async () => {},
      startFreshChatSession: async () => 'chat-1',
      startProcessingRefresh: () => {},
      startBlockReviewClock: () => {},
      subscribeProjectionChange: () => () => {},
      unsubscribeWorkspaceProjection: null,
      stopAllManualOverviews: () => {},
      closeUnpinnedDrawer: () => {},
      initSubjectOutlineDraft: () => {},
      initAllFileOutlineDrafts: () => {},
      recordRecentFileVisit: recentTracker.recordRecentFileVisit,
      recordRecentSubjectVisit: recentTracker.recordRecentSubjectVisit,
      selectedText: ref(''),
      selectionPosition: ref(null),
      quotedSelection: ref(''),
      subjectOutlineDraft: ref(''),
      subjectOutlineBaseline: ref(''),
      fileOutlineDrafts: ref({}),
      fileDraftBaselines: ref({}),
      fileDraftRevisions: ref({}),
      fileDraftOutlineGeneratedAt: ref({}),
      subjectOverviewRecord: ref(null),
      fileOverviewRecords: ref({}),
      isSubjectOverviewStale: ref(false),
      subjectOverviewManualError: ref(null),
      fileOverviewManualErrors: ref({}),
      subjectOverviewGenerating: ref(false),
      generatingFileIds: ref(new Set()),
      subjectOutlineSave: ref(null),
      fileOutlineSaves: ref(new Map()),
      isScopeLocked: ref(false),
      isOutlineComposer: ref(false),
      chatSessionInitialization: null,
      overviewRepository: null,
      selectedFileId,
      selectedAiSourceIds,
      aiReferenceScope,
      centerView,
      tier2Open,
      activeSourceFiles,
      activeSubject,
      subjectId: computed(() => route.params.id),
    }

    const filteredSnippet = script.statements
      .filter((statement) => {
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
        const expr = statement.expression
        const callee = expr.expression.getText(script)
        if (callee === 'onMounted') return true
        if (callee === 'watch') {
          const arg0 = expr.arguments[0]?.getText(script) ?? ''
          return arg0.includes('route.query.sourceId') || arg0.includes('selectedFileId.value')
        }
        return false
      })
      .map((statement) => statement.getText(script))
      .join('\n')

    const fnDeclarations = script.statements
      .filter((statement) => ts.isVariableStatement(statement)
        && statement.declarationList.declarations.some((d) => ['selectFile', 'currentLearningScope'].includes(d.name.getText(script))))
      .map((statement) => statement.getText(script))
      .join('\n')

    const { outputText } = ts.transpileModule(`
      let isComponentMounted = false;
      let currentSubjectSwitchGen = 0;
      let fileSelectionGen = 0;
      const onMountedHeadEnd = 0;
      ${fnDeclarations}
      ${filteredSnippet}
    `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

    try {
      new Function(...Object.keys(runtimeScope), `
        var initSubjectOutlineDraft = arguments[0].initSubjectOutlineDraft;
        ${outputText}
      `)
    } catch {
      // ignore dry parse
    }
    const strippedBody = ts.transpileModule(`
      let isComponentMounted = false;
      let currentSubjectSwitchGen = 0;
      let fileSelectionGen = 0;
      ${fnDeclarations}
      ${filteredSnippet.replace(/if\s*\(\s*!isOutlineComposer\.value[\s\S]*?\n\s*\}\s*\)/, '')}
    `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

    new Function(...Object.keys(runtimeScope), strippedBody)(...Object.values(runtimeScope))

    await mountFn()
    await nextTick()
    assert.equal(selectedFileId.value, 'src-2')
    assert.deepEqual(plain(selectedAiSourceIds.value), ['src-2'])
    assert.equal(route.query.sourceId, undefined)

    const recordedAfterMount = recentTracker.readRecentLearningEntries({ userId: 'u1', serverDeviceId: 'd1' })
    assert.deepEqual(recordedAfterMount.map((item) => `${item.kind}:${item.sourceId ?? item.subjectId}`), ['file:src-2'])

    route.query = { sourceId: 'src-1' }
    await nextTick()
    await nextTick()
    assert.equal(selectedFileId.value, 'src-1')
    assert.equal(route.query.sourceId, undefined)

    // In-place ?sourceId works from review/blocks even when selectedFileId is null or already matches targetId
    centerView.value = 'review'
    selectedFileId.value = null
    route.query = { view: 'review', sourceId: 'src-2' }
    await nextTick()
    await nextTick()
    assert.equal(selectedFileId.value, 'src-2')
    assert.equal(centerView.value, 'preview')
    assert.equal(route.query.sourceId, undefined)
    assert.equal(route.query.view, undefined)

    centerView.value = 'blocks'
    route.query = { view: 'blocks', sourceId: 'src-2' }
    await nextTick()
    await nextTick()
    assert.equal(selectedFileId.value, 'src-2')
    assert.equal(centerView.value, 'preview')
    assert.equal(route.query.sourceId, undefined)
    assert.equal(route.query.view, undefined)
    scope.stop()
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
  }
})

test('SubjectWorkspace honors ?noteId on mount and in-place switch', async () => {
  const workspaceSource = await readFile(new URL('../src/views/SubjectWorkspace/index.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(workspaceSource, { filename: 'SubjectWorkspace/index.vue' })
  const script = ts.createSourceFile('workspace-note.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)

  const filteredSnippet = script.statements
    .filter((statement) => {
      if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
      const expr = statement.expression
      const callee = expr.expression.getText(script)
      if (callee === 'onMounted') return true
      if (callee === 'watch') {
        const arg0 = expr.arguments[0]?.getText(script) ?? ''
        return arg0.includes('route.query.noteId')
      }
      return false
    })
    .map((statement) => statement.getText(script))
    .join('\n')

  const fnDeclarations = script.statements
    .filter((statement) => ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some((d) => ['openNoteInEditor', 'subjectId'].includes(d.name.getText(script))))
    .map((statement) => statement.getText(script))
    .join('\n')

  const scope = effectScope()
  const notes = ref([
    { id: 'note-1', subjectId: 'subj-1', noteKind: 'STANDALONE', title: '一阶笔记', contentMarkdown: '' },
    { id: 'note-2', subjectId: 'subj-1', noteKind: 'SUBJECT_AI', title: '总览笔记', contentMarkdown: '' },
    { id: 'note-target', subjectId: 'subj-2', noteKind: 'STANDALONE', title: '目标笔记', contentMarkdown: '' },
  ])
  const route = reactive({ path: '/subject/subj-1', params: { id: 'subj-1' }, query: { noteId: 'note-1' } })
  const router = { replace: async (loc) => { route.query = loc.query } }
  const activeNoteId = ref(null)
  const noteScopeContext = ref(null)
  const centerView = ref('overview')
  const activeSourceFiles = ref([{ id: 'src-1', subjectId: 'subj-1', name: 'first.pdf', ingestionStatus: 'READY' }])
  let mountFn = null

  const runtimeScope = {
    ref,
    computed,
    watch: (...args) => scope.run(() => watch(...args)),
    onMounted: (cb) => { mountFn = cb },
    route,
    router,
    authStore: { user: { id: 'u1' }, serverDeviceId: 'd1', isAuthenticated: true, loginGeneration: Symbol('g') },
    subjectStore: {
      setActiveSubject() {},
      async loadSourceFiles() {},
    },
    sourceStore: { clearActiveSourceFiles() {} },
    blockStore: { async fetchBlocks() {} },
    noteStore: {
      notes,
      isLoading: false,
      async loadLocalNotes() { return notes.value },
      notesForSubject(sid) { return notes.value.filter((item) => item.subjectId === sid) },
      getNoteById(id) { return notes.value.find((item) => item.id === id) ?? null },
    },
    chatStore: { activeSession: { id: 'chat-1' } },
    ensureOverviewRuntime: async () => {},
    startFreshChatSession: async () => 'chat-1',
    startProcessingRefresh: () => {},
    startBlockReviewClock: () => {},
    subscribeProjectionChange: () => () => {},
    unsubscribeWorkspaceProjection: null,
    stopAllManualOverviews: () => {},
    initSubjectOutlineDraft: () => {},
    initAllFileOutlineDrafts: () => {},
    closeUnpinnedDrawer: () => {},
    subjectOutlineDraft: ref(''),
    subjectOutlineBaseline: ref(''),
    fileOutlineDrafts: ref({}),
    fileDraftBaselines: ref({}),
    fileDraftRevisions: ref({}),
    fileDraftOutlineGeneratedAt: ref({}),
    subjectOverviewRecord: ref(null),
    fileOverviewRecords: ref({}),
    isSubjectOverviewStale: ref(false),
    subjectOverviewManualError: ref(null),
    fileOverviewManualErrors: ref({}),
    subjectOverviewGenerating: ref(false),
    generatingFileIds: ref(new Set()),
    subjectOutlineSave: ref(null),
    fileOutlineSaves: ref(new Map()),
    isScopeLocked: ref(false),
    isOutlineComposer: ref(false),
    chatSessionInitialization: null,
    overviewRepository: null,
    selectedFileId: ref(null),
    selectedAiSourceIds: ref([]),
    aiReferenceScope: ref('SUBJECT'),
    activeNoteId,
    noteScopeContext,
    centerView,
    tier2Open: ref(false),
    activeSourceFiles,
  }

  const strippedBody = ts.transpileModule(`
    let isComponentMounted = false;
    let currentSubjectSwitchGen = 0;
    let fileSelectionGen = 0;
    ${fnDeclarations}
    ${filteredSnippet.replace(/if\s*\(\s*!isOutlineComposer\.value[\s\S]*?\n\s*\}\s*\)/, '')}
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

  new Function(...Object.keys(runtimeScope), strippedBody)(...Object.values(runtimeScope))

  await mountFn()
  await nextTick()
  assert.equal(centerView.value, 'note')
  assert.equal(activeNoteId.value, 'note-1')
  assert.equal(route.query.noteId, undefined)

  route.query = { noteId: 'note-2' }
  await nextTick()
  await nextTick()
  assert.equal(activeNoteId.value, 'note-2')
  assert.deepEqual(noteScopeContext.value, { kind: 'subject', id: 'subj-1' })
  assert.equal(route.query.noteId, undefined)

  // Leaving via App.vue out-in transition changes route.path while component is still mounted: must not strip target ?noteId
  route.path = '/subject/subj-2'
  route.params.id = 'subj-2'
  route.query = { noteId: 'note-target' }
  await nextTick()
  assert.equal(activeNoteId.value, 'note-2')
  assert.equal(route.query.noteId, 'note-target')
  scope.stop()
})

test('Dashboard editorial presentation hides email handles, splits extensions, and strips duplicate subject prefixes', async (testContext) => {
  const emailOnly = setupDashboardHarness(testContext, {
    authOverrides: {
      username: 'smoke_user@example.com',
      user: { id: 'user-1', displayName: '  ' },
    },
  })
  assert.equal(emailOnly.page.greetingName.value, '')
  assert.equal(emailOnly.page.greetingText.value.includes('@'), false)
  assert.equal(emailOnly.page.greetingText.value, emailOnly.page.greeting.value)

  const withNickname = setupDashboardHarness(testContext, {
    authOverrides: {
      username: 'smoke_user@example.com',
      user: { id: 'user-2', displayName: 'Mina' },
    },
  })
  assert.equal(withNickname.page.greetingName.value, 'Mina')
  assert.match(withNickname.page.greetingText.value, /Mina/)

  assert.deepEqual(
    plain(withNickname.formatters.splitContinueItemTitle('现代软件工程导论期末总复习.docx', 'file')),
    { baseTitle: '现代软件工程导论期末总复习', badgeText: 'DOCX' },
  )
  assert.deepEqual(
    plain(withNickname.formatters.splitContinueItemTitle('线性代数', 'subject')),
    { baseTitle: '线性代数', badgeText: t({ 'zh-CN': '学科', en: 'SUBJECT', ja: '科目' }) },
  )
  assert.deepEqual(
    plain(withNickname.formatters.splitContinueItemTitle('无扩展名资料', 'file')),
    { baseTitle: '无扩展名资料', badgeText: 'FILE' },
  )

  assert.equal(
    withNickname.formatters.formatTodoDisplayTitle('编译原理：完成词法分析器实验', '编译原理'),
    '完成词法分析器实验',
  )
  assert.equal(
    withNickname.formatters.formatTodoDisplayTitle('[操作系统] 复习进程调度算法', '操作系统'),
    '复习进程调度算法',
  )
  assert.equal(
    withNickname.formatters.formatTodoDisplayTitle('编译原理', '编译原理'),
    '编译原理',
  )
  assert.equal(
    withNickname.formatters.formatTodoDisplayTitle('完成课后习题', '高等数学'),
    '完成课后习题',
  )
})

test('Dashboard refreshes due reviews on REVIEW_STATE projection change, cleans up on unmount, and locks focus on completed todos', async (testContext) => {
  let summaryCalls = 0
  const pendingTodo = { id: 'todo-active', title: '未完成待办', status: 'pending', durationMinutes: 30, version: 1, deletedAt: null }
  const completedTodo = { id: 'todo-done', title: '已完成待办', status: 'completed', durationMinutes: 30, version: 1, deletedAt: null }
  const cancelledTodo = { id: 'todo-cancel', title: '已取消待办', status: 'cancelled', durationMinutes: 30, version: 1, deletedAt: null }

  const harness = setupDashboardHarness(testContext, {
    runMounted: true,
    subjects: [{ id: 'subj-1', name: '高等数学', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null }],
    tasks: [pendingTodo, completedTodo, cancelledTodo],
    loadAllSubjectsDueSummary: async () => {
      summaryCalls += 1
      return { 'subj-1': { dueCount: summaryCalls, pendingLearningCount: 1 } }
    },
  })

  await nextTick()
  await Promise.resolve()
  await nextTick()
  const callsAfterMount = summaryCalls
  assert.ok(callsAfterMount >= 1)
  assert.equal(harness.page.reviewSubjects.value[0]?.dueCount, callsAfterMount)

  // Completed, cancelled, and overdue todos cannot launch Pomodoro focus (UI disabled + handler guard)
  assert.match(dashboardTodoCardSource, /class="task-icon-btn is-focus"[\s\S]*?:disabled="isFocusBlockedTask\(task\)"/)
  assert.equal(harness.page.isFocusBlockedTask(completedTodo), true)
  assert.equal(harness.page.isFocusBlockedTask(cancelledTodo), true)
  assert.equal(harness.page.isFocusBlockedTask(pendingTodo), false)
  harness.page.startFocusForTask(completedTodo)
  harness.page.startFocusForTask(cancelledTodo)
  assert.equal(harness.navigations.length, 0)

  harness.page.startFocusForTask(pendingTodo)
  assert.deepEqual(plain(harness.navigations.at(-1)), { path: '/pomodoro', query: { taskId: 'todo-active' } })

  // Non-review projection changes do not reload due review summary
  localProjectionEvents.publishProjectionChange({ resourceTypes: new Set(['TASK']) })
  await nextTick()
  await Promise.resolve()
  assert.equal(summaryCalls, callsAfterMount)

  // Background REVIEW_STATE sync projection refresh reloads Dashboard due reviews
  localProjectionEvents.publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE', 'STATS']) })
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  assert.equal(summaryCalls, callsAfterMount + 1)
  assert.equal(harness.page.reviewSubjects.value[0]?.dueCount, callsAfterMount + 1)

  // Unmounting removes projection subscription
  harness.triggerUnmounted()
  localProjectionEvents.publishProjectionChange({ resourceTypes: new Set(['REVIEW_STATE']) })
  await Promise.resolve()
  await nextTick()
  assert.equal(summaryCalls, callsAfterMount + 1)
})

test('clearRecentLearningHistory removes only the target account scope and refreshes Dashboard continueItems', async (testContext) => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent')
  const memoryStorage = createMemoryStorage()
  const scopeA = { userId: 'user-1', serverDeviceId: 'device-1' }
  const scopeB = { userId: 'user-2', serverDeviceId: 'device-2' }

  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage })
  const harness = setupDashboardHarness(testContext, {
    runMounted: true,
    subjects: [
      { id: 'subj-1', name: '高等数学', description: '', icon: 'book', iconKey: 'book', version: 1, deletedAt: null },
    ],
    sources: [],
  })
  Object.defineProperty(globalThis, 'CustomEvent', {
    configurable: true,
    value: class {
      constructor(type, init = {}) {
        this.type = type
        this.detail = init.detail
      }
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: harness.fakeWindow })

  testContext.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else delete globalThis.window
    if (originalCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', originalCustomEvent)
    else delete globalThis.CustomEvent
  })

  await nextTick()
  await Promise.resolve()

  recentTracker.recordRecentSubjectVisit(scopeA, 'subj-1')
  recentTracker.recordRecentSubjectVisit(scopeB, 'subj-other')
  assert.equal(harness.page.recentEntries.value.length, 1)
  assert.equal(harness.page.continueItems.value[0]?.subjectId, 'subj-1')

  recentTracker.clearRecentLearningHistory(scopeA)
  assert.deepEqual(recentTracker.readRecentLearningEntries(scopeA), [])
  assert.equal(recentTracker.readRecentLearningEntries(scopeB).length, 1)
  assert.deepEqual(plain(harness.page.recentEntries.value), [])
  assert.equal(harness.page.continueItems.value.some((item) => item.kind === 'subject' && item.timestampMs > 0), false)
})

test('Pomodoro view includes live focus elapsed, syncs picker clock, recovers stale manual task, waits on cold ?taskId hydration, hides UUID subjects, and fences unmount', async (testContext) => {
  const scope = effectScope()
  const mountedHooks = []
  const unmountedHooks = []
  testContext.after(() => {
    for (const fn of unmountedHooks.splice(0)) fn()
    scope.stop()
  })

  const createDeferred = () => {
    let resolve
    const promise = new Promise((r) => { resolve = r })
    return { promise, resolve }
  }

  let fetchDeferred = createDeferred()
  let loadLocalCalls = 0
  let fetchCalls = 0
  let syncNowCalls = 0
  const notifications = []
  const replaced = []
  const syncedDurations = []

  const route = reactive({ path: '/pomodoro', query: { taskId: 'pending-60' }, hash: '' })
  const authStore = reactive({ loginGeneration: Symbol('pomodoro-gen-init') })
  const subjectStore = reactive({
    subjects: ref([]),
    loadSubjects: async () => {},
  })
  const taskStore = reactive({
    currentNow: ref(new Date('2026-11-28T12:00:00Z')),
    allTasks: ref([]),
    syncCurrentNow: () => { syncNowCalls += 1 },
    loadLocalTasks: async () => { loadLocalCalls += 1 },
    fetchTasks: async () => {
      fetchCalls += 1
      await fetchDeferred.promise
      taskStore.allTasks = [
        {
          id: 'pending-60',
          subjectId: '11111111-1111-4111-8111-111111111111',
          subject: '11111111-1111-4111-8111-111111111111',
          title: '深度学习精读',
          status: 'pending',
          durationMinutes: 60,
          version: 1,
          deletedAt: null,
        },
        {
          id: 'sched-ongoing',
          subjectId: '',
          title: '午间算法练习',
          status: 'scheduled',
          scheduledAt: '2026-11-28T11:50:00Z',
          durationMinutes: 40,
          version: 1,
          deletedAt: null,
        },
      ]
    },
    updateTaskStatus: async () => {},
  })
  const pomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      elapsedBeforeRunMs: 0,
      activeSession: null,
      durations: { focusDurationSeconds: 1500 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    completedToday: ref(2),
    focusSecondsToday: ref(300),
    getCurrentElapsedFocusSeconds: () => (pomodoroStore.runtime.activeSession ? 45 : 0),
    setFocusDurationSeconds: async (seconds) => {
      syncedDurations.push(seconds)
      return true
    },
  })

  const mountPomodoro = () => scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-audit-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: (fn) => mountedHooks.push(fn),
        onUnmounted: (fn) => unmountedHooks.push(fn),
      },
      'vue-router': {
        useRoute: () => route,
        useRouter: () => ({
          replace: async (loc) => {
            replaced.push(loc)
            route.query = loc.query
          },
        }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: (opts) => notifications.push(opts) },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => taskStore },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  const page = mountPomodoro()
  // Before fetchTasks resolves with empty allTasks, cold ?taskId hydration must NOT clobber duration with 25m.
  assert.deepEqual(syncedDurations, [])

  const mountRun = Promise.all(mountedHooks.splice(0).map((fn) => fn()))
  fetchDeferred.resolve()
  await mountRun
  await nextTick()

  assert.equal(fetchCalls, 1)
  assert.equal(loadLocalCalls, 0)
  assert.ok(syncNowCalls >= 1)
  assert.equal(page.displayedTask.value.id, 'pending-60')
  // Raw subjectId UUID fallback is hidden when subjectStore.subjects lacks the subject.
  assert.equal(page.displayedTask.value.subjectName, '')
  assert.equal(syncedDurations.at(-1), 60 * 60)

  // Live focusSecondsToday adds getCurrentElapsedFocusSeconds() while session is active, and settles when null.
  assert.equal(page.focusSecondsToday.value, 300)
  pomodoroStore.runtime = {
    phase: 'focus',
    elapsedBeforeRunMs: 0,
    activeSession: { taskId: 'pending-60', clientSessionId: 'cs-live' },
    durations: { focusDurationSeconds: 3600 },
  }
  await nextTick()
  assert.equal(page.focusSecondsToday.value, 345)
  pomodoroStore.runtime = {
    phase: 'focus',
    elapsedBeforeRunMs: 0,
    activeSession: null,
    durations: { focusDurationSeconds: 3600 },
  }
  await nextTick()

  // Opening task picker invokes syncCurrentNow.
  const prevSyncCalls = syncNowCalls
  page.toggleTaskPicker()
  assert.equal(syncNowCalls, prevSyncCalls + 1)
  page.closeTaskPicker()

  // Deleting/completing the manually selected task via sync resets manual selection and falls back to resolveDefaultTask().
  taskStore.allTasks = taskStore.allTasks.filter((item) => item.id !== 'pending-60')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'sched-ongoing')

  // Manual 'free-study' stays sticky even if ongoing task remains available.
  page.selectTaskOption('free-study')
  await nextTick()
  assert.equal(page.displayedTask.value.id, 'free-study')

  // In-place invalid ?taskId update on already-mounted Pomodoro notifies once and clears query
  const noticesBeforeInPlace = notifications.length
  route.query = { taskId: 'in-place-invalid' }
  await nextTick()
  assert.equal(notifications.length, noticesBeforeInPlace + 1)
  assert.equal(notifications.at(-1)?.type, 'info')
  assert.equal(route.query.taskId, undefined)

  // Invalid ?taskId on mounted page triggers info notice and clears query via router.replace.
  const infoRoute = reactive({ path: '/pomodoro', query: { taskId: 'missing-task' }, hash: '' })
  const infoMount = []
  const infoScope = effectScope()
  infoScope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-missing-task-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: (fn) => infoMount.push(fn),
        onUnmounted() {},
      },
      'vue-router': {
        useRoute: () => infoRoute,
        useRouter: () => ({
          replace: async (loc) => {
            replaced.push(loc)
            infoRoute.query = loc.query
          },
        }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: (opts) => notifications.push(opts) },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => ({ ...taskStore, fetchTasks: async () => {} }) },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })
  const noticesBeforeInvalid = notifications.length
  await Promise.all(infoMount.splice(0).map((fn) => fn()))
  infoScope.stop()
  assert.equal(notifications.length, noticesBeforeInvalid + 1)
  assert.equal(notifications.at(-1)?.type, 'info')
  assert.equal(infoRoute.query.taskId, undefined)

  // Unmounting before fetchTasks resolves suppresses invalid ?taskId notification & router.replace.
  fetchDeferred = createDeferred()
  const unmountRoute = reactive({ path: '/pomodoro', query: { taskId: 'nonexistent-task' }, hash: '' })
  const notificationsBefore = notifications.length
  const replacedBefore = replaced.length
  const secondScope = effectScope()
  const mounted2 = []
  const unmounted2 = []
  secondScope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-unmount-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: (fn) => mounted2.push(fn),
        onUnmounted: (fn) => unmounted2.push(fn),
      },
      'vue-router': {
        useRoute: () => unmountRoute,
        useRouter: () => ({ replace: async (loc) => replaced.push(loc) }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: (opts) => notifications.push(opts) },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => ({ ...taskStore, fetchTasks: () => fetchDeferred.promise }) },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })
  const pendingMount2 = Promise.all(mounted2.splice(0).map((fn) => fn()))
  for (const fn of unmounted2.splice(0)) fn()
  secondScope.stop()
  fetchDeferred.resolve()
  await pendingMount2
  assert.equal(notifications.length, notificationsBefore)
  assert.equal(replaced.length, replacedBefore)
})

test('TimerCore guards concurrent confirm, aborts skip/reset if phase changes mid-confirm, suppresses account-switch toasts, forwards duration, and gates Space on modals/pickers', async (testContext) => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const windowListeners = new Map()
  let activeOverlaySelector = null
  const fakeWindow = {
    addEventListener(type, fn) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
  }
  const fakeDocument = {
    querySelector(selector) {
      if (!activeOverlaySelector) return null
      return selector.includes(activeOverlaySelector) ? {} : null
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument })
  testContext.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
    else delete globalThis.document
  })

  const scope = effectScope()
  const mountedHooks = []
  const unmountedHooks = []
  testContext.after(() => {
    for (const fn of unmountedHooks.splice(0)) fn()
    scope.stop()
  })

  let confirmDeferred
  let confirmCalls = 0
  const startCalls = []
  let pauseCalls = 0
  let resetCalls = 0
  let skipCalls = 0
  const notifications = []

  const authStore = reactive({ loginGeneration: Symbol('timer-gen-1') })
  const pomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      completedInCycle: 0,
      phaseDurationSeconds: 1500,
      elapsedBeforeRunMs: 0,
      runStartedAtMs: null,
      activeSession: null,
      durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    isBreakPhase: ref(false),
    currentPomodoro: ref(0),
    phaseDurationSeconds: ref(1500),
    remainingSeconds: ref(1500),
    initialize: async () => {},
    start: async (taskId, options) => { startCalls.push({ taskId, options }) },
    pause: async () => { pauseCalls += 1 },
    resume: async () => {},
    reset: async () => { resetCalls += 1 },
    skip: async () => { skipCalls += 1 },
  })
  const props = reactive({ taskId: 't-60', targetDurationSeconds: 3600 })

  const core = scope.run(() => {
    const { content } = compileScript(parse(timerCoreSource).descriptor, { id: 'timer-core-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        ref,
        watch,
        onMounted: (fn) => mountedHooks.push(fn),
        onUnmounted: (fn) => unmountedHooks.push(fn),
      },
      '@tabler/icons-vue': { IconPlayerPause: {}, IconPlayerPlay: {} },
      'element-plus': {
        ElMessageBox: {
          confirm: () => {
            confirmCalls += 1
            confirmDeferred = createDeferred()
            return confirmDeferred.promise
          },
        },
        ElNotification: (opts) => notifications.push(opts),
      },
      '@/i18n': { t },
      './PomodoroRing.vue': {},
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/utils/statsMetrics': statsMetrics,
    }
    const createDeferred = () => {
      let resolve
      let reject
      const promise = new Promise((r, rej) => { resolve = r; reject = rej })
      return { promise, resolve, reject }
    }
    const exports = {}
    runInNewContext(outputText, {
      exports,
      require: (name) => modules[name] ?? {},
      window: fakeWindow,
      document: fakeDocument,
    })
    return exports.default.setup(props, { expose() {}, emit: assert.fail })
  })

  await Promise.all(mountedHooks.splice(0).map((fn) => fn()))
  await nextTick()
  assert.equal(windowListeners.get('keydown')?.size ?? 0, 1)

  // Idle toggleTimer forwards targetDurationSeconds atomically to start().
  await core.toggleTimer()
  assert.deepEqual(plain(startCalls), [{ taskId: 't-60', options: { focusDurationSeconds: 3600 } }])

  // Space shortcut ignores events while task picker or modal is open.
  let prevented = false
  activeOverlaySelector = '.task-picker-menu'
  core.handleGlobalKeyDown({
    code: 'Space',
    key: ' ',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: null,
    preventDefault: () => { prevented = true },
  })
  assert.equal(prevented, false)
  assert.equal(startCalls.length, 1)

  activeOverlaySelector = null
  core.handleGlobalKeyDown({
    code: 'Space',
    key: ' ',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: null,
    preventDefault: () => { prevented = true },
  })
  assert.equal(prevented, true)
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(startCalls.length, 2)
  assert.equal(core.isBusy.value, false)

  // Concurrent confirm guard + phase change during confirm aborts reset.
  pomodoroStore.isRunning = true
  pomodoroStore.runtime = {
    ...pomodoroStore.runtime,
    phase: 'focus',
    runStartedAtMs: 1000,
    activeSession: { clientSessionId: 's-1', taskId: 't-60', startedAt: '2026-11-28T12:00:00Z' },
  }
  await nextTick()

  const resetPromise = core.resetTimer()
  assert.equal(confirmCalls, 1)
  assert.equal(core.isBusy.value, true)
  await core.resetTimer()
  await core.skipPhase()
  await core.toggleTimer()
  assert.equal(confirmCalls, 1)
  assert.equal(pauseCalls, 0)
  assert.equal(skipCalls, 0)

  // Simulate focus naturally completing into break before user confirms the stale dialog.
  pomodoroStore.isRunning = false
  pomodoroStore.isBreakPhase = true
  pomodoroStore.currentPomodoro = 1
  pomodoroStore.runtime = { ...pomodoroStore.runtime, phase: 'break', runStartedAtMs: null, activeSession: null }
  confirmDeferred.resolve()
  await resetPromise
  assert.equal(resetCalls, 0)

  // Account switch suppresses completion / break-over alerts while loading B, while genuine completion afterward alerts.
  const notificationsBeforeSwitch = notifications.length
  const initDeferred = (() => {
    let resolve
    const promise = new Promise((r) => { resolve = r })
    return { promise, resolve }
  })()
  pomodoroStore.initialize = () => initDeferred.promise
  pomodoroStore.isReady = false
  authStore.loginGeneration = Symbol('timer-gen-2')
  pomodoroStore.currentPomodoro = 4
  pomodoroStore.isBreakPhase = false
  pomodoroStore.isReady = true
  initDeferred.resolve()
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(notifications.length, notificationsBeforeSwitch)

  pomodoroStore.currentPomodoro = 5
  assert.equal(notifications.length, notificationsBeforeSwitch + 1)
})

test('Dashboard and Pomodoro share floored focus formatting and Dashboard exposes break-phase status', async (testContext) => {
  const scope = effectScope()
  const unmountedHooks = []
  const dash = setupDashboardHarness(testContext)
  testContext.after(() => {
    for (const fn of unmountedHooks.splice(0)) fn()
    scope.stop()
  })

  dash.pomodoroStore.focusSecondsToday = 0
  assert.equal(dash.page.todayFocusLabel.value, '0m')
  dash.pomodoroStore.focusSecondsToday = 45
  assert.equal(dash.page.todayFocusLabel.value, '<1m')
  dash.pomodoroStore.focusSecondsToday = 119
  assert.equal(dash.page.todayFocusLabel.value, '1m')
  dash.pomodoroStore.focusSecondsToday = 5400
  assert.equal(dash.page.todayFocusLabel.value, '1h 30m')
  dash.pomodoroStore.focusSecondsToday = 7200
  assert.equal(dash.page.todayFocusLabel.value, '2h')

  const previousLocale = locale.value
  setLocale('zh-CN')
  try {
    dash.pomodoroStore.isRunning = true
    dash.pomodoroStore.isBreakPhase = true
    assert.equal(dash.page.isPomodoroRunning.value, true)
    assert.equal(dash.page.isPomodoroBreakRunning.value, true)
    assert.equal(dash.page.isPomodoroFocusRunning.value, false)
    assert.equal(dash.page.heroCalmGreeting.value, '短暂休息中，放松片刻')

    dash.pomodoroStore.isBreakPhase = false
    assert.equal(dash.page.isPomodoroBreakRunning.value, false)
    assert.equal(dash.page.isPomodoroFocusRunning.value, true)
    assert.equal(dash.page.heroCalmGreeting.value, '专注进行中，保持节奏')
  } finally {
    setLocale(previousLocale)
  }

  const pomoStore = reactive({
    runtime: ref({
      phase: 'focus',
      elapsedBeforeRunMs: 0,
      activeSession: null,
      durations: { focusDurationSeconds: 1500 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    getCurrentElapsedFocusSeconds: () => 0,
  })

  const pomoPage = scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-focus-parity-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const route = reactive({ path: '/pomodoro', query: {}, hash: '' })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: () => {},
        onUnmounted: (fn) => unmountedHooks.push(fn),
      },
      'vue-router': {
        useRoute: () => route,
        useRouter: () => ({ replace: async () => {} }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: () => {} },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => ({ loginGeneration: Symbol('gen') }) },
      '@/store/useTaskStore': { useTaskStore: () => ({ currentNow: new Date('2026-11-30T09:00:00Z'), allTasks: [], syncCurrentNow: () => {}, loadLocalTasks: async () => {}, fetchTasks: async () => [], updateTaskStatus: async () => {} }) },
      '@/store/useSubjectStore': { useSubjectStore: () => ({ subjects: [], loadSubjects: async () => {} }) },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomoStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  pomoStore.focusSecondsToday = 0
  assert.deepEqual({ ...pomoPage.focusTotalParts.value }, { primary: '0', unit: '分钟' })
  pomoStore.focusSecondsToday = 45
  assert.deepEqual({ ...pomoPage.focusTotalParts.value }, { primary: '<1', unit: '分钟' })
  pomoStore.focusSecondsToday = 119
  assert.deepEqual({ ...pomoPage.focusTotalParts.value }, { primary: '1', unit: '分钟' })
  pomoStore.focusSecondsToday = 5400
  assert.deepEqual({ ...pomoPage.focusTotalParts.value }, {
    primary: '1',
    unit: '小时',
    secondary: '30',
    secondaryUnit: '分',
  })
  pomoStore.focusSecondsToday = 7200
  assert.deepEqual({ ...pomoPage.focusTotalParts.value }, { primary: '2', unit: '小时' })
})

test('Dashboard todayScheduledSummary and urgentDeadlineCount exclude cancelled/deleted tasks and overdue deadlines', (testContext) => {
  const now = new Date('2026-11-27T10:00:00Z')
  const sameDayIso = (hour) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0).toISOString()
  const offsetHoursIso = (hours) => new Date(now.getTime() + hours * 3600_000).toISOString()

  const { page } = setupDashboardHarness(testContext, {
    tasks: [
      { id: 't-today-open', title: 'Open Today', status: 'scheduled', scheduledAt: sameDayIso(9), dueAt: offsetHoursIso(12), durationMinutes: 30, version: 1, deletedAt: null },
      { id: 't-today-done', title: 'Done Today', status: 'completed', scheduledAt: sameDayIso(11), dueAt: offsetHoursIso(6), durationMinutes: 30, version: 1, deletedAt: null },
      { id: 't-today-cancelled', title: 'Cancelled Today', status: 'cancelled', scheduledAt: sameDayIso(13), dueAt: offsetHoursIso(6), durationMinutes: 30, version: 1, deletedAt: null },
      { id: 't-today-deleted', title: 'Deleted Today', status: 'scheduled', scheduledAt: sameDayIso(15), dueAt: offsetHoursIso(6), durationMinutes: 30, version: 1, deletedAt: '2026-11-27T01:00:00Z' },
      { id: 't-pending-soon', title: 'Pending Soon', status: 'pending', dueAt: offsetHoursIso(47), durationMinutes: 30, version: 1, deletedAt: null },
      { id: 't-pending-later', title: 'Pending Later', status: 'pending', dueAt: offsetHoursIso(49), durationMinutes: 30, version: 1, deletedAt: null },
      { id: 't-pending-past', title: 'Pending Past Overdue', status: 'pending', dueAt: offsetHoursIso(-2), durationMinutes: 30, version: 1, deletedAt: null },
    ],
  })

  assert.deepEqual({ ...page.todayScheduledSummary.value }, { total: 2, completed: 1 })
  assert.equal(page.urgentDeadlineCount.value, 2)
})

test('Dashboard openSubjectReview uses due/learning deep links and focus event refreshes due summary until unmount', async (testContext) => {
  let summaryCalls = 0
  const harness = setupDashboardHarness(testContext, {
    runMounted: true,
    subjects: [
      { id: 'subj-due', name: '高数', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 2 },
      { id: 'subj-learn', name: '线性代数', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null, blockCount: 2 },
    ],
    loadAllSubjectsDueSummary: async () => {
      summaryCalls += 1
      return {
        'subj-due': { dueCount: 2, pendingLearningCount: 1 },
        'subj-learn': { dueCount: 0, pendingLearningCount: 2 },
      }
    },
  })

  await new Promise((resolve) => setTimeout(resolve, 10))
  const callsAfterMount = summaryCalls
  assert.ok(callsAfterMount >= 1)

  const learnItem = harness.page.reviewSubjects.value.find((item) => item.subjectId === 'subj-learn')
  assert.ok(learnItem)
  harness.page.openSubjectReview(learnItem)
  assert.deepEqual(plain(harness.navigations.at(-1)), {
    path: '/subject/subj-learn',
    query: { view: 'review', reviewState: 'learning' },
  })

  const dueItem = harness.page.reviewSubjects.value.find((item) => item.subjectId === 'subj-due')
  assert.ok(dueItem)
  harness.page.openSubjectReview(dueItem)
  assert.deepEqual(plain(harness.navigations.at(-1)), {
    path: '/subject/subj-due',
    query: { view: 'review', reviewState: 'due' },
  })

  harness.fakeWindow.dispatchEvent({ type: 'focus' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(summaryCalls, callsAfterMount + 1)

  harness.triggerUnmounted()
  harness.fakeWindow.dispatchEvent({ type: 'focus' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(summaryCalls, callsAfterMount + 1)
})

test('Dashboard unschedules from popover, isolates save locks across delete/auth switches, and masks unloaded subject UUIDs', async (testContext) => {
  const unscheduleCalls = []
  const saveDeferred = []
  let unscheduleDeferred
  const schedTask = {
    id: 'task-dash-sched-1',
    title: 'Future Scheduled',
    status: 'scheduled',
    subjectId: 'sub-uuid-unloaded',
    subject: 'sub-uuid-unloaded',
    scheduledAt: '2026-11-28T09:00:00.000Z',
    durationMinutes: 30,
    version: 1,
    deletedAt: null,
  }
  const endedTask = {
    id: 'task-dash-ended-1',
    title: 'Past Scheduled',
    status: 'scheduled',
    subjectId: 'sub-uuid-unloaded',
    subject: 'sub-uuid-unloaded',
    scheduledAt: '2026-11-26T09:00:00.000Z',
    durationMinutes: 30,
    version: 1,
    deletedAt: null,
  }

  const harness = setupDashboardHarness(testContext, {
    tasks: [schedTask, endedTask],
    subjects: [],
    unscheduleTask: (id) => {
      unscheduleCalls.push(id)
      return new Promise((resolve) => { unscheduleDeferred = resolve })
    },
    updateTaskDetails: (id, patch) => new Promise((resolve) => {
      saveDeferred.push({ id, patch, resolve })
    }),
  })

  // Subject UUID fallback must not leak while subjectStore.subjects lacks the subject
  assert.equal(harness.page.resolveTaskSubjectName(schedTask), '')
  harness.subjectStore.subjects = [
    { id: 'sub-uuid-unloaded', name: '数值分析', icon: 'book', iconKey: 'book', description: '', version: 1, deletedAt: null },
  ]
  assert.equal(harness.page.resolveTaskSubjectName(schedTask), '数值分析')

  // Past-ended scheduled task cannot be unscheduled from popover
  await harness.page.handlePopoverUnscheduleTask(endedTask)
  assert.deepEqual(unscheduleCalls, [])

  // Unschedule locks popover busy state, rejects concurrent saves, and closes popover on finish
  harness.page.openEditTaskDialog(schedTask)
  assert.equal(harness.page.taskPopoverVisible.value, true)
  const unschedulePromise = harness.page.handlePopoverUnscheduleTask(schedTask)
  assert.equal(harness.page.isTaskPopoverBusy.value, true)
  await harness.page.handleSavePopover({
    mode: 'edit',
    taskId: schedTask.id,
    title: 'Should be blocked while unscheduling',
    durationMinutes: 30,
    scheduleChanged: false,
  })
  assert.equal(saveDeferred.length, 0)
  unscheduleDeferred()
  await unschedulePromise
  assert.deepEqual(unscheduleCalls, [schedTask.id])
  assert.equal(harness.page.taskPopoverVisible.value, false)
  assert.equal(harness.page.isTaskPopoverBusy.value, false)

  // Stale loginGeneration save completion must not clear a newer session's save lock
  harness.page.openEditTaskDialog(schedTask)
  const staleSave = harness.page.handleSavePopover({
    mode: 'edit',
    taskId: schedTask.id,
    title: 'Stale Save',
    durationMinutes: 30,
    scheduleChanged: false,
  })
  assert.equal(harness.page.isSavingTaskPopover.value, true)
  harness.authStore.loginGeneration = Symbol('gen-switched')
  assert.equal(harness.page.isSavingTaskPopover.value, false)
  assert.equal(harness.page.taskPopoverVisible.value, false)

  harness.page.openEditTaskDialog(schedTask)
  const nextSave = harness.page.handleSavePopover({
    mode: 'edit',
    taskId: schedTask.id,
    title: 'Next Session Save',
    durationMinutes: 30,
    scheduleChanged: false,
  })
  assert.equal(saveDeferred.length, 2)
  assert.equal(harness.page.isSavingTaskPopover.value, true)

  saveDeferred[0].resolve()
  await staleSave
  assert.equal(harness.page.isSavingTaskPopover.value, true, 'stale save finally must not unlock newer session save')

  saveDeferred[1].resolve()
  await nextSave
  assert.equal(harness.page.isSavingTaskPopover.value, false)

  // Non-modal popover openers must not overwrite editingTask/mode while busy
  const otherTask = {
    id: 'task-dash-other-2',
    title: 'Other Task',
    status: 'pending',
    durationMinutes: 30,
    version: 1,
    deletedAt: null,
  }
  harness.page.openEditTaskDialog(schedTask)
  const slowSaveWhileOpen = harness.page.handleSavePopover({
    mode: 'edit',
    taskId: schedTask.id,
    title: 'Busy Guard Save',
    durationMinutes: 30,
    scheduleChanged: false,
  })
  assert.equal(harness.page.isTaskPopoverBusy.value, true)
  harness.page.openCreateTaskDialog()
  assert.equal(harness.page.taskPopoverMode.value, 'edit')
  assert.equal(harness.page.editingTask.value?.id, schedTask.id)
  harness.page.openEditTaskDialog(otherTask)
  assert.equal(harness.page.editingTask.value?.id, schedTask.id)
  saveDeferred[2].resolve()
  await slowSaveWhileOpen
  assert.equal(harness.page.taskPopoverVisible.value, false)

  // Failing unschedule keeps popover open with error notification and unlocks busy state
  const failHarness = setupDashboardHarness(testContext, {
    tasks: [schedTask],
    unscheduleTask: async () => { throw new Error('unschedule rejected') },
  })
  failHarness.page.openEditTaskDialog(schedTask)
  await failHarness.page.handlePopoverUnscheduleTask(schedTask)
  assert.equal(failHarness.page.taskPopoverVisible.value, true)
  assert.equal(failHarness.page.isTaskPopoverBusy.value, false)
  assert.equal(failHarness.notifications.at(-1)?.type, 'error')

  // Popover delete closes dialog on current session, while auth switch prevents clearing a newer delete/completion lock
  let deleteDeferred
  const toggleResolvers = []
  const lockHarness = setupDashboardHarness(testContext, {
    tasks: [schedTask, otherTask],
    deleteTask: () => new Promise((resolve) => { deleteDeferred = resolve }),
    updateTaskStatus: () => new Promise((resolve) => { toggleResolvers.push(resolve) }),
  })
  lockHarness.page.openEditTaskDialog(schedTask)
  const normalDelete = lockHarness.page.handlePopoverDeleteTask(schedTask)
  assert.equal(lockHarness.page.isTaskPopoverBusy.value, true)
  lockHarness.page.openCreateTaskDialog()
  assert.equal(lockHarness.page.taskPopoverMode.value, 'edit')
  deleteDeferred()
  await normalDelete
  assert.equal(lockHarness.page.taskPopoverVisible.value, false)
  assert.equal(lockHarness.page.isTaskPopoverBusy.value, false)

  const staleCompletion = lockHarness.page.toggleTaskCompletion(otherTask)
  assert.equal(lockHarness.page.savingTaskCompletions.value.has(otherTask.id), true)
  lockHarness.authStore.loginGeneration = Symbol('lock-next-gen')
  assert.equal(lockHarness.page.savingTaskCompletions.value.has(otherTask.id), false)
  const activeCompletion = lockHarness.page.toggleTaskCompletion(otherTask)
  assert.equal(toggleResolvers.length, 2)
  assert.equal(lockHarness.page.savingTaskCompletions.value.has(otherTask.id), true)
  toggleResolvers[0]()
  await staleCompletion
  assert.equal(lockHarness.page.savingTaskCompletions.value.has(otherTask.id), true, 'stale completion finally must not clear newer session lock')
  toggleResolvers[1]()
  await activeCompletion
  assert.equal(lockHarness.page.savingTaskCompletions.value.has(otherTask.id), false)
})

test('Dashboard ?openBlock= watcher aborts opening dialog or stripping query after unmount or login switch', async (testContext) => {
  const blockItem = {
    id: 'blk-jump-1',
    subjectId: 'subj-1',
    title: 'Mounted Block',
    content: 'Body',
  }

  let resolveUnmountLoad
  const unmountHarness = setupDashboardHarness(testContext, {
    routeQuery: { openBlock: blockItem.id },
    loadLocalBlocks: () => new Promise((resolve) => { resolveUnmountLoad = resolve }),
  })
  unmountHarness.triggerUnmounted()
  unmountHarness.knowledgeStore.recentBlocks = [blockItem]
  resolveUnmountLoad([blockItem])
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  assert.equal(unmountHarness.page.blockDialogVisible.value, false)
  assert.equal(unmountHarness.route.query.openBlock, blockItem.id)

  let resolveSwitchLoad
  const switchHarness = setupDashboardHarness(testContext, {
    routeQuery: { openBlock: blockItem.id },
    loadLocalBlocks: () => new Promise((resolve) => { resolveSwitchLoad = resolve }),
  })
  switchHarness.authStore.loginGeneration = Symbol('open-block-next-gen')
  switchHarness.knowledgeStore.recentBlocks = [blockItem]
  resolveSwitchLoad([blockItem])
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  assert.equal(switchHarness.page.blockDialogVisible.value, false)
  assert.equal(switchHarness.route.query.openBlock, blockItem.id)
})

test('Pomodoro cold ?taskId waits for pomodoroStore.initialize, SearchPalette blocks Space while open, and TimerCore resumes zero-elapsed activeSession', async (testContext) => {
  // 1 & 2. Render SearchPalette and TimerCore together: opening SearchPalette exposes [aria-modal="true"] and blocks global Space; closing restores Space toggle.
  const searchPaletteSource = await readFile(new URL('../src/components/SearchPalette.vue', import.meta.url), 'utf8')
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const windowListeners = new Map()
  const hostNode = (type, text = '') => ({
    type,
    text,
    props: {},
    children: [],
    parent: null,
    focus() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true },
  })
  const findHostNodes = (node, predicate) => {
    const matched = predicate(node) ? [node] : []
    for (const child of node.children) matched.push(...findHostNodes(child, predicate))
    return matched
  }
  const hostRoot = hostNode('root')
  const fakeWindow = {
    addEventListener(type, fn) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of windowListeners.get(event.type) ?? []) fn.call(fakeWindow, event)
      return true
    },
  }
  const fakeDocument = {
    querySelector(selector) {
      if (selector === 'body') return hostRoot
      const selectors = selector.split(',').map((s) => s.trim()).filter(Boolean)
      for (const candidate of selectors) {
        if (candidate === '[aria-modal="true"]') {
          const hit = findHostNodes(hostRoot, (node) => node.props?.['aria-modal'] === 'true')[0]
          if (hit) return hit
        } else if (candidate.startsWith('.')) {
          const className = candidate.slice(1)
          const hit = findHostNodes(hostRoot, (node) =>
            typeof node.props?.class === 'string' && node.props.class.split(/\s+/).includes(className))[0]
          if (hit) return hit
        }
      }
      return null
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument })
  testContext.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else delete globalThis.window
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
    else delete globalThis.document
  })

  const scope = effectScope()
  const mountedApps = []
  const unmountedHooks = []
  testContext.after(() => {
    for (const app of mountedApps.splice(0)) app.unmount()
    for (const fn of unmountedHooks.splice(0)) fn()
    scope.stop()
  })

  let resumeCalls = 0
  let startCalls = 0
  const notifications = []
  const replaced = []
  const authStore = reactive({ isAuthenticated: true, user: { id: 'u-pal' }, loginGeneration: Symbol('p-f5-f6-gen') })
  const pomodoroInitDeferred = (() => {
    let resolve
    const promise = new Promise((r) => { resolve = r })
    return { promise, resolve }
  })()

  const pomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      completedInCycle: 0,
      phaseDurationSeconds: 1500,
      elapsedBeforeRunMs: 0,
      runStartedAtMs: null,
      activeSession: null,
      durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
    }),
    isReady: ref(true),
    isRunning: ref(false),
    isBreakPhase: ref(false),
    currentPomodoro: ref(0),
    phaseDurationSeconds: ref(1500),
    remainingSeconds: ref(1500),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    getCurrentElapsedFocusSeconds: () => 0,
    setFocusDurationSeconds: async () => true,
    initialize: async () => {},
    start: async () => { startCalls += 1 },
    pause: async () => {},
    resume: async () => { resumeCalls += 1 },
    reset: async () => {},
    skip: async () => {},
  })

  const renderer = createRenderer({
    querySelector: (selector) => fakeDocument.querySelector(selector),
    createElement: (type) => hostNode(type),
    createText: (text) => hostNode('#text', text),
    createComment: (text) => hostNode('#comment', text),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.text = text; node.children = [] },
    patchProp: (node, key, _previous, value) => { node.props[key] = value },
    insert: (node, parent, anchor = null) => {
      if (node.parent) {
        const previousIndex = node.parent.children.indexOf(node)
        if (previousIndex >= 0) node.parent.children.splice(previousIndex, 1)
      }
      node.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
    },
    remove: (node) => {
      if (!node.parent) return
      const index = node.parent.children.indexOf(node)
      if (index >= 0) node.parent.children.splice(index, 1)
      node.parent = null
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent ? node.parent.children[node.parent.children.indexOf(node) + 1] ?? null : null,
  })
  const passthroughWrapper = defineComponent({
    inheritAttrs: false,
    setup: (_, { slots }) => () => slots.default?.(),
  })
  const noopDirective = {}
  const vueForTemplate = {
    ...vueNamespace,
    Transition: passthroughWrapper,
    vModelText: noopDirective,
    vShow: noopDirective,
  }

  const compileAndEvalSfc = (source, id, extraModules) => {
    const { content } = compileScript(parse(source).descriptor, { id, inlineTemplate: true })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    runInNewContext(outputText, {
      exports,
      require: (name) => extraModules[name] ?? {},
      window: fakeWindow,
      document: fakeDocument,
      setTimeout,
      clearTimeout,
    })
    return exports.default
  }

  const stubIcon = () => null
  const SearchPaletteComp = compileAndEvalSfc(searchPaletteSource, 'search-palette-modal-test', {
    vue: vueForTemplate,
    'vue-router': { useRouter: () => ({ push: async () => {} }) },
    '@tabler/icons-vue': { IconBooks: stubIcon, IconChecklist: stubIcon, IconFileText: stubIcon, IconHexagon: stubIcon, IconNotes: stubIcon, IconSearch: stubIcon },
    '@/i18n': { t },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/components/modal/modalManager': {
      hasPreventCloseModal: () => false,
      registerModal: () => 1100,
      unregisterModal() {},
      updateModalContainer() {},
    },
    '@/services/localProjectionEvents': { subscribeProjectionChange: () => () => {} },
    '@/services/globalSearch': {
      GLOBAL_SEARCH_TYPE_ORDER: ['SUBJECT', 'KNOWLEDGE_BLOCK', 'NOTE', 'SOURCE', 'TASK'],
      resolveGlobalSearchRoute: () => null,
      searchGlobalLocal: async () => [],
    },
  })
  const paletteApp = renderer.createApp(SearchPaletteComp)
  paletteApp.mount(hostRoot)
  mountedApps.push(paletteApp)

  const timerHooks = []
  const core = scope.run(() => {
    const { content } = compileScript(parse(timerCoreSource).descriptor, { id: 'timer-core-zero-elapsed-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        ref,
        watch,
        onMounted: (fn) => timerHooks.push(fn),
        onUnmounted: (fn) => unmountedHooks.push(fn),
      },
      '@tabler/icons-vue': { IconPlayerPause: {}, IconPlayerPlay: {} },
      'element-plus': {
        ElMessageBox: { confirm: async () => {} },
        ElNotification: (opts) => notifications.push(opts),
      },
      '@/i18n': { t },
      './PomodoroRing.vue': {},
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomodoroStore },
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {}, window: fakeWindow, document: fakeDocument })
    return exports.default.setup({ taskId: 't-active', targetDurationSeconds: 1500 }, { expose() {}, emit: assert.fail })
  })
  await Promise.all(timerHooks.splice(0).map((fn) => fn()))

  // Open SearchPalette via Ctrl+K and verify rendered dialog blocks Space from toggling TimerCore.
  fakeWindow.dispatchEvent({ type: 'keydown', key: 'k', ctrlKey: true, metaKey: false, preventDefault() {} })
  await nextTick()
  const renderedPalette = findHostNodes(hostRoot, (node) =>
    typeof node.props?.class === 'string' && node.props.class.split(/\s+/).includes('palette-container'))[0]
  assert.ok(renderedPalette, 'SearchPalette should render palette-container when opened')
  assert.equal(renderedPalette.props.role, 'dialog')
  assert.equal(renderedPalette.props['aria-modal'], 'true')

  let spacePreventedWhileOpen = false
  fakeWindow.dispatchEvent({
    type: 'keydown',
    code: 'Space',
    key: ' ',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: { isContentEditable: false, closest: () => null },
    preventDefault: () => { spacePreventedWhileOpen = true },
  })
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(spacePreventedWhileOpen, false)
  assert.equal(startCalls, 0)

  // Close SearchPalette and verify Space starts TimerCore again.
  fakeWindow.dispatchEvent({ type: 'keydown', key: 'k', ctrlKey: true, metaKey: false, preventDefault() {} })
  await nextTick()
  assert.equal(fakeDocument.querySelector('[aria-modal="true"]'), null)

  let spacePreventedWhenClosed = false
  fakeWindow.dispatchEvent({
    type: 'keydown',
    code: 'Space',
    key: ' ',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: { isContentEditable: false, closest: () => null },
    preventDefault: () => { spacePreventedWhenClosed = true },
  })
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(spacePreventedWhenClosed, true)
  assert.equal(startCalls, 1)

  // Reset startCalls and verify TimerCore with activeSession !== null and elapsedBeforeRunMs === 0 renders paused UI and calls resume().
  startCalls = 0
  pomodoroStore.runtime = {
    phase: 'focus',
    completedInCycle: 0,
    phaseDurationSeconds: 1500,
    elapsedBeforeRunMs: 0,
    runStartedAtMs: null,
    activeSession: {
      clientSessionId: 'cs-zero-elapsed',
      taskId: 't-active',
      startedAt: '2026-11-28T12:00:00Z',
    },
    durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
  }
  await nextTick()
  assert.match(core.phaseLabel.value, /已暂停|Paused|一時停止/)
  assert.match(core.actionHint.value, /继续|Resume|再開/)
  await core.toggleTimer()
  assert.equal(resumeCalls, 1)
  assert.equal(startCalls, 0)

  // 3. Cold reload into /pomodoro?taskId=... waits on pomodoroStore.initialize() before resolving/clearing ?taskId.
  const route = reactive({ path: '/pomodoro', query: { taskId: 'pending-new' }, hash: '' })
  const subjectStore = reactive({ subjects: ref([]), loadSubjects: async () => {} })
  const taskStore = reactive({
    currentNow: ref(new Date('2026-11-28T12:00:00Z')),
    allTasks: ref([
      { id: 'pending-new', title: 'Requested Task', status: 'pending', durationMinutes: 30, version: 1, deletedAt: null },
      { id: 'task-existing', title: 'Running Task', status: 'pending', durationMinutes: 25, version: 1, deletedAt: null },
    ]),
    syncCurrentNow: () => {},
    loadLocalTasks: async () => {},
    fetchTasks: async () => {},
    updateTaskStatus: async () => {},
  })
  const coldPomodoroStore = reactive({
    runtime: ref({
      phase: 'focus',
      elapsedBeforeRunMs: 0,
      activeSession: null,
      durations: { focusDurationSeconds: 1500 },
    }),
    isReady: ref(false),
    isRunning: ref(false),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    getCurrentElapsedFocusSeconds: () => 0,
    setFocusDurationSeconds: async () => true,
    initialize: async () => {
      await pomodoroInitDeferred.promise
      coldPomodoroStore.runtime = {
        phase: 'focus',
        elapsedBeforeRunMs: 0,
        activeSession: { clientSessionId: 'cs-restored', taskId: 'task-existing', startedAt: '2026-11-28T11:55:00Z' },
        durations: { focusDurationSeconds: 1500 },
      }
      coldPomodoroStore.isReady = true
    },
  })

  const coldMounted = []
  scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-cold-init-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: (fn) => coldMounted.push(fn),
        onUnmounted: (fn) => unmountedHooks.push(fn),
      },
      'vue-router': {
        useRoute: () => route,
        useRouter: () => ({
          replace: async (loc) => {
            replaced.push(loc)
            route.query = loc.query
          },
        }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: (opts) => notifications.push(opts) },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => authStore },
      '@/store/useTaskStore': { useTaskStore: () => taskStore },
      '@/store/useSubjectStore': { useSubjectStore: () => subjectStore },
      '@/store/usePomodoroStore': { usePomodoroStore: () => coldPomodoroStore },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })

  // Before pomodoroStore.initialize finishes, ?taskId must NOT be consumed or stripped.
  assert.equal(route.query.taskId, 'pending-new')
  const coldMountRun = Promise.all(coldMounted.splice(0).map((fn) => fn()))
  pomodoroInitDeferred.resolve()
  await coldMountRun
  await nextTick()

  assert.equal(route.query.taskId, undefined)
  assert.equal(notifications.at(-1)?.type, 'info')
  assert.match(notifications.at(-1)?.title ?? '', /已有专注进行中|already active|進行中/)
})

test('Dashboard preserves 5m tasks cleanly, auto-closes deleted popover task, fences reset/openBlock path, and Pomodoro/TimerCore guard runtime races', async (testContext) => {
  // 1. Dashboard 5-min floor, overdue boundary, focus block, deleted-task popover auto-close, reset projection, and ?openBlock path guard
  const now = new Date('2026-11-27T10:00:00Z')
  const tenMinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0).toISOString()
  const nextTenMinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 10).toISOString()
  const exactNowIso = now.toISOString()
  const task10a = {
    id: 't-10a',
    title: 'Short Slot A',
    status: 'scheduled',
    scheduledAt: tenMinStart,
    durationMinutes: 10,
    version: 1,
    deletedAt: null,
  }
  const task10b = {
    id: 't-10b',
    title: 'Short Slot B',
    status: 'scheduled',
    scheduledAt: nextTenMinStart,
    durationMinutes: 10,
    version: 1,
    deletedAt: null,
  }
  const overdueTodo = {
    id: 't-due-eq',
    title: 'Due At Exact Now',
    status: 'pending',
    dueAt: exactNowIso,
    durationMinutes: 30,
    version: 1,
    deletedAt: null,
  }
  const completedOverdueTodo = {
    id: 't-due-done',
    title: 'Done Past Due',
    status: 'completed',
    dueAt: exactNowIso,
    durationMinutes: 30,
    version: 1,
    deletedAt: null,
  }

  const blockItem = { id: 'blk-path-guard', subjectId: 'subj-1', title: 'Path Guard Block', content: 'Text' }

  const dash = setupDashboardHarness(testContext, {
    tasks: [task10a, task10b, overdueTodo, completedOverdueTodo],
    blocks: [blockItem],
    runMounted: true,
    routeQuery: { openBlock: blockItem.id },
  })
  // Verify exact 10m range (10:00–10:10) and non-overlap on selected date
  dash.page.selectedDateKey.value = taskSchedulePlanner.dateKeyFromLocalDate(now)
  assert.equal(dash.page.formatTaskTimeRange(task10a), '10:00–10:10')
  assert.equal(dash.page.overlappingDayTaskIds.value.has('t-10a'), false)
  assert.equal(dash.page.overlappingDayTaskIds.value.has('t-10b'), false)

  // Verify dueAt <= now marks pending task overdue and blocks focus, while completed tasks remain non-overdue
  assert.equal(dash.page.isTaskOverdue(overdueTodo), true)
  assert.equal(dash.page.isTaskOverdue(completedOverdueTodo), false)
  const navBefore = dash.navigations.length
  dash.page.startFocusForTask(overdueTodo)
  assert.equal(dash.navigations.length, navBefore, 'startFocusForTask must block overdue pending tasks')

  // Verify deleting activePopoverTask closes edit popover and clears editingTask instead of leaving a ghost snapshot
  dash.page.openEditTaskDialog(task10a)
  await nextTick()
  assert.equal(dash.page.taskPopoverVisible.value, true)
  assert.equal(dash.page.activePopoverTask.value?.id, 't-10a')
  dash.taskStore.allTasks = dash.taskStore.allTasks.filter((item) => item.id !== 't-10a')
  await nextTick()
  assert.equal(dash.page.taskPopoverVisible.value, false)
  assert.equal(dash.page.activePopoverTask.value, null)
  assert.equal(dash.page.editingTask.value, null)

  // Verify non-root route ignores ?openBlock=
  const nonRootDash = setupDashboardHarness(testContext, {
    blocks: [blockItem],
    routeQuery: { openBlock: blockItem.id },
  })
  nonRootDash.route.path = '/timeline'
  nonRootDash.route.query = { openBlock: 'blk-path-guard' }
  await nextTick()
  await Promise.resolve()
  assert.equal(nonRootDash.page.blockDialogVisible.value, false)

  // Verify projection reset event resets transient popover/modal state on Dashboard
  dash.page.openEditTaskDialog(task10b)
  assert.equal(dash.page.taskPopoverVisible.value, true)
  localProjectionEvents.publishProjectionChange({ origin: 'reset', resourceTypes: new Set() })
  assert.equal(dash.page.taskPopoverVisible.value, false)
  assert.equal(dash.page.editingTask.value, null)

  // 2. TimerCore: beforeStart blocking, FOCUS_SESSION_SCOPE_CHANGED suppression, and account switch resetting actionPending
  const scope = effectScope()
  const mountedTimer = []
  const unmountedTimer = []
  const timerNotifications = []
  const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { addEventListener() {}, removeEventListener() {} },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { querySelector: () => null },
  })
  testContext.after(() => {
    for (const fn of unmountedTimer.splice(0)) fn()
    scope.stop()
    if (prevWindowDesc) Object.defineProperty(globalThis, 'window', prevWindowDesc)
    else delete globalThis.window
    if (prevDocDesc) Object.defineProperty(globalThis, 'document', prevDocDesc)
    else delete globalThis.document
  })

  const timerAuth = reactive({ loginGeneration: Symbol('tc-gen-1') })
  let startAttemptCount = 0
  let startBehavior = 'scope-error'
  let resolveHangingStart
  const timerPomo = reactive({
    isReady: ref(true),
    isRunning: ref(false),
    isBreakPhase: ref(false),
    currentPomodoro: ref(0),
    phaseDurationSeconds: ref(1500),
    remainingSeconds: ref(1500),
    runtime: ref({ phase: 'focus', elapsedBeforeRunMs: 0, activeSession: null, durations: { focusDurationSeconds: 1500 } }),
    initialize: async () => {},
    start: async () => {
      startAttemptCount += 1
      if (startBehavior === 'scope-error') {
        throw new Error('FOCUS_SESSION_SCOPE_CHANGED')
      }
      if (startBehavior === 'hang') {
        return new Promise((resolve) => { resolveHangingStart = resolve })
      }
    },
    pause: async () => {},
    resume: async () => {},
    reset: async () => {},
    skip: async () => {},
  })
  let beforeStartResult = false
  const timerCore = scope.run(() => {
    const { content } = compileScript(parse(timerCoreSource).descriptor, { id: 'timer-core-guards-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        ref,
        watch,
        onMounted: (fn) => mountedTimer.push(fn),
        onUnmounted: (fn) => unmountedTimer.push(fn),
      },
      '@tabler/icons-vue': { IconPlayerPause: {}, IconPlayerPlay: {} },
      'element-plus': {
        ElMessageBox: { confirm: async () => {} },
        ElNotification: (opts) => timerNotifications.push(opts),
      },
      '@/i18n': { t },
      './PomodoroRing.vue': {},
      '@/store/useAuthStore': { useAuthStore: () => timerAuth },
      '@/store/usePomodoroStore': { usePomodoroStore: () => timerPomo },
    }
    const exports = {}
    runInNewContext(outputText, { exports, Error, require: (name) => modules[name] ?? {} })
    return exports.default.setup(
      { taskId: 'task-1', targetDurationSeconds: 1500, beforeStart: () => beforeStartResult },
      { expose() {}, emit: assert.fail },
    )
  })
  await Promise.all(mountedTimer.splice(0).map((fn) => fn()))
  // beforeStart returning false blocks pomodoroStore.start
  await timerCore.toggleTimer()
  assert.equal(startAttemptCount, 0)

  // FOCUS_SESSION_SCOPE_CHANGED does not surface error notification
  beforeStartResult = { taskId: 'task-1', focusDurationSeconds: 1500 }
  await timerCore.toggleTimer()
  assert.equal(startAttemptCount, 1)
  assert.equal(timerNotifications.length, 0)

  // Account switch clears actionPending even if prior start promise is still pending
  startBehavior = 'hang'
  const hangingStart = timerCore.toggleTimer()
  assert.equal(timerCore.isBusy.value, true)
  timerAuth.loginGeneration = Symbol('tc-gen-2')
  assert.equal(timerCore.isBusy.value, false, 'account switch must immediately release stale actionPending lock')
  resolveHangingStart()
  await hangingStart

  // 3. Pomodoro: non-empty allTasks still waits on hydration for missing ?taskId=, fetchTasks rejection does not abort onMounted, and validateFocusStartTarget rejects overdue task using syncCurrentNow
  const pomoRoute = reactive({ path: '/pomodoro', query: { taskId: 'late-new-task' }, hash: '' })
  const pomoClockNow = new Date(2026, 10, 27, 10, 0)
  const pomoTasks = ref([
    { id: 'existing-task', title: 'Existing', status: 'pending', dueAt: new Date(2026, 10, 27, 9, 59).toISOString(), durationMinutes: 30 },
  ])
  const pomoStoreMock = reactive({
    runtime: ref({ phase: 'focus', elapsedBeforeRunMs: 0, activeSession: null, durations: { focusDurationSeconds: 1500 } }),
    isReady: ref(true),
    isRunning: ref(false),
    completedToday: ref(0),
    focusSecondsToday: ref(0),
    getCurrentElapsedFocusSeconds: () => 0,
    setFocusDurationSeconds: async () => true,
    initialize: async () => {},
  })
  const pomoSyncedDurations = []
  pomoStoreMock.setFocusDurationSeconds = async (sec) => {
    pomoSyncedDurations.push(sec)
    return true
  }
  const pomoNotifications = []
  const pomoMounted = []
  const pomoCurrentNow = ref(pomoClockNow)
  let nextSyncNow = pomoClockNow
  const pomoTaskStore = reactive({
    get currentNow() { return pomoCurrentNow.value },
    get allTasks() { return pomoTasks.value },
    syncCurrentNow: () => {
      pomoCurrentNow.value = nextSyncNow
      return pomoCurrentNow.value
    },
    fetchTasks: async () => { throw new Error('network failed cleanly') },
    loadLocalTasks: async () => {},
    updateTaskStatus: async () => {},
  })
  const pomoPage = scope.run(() => {
    const { content } = compileScript(parse(pomodoroSource).descriptor, { id: 'pomodoro-resilience-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const modules = {
      vue: {
        computed,
        defineComponent,
        nextTick,
        reactive,
        ref,
        watch,
        onMounted: (fn) => pomoMounted.push(fn),
        onUnmounted() {},
      },
      'vue-router': {
        useRoute: () => pomoRoute,
        useRouter: () => ({
          replace: async (loc) => { pomoRoute.query = loc.query },
        }),
      },
      '@/i18n': { locale, t },
      '@tabler/icons-vue': {},
      'element-plus': { ElNotification: (opts) => pomoNotifications.push(opts) },
      '@/components/pomodoro/TimerCore.vue': {},
      '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
      '@/services/pomodoroSessionRuntime': { DEFAULT_FOCUS_DURATION_SECONDS: 25 * 60 },
      '@/store/useAuthStore': { useAuthStore: () => ({ loginGeneration: Symbol('pomo-res-gen') }) },
      '@/store/useTaskStore': { useTaskStore: () => pomoTaskStore },
      '@/store/useSubjectStore': { useSubjectStore: () => ({ subjects: [], loadSubjects: async () => { throw new Error('subject load failed') } }) },
      '@/store/usePomodoroStore': { usePomodoroStore: () => pomoStoreMock },
      '@/services/taskViewRules': taskViewRules,
      '@/utils/statsMetrics': statsMetrics,
    }
    const exports = {}
    runInNewContext(outputText, { exports, require: (name) => modules[name] ?? {} })
    return exports.default.setup({}, { expose() {}, emit: assert.fail })
  })
  assert.equal(pomoPage.waitingForRouteTaskHydration.value, true, 'non-empty allTasks must still hold hydration lock when requested ?taskId is not yet present')
  await Promise.all(pomoMounted.splice(0).map((fn) => fn()))
  assert.equal(pomoPage.hasCompletedRouteTaskHydration.value, true, 'fetchTasks/loadSubjects rejection must not abort onMounted completion')
  assert.equal(pomoRoute.query.taskId, undefined, 'unavailable ?taskId is notified and cleared even when stores reject')

  // validateFocusStartTarget catches a selected task that became overdue since the last 60s tick via syncCurrentNow
  const futureDue = new Date(2026, 10, 27, 10, 1).toISOString()
  pomoTasks.value = [{ id: 'soon-overdue', title: 'Soon Due', status: 'pending', dueAt: futureDue, durationMinutes: 40 }]
  await nextTick()
  pomoPage.selectTaskOption('soon-overdue')
  assert.equal(pomoPage.displayedTask.value.id, 'soon-overdue')
  nextSyncNow = new Date(2026, 10, 27, 10, 2)
  assert.equal(pomoPage.validateFocusStartTarget(), false)
  assert.equal(pomoPage.displayedTask.value.id, 'free-study')
  void pomoSyncedDurations
})
