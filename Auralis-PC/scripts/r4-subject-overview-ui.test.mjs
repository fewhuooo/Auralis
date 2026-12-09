import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'

const root = path.resolve(import.meta.dirname, '..')
const read = file => readFile(path.join(root, file), 'utf8')

test('overview presentation components remain local and side-effect free', async () => {
  for (const file of ['SubjectOverviewSection.vue', 'FileOutlineList.vue', 'OverviewSummaryView.vue']) {
    const source = await read(`src/components/subject/${file}`)
    assert.doesNotMatch(source, /fetch\(|axios|localStorage|sessionStorage|useSourceStore|useSubjectStore/)
  }
})

test('subject overview is default-collapsed and generated only from an emitted action', async () => {
  const source = await read('src/components/subject/SubjectOverviewSection.vue')
  assert.match(source, /collapsed:\s*true/)
  assert.match(source, />学科总览</)
  assert.match(source, /emit\('generate'\)/)
  assert.match(source, /当前内容仍可查看/)
})

test('subject overview exposes a separate outline regeneration action and compares stale state even with no usable files', async () => {
  const component = await read('src/components/subject/SubjectOverviewSection.vue')
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(component, /重新生成大纲/)
  assert.match(component, /generate-outline/)
  assert.match(workspace, /overviewGeneration\.regenerateSubjectOverview\(launchSubjectId, 'ALL'\)/)
  assert.doesNotMatch(workspace, /subjectOverviewRecord\.value\.inputFingerprint\)\s*\)/)
  assert.doesNotMatch(workspace, /subjectOverviewRecord\.value\?\.inputFingerprint\s*&&\s*usable\.length/)
})

test('file outlines render inline with summary and regeneration entry points', async () => {
  const source = await read('src/components/subject/FileOutlineList.vue')
  assert.match(source, /file\.outline/)
  assert.match(source, /select-summary/)
  assert.match(source, /重新生成大纲/)
  assert.match(source, /重新生成全部/)
  assert.match(source, /renderMarkdown\(file\.outlineMarkdown\)/)
  assert.doesNotMatch(source, /outline-subtabs|tab-bar/)
})

test('middle summary view preserves old content during regeneration or error', async () => {
  const source = await read('src/components/subject/OverviewSummaryView.vue')
  assert.doesNotMatch(source, /正在生成新版本，当前总结继续保留/)
  assert.match(source, /error/)
  assert.match(source, /当前内容仍可查看/)
  assert.match(source, /renderMarkdown\(summaryMarkdown\)/)
  assert.doesNotMatch(source, /调整要求/)
})

test('automatic subject-local conflict resolution claims its authenticated scope before runtime refresh can re-enter', async () => {
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  const start = workspace.indexOf('const resolveOverviewSyncConflict =')
  const end = workspace.indexOf('\nconst resolveSubjectOverviewConflict', start)
  assert.ok(start >= 0 && end > start)
  const resolver = workspace.slice(start, end)
  const resolverBody = resolver.indexOf('const resolve = async () => {')
  const guardCondition = resolver.indexOf("if (scopeType === 'SUBJECT' && choice === 'LOCAL' && silent)")
  const guard = resolver.indexOf('return runOverviewConflictResolutionOnce(key, resolve)')
  const direct = resolver.indexOf('return resolve()', guardCondition)
  const ensure = resolver.indexOf('await ensureOverviewRuntime()')
  assert.ok(resolverBody >= 0 && ensure > resolverBody && guardCondition > ensure && guard > guardCondition,
    'only the automatic SUBJECT/LOCAL path must pass its resolver callback through the in-flight guard')
  assert.ok(direct > guard, 'other choices and FILE scopes must execute the original resolver body directly')
  assert.match(resolver, /JSON\.stringify\(\[userId, serverDeviceId, scopeType, scopeId, revisionKey\]\)/)
  assert.match(resolver, /isComponentMounted && authStore\.isAuthenticated/)
  assert.match(resolver, /authStore\.user\?\.id === userId/)
  assert.match(resolver, /capturedRepository\.isScopeFenceTokenCurrent\(capturedFenceToken\)/)
  assert.match(resolver, /activeSourceFiles\.value\.some\(file => file\.id === scopeId && file\.ingestionRevision === revisionKey\)/)
  assert.match(resolver, /if \(options\.isCurrent\(\)\) await refreshOverviewCache\(\)/)
})

test('SubjectWorkspace integrates overview generation into notes drawer and WorkspaceNoteEditor', async () => {
  const source = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(source, /tier2Mode === 'notes'/)
  assert.match(source, /<WorkspaceNoteEditor/)
  assert.match(source, /centerView === 'note'/)
  assert.match(source, /syncOverviewRecordsToNotes/)
  assert.match(source, /overviewGeneration\.regenerateSubjectOverview\(launchSubjectId, 'ALL'\)/)
})

test('manual overview handlers branch on structured results and refresh only after success', async () => {
  const source = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(source, /result\.status/)
  assert.match(source, /SOURCE_NOT_READY|SOURCE_NOT_ELIGIBLE/)
  assert.match(source, /REVISION_MISMATCH/)
  assert.match(source, /NO_USABLE_INPUT/)
  assert.match(source, /文件尚未处理完成/)
  assert.match(source, /文件版本已变化，请刷新后重试/)
  assert.match(source, /没有可用于生成的内容/)
  assert.match(source, /生成失败，请重试/)
  assert.match(source, /result\.status\s*===\s*['"]STARTED['"]/)
  assert.match(source, /已更新/)
  assert.match(source, /if\s*\(applyManualOverviewResult\(result/)
})

test('file outline preserves old content with an actionable retry message', async () => {
  const source = await read('src/components/subject/FileOutlineList.vue')
  assert.match(source, /当前内容仍可查看/)
  assert.match(source, /file\.error\s*&&\s*\(file\.outlineMarkdown\s*\|\|\s*file\.summaryMarkdown\)/)
  assert.match(source, /重新生成/)
})

test('generation edit conflicts route SUBJECT and FILE notes in SubjectWorkspace to WorkspaceNoteEditor Keep/Use actions', async () => {
  const file = await read('src/components/subject/FileOutlineList.vue')
  const subject = await read('src/components/subject/SubjectOverviewSection.vue')
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(file, /v-for="conflict in file\.generationConflicts \?\? \[\]"/)
  assert.match(subject, /v-for="conflict in overview\?\.generationConflicts \?\? \[\]"/)
  for (const source of [file, subject]) {
    assert.match(source, /保留我的修改/)
    assert.match(source, /使用AI结果/)
    assert.match(source, /conflict\.result\.summaryMarkdown/)
    assert.doesNotMatch(source, /v-html="(?!renderMarkdown\()/)
  }

  assert.match(workspace, /const resolveGenerationEditConflict = async \(scopeType:/)
  assert.match(workspace, /capturedRepository\.isScopeFenceTokenCurrent\(capturedFenceToken\)/)
  assert.match(workspace, /currentSubjectSwitchGen === capturedSwitchGeneration/)
  assert.match(workspace, /capturedRepository\.resolveGenerationEditConflict\(clientWriteId,choice,isCurrent,validateInputs\)/)

  const { descriptor, errors } = parse(workspace, { filename: 'SubjectWorkspace/index.vue' })
  assert.deepEqual(errors, [])
  const script = ts.createSourceFile('workspace.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const targetNames = new Set(['resolveSubjectGenerationEditConflict', 'activeOverviewConflicts', 'resolveActiveOverviewConflict'])
  const declarations = script.statements
    .filter(statement => ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some(decl => targetNames.has(decl.name.getText(script))))
    .map(statement => statement.getText(script))
    .join('\n')
  assert.match(declarations, /activeOverviewConflicts/)
  assert.match(declarations, /resolveActiveOverviewConflict/)

  const resolutions = []
  const subjectId = ref('sub-1')
  const selectedFileId = ref(null)
  const activeEditorNote = ref(null)
  const noteScopeContext = ref({ kind: 'subject', id: 'sub-1' })
  const activeSourceFiles = ref([
    { id: 'file-1', subjectId: 'sub-1', title: 'Doc 1', ingestionRevision: 'rev-1' },
  ])
  const subjectConflict = {
    clientWriteId: 'cw-subj-1',
    mode: 'SUMMARY',
    result: { schemaVersion: 2, title: 'Subject AI', outlineMarkdown: null, summaryMarkdown: 'New Subject AI' },
  }
  const fileConflict = {
    clientWriteId: 'cw-file-1',
    mode: 'ALL',
    result: { schemaVersion: 2, title: 'File AI', outlineMarkdown: '- O', summaryMarkdown: 'New File AI' },
  }
  const subjectOverviewRecord = ref({
    scopeType: 'SUBJECT',
    scopeId: 'sub-1',
    revisionKey: 'subject-v1',
    generationConflicts: [subjectConflict],
  })
  const fileOverviewRecords = ref({
    'file-1': {
      scopeType: 'FILE',
      scopeId: 'file-1',
      sourceId: 'file-1',
      ingestionRevision: 'rev-1',
      revisionKey: 'rev-1',
      generationConflicts: [fileConflict],
    },
  })
  const selectedFile = computed(() => activeSourceFiles.value.find(f => f.id === selectedFileId.value) || null)
  const selectedSourceId = computed(() => selectedFile.value?.id)
  const activeNoteScopeResolved = computed(() => {
    const current = activeEditorNote.value
    if (current?.noteKind === 'FILE_AI' && current.sourceId) return 'FILE'
    if (current?.noteKind === 'SUBJECT_AI') return 'SUBJECT'
    if (current) return null
    if (noteScopeContext.value?.kind === 'file') return 'FILE'
    if (noteScopeContext.value?.kind === 'subject') return 'SUBJECT'
    return null
  })
  const getFileOverviewRecord = (f, allowUnknown = false) => {
    const record = fileOverviewRecords.value[f.id]
    return (f.ingestionRevision ? record?.ingestionRevision === f.ingestionRevision : allowUnknown) ? record : undefined
  }
  const resolveGenerationEditConflict = (scopeType, scopeId, revisionKey, clientWriteId, choice) => {
    resolutions.push({ scopeType, scopeId, revisionKey, clientWriteId, choice })
  }
  const resolveSubjectOverviewConflict = () => {}
  const resolveFileOverviewConflict = () => {}

  const { outputText } = ts.transpileModule(`
    ${declarations}
    return { activeOverviewConflicts, resolveActiveOverviewConflict }
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  const scope = effectScope()
  try {
    const state = scope.run(() => new Function(
      'computed', 'subjectId', 'selectedFileId', 'selectedFile', 'selectedSourceId',
      'activeEditorNote', 'noteScopeContext', 'activeNoteScopeResolved', 'activeSourceFiles',
      'subjectOverviewRecord', 'fileOverviewRecords', 'getFileOverviewRecord',
      'resolveGenerationEditConflict', 'resolveSubjectOverviewConflict', 'resolveFileOverviewConflict',
      `${outputText}`,
    )(
      computed, subjectId, selectedFileId, selectedFile, selectedSourceId,
      activeEditorNote, noteScopeContext, activeNoteScopeResolved, activeSourceFiles,
      subjectOverviewRecord, fileOverviewRecords, getFileOverviewRecord,
      resolveGenerationEditConflict, resolveSubjectOverviewConflict, resolveFileOverviewConflict,
    ))

    activeEditorNote.value = { id: 'note-subj', noteKind: 'SUBJECT_AI', subjectId: 'sub-1' }
    assert.deepEqual(state.activeOverviewConflicts.value, [subjectConflict])
    state.resolveActiveOverviewConflict({ clientWriteId: 'cw-subj-1', choice: 'USE_AI' })

    activeEditorNote.value = { id: 'note-file', noteKind: 'FILE_AI', subjectId: 'sub-1', sourceId: 'file-1' }
    assert.deepEqual(state.activeOverviewConflicts.value, [fileConflict])
    state.resolveActiveOverviewConflict({ clientWriteId: 'cw-file-1', choice: 'KEEP_LOCAL' })

    activeEditorNote.value = { id: 'note-custom', noteKind: 'CUSTOM', subjectId: 'sub-1' }
    assert.deepEqual(state.activeOverviewConflicts.value, [])

    assert.deepEqual(resolutions, [
      { scopeType: 'SUBJECT', scopeId: 'sub-1', revisionKey: 'subject-v1', clientWriteId: 'cw-subj-1', choice: 'USE_AI' },
      { scopeType: 'FILE', scopeId: 'file-1', revisionKey: 'rev-1', clientWriteId: 'cw-file-1', choice: 'KEEP_LOCAL' },
    ])
  } finally {
    scope.stop()
  }
})

test('SubjectWorkspace keeps chat failures in the chat region and retries the pending message', async () => {
  const source = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(source, /class="ai-messages"[\s\S]*role="alert"/)
  assert.match(source, /chatStore\.lastError/)
  assert.match(source, /chatStore\.retryPendingMessage\(pending\.id\)/)
  assert.match(source, /@click="retryChat"/)
  assert.match(source, /<template v-if="msg\.status !== 'FAILED'">[\s\S]*?<ChatContentRenderer/)
  assert.match(source, /msg\.status === 'FAILED' \? t\(messages\.generationFailed\) : t\(messages\.partialReply\)/)
  assert.match(source, /class="chat-retry-reply-btn" @click="handleRetryAssistantMessage\(msg\.id\)"/)
})

test('file overview failures expose direct retry actions with classified copy', async () => {
  const fileOutlineSource = await read('src/components/subject/FileOutlineList.vue')
  const summaryViewSource = await read('src/components/subject/OverviewSummaryView.vue')
  const workspaceSource = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(fileOutlineSource, />重新生成</)
  assert.match(fileOutlineSource, /emit\('regenerate'/)
  assert.match(fileOutlineSource, /summaryMarkdown\s*\?\s*['"]OUTLINE['"]\s*:\s*['"]ALL['"]/)
  assert.match(summaryViewSource, />重新生成</)
  assert.match(summaryViewSource, /emit\('regenerate'/)
  assert.match(summaryViewSource, /summary-notice--error[\s\S]*重新生成/)
  assert.match(workspaceSource, /overviewFailureMessage\(record\??\.errorCode\)/)
  assert.doesNotMatch(workspaceSource, /setTimeout\([^)]*regenerateFileOverview/)
})

test('file overview failure notice and retry buttons enforce mutual exclusion and disabled state', async () => {
  const source = await read('src/components/subject/FileOutlineList.vue')
  assert.match(source, /v-if="file\.error\s*&&\s*\(file\.outlineMarkdown\s*\|\|\s*file\.summaryMarkdown\)"/)
  assert.doesNotMatch(source, /<p\s+v-if="file\.error"\s+class="file-outline__notice"/)

  const retryButtons = [...source.matchAll(/<button\b[\s\S]*?>/g)]
    .map(([button]) => button)
    .filter((button) => button.includes('class="file-outline__retry"') && button.includes("emit('regenerate'"))
  assert.equal(retryButtons.length, 2)
  for (const button of retryButtons) {
    assert.match(button, /:disabled="file\.isGenerating"/)
  }
  const conflictButtons = [...source.matchAll(/<button\b[\s\S]*?>/g)]
    .map(([button]) => button)
    .filter((button) => button.includes('class="file-outline__retry"') && button.includes("emit('resolve-sync-conflict'"))
  assert.equal(conflictButtons.length, 2)
  assert.match(conflictButtons[0], /choice:\s*'LOCAL'/)
  assert.match(conflictButtons[1], /choice:\s*'REMOTE'/)
  assert.match(source, /\.file-outline__retry:disabled/)
})

test('overview summary view guarantees exactly one retry action on failure and disables during generation', async () => {
  const source = await read('src/components/subject/OverviewSummaryView.vue')
  assert.match(source, /<button\s+v-if="!error"[\s\S]*?:disabled="isGenerating"[\s\S]*?@click="emit\('regenerate'\)"[\s\S]*?>[\s\S]*?重新生成<\/button>/)
  assert.match(source, /summary-notice--error[\s\S]*?<button[\s\S]*?class="summary-notice__retry"[\s\S]*?:disabled="isGenerating"[\s\S]*?@click="emit\('regenerate'\)"[\s\S]*?>重新生成<\/button>/)
  assert.doesNotMatch(source, /summary-empty__retry/)
  assert.doesNotMatch(source, /class="summary-empty"[\s\S]*?重新生成/)
})

test('subject switch synchronously clears selectedFileId and chat guards against cross-subject file IDs', async () => {
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  assert.match(workspace, /watch\(subjectId,\s*async\s*\(newId\)\s*=>\s*\{[\s\S]*?selectedFileId\.value\s*=\s*null[\s\S]*?startFreshChatSession\(\)/)
  assert.ok(workspace.includes("file.id === selectedFileId.value && file.subjectId === subjectId.value && file.ingestionStatus === 'READY'"),
    'current-file chat context must be limited to a READY source in the active subject')
  assert.ok(workspace.includes("file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY'"),
    'explicit source IDs must be filtered to READY sources in the active subject')
  assert.match(workspace, /sourceStore\.clearActiveSourceFiles\(\)/)
  assert.match(workspace, /currentSubjectSwitchGen\s*!==\s*switchGen\s*\|\|\s*subjectId\.value\s*!==\s*newId/)
  assert.match(workspace, /isSubjectOverviewStale\.value\s*=\s*false/)
  assert.match(workspace, /subjectOverviewManualError\.value\s*=\s*null/)
  assert.match(workspace, /fileOverviewManualErrors\.value\s*=\s*\{\}/)
})

test('workspace mounts and switches local files and knowledge blocks while Chat is pending', async () => {
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  const { descriptor, errors } = parse(workspace, { filename: 'SubjectWorkspace/index.vue' })
  assert.deepEqual(errors, [])
  const script = ts.createSourceFile('workspace.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
  const names = new Set([
    'selectFile', 'chatSessionInitialization', 'startFreshChatSession',
    'isComponentMounted', 'currentSubjectSwitchGen', 'fileSelectionGen', 'workspaceChatSession', 'canUseWorkspaceChat', 'canSendWorkspaceChat',
    'sendChat', 'sendPreset', 'sendSelectionQuestion', 'askSelection', 'clearChat',
  ])
  const lifecycle = script.statements.filter(statement => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some(declaration => names.has(declaration.name.getText(script)))
    }
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
    const call = statement.expression
    return call.expression.getText(script) === 'onMounted'
      || (call.expression.getText(script) === 'watch' && call.arguments[0].getText(script) === 'subjectId')
  }).map(statement => statement.getText(script)).join('\n')
  const subjectId = ref('a')
  const activeSourceFiles = ref([])
  const selectedFileId = ref(null)
  const centerView = ref('overview')
  const chatInput = ref('draft')
  const quotedSelection = ref('quote')
  const knowledgeReads = []
  const chatRequests = []
  const sentMessages = []
  const notifications = []
  const chatStore = reactive({
    activeSession: null,
    startSubjectConversation(id) { return this.startNewSubjectConversation(id) },
    startNewSubjectConversation(id) {
      const request = Promise.withResolvers()
      chatRequests.push({ id, ...request })
      return request.promise
    },
    async sendMessage(content) { sentMessages.push([this.activeSession?.id, content]) },
  })
  const context = {
    subjectId, activeSourceFiles, selectedFileId, centerView, chatStore, chatInput, quotedSelection, ref, computed,
    authStore: { loginGeneration: Symbol('login') },
    ElNotification: notification => notifications.push(notification),
    activeSubject: ref(null),
    isScopeLocked: ref(false),
    isOutlineComposer: ref(false),
    selectedText: ref('selection'),
    isAiStreaming: ref(false),
    showProcessingRequired: ref(false),
    guardWorkspaceChatSourcesReady: () => true,
    chatInputRef: ref(null),
    isAutoScrollLocked: ref(false),
    aiChatReferenceOptions: () => ({}),
    nextTick() {},
    scrollChatToBottom() {},
    route: { query: {} },
    subjectStore: {
      setActiveSubject() {},
      async loadSourceFiles(id) {
        activeSourceFiles.value = [{ id: `${id}-1`, name: 'first.pdf' }, { id: `${id}-2`, name: 'second.pdf' }]
      },
    },
    sourceStore: { clearActiveSourceFiles: () => { activeSourceFiles.value = [] } },
    noteStore: {
      notes: [],
      isLoading: false,
      async loadLocalNotes() { return [] },
      notesForSubject() { return [] },
    },
    blockStore: { async fetchBlocks(_subject, id) { knowledgeReads.push(id) } },
    async ensureOverviewRuntime() {},
    startProcessingRefresh() {},
    startBlockReviewClock() {},
    stopAllManualOverviews() {},
    subscribeProjectionChange: () => () => {},
    unsubscribeWorkspaceProjection: null,
    reviewStore: { loadSubjectStates: async () => [] },
  }
  for (const name of [
    'selectionPosition', 'selectedAiSourceIds', 'aiReferenceScope',
    'subjectOutlineDraft', 'subjectOutlineBaseline', 'subjectOutlineSave', 'fileOutlineDrafts', 'fileDraftBaselines', 'fileDraftRevisions',
    'fileDraftOutlineGeneratedAt',
    'chapterDraft', 'chapterDrafts', 'fileSectionDrafts', 'fileChapterDrafts', 'selectedSummaryScope',
    'subjectOverviewRecord', 'fileOverviewRecords', 'isSubjectOverviewStale', 'subjectOverviewManualError',
    'fileOverviewManualErrors', 'subjectOverviewGenerating', 'generatingFileIds',
  ]) context[name] = ref(null)
  context.fileOutlineSaves = ref(new Map())
  const execute = new Function(...Object.keys(context), ts.transpileModule(`
    let mount, switchSubject
    const onMounted = callback => { mount = callback }
    const watch = (_source, callback) => { switchSubject = callback }
    ${lifecycle}
    return { mount, switchSubject, selectFile, sendChat, sendPreset, sendSelectionQuestion, askSelection, clearChat }
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)
  const { mount, switchSubject, selectFile, sendChat, sendPreset, sendSelectionQuestion, askSelection, clearChat } = execute(...Object.values(context))
  const mounted = mount()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(knowledgeReads, ['a'])
  assert.equal(selectedFileId.value, 'a-1')
  assert.equal(centerView.value, 'preview')
  await sendChat()
  sendPreset('preset')
  await sendSelectionQuestion('selection question')
  askSelection()
  assert.equal(chatInput.value, 'draft')
  assert.equal(quotedSelection.value, 'quote')
  assert.deepEqual(sentMessages, [])

  chatStore.activeSession = { id: 'conversation-a' }
  chatRequests[0].resolve('conversation-a')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(chatRequests.map(request => request.id), ['a'])
  await mounted

  subjectId.value = 'b'
  const switched = switchSubject('b')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(knowledgeReads, ['a', 'b'])
  assert.equal(selectedFileId.value, 'b-1')
  assert.deepEqual(chatRequests.map(request => request.id), ['a', 'b'])

  await sendChat()
  assert.equal(chatInput.value, 'draft')
  assert.deepEqual(sentMessages, [])

  await selectFile('b-2')
  assert.equal(selectedFileId.value, 'b-2')
  chatRequests[1].reject(new Error('offline'))
  await switched
  assert.deepEqual(chatRequests.map(request => request.id), ['a', 'b'])
  await sendChat()
  assert.equal(chatInput.value, 'draft')
  assert.deepEqual(sentMessages, [])

  clearChat()
  assert.deepEqual(chatRequests.map(request => request.id), ['a', 'b', 'b'])
  chatStore.activeSession = { id: 'conversation-b' }
  chatRequests[2].resolve('conversation-b')
  await new Promise(resolve => setImmediate(resolve))
  quotedSelection.value = 'quote from subject b'
  chatStore.activeRun = { status: 'UNKNOWN', executionActive: true }
  chatStore.isRecovering = true
  await sendChat()
  sendPreset('preset during recovery')
  await sendSelectionQuestion('selection during recovery')
  askSelection()
  assert.equal(chatInput.value, 'draft')
  assert.equal(quotedSelection.value, 'quote from subject b')
  assert.deepEqual(sentMessages, [])
  chatStore.activeRun = null
  chatStore.isRecovering = false
  quotedSelection.value = ''
  await sendChat()
  assert.deepEqual(sentMessages, [['conversation-b', 'draft']])
  assert.equal(chatInput.value, '')

  chatInput.value = 'preserved draft'
  clearChat()
  await sendChat()
  assert.equal(sentMessages.length, 1)
  chatRequests[3].reject(new Error('new conversation unavailable'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(chatInput.value, 'preserved draft')
  assert.equal(chatStore.activeSession.id, 'conversation-b')
  assert.equal(notifications.at(-1).message, 'new conversation unavailable')
  await sendChat()
  assert.deepEqual(sentMessages.at(-1), ['conversation-b', 'preserved draft'])
})

test('subject workspace starts the refresh timer on mount and releases timer and chat transport on unmount', async () => {
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  // 1. 立即在 onMounted 启动轮询，解耦于特定学科异步链路
  assert.match(workspace, /onMounted\(async \(\) => \{[\s\S]*?isComponentMounted = true[\s\S]*?startProcessingRefresh\(\)/)
  // 2. 组件卸载时使代次失效并清理定时器
  assert.match(workspace, /onUnmounted\(\(\) => \{[\s\S]*?isComponentMounted = false[\s\S]*?currentSubjectSwitchGen\+\+[\s\S]*?stopProcessingRefresh\(\)[\s\S]*?chatStore\.abortStream\(\)/)
})

test('SubjectWorkspace subscribes to overview cache updates and refreshes view reactively', async () => {
  const workspace = await read('src/views/SubjectWorkspace/index.vue')
  const syncWakeup = await read('src/services/overviewSyncWakeup.ts')
  const repo = await read('src/services/overviewRepository.ts')
  const coreRepo = await read('../packages/local-core/src/overviewRepository.ts')
  assert.match(syncWakeup, /export const OVERVIEW_CACHE_UPDATED_EVENT = 'auralis-overview-cache-updated'/)
  assert.match(syncWakeup, /subscribeOverviewCacheUpdated/)
  assert.match(repo, /notifyOverviewCacheUpdated/)
  assert.match(coreRepo, /getLatestFileOverview/)
  assert.match(workspace, /subscribeOverviewCacheUpdated\(/)
  assert.match(workspace, /unsubscribeOverviewCache\?\.()/)
  assert.match(workspace, /watch\(activeSourceFiles/)
  assert.match(workspace, /getLatestFileOverview/)
})

test('SubjectWorkspace processing refresh polls only when mounted, visible, non-overlapping, and workspace has active processing', async (t) => {
  const workspace = (await read('src/views/SubjectWorkspace/index.vue')).replaceAll('\r\n', '\n')
  const startIdx = workspace.indexOf('let processingRefreshTimer:')
  const stopFnIdx = workspace.indexOf('const stopProcessingRefresh =', startIdx)
  const endIdx = workspace.indexOf('\n}\n', stopFnIdx) + 3
  assert.ok(startIdx >= 0 && stopFnIdx > startIdx && endIdx > stopFnIdx)
  const pollingSnippet = workspace.slice(startIdx, endIdx)

  t.mock.timers.enable({ apis: ['setInterval'] })
  const documentProcessingStore = reactive({
    hasPendingJobs: false,
    pausedDraftSourceIds: [],
    refresh: async () => undefined,
  })
  const activeSourceFiles = ref([
    { id: 'f-ready', type: 'FILE', ingestionStatus: 'READY' },
    { id: 'f-failed', type: 'FILE', ingestionStatus: 'FAILED' },
    { id: 'u-pending', type: 'URL', ingestionStatus: 'PENDING' },
  ])
  const mockDocument = { visibilityState: 'visible' }
  let refreshCalls = 0
  let rejectPending = null
  documentProcessingStore.refresh = () => {
    refreshCalls += 1
    return new Promise((_resolve, reject) => {
      rejectPending = reject
    })
  }

  const factory = new Function(
    'documentProcessingStore',
    'activeSourceFiles',
    'document',
    ts.transpile(`
      ${pollingSnippet}
      return {
        startProcessingRefresh,
        stopProcessingRefresh,
        tickProcessingRefresh,
        setMounted: (mounted: boolean) => { isComponentMounted = mounted },
        isInFlight: () => processingRefreshInFlight,
      }
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  const ctrl = factory(documentProcessingStore, activeSourceFiles, mockDocument)
  const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve))

  ctrl.startProcessingRefresh()
  t.mock.timers.tick(3000)
  assert.equal(refreshCalls, 0)

  ctrl.setMounted(true)
  ctrl.startProcessingRefresh()
  t.mock.timers.tick(3000)
  assert.equal(refreshCalls, 0)

  activeSourceFiles.value = [{ id: 'f-active', type: 'FILE', ingestionStatus: 'INDEXING' }]
  mockDocument.visibilityState = 'hidden'
  t.mock.timers.tick(1500)
  assert.equal(refreshCalls, 0)

  mockDocument.visibilityState = 'visible'
  t.mock.timers.tick(1500)
  assert.equal(refreshCalls, 1)
  assert.equal(ctrl.isInFlight(), true)

  t.mock.timers.tick(3000)
  assert.equal(refreshCalls, 1)

  rejectPending(new Error('transient refresh error'))
  await flushMicrotasks()
  assert.equal(ctrl.isInFlight(), false)

  activeSourceFiles.value = []
  documentProcessingStore.pausedDraftSourceIds = ['f-paused']
  t.mock.timers.tick(1500)
  assert.equal(refreshCalls, 2)

  ctrl.stopProcessingRefresh()
  assert.equal(ctrl.isInFlight(), false)
  t.mock.timers.tick(3000)
  assert.equal(refreshCalls, 2)
})

test('SubjectWorkspace pane resize cleans up document/window listeners and body styles on blur and unmount', async () => {
  const workspace = (await read('src/views/SubjectWorkspace/index.vue')).replaceAll('\r\n', '\n')
  const startIdx = workspace.indexOf('const tier2Width = ref(25)')
  const rightIdx = workspace.indexOf('const startResizeRight =', startIdx)
  const endIdx = workspace.indexOf('\n}\n', rightIdx) + 3
  assert.ok(startIdx >= 0 && rightIdx > startIdx && endIdx > rightIdx)
  const resizeSnippet = workspace.slice(startIdx, endIdx)

  const docListeners = new Map()
  const winListeners = new Map()
  let containerWidth = 0
  const mockDocument = {
    body: { style: { cursor: '', userSelect: '' } },
    querySelector: () => ({ getBoundingClientRect: () => ({ width: containerWidth }) }),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener: (type, fn) => {
      docListeners.get(type)?.delete(fn)
    },
  }
  const mockWindow = {
    innerWidth: 1000,
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn)
    },
  }

  const factory = new Function(
    'ref',
    'document',
    'window',
    ts.transpile(`
      ${resizeSnippet}
      return { tier2Width, rightWidth, isResizing, startResizeLeft, startResizeRight, stopActiveResize }
    `, { target: ts.ScriptTarget.ES2022 }),
  )
  const ctrl = factory(ref, mockDocument, mockWindow)
  let prevented = 0
  const makeMouseEvent = (clientX) => ({ clientX, preventDefault: () => { prevented += 1 } })

  ctrl.startResizeLeft(makeMouseEvent(250))
  assert.equal(prevented, 1)
  assert.equal(ctrl.isResizing.value, false)
  assert.equal(docListeners.get('mousemove')?.size ?? 0, 0)
  assert.equal(mockDocument.body.style.cursor, '')

  containerWidth = 1000
  ctrl.startResizeLeft(makeMouseEvent(250))
  assert.equal(ctrl.isResizing.value, true)
  assert.equal(mockDocument.body.style.cursor, 'col-resize')
  assert.equal(mockDocument.body.style.userSelect, 'none')
  assert.equal(docListeners.get('mousemove').size, 1)
  assert.equal(docListeners.get('mouseup').size, 1)
  assert.equal(winListeners.get('blur').size, 1)

  for (const fn of docListeners.get('mousemove')) fn({ clientX: 350 })
  assert.equal(ctrl.tier2Width.value, 35)

  for (const fn of [...winListeners.get('blur')]) fn()
  assert.equal(ctrl.isResizing.value, false)
  assert.equal(mockDocument.body.style.cursor, '')
  assert.equal(mockDocument.body.style.userSelect, '')
  assert.equal(docListeners.get('mousemove').size, 0)
  assert.equal(docListeners.get('mouseup').size, 0)
  assert.equal(winListeners.get('blur').size, 0)

  ctrl.startResizeRight(makeMouseEvent(500))
  for (const fn of docListeners.get('mousemove')) fn({ clientX: 400 })
  assert.equal(ctrl.rightWidth.value, 35)

  ctrl.startResizeLeft(makeMouseEvent(350))
  assert.equal(docListeners.get('mousemove').size, 1)
  assert.equal(docListeners.get('mouseup').size, 1)
  assert.equal(winListeners.get('blur').size, 1)

  ctrl.stopActiveResize()
  assert.equal(ctrl.isResizing.value, false)
  assert.equal(mockDocument.body.style.cursor, '')
  assert.equal(mockDocument.body.style.userSelect, '')
  assert.equal(docListeners.get('mousemove').size, 0)
  assert.equal(docListeners.get('mouseup').size, 0)
  assert.equal(winListeners.get('blur').size, 0)
})


