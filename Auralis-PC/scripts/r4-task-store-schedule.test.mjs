import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { mapTaskView } from '../src/services/domainMappers.ts'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\.(?:ts|js|mjs)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context);
  }
  return nextResolve(specifier, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { createPinia, disposePinia, setActivePinia } = await import('pinia')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { useTaskStore } = await import('../src/store/useTaskStore.ts')
const { getLocalRepository } = await import('../src/services/localDb.ts')

const source = await readFile(new URL('../src/store/useTaskStore.ts', import.meta.url), 'utf8')
const taskViewRules = await readFile(new URL('../src/services/taskViewRules.ts', import.meta.url), 'utf8')

let deadlineFixtureNumber = 0
let activeFixturePinia = null

function deadlineTask(id, overrides = {}) {
  return {
    id,
    subjectId: 'deadline-subject',
    title: `Task ${id}`,
    description: `Description ${id}`,
    status: 'TODO',
    scheduledAt: undefined,
    dueAt: new Date(Date.now() - 60_000).toISOString(),
    durationMinutes: 75,
    sortKey: `sort-${id}`,
    version: 7,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

function localDateKey(date) {
  if (!date || Number.isNaN(date.getTime())) return undefined
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

async function createTaskStoreFixture(records) {
  const suffix = ++deadlineFixtureNumber
  const userId = `task-deadline-user-${suffix}`
  const serverDeviceId = `task-deadline-device-${suffix}`
  if (activeFixturePinia) {
    disposePinia(activeFixturePinia)
  }
  activeFixturePinia = createPinia()
  setActivePinia(activeFixturePinia)

  const authStore = useAuthStore()
  authStore.user = { id: userId, email: `${userId}@example.test` }
  authStore.tokens = { accessToken: 'deadline-access-token', refreshToken: 'deadline-refresh-token' }
  authStore.authStatus = 'authenticated'
  authStore.serverDeviceId = serverDeviceId

  const syncStore = useSyncStore()
  const requestedSyncs = []
  syncStore.requestBackgroundSync = (reason) => requestedSyncs.push(reason)

  const repository = await getLocalRepository(userId, serverDeviceId)
  for (const record of records) {
    await repository.upsert('TASK', record.id, record, {
      version: record.version,
      deletedAt: record.deletedAt,
      syncStatus: 'synced',
    })
  }

  return {
    repository,
    requestedSyncs,
    syncStore,
    taskStore: useTaskStore(),
  }
}

test('store derives scheduling queue from unscheduled active tasks', () => {
  assert.match(source, /pendingTasks\.value = tasks\.filter\(\(task\) => isSchedulableTask\(task\)\)/)
  assert.match(source, /const scheduled = getTasksForTimeline\(tasks\)/)
})

test('status changes preserve schedule and unschedule is explicit', () => {
  assert.match(source, /const model = toTaskModel\(\{ \.\.\.current, status: newStatus, scheduledAt: current\.scheduledAt \}\)/)
  assert.doesNotMatch(source, /status: newStatus, scheduledAt: newStatus === 'scheduled' \? current\.scheduledAt : undefined/)
})

test('store rejects uncompleting an ended scheduled task even when called outside the Dashboard', () => {
  const statusSource = source.slice(source.indexOf('async function updateTaskStatus('), source.indexOf('async function updateTaskDetails('))
  assert.match(statusSource, /newStatus !== 'completed'[\s\S]*?isScheduledCompletionLocked\(current\)[\s\S]*?throw new Error\('已结束的排期任务不能取消完成状态'\)/)
})

test('completed tasks remain schedulable in the timeline model', () => {
  assert.match(source, /status: taskStatusToPresentation\(model\.status, model\.scheduledAt\)/)
  assert.match(taskViewRules, /export function taskStatusToPresentation\(status: 'TODO' \| 'IN_PROGRESS' \| 'DONE' \| 'CANCELLED', scheduledAt\?: string\)/)
  assert.match(taskViewRules, /if \(status === 'CANCELLED'\) return 'cancelled'/)
})

test('deprecated presentation-status records are rejected before the timeline projection', () => {
  const dtoFromLocalSource = source.slice(source.indexOf('function dtoFromLocal('), source.indexOf('function timeStringFromMinutes('))

  assert.match(dtoFromLocalSource, /isCanonicalTaskStatus\(candidate\.status\)/, 'Only canonical DTO statuses may enter mapTaskView directly')
  assert.match(dtoFromLocalSource, /if \(!isCanonicalTaskStatus\(candidate\.status\)\) return null/, 'Deprecated presentation records must be ignored instead of converted')
  assert.doesNotMatch(dtoFromLocalSource, /return toTaskModel\(candidate\)/, 'The deprecated local presentation conversion must not remain')
})


test('elapsed scheduled tasks and overdue unscheduled tasks both complete automatically while preserving deadlines', () => {
  assert.match(taskViewRules, /export function isOverdueTask\(/)
  assert.match(taskViewRules, /export function isScheduledTaskPast\(/)
  assert.match(taskViewRules, /export function isUnscheduledTaskPastDue\(/)
  assert.match(source, /isOverdueTask/)
  assert.match(source, /const model: TaskModel = \{ \.\.\.localModel, status: 'DONE', version: localRow\.version \}/)
  assert.doesNotMatch(source, /dueAt: undefined, scheduledAt: undefined/, 'Unscheduled overdue tasks must not have their deadline cleared')
  assert.match(source, /dueAt:\s*model\.dueAt \?\? null/)
  assert.doesNotMatch(source, /overdueNotice/)
  assert.doesNotMatch(source, /sessionStorage/)
  assert.doesNotMatch(source, /逾期任务移出排期失败/)
  assert.match(source, /await updateTaskModel\(model, \{[\s\S]*?expectedLocalVersion: localRow\.version,[\s\S]*?rejectIfNonPendingMutation: true/)
})

test('task updates explicitly clear either schedule or deadline when the model omits it', () => {
  assert.match(source, /scheduledAt:\s*model\.scheduledAt \?\? null/)
  assert.match(source, /dueAt:\s*model\.dueAt \?\? null/)
})

test('schedule writes release the local mutation queue without awaiting remote sync', async () => {
  const d = (time) => new Date(`2099-10-06T${time}:00`).toISOString()
  const task = deadlineTask('background-schedule-sync', {
    status: 'TODO', scheduledAt: undefined, dueAt: d('20:00'), durationMinutes: 30,
  })
  const fixture = await createTaskStoreFixture([task])
  await fixture.taskStore.fetchTasks()

  let flushCalled = false
  fixture.syncStore.flushNow = () => {
    flushCalled = true
    return new Promise(() => {})
  }

  let timeoutId
  try {
    await Promise.race([
      fixture.taskStore.scheduleTask(task.id, d('09:00'), 45),
      new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error('schedule waited for remote sync')), 500) }),
    ])
  } finally {
    clearTimeout(timeoutId)
  }

  assert.equal(flushCalled, false, 'the scheduling operation must not call flushNow')
  assert.ok(fixture.requestedSyncs.includes('write'), 'the durable mutation must still request background sync')
  const [mutation] = await fixture.repository.listPending('TASK')
  assert.equal(mutation.mutationType, 'UPDATE')
  assert.equal(mutation.payload.scheduledAt, d('09:00'))
  assert.equal(mutation.payload.durationMinutes, 45)
  assert.equal((await fixture.repository.read('TASK', task.id)).value.scheduledAt, d('09:00'))
})

test('an open app periodically applies the elapsed-task transitions without any notification state', () => {
  assert.match(source, /function recoverOverdueTasks\(\)/)
  assert.match(source, /recoverOverdueTasks\(\)/)
  assert.match(source, /!isLoading\.value && useAuthStore\(\)\.isAuthenticated/)
  assert.doesNotMatch(source, /dismissOverdueNotice/)
})

test('task loading immediately recovers ended schedules and isolates per-task write failures', () => {
  const fetchTasksSource = source.slice(source.indexOf('async function fetchTasks()'), source.indexOf('subscribeProjectionChange('))
  const projectionListener = source.slice(source.indexOf('subscribeProjectionChange('), source.indexOf('function replaceInMemory('))
  const recoverySource = source.slice(source.indexOf('async function recoverOverdueTasks()'), source.indexOf('function updateCurrentSlot()'))
  const deleteTaskSource = source.slice(source.indexOf('async function deleteTask('), source.indexOf('const completedCount'))

  assert.match(fetchTasksSource, /await recoverOverdueTasks\(\)/, 'loading the task projection must check ended schedules immediately')
  assert.match(projectionListener, /void loadLocalTasks\(\)\.then\(\(\) => \{[\s\S]*?isCurrentAuthScope\(scope\)[\s\S]*?recoverOverdueTasks\(\)/, 'sync projection refresh must retry ended tasks immediately under current auth scope instead of waiting for the next minute tick')
  assert.match(recoverySource, /try\s*\{[\s\S]*?await updateTaskModel\(model, \{[\s\S]*?rejectIfNonPendingMutation: true[\s\S]*?\}\)[\s\S]*?\}\s*catch(?:\s*\(error\))?\s*\{/, 'a failed task write must not abort the remaining recovery scan')
  assert.match(recoverySource, /withScheduleMutation\(async\s*\(\)\s*=>\s*\{[\s\S]*?repo\.read<TaskView>\('TASK', taskId\)[\s\S]*?const current = findTask\(taskId\)[\s\S]*?localRow\.version !== current\.version[\s\S]*?localModel\.scheduledAt !== current\.scheduledAt[\s\S]*?localModel\.dueAt !== current\.dueAt[\s\S]*?isOverdueTask\(latestTask\)[\s\S]*?updateTaskModel\(model, \{[\s\S]*?rejectIfNonPendingMutation: true/, 'each queued write must match the latest repository version and schedule before conversion')
  assert.match(recoverySource, /repo\.listUnresolved\('TASK'\)[\s\S]*?const hasNonPendingMutation = unresolved\.some\([\s\S]*?mutation\.resourceId === taskId && mutation\.status !== 'pending'[\s\S]*?if \(hasNonPendingMutation\) return/, 'automatic completion must not add a stale mutation behind inflight, failed, or conflicted task writes')
  assert.match(recoverySource, /catch\s*\(error\)\s*\{[\s\S]*?error instanceof LocalConflictError[\s\S]*?await loadLocalTasks\(\)/, 'a version-fenced write must reload when sync advanced the repository between read and commit')
  assert.match(deleteTaskSource, /return withScheduleMutation\(async\s*\(\)\s*=>\s*\{/, 'task deletion must share the queue so recovery cannot race a delete')
})

test('remote null duration defaults to 30 minutes in mapTaskView', () => {
  const mappedTask = mapTaskView({
    id: 'remote-task',
    subjectId: 'subject-1',
    title: 'Remote task',
    status: 'TODO',
    scheduledAt: '2026-09-24T09:30:00.000Z',
    durationMinutes: null,
  })

  assert.equal(mappedTask.durationMinutes, 30)

  for (const invalidDuration of [undefined, Number.NaN, -1, 30.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(mapTaskView({ ...mappedTask, durationMinutes: invalidDuration }).durationMinutes, 30)
  }
  assert.equal(mapTaskView({ ...mappedTask, durationMinutes: 0 }).durationMinutes, 0, 'zero remains valid per the Task API contract')
})

test('fetching tasks persists overdue unscheduled TODO and IN_PROGRESS as canonical DONE with their deadline and fields', async () => {
  for (const status of ['TODO', 'IN_PROGRESS']) {
    const task = deadlineTask(`auto-done-${status}`, {
      status,
      title: `Preserved ${status} title`,
      description: `Preserved ${status} description`,
      durationMinutes: 105,
      sortKey: `preserved-${status}`,
    })
    const fixture = await createTaskStoreFixture([task])

    await fixture.taskStore.fetchTasks()

    const stored = await fixture.repository.read('TASK', task.id)
    const mutations = await fixture.repository.listPending('TASK')
    assert.equal(stored.value.status, 'DONE', 'the durable resource must use the canonical completed status')
    assert.equal(stored.value.dueAt, task.dueAt, 'automatic completion must retain the original deadline')
    assert.equal(stored.value.scheduledAt, undefined)
    assert.equal(stored.value.title, task.title)
    assert.equal(stored.value.description, task.description)
    assert.equal(stored.value.durationMinutes, task.durationMinutes)
    assert.equal(stored.value.sortKey, task.sortKey)
    assert.equal(stored.value.subjectId, task.subjectId)
    assert.equal(stored.version, task.version)
    assert.equal(mutations.length, 1)
    assert.equal(mutations[0].resourceId, task.id)
    assert.equal(mutations[0].mutationType, 'UPDATE')
    assert.equal(mutations[0].baseVersion, task.version)
    assert.equal(mutations[0].payload.status, 'DONE')
    assert.equal(mutations[0].payload.dueAt, task.dueAt)
    assert.equal(mutations[0].payload.title, task.title)
    assert.equal(fixture.taskStore.allTasks.find((candidate) => candidate.id === task.id).status, 'completed')
    assert.ok(fixture.requestedSyncs.includes('write'), 'a durable DONE mutation must request background sync')
  }
})

test('fetching tasks leaves ineligible deadlines and still-running scheduled tasks unchanged', async () => {
  const now = Date.now()
  const records = [
    deadlineTask('future-deadline', { dueAt: new Date(now + 60 * 60_000).toISOString() }),
    deadlineTask('empty-deadline', { dueAt: undefined }),
    deadlineTask('invalid-deadline', { dueAt: 'not-an-instant' }),
    deadlineTask('already-done', { status: 'DONE' }),
    deadlineTask('cancelled', { status: 'CANCELLED' }),
    deadlineTask('scheduled-still-running', {
      scheduledAt: new Date(now - 15 * 60_000).toISOString(),
      dueAt: new Date(now - 60 * 60_000).toISOString(),
      durationMinutes: 60,
    }),
  ]
  const fixture = await createTaskStoreFixture(records)

  await fixture.taskStore.fetchTasks()

  assert.deepEqual(await fixture.repository.listPending('TASK'), [])
  for (const record of records) {
    const stored = await fixture.repository.read('TASK', record.id)
    assert.equal(stored.value.status, record.status, `${record.id} must keep its existing status`)
    assert.equal(stored.value.dueAt, record.dueAt, `${record.id} must keep its deadline value`)
    assert.equal(stored.value.scheduledAt, record.scheduledAt, `${record.id} must keep its schedule value`)
  }
})

test('re-reading an overdue candidate respects a newer deadline, schedule, cancellation, or deletion', async () => {
  const now = Date.now()
  const records = [
    deadlineTask('deadline-extended'),
    deadlineTask('new-schedule'),
    deadlineTask('newly-cancelled'),
    deadlineTask('newly-deleted'),
  ]
  const changes = new Map([
    [records[0].id, { ...records[0], dueAt: new Date(now + 60 * 60_000).toISOString() }],
    [records[1].id, { ...records[1], scheduledAt: new Date(now + 2 * 24 * 60 * 60_000).toISOString(), version: records[1].version + 1 }],
    [records[2].id, { ...records[2], status: 'CANCELLED', version: records[2].version + 1 }],
    [records[3].id, { ...records[3], deletedAt: new Date(now).toISOString(), version: records[3].version + 1 }],
  ])
  const fixture = await createTaskStoreFixture(records)
  const originalRead = fixture.repository.read.bind(fixture.repository)
  const originalUpsertFromSync = fixture.repository.upsertFromSync.bind(fixture.repository)
  const rereadIds = []

  fixture.repository.read = async (resourceType, resourceId) => {
    const changed = resourceType === 'TASK' ? changes.get(resourceId) : undefined
    if (changed) {
      changes.delete(resourceId)
      rereadIds.push(resourceId)
      const applied = await originalUpsertFromSync('TASK', resourceId, changed, {
        version: changed.version,
        deletedAt: changed.deletedAt,
        syncStatus: 'synced',
      })
      assert.equal(applied, true, 'the simulated remote projection must be applied before the recovery read')
    }
    return originalRead(resourceType, resourceId)
  }

  await fixture.taskStore.fetchTasks()
  await fixture.taskStore.loadLocalTasks()

  assert.deepEqual(rereadIds.sort(), records.map((record) => record.id).sort(), 'each overdue snapshot candidate must be re-read')
  assert.deepEqual(await fixture.repository.listPending('TASK'), [], 'stale candidates must not create local DONE mutations')
  assert.equal((await fixture.repository.read('TASK', records[0].id)).value.dueAt, changes.get(records[0].id)?.dueAt ?? new Date(now + 60 * 60_000).toISOString())
  assert.equal((await fixture.repository.read('TASK', records[0].id)).value.status, 'TODO')
  assert.equal((await fixture.repository.read('TASK', records[1].id)).value.scheduledAt, records[1] && new Date(now + 2 * 24 * 60 * 60_000).toISOString())
  assert.equal((await fixture.repository.read('TASK', records[1].id)).value.status, 'TODO')
  assert.equal((await fixture.repository.read('TASK', records[2].id)).value.status, 'CANCELLED')
  assert.ok((await fixture.repository.read('TASK', records[3].id)).deletedAt)
  assert.equal(fixture.taskStore.allTasks.some((task) => task.id === records[3].id), false, 'deleted projections must stay hidden')
})

test('real subject cascade tombstones fence automatic completion at read and commit boundaries', async (t) => {
  for (const scheduled of [false, true]) {
    for (const racePoint of ['during-read', 'before-commit']) {
      await t.test(`${racePoint}; ${scheduled ? 'scheduled' : 'unscheduled'} task`, async () => {
        const task = deadlineTask(`cascade-${racePoint}-${scheduled}`, {
          scheduledAt: scheduled
            ? new Date(Date.now() - (75 + 60) * 60_000).toISOString()
            : undefined,
        })
        const fixture = await createTaskStoreFixture([task])
        const originalRead = fixture.repository.read.bind(fixture.repository)
        const originalCommitMutation = fixture.repository.commitMutation.bind(fixture.repository)
        const cascadeAt = new Date().toISOString()
        let cascadeApplied = false

        const applyCascade = async () => {
          const impacted = await fixture.repository.tombstoneSubjectChildren(task.subjectId, cascadeAt)
          assert.ok(impacted.some((resource) => resource.resourceType === 'TASK' && resource.id === task.id))
          cascadeApplied = true
        }

        if (racePoint === 'during-read') {
          fixture.repository.read = async (resourceType, resourceId) => {
            if (!cascadeApplied && resourceType === 'TASK' && resourceId === task.id) await applyCascade()
            return originalRead(resourceType, resourceId)
          }
        } else {
          fixture.repository.commitMutation = async (input) => {
            if (!cascadeApplied && input.resourceType === 'TASK' && input.resourceId === task.id) await applyCascade()
            return originalCommitMutation(input)
          }
        }

        await fixture.taskStore.fetchTasks()

        const stored = await originalRead('TASK', task.id)
        assert.ok(cascadeApplied, 'the real subject cascade must run in the selected race window')
        const pending = (await fixture.repository.listPending('TASK')).map(({ resourceId, payload }) => ({ resourceId, payload }))
        await fixture.taskStore.loadLocalTasks()
        assert.deepEqual({
          deletedAt: stored.deletedAt,
          version: stored.version,
          status: stored.value.status,
          pending,
          visibleAfterRehydrate: fixture.taskStore.allTasks.some((candidate) => candidate.id === task.id),
        }, {
          deletedAt: cascadeAt,
          version: task.version,
          status: task.status,
          pending: [],
          visibleAfterRehydrate: false,
        }, 'automatic completion must preserve the real cascade tombstone without adding DONE to the outbox or showing the task again')
      })
    }
  }
})

test('a failed task commit does not starve later tasks and a later fetch retries once without duplicating DONE', async () => {
  const first = deadlineTask('commit-retry-first')
  const second = deadlineTask('commit-retry-second', { status: 'IN_PROGRESS' })
  const fixture = await createTaskStoreFixture([first, second])
  const originalCommitMutation = fixture.repository.commitMutation.bind(fixture.repository)
  const attempts = new Map()

  fixture.repository.commitMutation = async (input) => {
    const count = (attempts.get(input.resourceId) ?? 0) + 1
    attempts.set(input.resourceId, count)
    if (input.resourceId === first.id && count === 1) throw new Error('TASK_LOCAL_COMMIT_FAILED')
    return originalCommitMutation(input)
  }

  await fixture.taskStore.fetchTasks()

  assert.equal((await fixture.repository.read('TASK', first.id)).value.status, 'TODO')
  assert.equal((await fixture.repository.read('TASK', second.id)).value.status, 'DONE', 'a first-row failure must not stop later task commits')
  assert.deepEqual((await fixture.repository.listPending('TASK')).map((mutation) => mutation.resourceId), [second.id])

  await fixture.taskStore.fetchTasks()
  await fixture.taskStore.fetchTasks()

  assert.equal((await fixture.repository.read('TASK', first.id)).value.status, 'DONE', 'a later task check must retry the failed commit')
  assert.equal(attempts.get(first.id), 2)
  assert.equal(attempts.get(second.id), 1, 'already-DONE tasks must not be committed again')
  assert.equal((await fixture.repository.listPending('TASK')).length, 2, 'each task must have exactly one pending DONE mutation')
})

test('date-only task deadlines become local end of day in Repository records and outbox payloads', async () => {
  const fixture = await createTaskStoreFixture([])
  await fixture.taskStore.fetchTasks()
  const dateOnly = '2099-10-06'
  const expectedLocalEnd = new Date(2099, 9, 6, 23, 59, 59, 999).toISOString()

  const createdId = await fixture.taskStore.addTask({
    subjectId: 'deadline-subject',
    title: 'Created with a date-only deadline',
    dueAt: dateOnly,
    durationMinutes: 30,
  })
  const created = await fixture.repository.read('TASK', createdId)
  assert.equal(created?.value.dueAt, expectedLocalEnd)
  const createMutation = (await fixture.repository.listPending('TASK')).find((item) => item.resourceId === createdId)
  assert.equal(createMutation?.payload.dueAt, expectedLocalEnd)

  await fixture.taskStore.updateTaskDetails(createdId, { title: 'Edited without changing the deadline' })
  const unchangedEdit = await fixture.repository.read('TASK', createdId)
  assert.equal(unchangedEdit?.value.dueAt, expectedLocalEnd)

  await fixture.taskStore.updateTaskDetails(createdId, { dueAt: dateOnly })
  const edited = await fixture.repository.read('TASK', createdId)
  assert.equal(edited?.value.dueAt, expectedLocalEnd)
  const editMutation = (await fixture.repository.listPending('TASK')).find((item) => item.resourceId === createdId)
  assert.equal(editMutation?.payload.dueAt, expectedLocalEnd)

  const explicitOffset = '2099-10-06T23:59:59.999-05:00'
  const explicitId = await fixture.taskStore.addTask({
    subjectId: 'deadline-subject',
    title: 'Created with an explicit instant',
    dueAt: explicitOffset,
    durationMinutes: 30,
  })
  const explicit = await fixture.repository.read('TASK', explicitId)
  assert.equal(explicit?.value.dueAt, new Date(explicitOffset).toISOString())
})


test('status changes retain the exact scheduled date across natural weeks instead of reparsing the display time', async (t) => {
  const scheduledAt = new Date('2099-11-01T10:00:00').toISOString();
  const dueAt = new Date('2099-11-01T13:00:00').toISOString();
  for (const [before, target, canonical] of [['TODO', 'learning', 'IN_PROGRESS'], ['CANCELLED', 'pending', 'TODO']]) {
    await t.test(`${before} to ${target}`, async () => {
      const task = deadlineTask(`status-fixed-week-${before}`, { status: before, scheduledAt, dueAt, durationMinutes: 30 });
      const fixture = await createTaskStoreFixture([task]);
      await fixture.taskStore.fetchTasks();
      await fixture.taskStore.updateTaskStatus(task.id, target);
      const saved = await fixture.repository.read('TASK', task.id);
      assert.equal(saved.value.scheduledAt, scheduledAt, 'a status-only edit must preserve the original full instant');
      assert.equal(saved.value.status, canonical);
      assert.equal(saved.value.dueAt, dueAt);
      const [mutation] = await fixture.repository.listPending('TASK');
      assert.equal(mutation.mutationType, 'UPDATE');
      assert.equal(mutation.payload.scheduledAt, scheduledAt);
    });
  }
});


test('unscheduleTask and scheduleTask persist ordinary UPDATE mutations and protect completed tasks', async () => {
  const task = deadlineTask('unschedule-queue-task', {
    status: 'TODO',
    scheduledAt: '2099-10-06T10:00:00.000Z',
    dueAt: '2099-10-06T18:00:00.000Z',
    durationMinutes: 30,
    version: 2,
  })
  const fixture = await createTaskStoreFixture([task])
  await fixture.taskStore.fetchTasks()

  const completedTask = deadlineTask('completed-scheduled', {
    status: 'DONE',
    scheduledAt: '2099-10-06T09:00:00.000Z',
    dueAt: '2099-10-06T18:00:00.000Z',
    durationMinutes: 30,
    version: 1,
  })
  await fixture.repository.upsert('TASK', completedTask.id, completedTask, { version: 1, syncStatus: 'synced' })
  await fixture.taskStore.fetchTasks()
  await assert.rejects(
    () => fixture.taskStore.unscheduleTask(completedTask.id),
    /已完成的排期任务已固定/,
    'completed scheduled task must reject unscheduling',
  )

  await fixture.taskStore.unscheduleTask(task.id)
  const localRow = await fixture.repository.read('TASK', task.id)
  assert.equal(localRow.value.scheduledAt, undefined, 'local entity projection must clear scheduledAt')
  const [unscheduleMutation] = await fixture.repository.listPending('TASK')
  assert.equal(unscheduleMutation.mutationType, 'UPDATE')
  assert.equal(unscheduleMutation.resourceId, task.id)
  assert.equal(unscheduleMutation.baseVersion, 2)
  assert.equal(unscheduleMutation.payload.scheduledAt, null)

  assert.ok(fixture.taskStore.pendingTasks.some((t) => t.id === task.id))
  assert.ok(!fixture.taskStore.timeSlots.some((slot) => slot.task?.id === task.id))

  const nextSlotIso = new Date('2099-10-06T14:00:00').toISOString()
  await fixture.taskStore.scheduleTask(task.id, nextSlotIso, 60)
  const rescheduledRow = await fixture.repository.read('TASK', task.id)
  const projectedTask = fixture.taskStore.allTasks.find((t) => t.id === task.id)
  assert.equal(projectedTask?.scheduledAt, nextSlotIso)
  assert.equal(projectedTask?.durationMinutes, 60)
  assert.equal(rescheduledRow?.value?.scheduledAt, nextSlotIso)

  const pendingMutations = await fixture.repository.listPending('TASK')
  assert.equal(pendingMutations.length, 1)
  assert.equal(pendingMutations[0].mutationType, 'UPDATE')
  assert.equal(pendingMutations[0].payload.scheduledAt, nextSlotIso)
})

test('scheduleTask rejects past times, allows overlaps and ignored deadlines, and addTask supports optional subject and location', async () => {
  const fixture = await createTaskStoreFixture([])
  await fixture.taskStore.fetchTasks()

  const futureStart = new Date('2099-11-10T10:00:00').toISOString()
  const overlappingStart = new Date('2099-11-10T10:15:00').toISOString()
  const createdId = await fixture.taskStore.addTask({
    title: 'Free block without subject',
    location: 'Library 3F',
    scheduledAt: futureStart,
    durationMinutes: 60,
  })
  const created = fixture.taskStore.allTasks.find((t) => t.id === createdId)
  assert.equal(created?.subjectId, '')
  assert.equal(created?.location, 'Library 3F')

  const createdRow = await fixture.repository.read('TASK', createdId)
  assert.equal(createdRow.value.subjectId, undefined)
  assert.equal(createdRow.value.location, 'Library 3F')

  // Second task overlapping the same slot is allowed freely
  const secondId = await fixture.taskStore.addTask({
    title: 'Overlapping task with past dueAt',
    dueAt: '2099-11-10T09:00:00.000Z',
    durationMinutes: 45,
  })
  await fixture.taskStore.scheduleTask(secondId, overlappingStart, 45)
  assert.equal(fixture.taskStore.allTasks.find((t) => t.id === secondId)?.scheduledAt, overlappingStart)

  // Clearing optional fields via null passes cleanly through updateTaskDetails
  await fixture.taskStore.updateTaskDetails(createdId, { location: null, dueAt: null })
  assert.equal(fixture.taskStore.allTasks.find((t) => t.id === createdId)?.location, undefined)

  // Past time rejection (< now)
  const pastStart = new Date(Date.now() - 10 * 60_000).toISOString()
  await assert.rejects(
    () => fixture.taskStore.scheduleTask(createdId, pastStart, 30),
    /不能排期到过去的时间/,
  )
  await assert.rejects(
    () => fixture.taskStore.updateTaskDetails(createdId, { scheduledAt: pastStart }),
    /不能排期到过去的时间/,
  )

  // Completed / cancelled / locked tasks cannot change schedule via scheduleTask or updateTaskDetails
  const doneTask = deadlineTask('done-locked', {
    status: 'DONE',
    scheduledAt: futureStart,
    dueAt: null,
    durationMinutes: 30,
    version: 1,
  })
  await fixture.repository.upsert('TASK', doneTask.id, doneTask, { version: 1, syncStatus: 'synced' })
  await fixture.taskStore.loadLocalTasks()
  await assert.rejects(() => fixture.taskStore.scheduleTask(doneTask.id, overlappingStart, 45), /已完成或已锁定的任务不能调整排期/)
  await assert.rejects(() => fixture.taskStore.updateTaskDetails(doneTask.id, { scheduledAt: overlappingStart }), /已完成或已锁定的任务不能调整排期/)
})

test('taskSchedulePlanner computes side-by-side columns, overlapping task titles, and next future free slot', async () => {
  const {
    layoutDayEvents,
    findOverlappingActiveTasks,
    findNextFreeSlot,
    formatDateTimeRangeSummary,
  } = await import('../src/services/taskSchedulePlanner.ts')

  const layout = layoutDayEvents([
    { id: 'a', startMin: 540, endMin: 660 },
    { id: 'b', startMin: 570, endMin: 630 },
    { id: 'c', startMin: 630, endMin: 690 },
    { id: 'd', startMin: 720, endMin: 780 },
  ])
  const byId = Object.fromEntries(layout.map((item) => [item.id, item]))
  assert.deepEqual([byId.a.colIndex, byId.a.colCount], [0, 2])
  assert.deepEqual([byId.b.colIndex, byId.b.colCount], [1, 2])
  assert.deepEqual([byId.c.colIndex, byId.c.colCount], [1, 2])
  assert.deepEqual([byId.d.colIndex, byId.d.colCount], [0, 1])

  const now = new Date('2099-11-10T10:07:00')
  const occupied = new Date('2099-11-10T10:15:00').toISOString()
  const tasks = [
    { id: 'busy', title: 'Morning Review', status: 'scheduled', scheduledAt: occupied, durationMinutes: 30 },
    { id: 'cancelled', title: 'Cancelled Block', status: 'cancelled', scheduledAt: occupied, durationMinutes: 60 },
  ]
  const overlaps = findOverlappingActiveTasks(tasks, new Date('2099-11-10T10:30:00').toISOString(), 30)
  assert.deepEqual(overlaps, [{ id: 'busy', title: 'Morning Review' }])

  const free = findNextFreeSlot(tasks, 45, now)
  assert.equal(new Date(free.scheduledAt).getHours(), 10)
  assert.equal(new Date(free.scheduledAt).getMinutes(), 45)
  assert.ok(formatDateTimeRangeSummary(free.scheduledAt, 45).includes('10:45'))
})


test('deleting a future scheduled task preserves its canonical date instead of converting its display clock', async () => {
  const scheduledAt = '2099-12-15T09:30:00.000Z'
  const fixture = await createTaskStoreFixture([{ id: 'future-delete', subjectId: 'subject', title: 'Future',
    description: '', status: 'TODO', scheduledAt, durationMinutes: 30, version: 1, deletedAt: null }])
  await fixture.taskStore.loadLocalTasks()
  await fixture.taskStore.deleteTask('future-delete')
  const row = await fixture.repository.read('TASK', 'future-delete')
  assert.equal(row.value.scheduledAt, scheduledAt)
  assert.ok(row.deletedAt)
})

test('subscribeProjectionChange suppresses rejected overdue tasks across concurrent reloads and resumes when version changes', async () => {
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  // Seed future task initially, then advance to overdue after initial fetch so we control rejection reload timing
  const futureTask = deadlineTask('rejected-overdue', {
    status: 'TODO',
    dueAt: '2099-10-06T18:00:00.000Z',
    version: 1,
  })
  const fixture = await createTaskStoreFixture([futureTask])
  await fixture.taskStore.fetchTasks()

  const overdueV2 = {
    ...futureTask,
    dueAt: new Date(Date.now() - 60_000).toISOString(),
    version: 2,
  }
  await fixture.repository.upsert('TASK', overdueV2.id, overdueV2, { version: 2, syncStatus: 'synced' })

  // Intercept repository.list once to simulate an overlapping recoverOverdueTasks() call while loadLocalTasks() awaits
  const origList = fixture.repository.list.bind(fixture.repository)
  let releaseList
  let gateList = true
  fixture.repository.list = async (...args) => {
    if (gateList) {
      gateList = false
      await new Promise((resolve) => { releaseList = resolve })
    }
    return origList(...args)
  }

  publishProjectionChange({
    resourceTypes: new Set(['TASK']),
    rejectedTaskIds: new Set([overdueV2.id]),
  })
  await new Promise((resolve) => setTimeout(resolve, 0))

  // Overlapping fetchTasks() while rejected-event loadLocalTasks() is awaiting must NOT queue a retry mutation
  await fixture.taskStore.fetchTasks()
  assert.deepEqual(await fixture.repository.listPending('TASK'), [])

  // Release post-snapshot v2 reload: authoritative v2 is fingerprinted after reload and stays suppressed
  releaseList?.()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(await fixture.repository.listPending('TASK'), [])

  // When server advances the task to v3 without a rejection event, suppression lifts cleanly
  const overdueV3 = { ...overdueV2, version: 3 }
  await fixture.repository.upsert('TASK', overdueV3.id, overdueV3, { version: 3, syncStatus: 'synced' })
  publishProjectionChange({ resourceTypes: new Set(['TASK']) })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const pendingAfterBump = await fixture.repository.listPending('TASK')
  assert.equal(pendingAfterBump.length, 1)
  assert.equal(pendingAfterBump[0].resourceId, overdueV3.id)
  assert.equal(pendingAfterBump[0].baseVersion, 3)
  assert.equal(pendingAfterBump[0].payload.status, 'DONE')
})

test('T-C1: auth switch fences queued writes, resets loading/overdue suppression, and skips unauthenticated online refreshes', async () => {
  const suffix = ++deadlineFixtureNumber
  const userA = `task-auth-a-${suffix}`
  const devA = `task-dev-a-${suffix}`
  const userB = `task-auth-b-${suffix}`
  const devB = `task-dev-b-${suffix}`

  const origWindow = globalThis.window
  const origDocument = globalThis.document
  const windowListeners = new Map()
  const docListeners = new Map()
  globalThis.window = {
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { windowListeners.get(type)?.delete(fn) },
  }
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn) },
  }

  try {
    const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
    setActivePinia(createPinia())
    const authStore = useAuthStore()
    const syncStore = useSyncStore()
    let syncReadCount = 0
    syncStore.requestBackgroundSync = (reason) => {
      if (reason === 'read') syncReadCount += 1
    }

    authStore.user = { id: userA, email: `${userA}@example.test` }
    authStore.tokens = { accessToken: 'tok-a', refreshToken: 'ref-a' }
    authStore.authStatus = 'authenticated'
    authStore.serverDeviceId = devA

    const repoA = await getLocalRepository(userA, devA)
    const repoB = await getLocalRepository(userB, devB)
    const futureA = deadlineTask('auth-task-a', {
      status: 'TODO',
      dueAt: '2099-10-06T18:00:00.000Z',
      version: 1,
    })
    await repoA.upsert('TASK', futureA.id, futureA, { version: 1, syncStatus: 'synced' })

    const onlineBeforeTaskStore = windowListeners.get('online')?.size ?? 0
    const focusBeforeTaskStore = windowListeners.get('focus')?.size ?? 0
    const visibilityBeforeTaskStore = docListeners.get('visibilitychange')?.size ?? 0
    const taskStore = useTaskStore()
    try {
      await taskStore.fetchTasks()

      // Seed an overdue suppression entry on Account A before switching to Account B
      const overdueA = { ...futureA, dueAt: new Date(Date.now() - 60_000).toISOString(), version: 2 }
      await repoA.upsert('TASK', overdueA.id, overdueA, { version: 2, syncStatus: 'synced' })
      publishProjectionChange({ resourceTypes: new Set(['TASK']), rejectedTaskIds: new Set([overdueA.id]) })
      await new Promise((resolve) => setTimeout(resolve, 15))

      // Hold the mutation queue on Account A, then queue addTask + updateTaskDetails before auth switches
      let releaseHold
      const origCommitA = repoA.commitMutation.bind(repoA)
      repoA.commitMutation = async (input) => {
        await new Promise((resolve) => { releaseHold = resolve })
        return origCommitA(input)
      }

      const blockingWrite = taskStore.updateTaskDetails(futureA.id, { title: 'Hold Queue A' })
      await new Promise((resolve) => setTimeout(resolve, 10))
      const queuedAdd = taskStore.addTask({ title: 'Stale Create A', durationMinutes: 30 })
      const queuedEdit = taskStore.updateTaskDetails(futureA.id, { title: 'Stale Edit A' })

      // Simulate logout + switch to Account B synchronously
      taskStore.isLoading = true
      authStore.user = { id: userB, email: `${userB}@example.test` }
      authStore.serverDeviceId = devB
      authStore.loginGeneration = Symbol('auth-b')

      // loginGeneration sync watcher must immediately clear loading and state
      assert.equal(taskStore.isLoading, false)
      assert.equal(taskStore.allTasks.length, 0)

      releaseHold?.()
      await blockingWrite.catch(() => {})
      await assert.rejects(() => queuedAdd, /登录状态已切换/)
      await assert.rejects(() => queuedEdit, /登录状态已切换/)

      // Account B's repository and in-memory store remain untouched by Account A's queued mutations
      assert.deepEqual(await repoB.listPending('TASK'), [])
      assert.deepEqual(await repoB.list('TASK', { includeDeleted: false }), [])
      assert.equal(taskStore.allTasks.length, 0)

      // Online listener does not fetch or error when unauthenticated
      authStore.authStatus = 'unauthenticated'
      authStore.user = null
      authStore.tokens = null
      authStore.serverDeviceId = null
      const beforeReads = syncReadCount
      for (const fn of windowListeners.get('online') ?? []) fn()
      await new Promise((resolve) => setTimeout(resolve, 15))
      assert.equal(syncReadCount, beforeReads)
      assert.equal(taskStore.lastError, null)
    } finally {
      taskStore.$dispose()
      assert.equal(windowListeners.get('online')?.size ?? 0, onlineBeforeTaskStore, 'online listener must be cleaned up onScopeDispose')
      assert.equal(windowListeners.get('focus')?.size ?? 0, focusBeforeTaskStore, 'focus listener must be cleaned up onScopeDispose')
      assert.equal(docListeners.get('visibilitychange')?.size ?? 0, visibilityBeforeTaskStore, 'visibilitychange listener must be cleaned up onScopeDispose')
    }
  } finally {
    globalThis.window = origWindow
    globalThis.document = origDocument
  }
})

test('T-H1 & T-H2 & T-H5: instant-equivalent scheduledAt updates duration cleanly, ended slots lock scheduling/unscheduling, and missing tasks error', async () => {
  const now = Date.now()
  const runningStartMs = now - 15 * 60_000
  const runningStartIso = new Date(runningStartMs).toISOString()
  // Omit millisecond fraction ('.000Z' -> 'Z') to simulate server-formatted ISO string
  const runningServerFormat = runningStartIso.replace('.000Z', 'Z')
  const runningTask = deadlineTask('running-task', {
    status: 'IN_PROGRESS',
    scheduledAt: runningServerFormat,
    durationMinutes: 60,
    version: 3,
  })
  const endedUncompletedTask = deadlineTask('ended-uncompleted', {
    status: 'IN_PROGRESS',
    scheduledAt: new Date(now - 90 * 60_000).toISOString(),
    durationMinutes: 30,
    version: 4,
  })
  const fixture = await createTaskStoreFixture([runningTask, endedUncompletedTask])
  await fixture.taskStore.loadLocalTasks()

  // T-H1: passing an equivalent instant with '.000Z' while extending duration must succeed and preserve original timestamp
  await fixture.taskStore.updateTaskDetails(runningTask.id, {
    scheduledAt: runningStartIso,
    durationMinutes: 90,
  })
  const updatedRunning = await fixture.repository.read('TASK', runningTask.id)
  assert.equal(updatedRunning.value.durationMinutes, 90)
  assert.equal(updatedRunning.value.scheduledAt, runningServerFormat)

  // T-H1 / T-M3: shortening an in-progress task so its end time falls in the past must reject
  await assert.rejects(
    () => fixture.taskStore.updateTaskDetails(runningTask.id, { durationMinutes: 5 }),
    /结束时间不能早于当前时间/,
  )

  // T-H2: ended active task rejects scheduleTask, schedule/duration edits, and unscheduleTask
  const nextFuture = new Date(now + 3 * 60 * 60_000).toISOString()
  await assert.rejects(
    () => fixture.taskStore.scheduleTask(endedUncompletedTask.id, nextFuture, 30),
    /已完成或已锁定的任务不能调整排期/,
  )
  await assert.rejects(
    () => fixture.taskStore.updateTaskDetails(endedUncompletedTask.id, { durationMinutes: 45 }),
    /已完成或已锁定的任务不能调整排期/,
  )
  await assert.rejects(
    () => fixture.taskStore.unscheduleTask(endedUncompletedTask.id),
    /已结束或已取消的排期任务不能移回待办/,
  )
  // Metadata-only edit and completion on ended active task remain permitted
  await fixture.taskStore.updateTaskDetails(endedUncompletedTask.id, { title: 'Retrospective note' })
  assert.equal((await fixture.repository.read('TASK', endedUncompletedTask.id)).value.title, 'Retrospective note')
  await fixture.taskStore.updateTaskStatus(endedUncompletedTask.id, 'completed')
  assert.equal((await fixture.repository.read('TASK', endedUncompletedTask.id)).value.status, 'DONE')

  // T-H5: missing task IDs reject explicitly instead of silently no-oping
  for (const op of [
    () => fixture.taskStore.updateTaskStatus('missing-id', 'completed'),
    () => fixture.taskStore.scheduleTask('missing-id', nextFuture, 30),
    () => fixture.taskStore.updateTaskDetails('missing-id', { title: 'Ghost' }),
    () => fixture.taskStore.unscheduleTask('missing-id'),
    () => fixture.taskStore.deleteTask('missing-id'),
  ]) {
    await assert.rejects(op, /任务已不存在或已被删除/)
  }
})

test('T-H6 & T-M5 & T-L3: monotonic loadSeq prevents stale read overwrite, edits retain createdAt/updatedAt, and pending+conflict skips recovery', async () => {
  const createdAt = '2026-09-01T08:00:00.000Z'
  const updatedAt = '2026-09-02T09:00:00.000Z'
  const baseTask = deadlineTask('seq-task', {
    status: 'TODO',
    dueAt: '2099-10-06T18:00:00.000Z',
    createdAt,
    updatedAt,
    version: 2,
  })
  const overdueConflictTask = deadlineTask('pending-then-conflict', {
    status: 'TODO',
    dueAt: new Date(Date.now() - 120_000).toISOString(),
    version: 5,
  })
  const fixture = await createTaskStoreFixture([baseTask, overdueConflictTask])
  await fixture.taskStore.loadLocalTasks()

  // Seed unresolved queue where a pending mutation appears BEFORE a conflict mutation for the same task
  const origListUnresolved = fixture.repository.listUnresolved.bind(fixture.repository)
  let commitAttemptsOnConflict = 0
  const origCommit = fixture.repository.commitMutation.bind(fixture.repository)
  fixture.repository.commitMutation = async (input) => {
    if (input.resourceId === overdueConflictTask.id) commitAttemptsOnConflict += 1
    return origCommit(input)
  }
  fixture.repository.listUnresolved = async (resourceType) => {
    const real = await origListUnresolved(resourceType)
    return [
      { resourceType: 'TASK', resourceId: overdueConflictTask.id, status: 'pending' },
      { resourceType: 'TASK', resourceId: overdueConflictTask.id, status: 'conflict' },
      ...real,
    ]
  }

  // Intercept repo.list to stall a concurrent loadLocalTasks() while a new task is created
  const origList = fixture.repository.list.bind(fixture.repository)
  let releaseSlowRead
  let gateSlowRead = true
  fixture.repository.list = async (...args) => {
    if (gateSlowRead) {
      gateSlowRead = false
      await new Promise((resolve) => { releaseSlowRead = resolve })
    }
    return origList(...args)
  }

  const slowLoad = fixture.taskStore.loadLocalTasks()
  await new Promise((resolve) => setTimeout(resolve, 0))

  // Local create commits while slow read is in flight
  const freshId = await fixture.taskStore.addTask({ title: 'Fresh during slow read', durationMinutes: 30 })
  assert.ok(fixture.taskStore.allTasks.some((t) => t.id === freshId))

  // Restore normal list and release the stale slow read: must NOT wipe freshId from allTasks
  releaseSlowRead?.()
  await slowLoad
  assert.ok(fixture.taskStore.allTasks.some((t) => t.id === freshId), 'stale loadLocalTasks must not overwrite newer local create')

  // T-M5: createdAt/updatedAt remain preserved after local updateTaskDetails
  await fixture.taskStore.updateTaskDetails(baseTask.id, { title: 'Preserve timestamps' })
  const projectedBase = fixture.taskStore.allTasks.find((t) => t.id === baseTask.id)
  const storedBase = await fixture.repository.read('TASK', baseTask.id)
  assert.equal(projectedBase?.createdAt, createdAt)
  assert.equal(projectedBase?.updatedAt, updatedAt)
  assert.equal(storedBase.value.createdAt, createdAt)
  assert.equal(storedBase.value.updatedAt, updatedAt)

  // T-L3: fetchTasks / recoverOverdueTasks skips overdueConflictTask because a non-pending mutation follows the pending one
  await fixture.taskStore.fetchTasks()
  assert.equal(commitAttemptsOnConflict, 0)
})

test('origin=reset projection event clears task store suppression caches, error state, and stale tasks', async () => {
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const overdueTask = deadlineTask('reset-overdue', {
    status: 'TODO',
    dueAt: new Date(Date.now() - 60_000).toISOString(),
    version: 1,
  })
  const fixture = await createTaskStoreFixture([overdueTask])
  try {
    await fixture.taskStore.loadLocalTasks()

    // Seed a rejected overdue suppression and an error
    publishProjectionChange({
      resourceTypes: new Set(['TASK']),
      rejectedTaskIds: new Set([overdueTask.id]),
    })
    await new Promise((resolve) => setTimeout(resolve, 15))
    fixture.taskStore.lastError = 'stale task error'

    // Simulate offline reset wiping DB rows and emitting origin: 'reset'
    await fixture.repository.tombstone('TASK', overdueTask.id, {
      version: 1,
      deletedAt: new Date().toISOString(),
      syncStatus: 'synced',
    })
    publishProjectionChange({
      resourceTypes: new Set(['TASK']),
      origin: 'reset',
    })
    await new Promise((resolve) => setTimeout(resolve, 15))

    assert.equal(fixture.taskStore.lastError, null)
    assert.deepEqual(fixture.taskStore.allTasks, [])

    // After reset, importing a fresh overdue task at the same version 1 is no longer suppressed
    await fixture.repository.upsert('TASK', 'fresh-after-reset', {
      ...overdueTask,
      id: 'fresh-after-reset',
      version: 1,
    }, { version: 1, syncStatus: 'synced' })
    await fixture.taskStore.fetchTasks()
    const pending = await fixture.repository.listPending('TASK')
    assert.equal(pending.some((item) => item.resourceId === 'fresh-after-reset'), true)
  } finally {
    if (activeFixturePinia) {
      disposePinia(activeFixturePinia)
      activeFixturePinia = null
    }
  }
})

test('concurrent loadLocalTasks resolves superseded calls with the newer scope load instead of stale empty state', async () => {
  const firstTask = deadlineTask('overlap-1', { scheduledAt: undefined, dueAt: undefined })
  const secondTask = deadlineTask('overlap-2', { scheduledAt: undefined, dueAt: undefined })
  const fixture = await createTaskStoreFixture([firstTask])
  try {
    const origList = fixture.repository.list.bind(fixture.repository)
    let releaseFirstRead
    let firstReadStartedResolve
    const firstReadStarted = new Promise((resolve) => { firstReadStartedResolve = resolve })
    let listCallCount = 0
    fixture.repository.list = async (...args) => {
      listCallCount += 1
      if (listCallCount === 1) {
        firstReadStartedResolve()
        await new Promise((resolve) => { releaseFirstRead = resolve })
      }
      return origList(...args)
    }

    const firstLoad = fixture.taskStore.loadLocalTasks()
    await firstReadStarted
    await fixture.repository.upsert('TASK', secondTask.id, secondTask, {
      version: secondTask.version,
      syncStatus: 'synced',
    })
    const secondLoad = fixture.taskStore.loadLocalTasks()
    const secondResult = await secondLoad
    assert.deepEqual(secondResult.map((t) => t.id).sort(), ['overlap-1', 'overlap-2'])

    releaseFirstRead?.()
    const firstResult = await firstLoad
    assert.deepEqual(firstResult.map((t) => t.id).sort(), ['overlap-1', 'overlap-2'])
    assert.deepEqual(fixture.taskStore.allTasks.map((t) => t.id).sort(), ['overlap-1', 'overlap-2'])

    // Auth switch during an in-flight read must still resolve promptly to empty without waiting on cleared load state
    let releaseSwitchedRead
    let switchedReadStartedResolve
    const switchedReadStarted = new Promise((resolve) => { switchedReadStartedResolve = resolve })
    let gateSwitchedRead = true
    fixture.repository.list = async (...args) => {
      if (gateSwitchedRead) {
        gateSwitchedRead = false
        switchedReadStartedResolve()
        await new Promise((resolve) => { releaseSwitchedRead = resolve })
      }
      return origList(...args)
    }
    const switchedRead = fixture.taskStore.loadLocalTasks()
    await switchedReadStarted
    useAuthStore().loginGeneration = Symbol('switched-auth')
    releaseSwitchedRead?.()
    const resultAfterReset = await switchedRead
    assert.deepEqual(resultAfterReset, [])
  } finally {
    if (activeFixturePinia) {
      disposePinia(activeFixturePinia)
      activeFixturePinia = null
    }
  }
})

test('useTaskStore.persistOffline propagates receipt-advanced version into Pinia and coalesces rapid post-ACK edits (T-F1) and rejects invalid length/NUL fields (T-F2)', async () => {
  const { runSyncCycle } = await import('../src/services/syncCycle.ts')
  const { publishProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const taskId = 'task-rapid-post-ack'
  const initialDto = {
    id: taskId,
    subjectId: null,
    title: 'Initial Task',
    description: '',
    status: 'TODO',
    scheduledAt: null,
    dueAt: null,
    durationMinutes: 30,
    location: null,
    sortKey: '',
    version: 0,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    deletedAt: null,
  }
  const fixture = await createTaskStoreFixture([initialDto])
  try {
    await fixture.taskStore.loadLocalTasks()

    // Edit 1 commits v0 -> v1 locally.
    await fixture.repository.saveCursor('cursor-0', false)
    await fixture.taskStore.updateTaskDetails(taskId, { title: 'Edit 1' })
    const firstPending = await fixture.repository.listPending('TASK')
    assert.equal(firstPending.length, 1)

    // Sync ACKs Edit 1 -> SQLite version advances to 1, but suppress Pinia reload so allTasks still shows version 0.
    const api = {
      async pushChanges(request) {
        return {
          results: request.mutations.map((m) => ({
            clientMutationId: m.clientMutationId,
            decision: 'APPLIED',
            resourceType: m.resourceType,
            resourceId: m.resourceId,
            mutationType: m.mutationType,
            version: 1,
            current: { ...initialDto, title: 'Edit 1', version: 1 },
          })),
        }
      },
      async pullChanges() {
        return { changes: [], nextCursor: 'cursor-1', hasMore: false, resetRequired: false }
      },
      async getSnapshot() {
        throw new Error('UNEXPECTED_SNAPSHOT')
      },
    }
    await runSyncCycle({ repository: fixture.repository, api, serverDeviceId: 'dev-t1' })
    assert.equal(fixture.taskStore.allTasks.find((t) => t.id === taskId)?.version, 0, 'Pinia has not reloaded yet')

    // Edit 2 commits while Pinia still holds v0 -> SQLite advances baseline to v1 and Pinia MUST receive v1.
    await fixture.taskStore.updateTaskDetails(taskId, { title: 'Edit 2' })
    assert.equal(fixture.taskStore.allTasks.find((t) => t.id === taskId)?.version, 1)

    // Edit 3 commits before sync runs -> MUST coalesce cleanly onto Edit 2 with baseVersion 1 (never regressing SQLite version).
    await fixture.taskStore.updateTaskDetails(taskId, { title: 'Edit 3' })
    const coalescedPending = await fixture.repository.listPending('TASK')
    assert.equal(coalescedPending.length, 1)
    assert.equal(coalescedPending[0].baseVersion, 1)
    assert.equal((await fixture.repository.read('TASK', taskId))?.version, 1)
    assert.equal(fixture.taskStore.allTasks.find((t) => t.id === taskId)?.title, 'Edit 3')

    // T-F2: client-side field limits & NUL rejection prevent poisoned outbox entries.
    const mutationCountBefore = (await fixture.repository.listUnresolved('TASK')).length
    await assert.rejects(() => fixture.taskStore.addTask({ title: 'A'.repeat(241) }), /240/)
    await assert.rejects(() => fixture.taskStore.addTask({ title: 'Valid', description: 'B'.repeat(4001) }), /4000/)
    await assert.rejects(() => fixture.taskStore.addTask({ title: 'Valid', location: 'C'.repeat(201) }), /200/)
    await assert.rejects(() => fixture.taskStore.addTask({ title: 'Bad\u0000Title' }), /NUL|非法/)
    await assert.rejects(() => fixture.taskStore.updateTaskDetails(taskId, { title: 'D'.repeat(241) }), /240/)
    await assert.rejects(() => fixture.taskStore.updateTaskDetails(taskId, { title: '\u0001' }), /Title|标题/)
    await assert.rejects(() => fixture.taskStore.updateTaskDetails(taskId, { title: '  \u0007  ' }), /Title|标题/)
    await assert.rejects(() => fixture.taskStore.updateTaskDetails(taskId, { description: 'E\u0000F' }), /NUL|非法/)
    await assert.rejects(() => fixture.taskStore.updateTaskDetails(taskId, { location: 'Room\u00001' }), /NUL|非法/)
    assert.equal((await fixture.repository.listUnresolved('TASK')).length, mutationCountBefore)

    await fixture.taskStore.updateTaskDetails(taskId, { title: '\u0001Clean C0 Title\u0007', location: '\u0002Room 101\u0003' })
    const updatedTask = fixture.taskStore.allTasks.find((t) => t.id === taskId)
    assert.equal(updatedTask?.title, 'Clean C0 Title')
    assert.equal(updatedTask?.location, 'Room 101')

    // Silence unused import warning cleanly if publishProjectionChange wasn't needed
    assert.equal(typeof publishProjectionChange, 'function')
  } finally {
    if (activeFixturePinia) {
      disposePinia(activeFixturePinia)
      activeFixturePinia = null
    }
  }
})
