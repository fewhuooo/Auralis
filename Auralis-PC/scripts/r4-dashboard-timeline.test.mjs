import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { computed, defineComponent, effectScope, nextTick, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { locale, t } from '../src/i18n.ts'

const dashboard = await readFile(new URL('../src/views/Dashboard/index.vue', import.meta.url), 'utf8')
const dashboardTodoCard = await readFile(new URL('../src/views/Dashboard/components/DashboardTodoCard.vue', import.meta.url), 'utf8')
const dashboardScheduleCard = await readFile(new URL('../src/views/Dashboard/components/DashboardScheduleCard.vue', import.meta.url), 'utf8')
const dashboardScheduleComposable = await readFile(new URL('../src/views/Dashboard/useDashboardSchedule.ts', import.meta.url), 'utf8')
const dashboardTaskPopoverComposable = await readFile(new URL('../src/views/Dashboard/useDashboardTaskPopover.ts', import.meta.url), 'utf8')
const dashboardDir = dirname(fileURLToPath(new URL('../src/views/Dashboard/index.vue', import.meta.url)))
const timeline = await readFile(new URL('../src/views/Timeline/index.vue', import.meta.url), 'utf8')
const timelineMonthView = await readFile(new URL('../src/components/timeline/TimelineMonthView.vue', import.meta.url), 'utf8')
const timelineEventPopover = await readFile(new URL('../src/components/timeline/TimelineEventPopover.vue', import.meta.url), 'utf8')
const taskSchedulePlanner = await readFile(new URL('../src/services/taskSchedulePlanner.ts', import.meta.url), 'utf8')
const taskStore = await readFile(new URL('../src/store/useTaskStore.ts', import.meta.url), 'utf8')
const globalStyles = await readFile(new URL('../src/styles/index.css', import.meta.url), 'utf8')
const pomodoroRing = await readFile(new URL('../src/components/pomodoro/PomodoroRing.vue', import.meta.url), 'utf8')
const timerCore = await readFile(new URL('../src/components/pomodoro/TimerCore.vue', import.meta.url), 'utf8')

test('dashboard drills from default month showcase into past, future, and cross-month days without week-range filtering', async (t) => {
  const pastMonthTask = {
    id: 'oct-1',
    title: '十月复盘',
    status: 'completed',
    scheduledAt: new Date(2026, 9, 5, 10, 0).toISOString(),
    durationMinutes: 60,
  }
  const nextMonthLate = {
    id: 'dec-late',
    title: '十二月模拟考',
    status: 'scheduled',
    scheduledAt: new Date(2026, 11, 15, 14, 30).toISOString(),
    durationMinutes: 90,
  }
  const nextMonthOverlap = {
    id: 'dec-early',
    title: '十二月专题梳理',
    status: 'scheduled',
    scheduledAt: new Date(2026, 11, 15, 14, 0).toISOString(),
    durationMinutes: 60,
  }
  const nextMonthDeleted = {
    id: 'dec-del',
    title: '已删日程',
    status: 'scheduled',
    scheduledAt: new Date(2026, 11, 15, 16, 0).toISOString(),
    durationMinutes: 30,
    deletedAt: '2026-11-10T00:00:00Z',
  }
  const nextMonthCancelled = {
    id: 'dec-cancel',
    title: '已取消日程',
    status: 'cancelled',
    scheduledAt: new Date(2026, 11, 15, 17, 0).toISOString(),
    durationMinutes: 30,
  }

  const { page } = await setupDashboard(t, {
    currentNow: new Date(2026, 10, 13, 10, 0),
    allTasks: ref([pastMonthTask, nextMonthLate, nextMonthOverlap, nextMonthDeleted, nextMonthCancelled]),
  })

  assert.equal(page.dashboardViewMode.value, 'month')
  assert.equal(page.handleRemoveSchedule, undefined)
  assert.equal(page.openCreateSchedulePopover, undefined)

  // Cross-month future drill-down includes active tasks chronologically and excludes deleted/cancelled
  page.openDashboardDayView('2026-12-15')
  assert.equal(page.dashboardViewMode.value, 'day')
  assert.equal(page.selectedDateKey.value, '2026-12-15')
  assert.deepEqual([...page.dayScheduledTasks.value].map((item) => item.id), ['dec-early', 'dec-late'])
  assert.equal(page.overlappingDayTaskIds.value.has('dec-early'), true)
  assert.equal(page.overlappingDayTaskIds.value.has('dec-late'), true)
  assert.equal(page.selectedWeekDays.value.length, 7)

  // Cross-month past drill-down also shows scheduled tasks without week-window clipping
  page.openDashboardDayView('2026-10-05')
  assert.deepEqual([...page.dayScheduledTasks.value].map((item) => item.id), ['oct-1'])
  assert.equal(page.formatTaskTimeRange(pastMonthTask), '10:00–11:00')
})

test('timeline projects overlap columns, past vs completed immutability, and pending order across view modes', async (t) => {
  const pastActive = {
    id: 'past-1',
    title: 'Morning Past',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 9, 0).toISOString(),
    durationMinutes: 60,
  }
  const pastDone = {
    id: 'done-past-1',
    title: 'Morning Completed',
    status: 'completed',
    scheduledAt: new Date(2026, 10, 13, 10, 30).toISOString(),
    durationMinutes: 30,
  }
  const futureA = {
    id: 'fut-a',
    title: 'Overlap A',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 14, 0).toISOString(),
    durationMinutes: 60,
  }
  const futureB = {
    id: 'fut-b',
    title: 'Overlap B',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 14, 30).toISOString(),
    durationMinutes: 30,
  }
  const pendingSoon = { id: 'p-soon', title: 'Soon', status: 'pending', dueAt: '2026-11-14T12:00:00Z', durationMinutes: 30 }
  const pendingLater = { id: 'p-later', title: 'Later', status: 'pending', dueAt: '2026-11-20T12:00:00Z', durationMinutes: 30 }

  const { page } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 12, 0),
    allTasks: ref([pastActive, pastDone, futureA, futureB]),
    pendingTasks: ref([pendingLater, pendingSoon]),
  })

  assert.equal(page.weekDays.value.length, 7)
  assert.deepEqual([...page.sortedPendingTasks.value].map((item) => item.id), ['p-soon', 'p-later'])
  const fridayCards = page.positionedEventsByDay.value['2026-11-13']
  assert.equal(fridayCards.length, 4)
  const pastActiveCard = fridayCards.find((ev) => ev.id === 'past-1')
  assert.equal(pastActiveCard?.isPast, true)
  assert.equal(pastActiveCard?.isImmutable, true)
  assert.equal(fridayCards.find((ev) => ev.id === 'done-past-1')?.isPast, false)
  assert.equal(fridayCards.find((ev) => ev.id === 'done-past-1')?.isImmutable, true)
  assert.equal(fridayCards.find((ev) => ev.id === 'fut-a')?.colCount, 2)
  assert.equal(fridayCards.find((ev) => ev.id === 'fut-b')?.endMin - fridayCards.find((ev) => ev.id === 'fut-b')?.startMin, 30)

  // Naturally ended past active task refuses pointer drag and opens popover cleanly instead
  page.beginCardPointerAction({ button: 0, clientX: 20, clientY: 100, currentTarget: { getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 60 }) } }, 'move', pastActiveCard, '2026-11-13')
  assert.equal(page.pointerAction.value, null)
  assert.equal(page.popoverVisible.value, true)
  page.popoverVisible.value = false
})

test('the desktop shell does not surface an overdue-task notice', async () => {
  const app = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /overdue-modal/)
  assert.doesNotMatch(app, /overdueNotice/)
  assert.doesNotMatch(app, /已逾期/)
})

test('dashboard keeps day selector labels concise and formats time ranges accurately', async (t) => {
  const { page } = await setupDashboard(t, {
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.ok(page.selectedDayHeading.value.length > 0)
  assert.equal(page.isSelectedDayToday.value, true)
  page.shiftSelectedDay(1)
  assert.equal(page.isSelectedDayToday.value, false)
  assert.equal(page.selectedDateKey.value, '2026-11-14')
  assert.ok(page.formatTimelineDate('2026-11-14', { weekday: 'short' }).length > 0)
})

test('dashboard keeps task names visible when the subject label is long', () => {
  assert.match(dashboardTodoCard, /\.todo-name[\s\S]*?min-width:\s*0/)
  assert.match(dashboardTodoCard, /\.todo-subject[\s\S]*?flex:\s*0\s+1\s+auto/)
  assert.match(dashboardTodoCard, /\.todo-subject[\s\S]*?max-width:/)
  assert.match(dashboardTodoCard, /\.todo-subject[\s\S]*?text-overflow:\s*ellipsis/)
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
})

test('production default durations are multiples of 30 minutes', () => {
  assert.match(taskStore, /durationMinutes:\s*input\.durationMinutes\s*\?\?\s*30/, 'useTaskStore default must be 30')
  assert.match(timeline, /durationMinutes:\s*taskData\.durationMinutes\s*\|\|\s*60/, 'Timeline creation fallback must be 60')
})

test('schedule pages do not expose visible load badges or indicators', () => {
  assert.doesNotMatch(timeline, /<span[^>]*class="[^"]*load-indicator[^"]*"[^>]*>/, 'Timeline must not render load indicator badges')
  assert.doesNotMatch(`${dashboard}\n${dashboardScheduleCard}\n${dashboardTodoCard}`, /<span[^>]*class="[^"]*load-indicator[^"]*"[^>]*>/, 'Dashboard must not render load indicator badges')
})

test('timeline keeps the local task projection when changing days and refreshing remotely', () => {
  const fetchTasksSource = taskStore.slice(taskStore.indexOf('async function fetchTasks()'), taskStore.indexOf('function replaceInMemory('))
  const loadLocalTasksSource = taskStore.slice(taskStore.indexOf('async function loadLocalTasks()'), taskStore.indexOf('async function cache('))
  const dashboardSelectStart = dashboardScheduleComposable.indexOf('const openDashboardDayView')
  const dashboardSelectEnd = dashboardScheduleComposable.indexOf('const getScheduledTasksForDateKey')
  assert.ok(dashboardSelectStart >= 0 && dashboardSelectEnd > dashboardSelectStart)
  const dashboardSelectDaySource = dashboardScheduleComposable.slice(dashboardSelectStart, dashboardSelectEnd)

  assert.match(taskStore, /authStore\.serverDeviceId/, 'Task repository scope must use the canonical authenticated device id')
  assert.match(fetchTasksSource, /await loadLocalTasks\(\)/, 'Task loading must hydrate the local projection first')
  assert.match(fetchTasksSource, /requestBackgroundSync\('read'\)/, 'Cloud refresh must continue in the background')
  assert.doesNotMatch(fetchTasksSource, /return await loadFromApi\(\)/, 'Cloud refresh must not block the local task projection')
  assert.doesNotMatch(loadLocalTasksSource, /allTasks\.value\s*=\s*\[\]/, 'A local-read failure must preserve an already visible task projection')
  assert.doesNotMatch(dashboardSelectDaySource, /loadLocalTasks/, 'Dashboard day selection must not clear in-memory tasks after a local read failure')
})

test('dashboard restores task completion checkbox from the task projection after a failed write', async (t) => {
  assert.match(dashboardTodoCard, /class="todo-item"[\s\S]*?<input[\s\S]*?:checked="isCompletedTask\(task\)"/)
  assert.match(dashboardTodoCard, /@change="emit\('toggleComplete', task, \$event\)"/)
  assert.match(dashboardTaskPopoverComposable, /isScheduledCompletionLocked\(currentTask, taskStore\.currentNow\)/)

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
  const { page, notifications } = await setupDashboard(t, {
    addTask: (payload) => new Promise((resolve, reject) => writes.push({ payload, resolve, reject })),
  })
  assert.match(dashboard, /<TimelineEventPopover/)
  assert.match(dashboard, /@save="handleSavePopover"/)

  page.openCreateTaskDialog()
  assert.equal(page.taskPopoverVisible.value, true)
  const payload = {
    mode: 'create',
    title: 'Review the notes',
    description: '',
    subjectId: null,
    location: 'Room 101',
    dueAt: '2026-11-28',
    scheduledAt: null,
    durationMinutes: 60,
    scheduleChanged: false,
  }
  const firstAttempt = page.handleSavePopover(payload)
  await page.handleSavePopover({ ...payload, title: 'Duplicate' })
  assert.equal(writes.length, 1)
  assert.equal(page.isSavingTaskPopover.value, true)

  writes[0].reject(new Error('local create failed'))
  await firstAttempt
  assert.equal(page.taskPopoverVisible.value, true)
  assert.equal(page.isSavingTaskPopover.value, false)
  assert.equal(notifications.at(-1).type, 'error')
  assert.equal(notifications.at(-1).message, 'local create failed')

  const retryAttempt = page.handleSavePopover(payload)
  assert.equal(writes.length, 2)
  assert.equal(writes[1].payload.title, 'Review the notes')
  assert.equal(writes[1].payload.location, 'Room 101')
  assert.equal(writes[1].payload.dueAt, '2026-11-28')
  writes[1].resolve('created')
  await retryAttempt
  assert.equal(page.taskPopoverVisible.value, false)
  assert.equal(notifications.at(-1).type, 'success')
})

test('isCompletedTask and isCompletedScheduledTask recognize presentation completed statuses only', async () => {
  const { isCompletedTask, isCompletedScheduledTask, isSchedulableTask, isScheduledTaskPast } = await import('../src/services/taskViewRules.ts')
  assert.equal(isCompletedTask({ status: 'completed' }), true)
  assert.equal(isCompletedTask({ status: 'pending' }), false)

  assert.equal(isCompletedScheduledTask({ status: 'completed', scheduledAt: '2026-09-24T00:00:00Z' }), true)
  assert.equal(isCompletedScheduledTask({ status: 'completed', scheduledAt: undefined }), false)
  assert.equal(isCompletedScheduledTask({ status: 'scheduled', scheduledAt: '2026-09-24T00:00:00Z' }), false)

  // completed presentation status must not be treated as schedulable or actionable overdue task
  assert.equal(isSchedulableTask({ status: 'completed' }), false)
  assert.equal(isSchedulableTask({ status: 'pending' }), true)
  assert.equal(isScheduledTaskPast({ status: 'completed', scheduledAt: '2026-09-20T00:00:00Z', durationMinutes: 30 }), false)
})

test('task store metrics and offline persistence protect completed tasks from past-schedule assertion', () => {
  assert.match(taskStore, /const completedCount = computed\(\(\) => allTasks\.value\.filter\(\(task\) => isCompletedTask\(task\)\)\.length\)/)
  assert.match(taskStore, /model\.status !== 'CANCELLED' && model\.status !== 'DONE'/)
  assert.match(dashboardTodoCard, /\.todo-item\.is-completed/)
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
  assert.equal(page.unschedulingTaskIds.value.size, 0)
  const retried = page.handleUnscheduleTask(task)
  writes[1].resolve()
  await retried
  assert.equal(page.unschedulingTaskIds.value.size, 0)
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
  const windowListeners = new Map()
  const mountedHandlers = []
  const beforeUnmountHandlers = []
  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchMouse(type, event = {}) {
      for (const fn of [...(windowListeners.get(type) ?? [])]) {
        fn(event)
      }
    },
  }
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
    loadLocalTasks: async () => [],
    ...resolvedOverrides,
  })
  const authStore = reactive({ loginGeneration: 1 })
  const route = reactive({ path: '/timeline', query: { ...(storeOverrides?.routeQuery ?? {}) }, hash: '' })
  const modules = {
    vue: {
      computed,
      defineComponent,
      nextTick,
      reactive,
      ref,
      watch,
      onMounted(fn) { mountedHandlers.push(fn) },
      onBeforeUnmount(fn) { beforeUnmountHandlers.push(fn) },
      onUnmounted() {},
    },
    'vue-router': {
      useRouter: () => ({
        push: async () => {},
        replace: async (next) => {
          if (next?.query !== undefined) route.query = { ...next.query }
        },
      }),
      useRoute: () => route,
    },
    pinia: { storeToRefs },
    '@/i18n': { locale, t },
    'element-plus': { ElNotification: (notification) => notifications.push(notification) },
    '@tabler/icons-vue': {},
    '@/components/timeline/TimelineMiniCalendar.vue': {},
    '@/components/timeline/TimelineMonthView.vue': {},
    '@/components/timeline/TimelineEventPopover.vue': {},
    '@/components/timeline/TimelineDragConfirmModal.vue': {},
    '@/components/modal/modalManager': { hasOpenModals: () => false, hasVisibleExternalOverlay: () => false },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/store/useSubjectStore': { useSubjectStore: () => reactive({ subjects: ref([]) }) },
    '@/store/useTaskStore': { useTaskStore: () => store },
    '@/services/taskViewRules': await import('../src/services/taskViewRules.ts'),
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
    '@/services/localProjectionEvents': { subscribeProjectionChange: () => () => {} },
  }
  const load = (content) => {
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    runInNewContext(outputText, { exports, Error, window: mockWindow, require: (name) => modules[name] ?? {} })
    return exports
  }
  const setup = (source, props = {}, emit = assert.fail) => scope.run(() => {
    const { content } = compileScript(parse(source).descriptor, { id: 'timeline-task-test' })
    return load(content).default.setup(props, { expose() {}, emit })
  })
  return {
    page: setup(timeline),
    store,
    authStore,
    notifications,
    route,
    setup,
    mockWindow,
    windowListeners,
    triggerMounted: () => mountedHandlers.forEach((fn) => fn()),
    triggerBeforeUnmount: () => beforeUnmountHandlers.forEach((fn) => fn()),
  }
}

async function setupPopover(testContext, initialProps = {}, envOptions = {}) {
  const scope = effectScope()
  testContext.after(() => scope.stop())
  const emitted = []
  const taskViewRules = await import('../src/services/taskViewRules.ts')
  const taskSchedulePlanner = await import('../src/services/taskSchedulePlanner.ts')
  const popoverModalHandlers = new Map()
  const modules = {
    vue: { computed, defineComponent, nextTick, onBeforeUnmount() {}, reactive, ref, watch },
    'element-plus/theme-chalk/el-date-picker.css': {},
    'element-plus/theme-chalk/el-date-picker-panel.css': {},
    '@tabler/icons-vue': {},
    '@/i18n': { locale, t },
    '@/services/taskViewRules': taskViewRules,
    '@/services/taskSchedulePlanner': taskSchedulePlanner,
    '@/components/modal/modalManager': {
      isTopModal: () => true,
      registerModal: (id, onEscape) => {
        popoverModalHandlers.set(id, onEscape)
        if (envOptions.dom?.window) {
          const prevKeydown = envOptions.dom.window.addEventListener
          void prevKeydown
          envOptions.dom.window.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') popoverModalHandlers.get(id)?.()
          })
        }
        return 1100
      },
      unregisterModal: (id) => {
        popoverModalHandlers.delete(id)
      },
      updateModalContainer() {},
    },
  }
  const { content } = compileScript(parse(timelineEventPopover).descriptor, { id: 'timeline-popover-test' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports,
    Error,
    ...(envOptions.dom ?? {}),
    require: (name) => modules[name] ?? {},
  })
  const component = exports.default
  const mergedProps = {
    modelValue: true,
    mode: 'create',
    task: null,
    anchor: null,
    subjects: [],
    allTasks: [],
    currentNow: new Date(2026, 10, 13, 10, 0),
    saving: false,
    ...initialProps,
  }
  for (const [key, def] of Object.entries(component.props ?? {})) {
    if (mergedProps[key] === undefined && def && typeof def === 'object' && 'default' in def) {
      mergedProps[key] = typeof def.default === 'function' ? def.default() : def.default
    }
  }
  const props = reactive(mergedProps)
  const vm = scope.run(() => component.setup(props, {
    expose() {},
    emit: (event, payload) => emitted.push({ event, payload }),
  }))
  return { vm, props, emitted }
}

test('TimelineEventPopover validates past/invalid times, preserves untouched dueAt, locks immutable tasks, and clears optional fields', async (t) => {
  // 1. defaultScheduled: false creates unscheduled todo cleanly with normalized optional fields
  const unscheduledCase = await setupPopover(t, {
    mode: 'create',
    defaultScheduled: false,
    allTasks: [],
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(unscheduledCase.vm.form.isScheduled, false)
  unscheduledCase.vm.form.title = '  Buy lab notebook  '
  unscheduledCase.vm.form.dueDate = '2026-11-18'
  unscheduledCase.vm.handleSubmit()
  assert.equal(unscheduledCase.emitted.length, 1)
  assert.equal(unscheduledCase.emitted[0].event, 'save')
  assert.deepEqual(JSON.parse(JSON.stringify(unscheduledCase.emitted[0].payload)), {
    mode: 'create',
    title: 'Buy lab notebook',
    description: '',
    subjectId: null,
    location: null,
    dueAt: '2026-11-18',
    scheduledAt: null,
    durationMinutes: 30,
    scheduleChanged: true,
  })
  assert.equal(unscheduledCase.emitted[0].payload.taskId, undefined)

  // 2. Scheduled creation rejects past times and end <= start before emitting
  const scheduledCase = await setupPopover(t, {
    mode: 'create',
    prefillDateKey: '2026-11-13',
    prefillStartMinutes: 11 * 60,
    prefillDurationMinutes: 60,
    subjects: [{ id: 'subj-1', name: 'Math' }],
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  scheduledCase.vm.form.title = 'Linear Algebra'
  scheduledCase.vm.form.startTime = '09:00'
  scheduledCase.vm.form.endTime = '09:30'
  scheduledCase.vm.handleSubmit()
  assert.equal(scheduledCase.emitted.length, 0)
  assert.ok(scheduledCase.vm.validationError.value.length > 0)

  scheduledCase.vm.form.startTime = '12:00'
  scheduledCase.vm.form.endTime = '11:30'
  scheduledCase.vm.handleSubmit()
  assert.equal(scheduledCase.emitted.length, 0)
  assert.ok(scheduledCase.vm.validationError.value.length > 0)

  scheduledCase.vm.form.startTime = '11:00'
  scheduledCase.vm.form.endTime = '12:30'
  scheduledCase.vm.form.subjectId = 'subj-1'
  scheduledCase.vm.form.location = '  Room 305  '
  scheduledCase.vm.handleSubmit()
  assert.equal(scheduledCase.emitted.length, 1)
  assert.equal(scheduledCase.emitted[0].payload.durationMinutes, 90)
  assert.equal(scheduledCase.emitted[0].payload.subjectId, 'subj-1')
  assert.equal(scheduledCase.emitted[0].payload.location, 'Room 305')
  assert.equal(scheduledCase.emitted[0].payload.scheduledAt, new Date(2026, 10, 13, 11, 0).toISOString())

  // 3. Edit mode preserves untouched exact dueAt ISO timestamp and clears null fields when emptied
  const originalDueAt = '2026-11-16T09:15:00.000Z'
  const editableTask = {
    id: 'task-edit-1',
    title: 'Draft essay',
    status: 'scheduled',
    subjectId: 'subj-1',
    location: 'Library',
    dueAt: originalDueAt,
    scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
    durationMinutes: 60,
  }
  const editCase = await setupPopover(t, {
    mode: 'edit',
    task: editableTask,
    subjects: [{ id: 'subj-1', name: 'Math' }],
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(editCase.vm.isScheduleLocked.value, false)
  editCase.vm.form.title = 'Draft essay v2'
  editCase.vm.handleSubmit()
  assert.equal(editCase.emitted[0].payload.dueAt, originalDueAt)
  assert.equal(editCase.emitted[0].payload.scheduleChanged, false)

  editCase.vm.form.subjectId = ''
  editCase.vm.form.location = '   '
  editCase.vm.form.dueDate = ''
  editCase.vm.handleSubmit()
  assert.equal(editCase.emitted[1].payload.subjectId, null)
  assert.equal(editCase.emitted[1].payload.location, null)
  assert.equal(editCase.emitted[1].payload.dueAt, null)

  // 4. Completed tasks lock schedule fields while still allowing title updates
  const completedTask = {
    id: 'task-done-1',
    title: 'Submitted homework',
    status: 'completed',
    scheduledAt: new Date(2026, 10, 13, 8, 0).toISOString(),
    durationMinutes: 45,
  }
  const lockedCase = await setupPopover(t, {
    mode: 'edit',
    task: completedTask,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(lockedCase.vm.isScheduleLocked.value, true)
  lockedCase.vm.form.title = 'Submitted homework (reviewed)'
  lockedCase.vm.handleSubmit()
  assert.equal(lockedCase.emitted[0].payload.scheduleChanged, false)
  assert.equal(lockedCase.emitted[0].payload.scheduledAt, completedTask.scheduledAt)
  assert.equal(lockedCase.emitted[0].payload.durationMinutes, 45)

  // 5. Naturally elapsed active tasks lock schedule fields too while keeping original timestamps
  const endedActiveTask = {
    id: 'task-ended-1',
    title: 'Morning Training',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 8, 0).toISOString(),
    durationMinutes: 45,
  }
  const endedLockedCase = await setupPopover(t, {
    mode: 'edit',
    task: endedActiveTask,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(endedLockedCase.vm.isPastEnded.value, true)
  assert.equal(endedLockedCase.vm.isScheduleLocked.value, true)
  endedLockedCase.vm.form.title = 'Morning Training (summary)'
  endedLockedCase.vm.handleSubmit()
  assert.equal(endedLockedCase.emitted[0].payload.scheduleChanged, false)
  assert.equal(endedLockedCase.emitted[0].payload.scheduledAt, endedActiveTask.scheduledAt)
  assert.equal(endedLockedCase.emitted[0].payload.durationMinutes, 45)
})

test('TimelineEventPopover supports unscheduled duration customization, validation, edit persistence, and schedule toggle sync', async (t) => {
  assert.match(timelineEventPopover, /<form class="popover-form" novalidate @submit\.prevent="handleSubmit">/)
  assert.doesNotMatch(timelineEventPopover, /放入待办池/)
  assert.match(timelineEventPopover, /class="mode-tabs"/)
  assert.match(timelineEventPopover, /class="duration-number-input"/)
  assert.match(timelineEventPopover, /step="1"[\s\S]*?class="duration-number-input"/)

  // 1. Custom unscheduled duration emits on create (including non-multiple-of-5) and rejects invalid values
  const createCase = await setupPopover(t, {
    mode: 'create',
    defaultScheduled: false,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(createCase.vm.form.durationMinutes, 30)
  createCase.vm.form.title = 'Practice problems'

  for (const invalid of [0, -5, 481, 25.5, Number.NaN]) {
    createCase.vm.form.durationMinutes = invalid
    createCase.vm.handleSubmit()
    assert.equal(createCase.emitted.length, 0)
    assert.ok(createCase.vm.validationError.value.length > 0)
  }

  createCase.vm.form.durationMinutes = 17
  createCase.vm.handleSubmit()
  assert.equal(createCase.emitted.length, 1)
  assert.equal(createCase.emitted[0].payload.scheduledAt, null)
  assert.equal(createCase.emitted[0].payload.durationMinutes, 17)
  assert.equal(createCase.emitted[0].payload.scheduleChanged, true)

  createCase.vm.form.durationMinutes = 45
  createCase.vm.handleSubmit()
  assert.equal(createCase.emitted.length, 2)
  assert.equal(createCase.emitted[1].payload.scheduledAt, null)
  assert.equal(createCase.emitted[1].payload.durationMinutes, 45)
  assert.equal(createCase.emitted[1].payload.scheduleChanged, true)

  // 2. Editing an unscheduled task preserves durationMinutes until modified
  const unscheduledEditTask = {
    id: 'todo-dur-1',
    title: 'Read paper',
    status: 'pending',
    durationMinutes: 45,
  }
  const editCase = await setupPopover(t, {
    mode: 'edit',
    task: unscheduledEditTask,
    defaultScheduled: false,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(editCase.vm.form.durationMinutes, 45)
  editCase.vm.form.title = 'Read paper (notes)'
  editCase.vm.handleSubmit()
  assert.equal(editCase.emitted[0].payload.scheduleChanged, false)
  assert.equal(editCase.emitted[0].payload.durationMinutes, 45)

  editCase.vm.form.durationMinutes = 90
  editCase.vm.handleSubmit()
  assert.equal(editCase.emitted[1].payload.scheduleChanged, true)
  assert.equal(editCase.emitted[1].payload.scheduledAt, null)
  assert.equal(editCase.emitted[1].payload.durationMinutes, 90)

  // 3. Toggling between scheduled and unscheduled syncs duration without hydration clobbering
  const toggleCase = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'sched-toggle-1',
      title: 'Deep work',
      status: 'scheduled',
      scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
      durationMinutes: 90,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(toggleCase.vm.form.startTime, '14:00')
  assert.equal(toggleCase.vm.form.endTime, '15:30')
  toggleCase.vm.form.isScheduled = false
  assert.equal(toggleCase.vm.form.durationMinutes, 90)

  toggleCase.vm.form.durationMinutes = 25
  toggleCase.vm.form.isScheduled = true
  assert.equal(toggleCase.vm.form.endTime, '14:25')
})

test('Timeline pointer move, resize-bottom, resize-top, create, and pool unschedule dismiss open popovers and route confirms', async (t) => {
  const scheduleCalls = []
  const updateCalls = []
  const unscheduleCalls = []
  const deleteCalls = []

  const scheduledAtFri = new Date(2026, 10, 13, 14, 0).toISOString()
  const activeTask = {
    id: 'active-1',
    title: 'Pointer Task',
    status: 'scheduled',
    scheduledAt: scheduledAtFri,
    durationMinutes: 60,
  }

  const currentNow = ref(new Date(2026, 10, 13, 12, 0))
  const { page, notifications, mockWindow } = await setupTimeline(t, {
    currentNow,
    allTasks: ref([activeTask]),
    scheduleTask: async (taskId, scheduledAt, durationMinutes) => {
      scheduleCalls.push({ taskId, scheduledAt, durationMinutes })
    },
    updateTaskDetails: async (taskId, details) => {
      updateCalls.push({ taskId, details })
    },
    unscheduleTask: async (taskId) => {
      unscheduleCalls.push(taskId)
    },
    deleteTask: async (taskId) => {
      deleteCalls.push(taskId)
    },
  })

  page.columnsContainerRef.value = {
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 700, height: 1440 }),
  }
  page.pendingPoolRef.value = {
    getBoundingClientRect: () => ({ top: 0, left: -280, right: -10, bottom: 500 }),
  }

  assert.ok(page.weekDays.value.length === 7)
  const fridayKey = '2026-11-13'
  const fridayIdx = page.weekDays.value.findIndex((day) => day.dateKey === fridayKey)
  assert.ok(fridayIdx >= 0 && fridayIdx < 6, 'Test anchor 2026-11-13 must leave a following column in weekDays')
  const saturdayKey = page.weekDays.value[fridayIdx + 1].dateKey
  const colCenterX = (idx) => idx * 100 + 50
  const eventItem = {
    id: activeTask.id,
    task: activeTask,
    startMin: 14 * 60,
    endMin: 15 * 60,
    isPast: false,
    isImmutable: false,
  }
  const fakeCardEl = { getBoundingClientRect: () => ({ top: 840, left: 100, right: 200, bottom: 900 }) }

  // 1. Moving card closes open popover once pointer crosses drag threshold and confirms cross-day move
  page.popoverVisible.value = true
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 14 * 60 + 10, currentTarget: fakeCardEl },
    'move',
    eventItem,
    fridayKey,
  )
  assert.equal(page.popoverVisible.value, true)
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx), clientY: 14 * 60 + 12 })
  assert.equal(page.popoverVisible.value, true)

  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx + 1), clientY: 15 * 60 + 10 })
  assert.equal(page.popoverVisible.value, false)
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.operation, 'schedule')
  assert.equal(page.dragConfirm.value.targetScheduledAt, new Date(Number(saturdayKey.slice(0, 4)), Number(saturdayKey.slice(5, 7)) - 1, Number(saturdayKey.slice(8, 10)), 15, 0).toISOString())
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 60)

  await page.handleConfirmScheduleChange()
  assert.equal(page.dragConfirm.value.visible, false)
  assert.equal(scheduleCalls.length, 1)

  // 2. Moving card into past (< currentNow) blocks without confirm modal
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 14 * 60, currentTarget: fakeCardEl },
    'move',
    eventItem,
    fridayKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx), clientY: 9 * 60 })
  assert.equal(page.gridGhost.value?.isBlocked, true)
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, false)
  assert.equal(notifications.at(-1).type, 'warning')

  // 3. resize-bottom closes open popover immediately, preserves exact scheduledAt, and commits via updateTaskDetails
  page.popoverVisible.value = true
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 15 * 60, currentTarget: { closest: () => fakeCardEl } },
    'resize-bottom',
    eventItem,
    fridayKey,
  )
  assert.equal(page.popoverVisible.value, false)
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx), clientY: 15 * 60 + 30 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.operation, 'resize')
  assert.equal(page.dragConfirm.value.targetScheduledAt, scheduledAtFri)
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 90)

  await page.handleConfirmScheduleChange()
  assert.equal(updateCalls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(updateCalls[0])), { taskId: activeTask.id, details: { durationMinutes: 90 } })

  // 4. resize-top shifts start earlier and increases duration via schedule operation
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 14 * 60, currentTarget: { closest: () => fakeCardEl } },
    'resize-top',
    eventItem,
    fridayKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx), clientY: 13 * 60 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.operation, 'schedule')
  assert.equal(page.dragConfirm.value.targetScheduledAt, new Date(2026, 10, 13, 13, 0).toISOString())
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 120)
  page.handleCancelScheduleChange()

  // 5. Dragging card onto pending pool triggers unschedule confirm without calling deleteTask
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 14 * 60, currentTarget: fakeCardEl },
    'move',
    eventItem,
    fridayKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: -120, clientY: 200 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.operation, 'unschedule')
  assert.equal(page.dragConfirm.value.targetScheduledAt, null)
  await page.handleConfirmScheduleChange()
  assert.deepEqual(unscheduleCalls, [activeTask.id])
  assert.equal(deleteCalls.length, 0)

  // 6. Blank grid drag create closes any open popover and opens create popover for dragged slot
  page.popoverVisible.value = true
  page.beginBlankDragCreate({ button: 0, clientX: colCenterX(fridayIdx), clientY: 16 * 60, target: { closest: () => null } }, fridayKey)
  assert.equal(page.popoverVisible.value, false)
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx), clientY: 17 * 60 + 30 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverMode.value, 'create')
  assert.equal(page.popoverPrefillDateKey.value, fridayKey)
  assert.equal(page.popoverPrefillStartMin.value, 16 * 60)
  assert.equal(page.popoverPrefillDurationMin.value, 90)
  page.popoverVisible.value = false

  // 7. Confirm modal re-checks immutability if task's scheduled interval ends before clicking confirm
  page.beginCardPointerAction(
    { button: 0, clientX: colCenterX(fridayIdx), clientY: 14 * 60 + 10, currentTarget: fakeCardEl },
    'move',
    eventItem,
    fridayKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: colCenterX(fridayIdx + 1), clientY: 16 * 60 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)

  currentNow.value = new Date(2026, 10, 13, 15, 5)
  await page.handleConfirmScheduleChange()
  assert.equal(scheduleCalls.length, 1)
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(Boolean(page.dragConfirm.value.errorMessage), true)
  page.handleCancelScheduleChange()
})

test('taskSchedulePlanner provides month grid, single day, date parsing, and date-specific free-slot helpers', async () => {
  const planner = await import('../src/services/taskSchedulePlanner.ts')

  assert.equal(planner.parseDateKeyToLocalDate('2026-02-31'), null)
  assert.equal(planner.parseDateKeyToLocalDate('bad-date'), null)
  const validNov = planner.parseDateKeyToLocalDate('2026-11-28')
  assert.ok(validNov)
  assert.equal(planner.dateKeyFromLocalDate(validNov), '2026-11-28')

  const singleDay = planner.getSingleDayInfo(validNov, new Date(2026, 10, 28, 9, 0))
  assert.equal(singleDay.dateKey, '2026-11-28')
  assert.equal(singleDay.weekdayLabel, '周六')
  assert.equal(singleDay.isToday, true)

  const novCells = planner.getMonthGridCells(validNov, new Date(2026, 10, 28, 9, 0))
  assert.equal(novCells.length, 42)
  assert.equal(novCells[0].dateKey, '2026-10-26')
  assert.equal(novCells[0].isOutsideMonth, true)
  assert.equal(novCells.find((c) => c.dateKey === '2026-11-28')?.isToday, true)

  const now = new Date(2026, 10, 13, 10, 5)
  assert.equal(planner.findFirstFreeSlotOnDate([], '2026-11-12', 30, now), null)
  const futureBusyTask = {
    id: 't1',
    title: 'Morning class',
    scheduledAt: new Date(2026, 10, 14, 9, 0).toISOString(),
    durationMinutes: 60,
    status: 'scheduled',
  }
  const slot = planner.findFirstFreeSlotOnDate([futureBusyTask], '2026-11-14', 30, now)
  assert.ok(slot)
  assert.equal(slot.scheduledAt, new Date(2026, 10, 14, 10, 0).toISOString())
})

test('TimelineMonthView separates readonly showcase clicks from interactive Timeline clicks/drops and sorts chronologically', async (t) => {
  const scope = effectScope()
  t.after(() => scope.stop())
  const { content } = compileScript(parse(timelineMonthView).descriptor, { id: 'timeline-month-view-test' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const modules = {
    vue: { computed, defineComponent, ref, watch },
    '@/i18n': { locale, t },
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
    '@/services/taskViewRules': await import('../src/services/taskViewRules.ts'),
  }
  const exports = {}
  runInNewContext(outputText, { exports, Error, require: (name) => modules[name] ?? {} })
  const component = exports.default

  const tasks = [
    { id: 't-late', title: 'Later', status: 'scheduled', scheduledAt: new Date(2026, 10, 14, 16, 0).toISOString(), durationMinutes: 30 },
    { id: 't-early', title: 'Early', status: 'scheduled', scheduledAt: new Date(2026, 10, 14, 9, 0).toISOString(), durationMinutes: 30 },
  ]

  const readonlyEmits = []
  const readonlyVm = scope.run(() => component.setup({
    anchorDate: new Date(2026, 10, 13, 12, 0),
    selectedDateKey: '2026-11-13',
    currentNow: new Date(2026, 10, 13, 12, 0),
    tasks,
    readonly: true,
    compact: true,
    dragPendingTask: null,
  }, { expose() {}, emit: (event, ...args) => readonlyEmits.push({ event, args }) }))

  assert.deepEqual([...readonlyVm.visibleTasksForDay('2026-11-14')].map((x) => x.id), ['t-early', 't-late'])
  readonlyVm.handleTaskPillClick(tasks[0], { stopPropagation() {} }, '2026-11-14')
  assert.deepEqual(readonlyEmits[0], { event: 'select-day', args: ['2026-11-14'] })

  const interactiveEmits = []
  const interactiveVm = scope.run(() => component.setup({
    anchorDate: new Date(2026, 10, 13, 12, 0),
    selectedDateKey: '2026-11-13',
    currentNow: new Date(2026, 10, 13, 12, 0),
    tasks,
    readonly: false,
    compact: false,
    dragPendingTask: { id: 'p1', title: 'Pending', status: 'pending' },
  }, { expose() {}, emit: (event, ...args) => interactiveEmits.push({ event, args }) }))

  const el = { tag: 'pill' }
  interactiveVm.handleTaskPillClick(tasks[0], { stopPropagation() {}, currentTarget: el }, '2026-11-14')
  interactiveVm.handleCellDblClick('2026-11-15')
  interactiveVm.handleCellDrop({ preventDefault() {} }, '2026-11-15')
  assert.equal(interactiveEmits[0].event, 'select-task')
  assert.equal(interactiveEmits[0].args[0].id, 't-late')
  assert.deepEqual(interactiveEmits[1], { event: 'create-day', args: ['2026-11-15'] })
  assert.deepEqual(interactiveEmits[2], { event: 'drop-pending-day', args: ['2026-11-15'] })
})

test('Timeline supports route query deep linking, day/week/month view switching, and month-view drop/create guards', async (t) => {
  const { page, notifications } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 12, 0),
    routeQuery: { date: '2026-11-28', view: 'day' },
    allTasks: ref([
      { id: 'pending-m', title: 'Month Pending', status: 'pending', durationMinutes: 45 },
      { id: 'busy-m', title: 'Busy Morning', status: 'scheduled', scheduledAt: new Date(2026, 10, 14, 9, 0).toISOString(), durationMinutes: 60 },
    ]),
  })

  assert.equal(page.viewMode.value, 'day')
  assert.equal(page.visibleGridDays.value.length, 1)
  assert.equal(page.visibleGridDays.value[0].dateKey, '2026-11-28')

  page.shiftAnchor(1)
  assert.equal(page.visibleGridDays.value[0].dateKey, '2026-11-29')

  page.setViewMode('month')
  assert.equal(page.viewMode.value, 'month')

  // Double-clicking a past month cell warns and refuses to open create popover
  page.handleMonthCreateDay('2026-11-12')
  assert.equal(page.popoverVisible.value, false)
  assert.equal(notifications.at(-1).type, 'warning')

  // Double-clicking future month cell opens create popover at 09:00
  page.handleMonthCreateDay('2026-11-15')
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverPrefillDateKey.value, '2026-11-15')
  assert.equal(page.popoverPrefillStartMin.value, 9 * 60)

  // Dropping pending task onto future month cell picks first free slot after busy 09:00-10:00
  page.pendingDrag.value = { task: page.allTasks.value[0] }
  page.handleMonthDropPending('2026-11-14')
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.targetScheduledAt, new Date(2026, 10, 14, 10, 0).toISOString())
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 45)
  page.handleCancelScheduleChange()

  // Clicking month cell day drills into Timeline Day view
  page.openTimelineDayView('2026-11-20')
  assert.equal(page.viewMode.value, 'day')
  assert.equal(page.visibleGridDays.value[0].dateKey, '2026-11-20')
})

test('dashboard retains completed unscheduled todos until leaving or switching pages', async (t) => {
  const earlyTodo = {
    id: 'todo-early',
    title: 'Early deadline task',
    status: 'pending',
    dueAt: '2026-11-14T12:00:00Z',
    durationMinutes: 30,
  }
  const lateTodo = {
    id: 'todo-late',
    title: 'Later deadline task',
    status: 'pending',
    dueAt: '2026-11-20T12:00:00Z',
    durationMinutes: 45,
  }
  const failingTodo = {
    id: 'todo-fail',
    title: 'Failing toggle task',
    status: 'pending',
    dueAt: '2026-11-22T12:00:00Z',
    durationMinutes: 60,
  }
  const scheduledTask = {
    id: 'sched-1',
    title: 'Scheduled block',
    status: 'scheduled',
    scheduledAt: '2026-11-14T09:00:00Z',
    durationMinutes: 60,
  }

  let shouldFailNextStatus = false
  let storeRef
  const applyStatusProjection = (taskId, status) => {
    storeRef.allTasks = storeRef.allTasks.map((item) => (
      item.id === taskId ? { ...item, status } : item
    ))
    storeRef.pendingTasks = storeRef.allTasks.filter((item) => !item.deletedAt && !item.scheduledAt && item.status === 'pending')
  }

  const { page, store, authStore, setup, triggerUnmounted } = await setupDashboard(t, {
    allTasks: ref([earlyTodo, lateTodo, failingTodo, scheduledTask]),
    pendingTasks: ref([earlyTodo, lateTodo, failingTodo]),
    updateTaskStatus: async (id, status) => {
      if (shouldFailNextStatus) {
        shouldFailNextStatus = false
        throw new Error('status update failed')
      }
      applyStatusProjection(id, status)
    },
    deleteTask: async (id) => {
      storeRef.allTasks = storeRef.allTasks.map((item) => (
        item.id === id ? { ...item, deletedAt: '2026-11-13T12:00:00Z' } : item
      ))
      storeRef.pendingTasks = storeRef.allTasks.filter((item) => !item.deletedAt && !item.scheduledAt && item.status === 'pending')
    },
  })
  storeRef = store

  // 1. Completing an unscheduled to-do keeps it in filteredPendingTasks at its stable position
  const checkbox1 = { checked: true }
  await page.toggleTaskCompletion(earlyTodo, { currentTarget: checkbox1 })
  assert.deepEqual(
    Array.from(page.filteredPendingTasks.value, (item) => [item.id, item.status]),
    [
      ['todo-early', 'completed'],
      ['todo-late', 'pending'],
      ['todo-fail', 'pending'],
    ],
  )
  assert.equal(checkbox1.checked, true)

  // 2. Unchecking restores it cleanly without dropping from list
  checkbox1.checked = false
  await page.toggleTaskCompletion(earlyTodo, { currentTarget: checkbox1 })
  assert.deepEqual(
    Array.from(page.filteredPendingTasks.value, (item) => [item.id, item.status]),
    [
      ['todo-early', 'pending'],
      ['todo-late', 'pending'],
      ['todo-fail', 'pending'],
    ],
  )
  assert.equal(checkbox1.checked, false)

  // 3. Re-complete, verify failed uncheck keeps item retained, and failed initial completion does not retain
  checkbox1.checked = true
  await page.toggleTaskCompletion(earlyTodo, { currentTarget: checkbox1 })
  shouldFailNextStatus = true
  const undoFailBox = { checked: false }
  await page.toggleTaskCompletion(earlyTodo, { currentTarget: undoFailBox })
  assert.equal(undoFailBox.checked, true)
  assert.equal(page.filteredPendingTasks.value.some((item) => item.id === 'todo-early' && item.status === 'completed'), true)

  shouldFailNextStatus = true
  const failBox = { checked: true }
  await page.toggleTaskCompletion(failingTodo, { currentTarget: failBox })
  assert.equal(failBox.checked, false)
  assert.equal(page.filteredPendingTasks.value.find((item) => item.id === 'todo-fail')?.status, 'pending')

  // 4. Scheduled tasks completed on Dashboard never leak into filteredPendingTasks
  await page.toggleTaskCompletion(scheduledTask, { currentTarget: { checked: true } })
  assert.equal(page.filteredPendingTasks.value.some((item) => item.id === 'sched-1'), false)

  // 5. Deleting a retained completed task removes it immediately
  await page.handleDeleteTask(earlyTodo)
  assert.equal(page.filteredPendingTasks.value.some((item) => item.id === 'todo-early'), false)

  // 6. Switching away / reactivating clears completed tasks from list
  await page.toggleTaskCompletion(lateTodo, { currentTarget: { checked: true } })
  assert.equal(page.filteredPendingTasks.value.some((item) => item.id === 'todo-late' && item.status === 'completed'), true)
  triggerUnmounted()
  assert.equal(page.filteredPendingTasks.value.some((item) => item.id === 'todo-late'), false)

  const remounted = setup(dashboard)
  assert.equal(remounted.filteredPendingTasks.value.some((item) => item.id === 'todo-late'), false)

  // Reset todo-late to pending, complete again, and verify login switch clears retained items
  applyStatusProjection('todo-late', 'pending')
  await remounted.toggleTaskCompletion(lateTodo, { currentTarget: { checked: true } })
  assert.equal(remounted.filteredPendingTasks.value.some((item) => item.id === 'todo-late'), true)
  authStore.loginGeneration = Symbol('auth-next')
  assert.equal(remounted.filteredPendingTasks.value.some((item) => item.id === 'todo-late'), false)
})

async function setupDashboard(testContext, storeOverrides) {
  const taskViewRules = await import('../src/services/taskViewRules.ts')
  const filePreview = await import('../src/utils/filePreview.ts')
  const scope = effectScope()
  testContext.after(() => scope.stop())
  const notifications = []
  const unmountedHandlers = []
  const store = reactive({
    allTasks: ref([]),
    currentNow: new Date('2026-11-13T10:00:00Z'),
    pendingTasks: ref([]),
    ...storeOverrides,
  })
  const authStore = reactive({
    username: 'Student',
    isAuthenticated: true,
    loginGeneration: Symbol('auth'),
    user: { id: 'u1' },
    serverDeviceId: 'd1',
    sessionId: 's1',
  })
  const modules = {
    vue: {
      computed,
      defineComponent,
      nextTick,
      reactive,
      ref,
      watch,
      onMounted() {},
      onUnmounted(fn) { unmountedHandlers.push(fn) },
    },
    'vue-router': { useRouter: () => ({ push: async () => {}, replace: async () => {} }), useRoute: () => ({ path: '/', query: {}, hash: '' }) },
    pinia: { storeToRefs },
    '@/i18n': { locale, t },
    'element-plus': { ElNotification: (notification) => notifications.push(notification), ElMessageBox: { confirm: async () => 'confirm' } },
    '@tabler/icons-vue': {},
    '@/store/useKnowledgeStore': { useKnowledgeStore: () => reactive({ recentBlocks: ref([]), fetchBlocks: async () => [], loadLocalBlocks: async () => [] }) },
    '@/store/useAuthStore': { useAuthStore: () => authStore },
    '@/store/useSubjectStore': { useSubjectStore: () => reactive({ subjects: ref([]), loadSubjects: async () => {} }) },
    '@/store/useTaskStore': { useTaskStore: () => store },
    '@/store/useSourceStore': { useSourceStore: () => reactive({ sources: ref([]), loadSources: async () => [], createFileSource: async () => 'src-1' }) },
    '@/store/useReviewStore': { useReviewStore: () => reactive({ loadSubjectStates: async () => [], loadAllSubjectsDueSummary: async () => ({}) }) },
    '@/store/usePomodoroStore': { usePomodoroStore: () => reactive({ isRunning: ref(false), focusSecondsToday: ref(0), getCurrentElapsedFocusSeconds: () => 0, initialize: async () => {} }) },
    '@/store/useAssetStore': { useAssetStore: () => reactive({ upload: async () => ({ id: 'asset-1', sizeBytes: 100 }) }) },
    '@/services/taskViewRules': taskViewRules,
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
    '@/services/localProjectionEvents': await import('../src/services/localProjectionEvents.ts'),
    '@/services/recentLearningTracker': {
      RECENT_LEARNING_EVENT: 'auralis-recent-learning-updated',
      readRecentLearningEntries: () => [],
      recordRecentFileVisit: () => {},
      resolveContinueLearningItems: () => [],
    },
    '@/utils/filePreview': filePreview,
    '@/composables/useZenTooltip': await import('../src/composables/useZenTooltip.ts'),
    '@/composables/useFileRegistration': await import('../src/composables/useFileRegistration.ts'),
    '@/utils/statsMetrics': await import('../src/utils/statsMetrics.ts'),
    '@/utils/subjectIcon': { getSubjectIconComponent: () => ({}) },
    '@/components/timeline/TimelineMonthView.vue': {},
    '@/components/timeline/TimelineEventPopover.vue': {},
    '@/components/knowledge/KnowledgeBlockViewDialog.vue': {},
    '@/components/asset/FileRegisterDialog.vue': {},
  }
  const setup = (source, props = {}, emit = assert.fail) => scope.run(() => {
    const { content } = compileScript(parse(source).descriptor, { id: 'dashboard-task-test' })
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const localModuleCache = new Map()
    const sandboxBase = {
      Error,
      console: { error() {}, warn() {} },
      window: { addEventListener() {}, removeEventListener() {}, innerWidth: 1280 },
    }
    const loadLocalModule = (baseDir, specifier) => {
      const candidate = resolve(baseDir, specifier)
      const filePath = candidate.endsWith('.ts') ? candidate : `${candidate}.ts`
      if (localModuleCache.has(filePath)) return localModuleCache.get(filePath)
      const modSource = readFileSync(filePath, 'utf8')
      const transpiled = ts.transpileModule(modSource, {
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
    return exports.default.setup(props, { expose() {}, emit })
  })
  return {
    page: setup(dashboard),
    store,
    authStore,
    notifications,
    setup,
    triggerUnmounted: () => unmountedHandlers.forEach((fn) => fn()),
  }
}

test('TimelineEventPopover mode tabs, duration slider track, subject menu, and null dueDate clearing behave cleanly', async (t) => {
  assert.doesNotMatch(timelineEventPopover, /duration-preset-chip|duration-stepper|radius-full|9999px|type="time"/)

  const popover = await setupPopover(t, {
    mode: 'create',
    defaultScheduled: true,
    subjects: [{ id: 'subj-math', name: '高等数学' }],
    currentNow: new Date(2026, 10, 13, 10, 0),
  })

  assert.equal(popover.vm.form.isScheduled, true)
  popover.vm.setScheduleMode(false)
  assert.equal(popover.vm.form.isScheduled, false)

  popover.vm.selectDurationStop(0)
  assert.equal(popover.vm.form.durationMinutes, 15)
  assert.equal(popover.vm.resolveDurationTrackIndex(15), 0)
  popover.vm.selectDurationStop(4)
  assert.equal(popover.vm.form.durationMinutes, 90)
  popover.vm.selectDurationStop(6)
  assert.equal(popover.vm.form.durationMinutes, 180)
  assert.equal(popover.vm.resolveDurationTrackIndex(300), 6)

  const interpolated = popover.vm.resolveDurationTrackIndex(40)
  assert.ok(interpolated > 1 && interpolated < 2, `Expected 40m track index between 1 and 2, got ${interpolated}`)

  popover.vm.form.durationMinutes = 30
  popover.vm.handleDurationTrackKeyDown({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(popover.vm.form.durationMinutes, 45)
  popover.vm.handleDurationTrackKeyDown({ key: 'ArrowLeft', preventDefault() {} })
  assert.equal(popover.vm.form.durationMinutes, 30)
  popover.vm.handleDurationTrackKeyDown({ key: 'End', preventDefault() {} })
  assert.equal(popover.vm.form.durationMinutes, 180)
  popover.vm.handleDurationTrackKeyDown({ key: 'Home', preventDefault() {} })
  assert.equal(popover.vm.form.durationMinutes, 15)

  popover.vm.subjectMenuOpen.value = true
  popover.vm.selectSubject('subj-math')
  assert.equal(popover.vm.form.subjectId, 'subj-math')
  assert.equal(popover.vm.subjectMenuOpen.value, false)

  popover.vm.setScheduleMode(true)
  assert.equal(popover.vm.form.isScheduled, true)

  const editClearedDue = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'todo-clear-due',
      title: 'Review formulas',
      status: 'pending',
      durationMinutes: 30,
      dueAt: '2026-11-18T15:59:59.999Z',
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  editClearedDue.vm.form.dueDate = null
  editClearedDue.vm.handleSubmit()
  assert.equal(editClearedDue.emitted.length, 1)
  assert.equal(editClearedDue.emitted[0].payload.dueAt, null)

  const lockedCompleted = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'completed-lock-1',
      title: 'Done event',
      status: 'completed',
      scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
      durationMinutes: 60,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  lockedCompleted.vm.setScheduleMode(false)
  assert.equal(lockedCompleted.vm.form.isScheduled, true)
})

test('Timeline popover integration sets defaultScheduled, placement, and blocks duplicate/completed actions', async (t) => {
  let resolveToggle
  const toggleCalls = []
  const scheduledTask = {
    id: 'sched-1',
    title: 'Active Slot',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 14, 0).toISOString(),
    durationMinutes: 60,
  }
  const completedTask = {
    id: 'done-1',
    title: 'Finished Task',
    status: 'completed',
  }
  const pendingTask = {
    id: 'todo-1',
    title: 'Todo Item',
    status: 'pending',
  }

  const { page } = await setupTimeline(t, {
    currentNow: ref(new Date(2026, 10, 13, 10, 0)),
    allTasks: ref([scheduledTask, completedTask, pendingTask]),
    pendingTasks: ref([pendingTask]),
    updateTaskStatus: (taskId, status) => new Promise((resolve) => {
      toggleCalls.push({ taskId, status })
      resolveToggle = resolve
    }),
  })

  page.openCreatePopover({
    anchorEl: { getBoundingClientRect: () => ({ top: 40, left: 1000, right: 1080, bottom: 72 }) },
    placement: 'left',
  })
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverDefaultScheduled.value, true)
  assert.equal(page.popoverAnchor.value.placement, 'left')

  page.openEditPopover(pendingTask)
  assert.equal(page.popoverDefaultScheduled.value, false)

  page.openEditPopover(scheduledTask)
  assert.equal(page.popoverDefaultScheduled.value, true)

  // Completed/cancelled tasks cannot trigger handleStartPomodoro
  page.popoverVisible.value = true
  page.handleStartPomodoro(completedTask)
  assert.equal(page.popoverVisible.value, true)

  // In-flight handleToggleComplete blocks duplicate clicks until settled
  const firstToggle = page.handleToggleComplete(scheduledTask)
  const secondToggle = page.handleToggleComplete(scheduledTask)
  assert.equal(toggleCalls.length, 1)
  assert.equal(page.isPopoverBusy.value, true)
  resolveToggle()
  await Promise.all([firstToggle, secondToggle])
  assert.equal(page.togglingTaskIds.value.size, 0)
  assert.equal(page.isPopoverBusy.value, false)
  assert.equal(page.popoverVisible.value, false)
})

test('TimelineEventPopover locks saving/completed states, rejects empty duration cleanly, and handles DOM outside-click & Escape', async (t) => {
  // 1. saving: true blocks submit, close, delete, mode switches, and slider changes
  const savingCase = await setupPopover(t, {
    mode: 'edit',
    saving: true,
    task: {
      id: 'saving-todo-1',
      title: 'Unsaved task draft',
      status: 'pending',
      durationMinutes: 30,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  savingCase.vm.handleSubmit()
  savingCase.vm.handleDeleteClick()
  savingCase.vm.setScheduleMode(true)
  savingCase.vm.selectDurationStop(5)
  savingCase.vm.closePopover()
  assert.equal(savingCase.emitted.length, 0)
  assert.equal(savingCase.vm.confirmingDelete.value, false)
  assert.equal(savingCase.vm.form.isScheduled, false)
  assert.equal(savingCase.vm.form.durationMinutes, 30)

  // 2. Completed unscheduled task locks slider/input and keeps scheduleChanged false
  const completedTodo = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'done-todo-1',
      title: 'Done reading',
      status: 'completed',
      durationMinutes: 45,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  completedTodo.vm.selectDurationStop(0)
  completedTodo.vm.handleDurationTrackKeyDown({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(completedTodo.vm.form.durationMinutes, 45)
  completedTodo.vm.form.title = 'Done reading (updated)'
  completedTodo.vm.handleSubmit()
  assert.equal(completedTodo.emitted.length, 1)
  assert.equal(completedTodo.emitted[0].payload.scheduleChanged, false)
  assert.equal(completedTodo.emitted[0].payload.durationMinutes, 45)

  // 3. Locked midnight/23:59 scheduled tasks still save metadata edits without failing time-range validation
  const midnightScheduledAt = new Date(2026, 10, 12, 23, 30).toISOString()
  const completedMidnight = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'done-midnight-1',
      title: 'Late review',
      status: 'completed',
      scheduledAt: midnightScheduledAt,
      durationMinutes: 60,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  completedMidnight.vm.form.title = 'Late review (edited)'
  completedMidnight.vm.handleSubmit()
  assert.equal(completedMidnight.emitted.length, 1)
  assert.equal(completedMidnight.emitted[0].payload.scheduleChanged, false)
  assert.equal(completedMidnight.emitted[0].payload.scheduledAt, midnightScheduledAt)
  assert.equal(completedMidnight.emitted[0].payload.durationMinutes, 60)

  const lateMinuteScheduledAt = new Date(2026, 10, 12, 23, 59).toISOString()
  const completed2359 = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'done-2359-1',
      title: '23:59 slot',
      status: 'completed',
      scheduledAt: lateMinuteScheduledAt,
      durationMinutes: 30,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  completed2359.vm.form.title = '23:59 slot (note)'
  completed2359.vm.handleSubmit()
  assert.equal(completed2359.emitted.length, 1)
  assert.equal(completed2359.emitted[0].payload.scheduledAt, lateMinuteScheduledAt)
  assert.equal(completed2359.emitted[0].payload.durationMinutes, 30)

  // 4. Empty string duration input falls back cleanly to 30m when toggled to scheduled and rejects invalid unscheduled submit
  const emptyDur = await setupPopover(t, {
    mode: 'create',
    defaultScheduled: false,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  emptyDur.vm.form.title = 'Draft task'
  emptyDur.vm.form.durationMinutes = ''
  emptyDur.vm.handleSubmit()
  assert.equal(emptyDur.emitted.length, 0)
  assert.ok(emptyDur.vm.validationError.value.length > 0)
  emptyDur.vm.form.startTime = '14:00'
  emptyDur.vm.form.isScheduled = true
  assert.equal(emptyDur.vm.form.endTime, '14:30')

  // 5. DOM outside-click, date-popper exclusion, subject menu dismissal, and Escape ordering
  const docListeners = {}
  const winListeners = {}
  class MockElement {
    constructor(opts = {}) {
      this.popperMatch = Boolean(opts.popperMatch)
      this.children = new Set(opts.children ?? [])
    }
    closest(selector) {
      return selector === '.timeline-popover-date-popper' && this.popperMatch ? this : null
    }
    contains(target) {
      return this === target || this.children.has(target)
    }
  }
  const subjectOptionEl = new MockElement()
  const insideOtherEl = new MockElement()
  const datePopperEl = new MockElement({ popperMatch: true })
  const teleportedMenuItemEl = new MockElement()
  const outsideEl = new MockElement()
  const domCase = await setupPopover(t, {
    mode: 'create',
    currentNow: new Date(2026, 10, 13, 10, 0),
  }, {
    dom: {
      Element: MockElement,
      document: {
        addEventListener: (name, fn) => { docListeners[name] = fn },
        removeEventListener: (name) => { delete docListeners[name] },
      },
      window: {
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener: (name, fn) => { winListeners[name] = fn },
        removeEventListener: (name) => { delete winListeners[name] },
      },
    },
  })
  const subjectBox = new MockElement({ children: [subjectOptionEl] })
  const subjectMenuBox = new MockElement({ children: [teleportedMenuItemEl] })
  const timePanelOptionEl = new MockElement()
  const timePanelBox = new MockElement({ children: [timePanelOptionEl] })
  const startFieldEl = new MockElement()
  const endFieldEl = new MockElement()
  const popoverBox = new MockElement({ children: [subjectBox, startFieldEl, endFieldEl, insideOtherEl] })
  domCase.vm.subjectSelectRef.value = subjectBox
  domCase.vm.subjectMenuRef.value = subjectMenuBox
  domCase.vm.startTimeFieldRef.value = startFieldEl
  domCase.vm.endTimeFieldRef.value = endFieldEl
  domCase.vm.timePanelRef.value = timePanelBox
  domCase.vm.popoverRef.value = popoverBox

  // Teleported subject menu computes downward coordinates when spaceBelow is sufficient and flips upward near bottom
  domCase.vm.subjectTriggerRef.value = {
    getBoundingClientRect: () => ({ top: 280, bottom: 316, left: 420, right: 590, width: 170, height: 36 }),
  }
  domCase.vm.toggleSubjectMenu()
  assert.equal(domCase.vm.subjectMenuOpen.value, true)
  assert.equal(domCase.vm.subjectMenuStyle.value.position, 'fixed')
  assert.equal(domCase.vm.subjectMenuStyle.value.top, '321px')
  assert.equal(domCase.vm.subjectMenuStyle.value.width, '170px')

  // Clicking an option inside the teleported subject menu keeps both menu and popover open during mousedown
  docListeners.mousedown({ target: teleportedMenuItemEl })
  assert.equal(domCase.emitted.length, 0)
  assert.equal(domCase.vm.subjectMenuOpen.value, true)

  // Scrolling the popover closes open subject menu cleanly
  domCase.vm.handlePopoverScroll()
  assert.equal(domCase.vm.subjectMenuOpen.value, false)

  // Opening near bottom of viewport flips subject menu upward using `bottom`
  domCase.vm.subjectTriggerRef.value = {
    getBoundingClientRect: () => ({ top: 720, bottom: 756, left: 420, right: 590, width: 170, height: 36 }),
  }
  domCase.vm.toggleSubjectMenu()
  assert.equal(domCase.vm.subjectMenuOpen.value, true)
  assert.equal(domCase.vm.subjectMenuStyle.value.bottom, '85px')
  assert.equal(domCase.vm.subjectMenuStyle.value.top, undefined)
  domCase.vm.subjectMenuOpen.value = false

  domCase.vm.subjectMenuOpen.value = true
  docListeners.mousedown({ target: datePopperEl })
  assert.equal(domCase.emitted.length, 0)
  assert.equal(domCase.vm.subjectMenuOpen.value, true)

  docListeners.mousedown({ target: insideOtherEl })
  assert.equal(domCase.vm.subjectMenuOpen.value, false)
  assert.equal(domCase.emitted.length, 0)

  domCase.vm.subjectMenuOpen.value = true
  winListeners.keydown({ key: 'Escape' })
  assert.equal(domCase.vm.subjectMenuOpen.value, false)
  assert.equal(domCase.emitted.length, 0)

  winListeners.keydown({ key: 'Escape' })
  assert.deepEqual(domCase.emitted.at(-1), { event: 'update:modelValue', payload: false })

  domCase.props.saving = true
  docListeners.mousedown({ target: outsideEl })
  assert.equal(domCase.emitted.length, 1)

  domCase.props.saving = false
  docListeners.mousedown({ target: outsideEl })
  assert.equal(domCase.emitted.length, 2)

  // 6. Slider pointer drag updates duration on mousemove and cleans up on mouseup/blur
  domCase.vm.sliderTrackRef.value = {
    getBoundingClientRect: () => ({ left: 100, width: 280 }),
  }
  domCase.vm.handleDurationTrackMouseDown({ button: 0, clientX: 280 })
  assert.equal(domCase.vm.isDraggingDuration.value, true)
  assert.ok(winListeners.mousemove && winListeners.mouseup && winListeners.blur)
  winListeners.mousemove({ clientX: 375 })
  assert.equal(domCase.vm.form.durationMinutes, 180)
  winListeners.mouseup()
  assert.equal(domCase.vm.isDraggingDuration.value, false)
  assert.equal(domCase.vm.dragThumbLeftPx.value, null)
  assert.equal(winListeners.mousemove, undefined)

  domCase.vm.handleDurationTrackMouseDown({ button: 0, clientX: 110 })
  assert.equal(domCase.vm.isDraggingDuration.value, true)
  assert.equal(domCase.vm.form.durationMinutes, 15)
  winListeners.blur()
  assert.equal(domCase.vm.isDraggingDuration.value, false)
  assert.equal(winListeners.mouseup, undefined)

  // 7. Zen time picker opens teleported 2-column panel, preserves dynamic 59m, normalizes HH:mm, and enforces mutual exclusion/locks
  domCase.vm.startTimeFieldRef.value = {
    getBoundingClientRect: () => ({ top: 210, bottom: 246, left: 420, right: 580, width: 160, height: 36 }),
    contains: (target) => startFieldEl.contains(target),
  }
  domCase.vm.endTimeFieldRef.value = {
    getBoundingClientRect: () => ({ top: 730, bottom: 766, left: 600, right: 760, width: 160, height: 36 }),
    contains: (target) => endFieldEl.contains(target),
  }

  domCase.vm.subjectMenuOpen.value = true
  domCase.vm.openTimePicker('start')
  assert.equal(domCase.vm.activeTimePicker.value, 'start')
  assert.equal(domCase.vm.subjectMenuOpen.value, false)
  assert.equal(domCase.vm.timePanelStyle.value.position, 'fixed')
  assert.equal(domCase.vm.timePanelStyle.value.top, '251px')

  domCase.vm.selectTimePart('hour', '15')
  domCase.vm.selectTimePart('minute', '45')
  assert.equal(domCase.vm.form.startTime, '15:45')

  domCase.vm.form.endTime = '23:59'
  domCase.vm.openTimePicker('end')
  assert.equal(domCase.vm.timePanelStyle.value.bottom, '75px')
  assert.equal(domCase.vm.activeMinuteOptions.value.at(-1), '59')

  docListeners.mousedown({ target: timePanelOptionEl })
  assert.equal(domCase.vm.activeTimePicker.value, 'end')

  docListeners.mousedown({ target: insideOtherEl })
  assert.equal(domCase.vm.activeTimePicker.value, null)

  domCase.vm.openTimePicker('start')
  winListeners.keydown({ key: 'Escape' })
  assert.equal(domCase.vm.activeTimePicker.value, null)

  domCase.vm.openTimePicker('start')
  domCase.vm.handlePopoverScroll()
  assert.equal(domCase.vm.activeTimePicker.value, null)

  domCase.vm.form.startTime = '9:30'
  domCase.vm.normalizeTimeField('start')
  assert.equal(domCase.vm.form.startTime, '09:30')

  domCase.props.saving = true
  domCase.vm.openTimePicker('start')
  assert.equal(domCase.vm.activeTimePicker.value, null)
  domCase.props.saving = false
})

test('Timeline loginGeneration resets transient state, discards stale completions across save/toggle/unschedule/delete/quickAdd/confirm, and dedupes deletes', async (t) => {
  let resolveSave
  let resolveQuickAdd
  let resolveConfirm
  let resolveToggle
  let resolveUnschedule
  let resolveDelete
  const deleteCalls = []
  const task = {
    id: 'fence-1',
    title: 'Stale test task',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
    durationMinutes: 60,
  }
  const pendingTask = {
    id: 'fence-pending-1',
    title: 'Stale confirm task',
    status: 'pending',
    durationMinutes: 60,
  }

  const { page, authStore, notifications } = await setupTimeline(t, {
    currentNow: ref(new Date(2026, 10, 13, 10, 0)),
    allTasks: ref([task, pendingTask]),
    pendingTasks: ref([pendingTask]),
    addTask: (payload) => new Promise((resolve) => {
      if (payload.title === 'Quick old') resolveQuickAdd = resolve
      else resolveSave = resolve
    }),
    scheduleTask: () => new Promise((resolve) => { resolveConfirm = resolve }),
    updateTaskStatus: () => new Promise((resolve) => { resolveToggle = resolve }),
    unscheduleTask: () => new Promise((resolve) => { resolveUnschedule = resolve }),
    deleteTask: (id) => new Promise((resolve) => {
      deleteCalls.push(id)
      resolveDelete = resolve
    }),
  })

  // 1. Popover save resets synchronously on loginGeneration change and stale settle must NOT close new session popover
  page.popoverTask.value = task
  page.popoverVisible.value = true
  const savePromise = page.handleSavePopover({
    mode: 'create',
    title: 'New session task',
    description: '',
    subjectId: null,
    location: null,
    scheduledAt: null,
    durationMinutes: 30,
    dueAt: null,
    scheduleChanged: true,
  })
  authStore.loginGeneration += 1
  assert.equal(page.popoverVisible.value, false)
  assert.equal(page.isSavingPopover.value, false)
  page.popoverVisible.value = true
  resolveSave()
  await savePromise
  assert.equal(page.popoverVisible.value, true, 'stale save completion must not close newly opened session popover')
  assert.equal(notifications.length, 0)

  // 2. Quick-add fences stale completion against loginGeneration switch
  page.quickAddTitle.value = 'Quick old'
  const quickPromise = page.handleQuickAdd()
  authStore.loginGeneration += 1
  assert.equal(page.isQuickAdding.value, false)
  assert.equal(page.quickAddTitle.value, '')
  page.quickAddTitle.value = 'Quick new session'
  resolveQuickAdd()
  await quickPromise
  assert.equal(page.quickAddTitle.value, 'Quick new session', 'stale quick-add completion must not wipe new session draft')

  // 3. Drag confirm modal resets synchronously on loginGeneration switch and ignores stale confirm
  page.dragConfirm.value.visible = true
  page.dragConfirm.value.task = pendingTask
  page.dragConfirm.value.operation = 'schedule'
  page.dragConfirm.value.targetScheduledAt = new Date(2026, 10, 14, 11, 0).toISOString()
  page.dragConfirm.value.targetDurationMinutes = 60
  const confirmPromise = page.handleConfirmScheduleChange()
  authStore.loginGeneration += 1
  assert.equal(page.dragConfirm.value.visible, false)
  assert.equal(page.dragConfirm.value.saving, false)
  page.dragConfirm.value.visible = true
  resolveConfirm()
  await confirmPromise
  assert.equal(page.dragConfirm.value.visible, true)
  page.dragConfirm.value.visible = false

  // 4. Toggle / unschedule / delete fence against loginGeneration and dedupe deletes
  page.popoverVisible.value = true
  const togglePromise = page.handleToggleComplete(task)
  authStore.loginGeneration += 1
  assert.equal(page.popoverVisible.value, false)
  page.popoverVisible.value = true
  resolveToggle()
  await togglePromise
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.togglingTaskIds.value.size, 0)

  const unschedulePromise = page.handleUnscheduleTask(task)
  authStore.loginGeneration += 1
  page.popoverVisible.value = true
  resolveUnschedule()
  await unschedulePromise
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.unschedulingTaskIds.value.size, 0)

  const delFirst = page.handleDeleteTask(task)
  const delDup = page.handleDeleteTask(task)
  assert.equal(deleteCalls.length, 1)
  authStore.loginGeneration += 1
  page.popoverVisible.value = true
  resolveDelete()
  await Promise.all([delFirst, delDup])
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.deletingTaskIds.value.size, 0)
})

test('T-L2 & T-H1 & T-M3 & T-H3: planner formatting/DST slots and popover 24:00, duration validation, live clock, and instant preservation', async (t) => {
  const planner = await import('../src/services/taskSchedulePlanner.ts')

  // T-L2: formatDateTimeRangeSummary formats midnight as 24:00, multi-day end dates explicitly, and localizes weekday labels
  const lateThirty = new Date(2026, 10, 14, 23, 30)
  assert.equal(planner.formatDateTimeRangeSummary(lateThirty.toISOString(), 30, 'zh-CN'), '11/14 (周六) 23:30–24:00')
  assert.equal(planner.formatDateTimeRangeSummary(lateThirty.toISOString(), 30, 'en'), '11/14 (Sat) 23:30–24:00')
  assert.equal(planner.formatDateTimeRangeSummary(lateThirty.toISOString(), 90, 'ja'), '11/14 (土) 23:30–11/15 01:00')

  // T-L2: unscheduled task in edit mode searches next free slot with its own durationMinutes (e.g. 90m)
  const busyMorning = {
    id: 'busy-90',
    title: 'Morning block',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 10, 30).toISOString(),
    durationMinutes: 30,
  }
  const unscheduledLongEdit = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'todo-90',
      title: 'Long reading',
      status: 'pending',
      durationMinutes: 90,
    },
    allTasks: [busyMorning],
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  // 10:15-11:45 overlaps 10:30-11:00, so a 90m task must land at 11:00 (not 10:15 via hardcoded 30m!)
  assert.equal(unscheduledLongEdit.vm.form.startTime, '11:00')
  assert.equal(unscheduledLongEdit.vm.form.endTime, '12:30')

  // T-H1: extending an in-progress server task preserves non-.000Z scheduledAt verbatim
  const runningBase = new Date(2026, 10, 13, 9, 30)
  const runningServerIso = runningBase.toISOString().replace('.000Z', 'Z')
  const runningEdit = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'running-1',
      title: 'Live session',
      status: 'learning',
      scheduledAt: runningServerIso,
      durationMinutes: 60,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  runningEdit.vm.form.endTime = '11:30'
  runningEdit.vm.handleSubmit()
  assert.equal(runningEdit.emitted.length, 1)
  assert.equal(runningEdit.emitted[0].payload.scheduleChanged, true)
  assert.equal(runningEdit.emitted[0].payload.scheduledAt, runningServerIso)
  assert.equal(runningEdit.emitted[0].payload.durationMinutes, 120)

  // T-M3: shortening an in-progress task's endTime into the past is rejected
  runningEdit.vm.form.endTime = '09:45'
  runningEdit.vm.handleSubmit()
  assert.equal(runningEdit.emitted.length, 1)
  assert.ok(runningEdit.vm.validationError.value.includes('结束时间'))

  // T-M3: late-night 23:00-24:00 & 23:30-24:00 preserve exact 60m/30m, 9:30 normalizes on submit, out-of-range duration rejects
  const lateSlot = await setupPopover(t, {
    mode: 'create',
    prefillDateKey: '2026-11-14',
    prefillStartMinutes: 23 * 60 + 30,
    prefillDurationMinutes: 30,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(lateSlot.vm.form.startTime, '23:30')
  assert.equal(lateSlot.vm.form.endTime, '24:00')
  assert.equal(lateSlot.vm.scheduledDurationMinutes.value, 30)
  lateSlot.vm.openTimePicker('end')
  assert.deepEqual([...lateSlot.vm.activeMinuteOptions.value], ['00'])
  assert.ok(lateSlot.vm.activeHourOptions.value.includes('24'))
  lateSlot.vm.form.title = 'Night wind-down'
  lateSlot.vm.handleSubmit()
  assert.equal(lateSlot.emitted.length, 1)
  assert.equal(lateSlot.emitted[0].payload.durationMinutes, 30)

  const submitNorm = await setupPopover(t, {
    mode: 'create',
    prefillDateKey: '2026-11-14',
    prefillStartMinutes: 9 * 60,
    prefillDurationMinutes: 60,
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  submitNorm.vm.form.title = 'Validation test'
  submitNorm.vm.form.startTime = '9:30'
  submitNorm.vm.form.endTime = '9:33'
  submitNorm.vm.handleSubmit()
  assert.equal(submitNorm.vm.form.startTime, '09:30')
  assert.equal(submitNorm.vm.form.endTime, '09:33')
  assert.equal(submitNorm.emitted.length, 0, '3m scheduled duration must be rejected instead of silently clamped')
  assert.ok(submitNorm.vm.validationError.value.includes('5'))

  submitNorm.vm.form.endTime = '18:00'
  submitNorm.vm.handleSubmit()
  assert.equal(submitNorm.emitted.length, 0, '510m scheduled duration must be rejected instead of silently truncated to 480m')
  assert.ok(submitNorm.vm.validationError.value.includes('480'))

  submitNorm.vm.form.endTime = '10:45'
  submitNorm.vm.handleSubmit()
  assert.equal(submitNorm.emitted.length, 1)
  assert.equal(submitNorm.emitted[0].payload.durationMinutes, 75)

  // T-H3: wall clock advancing while popover stays open rejects slots that became past
  const RealDate = Date
  let nowOffsetMs = 0
  class FakeClockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(RealDate.now() + nowOffsetMs)
        return
      }
      super(...args)
    }
    static now() {
      return RealDate.now() + nowOffsetMs
    }
  }
  const clockLag = await setupPopover(t, {
    mode: 'create',
    prefillDateKey: '2026-11-13',
    prefillStartMinutes: 10 * 60 + 5,
    prefillDurationMinutes: 30,
    currentNow: new RealDate(2026, 10, 13, 10, 0),
  }, { dom: { Date: FakeClockDate } })
  clockLag.vm.form.title = 'Edge start'
  nowOffsetMs = 6 * 60_000
  clockLag.vm.handleSubmit()
  assert.equal(clockLag.emitted.length, 0)
  assert.ok(clockLag.vm.validationError.value.includes('过去'))

  // Reviewer IMPORTANT fix: metadata-only edits must remain allowed when schedule is unchanged on cross-midnight active tasks or sub-minute ended tasks
  const crossMidnightStart = new RealDate(2026, 10, 14, 23, 0).toISOString()
  const crossMidnightEdit = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'cross-midnight-active',
      title: 'Overnight study',
      status: 'scheduled',
      scheduledAt: crossMidnightStart,
      durationMinutes: 120,
    },
    currentNow: new RealDate(2026, 10, 15, 0, 15),
  })
  assert.equal(crossMidnightEdit.vm.isScheduleLocked.value, false)
  crossMidnightEdit.vm.form.title = 'Overnight study (updated notes)'
  crossMidnightEdit.vm.form.description = 'Focus notes'
  crossMidnightEdit.vm.handleSubmit()
  assert.equal(crossMidnightEdit.emitted.length, 1)
  assert.equal(crossMidnightEdit.emitted[0].payload.scheduleChanged, false)
  assert.equal(crossMidnightEdit.emitted[0].payload.scheduledAt, crossMidnightStart)
  assert.equal(crossMidnightEdit.emitted[0].payload.durationMinutes, 120)

  let tickOffsetMs = 0
  class TickAdvanceDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(RealDate.now() + tickOffsetMs)
        return
      }
      super(...args)
    }
    static now() {
      return RealDate.now() + tickOffsetMs
    }
  }
  const justEndedMetaEdit = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'just-ended-meta',
      title: 'Sub-minute ended',
      status: 'scheduled',
      scheduledAt: new RealDate(2026, 10, 13, 10, 0).toISOString(),
      durationMinutes: 15,
    },
    currentNow: new RealDate(2026, 10, 13, 10, 14),
  }, { dom: { Date: TickAdvanceDate } })
  tickOffsetMs = 70_000
  justEndedMetaEdit.vm.form.title = 'Sub-minute ended (title saved)'
  justEndedMetaEdit.vm.handleSubmit()
  assert.equal(justEndedMetaEdit.emitted.length, 1)
  assert.equal(justEndedMetaEdit.emitted[0].payload.scheduleChanged, false)
})

test('T-H4 & T-H5 & T-H7 & T-M1 & T-M2 & T-M4 & T-L1: Timeline pointer cancel, locks/missing check, bounds/durations, dblclick, late-night create, DnD reset, upward create', async (t) => {
  const scheduleCalls = []
  const deletedMissingCalls = []
  const toggleDeferred = new Map()
  const lateLongTask = {
    id: 'late-long',
    title: 'Late 2h Block',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 23, 0).toISOString(),
    durationMinutes: 120,
  }
  const lateOverflowTask = {
    id: 'late-overflow',
    title: '23:50 Overflow',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 23, 50).toISOString(),
    durationMinutes: 30,
  }
  const microTask = {
    id: 'micro-10m',
    title: '10m Warmup',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 14, 0).toISOString(),
    durationMinutes: 10,
  }
  const pendingDragTask = {
    id: 'drag-pending-1',
    title: 'Draggable Pending',
    status: 'pending',
    durationMinutes: 30,
  }
  const secondTask = {
    id: 'second-task',
    title: 'Concurrent Toggle',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 14, 16, 0).toISOString(),
    durationMinutes: 30,
  }

  const currentNow = ref(new Date(2026, 10, 13, 12, 0))
  const allTasks = ref([lateLongTask, lateOverflowTask, microTask, pendingDragTask, secondTask])
  const pendingTasks = ref([pendingDragTask])
  const { page, notifications, mockWindow, windowListeners, triggerBeforeUnmount } = await setupTimeline(t, {
    currentNow,
    allTasks,
    pendingTasks,
    scheduleTask: async (taskId, scheduledAt, durationMinutes) => {
      scheduleCalls.push({ taskId, scheduledAt, durationMinutes })
    },
    updateTaskStatus: (taskId) => new Promise((resolve) => {
      toggleDeferred.set(taskId, resolve)
    }),
    deleteTask: async (taskId) => {
      deletedMissingCalls.push(taskId)
    },
  })

  const mockContainer = {
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 700, height: 1440 }),
    contains: (node) => Boolean(node?.isInsideContainer),
  }
  page.columnsContainerRef.value = mockContainer
  page.pendingPoolRef.value = {
    getBoundingClientRect: () => ({ top: 0, left: -280, right: -10, bottom: 500 }),
  }

  const satKey = '2026-11-14'
  const satIdx = page.weekDays.value.findIndex((d) => d.dateKey === satKey)
  assert.ok(satIdx >= 0)
  const satCenterX = satIdx * 100 + 50
  const sunIdx = page.weekDays.value.findIndex((d) => d.dateKey === '2026-11-15')
  assert.ok(sunIdx >= 0)
  const sunCenterX = sunIdx * 100 + 50

  // T-H7: positionedEventsByDay clamps endMin <= 1440 without overflowing 24:00
  const satCards = page.positionedEventsByDay.value[satKey]
  const overflowCard = satCards.find((c) => c.id === lateOverflowTask.id)
  assert.equal(overflowCard.startMin, 23 * 60 + 50)
  assert.equal(overflowCard.endMin, 1440)
  assert.equal(overflowCard.endMin <= 1440, true)

  // T-H7: moving 23:00 (120m) task preserves canonical 120m duration instead of truncating to visually-clamped 60m
  const lateLongCard = satCards.find((c) => c.id === lateLongTask.id)
  page.beginCardPointerAction(
    { button: 0, clientX: satCenterX, clientY: 23 * 60 + 5, currentTarget: { getBoundingClientRect: () => ({}) } },
    'move',
    lateLongCard,
    satKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: sunCenterX, clientY: 23 * 60 + 5, buttons: 1 })
  assert.equal(page.gridGhost.value?.startMin, 23 * 60)
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 120)
  page.handleCancelScheduleChange()

  // T-H7: moving 10m task preserves 10m duration instead of inflating to 15m
  const microCard = satCards.find((c) => c.id === microTask.id)
  page.beginCardPointerAction(
    { button: 0, clientX: satCenterX, clientY: 14 * 60, currentTarget: { getBoundingClientRect: () => ({}) } },
    'move',
    microCard,
    satKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: sunCenterX, clientY: 15 * 60, buttons: 1 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 10)
  await page.handleConfirmScheduleChange()
  assert.equal(scheduleCalls.at(-1)?.durationMinutes, 10)

  // T-H4: pointer action cancels cleanly on blur, Escape, and buttons === 0 with full listener detachment
  for (const interrupt of ['blur', 'escape', 'buttons0']) {
    page.beginBlankDragCreate({ button: 0, clientX: satCenterX, clientY: 10 * 60, target: { closest: () => null } }, satKey)
    assert.ok(page.pointerAction.value)
    assert.equal(windowListeners.get('blur')?.size, 1)
    assert.equal(windowListeners.get('keydown')?.size, 1)
    mockWindow.dispatchMouse('mousemove', { clientX: satCenterX, clientY: 11 * 60, buttons: 1 })
    assert.ok(page.gridGhost.value)
    if (interrupt === 'blur') mockWindow.dispatchMouse('blur', {})
    else if (interrupt === 'escape') mockWindow.dispatchMouse('keydown', { key: 'Escape' })
    else mockWindow.dispatchMouse('mousemove', { clientX: satCenterX, clientY: 11 * 60 + 10, buttons: 0 })
    assert.equal(page.pointerAction.value, null)
    assert.equal(page.gridGhost.value, null)
    assert.equal(windowListeners.get('mousemove')?.size ?? 0, 0)
    assert.equal(windowListeners.get('mouseup')?.size ?? 0, 0)
    assert.equal(windowListeners.get('blur')?.size ?? 0, 0)
    assert.equal(windowListeners.get('keydown')?.size ?? 0, 0)
  }

  // T-L1: upward blank drag-create from 10:00 to 09:00 creates 09:00-10:00 (60m, not 90m!)
  page.beginBlankDragCreate({ button: 0, clientX: satCenterX, clientY: 10 * 60, target: { closest: () => null } }, satKey)
  mockWindow.dispatchMouse('mousemove', { clientX: satCenterX, clientY: 9 * 60, buttons: 1 })
  assert.equal(page.gridGhost.value?.startMin, 9 * 60)
  assert.equal(page.gridGhost.value?.endMin, 10 * 60)
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverPrefillStartMin.value, 9 * 60)
  assert.equal(page.popoverPrefillDurationMin.value, 60)
  page.popoverVisible.value = false

  // T-M1: handleColumnDblClick ignores double-click originating inside .event-card
  const fakeCol = { getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 1440 }) }
  page.handleColumnDblClick(
    { target: { closest: (sel) => (sel === '.event-card' ? {} : null) }, currentTarget: fakeCol, clientY: 10 * 60 },
    satKey,
  )
  assert.equal(page.popoverVisible.value, false)

  // T-M2: handleMonthCreateDay on today after 23:00 schedules remaining slot, and after 23:45 blocks cleanly
  currentNow.value = new Date(2026, 10, 13, 23, 10)
  page.handleMonthCreateDay('2026-11-13')
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverPrefillStartMin.value, 23 * 60 + 15)
  assert.equal(page.popoverPrefillDurationMin.value, 45)
  page.popoverVisible.value = false

  const warnCountBefore = notifications.length
  currentNow.value = new Date(2026, 10, 13, 23, 46)
  page.handleMonthCreateDay('2026-11-13')
  assert.equal(page.popoverVisible.value, false)
  assert.equal(notifications.length, warnCountBefore + 1)
  assert.equal(notifications.at(-1).type, 'warning')
  currentNow.value = new Date(2026, 10, 13, 12, 0)

  // T-M4: columns dragleave clears gridGhost only when leaving container, window dragend/pendingTasks change clears drag
  page.handlePendingDragStart(dragEvent(), pendingDragTask)
  assert.ok(page.pendingDrag.value)
  page.handleColumnDragOver({ preventDefault() {}, clientY: 11 * 60, currentTarget: fakeCol }, satKey)
  assert.ok(page.gridGhost.value)
  page.handleColumnsDragLeave({ relatedTarget: { isInsideContainer: true } })
  assert.ok(page.gridGhost.value, 'internal child dragleave must preserve gridGhost')
  page.handleColumnsDragLeave({ relatedTarget: null })
  assert.equal(page.gridGhost.value, null)
  mockWindow.dispatchMouse('dragend', {})
  assert.equal(page.pendingDrag.value, null)

  page.handlePendingDragStart(dragEvent(), pendingDragTask)
  pendingTasks.value = []
  await nextTick()
  assert.equal(page.pendingDrag.value, null)
  pendingTasks.value = [pendingDragTask]

  // T-M1 & T-M4 on TimelineMonthView: ignore dblclick inside pill/day-number/more, ignore internal child dragleave, clear on prop null
  const scope = effectScope()
  t.after(() => scope.stop())
  const { content: mvContent } = compileScript(parse(timelineMonthView).descriptor, { id: 'month-view-audit-test' })
  const { outputText: mvJs } = ts.transpileModule(mvContent, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const mvExports = {}
  const mvModules = {
    vue: { computed, defineComponent, ref, watch },
    '@/i18n': { locale, t },
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
    '@/services/taskViewRules': await import('../src/services/taskViewRules.ts'),
  }
  runInNewContext(mvJs, { exports: mvExports, Error, require: (name) => mvModules[name] ?? {} })
  const monthEmits = []
  const monthProps = reactive({
    anchorDate: new Date(2026, 10, 13, 12, 0),
    selectedDateKey: '2026-11-13',
    currentNow: new Date(2026, 10, 13, 12, 0),
    tasks: [],
    readonly: false,
    compact: false,
    dragPendingTask: pendingDragTask,
  })
  const mvVm = scope.run(() => mvExports.default.setup(monthProps, {
    expose() {},
    emit: (event, ...args) => monthEmits.push({ event, args }),
  }))

  mvVm.handleCellDblClick('2026-11-15', { target: { closest: () => ({}) } })
  assert.equal(monthEmits.length, 0)
  mvVm.handleCellDblClick('2026-11-15', { target: { closest: () => null } })
  assert.equal(monthEmits.length, 1)

  const cellHost = { contains: (node) => Boolean(node?.insideCell) }
  mvVm.handleCellDragOver({ preventDefault() {} }, '2026-11-15')
  assert.equal(mvVm.dragOverDateKey.value, '2026-11-15')
  mvVm.handleCellDragLeave({ currentTarget: cellHost, relatedTarget: { insideCell: true } }, '2026-11-15')
  assert.equal(mvVm.dragOverDateKey.value, '2026-11-15')
  mvVm.handleCellDragLeave({ currentTarget: cellHost, relatedTarget: null }, '2026-11-15')
  assert.equal(mvVm.dragOverDateKey.value, null)

  mvVm.handleCellDragOver({ preventDefault() {} }, '2026-11-15')
  monthProps.dragPendingTask = null
  await nextTick()
  assert.equal(mvVm.dragOverDateKey.value, null)

  // T-H5: isPopoverBusy covers toggle/unschedule/delete, concurrent per-task locks don't clobber, missing confirm task errors explicitly
  page.openEditPopover(lateLongTask)
  assert.equal(page.popoverVisible.value, true)
  const t1 = page.handleToggleComplete(lateLongTask)
  const t2 = page.handleToggleComplete(secondTask)
  assert.equal(page.isPopoverBusy.value, true)
  page.shiftAnchor(1)
  assert.equal(page.popoverVisible.value, true, 'navigation must be ignored while popover is busy')
  page.openCreatePopover()
  assert.equal(page.popoverTask.value?.id, lateLongTask.id, 'openCreatePopover must not clobber busy edit popover')
  toggleDeferred.get(lateLongTask.id)?.()
  await t1
  assert.equal(page.togglingTaskIds.value.has(lateLongTask.id), false)
  assert.equal(page.togglingTaskIds.value.has(secondTask.id), true)
  toggleDeferred.get(secondTask.id)?.()
  await t2
  assert.equal(page.togglingTaskIds.value.size, 0)

  page.dragConfirm.value.visible = true
  page.dragConfirm.value.task = { id: 'vanished-task', title: 'Vanished', status: 'pending', durationMinutes: 30 }
  page.dragConfirm.value.operation = 'schedule'
  page.dragConfirm.value.targetScheduledAt = new Date(2026, 10, 15, 10, 0).toISOString()
  await page.handleConfirmScheduleChange()
  assert.ok(page.dragConfirm.value.errorMessage.includes('不存在') || page.dragConfirm.value.errorMessage.includes('deleted'))
  page.handleCancelScheduleChange()

  // Unmount stops all pointer and drag listeners cleanly
  page.beginBlankDragCreate({ button: 0, clientX: satCenterX, clientY: 16 * 60, target: { closest: () => null } }, satKey)
  triggerBeforeUnmount()
  assert.equal(page.pointerAction.value, null)
  assert.equal(windowListeners.get('mousemove')?.size ?? 0, 0)
  assert.equal(windowListeners.get('dragend')?.size ?? 0, 0)
})

test('TimelineMonthView and Timeline exclude cancelled scheduled tasks from calendar buckets', async (t) => {
  const scope = effectScope()
  t.after(() => scope.stop())
  const { content } = compileScript(parse(timelineMonthView).descriptor, { id: 'timeline-month-cancelled-test' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const modules = {
    vue: { computed, defineComponent, ref, watch },
    '@/i18n': { locale, t },
    '@/services/taskSchedulePlanner': await import('../src/services/taskSchedulePlanner.ts'),
    '@/services/taskViewRules': await import('../src/services/taskViewRules.ts'),
  }
  const exports = {}
  runInNewContext(outputText, { exports, Error, require: (name) => modules[name] ?? {} })

  const activeAt = new Date(2026, 10, 14, 9, 0).toISOString()
  const doneAt = new Date(2026, 10, 14, 11, 0).toISOString()
  const cancelledAt = new Date(2026, 10, 14, 13, 0).toISOString()
  const deletedAt = new Date(2026, 10, 14, 15, 0).toISOString()
  const tasks = [
    { id: 'sched-active', title: 'Active', status: 'scheduled', scheduledAt: activeAt, durationMinutes: 30 },
    { id: 'sched-done', title: 'Done', status: 'completed', scheduledAt: doneAt, durationMinutes: 30 },
    { id: 'sched-cancelled', title: 'Cancelled', status: 'cancelled', scheduledAt: cancelledAt, durationMinutes: 30 },
    { id: 'sched-deleted', title: 'Deleted', status: 'scheduled', scheduledAt: deletedAt, durationMinutes: 30, deletedAt: '2026-11-14T00:00:00Z' },
  ]

  const monthVm = scope.run(() => exports.default.setup({
    anchorDate: new Date(2026, 10, 13, 12, 0),
    selectedDateKey: '2026-11-13',
    currentNow: new Date(2026, 10, 13, 12, 0),
    tasks,
    readonly: false,
    compact: false,
    dragPendingTask: null,
  }, { expose() {}, emit() {} }))

  assert.deepEqual([...monthVm.visibleTasksForDay('2026-11-14')].map((x) => x.id), ['sched-active', 'sched-done'])

  const { page } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 12, 0),
    routeQuery: { date: '2026-11-14', view: 'day' },
    allTasks: ref(tasks),
  })
  assert.deepEqual(
    (page.positionedEventsByDay.value['2026-11-14'] ?? []).map((ev) => ev.id),
    ['sched-active', 'sched-done'],
  )
})

test('Timeline opens task edit popover from ?taskId= after sharing initial fetchTasks with onMounted and ignores stale login transitions', async (t) => {
  const scheduledAt = new Date(2026, 11, 2, 14, 0).toISOString()
  const targetTask = {
    id: 'task-jump-1',
    title: 'Jump target task',
    status: 'scheduled',
    scheduledAt,
    durationMinutes: 60,
  }
  let resolveFetch
  let fetchCount = 0
  let loadLocalCount = 0
  const loadedTasks = ref([])
  const { page, route, triggerMounted } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 8, 0),
    allTasks: loadedTasks,
    routeQuery: { taskId: 'task-jump-1' },
    fetchTasks: () => {
      fetchCount += 1
      return new Promise((resolve) => { resolveFetch = resolve })
    },
    loadLocalTasks: () => {
      loadLocalCount += 1
      return Promise.resolve([])
    },
  })

  triggerMounted()
  assert.equal(fetchCount, 1, 'initial ?taskId= watcher and onMounted share one fetchTasks call')
  assert.equal(loadLocalCount, 0)
  assert.equal(page.popoverVisible.value, false)
  loadedTasks.value = [targetTask]
  resolveFetch([targetTask])
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()

  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverMode.value, 'edit')
  assert.equal(page.popoverTask.value?.id, 'task-jump-1')
  assert.equal(page.selectedAnchorDate.value.getMonth(), 11)
  assert.equal(page.selectedAnchorDate.value.getDate(), 2)
  assert.equal(route.query.taskId, undefined)

  // Stale login transition during async task load must abort without opening popover
  let resolveStale
  const staleTasks = ref([])
  const staleFixture = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 8, 0),
    allTasks: staleTasks,
    routeQuery: { taskId: 'task-stale-1' },
    fetchTasks: () => new Promise((resolve) => { resolveStale = resolve }),
  })
  staleFixture.triggerMounted()
  staleFixture.authStore.loginGeneration = 2
  await nextTick()
  const staleTask = { id: 'task-stale-1', title: 'Stale', status: 'pending', durationMinutes: 30 }
  staleTasks.value = [staleTask]
  resolveStale([staleTask])
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()

  assert.equal(staleFixture.page.popoverVisible.value, false)
  assert.equal(staleFixture.route.query.taskId, 'task-stale-1')
})

test('Timeline tracks live popoverTask across updates/deletion (T-F4), preserves 5..14m & caps resize at 480m (T-F5), and localizes weekdays/overlap notice (T-F6)', async (t) => {
  const { readFile } = await import('node:fs/promises')
  const { parse, compileScript } = await import('@vue/compiler-sfc')
  const { runInNewContext } = await import('node:vm')
  const planner = await import('../src/services/taskSchedulePlanner.ts')
  const { locale, setLocale, t: i18nT } = await import('../src/i18n.ts')

  // T-F6: planner weekday localization across zh-CN / en / ja
  const sampleSat = new Date(2026, 10, 14, 12, 0)
  assert.deepEqual(planner.getWeekDays(sampleSat, sampleSat, 'zh-CN').map((d) => d.weekdayLabel), ['周一', '周二', '周三', '周四', '周五', '周六', '周日'])
  assert.deepEqual(planner.getWeekDays(sampleSat, sampleSat, 'en').map((d) => d.weekdayLabel), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  assert.deepEqual(planner.getWeekDays(sampleSat, sampleSat, 'ja').map((d) => d.weekdayLabel), ['月', '火', '水', '木', '金', '土', '日'])
  assert.equal(planner.getSingleDayInfo(sampleSat, sampleSat, 'en').weekdayLabel, 'Sat')
  assert.equal(planner.getSingleDayInfo(sampleSat, sampleSat, 'ja').weekdayLabel, '土')

  // T-F6: TimelineDragConfirmModal renders locale-specific overlap notice without mixed Chinese fragments
  const confirmSfc = await readFile(new URL('../src/components/timeline/TimelineDragConfirmModal.vue', import.meta.url), 'utf8')
  const { content: confirmContent } = compileScript(parse(confirmSfc).descriptor, { id: 'confirm-modal-locale-test' })
  const confirmJs = ts.transpileModule(confirmContent, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const confirmExports = {}
  runInNewContext(confirmJs, {
    exports: confirmExports,
    require: (name) => ({
      vue: { computed, defineComponent: (def) => def },
      '@/i18n': { locale, t: i18nT },
      '@tabler/icons-vue': {},
      '@/components/modal/ModalShell.vue': {},
    }[name] ?? {}),
  })
  const confirmScope = effectScope()
  const prevLocale = locale.value
  try {
    setLocale('en')
    const enVm = confirmScope.run(() => confirmExports.default.setup({
      modelValue: true,
      taskTitle: 'Target',
      beforeSummary: 'Unscheduled',
      afterSummary: '11/14 10:00–10:30',
      overlappingTitles: ['Task A', 'Task B', 'Task C'],
      saving: false,
      errorMessage: '',
    }, { expose() {}, emit() {} }))
    assert.ok(enVm.overlapNotice.value.includes('and 1 more'))
    assert.equal(/[「」、等项]/.test(enVm.overlapNotice.value), false)

    setLocale('ja')
    assert.ok(enVm.overlapNotice.value.includes('など計 3 件'))
    assert.equal(enVm.overlapNotice.value.includes('等 3 项'), false)
  } finally {
    setLocale(prevLocale)
    confirmScope.stop()
  }

  // T-F5: 10m tasks preserve actual duration in planner helpers & grid cards, while resize clamps at 480m
  const tenMinStart = new Date(2026, 10, 14, 10, 0).toISOString()
  assert.equal(planner.formatDateTimeRangeSummary(tenMinStart, 10, 'en'), '11/14 (Sat) 10:00–10:10')
  const busyTenMin = { id: 'ten-1', title: '10m Sprint', status: 'scheduled', scheduledAt: tenMinStart, durationMinutes: 10 }
  const nextSlot = planner.findFirstFreeSlotOnDate([busyTenMin], '2026-11-14', 10, new Date(2026, 10, 14, 9, 55))
  assert.equal(nextSlot?.scheduledAt, tenMinStart.replace('10:00', '10:15').slice(0, 0) + new Date(2026, 10, 14, 10, 15).toISOString())
  assert.equal(nextSlot?.durationMinutes, 10)
  const globalSlot = planner.findNextFreeSlot([busyTenMin], 10, new Date(2026, 10, 14, 9, 55))
  assert.equal(globalSlot.durationMinutes, 10)

  // T-F4 & T-F5 on Timeline page setup
  const tasksRef = ref([
    busyTenMin,
    {
      id: 'long-sched',
      title: 'Long Block',
      status: 'scheduled',
      scheduledAt: new Date(2026, 10, 15, 8, 0).toISOString(),
      durationMinutes: 60,
    },
  ])
  const { page, mockWindow } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 10, 0),
    allTasks: tasksRef,
  })

  const satCards = page.positionedEventsByDay.value['2026-11-14'] ?? []
  const tenCard = satCards.find((ev) => ev.id === 'ten-1')
  assert.ok(tenCard)
  assert.equal(tenCard.endMin - tenCard.startMin, 10, '10m card must keep 10m endMin instead of inflating to 15m')

  // T-F5: drag bottom-resize past 8h caps at MAX_TASK_DURATION_MINUTES (480)
  page.columnsContainerRef.value = {
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 700, bottom: 24 * 60, width: 700, height: 24 * 60 }),
  }
  const sunCard = (page.positionedEventsByDay.value['2026-11-15'] ?? []).find((ev) => ev.id === 'long-sched')
  assert.ok(sunCard)
  page.beginCardPointerAction(
    { button: 0, clientX: 500, clientY: 9 * 60, currentTarget: { closest: () => ({ getBoundingClientRect: () => ({ top: 480, height: 60 }) }) } },
    'resize-bottom',
    sunCard,
    '2026-11-15',
  )
  mockWindow.dispatchMouse('mousemove', { clientX: 500, clientY: 20 * 60, buttons: 1 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, true)
  assert.equal(page.dragConfirm.value.targetDurationMinutes, 480, 'grid resize must not create > 480m schedules')
  page.handleCancelScheduleChange()

  // T-F4: popoverTask stays live with allTasks and auto-closes when task disappears while idle
  page.openEditPopover(tasksRef.value[1])
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverTask.value?.status, 'scheduled')
  tasksRef.value = [
    tasksRef.value[0],
    { ...tasksRef.value[1], status: 'completed', title: 'Updated Status' },
  ]
  await nextTick()
  assert.equal(page.popoverTask.value?.status, 'completed')
  assert.equal(page.popoverTask.value?.title, 'Updated Status')

  tasksRef.value = [tasksRef.value[0]]
  await nextTick()
  assert.equal(page.popoverVisible.value, false, 'deleting open popover task remotely must close popover when idle')

  // T-F5: editing a legacy > 480m task in TimelineEventPopover must preserve its original 600m display duration without silent truncation,
  // and saving unscheduled metadata without changing duration must succeed while editing duration to 500m is rejected.
  const legacyPopover = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'legacy-600',
      title: 'Legacy 10h Task',
      status: 'scheduled',
      scheduledAt: new Date(2026, 10, 15, 8, 0).toISOString(),
      durationMinutes: 600,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(legacyPopover.vm.form.durationMinutes, 600)
  assert.equal(legacyPopover.vm.form.endTime, '18:00')

  const legacyUnscheduledPopover = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'legacy-unsched-600',
      title: 'Legacy Unscheduled 10h',
      status: 'pending',
      durationMinutes: 600,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  legacyUnscheduledPopover.vm.form.title = 'Legacy Unscheduled Updated'
  legacyUnscheduledPopover.vm.handleSubmit()
  assert.equal(legacyUnscheduledPopover.vm.validationError.value, '')
  assert.equal(legacyUnscheduledPopover.emitted.at(-1)?.payload.title, 'Legacy Unscheduled Updated')
  assert.equal(legacyUnscheduledPopover.emitted.at(-1)?.payload.durationMinutes, 600)

  legacyUnscheduledPopover.vm.form.durationMinutes = '500'
  legacyUnscheduledPopover.vm.handleSubmit()
  assert.match(legacyUnscheduledPopover.vm.validationError.value, /480/)

  // T-F5: blank drag-create downward past 8h must pin originStartMin at 08:00 and cap end at 16:00 (480m)
  page.beginBlankDragCreate({ button: 0, clientX: 500, clientY: 8 * 60, target: null }, '2026-11-15')
  mockWindow.dispatchMouse('mousemove', { clientX: 500, clientY: 20 * 60, buttons: 1 })
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverMode.value, 'create')
  assert.equal(page.popoverPrefillStartMin.value, 8 * 60)
  assert.equal(page.popoverPrefillDurationMin.value, 480)

  // T-F4 & T-F2: busy failure after task deletion closes dangling edit popover; C0 control-only quick-add is ignored
  let quickAddCalls = 0
  let releaseRejectToggle
  const busyTasksRef = ref([
    {
      id: 'busy-disappear',
      title: 'Busy Task',
      status: 'scheduled',
      scheduledAt: new Date(2026, 10, 15, 10, 0).toISOString(),
      durationMinutes: 60,
    },
  ])
  const busyPage = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 10, 0),
    allTasks: busyTasksRef,
    addTask: async () => { quickAddCalls += 1 },
    updateTaskStatus: () => new Promise((_, reject) => { releaseRejectToggle = () => reject(new Error('Toggle failed')) }),
  })
  busyPage.page.openEditPopover(busyTasksRef.value[0])
  assert.equal(busyPage.page.popoverVisible.value, true)
  const togglePromise = busyPage.page.handleToggleComplete(busyTasksRef.value[0])
  assert.equal(busyPage.page.isPopoverBusy.value, true)
  busyTasksRef.value = []
  await nextTick()
  assert.equal(busyPage.page.popoverVisible.value, true, 'must stay open while busy')
  assert.equal(busyPage.page.isPopoverBusy.value, true, 'must remain busy even if task vanishes mid-flight')
  releaseRejectToggle()
  await togglePromise
  await nextTick()
  assert.equal(busyPage.page.isPopoverBusy.value, false)
  assert.equal(busyPage.page.popoverVisible.value, false, 'must close once busy settles with vanished task')

  busyPage.page.quickAddTitle.value = '  \u0001  '
  await busyPage.page.handleQuickAdd()
  assert.equal(quickAddCalls, 0)
})

test('Timeline handles immediate ?taskId= deep-link when task is already loaded without hitting TDZ', async (t) => {
  const scheduledAt = new Date(2026, 11, 4, 15, 0).toISOString()
  const preloadedTask = {
    id: 'preloaded-task',
    title: 'Preloaded Deep Link Task',
    status: 'scheduled',
    scheduledAt,
    durationMinutes: 45,
  }
  const { page, route } = await setupTimeline(t, {
    currentNow: new Date(2026, 10, 13, 8, 0),
    allTasks: ref([preloadedTask]),
    routeQuery: { taskId: 'preloaded-task' },
  })

  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()

  assert.equal(page.popoverVisible.value, true)
  assert.equal(page.popoverMode.value, 'edit')
  assert.equal(page.popoverTask.value?.id, 'preloaded-task')
  assert.equal(page.selectedAnchorDate.value.getMonth(), 11)
  assert.equal(page.selectedAnchorDate.value.getDate(), 4)
  assert.equal(route.query.taskId, undefined)
})

test('TimelineEventPopover blocks focus on overdue tasks and exempts trigger buttons; Timeline blocks IME Enter, overdue focus, and stale-ghost past drop', async (t) => {
  // 1. TimelineEventPopover blocks starting Pomodoro when task is overdue or ended
  const overduePopover = await setupPopover(t, {
    mode: 'edit',
    task: {
      id: 'overdue-edit-1',
      title: 'Past Slot Task',
      status: 'scheduled',
      scheduledAt: new Date(2026, 10, 13, 8, 0).toISOString(),
      durationMinutes: 60,
    },
    currentNow: new Date(2026, 10, 13, 10, 0),
  })
  assert.equal(overduePopover.vm.isFocusBlocked.value, true)
  overduePopover.vm.handleStartPomodoroClick()
  assert.equal(overduePopover.emitted.filter((item) => item.event === 'start-pomodoro').length, 0)

  // 2. handleDocumentMouseDown ignores clicks inside [data-timeline-popover-trigger]
  const docListeners = {}
  class TriggerMockElement {
    constructor(matchTrigger = false) {
      this.matchTrigger = matchTrigger
    }
    closest(selector) {
      return selector === '[data-timeline-popover-trigger]' && this.matchTrigger ? this : null
    }
    contains() {
      return false
    }
  }
  const triggerCase = await setupPopover(t, {
    mode: 'create',
    currentNow: new Date(2026, 10, 13, 10, 0),
  }, {
    dom: {
      Element: TriggerMockElement,
      document: {
        addEventListener: (name, fn) => { docListeners[name] = fn },
        removeEventListener: (name) => { delete docListeners[name] },
      },
      window: {
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener() {},
        removeEventListener() {},
      },
    },
  })
  docListeners.mousedown({ target: new TriggerMockElement(true) })
  assert.equal(triggerCase.emitted.length, 0, 'trigger click must not close popover prematurely on mousedown')
  docListeners.mousedown({ target: new TriggerMockElement(false) })
  assert.equal(triggerCase.emitted.at(-1)?.event, 'update:modelValue')
  assert.equal(triggerCase.emitted.at(-1)?.payload, false)

  // 3. Timeline blocks focus on overdue tasks, ignores IME composing Enter on quick-add, and revalidates live clock on drop even when ghost is stale
  const addCalls = []
  const navigations = []
  const currentNowRef = ref(new Date(2026, 10, 13, 10, 0))
  const overduePendingTask = {
    id: 'pending-overdue',
    title: 'Expired To-Do',
    status: 'pending',
    dueAt: new Date(2026, 10, 13, 9, 0).toISOString(),
    durationMinutes: 30,
  }
  const futureScheduledTask = {
    id: 'sched-shift-past',
    title: 'Morning Study',
    status: 'scheduled',
    scheduledAt: new Date(2026, 10, 13, 12, 0).toISOString(),
    durationMinutes: 60,
  }
  const { page, mockWindow, notifications } = await setupTimeline(t, {
    currentNow: currentNowRef,
    allTasks: ref([overduePendingTask, futureScheduledTask]),
    addTask: async (payload) => { addCalls.push(payload); return 'added' },
    router: {
      push: async (loc) => { navigations.push(loc) },
      replace: async () => {},
    },
  })
  // Capture overdue focus block on Timeline.handleStartPomodoro via timeline instance check
  page.handleStartPomodoro(overduePendingTask)
  assert.equal(page.popoverVisible.value, false)

  // IME composing Enter does not submit quickAdd
  page.quickAddTitle.value = '高数复习'
  page.handleQuickAddKeydown({ isComposing: true, keyCode: 229 })
  assert.equal(addCalls.length, 0)
  page.handleQuickAddKeydown({ isComposing: false, keyCode: 13 })
  await Promise.resolve()
  assert.equal(addCalls.length, 1)

  // Stale gridGhost (computed at 10:00 for 10:30 slot) must still block on mouseup if live clock advances to 10:45 without another mousemove
  page.columnsContainerRef.value = {
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 700, bottom: 24 * 60, width: 700, height: 24 * 60 }),
  }
  const fridayKey = page.weekDays.value.find((day) => day.dateKey === '2026-11-13')?.dateKey ?? page.weekDays.value[5].dateKey
  const fridayColIdx = page.weekDays.value.findIndex((day) => day.dateKey === fridayKey)
  const fridayX = ((fridayColIdx + 0.5) / page.weekDays.value.length) * 700
  const evCard = (page.positionedEventsByDay.value[fridayKey] ?? []).find((ev) => ev.id === futureScheduledTask.id)
  assert.ok(evCard)
  page.beginCardPointerAction(
    { button: 0, clientX: fridayX, clientY: 12 * 60 + 10, currentTarget: { closest: () => ({ getBoundingClientRect: () => ({ top: 720, height: 60 }) }) } },
    'move',
    evCard,
    fridayKey,
  )
  mockWindow.dispatchMouse('mousemove', { clientX: fridayX, clientY: 10 * 60 + 30 + 10, buttons: 1 })
  assert.equal(page.gridGhost.value?.isBlocked, false)
  currentNowRef.value = new Date(2026, 10, 13, 10, 45)
  const warnsBefore = notifications.length
  mockWindow.dispatchMouse('mouseup', {})
  assert.equal(page.dragConfirm.value.visible, false, 'stale non-blocked ghost must still be blocked against liveNow on drop')
  assert.equal(notifications.length, warnsBefore + 1)
  void navigations
})
