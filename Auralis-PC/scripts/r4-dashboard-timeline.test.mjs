import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { computed, defineComponent, effectScope, nextTick, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { locale, t } from '../src/i18n.ts'

const dashboard = await readFile(new URL('../src/views/Dashboard/index.vue', import.meta.url), 'utf8')
const timeline = await readFile(new URL('../src/views/Timeline/index.vue', import.meta.url), 'utf8')
const taskSchedulePlanner = await readFile(new URL('../src/services/taskSchedulePlanner.ts', import.meta.url), 'utf8')
const taskStore = await readFile(new URL('../src/store/useTaskStore.ts', import.meta.url), 'utf8')
const globalStyles = await readFile(new URL('../src/styles/index.css', import.meta.url), 'utf8')
const pomodoroRing = await readFile(new URL('../src/components/pomodoro/PomodoroRing.vue', import.meta.url), 'utf8')
const timerCore = await readFile(new URL('../src/components/pomodoro/TimerCore.vue', import.meta.url), 'utf8')
const knowledgeGraph = await readFile(new URL('../src/components/subject/KnowledgeGraph.vue', import.meta.url), 'utf8')

test('dashboard uses a bounded grid and shared timeline window', () => {
  assert.match(dashboard, /display:\s*grid/)
  assert.match(dashboard, /getTasksForTimeline\(allTasks\.value\)/)
  assert.match(dashboard, /getTimelineDays/)
  assert.match(dashboard, /day\.dateKey/)
  assert.doesNotMatch(dashboard, /getTasksForTimeline\(allTasks\.value,\s*selectedDay\.value\)/)
  assert.doesNotMatch(dashboard, /timeline-import-btn|focus=unassigned-tasks/)
})

test('timeline uses weekly editorial two-column layout, continuous grid, and side-by-side layout', () => {
  assert.match(timeline, /grid-template-columns:\s*268px\s+1fr/)
  assert.match(timeline, /<TimelineMiniCalendar/)
  assert.match(timeline, /<TimelineEventPopover/)
  assert.match(timeline, /<TimelineDragConfirmModal/)
  assert.match(timeline, /\[\.\.\.pendingTasks\.value\]\.sort\(comparePendingTasks\)/)
  assert.match(timeline, /getWeekDays\(selectedAnchorDate\.value,\s*currentNow\.value\)/)
  assert.match(timeline, /layoutDayEvents\(dayEvents\)/)
  assert.match(timeline, /24 \* WEEK_HOUR_HEIGHT/)
  assert.doesNotMatch(timeline, /router\.push\(['"`]\/asset\?focus=unassigned-tasks['"`]\)/)
})

test('timeline renders scheduled tasks with past strike-through and hides resize handles on immutable cards', () => {
  assert.match(timeline, /isScheduledTaskPast\(task,\s*currentNow\.value\)/)
  assert.match(timeline, /'is-past':\s*ev\.isPast\s*&&\s*!isCompletedTask\(ev\.task\)/)
  assert.match(timeline, /'is-compact':\s*ev\.endMin - ev\.startMin < 45/)
  assert.match(timeline, /class="event-card-compact-row"/)
  assert.match(timeline, /text-decoration:\s*line-through/)
  assert.match(timeline, /v-if="!ev\.isImmutable"\s+class="resize-handle is-top"/)
  assert.match(timeline, /v-if="!ev\.isImmutable"\s+class="resize-handle is-bottom"/)
  // Dashboard remains linear without drag/resize controls
  assert.doesNotMatch(dashboard, /const\s+TIMELINE_SLOT_HEIGHT/)
  assert.doesNotMatch(dashboard, /:draggable/)
  assert.match(dashboard, /dayScheduledTasks/)
})

test('the desktop shell does not surface an overdue-task notice', async () => {
  const app = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /overdue-modal/)
  assert.doesNotMatch(app, /overdueNotice/)
  assert.doesNotMatch(app, /已逾期/)
})

test('dashboard keeps grid cells date-only and moves full day information to the header', () => {
  assert.match(dashboard, /db-day-date/)
  assert.match(dashboard, /formatTimelineDate\(selectedTimelineDay, \{ month: 'long' \}\)/)
  assert.match(dashboard, /db-day-week/)
  assert.match(dashboard, /formatTimelineDate\(day, \{ weekday: 'short' \}\)/)
  assert.doesNotMatch(dashboard, /day\.isToday \? '今天'/)
})

test('dashboard keeps task names visible when the subject label is long', () => {
  assert.match(dashboard, /\.todo-name[\s\S]*?min-width:\s*0/)
  assert.match(dashboard, /\.todo-subject[\s\S]*?flex:\s*0\s+1\s+auto/)
  assert.match(dashboard, /\.todo-subject[\s\S]*?max-width:/)
  assert.match(dashboard, /\.todo-subject[\s\S]*?text-overflow:\s*ellipsis/)
})

test('pc typography uses the shared font stack and semantic size tokens', () => {
  assert.match(globalStyles, /html\s*\{\s*font-size:\s*16px/)
  assert.match(globalStyles, /--font-family-base:/)
  assert.match(globalStyles, /--font-size-caption:/)
  assert.match(globalStyles, /--font-size-body-sm:/)
  assert.match(globalStyles, /--font-size-body:/)
  assert.match(globalStyles, /--font-size-title:/)
  assert.doesNotMatch(pomodoroRing, /font-family:\s*['"]Inter['"]/) 
  assert.doesNotMatch(timerCore, /font-family:\s*['"](?:Outfit|Plus Jakarta Sans)['"]/) 
  assert.doesNotMatch(knowledgeGraph, /font-family:\s*['"]JetBrains Mono['"]/) 
})

test('production default durations are multiples of 30 minutes', () => {
  assert.match(taskStore, /durationMinutes:\s*input\.durationMinutes\s*\?\?\s*30/, 'useTaskStore default must be 30')
  assert.match(timeline, /durationMinutes:\s*taskData\.durationMinutes\s*\|\|\s*60/, 'Timeline creation fallback must be 60')
})

test('schedule pages do not expose visible load badges or indicators', () => {
  assert.doesNotMatch(timeline, /<span[^>]*class="[^"]*load-indicator[^"]*"[^>]*>/, 'Timeline must not render load indicator badges')
  assert.doesNotMatch(dashboard, /<span[^>]*class="[^"]*load-indicator[^"]*"[^>]*>/, 'Dashboard must not render load indicator badges')
})

test('timeline keeps the local task projection when changing days and refreshing remotely', () => {
  const fetchTasksSource = taskStore.slice(taskStore.indexOf('async function fetchTasks()'), taskStore.indexOf('function replaceInMemory('))
  const loadLocalTasksSource = taskStore.slice(taskStore.indexOf('async function loadLocalTasks()'), taskStore.indexOf('async function cache('))
  const dashboardSelectDaySource = dashboard.slice(dashboard.indexOf('const selectDay'), dashboard.indexOf('const getScheduledTasksForDay'))

  assert.match(taskStore, /authStore\.serverDeviceId/, 'Task repository scope must use the canonical authenticated device id')
  assert.match(fetchTasksSource, /await loadLocalTasks\(\)/, 'Task loading must hydrate the local projection first')
  assert.match(fetchTasksSource, /requestBackgroundSync\('read'\)/, 'Cloud refresh must continue in the background')
  assert.doesNotMatch(fetchTasksSource, /return await loadFromApi\(\)/, 'Cloud refresh must not block the local task projection')
  assert.doesNotMatch(loadLocalTasksSource, /allTasks\.value\s*=\s*\[\]/, 'A local-read failure must preserve an already visible task projection')
  assert.match(dashboardSelectDaySource, /taskStore\.setSelectedDay\(day\)/, 'Dashboard must use the same day-selection path')
  assert.doesNotMatch(dashboardSelectDaySource, /loadLocalTasks/, 'Dashboard day selection must not clear in-memory tasks after a local read failure')
})

test('dashboard removes tasks from schedule by exact task ID and notifies on failure', () => {
  assert.match(dashboard, /await taskStore\.unscheduleTask\(task\.id\)/)
  assert.doesNotMatch(dashboard, /await taskStore\.unscheduleTask\(slotTime\)/)
  assert.match(dashboard, /title:\s*t\(\{\s*'zh-CN': '移出日程失败'/)
})

test('dashboard restores the scheduled checkbox from the task projection after a failed write', async (t) => {
  assert.match(dashboard, /:checked="isCompletedScheduledTask\(task\)"/)
  assert.match(dashboard, /@change="toggleTaskCompletion\(task, \$event\)"/)
  assert.match(dashboard, /任务时段已结束，完成状态不可取消/)
  assert.match(dashboard, /\.scheduled-task-content\.is-completion-locked\s*\{\s*cursor:\s*not-allowed/)
  assert.match(dashboard, /class="todo-item"[\s\S]*?<input[\s\S]*?:checked="isCompletedTask\(task\)"/)

  const task = { id: 'scheduled', status: 'scheduled', scheduledAt: '2026-11-13T11:00:00Z', durationMinutes: 30 }
  const writes = []
  const { page, store, notifications } = await setupDashboard(t, {
    allTasks: ref([task]),
    updateTaskStatus: (id, status) => new Promise((resolve, reject) => writes.push({ id, status, resolve, reject })),
  })
  const checkbox = { checked: true }
  const change = { currentTarget: checkbox }
  const write = page.toggleTaskCompletion(task, change)
  change.currentTarget = null
  await page.toggleTaskCompletion(task)
  assert.deepEqual(writes.map(({ id, status }) => [id, status]), [[task.id, 'completed']])
  writes[0].reject(new Error('local write failed'))
  await write
  assert.equal(checkbox.checked, false)
  assert.equal(notifications.at(-1).message, 'local write failed')

  checkbox.checked = true
  const retry = page.toggleTaskCompletion(task, { currentTarget: checkbox })
  assert.equal(writes.length, 2)
  store.allTasks = [{ ...task, status: 'completed' }]
  writes[1].reject(new Error('projection changed during the write'))
  await retry
  assert.equal(checkbox.checked, true)

  store.currentNow = new Date('2026-11-13T12:00:00Z')
  checkbox.checked = false
  await page.toggleTaskCompletion(task, { currentTarget: checkbox })
  assert.equal(checkbox.checked, true)
  assert.equal(writes.length, 2)
})

test('dashboard quick creation saves once per attempt and keeps a failed draft open for retry', async (t) => {
  const writes = []
  const { page, notifications, setup } = await setupDashboard(t, {
    addTask: (payload) => new Promise((resolve, reject) => writes.push({ payload, resolve, reject })),
  })
  const dialogSource = await readFile(new URL('../src/components/task/TaskCreateDialog.vue', import.meta.url), 'utf8')
  assert.match(dashboard, /:saving="isCreatingTask"\s+@submit="handleAddTask"/)
  assert.match(dialogSource, /@keyup\.enter="handleSubmit"/)
  assert.match(dialogSource, /:disabled="!isSubmitEnabled"\s+@click="handleSubmit"/)

  page.openCreateTaskDialog()
  const submissions = []
  const dialog = setup(dialogSource, {
    get modelValue() { return page.showTaskModal.value },
    get saving() { return page.isCreatingTask.value },
    defaultDuration: 60,
    fixedSubjectId: 'study',
    fixedSubjectName: 'Study',
  }, (event, data) => {
    assert.equal(event, 'submit')
    submissions.push(page.handleAddTask(data))
  })
  dialog.form.name = 'Review the notes'
  dialog.handleSubmit()
  void page.handleAddTask({ name: 'Duplicate' })
  dialog.handleSubmit()
  assert.equal(submissions.length, 1)
  assert.equal(writes.length, 1)
  assert.equal(dialog.isSubmitEnabled.value, false)

  writes[0].reject(new Error('local create failed'))
  await submissions[0]
  assert.equal(page.showTaskModal.value, true)
  assert.equal(dialog.form.name, 'Review the notes')
  assert.equal(dialog.isSubmitEnabled.value, true)
  assert.equal(notifications.at(-1).type, 'error')
  assert.equal(notifications.at(-1).message, 'local create failed')

  dialog.handleSubmit()
  assert.equal(writes.length, 2)
  assert.equal(writes[1].payload.title, 'Review the notes')
  writes[1].resolve('created')
  await submissions[1]
  assert.equal(page.showTaskModal.value, false)
  assert.equal(notifications.at(-1).type, 'success')
})

test('isCompletedTask and isCompletedScheduledTask recognize both presentation and canonical completed statuses', async () => {
  const { isCompletedTask, isCompletedScheduledTask, isSchedulableTask, isScheduledTaskPast } = await import('../src/services/taskViewRules.ts')
  assert.equal(isCompletedTask({ status: 'completed' }), true)
  assert.equal(isCompletedTask({ status: 'DONE' }), true)
  assert.equal(isCompletedTask({ status: 'pending' }), false)
  assert.equal(isCompletedTask({ status: 'TODO' }), false)

  assert.equal(isCompletedScheduledTask({ status: 'completed', scheduledAt: '2026-09-24T00:00:00Z' }), true)
  assert.equal(isCompletedScheduledTask({ status: 'DONE', scheduledAt: '2026-09-24T00:00:00Z' }), true)
  assert.equal(isCompletedScheduledTask({ status: 'completed', scheduledAt: undefined }), false)
  assert.equal(isCompletedScheduledTask({ status: 'DONE', scheduledAt: undefined }), false)
  assert.equal(isCompletedScheduledTask({ status: 'scheduled', scheduledAt: '2026-09-24T00:00:00Z' }), false)

  // DONE status must not be treated as schedulable or actionable overdue task
  assert.equal(isSchedulableTask({ status: 'DONE' }), false)
  assert.equal(isSchedulableTask({ status: 'completed' }), false)
  assert.equal(isSchedulableTask({ status: 'pending' }), true)
  assert.equal(isScheduledTaskPast({ status: 'DONE', scheduledAt: '2026-09-20T00:00:00Z', durationMinutes: 30 }), false)
  assert.equal(isScheduledTaskPast({ status: 'completed', scheduledAt: '2026-09-20T00:00:00Z', durationMinutes: 30 }), false)
})

test('task store metrics and offline persistence protect completed tasks from past-schedule assertion', () => {
  assert.match(taskStore, /const completedCount = computed\(\(\) => allTasks\.value\.filter\(\(task\) => isCompletedTask\(task\)\)\.length\)/)
  assert.match(taskStore, /allTasks\.value\.filter\(\(task\) => isCompletedTask\(task\)\)\.reduce/)
  assert.match(taskStore, /model\.status !== 'CANCELLED' && model\.status !== 'DONE'/)
  assert.match(dashboard, /\.todo-item\.is-completed/)
})

test('Timeline quick-add creates optional-subject pending tasks once per submit and keeps failed draft', async (t) => {
  const writes = []
  const { page, notifications } = await setupTimeline(t, {
    addTask: (payload) => new Promise((resolve, reject) => writes.push({ payload, resolve, reject })),
  })

  page.quickAddTitle.value = 'Read chapter 4'
  const firstAttempt = page.handleQuickAdd()
  await page.handleQuickAdd()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].payload.title, 'Read chapter 4')
  assert.equal(writes[0].payload.subjectId, undefined)
  assert.equal(writes[0].payload.durationMinutes, 30)

  writes[0].reject(new Error('quick add failed'))
  await firstAttempt
  assert.equal(page.quickAddTitle.value, 'Read chapter 4')
  assert.equal(page.isQuickAdding.value, false)
  assert.equal(notifications.at(-1).message, 'quick add failed')

  const retryAttempt = page.handleQuickAdd()
  writes[1].resolve('created-1')
  await retryAttempt
  assert.equal(page.quickAddTitle.value, '')
})

test('Timeline blocks past drops, allows overlapping future drops with confirm modal, and protects completed cards', async (t) => {
  const scheduledCalls = []
  const existingTask = {
    id: 'busy-1',
    title: 'Existing Block',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 10, 0).toISOString(),
    durationMinutes: 60,
  }
  const pendingTask = {
    id: 'pending-1',
    title: 'New Block',
    status: 'pending',
    durationMinutes: 60,
  }
  const doneTask = {
    id: 'done-1',
    title: 'Completed Block',
    status: 'completed',
    scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
    durationMinutes: 30,
  }

  const { page, notifications } = await setupTimeline(t, {
    currentNow: ref(new Date(2026, 10, 13, 12, 0)),
    allTasks: ref([existingTask, pendingTask, doneTask]),
    pendingTasks: ref([pendingTask]),
    scheduleTask: async (taskId, scheduledAt, durationMinutes) => {
      scheduledCalls.push({ taskId, scheduledAt, durationMinutes })
    },
  })

  const mockCol = { getBoundingClientRect: () => ({ top: 0, left: 0, width: 140, height: 1440 }) }

  // 1. Completed / locked drag is prevented immediately
  let defaultPrevented = false
  page.handlePendingDragStart({ preventDefault() { defaultPrevented = true } }, doneTask)
  assert.equal(defaultPrevented, true)
  assert.equal(page.pendingDrag.value, null)

  // Clicking/pressing completed scheduled card opens edit popover instead of pointer move
  page.beginCardPointerAction({ button: 0, clientX: 20, clientY: 100, currentTarget: mockCol }, 'move', {
    id: doneTask.id,
    task: doneTask,
    startMin: 840,
    endMin: 870,
    isPast: false,
    isImmutable: true,
  }, '2026-11-14')
  assert.equal(page.pointerAction.value, null)
  assert.equal(page.popoverVisible.value, true)
  page.popoverVisible.value = false

  // 2. Dropping onto a past date/time (< currentNow) blocks without confirm modal
  page.handlePendingDragStart(dragEvent(), pendingTask)
  page.handleColumnDrop({ preventDefault() {}, clientY: 9 * 60, currentTarget: mockCol }, '2026-11-13')
  assert.equal(page.dragConfirm.value.visible, false)
  assert.equal(notifications.at(-1).type, 'warning')
  assert.equal(scheduledCalls.length, 0)

  // 3. Dropping onto future overlapping slot opens confirm modal listing overlap, then confirms cleanly
  page.handlePendingDragStart(dragEvent(), pendingTask)
  page.handleColumnDrop({ preventDefault() {}, clientY: 10 * 60, currentTarget: mockCol }, '2026-11-14')
  assert.equal(page.dragConfirm.value.visible, true)
  assert.deepEqual(page.dragConfirm.value.overlappingTitles, ['Existing Block'])

  await page.handleConfirmScheduleChange()
  assert.equal(page.dragConfirm.value.visible, false)
  assert.equal(scheduledCalls.length, 1)
  assert.equal(scheduledCalls[0].taskId, 'pending-1')
  assert.equal(scheduledCalls[0].durationMinutes, 60)
})

test('Timeline popover creation saves once per attempt and retains open state on failure for retry', async (t) => {
  const writes = []
  const { page, notifications } = await setupTimeline(t, {
    addTask: (payload) => new Promise((resolve, reject) => writes.push({ payload, resolve, reject })),
  })

  page.openCreatePopover({ dateKey: '2026-11-14', startMin: 600, durationMin: 60 })
  assert.equal(page.popoverVisible.value, true)

  const payload = {
    mode: 'create',
    title: 'Review notes',
    description: '',
    subjectId: null,
    location: 'Room 201',
    dueAt: '2026-11-15',
    scheduledAt: new Date(2026, 10, 14, 10, 0).toISOString(),
    durationMinutes: 60,
    scheduleChanged: true,
  }
  const firstSave = page.handleSavePopover(payload)
  await page.handleSavePopover(payload)
  assert.equal(writes.length, 1)

  writes[0].reject(new Error('local write failed'))
  await firstSave
  assert.equal(notifications.at(-1).message, 'local write failed')
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.isSavingPopover.value, false)

  const retrySave = page.handleSavePopover(payload)
  assert.equal(writes[1].payload.title, 'Review notes')
  assert.equal(writes[1].payload.location, 'Room 201')
  assert.equal(writes[1].payload.dueAt, '2026-11-15')
  writes[1].resolve('created-id')
  await retrySave
  assert.equal(page.popoverVisible.value, false)
})

test('Timeline move-to-pending uses unscheduling, blocks duplicate clicks and keeps failures visible', async (t) => {
  const writes = []
  const { page, notifications } = await setupTimeline(t, {
    unscheduleTask: (id) => new Promise((resolve, reject) => writes.push({ id, resolve, reject })),
    deleteTask: () => assert.fail('Moving to pending must preserve the task'),
  })
  const task = { id: 'original', status: 'scheduled', scheduledAt: '2026-11-14T09:00:00Z' }
  await page.handleUnscheduleTask({ ...task, status: 'completed' })
  assert.equal(writes.length, 0)
  const failed = page.handleUnscheduleTask(task)
  await page.handleUnscheduleTask(task)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].id, 'original')
  writes[0].reject(new Error('local schedule failed'))
  await failed
  assert.equal(notifications.at(-1).message, 'local schedule failed')
  assert.equal(page.unschedulingTaskId.value, null)
  const retried = page.handleUnscheduleTask(task)
  writes[1].resolve()
  await retried
  assert.equal(page.unschedulingTaskId.value, null)
})

function dragEvent() {
  const data = new Map()
  return {
    preventDefault() {},
    dataTransfer: {
      get types() { return [...data.keys()] },
      setData: (type, value) => data.set(type, value),
      getData: (type) => data.get(type) ?? '',
    },
  }
}

async function setupTimeline(testContext, storeOverrides) {
  const scope = effectScope()
  testContext.after(() => scope.stop())
  const notifications = []
  const resolvedOverrides = {
    ...storeOverrides,
    ...(storeOverrides?.currentNow instanceof Date ? { currentNow: ref(storeOverrides.currentNow) } : {}),
  }
  const store = reactive({
    allTasks: ref([]),
    completedCount: ref(0),
    currentNow: ref(new Date(2026, 10, 13, 8, 0)),
    isLoading: ref(false),
    pendingCount: ref(0),
    pendingTasks: ref([]),
    fetchTasks: async () => [],
    ...resolvedOverrides,
  })
  const modules = {
    vue: { computed, defineComponent, nextTick, reactive, ref, watch, onMounted() {}, onBeforeUnmount() {}, onUnmounted() {} },
    'vue-router': { useRouter: () => ({ push: async () => {} }) },
    pinia: { storeToRefs },
    '@/i18n': { locale, t },
    'element-plus': { ElNotification: (notification) => notifications.push(notification) },
    '@tabler/icons-vue': {},
    '@/components/timeline/TimelineMiniCalendar.vue': {},
    '@/components/timeline/TimelineEventPopover.vue': {},
    '@/components/timeline/TimelineDragConfirmModal.vue': {},
    '@/store/useSubjectStore': { useSubjectStore: () => reactive({ subjects: ref([]) }) },
    '@/store/useTaskStore': { useTaskStore: () => store },
    '@/services/taskViewRules': await import('../src/services/taskViewRules.ts'),
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
  }
  const load = (content) => {
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    runInNewContext(outputText, { exports, Error, require: (name) => modules[name] ?? {} })
    return exports
  }
  const setup = (source, props = {}, emit = assert.fail) => scope.run(() => {
    const { content } = compileScript(parse(source).descriptor, { id: 'timeline-task-test' })
    return load(content).default.setup(props, { expose() {}, emit })
  })
  return { page: setup(timeline), notifications, setup }
}

async function setupDashboard(testContext, storeOverrides) {
  const taskViewRules = await import('../src/services/taskViewRules.ts')
  const filePreview = await import('../src/utils/filePreview.ts')
  const scope = effectScope()
  testContext.after(() => scope.stop())
  const notifications = []
  const store = reactive({
    allTasks: ref([]),
    currentNow: new Date('2026-11-13T10:00:00Z'),
    pendingTasks: ref([]),
    selectedDay: ref('Fri'),
    ...storeOverrides,
  })
  const modules = {
    vue: { computed, defineComponent, nextTick, reactive, ref, watch, onActivated() {}, onMounted() {}, onUnmounted() {} },
    'vue-router': { useRouter: () => ({ push: async () => {}, replace: async () => {} }), useRoute: () => ({ path: '/', query: {}, hash: '' }) },
    pinia: { storeToRefs },
    '@/i18n': { locale, t },
    'element-plus': { ElNotification: (notification) => notifications.push(notification), ElMessageBox: { confirm: async () => 'confirm' } },
    '@tabler/icons-vue': {},
    '@/store/useKnowledgeStore': { useKnowledgeStore: () => reactive({ recentBlocks: ref([]), fetchBlocks: async () => [], loadLocalBlocks: async () => [] }) },
    '@/store/useAuthStore': { useAuthStore: () => ({ username: 'Student', isAuthenticated: true, loginGeneration: Symbol('auth'), user: { id: 'u1' }, serverDeviceId: 'd1', sessionId: 's1' }) },
    '@/store/useSubjectStore': { useSubjectStore: () => reactive({ subjects: ref([]), loadSubjects: async () => {} }) },
    '@/store/useTaskStore': { useTaskStore: () => store, DAY_CODES: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], getTodayDayCode: () => 'Fri' },
    '@/store/useSourceStore': { useSourceStore: () => reactive({ sources: ref([]), loadSources: async () => [], createFileSource: async () => 'src-1' }) },
    '@/store/useReviewStore': { useReviewStore: () => reactive({ loadSubjectStates: async () => [], loadAllSubjectsDueSummary: async () => ({}) }) },
    '@/store/usePomodoroStore': { usePomodoroStore: () => reactive({ isRunning: ref(false), focusSecondsToday: ref(0), getCurrentElapsedFocusSeconds: () => 0, initialize: async () => {} }) },
    '@/store/useAssetStore': { useAssetStore: () => reactive({ upload: async () => ({ id: 'asset-1', sizeBytes: 100 }) }) },
    '@/services/taskViewRules': taskViewRules,
    '@/services/taskSchedulePlanner': { timelineDateKey: (v) => (typeof v === 'string' ? v.slice(0, 10) : undefined) },
    '@/services/recentLearningTracker': {
      RECENT_LEARNING_EVENT: 'auralis-recent-learning-updated',
      readRecentLearningEntries: () => [],
      recordRecentFileVisit: () => {},
      resolveContinueLearningItems: () => [],
    },
    '@/utils/filePreview': filePreview,
    '@/utils/subjectIcon': { getSubjectIconComponent: () => ({}) },
    '@/components/task/TaskCreateDialog.vue': {},
    '@/components/knowledge/KnowledgeBlockViewDialog.vue': {},
    '@/components/asset/FileRegisterDialog.vue': {},
  }
  const setup = (source, props = {}, emit = assert.fail) => scope.run(() => {
    const { content } = compileScript(parse(source).descriptor, { id: 'dashboard-task-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    runInNewContext(outputText, { exports, Error, console: { error() {} }, require: (name) => modules[name] ?? {} })
    return exports.default.setup(props, { expose() {}, emit })
  })
  return { page: setup(dashboard), store, notifications, setup }
}
