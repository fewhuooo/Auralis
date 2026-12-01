import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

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

const ts = await import('typescript')
const { createPinia, setActivePinia } = await import('pinia')
const { computeMasteryDistribution, dedupeActiveSubjectSources } = await import('../src/utils/statsMetrics.ts')
const { ref } = await import('vue')
const { t } = await import('../src/i18n.ts')
const { useSubjectStore } = await import('../src/store/useSubjectStore.ts')
const { useAuthStore } = await import('../src/store/useAuthStore.ts')
const { useSyncStore } = await import('../src/store/useSyncStore.ts')
const { useReviewStore } = await import('../src/store/useReviewStore.ts')
const { getLocalRepository } = await import('../src/services/localDb.ts')

let fixtureNumber = 0

async function readSetupScript(relativePath) {
  const text = await readFile(new URL(relativePath, new URL('../src/', import.meta.url)), 'utf8')
  const match = text.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)
  assert.ok(match, `${relativePath} must contain a TypeScript setup script`)
  return ts.createSourceFile(relativePath, match[1], ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

function setupCallback(sourceFile, name, bindings) {
  let initializer
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        initializer = declaration.initializer
        break
      }
    }
    if (initializer) break
  }
  assert.ok(initializer, `expected actual SFC callback ${name}`)
  const compiled = ts.transpile(`return (${initializer.getText(sourceFile)});`, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.None,
  })
  return new Function('t', ...Object.keys(bindings), compiled)(t, ...Object.values(bindings))
}

const modalScript = await readSetupScript('components/subject/SubjectCreateModal.vue')
const hallScript = await readSetupScript('views/SubjectHall/index.vue')

async function createFixture({ includeSubject = true, subjectName = '原学科名称', authenticated = false } = {}) {
  const suffix = ++fixtureNumber
  const userId = `subject-edit-user-${suffix}`
  const deviceId = `subject-edit-device-${suffix}`
  const subjectId = `subject-edit-${suffix}`
  const createdAt = '2026-09-01T12:34:56.000Z'
  const baseVersion = 7

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  if (authenticated) {
    authStore.setSession({
      user: { id: userId, email: `${userId}@example.test` },
      tokens: { accessToken: `access-${suffix}`, refreshToken: `refresh-${suffix}` },
      sessionId: `session-${suffix}`,
      serverDeviceId: deviceId,
    })
  } else {
    authStore.user = { id: userId, email: `${userId}@example.test` }
    authStore.serverDeviceId = deviceId
  }

  const syncStore = useSyncStore()
  syncStore.requestBackgroundSync = () => undefined

  const repo = await getLocalRepository(userId, deviceId)
  if (includeSubject) {
    await repo.upsert('SUBJECT', subjectId, {
      id: subjectId,
      name: subjectName,
      description: '原学科描述',
      iconKey: 'book',
      sortKey: 'sort-0042',
      version: baseVersion,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
    }, { version: baseVersion, syncStatus: 'synced' })
  }

  const subjectStore = useSubjectStore()
  await subjectStore.loadSubjects()
  const subject = subjectStore.subjects.find((item) => item.id === subjectId) ?? null
  return { subjectId, createdAt, baseVersion, subjectStore, repo, subject }
}

function createSaveHarness({ subjectStore, subject, formSubjectData = subject }) {
  const showSubjectModal = ref(true)
  const subjectPopoverAnchor = ref(null)
  const selectedSubjectForEdit = ref(subject)
  const isSavingSubject = ref(false)
  const timers = []
  const notifications = []
  const routes = []
  const pendingSaves = []
  const deferredTimers = (callback, delay) => {
    timers.push({ callback, delay })
    return timers.length
  }
  const closeCreateSubject = setupCallback(hallScript, 'closeCreateSubject', {
    showSubjectModal,
    subjectPopoverAnchor,
    selectedSubjectForEdit,
    isSavingSubject,
    setTimeout: deferredTimers,
  })
  const openCreateSubject = setupCallback(hallScript, 'openCreateSubject', {
    selectedSubjectForEdit,
    showSubjectModal,
    subjectPopoverAnchor,
    isSavingSubject,
    closeCreateSubject,
  })
  const notify = (options) => notifications.push(options)
  notify.error = (options) => notifications.push(typeof options === 'string'
    ? { type: 'error', message: options }
    : { ...options, type: options?.type ?? 'error' })
  const parentSave = setupCallback(hallScript, 'handleSaveSubject', {
    authStore: useAuthStore(),
    subjectStore,
    selectedSubjectForEdit,
    isSavingSubject,
    closeCreateSubject,
    router: { push: (path) => { routes.push(path); return Promise.resolve() } },
    ElNotification: notify,
  })

  const props = {
    subjectData: formSubjectData,
    modelValue: true,
    get saving() { return isSavingSubject.value },
  }
  const form = ref({})
  const isEdit = ref(false)
  setupCallback(modalScript, 'initForm', { props, form, isEdit })()
  const emit = (event, payload) => {
    if (event === 'save') {
      pendingSave = parentSave(payload)
      pendingSaves.push(pendingSave)
    }
    if (event === 'update:modelValue') showSubjectModal.value = payload
    if (event === 'close') closeCreateSubject()
  }
  const handleClose = setupCallback(modalScript, 'handleClose', { emit, props })
  const handleSave = setupCallback(modalScript, 'handleSave', { form, emit, handleClose, props })
  let pendingSave = Promise.resolve()

  return {
    form,
    handleSave,
    handleClose,
    saveFromParent: parentSave,
    openCreateSubject,
    closeCreateSubject,
    showSubjectModal,
    subjectPopoverAnchor,
    isSavingSubject,
    selectedSubjectForEdit,
    notifications,
    routes,
    timers,
    pendingSaves,
    get pendingSave() { return pendingSave },
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('editing waits for the real local commit, trims the name, and preserves Subject fields', async () => {
  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.form.value.name = ' 改后的学科名称 '
  harness.form.value.description = '改后的描述'
  const iconField = Object.hasOwn(harness.form.value, 'iconKey') ? 'iconKey' : 'icon'
  harness.form.value[iconField] = 'chemistry'

  const originalCommit = fixture.repo.commitMutation.bind(fixture.repo)
  const started = deferred()
  const releaseCommit = deferred()
  fixture.repo.commitMutation = async (input) => {
    started.resolve()
    await releaseCommit.promise
    return originalCommit(input)
  }

  try {
    harness.handleSave()
    await started.promise
    const stayedOpenDuringCommit = harness.showSubjectModal.value
    releaseCommit.resolve()
    await harness.pendingSave

    const stored = await fixture.repo.read('SUBJECT', fixture.subjectId)
    const [mutation] = await fixture.repo.listUnresolved('SUBJECT')
    assert.equal(stayedOpenDuringCommit, true, 'the edit modal must remain open while its durable local save is pending')
    assert.equal(harness.showSubjectModal.value, false, 'a successful edit closes after the local commit')
    assert.equal(stored.value.name, '改后的学科名称')
    assert.equal(stored.value.description, '改后的描述')
    assert.equal(stored.value.iconKey, 'chemistry')
    assert.equal(stored.value.sortKey, 'sort-0042')
    assert.equal(stored.value.createdAt, fixture.createdAt)
    assert.equal(stored.value.version, fixture.baseVersion)
    assert.equal(mutation.baseVersion, fixture.baseVersion)
    assert.equal(mutation.payload.name, '改后的学科名称')
    assert.equal(mutation.payload.iconKey, 'chemistry')
  } finally {
    releaseCommit.resolve()
    fixture.repo.commitMutation = originalCommit
  }
})

test('renaming a Subject to an existing trimmed name ignores case and rejects before writing locally', async () => {
  const fixture = await createFixture({ subjectName: 'Geometry' })
  await fixture.repo.upsert('SUBJECT', 'algebra-subject', { id: 'algebra-subject', name: ' Algebra ' })
  const initialSubjects = await fixture.repo.list('SUBJECT')
  const harness = createSaveHarness(fixture)
  harness.form.value.name = ' algebra '
  harness.form.value.description = '保留的描述'

  harness.handleSave()
  await harness.pendingSave

  assert.equal(harness.showSubjectModal.value, true)
  assert.equal(harness.isSavingSubject.value, false)
  assert.equal(harness.form.value.name, ' algebra ')
  assert.equal(harness.form.value.description, '保留的描述')
  assert.equal(harness.notifications[0]?.type, 'error')
  assert.match(harness.notifications[0]?.message, /已有同名学科/)
  assert.equal(fixture.subjectStore.subjects.find((subject) => subject.id === fixture.subjectId)?.name, 'Geometry')
  assert.deepEqual(await fixture.repo.list('SUBJECT'), initialSubjects)
  assert.deepEqual(await fixture.repo.listUnresolved('SUBJECT'), [])
})

test('editing a Subject can keep its own name even when a previous rename left a duplicate projection', async () => {
  const fixture = await createFixture({ subjectName: 'Geometry' })
  await fixture.repo.upsert('SUBJECT', 'duplicate-subject', { id: 'duplicate-subject', name: ' geometry ' }, { syncStatus: 'error' })
  const harness = createSaveHarness(fixture)
  harness.form.value.description = '改后的描述'

  harness.handleSave()
  await harness.pendingSave

  assert.equal(harness.showSubjectModal.value, false)
  assert.equal((await fixture.repo.read('SUBJECT', fixture.subjectId)).value.description, '改后的描述')
  const [mutation] = await fixture.repo.listUnresolved('SUBJECT')
  assert.equal(mutation.payload.name, 'Geometry')
})

test('SubjectHall preserves the complete existing model in the real local mutation', async () => {
  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.form.value.name = '完整模型字段检查'
  harness.form.value.description = '保留旧元数据'
  const iconField = Object.hasOwn(harness.form.value, 'iconKey') ? 'iconKey' : 'icon'
  harness.form.value[iconField] = 'chemistry'

  await harness.saveFromParent({ ...harness.form.value })

  const stored = await fixture.repo.read('SUBJECT', fixture.subjectId)
  const [mutation] = await fixture.repo.listUnresolved('SUBJECT')
  assert.equal(stored.value.sortKey, 'sort-0042')
  assert.equal(stored.value.createdAt, fixture.createdAt)
  assert.equal(stored.value.iconKey, 'chemistry')
  assert.equal(stored.value.version, fixture.baseVersion)
  assert.equal(mutation.baseVersion, fixture.baseVersion)
})

test('a failed local edit stays open with its input, reports the error, and can be retried', async () => {
  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.form.value.name = '保留并重试的名称'
  harness.form.value.description = '需要保留的描述'
  const originalCommit = fixture.repo.commitMutation.bind(fixture.repo)
  const firstCommitStarted = deferred()
  const failFirstCommit = deferred()
  let attempts = 0
  fixture.repo.commitMutation = async (input) => {
    attempts += 1
    if (attempts === 1) {
      firstCommitStarted.resolve()
      await failFirstCommit.promise
      throw new Error('SUBJECT_LOCAL_COMMIT_FAILED')
    }
    return originalCommit(input)
  }

  const originalConsoleError = console.error
  console.error = () => undefined
  try {
    harness.handleSave()
    await firstCommitStarted.promise
    const stayedOpenDuringCommit = harness.showSubjectModal.value
    failFirstCommit.resolve()
    await harness.pendingSave

    assert.equal(stayedOpenDuringCommit, true, 'a pending save must not dismiss the edit form')
    assert.equal(harness.showSubjectModal.value, true, 'a failed save must leave the edit form open')
    assert.equal(harness.form.value.name, '保留并重试的名称')
    assert.equal(harness.form.value.description, '需要保留的描述')
    assert.ok(harness.notifications.some((item) => item?.type === 'error'), 'the failure must be visible to the user')
    assert.equal((await fixture.repo.read('SUBJECT', fixture.subjectId)).value.name, '原学科名称')
    assert.equal((await fixture.repo.listUnresolved('SUBJECT')).length, 0)

    harness.handleSave()
    await harness.pendingSave
    assert.equal(attempts, 2)
    assert.equal(harness.showSubjectModal.value, false, 'a successful retry closes the edit form')
    assert.equal((await fixture.repo.read('SUBJECT', fixture.subjectId)).value.name, '保留并重试的名称')
    assert.equal((await fixture.repo.listUnresolved('SUBJECT')).length, 1)
  } finally {
    failFirstCommit.resolve()
    fixture.repo.commitMutation = originalCommit
    console.error = originalConsoleError
  }
})

test('editing a Subject missing from the current store gives visible feedback without creating an UPDATE', async () => {
  const fixture = await createFixture({ includeSubject: false })
  const staleSubject = {
    id: fixture.subjectId,
    name: '已经不存在的学科',
    description: '',
    icon: 'book',
    iconKey: 'book',
    version: fixture.baseVersion,
    createdAt: fixture.createdAt,
  }
  const harness = createSaveHarness({ ...fixture, subject: null, formSubjectData: staleSubject })
  harness.form.value.name = '不应重新创建'
  let commitCalls = 0
  const originalCommit = fixture.repo.commitMutation.bind(fixture.repo)
  fixture.repo.commitMutation = async (input) => {
    commitCalls += 1
    return originalCommit(input)
  }
  const originalConsoleError = console.error
  console.error = () => undefined
  try {
    harness.handleSave()
    await harness.pendingSave
    assert.equal(commitCalls, 0, 'a stale edit must not become a new local Subject projection')
    assert.ok(harness.notifications.some((item) => item?.type === 'error'), 'a missing Subject must produce visible feedback')
    assert.equal(await fixture.repo.read('SUBJECT', fixture.subjectId), null)
    assert.equal((await fixture.repo.listUnresolved('SUBJECT')).length, 0)
    assert.equal(harness.showSubjectModal.value, true)
  } finally {
    fixture.repo.commitMutation = originalCommit
    console.error = originalConsoleError
  }
})

test('creating a Subject still commits locally, closes on success, and opens its workspace', async () => {
  const fixture = await createFixture({ includeSubject: false })
  const harness = createSaveHarness({ ...fixture, subject: null, formSubjectData: null })
  harness.form.value.name = '新学科'
  harness.form.value.description = '新建说明'

  harness.handleSave()
  await harness.pendingSave

  assert.equal(harness.showSubjectModal.value, false)
  assert.equal(fixture.subjectStore.subjects.length, 1)
  const created = fixture.subjectStore.subjects[0]
  assert.equal(created.name, '新学科')
  assert.deepEqual(harness.routes, [`/subject/${created.id}`])
  assert.equal((await fixture.repo.read('SUBJECT', created.id)).value.name, '新学科')
})

test('creating a Subject with the same trimmed name ignores case and leaves the form open without a local write', async () => {
  const fixture = await createFixture({ subjectName: ' Chemistry ' })
  const harness = createSaveHarness({ ...fixture, subject: null, formSubjectData: null })
  harness.form.value.name = ' chemistry '
  harness.form.value.description = '保留的描述'

  harness.handleSave()
  await harness.pendingSave

  assert.equal(harness.showSubjectModal.value, true)
  assert.equal(harness.isSavingSubject.value, false)
  assert.equal(harness.form.value.name, ' chemistry ')
  assert.equal(harness.form.value.description, '保留的描述')
  assert.deepEqual(harness.routes, [])
  assert.equal(harness.notifications[0]?.type, 'error')
  assert.match(harness.notifications[0]?.message, /已有同名学科/)
  assert.deepEqual((await fixture.repo.list('SUBJECT')).map((row) => row.value.id), [fixture.subjectId])
  assert.deepEqual(await fixture.repo.listUnresolved('SUBJECT'), [])
})

test('a pending edit ignores duplicate saves and cannot close or switch to another Subject', async () => {
  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.form.value.name = '只提交一次'
  const originalCommit = fixture.repo.commitMutation.bind(fixture.repo)
  const started = deferred()
  const releaseCommit = deferred()
  let commitCalls = 0
  fixture.repo.commitMutation = async (input) => {
    commitCalls += 1
    started.resolve()
    await releaseCommit.promise
    return originalCommit(input)
  }
  const anotherSubject = { id: 'subject-other', name: '另一学科', version: 1 }

  try {
    harness.handleSave()
    await started.promise
    const pendingWasSet = harness.isSavingSubject.value
    harness.handleSave()
    harness.handleClose()
    harness.closeCreateSubject()
    harness.openCreateSubject(anotherSubject)

    const modalStayedOnOriginal = harness.showSubjectModal.value
      && harness.selectedSubjectForEdit.value?.id === fixture.subjectId
    const onlyOneSaveWasEmitted = harness.pendingSaves.length === 1
    releaseCommit.resolve()
    await Promise.all(harness.pendingSaves)

    assert.equal(pendingWasSet, true, 'the parent must set its save guard before awaiting the repository')
    assert.equal(onlyOneSaveWasEmitted, true, 'a second click during the same save must be ignored')
    assert.equal(modalStayedOnOriginal, true, 'pending close/open actions must not switch the modal to another Subject')
    assert.equal(commitCalls, 1, 'one save gesture must create one repository mutation')
    assert.equal(harness.showSubjectModal.value, false, 'the completed original edit closes after pending clears')
    assert.equal(harness.isSavingSubject.value, false)
  } finally {
    releaseCommit.resolve()
    fixture.repo.commitMutation = originalCommit
  }
})

test('the Subject popover avoids fullscreen modal blocking and disables actions while saving', async () => {
  const modalText = await readFile(new URL('../src/components/subject/SubjectCreateModal.vue', import.meta.url), 'utf8')
  const template = modalText.slice(0, modalText.indexOf('<script setup'))
  assert.doesNotMatch(template, /<ModalShell/)
  assert.match(template, /aria-modal="false"/)
  const closeButton = template.match(/<button[\s\S]*?class="popover-close-btn"[\s\S]*?>/)?.[0]
  const cancelButton = template.match(/<button[\s\S]*?class="popover-btn is-secondary"[\s\S]*?>/)?.[0]
  const saveButton = template.match(/<button[\s\S]*?class="popover-btn is-primary"[\s\S]*?>/)?.[0]
  assert.ok(closeButton)
  assert.ok(cancelButton)
  assert.ok(saveButton)
  assert.match(closeButton, /:disabled="[^\"]*saving/)
  assert.match(cancelButton, /:disabled="[^\"]*saving/)
  assert.match(saveButton, /:disabled="[^\"]*saving/)

  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.isSavingSubject.value = true

  class MockNode {}
  class MockElement extends MockNode {
    constructor(isTrigger = false) {
      super()
      this.isTrigger = isTrigger
    }
    closest(selector) {
      return selector === '[data-subject-popover-trigger]' && this.isTrigger ? this : null
    }
  }
  const insideNode = new MockNode()
  const triggerNode = new MockElement(true)
  const outsideNode = new MockElement(false)
  const mockPopoverRef = { value: { contains: (node) => node === insideNode } }

  const events = []
  const savingProps = { saving: true, modelValue: true }
  const guardedClose = setupCallback(modalScript, 'handleClose', {
    emit: (...args) => events.push(args),
    props: savingProps,
  })
  const guardedSave = setupCallback(modalScript, 'handleSave', {
    form: harness.form,
    emit: (...args) => events.push(args),
    handleClose: guardedClose,
    props: savingProps,
  })
  const guardedKeyDown = setupCallback(modalScript, 'handleKeyDown', {
    props: savingProps,
    handleClose: guardedClose,
  })
  const guardedOutsideMouseDown = setupCallback(modalScript, 'handleDocumentMouseDown', {
    props: savingProps,
    popoverRef: mockPopoverRef,
    Node: MockNode,
    Element: MockElement,
    handleClose: guardedClose,
  })
  guardedSave()
  guardedClose()
  guardedKeyDown({ key: 'Escape' })
  guardedOutsideMouseDown({ target: outsideNode })
  assert.deepEqual(events, [], 'Escape, outside click, cancel, and save callbacks must not emit while saving')

  const idleEvents = []
  const idleProps = { saving: false, modelValue: true }
  const idleClose = setupCallback(modalScript, 'handleClose', {
    emit: (...args) => idleEvents.push(args),
    props: idleProps,
  })
  const idleKeyDown = setupCallback(modalScript, 'handleKeyDown', {
    props: idleProps,
    handleClose: idleClose,
  })
  const idleOutsideMouseDown = setupCallback(modalScript, 'handleDocumentMouseDown', {
    props: idleProps,
    popoverRef: mockPopoverRef,
    Node: MockNode,
    Element: MockElement,
    handleClose: idleClose,
  })
  idleOutsideMouseDown({ target: insideNode })
  idleOutsideMouseDown({ target: triggerNode })
  assert.deepEqual(idleEvents, [], 'Clicks inside the popover or on trigger buttons must not emit close')

  idleKeyDown({ key: 'Escape' })
  idleOutsideMouseDown({ target: outsideNode })
  assert.deepEqual(idleEvents, [
    ['update:modelValue', false],
    ['close'],
    ['update:modelValue', false],
    ['close'],
  ])
})

test('SubjectHall toggles the same trigger closed and SubjectCreateModal keeps anchored popovers in bounds', async () => {
  const fixture = await createFixture()
  assert.ok(fixture.subject)
  const harness = createSaveHarness(fixture)
  harness.showSubjectModal.value = false
  harness.selectedSubjectForEdit.value = null
  harness.subjectPopoverAnchor.value = null

  class FakeHtmlElement {
    constructor(rect, triggerAncestor = null) {
      this.rect = rect
      this.triggerAncestor = triggerAncestor
    }
    getBoundingClientRect() {
      return this.rect
    }
    closest(selector) {
      return selector === '[data-subject-popover-trigger]' ? this.triggerAncestor : null
    }
  }
  const domOpenCreateSubject = setupCallback(hallScript, 'openCreateSubject', {
    selectedSubjectForEdit: harness.selectedSubjectForEdit,
    showSubjectModal: harness.showSubjectModal,
    subjectPopoverAnchor: harness.subjectPopoverAnchor,
    isSavingSubject: harness.isSavingSubject,
    closeCreateSubject: harness.closeCreateSubject,
    HTMLElement: FakeHtmlElement,
  })

  const createBtn = new FakeHtmlElement({ top: 32, left: 260, right: 318, bottom: 60 })
  domOpenCreateSubject(null, { currentTarget: createBtn, target: createBtn }, 'right')
  assert.equal(harness.showSubjectModal.value, true)
  assert.equal(harness.selectedSubjectForEdit.value, null)
  assert.deepEqual(harness.subjectPopoverAnchor.value, {
    top: 32,
    left: 260,
    right: 318,
    bottom: 60,
    placement: 'right',
  })

  domOpenCreateSubject(null, { currentTarget: createBtn, target: createBtn }, 'right')
  assert.equal(harness.showSubjectModal.value, false)
  harness.timers.at(-1).callback()
  assert.equal(harness.subjectPopoverAnchor.value, null)

  domOpenCreateSubject(null, { currentTarget: createBtn, target: createBtn }, 'right')
  const editTriggerBtn = new FakeHtmlElement({ top: 48, left: 1120, right: 1154, bottom: 82 })
  const editTriggerChild = new FakeHtmlElement({ top: 55, left: 1128, right: 1144, bottom: 71 }, editTriggerBtn)
  domOpenCreateSubject(fixture.subject, { currentTarget: null, target: editTriggerChild }, 'below-end')
  assert.equal(harness.showSubjectModal.value, true)
  assert.equal(harness.selectedSubjectForEdit.value?.id, fixture.subject.id)
  assert.deepEqual(harness.subjectPopoverAnchor.value, {
    top: 48,
    left: 1120,
    right: 1154,
    bottom: 82,
    placement: 'below-end',
  })

  domOpenCreateSubject(fixture.subject, { currentTarget: null, target: editTriggerChild }, 'below-end')
  assert.equal(harness.showSubjectModal.value, false)
  harness.timers.at(-1).callback()
  assert.equal(harness.selectedSubjectForEdit.value, null)
  assert.equal(harness.subjectPopoverAnchor.value, null)

  const clampCoord = setupCallback(modalScript, 'clampCoord', {})
  const resolveBelowPosition = setupCallback(modalScript, 'resolveBelowPosition', {
    VIEWPORT_PADDING: 16,
    clampCoord,
  })
  const anchor = ref(null)
  const viewport = ref({ width: 1280, height: 800 })
  const computePopoverStyle = setupCallback(modalScript, 'popoverStyle', {
    POPOVER_WIDTH: 356,
    ESTIMATED_POPOVER_HEIGHT: 318,
    VIEWPORT_PADDING: 16,
    ANCHOR_GAP: 10,
    viewport,
    props: {
      get anchor() {
        return anchor.value
      },
    },
    resolveBelowPosition,
    clampCoord,
    computed: (fn) => fn,
  })

  // anchor: null fallback centers cleanly
  assert.deepEqual(computePopoverStyle(), { left: '462px', top: '241px' })

  // right placement normal & flipping left near right edge
  anchor.value = { top: 32, left: 260, right: 318, bottom: 60, placement: 'right' }
  assert.deepEqual(computePopoverStyle(), { left: '328px', top: '24px' })

  anchor.value = { top: 32, left: 1180, right: 1230, bottom: 60, placement: 'right' }
  assert.deepEqual(computePopoverStyle(), { left: '814px', top: '24px' })

  // left placement normal & flipping right near left edge
  anchor.value = { top: 40, left: 500, right: 540, bottom: 70, placement: 'left' }
  assert.deepEqual(computePopoverStyle(), { left: '134px', top: '32px' })

  anchor.value = { top: 40, left: 120, right: 160, bottom: 70, placement: 'left' }
  assert.deepEqual(computePopoverStyle(), { left: '170px', top: '32px' })

  // below-start normal & flipping above near bottom edge
  anchor.value = { top: 100, left: 200, right: 320, bottom: 134, placement: 'below-start' }
  assert.deepEqual(computePopoverStyle(), { left: '200px', top: '142px' })

  anchor.value = { top: 700, left: 200, right: 320, bottom: 734, placement: 'below-start' }
  assert.deepEqual(computePopoverStyle(), { left: '200px', top: '374px' })

  // below-end normal & flipping above near bottom edge
  anchor.value = { top: 48, left: 1120, right: 1154, bottom: 82, placement: 'below-end' }
  assert.deepEqual(computePopoverStyle(), { left: '798px', top: '90px' })

  anchor.value = { top: 700, left: 1180, right: 1240, bottom: 728, placement: 'below-end' }
  assert.deepEqual(computePopoverStyle(), { left: '884px', top: '374px' })

  // narrow viewport clamping
  viewport.value = { width: 320, height: 300 }
  anchor.value = { top: 180, left: 260, right: 300, bottom: 210, placement: 'right' }
  assert.deepEqual(computePopoverStyle(), { left: '16px', top: '16px' })
})

test('SubjectCreateModal watchers reset form, update input focus across Create/Edit switches, and preserve version', async () => {
  const { createRenderer, defineComponent, h, nextTick } = await import('vue')
  const { compileScript, parse } = await import('@vue/compiler-sfc')
  const ts = (await import('typescript')).default
  const vue = await import('vue')

  const fixture = await createFixture()
  assert.ok(fixture.subject)

  const source = await readFile(new URL('../src/components/subject/SubjectCreateModal.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'SubjectCreateModal.vue' })
  const compiled = compileScript(descriptor, { id: 'subject-popover-lifecycle', inlineTemplate: false })
  const javascript = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText

  const moduleStub = { exports: {} }
  const mockedRequire = (specifier) => {
    if (specifier === 'vue') return vue
    if (specifier === '@/i18n') return { t: (map) => map?.['zh-CN'] ?? map?.en ?? '' }
    if (specifier === 'element-plus') return { ElIcon: defineComponent({ render: () => null }) }
    if (specifier === '@tabler/icons-vue') return { IconX: defineComponent({ render: () => null }) }
    if (specifier === '@/utils/subjectIcon') {
      const iconLeaf = defineComponent({ render: () => null })
      return {
        getSubjectIconComponent: () => iconLeaf,
        subjectIconOptions: [
          { key: 'book', label: '文学传播', component: iconLeaf },
          { key: 'math', label: '高等数学', component: iconLeaf },
        ],
      }
    }
    throw new Error(`Unexpected module request in SubjectCreateModal test: ${specifier}`)
  }
  const evaluate = new Function('require', 'module', 'exports', javascript)
  evaluate(mockedRequire, moduleStub, moduleStub.exports)
  const SubjectCreateModal = moduleStub.exports.default

  const focusCalls = []
  let latestSetup = null
  const originalSetup = SubjectCreateModal.setup
  SubjectCreateModal.setup = (props, ctx) => {
    const setupState = originalSetup(props, ctx)
    latestSetup = setupState
    return setupState
  }
  SubjectCreateModal.render = (_ctx, _cache, props, setupState) => (
    props.modelValue === false
      ? null
      : h('div', { role: 'dialog', 'aria-modal': 'false' }, [
          h('input', {
            id: 'subj-name',
            value: setupState.form.name,
            ref: (el) => {
              latestSetup.nameInputRef.value = el
            },
          }),
        ])
  )

  const makeNode = (type, text = '') => {
    const node = { type, text, props: {}, children: [], parent: null }
    if (type === 'input') {
      node.focus = () => {
        focusCalls.push(node.props.id ?? 'input')
      }
    }
    return node
  }
  const renderer = createRenderer({
    createElement: (type) => makeNode(type),
    createText: (text) => makeNode('#text', text),
    createComment: (text) => makeNode('#comment', text),
    setText: (node, text) => { node.text = text },
    setElementText: (node, text) => { node.text = text; node.children = [] },
    patchProp: (node, key, _prev, value) => { node.props[key] = value },
    insert: (node, parent, anchor = null) => {
      if (node.parent) {
        const prevIdx = node.parent.children.indexOf(node)
        if (prevIdx >= 0) node.parent.children.splice(prevIdx, 1)
      }
      node.parent = parent
      const idx = anchor ? parent.children.indexOf(anchor) : -1
      parent.children.splice(idx < 0 ? parent.children.length : idx, 0, node)
    },
    remove: (node) => {
      if (!node.parent) return
      const idx = node.parent.children.indexOf(node)
      if (idx >= 0) node.parent.children.splice(idx, 1)
      node.parent = null
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent ? node.parent.children[node.parent.children.indexOf(node) + 1] ?? null : null,
  })

  const modelValue = ref(true)
  const saving = ref(false)
  const subjectData = ref(null)
  const anchor = ref(null)
  const emitted = []

  const app = renderer.createApp(defineComponent({
    setup() {
      return () => h(SubjectCreateModal, {
        modelValue: modelValue.value,
        saving: saving.value,
        subjectData: subjectData.value,
        anchor: anchor.value,
        'onUpdate:modelValue': (val) => { emitted.push(['update:modelValue', val]) },
        onClose: () => { emitted.push(['close']) },
        onSave: (payload) => { emitted.push(['save', payload]) },
      })
    },
  }))
  const root = makeNode('root')
  app.mount(root)
  try {
    // Immediate modelValue=true watcher focuses #subj-name after mount
    await nextTick()
    assert.deepEqual(focusCalls, ['subj-name'])
    assert.equal(latestSetup.form.value.name, '')

    // Direct Create -> Edit switch while open updates form (preserving version) & focuses #subj-name
    subjectData.value = { ...fixture.subject, version: 3 }
    anchor.value = { top: 48, left: 1120, right: 1154, bottom: 82, placement: 'below-end' }
    await nextTick()
    await nextTick()
    assert.deepEqual(focusCalls, ['subj-name', 'subj-name'])
    assert.equal(latestSetup.form.value.name, fixture.subject.name)
    assert.equal(latestSetup.form.value.version, 3)

    // Saving payload emits real version from form
    latestSetup.handleSave()
    assert.equal(emitted.at(-1)[0], 'save')
    assert.equal(emitted.at(-1)[1].version, 3)

    // Direct Edit -> Create switch while open resets form to clean create defaults & re-focuses
    subjectData.value = null
    anchor.value = { top: 32, left: 260, right: 318, bottom: 60, placement: 'right' }
    await nextTick()
    await nextTick()
    assert.deepEqual(focusCalls, ['subj-name', 'subj-name', 'subj-name'])
    assert.deepEqual({ ...latestSetup.form.value }, {
      id: '',
      name: '',
      description: '',
      icon: 'book',
      version: 0,
    })

    // Closing and reopening focuses #subj-name again
    modelValue.value = false
    await nextTick()
    modelValue.value = true
    await nextTick()
    await nextTick()
    assert.deepEqual(focusCalls, ['subj-name', 'subj-name', 'subj-name', 'subj-name'])
  } finally {
    app.unmount()
  }
})


for (const switchAccount of [false, true]) {
  test(`SubjectHall repository statistics ${switchAccount ? 'discard a late previous account result' : 'count current canonical knowledge records'}`, async (t) => {
    const { createMemoryStorage } = await import('../src/services/localRepository.ts')
    const previousStorage = globalThis.localStorage
    globalThis.localStorage = createMemoryStorage()
    t.after(() => { if (previousStorage) globalThis.localStorage = previousStorage; else delete globalThis.localStorage })
    const fixture = await createFixture({ authenticated: true })
    const authStore = useAuthStore()
    await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-block', { id: 'hall-block', subjectId: fixture.subjectId },
      { version: 1, syncStatus: 'synced' })
    const subjectMasteryMap = ref({ retained: { total: 42 } })
    const load = setupCallback(hallScript, 'loadSubjectMasteryData', {
      subjectStore: fixture.subjectStore, authStore, reviewStore: useReviewStore(), subjectMasteryMap,
      isLoadingMastery: false, masteryPending: false, masteryGeneration: 0, disposed: false,
      computeMasteryDistribution,
      defaultMasteryStats: { masteredPercent: 0, pendingPct: 0, reviewingPct: 0, masteredPct: 0,
        pendingCount: 0, reviewingCount: 0, masteredCount: 0, total: 0 },
    })
    const originalList = fixture.repo.list.bind(fixture.repo)
    fixture.repo.list = async (...args) => {
      const rows = await originalList(...args)
      if (switchAccount) authStore.serverDeviceId = 'another-device'
      return rows
    }
    try {
      await load()
      if (switchAccount) assert.deepEqual(subjectMasteryMap.value, { retained: { total: 42 } })
      else {
        assert.equal(subjectMasteryMap.value[fixture.subjectId].total, 1)
        assert.equal(subjectMasteryMap.value[fixture.subjectId].pendingCount, 1)
      }
    } finally { fixture.repo.list = originalList }
  })
}

test('SubjectHall batch summary computes due counts and resets stale content hashes without N+1 queries', async (t) => {
  const { createMemoryStorage } = await import('../src/services/localRepository.ts')
  const { LocalReviewService, computeKnowledgeBlockContentHash } = await import('../src/services/localReviewService.ts')
  const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
  const previousStorage = globalThis.localStorage
  globalThis.localStorage = createMemoryStorage()
  t.after(() => { if (previousStorage) globalThis.localStorage = previousStorage; else delete globalThis.localStorage })

  const fixture = await createFixture({ authenticated: true })
  const authStore = useAuthStore()

  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-unlearned', {
    id: 'hall-unlearned', subjectId: fixture.subjectId, content: 'unlearned-body',
  }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-due', {
    id: 'hall-due', subjectId: fixture.subjectId, content: 'due-body',
  }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-mastered', {
    id: 'hall-mastered', subjectId: fixture.subjectId, content: 'mastered-body',
  }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-stale-hash', {
    id: 'hall-stale-hash', subjectId: fixture.subjectId, content: 'original-body',
  }, { version: 1, syncStatus: 'synced' })

  const reviewService = new LocalReviewService('localstorage', fixture.repo)
  const [dueHash, masteredHash, staleOriginalHash] = await Promise.all([
    computeKnowledgeBlockContentHash({ content: 'due-body' }),
    computeKnowledgeBlockContentHash({ content: 'mastered-body' }),
    computeKnowledgeBlockContentHash({ content: 'original-body' }),
  ])

  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, 'hall-due', {
    knowledgeBlockId: 'hall-due',
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: 'hall-due',
      dueAt: '2026-01-01T00:00:00.000Z',
      version: 1,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'EARLY_RECALL',
      lastPracticeAt: '2025-12-30T00:00:00.000Z',
      lastReviewId: 'review-due',
      pendingReviewId: null,
      contentHash: dueHash,
    },
    commands: [],
    effectiveReviews: [],
  })
  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, 'hall-mastered', {
    knowledgeBlockId: 'hall-mastered',
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: 'hall-mastered',
      dueAt: '2099-01-01T00:00:00.000Z',
      version: 2,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: true,
      stableSuccessCount: 4,
      nextReviewStage: null,
      lastPracticeAt: '2026-09-01T00:00:00.000Z',
      lastReviewId: 'review-mastered',
      pendingReviewId: null,
      contentHash: masteredHash,
    },
    commands: [],
    effectiveReviews: [],
  })
  await reviewService.importLifecycleHistory(authStore.user.id, authStore.serverDeviceId, 'hall-stale-hash', {
    knowledgeBlockId: 'hall-stale-hash',
    knowledgeBlockVersion: 1,
    protocolVersion: 2,
    state: {
      knowledgeBlockId: 'hall-stale-hash',
      dueAt: '2026-01-01T00:00:00.000Z',
      version: 1,
      knowledgeBlockVersion: 1,
      needsLearning: false,
      mastered: false,
      stableSuccessCount: 1,
      nextReviewStage: 'EARLY_RECALL',
      lastPracticeAt: '2025-12-30T00:00:00.000Z',
      lastReviewId: 'review-stale',
      pendingReviewId: null,
      contentHash: staleOriginalHash,
    },
    commands: [],
    effectiveReviews: [],
  })

  // Local content edit invalidates stored review state hash
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'hall-stale-hash', {
    id: 'hall-stale-hash', subjectId: fixture.subjectId, content: 'modified-body',
  }, { version: 1, syncStatus: 'synced' })

  const originalGetSubjectRecords = ReviewRepository.prototype.getSubjectRecords
  const originalGetAllSummaries = ReviewRepository.prototype.getAllReviewStateSummaries
  let subjectRecordsCalls = 0
  let batchSummaryCalls = 0
  ReviewRepository.prototype.getSubjectRecords = async function (...args) {
    subjectRecordsCalls += 1
    return originalGetSubjectRecords.apply(this, args)
  }
  ReviewRepository.prototype.getAllReviewStateSummaries = async function (...args) {
    batchSummaryCalls += 1
    return originalGetAllSummaries.apply(this, args)
  }

  const subjectMasteryMap = ref({})
  const load = setupCallback(hallScript, 'loadSubjectMasteryData', {
    subjectStore: fixture.subjectStore,
    authStore,
    reviewStore: useReviewStore(),
    subjectMasteryMap,
    isLoadingMastery: false,
    masteryPending: false,
    masteryGeneration: 0,
    disposed: false,
    computeMasteryDistribution,
    defaultMasteryStats: {
      masteredPercent: 0,
      pendingPct: 0,
      reviewingPct: 0,
      masteredPct: 0,
      pendingCount: 0,
      reviewingCount: 0,
      masteredCount: 0,
      dueCount: 0,
      total: 0,
    },
  })

  try {
    await load()
    const stats = subjectMasteryMap.value[fixture.subjectId]
    assert.equal(subjectRecordsCalls, 0, 'SubjectHall must not trigger N+1 getSubjectRecords queries')
    assert.equal(batchSummaryCalls, 1, 'SubjectHall must read review summaries in a single batch call')
    assert.equal(stats.total, 4)
    assert.equal(stats.pendingCount, 2)
    assert.equal(stats.reviewingCount, 1)
    assert.equal(stats.masteredCount, 1)
    assert.equal(stats.dueCount, 1)
    assert.equal(stats.masteredPercent, 25)
  } finally {
    ReviewRepository.prototype.getSubjectRecords = originalGetSubjectRecords
    ReviewRepository.prototype.getAllReviewStateSummaries = originalGetAllSummaries
  }
})

test('SubjectHall delete impact summary isolates active linked sources, blocks, and tasks for the target subject', async () => {
  const fixture = await createFixture({})
  const otherSubjectId = 'other-subject-impact'
  const deletedAt = '2026-09-02T00:00:00.000Z'

  await fixture.repo.upsert('SOURCE', 'src-target-1', { id: 'src-target-1', subjectId: fixture.subjectId, type: 'FILE', serverSourceId: 'src-srv-alias' }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('SOURCE', 'src-srv-alias', { id: 'src-srv-alias', subjectId: fixture.subjectId, type: 'FILE' }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('SOURCE', 'src-target-2', { id: 'src-target-2', subject_id: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('SOURCE', 'src-target-deleted', { id: 'src-target-deleted', subjectId: fixture.subjectId }, { version: 1, deletedAt, syncStatus: 'synced' })
  await fixture.repo.upsert('SOURCE', 'src-other', { id: 'src-other', subjectId: otherSubjectId }, { version: 1, syncStatus: 'synced' })

  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'kb-target-1', { id: 'kb-target-1', subjectId: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'kb-target-2', { id: 'kb-target-2', subject_id: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'kb-target-3', { id: 'kb-target-3', subjectId: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'kb-target-deleted', { id: 'kb-target-deleted', subjectId: fixture.subjectId }, { version: 1, deletedAt, syncStatus: 'synced' })
  await fixture.repo.upsert('KNOWLEDGE_BLOCK', 'kb-other', { id: 'kb-other', subjectId: otherSubjectId }, { version: 1, syncStatus: 'synced' })

  await fixture.repo.upsert('TASK', 'task-target-1', { id: 'task-target-1', subjectId: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('TASK', 'task-target-cancelled', { id: 'task-target-cancelled', subjectId: fixture.subjectId, status: 'CANCELLED' }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('TASK', 'task-target-deleted', { id: 'task-target-deleted', subjectId: fixture.subjectId }, { version: 1, deletedAt, syncStatus: 'synced' })
  await fixture.repo.upsert('TASK', 'task-other-1', { id: 'task-other-1', subjectId: otherSubjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('TASK', 'task-other-2', { id: 'task-other-2', subjectId: otherSubjectId }, { version: 1, syncStatus: 'synced' })

  await fixture.repo.upsert('NOTE', 'note-target-1', { id: 'note-target-1', subjectId: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('NOTE', 'note-target-2', { id: 'note-target-2', subject_id: fixture.subjectId }, { version: 1, syncStatus: 'synced' })
  await fixture.repo.upsert('NOTE', 'note-target-deleted', { id: 'note-target-deleted', subjectId: fixture.subjectId }, { version: 1, deletedAt, syncStatus: 'synced' })
  await fixture.repo.upsert('NOTE', 'note-other', { id: 'note-other', subjectId: otherSubjectId }, { version: 1, syncStatus: 'synced' })

  const collectDeleteImpactCounts = setupCallback(hallScript, 'collectDeleteImpactCounts', { dedupeActiveSubjectSources })
  const impact = await collectDeleteImpactCounts(fixture.repo, fixture.subjectId)
  assert.deepEqual(impact, { fileCount: 2, blockCount: 3, taskCount: 1, noteCount: 2 })
})

test('useSubjectStore clears state on session switch and fences in-flight loads and writes', async (t) => {
  const { createMemoryStorage } = await import('../src/services/localRepository.ts')
  const { LocalReviewService } = await import('../src/services/localReviewService.ts')
  const previousStorage = globalThis.localStorage
  globalThis.localStorage = createMemoryStorage()
  t.after(() => {
    if (previousStorage) globalThis.localStorage = previousStorage
    else delete globalThis.localStorage
  })
  void LocalReviewService

  setActivePinia(createPinia())
  const authStore = useAuthStore()
  const syncStore = useSyncStore()
  syncStore.requestBackgroundSync = () => undefined

  authStore.setSession({
    user: { id: 'scope-user-a', email: 'a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a',
    serverDeviceId: 'dev-a',
  })
  const repoA = await getLocalRepository('scope-user-a', 'dev-a')
  await repoA.upsert('SUBJECT', 'subj-a', {
    id: 'subj-a',
    name: 'Account A Subject',
    version: 1,
    createdAt: '2026-09-01T00:00:00.000Z',
  }, { version: 1, syncStatus: 'synced' })

  authStore.setSession({
    user: { id: 'scope-user-b', email: 'b@example.test' },
    tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
    sessionId: 'sess-b',
    serverDeviceId: 'dev-b',
  })
  const repoB = await getLocalRepository('scope-user-b', 'dev-b')
  await repoB.upsert('SUBJECT', 'subj-b', {
    id: 'subj-b',
    name: 'Account B Subject',
    version: 1,
    createdAt: '2026-09-01T00:00:00.000Z',
  }, { version: 1, syncStatus: 'synced' })

  authStore.setSession({
    user: { id: 'scope-user-a', email: 'a@example.test' },
    tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
    sessionId: 'sess-a',
    serverDeviceId: 'dev-a',
  })
  const subjectStore = useSubjectStore()
  await subjectStore.loadSubjects()
  subjectStore.setActiveSubject('subj-a', { skipSourceLoad: true })
  assert.deepEqual(subjectStore.subjects.map((s) => s.id), ['subj-a'])
  assert.equal(subjectStore.activeSubjectId, 'subj-a')

  const loadGate = deferred()
  const originalListA = repoA.list.bind(repoA)
  repoA.list = async (...args) => {
    const rows = await originalListA(...args)
    if (args[0] === 'SUBJECT') await loadGate.promise
    return rows
  }

  try {
    const pendingLoadA = subjectStore.loadSubjects()
    assert.equal(subjectStore.isLoading, true)

    // Switch to account B mid-flight: store must clear synchronously and never accept A's result
    authStore.setSession({
      user: { id: 'scope-user-b', email: 'b@example.test' },
      tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
      sessionId: 'sess-b',
      serverDeviceId: 'dev-b',
    })
    assert.deepEqual(subjectStore.subjects, [])
    assert.equal(subjectStore.activeSubjectId, null)
    assert.equal(subjectStore.isLoading, false)

    await subjectStore.loadSubjects()
    assert.deepEqual(subjectStore.subjects.map((s) => s.id), ['subj-b'])

    loadGate.resolve()
    await pendingLoadA
    assert.deepEqual(subjectStore.subjects.map((s) => s.id), ['subj-b'], 'stale account A load must not overwrite B subjects')

    // Regression test: stale A load resuming when B has set hydrationDirty must exit instead of racing B
    authStore.setSession({
      user: { id: 'scope-user-a', email: 'a@example.test' },
      tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
      sessionId: 'sess-a',
      serverDeviceId: 'dev-a',
    })
    const staleGateA = deferred()
    repoA.list = async (...args) => {
      const rows = await originalListA(...args)
      if (args[0] === 'SUBJECT') await staleGateA.promise
      return rows
    }
    const staleRaceA = subjectStore.loadSubjects()
    authStore.setSession({
      user: { id: 'scope-user-b', email: 'b@example.test' },
      tokens: { accessToken: 'tok-b', refreshToken: 'ref-b' },
      sessionId: 'sess-b',
      serverDeviceId: 'dev-b',
    })
    const originalListB = repoB.list.bind(repoB)
    const bGate = deferred()
    let bCalls = 0
    repoB.list = async (...args) => {
      const rows = await originalListB(...args)
      if (args[0] === 'SUBJECT') {
        bCalls += 1
        if (bCalls === 1) await bGate.promise
      }
      return rows
    }
    try {
      const loadB1 = subjectStore.loadSubjects()
      const loadB2 = subjectStore.loadSubjects()
      staleGateA.resolve()
      await staleRaceA
      await repoB.upsert('SUBJECT', 'subj-b-fresh', {
        id: 'subj-b-fresh',
        name: 'Account B Fresh',
        version: 1,
        createdAt: '2026-09-02T00:00:00.000Z',
      }, { version: 1, syncStatus: 'synced' })
      bGate.resolve()
      await Promise.all([loadB1, loadB2])
      assert.deepEqual(subjectStore.subjects.map((s) => s.id), ['subj-b', 'subj-b-fresh'])
    } finally {
      repoB.list = originalListB
    }

    // Switch back to A and verify stale addSubject stops on loginGeneration mismatch after async name check
    authStore.setSession({
      user: { id: 'scope-user-a', email: 'a@example.test' },
      tokens: { accessToken: 'tok-a', refreshToken: 'ref-a' },
      sessionId: 'sess-a',
      serverDeviceId: 'dev-a',
    })
    const addGate = deferred()
    repoA.list = async (...args) => {
      const rows = await originalListA(...args)
      await addGate.promise
      return rows
    }
    const pendingAddA = subjectStore.addSubject('Late Subject', 'desc', 'book')
    authStore.clearSession()
    assert.deepEqual(subjectStore.subjects, [])
    addGate.resolve()
    await assert.rejects(pendingAddA, /SYNC_SCOPE_CHANGED/)
  } finally {
    repoA.list = originalListA
  }
})

test('useSubjectStore.updateSubject enforces local version CAS, trims description, and rejects blank names', async () => {
  const { LocalConflictError } = await import('../src/services/localRepository.ts')
  const fixture = await createFixture({ subjectName: 'Math CAS' })

  await assert.rejects(
    fixture.subjectStore.addSubject('   ', 'desc', 'book'),
    /SUBJECT_NAME_REQUIRED/,
  )

  // Trims description on matching version
  await fixture.subjectStore.updateSubject({
    ...fixture.subject,
    name: 'Math CAS Edited',
    description: '  trimmed desc  ',
  })
  const saved = await fixture.repo.read('SUBJECT', fixture.subjectId)
  assert.equal(saved?.value.description, 'trimmed desc')

  // Simulate newer concurrent local version in repository without updating caller copy
  await fixture.repo.upsert('SUBJECT', fixture.subjectId, {
    id: fixture.subjectId,
    name: 'Newer Server Name',
    description: 'newer',
    iconKey: 'book',
    version: fixture.baseVersion + 2,
  }, { version: fixture.baseVersion + 2, syncStatus: 'synced' })

  await assert.rejects(
    fixture.subjectStore.updateSubject({
      ...fixture.subject,
      name: 'Stale Overwrite',
      version: fixture.baseVersion,
    }),
    (error) => error instanceof LocalConflictError,
  )
})

test('useSubjectStore.deleteSubject invalidates cached subject stats for the deleted subject', async (t) => {
  const { createMemoryStorage } = await import('../src/services/localRepository.ts')
  const { useStatsStore } = await import('../src/store/useStatsStore.ts')
  const previousStorage = globalThis.localStorage
  globalThis.localStorage = createMemoryStorage()
  t.after(() => {
    if (previousStorage) globalThis.localStorage = previousStorage
    else delete globalThis.localStorage
  })

  const fixture = await createFixture({ subjectName: 'Stats Invalidate Subject', authenticated: true })

  const statsStore = useStatsStore()
  await statsStore.loadSubjectStats(fixture.subjectId, { days: 7, timeZone: 'UTC' })
  assert.equal(statsStore.subjectStats?.subjectId, fixture.subjectId)

  await fixture.subjectStore.deleteSubject(fixture.subjectId)
  assert.equal(statsStore.subjectStats, null)
  assert.equal(statsStore.subjectStatsStatus, 'idle')
})

test('handleSaveSubject fences stale save across loginGeneration switches and URL-encodes created route', async () => {
  const fixture = await createFixture({ includeSubject: false, authenticated: true })
  const authStore = useAuthStore()
  const harness = createSaveHarness({ subjectStore: fixture.subjectStore, subject: null })

  const gate = deferred()
  const originalAdd = fixture.subjectStore.addSubject
  fixture.subjectStore.addSubject = async (...args) => {
    await gate.promise
    return 'subj/a b?#'
  }
  try {
    const encodedSave = harness.saveFromParent({ name: 'Encoded Subject', description: '', icon: 'book' })
    gate.resolve()
    await encodedSave
    assert.deepEqual(harness.routes, ['/subject/subj%2Fa%20b%3F%23'])
    assert.equal(harness.notifications.length, 0)

    // Now test account switch mid-save: no route push, no close, no stale notification
    harness.routes.length = 0
    harness.showSubjectModal.value = true
    const switchGate = deferred()
    fixture.subjectStore.addSubject = async () => {
      await switchGate.promise
      return 'late-subj'
    }
    const staleSave = harness.saveFromParent({ name: 'Stale Subject', description: '', icon: 'book' })
    assert.equal(harness.isSavingSubject.value, true)
    authStore.setSession({
      user: { id: 'switched-save-user', email: 'switched@example.test' },
      tokens: { accessToken: 'sw-a', refreshToken: 'sw-r' },
      sessionId: 'sw-s',
      serverDeviceId: 'sw-d',
    })
    switchGate.reject(new Error('SYNC_SCOPE_CHANGED'))
    await staleSave
    assert.deepEqual(harness.routes, [])
    assert.equal(harness.notifications.length, 0)
    assert.equal(harness.showSubjectModal.value, true)
  } finally {
    fixture.subjectStore.addSubject = originalAdd
  }
})

test('SubjectHall isSelectedSubjectEmpty treats subjects with tasks or notes as non-empty', async () => {
  const { computed } = await import('vue')
  const selectedSubject = ref(null)
  const isEmpty = setupCallback(hallScript, 'isSelectedSubjectEmpty', {
    computed,
    selectedSubject,
  })

  selectedSubject.value = { id: 's-empty', fileCount: 0, blockCount: 0, taskCount: 0, noteCount: 0 }
  assert.equal(isEmpty.value, true)

  selectedSubject.value = { id: 's-task', fileCount: 0, blockCount: 0, taskCount: 1, noteCount: 0 }
  assert.equal(isEmpty.value, false)

  selectedSubject.value = { id: 's-note', fileCount: 0, blockCount: 0, taskCount: 0, noteCount: 2 }
  assert.equal(isEmpty.value, false)

  selectedSubject.value = { id: 's-file', fileCount: 1, blockCount: 0, taskCount: 0, noteCount: 0 }
  assert.equal(isEmpty.value, false)
})
