import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import { locale, setLocale, t } from '../src/i18n.ts'
import { computed, defineComponent, effectScope, nextTick, ref, watch } from 'vue'
import {
  GLOBAL_SEARCH_TYPE_ORDER,
  resolveGlobalSearchRoute,
} from '../src/services/globalSearch.ts'

const searchPalette = await readFile(new URL('../src/components/SearchPalette.vue', import.meta.url), 'utf8')
const dashboard = await readFile(new URL('../src/views/Dashboard/index.vue', import.meta.url), 'utf8')
const stubIcons = {
  IconBooks: {},
  IconChecklist: {},
  IconFileText: {},
  IconHexagon: {},
  IconNotes: {},
  IconSearch: {},
}

test('search result navigation resolves routes across all 5 resource types and carries block id through Dashboard', () => {
  assert.deepEqual(
    resolveGlobalSearchRoute({ resourceType: 'SUBJECT', id: 'sub-1', subjectId: 'sub-1', subjectName: null, title: 'Sub', snippet: null, updatedAt: null }),
    { path: '/subject/sub-1' },
  )
  assert.deepEqual(
    resolveGlobalSearchRoute({ resourceType: 'KNOWLEDGE_BLOCK', id: 'kb-1', subjectId: 'sub-1', subjectName: 'Sub', title: 'KB', snippet: null, updatedAt: null }),
    { path: '/', query: { openBlock: 'kb-1' } },
  )
  assert.deepEqual(
    resolveGlobalSearchRoute({ resourceType: 'NOTE', id: 'note-1', subjectId: 'sub-1', subjectName: 'Sub', title: 'Note', snippet: null, updatedAt: null }),
    { path: '/subject/sub-1', query: { noteId: 'note-1' } },
  )
  assert.deepEqual(
    resolveGlobalSearchRoute({ resourceType: 'SOURCE', id: 'src-1', subjectId: 'sub-1', subjectName: 'Sub', title: 'File', snippet: 'FILE', updatedAt: null }),
    { path: '/subject/sub-1', query: { sourceId: 'src-1' } },
  )
  assert.deepEqual(
    resolveGlobalSearchRoute({ resourceType: 'TASK', id: 'task-1', subjectId: 'sub-1', subjectName: 'Sub', title: 'Task', snippet: 'TODO', updatedAt: null }),
    { path: '/timeline', query: { taskId: 'task-1' } },
  )

  const watchStart = dashboard.indexOf("() => route.query.openBlock")
  const watchEnd = dashboard.indexOf("onUnmounted(() => {", watchStart)
  assert.notEqual(watchStart, -1)
  assert.notEqual(watchEnd, -1)
  const consumer = dashboard.slice(watchStart, watchEnd)
  const loadIndex = consumer.indexOf('await knowledgeStore.loadLocalBlocks()')
  const resolveIndex = consumer.indexOf('recentBlocks.value.find((candidate) => candidate.id === blockId)')
  const clearIndex = consumer.indexOf('delete query.openBlock')
  const replaceIndex = consumer.indexOf('await router.replace({ path: route.path, query, hash: route.hash })')
  assert.ok(loadIndex >= 0 && loadIndex < resolveIndex)
  assert.ok(resolveIndex < clearIndex && clearIndex < replaceIndex)
  assert.match(consumer, /\{ immediate: true \}/)
})

test('Dashboard retains the detail event listener used by direct in-page callers', () => {
  assert.match(dashboard, /window\.addEventListener\('open-block-detail', handleOpenBlockDetailEvent\)/)
  assert.match(dashboard, /window\.removeEventListener\('open-block-detail', handleOpenBlockDetailEvent\)/)
})

test('the search palette accepts only current results after debounce, supports type filtering, and navigates all resource types', async () => {
  const timers = new Map()
  const navigations = []
  const searches = []
  const scope = effectScope()
  const search = scope.run(() => setupComponent(searchPalette, {}, {
    '@/store/useAuthStore': {
      useAuthStore: () => ({ isAuthenticated: true, loginGeneration: Symbol(), user: { id: 'user-1' }, serverDeviceId: 'dev-1' }),
    },
    '@/components/modal/modalManager': {
      hasPreventCloseModal: () => false,
      registerModal: () => 1100,
      unregisterModal() {},
      updateModalContainer() {},
    },
    '@/services/localCore': {},
    '@/services/localProjectionEvents': { subscribeProjectionChange: () => () => {} },
    '@/services/globalSearch': {
      GLOBAL_SEARCH_TYPE_ORDER,
      resolveGlobalSearchRoute,
      searchGlobalLocal: (_userId, q) => new Promise((resolve) => searches.push({ q, resolve })),
    },
    '@tabler/icons-vue': stubIcons,
    'vue-router': { useRouter: () => ({ push: (location) => navigations.push(location) }) },
  }, {
    setTimeout: (callback) => {
      const id = Symbol()
      timers.set(id, callback)
      return id
    },
    clearTimeout: (id) => timers.delete(id),
  }))
  const startSearch = () => {
    assert.equal(timers.size, 1)
    const [id, callback] = timers.entries().next().value
    timers.delete(id)
    return callback()
  }
  const enter = () => search.handleKeyNav({ key: 'Enter', preventDefault() {} })
  const down = () => search.handleKeyNav({ key: 'ArrowDown', preventDefault() {} })
  const items = [
    { resourceType: 'SUBJECT', id: 'sub-1', subjectId: 'sub-1', subjectName: null, title: 'Alpha Subject', snippet: 'desc', updatedAt: null },
    { resourceType: 'KNOWLEDGE_BLOCK', id: 'a', subjectId: 'sub-1', subjectName: 'Alpha Subject', title: 'Alpha Block', snippet: 'body', updatedAt: null },
    { resourceType: 'NOTE', id: 'note-1', subjectId: 'sub-1', subjectName: 'Alpha Subject', title: 'Beta Note', snippet: 'body', updatedAt: null },
    { resourceType: 'SOURCE', id: 'src-1', subjectId: 'sub-1', subjectName: 'Alpha Subject', title: 'Beta.pdf', snippet: 'FILE', updatedAt: null },
    { resourceType: 'TASK', id: 'task-1', subjectId: 'sub-1', subjectName: 'Alpha Subject', title: 'Gamma Task', snippet: 'TODO', updatedAt: null },
  ]
  try {
    search.open()
    search.query.value = 'alpha'
    const alphaSearch = startSearch()
    searches[0].resolve(items.filter((entry) => entry.resourceType === 'SUBJECT' || entry.id === 'a'))
    await alphaSearch
    const oldResult = search.searchResults.value[0]
    assert.equal(oldResult.id, 'sub-1')
    search.handleKeyNav({ key: 'Enter', isComposing: true, preventDefault: assert.fail })
    assert.deepEqual(navigations, [])

    search.query.value = 'beta'
    enter()
    search.selectResult(oldResult)
    assert.deepEqual(navigations, [])
    const betaSearch = startSearch()
    enter()
    search.selectResult(oldResult)
    assert.deepEqual(navigations, [])

    search.query.value = 'gamma'
    const gammaSearch = startSearch()
    searches[2].resolve([items[4]])
    await gammaSearch
    searches[1].resolve([items[2], items[3]])
    await betaSearch
    search.selectResult(oldResult)
    assert.deepEqual(navigations, [])
    enter()
    assert.deepEqual(navigations, [{ path: '/timeline', query: { taskId: 'task-1' } }])

    search.open()
    search.query.value = 'all'
    const noteSearch = startSearch()
    assert.equal(searches[3].q, 'all')
    searches[3].resolve(items)
    await noteSearch
    down()
    assert.equal(search.selectedIndex.value, 0)
    search.selectResult(items[2])
    assert.deepEqual(navigations.at(-1), { path: '/subject/sub-1', query: { noteId: 'note-1' } })

    search.open()
    search.selectResult(items[0])
    assert.equal(navigations.length, 2, 'must not select when search results are empty')
    search.query.value = 'all'
    const selectAllSearch = startSearch()
    searches[4].resolve(items)
    await selectAllSearch
    search.selectResult(items[3])
    assert.deepEqual(navigations.at(-1), { path: '/subject/sub-1', query: { sourceId: 'src-1' } })

    search.open()
    search.query.value = 'alpha'
    const clearedSearch = startSearch()
    search.query.value = ''
    searches[5].resolve(items)
    await clearedSearch
    assert.equal(search.searchResults.value.length, 0)
    assert.equal(search.isSearching.value, false)

    search.query.value = 'beta'
    const closedSearch = startSearch()
    search.close()
    search.open()
    searches[6].resolve(items)
    await closedSearch
    assert.equal(search.searchResults.value.length, 0)
    assert.equal(search.isSearching.value, false)

    const previousLocale = locale.value
    try {
      setLocale('zh-CN')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'FILE' }), 'Alpha Subject · 文件')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'URL' }), 'Alpha Subject · 网页')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'TEXT' }), 'Alpha Subject · 文本')
      setLocale('en')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'FILE' }), 'Alpha Subject · File')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'URL' }), 'Alpha Subject · Web')
      assert.equal(search.formatSubtitle({ ...items[3], snippet: 'TEXT' }), 'Alpha Subject · Text')
    } finally {
      setLocale(previousLocale)
    }
  } finally {
    scope.stop()
  }
})

test('the palette searches all 5 local SQLite tables and discards reads from a replaced login', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  const pinia = createPinia()
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    disposePinia(pinia)
    loader.deregister()
  })
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
  const globalSearch = await import('../src/services/globalSearch.ts')
  const { getLocalRepository, localDb } = await import('../src/services/localDb.ts')
  setActivePinia(pinia)
  const auth = useAuthStore()
  const knowledge = useKnowledgeStore()
  const logIn = (id) => auth.setSession({
    user: { id, hasAvatar: false },
    tokens: { accessToken: 'access', refreshToken: 'refresh' },
    sessionId: `${id}-session`,
    serverDeviceId: 'search-device',
  })
  let timer
  const createPalette = () => scope.run(() => setupComponent(searchPalette, {}, {
    '@/store/useAuthStore': { useAuthStore },
    '@/components/modal/modalManager': {
      hasPreventCloseModal: () => false,
      registerModal: () => 1100,
      unregisterModal() {},
      updateModalContainer() {},
    },
    '@/services/localCore': {},
    '@/services/localProjectionEvents': { subscribeProjectionChange: () => () => {} },
    '@/services/globalSearch': globalSearch,
    '@tabler/icons-vue': stubIcons,
    'vue-router': { useRouter: () => ({ push: assert.fail }) },
  }, {
    setTimeout: (callback) => { timer = callback; return 1 },
    clearTimeout: () => { timer = undefined },
  }))
  const anonymous = createPalette()
  anonymous.handleKeydown({ ctrlKey: true, key: 'k', preventDefault: assert.fail })
  anonymous.openEvent()
  assert.equal(anonymous.isVisible.value, false)

  logIn('search-user-a')
  const repoA = await getLocalRepository(auth.user.id, auth.serverDeviceId)
  await repoA.upsert('SUBJECT', 'sub-a', { id: 'sub-a', name: 'Linear Algebra', description: 'fixture subject' }, { version: 1 })
  await repoA.upsert('KNOWLEDGE_BLOCK', 'kb-a', { id: 'kb-a', subjectId: 'sub-a', title: 'Eigenvalues', content: 'fixture block' }, { version: 1 })
  await repoA.upsert('NOTE', 'note-a', { id: 'note-a', subjectId: 'sub-a', noteKind: 'STANDALONE', title: 'Lecture 1', contentMarkdown: 'fixture note' }, { version: 1 })
  await repoA.upsert('SOURCE', 'src-a', { id: 'src-a', subjectId: 'sub-a', type: 'FILE', title: 'fixture syllabus.pdf', ingestionStatus: 'READY' }, { version: 1 })
  await repoA.upsert('TASK', 'task-a', { id: 'task-a', subjectId: 'sub-a', title: 'Review proof', description: 'fixture task', status: 'TODO' }, { version: 1 })

  const palette = createPalette()
  palette.openEvent()
  palette.query.value = 'fixture'
  await timer()
  assert.deepEqual(
    palette.searchResults.value.map((item) => item.resourceType),
    ['SUBJECT', 'KNOWLEDGE_BLOCK', 'NOTE', 'SOURCE', 'TASK'],
  )
  assert.equal(palette.searchResults.value[0].subjectName, null)
  assert.equal(palette.searchResults.value[1].subjectName, 'Linear Algebra')
  assert.equal(palette.searchResults.value[2].subjectName, 'Linear Algebra')
  assert.equal(palette.searchResults.value[3].subjectName, 'Linear Algebra')
  assert.equal(palette.searchResults.value[4].subjectName, 'Linear Algebra')
  assert.equal(palette.groupedResults.value.length, 5)

  auth.applyRefresh({ accessToken: 'rotated', refreshToken: 'rotated-refresh' }, 'rotated-session-id')
  assert.equal(palette.isVisible.value, true)
  assert.equal(palette.searchResults.value.length, 5)

  const db = await localDb.init()
  const originalSelect = db.select.bind(db)
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  let blockedFirstSelect = false
  t.mock.method(db, 'select', async (sql, params) => {
    if (!blockedFirstSelect && sql.includes('FROM subjects') && Array.isArray(params) && params[0] === 'search-user-a') {
      blockedFirstSelect = true
      started.resolve()
      await pending.promise
    }
    return originalSelect(sql, params)
  })

  palette.query.value = 'body'
  const search = timer()
  await started.promise
  logIn('search-user-b')
  assert.equal(auth.isAuthenticated, true)
  assert.equal(palette.isVisible.value, false)
  assert.equal(palette.query.value, '')
  assert.equal(palette.searchResults.value.length, 0)
  assert.deepEqual(knowledge.recentBlocks, [])

  const repoB = await getLocalRepository(auth.user.id, auth.serverDeviceId)
  await repoB.upsert('SUBJECT', 'sub-b', { id: 'sub-b', name: 'User B Subject' }, { version: 1 })
  await repoB.upsert('KNOWLEDGE_BLOCK', 'c', { id: 'c', subjectId: 'sub-b', title: 'c', content: 'fixture body' }, { version: 1 })
  await knowledge.loadLocalBlocks()
  pending.resolve()
  await search
  assert.equal(palette.searchResults.value.length, 0)
  assert.equal(palette.isSearching.value, false)
  assert.deepEqual(knowledge.recentBlocks.map((block) => block.id), ['c'])
})

test('the Dashboard detail copies raw text or reports an unsuccessful write', async () => {
  const source = await readFile(new URL('../src/components/knowledge/KnowledgeBlockViewDialog.vue', import.meta.url), 'utf8')
  const clipboardSource = await readFile(new URL('../src/utils/clipboard.ts', import.meta.url), 'utf8')
  const clipboardJs = ts.transpileModule(clipboardSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const content = '# 知识块\n原始正文'
  for (const mode of ['native', 'missing', 'rejected', 'declined', 'throws']) {
    const feedback = []
    const writes = []
    const activeFields = new Set()
    let selectedField
    let focusRestored = false
    const originalRange = {}
    const ranges = [originalRange]
    class HTMLElement {
      focus() { focusRestored = true }
    }
    const navigator = mode === 'missing' ? {} : {
      clipboard: { writeText: async (text) => {
        if (mode !== 'native') throw new Error('permission denied')
        writes.push(text)
      } },
    }
    const selectionObj = {
      rangeCount: ranges.length,
      getRangeAt: index => ({ cloneRange: () => ranges[index] }),
      removeAllRanges: () => { ranges.length = 0 },
      addRange: range => ranges.push(range),
    }
    const mockDocument = {
      activeElement: new HTMLElement(),
      getSelection: () => selectionObj,
      body: {
        appendChild: field => activeFields.add(field),
        removeChild: field => activeFields.delete(field),
      },
      createElement(tag) {
        assert.equal(tag, 'textarea')
        return {
          value: '',
          style: {},
          setAttribute() {},
          setSelectionRange() {},
          select() {
            selectedField = this
          },
        }
      },
      execCommand(command) {
        assert.equal(command, 'copy')
        assert.ok(activeFields.has(selectedField))
        if (mode === 'throws') throw new Error('copy blocked')
        if (mode === 'declined') return false
        writes.push(selectedField.value)
        return true
      },
    }
    const mockWindow = {
      isSecureContext: true,
      getSelection: () => selectionObj,
    }
    const clipboardExports = {}
    runInNewContext(clipboardJs, {
      exports: clipboardExports,
      navigator,
      document: mockDocument,
      window: mockWindow,
    })
    const dialog = setupComponent(source, { modelValue: true, block: { content } }, {
      'vue-router': { useRouter: () => ({}) },
      '@/utils/markdown': { renderMarkdown: value => value },
      '@/utils/clipboard': { copyTextSafely: clipboardExports.copyTextSafely },
      '@/components/modal/ModalShell.vue': {},
      'element-plus': { ElMessage: {
        success: () => feedback.push('success'),
        error: () => feedback.push('error'),
      } },
    }, {
      setTimeout: () => 0,
      clearTimeout: () => {},
    })
    await dialog.handleCopy()
    const succeeded = mode !== 'declined' && mode !== 'throws'
    assert.deepEqual(writes, succeeded ? [content] : [], mode)
    assert.deepEqual(feedback, [succeeded ? 'success' : 'error'], mode)
    assert.equal(dialog.copied.value, succeeded, mode)
    assert.equal(activeFields.size, 0, mode)
    assert.equal(focusRestored, mode !== 'native', mode)
    assert.deepEqual(ranges, [originalRange], mode)
  }
})

test('useKnowledgeStore loadLocalBlocks(subjectId) scopes return values without clobbering global recentBlocks', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  const pinia = createPinia()
  t.after(() => {
    disposePinia(pinia)
    loader.deregister()
  })
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
  const { getLocalRepository } = await import('../src/services/localDb.ts')
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.setSession({
    user: { id: 'kb-global-scope-user' },
    tokens: { accessToken: 'a', refreshToken: 'r' },
    sessionId: 'kb-global-scope-session',
    serverDeviceId: 'kb-global-scope-device',
  })
  const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
  await repo.upsert('KNOWLEDGE_BLOCK', 'kb-sub-a', { id: 'kb-sub-a', subjectId: 'sub-a', title: 'Alpha', content: 'A' }, { version: 1 })
  await repo.upsert('KNOWLEDGE_BLOCK', 'kb-sub-b', { id: 'kb-sub-b', subjectId: 'sub-b', title: 'Beta', content: 'B' }, { version: 1 })

  const store = useKnowledgeStore()
  const scoped = await store.loadLocalBlocks('sub-a')
  assert.deepEqual(scoped.map((item) => item.id), ['kb-sub-a'])
  assert.deepEqual(store.recentBlocks.map((item) => item.id).sort(), ['kb-sub-a', 'kb-sub-b'])
  assert.deepEqual(store.blocksForSubject('sub-b').map((item) => item.id), ['kb-sub-b'])
})

test('useKnowledgeStore loadLocalBlocks awaits superseding same-generation load and resolves empty on auth switch', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  const pinia = createPinia()
  t.after(() => {
    disposePinia(pinia)
    loader.deregister()
  })
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const { useKnowledgeStore } = await import('../src/store/useKnowledgeStore.ts')
  const { getLocalRepository } = await import('../src/services/localDb.ts')
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.setSession({
    user: { id: 'kb-race-user' },
    tokens: { accessToken: 'a', refreshToken: 'r' },
    sessionId: 'kb-race-session',
    serverDeviceId: 'kb-race-device',
  })
  const repo = await getLocalRepository(auth.user.id, auth.serverDeviceId)
  await repo.upsert('KNOWLEDGE_BLOCK', 'kb-c', { id: 'kb-c', subjectId: 'sub-c', title: 'Gamma', content: 'C' }, { version: 1 })

  const origList = repo.list.bind(repo)
  const firstReadStarted = Promise.withResolvers()
  const releaseFirstRead = Promise.withResolvers()
  const secondReadStarted = Promise.withResolvers()
  const releaseSecondRead = Promise.withResolvers()
  let kbReadCount = 0
  repo.list = async (resourceType, options) => {
    if (resourceType === 'KNOWLEDGE_BLOCK') {
      kbReadCount += 1
      if (kbReadCount === 1) {
        firstReadStarted.resolve()
        await releaseFirstRead.promise
      } else if (kbReadCount === 2) {
        secondReadStarted.resolve()
        await releaseSecondRead.promise
      }
    }
    return origList(resourceType, options)
  }

  const store = useKnowledgeStore()
  let firstResolved = false
  const unscopedFirstLoad = store.loadLocalBlocks().then((items) => {
    firstResolved = true
    return items
  })
  await firstReadStarted.promise

  const secondScopedLoad = store.loadLocalBlocks('sub-c')
  await secondReadStarted.promise

  // Release the older read while the newer read is still in flight so call #1 hits `await latestBlockLoadPromise`
  releaseFirstRead.resolve()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(firstResolved, false, 'superseded loadLocalBlocks must await the active newer load')

  await repo.upsert('KNOWLEDGE_BLOCK', 'kb-d', { id: 'kb-d', subjectId: 'sub-d', title: 'Delta', content: 'D' }, { version: 1 })
  releaseSecondRead.resolve()
  const [secondResult, firstResult] = await Promise.all([secondScopedLoad, unscopedFirstLoad])
  assert.deepEqual(secondResult.map((item) => item.id), ['kb-c'])
  assert.deepEqual(firstResult.map((item) => item.id).sort(), ['kb-c', 'kb-d'])

  // Auth switch while a read is in flight resolves promptly to []
  const switchStarted = Promise.withResolvers()
  const releaseSwitchRead = Promise.withResolvers()
  let gatedSwitchRead = true
  repo.list = async (resourceType, options) => {
    if (resourceType === 'KNOWLEDGE_BLOCK' && gatedSwitchRead) {
      gatedSwitchRead = false
      switchStarted.resolve()
      await releaseSwitchRead.promise
    }
    return origList(resourceType, options)
  }
  const inFlightBeforeSwitch = store.loadLocalBlocks()
  await switchStarted.promise
  auth.setSession({
    user: { id: 'kb-race-user-2' },
    tokens: { accessToken: 'a2', refreshToken: 'r2' },
    sessionId: 'kb-race-session-2',
    serverDeviceId: 'kb-race-device-2',
  })
  releaseSwitchRead.resolve()
  const afterSwitchResult = await inFlightBeforeSwitch
  assert.deepEqual(afterSwitchResult, [])
})

test('SearchPalette clears results and search state on origin=reset, and searchGlobalLocal throws SessionDatabaseFrozenError when frozen', async (t) => {
  const root = new URL('../src/', import.meta.url)
  const loader = registerHooks({
    resolve(specifier, context, nextResolve) {
      const withExtension = /\.[cm]?[jt]s$/.test(specifier) ? specifier : specifier + '.ts'
      if (specifier.startsWith('@/')) return nextResolve(new URL(withExtension.slice(2), root).href, context)
      if (specifier.startsWith('.') && context.parentURL?.startsWith(root.href)) {
        return nextResolve(new URL(withExtension, context.parentURL).href, context)
      }
      return nextResolve(specifier, context)
    },
  })
  const { publishProjectionChange, subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const { SessionDatabaseFrozenError } = await import('../src/services/localCore.ts')
  const { useAuthStore } = await import('../src/store/useAuthStore.ts')
  const globalSearch = await import('../src/services/globalSearch.ts')
  const { localDb } = await import('../src/services/localDb.ts')

  const pinia = createPinia()
  const scope = effectScope()
  const mountCallbacks = []
  const unmountCallbacks = []
  t.after(() => {
    for (const fn of unmountCallbacks) fn()
    scope.stop()
    disposePinia(pinia)
    loader.deregister()
  })

  const search = scope.run(() => setupComponent(searchPalette, {}, {
    vue: {
      computed,
      defineComponent,
      nextTick,
      ref,
      watch,
      onMounted(cb) { mountCallbacks.push(cb) },
      onUnmounted(cb) { unmountCallbacks.push(cb) },
    },
    '@/store/useAuthStore': {
      useAuthStore: () => ({ isAuthenticated: true, loginGeneration: Symbol(), user: { id: 'search-reset-u' }, serverDeviceId: 'search-reset-d' }),
    },
    '@/components/modal/modalManager': {
      hasPreventCloseModal: () => false,
      registerModal: () => 1100,
      unregisterModal() {},
      updateModalContainer() {},
    },
    '@/services/localCore': {},
    '@/services/localProjectionEvents': { publishProjectionChange, subscribeProjectionChange },
    '@/services/globalSearch': {
      GLOBAL_SEARCH_TYPE_ORDER,
      resolveGlobalSearchRoute,
      searchGlobalLocal: async () => [],
    },
    '@tabler/icons-vue': stubIcons,
    'vue-router': { useRouter: () => ({ push: () => undefined }) },
  }, {
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    window: { addEventListener() {}, removeEventListener() {} },
  }))
  for (const cb of mountCallbacks) cb()

  search.open()
  search.query.value = 'resettable'
  search.isSearching.value = true
  search.selectedIndex.value = 0
  search.searchResults.value = [{
    resourceType: 'SUBJECT', id: 'sub-x', subjectId: 'sub-x', subjectName: null, title: 'X', snippet: 'd', updatedAt: null,
  }]

  publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'reset' })
  assert.equal(search.searchResults.value.length, 0)
  assert.equal(search.selectedIndex.value, -1)
  assert.equal(search.isSearching.value, false)

  await localDb.init()
  setActivePinia(pinia)
  const auth = useAuthStore()
  const frozenUser = `search-frozen-${Date.now()}`
  const frozenDev = `search-frozen-dev-${Date.now()}`
  auth.setSession({
    user: { id: frozenUser, email: 'search@example.test' },
    tokens: { accessToken: 'tok-s', refreshToken: 'ref-s' },
    sessionId: 'sess-s',
    serverDeviceId: frozenDev,
  })
  auth.clearSession()
  await assert.rejects(() => globalSearch.searchGlobalLocal(frozenUser, 'alpha', { serverDeviceId: frozenDev }), SessionDatabaseFrozenError)
})

test('modalManager allocates increasing zIndex, yields Esc/Tab to external Element Plus overlays, and SearchPalette cancels pending search on reset', async (t) => {
  const winListeners = new Map()
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  let externalOverlayVisible = false
  const fakeWindow = {
    addEventListener(type, fn, capture) { winListeners.set(`${type}:${Boolean(capture)}`, fn) },
    removeEventListener(type, _fn, capture) { winListeners.delete(`${type}:${Boolean(capture)}`) },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  }
  const fakeOverlayEl = {
    getAttribute: () => null,
    style: { display: 'block', visibility: 'visible' },
  }
  globalThis.window = fakeWindow
  globalThis.document = {
    activeElement: null,
    body: { style: { overflow: '' } },
    querySelectorAll: () => (externalOverlayVisible ? [fakeOverlayEl] : []),
  }
  t.after(() => {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
  })

  const modalManager = await import('../src/components/modal/modalManager.ts')
  let locked = false
  let firstEsc = 0
  let secondEsc = 0
  const z1 = modalManager.registerModal('layer1-m1', () => { firstEsc += 1 }, null, { preventClose: () => locked })
  const z2 = modalManager.registerModal('layer1-m2', () => { secondEsc += 1 }, null)
  t.after(() => {
    modalManager.unregisterModal('layer1-m2')
    modalManager.unregisterModal('layer1-m1')
  })
  assert.ok(z2 > z1 && z1 >= 1100 && z2 < 2000)
  assert.equal(modalManager.hasPreventCloseModal(), false)
  locked = true
  assert.equal(modalManager.hasPreventCloseModal(), true)

  const captureKeydown = winListeners.get('keydown:true')
  assert.ok(captureKeydown)

  // External overlay (e.g. ElMessageBox or ElDatePicker popper) suppresses capture-phase Esc swallowing.
  externalOverlayVisible = true
  let stopped = false
  captureKeydown({ key: 'Escape', isComposing: false, stopImmediatePropagation() { stopped = true }, preventDefault() {} })
  assert.equal(stopped, false)
  assert.equal(firstEsc, 0)
  assert.equal(secondEsc, 0)

  // IME composing also bypasses Esc swallowing.
  externalOverlayVisible = false
  captureKeydown({ key: 'Escape', isComposing: true, stopImmediatePropagation() { stopped = true }, preventDefault() {} })
  assert.equal(secondEsc, 0)

  // Normal Esc fires only top modal.
  captureKeydown({ key: 'Escape', isComposing: false, stopImmediatePropagation() { stopped = true }, preventDefault() {} })
  assert.equal(stopped, true)
  assert.equal(secondEsc, 1)
  assert.equal(firstEsc, 0)

  // SearchPalette handles uppercase Ctrl+K, blocks opening when preventClose modal is active, and cancels pending timer on reset.
  const { publishProjectionChange, subscribeProjectionChange } = await import('../src/services/localProjectionEvents.ts')
  const timers = new Map()
  let clearedCount = 0
  let searchCallCount = 0
  let preventCloseFlag = true
  const scope = effectScope()
  const paletteWinListeners = new Map()
  const mountCallbacks = []
  const unmountCallbacks = []
  t.after(() => {
    for (const fn of unmountCallbacks) fn()
    scope.stop()
  })
  const search = scope.run(() => setupComponent(searchPalette, {}, {
    vue: {
      computed,
      defineComponent,
      nextTick,
      ref,
      watch,
      onMounted(cb) { mountCallbacks.push(cb) },
      onUnmounted(cb) { unmountCallbacks.push(cb) },
    },
    '@/store/useAuthStore': {
      useAuthStore: () => ({ isAuthenticated: true, loginGeneration: Symbol(), user: { id: 'u-reset-timer' }, serverDeviceId: 'd-reset-timer' }),
    },
    '@/components/modal/modalManager': {
      hasPreventCloseModal: () => preventCloseFlag,
      registerModal: () => 1120,
      unregisterModal() {},
      updateModalContainer() {},
    },
    '@/services/localCore': {},
    '@/services/localProjectionEvents': { publishProjectionChange, subscribeProjectionChange },
    '@/services/globalSearch': {
      GLOBAL_SEARCH_TYPE_ORDER,
      resolveGlobalSearchRoute,
      searchGlobalLocal: async () => {
        searchCallCount += 1
        return [{ resourceType: 'SUBJECT', id: 's-stale', subjectId: 's-stale', subjectName: null, title: 'Stale', snippet: '', updatedAt: null }]
      },
    },
    '@tabler/icons-vue': stubIcons,
    'vue-router': { useRouter: () => ({ push: () => undefined }) },
  }, {
    setTimeout: (cb) => { const id = Symbol(); timers.set(id, cb); return id },
    clearTimeout: (id) => { if (timers.delete(id)) clearedCount += 1 },
    window: {
      addEventListener: (type, fn) => paletteWinListeners.set(type, fn),
      removeEventListener: (type) => paletteWinListeners.delete(type),
    },
  }))
  for (const cb of mountCallbacks) cb()
  const keydown = paletteWinListeners.get('keydown')
  assert.ok(keydown)

  // Ctrl+K is ignored while a preventClose modal is active.
  keydown({ ctrlKey: true, key: 'K', isComposing: false, preventDefault() {} })
  assert.equal(search.isVisible.value, false)

  // Case-insensitive Ctrl+K ('K' under CapsLock) opens SearchPalette when allowed.
  preventCloseFlag = false
  keydown({ ctrlKey: true, key: 'K', isComposing: false, preventDefault() {} })
  assert.equal(search.isVisible.value, true)

  search.query.value = 'stale'
  assert.equal(timers.size, 1)
  const [queuedTimerId, queuedCallback] = timers.entries().next().value
  publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'reset' })
  assert.ok(clearedCount >= 1)
  assert.equal(timers.has(queuedTimerId), false)
  // Even if an already-started callback resolves later, seq invalidation discards stale results.
  await queuedCallback()
  assert.equal(search.searchResults.value.length, 0)
  assert.equal(searchCallCount, 1)
})

function setupComponent(source, props, imports, globals) {
  const { descriptor } = parse(source)
  const { content } = compileScript(descriptor, { id: 'dashboard-search-navigation' })
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const modules = {
    vue: { computed, defineComponent, nextTick, ref, watch, onBeforeUnmount() {}, onMounted() {}, onUnmounted() {} },
    '@tabler/icons-vue': {},
    '@/i18n': { t },
    ...imports,
  }
  const exports = {}
  runInNewContext(outputText, {
    ...globals,
    exports,
    require(name) {
      assert.ok(Object.hasOwn(modules, name), name)
      return modules[name]
    },
  })
  return exports.default.setup(props, { expose() {}, emit: assert.fail })
}
