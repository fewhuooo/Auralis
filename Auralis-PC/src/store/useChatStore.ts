import { computed, onScopeDispose, ref, watch } from 'vue'
import { acceptHMRUpdate, defineStore } from 'pinia'
import {
  cancelChatRun,
  createConversation,
  deleteConversation,
  getChatRunStatus,
  getConversation,
  listConversations,
  recoverChatRunAttempt,
  renameConversation,
  retryChatRun,
  type ChatConversationDetail,
  type ChatRunStatus,
  type Protocol1MessageCommand,
  type ReadingContextDto,
} from '@/api/aiClient'
import { useAuthStore } from '@/store/useAuthStore'
import { SyncScopeChangedError } from '@/api/request'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { uuidv7 } from '@/utils/uuid'
import { AiStreamController } from '@/services/aiStreamController'
import {
  buildFallbackProcessTimeline,
  createChatStreamState,
  normalizeChatCitations,
  projectToolTrace,
  reconcileProcessMetadata,
  reduceChatStreamEvent,
  setPart,
  type ChatProcessTimelineItem,
  type ChatStreamState,
} from '@/services/aiStreamReducer'
import { projectChatContentParts } from '@/services/chatContentProjection'
import type { ChatActivityAnswer, ChatActivityDraft, ChatBlockPart, ChatContentPart } from '@/types/chatContent'
import type { ChatCitationView, ChatScopeState, ChatConversationScope } from '@/types/chatProtocol'

export interface ChatRequestOptions {
  subjectId?: string
  sourceId?: string
  sourceIds?: string[]
  retrievalMode?: 'AUTO' | 'SELECTED_SOURCES' | 'SUBJECT'
  topK?: number
  selectionText?: string
}

export interface ActiveRunState {
  conversationId: string
  runId: string
  requestId: string
  executionActive: boolean
  status?: string
  currentAttemptId?: string
}

export function buildReadingContext(options: ChatRequestOptions): ReadingContextDto | undefined {
  if (!options.subjectId) return undefined

  const retrievalMode =
    options.retrievalMode || (options.sourceId ? 'AUTO' : options.subjectId ? 'SUBJECT' : undefined)
  if (!retrievalMode) return undefined

  if (retrievalMode === 'SUBJECT') {
    return {
      subjectId: options.subjectId,
      retrievalMode: 'SUBJECT',
      currentSourceId: null,
      sourceIds: [],
    }
  }

  if (retrievalMode === 'AUTO') {
    return {
      subjectId: options.subjectId,
      retrievalMode: 'AUTO',
      currentSourceId: options.sourceId || null,
      sourceIds: [],
    }
  }

  if (retrievalMode === 'SELECTED_SOURCES') {
    return {
      subjectId: options.subjectId,
      retrievalMode: 'SELECTED_SOURCES',
      currentSourceId: null,
      sourceIds: Array.isArray(options.sourceIds) ? [...options.sourceIds] : [],
    }
  }

  return undefined
}

export function isScopeMatching(scope: ChatConversationScope | null | undefined, options: ChatRequestOptions): boolean {
  if (!scope) return false
  const reqContext = buildReadingContext(options)
  if (!reqContext) return false
  if (scope.retrievalMode !== reqContext.retrievalMode) return false
  if ((scope.subjectId || null) !== (reqContext.subjectId || null)) return false
  if ((scope.currentSourceId || null) !== (reqContext.currentSourceId || null)) return false
  const scopeIds = [...(scope.sourceIds || [])].sort()
  const reqIds = [...(reqContext.sourceIds || [])].sort()
  if (scopeIds.length !== reqIds.length) return false
  return scopeIds.every((id, idx) => id === reqIds[idx])
}

export interface ChatSession {
  id: string
  remoteId: string
  title: string
  createdAt?: string
  updatedAt?: string
  version: number
  chatProtocolVersion: number | null
  chatSupported: boolean
  subjectId?: string
  chatScopeState?: ChatScopeState
  chatScope?: ChatConversationScope | null
}

export interface ChatMessage {
  id: string
  conversationId: string
  serverMessageId?: string
  clientRequestId?: string
  role: 'USER' | 'ASSISTANT' | 'SYSTEM'
  status: 'COMPLETED' | 'INTERRUPTED' | 'FAILED' | 'PENDING'
  content: string
  parts: ChatContentPart[]
  citations?: ChatCitationView[]
  reasoningText?: string
  runId?: string
  attemptId?: string
  executionActive?: boolean
  tools?: ChatStreamState['tools']
  processTimeline?: readonly ChatProcessTimelineItem[]
  messageSequence?: number
  createdAt?: string
  requestOptions?: ChatRequestOptions
  requestCommand?: Protocol1MessageCommand
  submissionId?: string
  activityId?: string
  questionVersion?: number
  answerPayload?: ChatActivityAnswer
}

const controller = new AiStreamController()

function mapSafeErrorMessage(errorCode?: string): string {
  switch (errorCode) {
    case 'CHAT_ATTEMPT_NOT_DISPATCHED':
      return '生成未派发，请重试。'
    case 'CHAT_RUN_FAILED':
    case 'AI_REQUEST_FAILED':
      return 'AI 请求生成失败，请重试。'
    case 'STREAM_TRUNCATED':
      return '连接异常中断，未收到结束确认。'
    case 'RATE_LIMIT_EXCEEDED':
      return '用量限额已达上限，请稍后再试。'
    case 'CONTEXT_WINDOW_EXCEEDED':
      return '上下文长度超出限制。'
    case 'CHAT_UNKNOWN_ABANDONED':
      return '原会话状态异常已恢复结束，可点击重试。'
    case 'CHAT_RECOVERY_NOT_ALLOWED':
      return '当前尝试状态不可恢复或已变更。'
    case 'CHAT_SCOPE_CONFLICT':
      return '当前会话已固定资料范围，无法切换范围提问。请开启新会话。'
    default:
      return '生成遇到问题，请重试。'
  }
}

export function clearChatProtocolMappings(ownerId?: string | null): void {
  if (!ownerId || typeof localStorage === 'undefined') return
  const prefix = `auralis.chat.protocol1.${ownerId}.`
  const matchingKeys: string[] = []
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (key && key.startsWith(prefix)) matchingKeys.push(key)
  }
  for (const key of matchingKeys) {
    localStorage.removeItem(key)
  }
}

export const useChatStore = defineStore('chat', () => {
  const sessions = ref<ChatSession[]>([])
  const activeSessionId = ref<string | null>(null)
  const messages = ref<ChatMessage[]>([])

  const isStreaming = ref(false)
  const streamingContent = ref('')
  const streamingReasoning = ref('')
  const streamingParts = ref<readonly ChatContentPart[]>([])
  const streamingTools = ref<ChatStreamState['tools']>([])
  const streamingProcessTimeline = ref<ChatStreamState['processTimeline']>([])
  const lastError = ref<string | null>(null)
  const lastErrorCode = ref<string | null>(null)
  const activeRun = ref<ActiveRunState | null>(null)
  const recoveryLoginGeneration = ref<symbol | null>(null)
  const activeRecoveryToken = ref<symbol | null>(null)
  const isRecovering = computed(() => activeRecoveryToken.value !== null && recoveryLoginGeneration.value === useAuthStore().loginGeneration)
  const activityDrafts = ref<Record<string, ChatActivityDraft>>({})
  let activeRetryAbortController: AbortController | null = null
  let conversationGeneration = 0
  let sessionsLoadGeneration = 0

  function clearStreamingBuffers(): void {
    isStreaming.value = false
    streamingContent.value = ''
    streamingReasoning.value = ''
    streamingParts.value = []
    streamingTools.value = []
    streamingProcessTimeline.value = []
  }

  function activityDraftKey(componentId: string, sessionId = activeSessionId.value): string {
    return `${sessionId ?? ''}:${componentId}`
  }

  watch(() => useAuthStore().loginGeneration, () => {
    sessionsLoadGeneration += 1
    abortStream()
    sessions.value = []
    activeSessionId.value = null
    messages.value = []
    lastError.value = null
    lastErrorCode.value = null
    activeRun.value = null
    activeRecoveryToken.value = null
    recoveryLoginGeneration.value = null
    activityDrafts.value = {}
  }, { flush: 'sync' })

  const activeSession = computed(() => sessions.value.find((session) => session.id === activeSessionId.value) || null)
  // Both PENDING/FAILED user turns and FAILED/INTERRUPTED assistant replies expose retry entry points
  const isBoundSession = computed(() => activeSession.value?.chatScopeState === 'BOUND')

  const pendingMessage = computed(() => {
    return (
      [...messages.value]
        .reverse()
        .find((message) => {
          if (message.role === 'USER' && (message.status === 'PENDING' || message.status === 'FAILED')) {
            return true
          }
          if (message.role === 'ASSISTANT' && (message.status === 'FAILED' || message.status === 'INTERRUPTED')) {
            return true
          }
          return false
        }) || null
    )
  })

  function mapSession(
    view: {
      id: string
      title?: string
      version?: number
      chatProtocolVersion?: number | null
      chatSupported?: boolean
      createdAt?: string
      updatedAt?: string
      chatScopeState?: ChatScopeState
      chatScope?: ChatConversationScope | null
    },
    subjectId?: string
  ): ChatSession {
    return {
      id: view.id,
      remoteId: view.id,
      title: view.title || '新会话',
      version: view.version || 0,
      chatProtocolVersion: view.chatProtocolVersion ?? null,
      chatSupported: Boolean(view.chatSupported),
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
      subjectId: subjectId ?? view.chatScope?.subjectId ?? undefined,
      chatScopeState: view.chatScopeState || 'UNBOUND',
      chatScope: view.chatScope ?? null,
    }
  }

  function mapMessage(
    view: Omit<ChatConversationDetail['messages'][number], 'parts'> & { parts: readonly unknown[] },
    conversationId: string,
  ): ChatMessage {
    const rawParts = Array.isArray(view.parts) ? view.parts : []
    const parts = projectChatContentParts(rawParts).map((part) => {
      if (part.kind === 'block' && part.state === 'GENERATING' && view.status !== 'PENDING') {
        return { ...part, state: 'INVALID' as const }
      }
      return part
    })
    // Ensure historical messages with plain text or legacy content always project a visible text part
    if (parts.length === 0 && view.content) {
      parts.push({
        id: `${view.id}:text`,
        kind: 'text',
        text: view.content,
      })
    }
    const mappedTools = projectToolTrace(view.tools)
    const citations = normalizeChatCitations((view as { citations?: unknown }).citations)
    return {
      id: view.id,
      serverMessageId: view.id,
      conversationId,
      role: view.role,
      status: view.status,
      content: view.content || '',
      parts,
      citations,
      reasoningText: view.reasoningText || '',
      tools: mappedTools,
      processTimeline: buildFallbackProcessTimeline(view.reasoningText || '', mappedTools),
      messageSequence: view.messageSequence,
      createdAt: view.createdAt,
    }
  }

  async function loadSessions(subjectId?: string): Promise<ChatSession[]> {
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    const loadGen = ++sessionsLoadGeneration
    const views = await listConversations(subjectId)
    if (auth.loginGeneration !== loginGeneration || auth.user?.id !== ownerId) {
      throw new SyncScopeChangedError()
    }
    if (loadGen !== sessionsLoadGeneration) {
      return sessions.value
    }
    const existingSubjectById = new Map(sessions.value.map((item) => [item.id, item.subjectId]))
    const mapped = (views || []).map((view) => mapSession(view, subjectId ?? existingSubjectById.get(view.id)))
    const currentActive = activeSession.value
    if (
      currentActive
      && (!subjectId || currentActive.subjectId === subjectId)
      && !mapped.some((item) => item.id === currentActive.id)
    ) {
      mapped.unshift(currentActive)
    }
    sessions.value = mapped
    return sessions.value
  }

  async function pollRunStatusUntilSettled(conversationId: string, runId: string, targetSessionId: string): Promise<void> {
    const isCurrentConversation = conversationGuard()
    const isCurrent = () => isCurrentConversation() && activeRun.value?.runId === runId
      && activeRun.value.conversationId === conversationId && activeRun.value.executionActive
    // Cover the server's 300-second attempt deadline and its recovery observation window.
    const maxAttempts = 220
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      if (!isCurrent()) return
      try {
        const status = await getChatRunStatus(conversationId, runId)
        if (!isCurrent()) return
        if (!await applyRunStatus(status, conversationId, targetSessionId, isCurrent)) return
      } catch {
        // Continue trying until settled or maxAttempts
      }
    }
    if (!isCurrent()) return
    lastErrorCode.value = 'CHAT_STATUS_POLL_TIMEOUT'
    lastError.value = '尚未确认服务端执行结束。可以停止生成，或重新打开此会话查看最新状态。'
  }

  async function applyRunStatus(
    status: ChatRunStatus,
    conversationId: string,
    targetSessionId: string,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    if (!isCurrent()) return false
    if (status.executionActive) {
      activeRun.value = {
        conversationId,
        runId: status.runId,
        requestId: status.requestId,
        executionActive: true,
        status: status.status,
        currentAttemptId: status.currentAttemptId,
      }
      isStreaming.value = status.status !== 'UNKNOWN'
      return status.status !== 'UNKNOWN'
    }
    const detail = await getConversation(conversationId).catch(() => null)
    if (!isCurrent()) return false
    if (detail) {
      const existingById = new Map<string, ChatMessage>()
      for (const existingMsg of messages.value) {
        existingById.set(existingMsg.id, existingMsg)
        if (existingMsg.serverMessageId) {
          existingById.set(existingMsg.serverMessageId, existingMsg)
        }
      }
      const session = sessions.value.find((item) => item.id === targetSessionId) ?? activeSession.value
      if (session && detail.chatScopeState) {
        session.chatScopeState = detail.chatScopeState
        session.chatScope = detail.chatScope ?? null
      }
      const statusTools = projectToolTrace(status.toolTrace)
      const isTerminal = status.status !== 'UNKNOWN'
      const terminalFailed = status.status === 'FAILED'
      messages.value = (detail.messages || []).map((message) => {
        const mapped = mapMessage(message, targetSessionId)
        const existing = existingById.get(message.id)
        const isCurrentReply = message.id === status.currentReplyMessageId
        if (existing || isCurrentReply) {
          const reconciled = reconcileProcessMetadata({
            mappedReasoning: mapped.reasoningText,
            existingReasoning: existing?.reasoningText,
            mappedTools: mapped.tools,
            statusTools: isCurrentReply ? statusTools : undefined,
            existingTools: existing?.tools,
            existingTimeline: existing?.processTimeline,
            isTerminal,
            terminalFailed,
          })
          if (reconciled.reasoningText !== undefined) {
            mapped.reasoningText = reconciled.reasoningText
          }
          if (reconciled.tools !== undefined) {
            mapped.tools = reconciled.tools
          }
          if (reconciled.processTimeline !== undefined) {
            mapped.processTimeline = reconciled.processTimeline
          }
        }
        if (message.id === status.userMessageId || isCurrentReply) {
          mapped.runId = status.runId
          mapped.attemptId = status.currentAttemptId
          mapped.executionActive = false
        }
        return mapped
      })
    }
    if (!detail) {
      applyTerminalRunSnapshot(status, targetSessionId)
    }
    activeRun.value = null
    isStreaming.value = false
    const safeErrorCode = status.attempts?.find((attempt) => attempt.attemptId === status.currentAttemptId)?.safeErrorCode
    if (status.status === 'COMPLETED' && !detail && !status.publicSnapshot) {
      lastErrorCode.value = 'CHAT_HISTORY_UNAVAILABLE'
      lastError.value = '执行已结束，但回复尚未加载。请重新打开此会话。'
    } else {
      lastErrorCode.value = status.status === 'FAILED' ? safeErrorCode || 'CHAT_RUN_FAILED' : null
      lastError.value = lastErrorCode.value ? mapSafeErrorMessage(lastErrorCode.value) : null
    }
    return false
  }

  function applyTerminalRunSnapshot(status: ChatRunStatus, targetSessionId: string): void {
    const user = messages.value.find((message) => message.role === 'USER' &&
      (message.runId === status.runId || (message.serverMessageId ?? message.id) === status.userMessageId))
    if (user) {
      user.status = status.status === 'FAILED' ? 'FAILED' : 'COMPLETED'
      user.runId = status.runId
      user.attemptId = status.currentAttemptId
      user.executionActive = false
    }

    const replyId = status.currentReplyMessageId
    if (!replyId) return
    const index = messages.value.findIndex((message) => (message.serverMessageId ?? message.id) === replyId)
    const existing = messages.value[index]
    const replyStatus = status.status === 'FAILED' ? 'FAILED'
      : status.status === 'COMPLETED' && status.publicSnapshot ? 'COMPLETED' : 'INTERRUPTED'
    if (!existing && !status.publicSnapshot) return
    const reply = mapMessage({
      id: replyId,
      role: 'ASSISTANT',
      status: replyStatus,
      content: status.publicSnapshot ? '' : existing?.content || '',
      parts: status.publicSnapshot ?? existing?.parts ?? [],
      tools: existing?.tools ? [...existing.tools] : undefined,
      reasoningText: existing?.reasoningText,
      createdAt: existing?.createdAt ?? status.updatedAt,
    }, targetSessionId)
    if (existing?.processTimeline && existing.processTimeline.length > 0) {
      reply.processTimeline = [...existing.processTimeline]
    }
    reply.content ||= reply.parts.filter((part) => part.kind === 'text').map((part) => part.text).join('')
    reply.runId = status.runId
    reply.attemptId = status.currentAttemptId
    reply.executionActive = false
    if (index < 0) {
      messages.value.push(reply)
      return
    }
    messages.value[index] = reply
  }

  async function reconcileDisconnectedRun(
    conversationId: string,
    runId: string,
    requestId: string,
    targetSessionId: string,
    isCurrent: () => boolean,
    state: ChatStreamState,
  ): Promise<void> {
    if (state.replyMessageId) {
      upsertAssistant(state, state.replyMessageId, 'INTERRUPTED', targetSessionId)
    }
    activeRun.value = { conversationId, runId, requestId, executionActive: true, currentAttemptId: state.attemptId }
    isStreaming.value = true
    const isRunCurrent = () => isCurrent() && activeRun.value?.runId === runId && activeRun.value.executionActive
    const status = await getChatRunStatus(conversationId, runId).catch(() => null)
    if (!isRunCurrent()) return
    if (!status || await applyRunStatus(status, conversationId, targetSessionId, isRunCurrent)) {
      if (isRunCurrent()) void pollRunStatusUntilSettled(conversationId, runId, targetSessionId)
    }
  }

  async function loadMessages(sessionId: string): Promise<ChatMessage[]> {
    const session = sessions.value.find((item) => item.id === sessionId)
    if (!session) throw new Error('Conversation is not available')
    const previousSessionId = activeSessionId.value
    const previousMessages = [...messages.value]
    const previousActiveRun = activeRun.value
    abortStream()
    if (previousSessionId !== sessionId) {
      messages.value = []
      activeRun.value = null
    }
    lastError.value = null
    lastErrorCode.value = null
    activeSessionId.value = sessionId
    const isCurrent = conversationGuard()

    let detail: Awaited<ReturnType<typeof getConversation>>
    try {
      detail = await getConversation(session.remoteId)
    } catch (error) {
      if (isCurrent()) {
        activeSessionId.value = previousSessionId
        messages.value = previousMessages
        activeRun.value = previousActiveRun
        if (previousActiveRun?.executionActive && previousActiveRun.status !== 'UNKNOWN' && previousSessionId) {
          isStreaming.value = true
          void pollRunStatusUntilSettled(previousActiveRun.conversationId, previousActiveRun.runId, previousSessionId)
        }
      }
      throw error
    }
    if (!isCurrent()) throw new SyncScopeChangedError()
    const currentSession = sessions.value.find((item) => item.id === sessionId) ?? session
    if (detail.chatScopeState) {
      currentSession.chatScopeState = detail.chatScopeState
      currentSession.chatScope = detail.chatScope ?? null
    }
    messages.value = (detail.messages || []).map((message) => mapMessage(message, currentSession.id))

    // Restore top-level activeRun from ConversationView including public snapshot
    if (detail.activeRun) {
      const run = detail.activeRun
      const replyId = run.currentReplyMessageId
      const exists = messages.value.some((m) => m.id === replyId || m.serverMessageId === replyId)

      if (!exists && replyId) {
        const snapshotParts = projectChatContentParts(run.publicSnapshot || [])
        const snapshotTools = projectToolTrace(run.toolTrace)
        const publicText = snapshotParts
          .filter((p) => p.kind === 'text')
          .map((p) => (p as { text: string }).text)
          .join('')

        messages.value.push({
          id: replyId,
          serverMessageId: replyId,
          conversationId: session.id,
          role: 'ASSISTANT',
          status: run.executionActive ? 'PENDING' : 'COMPLETED',
          content: publicText,
          parts: snapshotParts,
          runId: run.runId,
          attemptId: run.currentAttemptId,
          executionActive: run.executionActive,
          tools: snapshotTools,
          processTimeline: buildFallbackProcessTimeline('', snapshotTools),
          createdAt: run.updatedAt || new Date().toISOString(),
        })
      }

      if (run.executionActive) {
        activeRun.value = {
          conversationId: session.remoteId,
          runId: run.runId,
          requestId: '',
          executionActive: true,
          status: run.status,
          currentAttemptId: run.currentAttemptId,
        }
        if (run.status === 'UNKNOWN') {
          // Do NOT automatically poll UNKNOWN attempt
          isStreaming.value = false
        } else {
          isStreaming.value = true
          // Continually poll status until settled instead of one-shot query
          void pollRunStatusUntilSettled(session.remoteId, run.runId, session.id)
        }
      } else {
        activeRun.value = null
        isStreaming.value = false
      }
    } else {
      activeRun.value = null
      isStreaming.value = false
    }

    return messages.value
  }

  async function createSession(title: string, subjectId?: string): Promise<string> {
    abortStream()
    const isCurrent = conversationGuard()
    const view = await createConversation({
      title: title.slice(0, 240) || '新会话',
      baseVersion: 0,
      clientRequestId: uuidv7(),
    }).catch((error) => {
      if (isCurrent()) {
        const running = activeRun.value
        const currentActive = activeSession.value
        const sameConversationAndSubject = Boolean(
          running
          && activeSessionId.value
          && currentActive
          && currentActive.remoteId === running.conversationId
          && (!subjectId || currentActive.subjectId === subjectId)
        )
        if (sameConversationAndSubject && running) {
          isStreaming.value = Boolean(running.executionActive && running.status !== 'UNKNOWN')
          if (running.executionActive && running.status !== 'UNKNOWN') {
            void pollRunStatusUntilSettled(running.conversationId, running.runId, activeSessionId.value!)
          }
        } else {
          activeRun.value = null
          isStreaming.value = false
        }
      }
      throw error
    })
    if (!isCurrent()) throw new SyncScopeChangedError()
    if (!view.id) throw new Error('Conversation response missing id')
    const session = mapSession(
      { ...view, id: view.id, title: view.title || title || '新会话', version: view.version ?? 0, chatProtocolVersion: 1, chatSupported: true },
      subjectId
    )
    sessions.value.unshift(session)
    activeSessionId.value = session.id
    messages.value = []
    activeRun.value = null
    isStreaming.value = false
    lastError.value = null
    lastErrorCode.value = null
    sessionsLoadGeneration += 1
    return session.id
  }

  async function startNewSession(title = '新会话', subjectId?: string): Promise<string> {
    return createSession(title, subjectId)
  }

  async function startSubjectConversation(subjectId: string, title = '学科对话'): Promise<string> {
    abortStream()
    if (activeSession.value?.subjectId && activeSession.value.subjectId !== subjectId) {
      activeSessionId.value = null
      messages.value = []
      activeRun.value = null
      lastError.value = null
      lastErrorCode.value = null
    }
    sessionsLoadGeneration += 1
    const isCurrent = conversationGuard()
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    if (!ownerId || !subjectId) return startNewSession(title, subjectId)

    const key = `auralis.chat.protocol1.${ownerId}.${subjectId}`
    const mappedId = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
    if (mappedId) {
      if (!sessions.value.some((session) => session.id === mappedId)) {
        const views = await listConversations().catch(() => null)
        if (!isCurrent()) throw new SyncScopeChangedError()
        if (Array.isArray(views)) {
          const matched = views.find((view) => view.id === mappedId)
          if (matched && !sessions.value.some((session) => session.id === matched.id)) {
            sessions.value = [mapSession(matched, subjectId), ...sessions.value]
          }
        }
      }
      const existing = sessions.value.find((session) => session.id === mappedId)
      if (existing) {
        return loadMessages(existing.id).then(() => existing.id)
      }
    }

    const id = await createSession(title, subjectId)
    if (auth.loginGeneration !== loginGeneration || activeSessionId.value !== id) throw new SyncScopeChangedError()
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, id)
    }
    return id
  }

  async function startNewSubjectConversation(subjectId: string, title = '学科对话'): Promise<string> {
    if (activeSession.value?.subjectId && activeSession.value.subjectId !== subjectId) {
      abortStream()
      activeSessionId.value = null
      messages.value = []
      activeRun.value = null
      lastError.value = null
      lastErrorCode.value = null
    }
    const ownerId = useAuthStore().user?.id
    const loginGeneration = useAuthStore().loginGeneration
    const id = await createSession(title, subjectId)
    if (useAuthStore().loginGeneration !== loginGeneration || activeSessionId.value !== id) throw new SyncScopeChangedError()
    if (ownerId && typeof localStorage !== 'undefined') {
      localStorage.setItem(`auralis.chat.protocol1.${ownerId}.${subjectId}`, id)
    }
    return id
  }

  function clearActiveConversation(): void {
    abortStream()
    messages.value = []
    streamingContent.value = ''
    streamingReasoning.value = ''
    streamingParts.value = []
    streamingTools.value = []
    streamingProcessTimeline.value = []
    lastError.value = null
    lastErrorCode.value = null
    activeRun.value = null
    isStreaming.value = false
  }

  function appendUser(
    content: string,
    options: ChatRequestOptions = {},
    id = uuidv7(),
    requestId = uuidv7()
  ): ChatMessage {
    const session = activeSession.value
    if (!session) {
      throw new Error('Select a conversation first')
    }
    const message: ChatMessage = {
      id,
      clientRequestId: requestId,
      conversationId: session.id,
      role: 'USER',
      status: 'PENDING',
      content,
      parts: [{ id: `${id}:text`, kind: 'text', text: content }],
      createdAt: new Date().toISOString(),
      requestOptions: options,
    }
    messages.value.push(message)
    return message
  }

  function upsertAssistant(
    eventState: ChatStreamState,
    messageId: string,
    status: ChatMessage['status'] = 'PENDING',
    targetSessionId = activeSessionId.value || ''
  ): void {
    // Drop late callbacks from old sessions to prevent cross-session pollution
    if (targetSessionId !== activeSessionId.value) return

    const index = messages.value.findIndex((item) => item.id === messageId)
    const existing = index >= 0 ? messages.value[index] : undefined
    const message: ChatMessage = {
      id: messageId,
      serverMessageId: messageId,
      conversationId: targetSessionId,
      role: 'ASSISTANT',
      status,
      content: eventState.publicText || existing?.content || '',
      parts: eventState.parts && eventState.parts.length > 0 ? [...eventState.parts] : existing?.parts ? [...existing.parts] : [],
      citations: eventState.citations && eventState.citations.length > 0
        ? [...eventState.citations]
        : existing?.citations
          ? [...existing.citations]
          : [],
      reasoningText: eventState.reasoningText || existing?.reasoningText || '',
      runId: eventState.runId || existing?.runId,
      attemptId: eventState.attemptId || existing?.attemptId,
      executionActive: eventState.executionActive,
      tools: eventState.tools && eventState.tools.length > 0 ? [...eventState.tools] : existing?.tools ? [...existing.tools] : [],
      processTimeline:
        eventState.processTimeline && eventState.processTimeline.length > 0
          ? [...eventState.processTimeline]
          : existing?.processTimeline
            ? [...existing.processTimeline]
            : undefined,
      createdAt: existing?.createdAt || new Date().toISOString(),
    }
    if (index >= 0) {
      messages.value[index] = message
    } else {
      messages.value.push(message)
    }
  }

  function updateHistoricalBlockPart(partPayload: unknown): void {
    if (!partPayload || typeof partPayload !== 'object') return
    const raw = partPayload as Record<string, unknown>
    const partId = String(raw.id || '')
    const componentId = String(raw.componentId || '')
    if (!partId && !componentId) return

    for (let msgIndex = 0; msgIndex < messages.value.length; msgIndex++) {
      const msg = messages.value[msgIndex]
      const partIndex = msg.parts.findIndex((p) => {
        if (p.id === partId) return true
        if (p.kind === 'block' && componentId && p.componentId === componentId) return true
        return false
      })
      if (partIndex >= 0) {
        const dummyState: ChatStreamState = {
          lastSequence: 0,
          seen: new Set(),
          publicText: '',
          parts: msg.parts,
          tools: [],
          processTimeline: [],
          executionActive: false,
        }
        const updatedState = setPart(dummyState, partPayload)
        messages.value[msgIndex] = {
          ...msg,
          parts: [...updatedState.parts],
        }
        break
      }
    }
  }

  function handleActivitySubmittedEvent(
    event: { event?: string; blockId?: string | null; payload?: Record<string, unknown> },
    targetSessionId: string,
  ): void {
    if (event.event !== 'activity.submitted') return
    if (event.payload?.part) {
      updateHistoricalBlockPart(event.payload.part as Parameters<typeof updateHistoricalBlockPart>[0])
    }
    const compId = String(event.payload?.componentId || event.blockId || '')
    if (compId) {
      clearActivityDraft(compId, targetSessionId)
    }
  }

  async function runCommand(message: ChatMessage, command: Protocol1MessageCommand): Promise<void> {
    if (isStreaming.value) return
    conversationGeneration += 1
    const isCurrent = conversationGuard()
    const session = activeSession.value
    const isReplay = Boolean(message.requestCommand)
    // Replays must retain the admitted payload, including an omitted readingContext.
    message.requestCommand ??= structuredClone(command)
    isStreaming.value = true
    streamingContent.value = ''
    streamingReasoning.value = ''
    streamingParts.value = []
    streamingTools.value = []
    streamingProcessTimeline.value = []
    lastError.value = null
    lastErrorCode.value = null
    const targetSessionId = activeSessionId.value || message.conversationId

    for (const msg of messages.value) {
      if (msg.role === 'ASSISTANT' && msg.status === 'PENDING') {
        msg.status = 'INTERRUPTED'
      }
    }

    let latestState: ChatStreamState | null = null

    try {
      const final = await controller.run(command, {
        onEvent(event, state) {
          latestState = state
          // Reject stale stream events if active conversation changed
          if (!isCurrent()) return

          if (!activeRun.value || activeRun.value.runId === event.runId && activeRun.value.currentAttemptId !== event.attemptId) {
            activeRun.value = {
              conversationId: event.conversationId,
              runId: event.runId,
              requestId: event.requestId,
              executionActive: true,
              currentAttemptId: event.attemptId,
            }
            const original = messages.value.find((item) => item.id === message.id)
            if (original) {
              original.runId = event.runId
              original.attemptId = event.attemptId
              original.serverMessageId = event.userMessageId
            }
            const liveSession = sessions.value.find((item) => item.id === targetSessionId) ?? activeSession.value ?? session
            if (command.action === 'turn' && liveSession?.chatScopeState === 'UNBOUND') {
              liveSession.chatScopeState = 'BOUND'
              liveSession.subjectId = command.readingContext?.subjectId ?? liveSession.subjectId
              liveSession.chatScope = command.readingContext ? {
                retrievalMode: command.readingContext.retrievalMode,
                subjectId: command.readingContext.subjectId,
                currentSourceId: command.readingContext.currentSourceId ?? null,
                sourceIds: command.readingContext.sourceIds ?? [],
              } : null
            }
          }

          handleActivitySubmittedEvent(event, targetSessionId)

          const targetReplyId =
            (typeof event.replyMessageId === 'string' && event.replyMessageId.trim() ? event.replyMessageId : undefined) ||
            state.replyMessageId ||
            (typeof event.payload?.replyMessageId === 'string' && event.payload.replyMessageId.trim() ? event.payload.replyMessageId : undefined)
          if (targetReplyId) {
            upsertAssistant(state, targetReplyId, 'PENDING', targetSessionId)
          }
          streamingContent.value = state.publicText
          streamingReasoning.value = state.reasoningText || ''
          streamingParts.value = state.parts
          streamingTools.value = state.tools
          streamingProcessTimeline.value = state.processTimeline
        },
      })
      if (!isCurrent()) return

      // An idempotent replay can return only a terminal event without the persisted reply or activity.
      if (final.runId && (!final.terminal || final.executionActive || isReplay)) {
        const user = messages.value.find((item) => item.id === message.id)
        if (user) user.status = 'COMPLETED'
        await reconcileDisconnectedRun(command.conversationId, final.runId, command.requestId, targetSessionId, isCurrent, final)
        return
      }

      finishStream(message.id, final, targetSessionId)
    } catch (error) {
      if (!isCurrent()) throw error
      // Network disconnection or runtime stream failure
      const isAborted = (error instanceof Error && error.name === 'AbortError') || (error instanceof DOMException && error.name === 'AbortError')
      const fallbackState = latestState as ChatStreamState | null
      const user = messages.value.find((item) => item.id === message.id)
      const runId = fallbackState?.runId || message.runId
      if (runId) {
        if (user) user.status = 'COMPLETED'
        await reconcileDisconnectedRun(command.conversationId, runId, command.requestId, targetSessionId, isCurrent, fallbackState ?? createChatStreamState())
      } else if (!isAborted) {
        if (user) user.status = 'FAILED'
        lastError.value = error instanceof Error ? error.message : '网络连接中断，请重试'
        lastErrorCode.value = 'AI_STREAM_DISCONNECTED'
      }
      throw error
    } finally {
      if (isCurrent()) {
        if (!activeRun.value?.executionActive) isStreaming.value = false
        streamingContent.value = ''
        streamingReasoning.value = ''
        streamingParts.value = []
        streamingTools.value = []
        streamingProcessTimeline.value = []
      }
    }
  }

  async function syncSessionTitleAfterTurn(targetSessionId: string): Promise<void> {
    const session = sessions.value.find((item) => item.id === targetSessionId)
    if (!session) return
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    try {
      const detail = await getConversation(session.remoteId)
      if (auth.loginGeneration !== loginGeneration || auth.user?.id !== ownerId) return
      const target = sessions.value.find((item) => item.id === targetSessionId)
      if (!target) return
      if (detail.title && detail.title.trim()) {
        target.title = detail.title.trim()
      }
      if (typeof detail.version === 'number') {
        target.version = detail.version
      }
      if (detail.updatedAt) {
        target.updatedAt = detail.updatedAt
      }
    } catch {
      // Non-critical background title sync.
    }
  }

  function finishStream(messageId: string, state: ChatStreamState, targetSessionId: string): void {
    activeRun.value = null
    const user = messages.value.find((message) => message.id === messageId)
    if (user) user.status = !state.terminal || state.terminal === 'FAILED' ? 'FAILED' : 'COMPLETED'

    if (state.replyMessageId) {
      upsertAssistant(state, state.replyMessageId, state.terminal === 'FAILED' ? 'FAILED'
        : state.terminal === 'COMPLETED' ? 'COMPLETED' : 'INTERRUPTED', targetSessionId)
    }

    if (state.terminal === 'COMPLETED') {
      void syncSessionTitleAfterTurn(targetSessionId)
    }

    if (!state.terminal || state.terminal === 'FAILED') {
      lastErrorCode.value = state.terminal ? state.safeErrorCode || 'CHAT_RUN_FAILED' : 'STREAM_TRUNCATED'
      lastError.value = mapSafeErrorMessage(lastErrorCode.value)
    }
  }

  async function sendMessage(content: string, options: ChatRequestOptions = {}): Promise<void> {
    const text = content.trim()
    const session = activeSession.value
    if (!text || !session || isStreaming.value || activeRun.value?.executionActive || isRecovering.value) return

    const message = appendUser(text, options)
    const requestId = message.clientRequestId!

    let readingContext: ReadingContextDto | undefined
    if (session.chatScopeState === 'BOUND') {
      if (isScopeMatching(session.chatScope, options)) {
        readingContext = undefined // Omit to inherit bound scope on ordinary later turns
      } else {
        readingContext = buildReadingContext(options) // Explicit differing scope -> triggers 409 CHAT_SCOPE_CONFLICT
      }
    } else {
      readingContext = buildReadingContext(options)
    }

    const sending = runCommand(message, {
      protocolVersion: 1,
      action: 'turn',
      conversationId: session.remoteId,
      requestId,
      content: text,
      readingContext,
      selectionText: options.selectionText?.slice(0, 4000),
    })
    const isCurrent = conversationGuard()
    try {
      await sending
      if (!isCurrent()) return
    } catch (error: any) {
      if (!isCurrent()) throw error
      const status = error?.status || error?.response?.status || error?.problem?.status
      const code = error?.code || error?.response?.data?.code || error?.problem?.code
      if (status === 409 && (code === 'CHAT_SCOPE_CONFLICT' || String(error?.message || '').includes('CHAT_SCOPE_CONFLICT'))) {
        lastErrorCode.value = 'CHAT_SCOPE_CONFLICT'
        lastError.value = '当前会话已固定资料范围，无法切换范围提问。请开启新会话。'
        messages.value = messages.value.filter((m) => m.id !== message.id)
        return
      }
      throw error
    }
  }

  async function retryPendingMessage(messageId: string): Promise<void> {
    const targetMsg = messages.value.find((item) => item.id === messageId)
    if (!targetMsg || isStreaming.value || activeRun.value?.executionActive || isRecovering.value) return

    let message: ChatMessage | undefined
    const staleAssistantIds: string[] = []

    if (targetMsg.runId) {
      message = messages.value.find((item) => item.role === 'USER' && item.runId === targetMsg.runId)
      staleAssistantIds.push(...messages.value
        .filter((item) => item.role === 'ASSISTANT' && item.runId === targetMsg.runId && item.status !== 'COMPLETED')
        .map((item) => item.id))
    } else if (targetMsg.role === 'USER') {
      message = targetMsg
      const userIndex = messages.value.findIndex((m) => m.id === messageId)
      for (let i = userIndex + 1; i < messages.value.length; i++) {
        if (messages.value[i].role === 'USER') break
        if (messages.value[i].role === 'ASSISTANT' && messages.value[i].status !== 'COMPLETED') {
          staleAssistantIds.push(messages.value[i].id)
        }
      }
    } else {
      staleAssistantIds.push(targetMsg.id)
      const targetIndex = messages.value.findIndex((m) => m.id === messageId)
      for (let i = targetIndex - 1; i >= 0; i--) {
        if (messages.value[i].role === 'USER') {
          message = messages.value[i]
          break
        }
      }
      if (message) {
        const userMsg = message
        const userIndex = messages.value.findIndex((m) => m.id === userMsg.id)
        for (let i = userIndex + 1; i < messages.value.length; i++) {
          if (messages.value[i].role === 'USER') break
          if (messages.value[i].role === 'ASSISTANT' && messages.value[i].status !== 'COMPLETED') {
            if (!staleAssistantIds.includes(messages.value[i].id)) {
              staleAssistantIds.push(messages.value[i].id)
            }
          }
        }
      }
    }

    const session = activeSession.value
    if (!message || !session) return
    if (!message.runId && !message.requestCommand) {
      lastError.value = '原始请求已不可用，无法安全重试。请重新提问。'
      return
    }

    // 重试清理：移除当前提问轮次中前序未完成或失败的旧助手消息，避免重试后同一个提问下残留并存多个气泡
    if (staleAssistantIds.length > 0) {
      messages.value = messages.value.filter((m) => !staleAssistantIds.includes(m.id))
    }

    // Clear previous error on retry
    lastError.value = null
    lastErrorCode.value = null
    message.status = 'PENDING'

    if (!message.runId) {
      await runCommand(message, message.requestCommand!)
      return
    }

    conversationGeneration += 1
    const isCurrent = conversationGuard()
    isStreaming.value = true
    streamingContent.value = ''
    streamingReasoning.value = ''
    streamingParts.value = []
    streamingTools.value = []
    streamingProcessTimeline.value = []
    const runId = message.runId
    let state = createChatStreamState({ runId, conversationId: session.remoteId })
    const requestId = uuidv7()
    const targetSessionId = session.id
    const retryAbortController = new AbortController()
    activeRetryAbortController = retryAbortController
    try {
      for await (const event of retryChatRun(session.remoteId, runId, requestId, retryAbortController.signal)) {
        if (!isCurrent()) return
        const next = reduceChatStreamEvent(state, event)
        if (next === state) continue
        state = next
        message.attemptId = state.attemptId
        handleActivitySubmittedEvent(event, targetSessionId)
        const targetReplyId =
          (typeof event.replyMessageId === 'string' && event.replyMessageId.trim() ? event.replyMessageId : undefined) ||
          state.replyMessageId ||
          (typeof event.payload?.replyMessageId === 'string' && event.payload.replyMessageId.trim() ? event.payload.replyMessageId : undefined)
        if (targetReplyId) {
          upsertAssistant(state, targetReplyId, 'PENDING', targetSessionId)
        }
        streamingContent.value = state.publicText
        streamingReasoning.value = state.reasoningText || ''
        streamingParts.value = state.parts
        streamingTools.value = state.tools
        streamingProcessTimeline.value = state.processTimeline
        activeRun.value = {
          conversationId: session.remoteId,
          runId,
          requestId,
          executionActive: state.executionActive,
          currentAttemptId: state.attemptId,
        }
      }
      if (!isCurrent()) return

      if (!state.terminal || state.executionActive) {
        await reconcileDisconnectedRun(session.remoteId, runId, requestId, targetSessionId, isCurrent, state)
        return
      }
      finishStream(message.id, state, targetSessionId)
    } catch (error) {
      if (!isCurrent()) return
      const isAborted = (error instanceof Error && error.name === 'AbortError') || retryAbortController.signal.aborted
      if (!isAborted) {
        lastError.value = error instanceof Error ? error.message : '重试请求失败'
        lastErrorCode.value = 'CHAT_RETRY_FAILED'
      }
      await reconcileDisconnectedRun(session.remoteId, runId, requestId, targetSessionId, isCurrent, state)
    } finally {
      if (activeRetryAbortController === retryAbortController) {
        activeRetryAbortController = null
      }
      if (isCurrent()) {
        if (!activeRun.value?.executionActive) isStreaming.value = false
        streamingContent.value = ''
        streamingReasoning.value = ''
        streamingParts.value = []
        streamingTools.value = []
        streamingProcessTimeline.value = []
      }
    }
  }

  async function submitActivity(
    questionId: string,
    answer: ChatActivityAnswer,
    block: ChatBlockPart
  ): Promise<void> {
    if (isStreaming.value || activeRun.value?.executionActive || isRecovering.value || block.state !== 'READY') return
    const session = activeSession.value
    if (!session) return

    // Canonical answer normalization
    let canonicalAnswer: string | string[]
    if (block.component === 'quiz') {
      canonicalAnswer = Array.isArray(answer) ? [...answer] : [String(answer)]
    } else {
      canonicalAnswer = typeof answer === 'string' ? answer : answer.join(' ')
    }

    const content = `回答：${Array.isArray(canonicalAnswer) ? canonicalAnswer.join('、') : canonicalAnswer}`
    const message = appendUser(content, {}, uuidv7(), uuidv7())
    message.activityId = questionId
    message.questionVersion = 1
    message.submissionId = uuidv7()
    message.answerPayload = canonicalAnswer

    await runCommand(message, {
      protocolVersion: 1,
      action: 'activity_submission',
      conversationId: session.remoteId,
      requestId: message.clientRequestId!,
      activityId: questionId,
      questionVersion: 1,
      submissionId: message.submissionId,
      answer: canonicalAnswer,
    })
  }

  async function requestCancel(): Promise<void> {
    const targetSessionId = activeSessionId.value
    if (!targetSessionId) return
    const running = activeRun.value
    if (!running?.executionActive) {
      if (isStreaming.value) abortStream()
      return
    }
    const isCurrentConversation = conversationGuard()
    const isCurrent = () => isCurrentConversation() && activeRun.value?.runId === running.runId
    try {
      await cancelChatRun(running.conversationId, running.runId)
      if (!isCurrent() || !activeRun.value?.executionActive) return
      const status = await getChatRunStatus(running.conversationId, running.runId).catch(() => null)
      if (!status || !isCurrent() || !activeRun.value?.executionActive) return
      if (status.executionActive) {
        await applyRunStatus(status, running.conversationId, targetSessionId, isCurrent)
        return
      }

      // Fence off the open SSE reader before adopting the terminal server snapshot.
      abortStream()
      const isCurrentSettlement = conversationGuard()
      isStreaming.value = true
      activeRun.value.executionActive = false
      streamingContent.value = ''
      streamingReasoning.value = ''
      streamingParts.value = []
      streamingTools.value = []
      streamingProcessTimeline.value = []
      await applyRunStatus(status, running.conversationId, targetSessionId, isCurrentSettlement)
    } catch (error) {
      if (!isCurrent()) return
      lastError.value = error instanceof Error ? error.message : '取消请求失败'
    }
  }

  const recoverableTarget = computed(() => {
    const session = activeSession.value
    if (!session) return null
    if (activeRun.value?.executionActive && activeRun.value.status === 'UNKNOWN' && activeRun.value.currentAttemptId) {
      return {
        conversationId: activeRun.value.conversationId,
        runId: activeRun.value.runId,
        attemptId: activeRun.value.currentAttemptId,
      }
    }
    if (activeRun.value?.executionActive && activeRun.value.status === 'UNKNOWN') {
      const lastAssMsg = [...messages.value].reverse().find((m) => m.role === 'ASSISTANT' && m.runId === activeRun.value?.runId)
      if (lastAssMsg?.attemptId) {
        return {
          conversationId: activeRun.value.conversationId,
          runId: activeRun.value.runId,
          attemptId: lastAssMsg.attemptId,
        }
      }
    }
    return null
  })

  async function recoverUnknownAttempt(): Promise<boolean> {
    const target = recoverableTarget.value
    const session = activeSession.value
    if (!target || !session || !useAuthStore().user?.id || isRecovering.value) return false

    conversationGeneration += 1
    const isCurrent = conversationGuard()
    const isTargetCurrent = () => isCurrent() && activeRun.value?.conversationId === target.conversationId
      && activeRun.value.runId === target.runId && recoverableTarget.value?.attemptId === target.attemptId
    const recoveryToken = Symbol('chat-recovery')
    activeRecoveryToken.value = recoveryToken
    recoveryLoginGeneration.value = useAuthStore().loginGeneration
    try {
      const result = await recoverChatRunAttempt(target.conversationId, target.runId, target.attemptId)
      if (!isTargetCurrent()) return false
      if (await applyRunStatus(result, target.conversationId, session.id, isTargetCurrent)) {
        if (isCurrent()) void pollRunStatusUntilSettled(target.conversationId, target.runId, session.id)
      }
      return isCurrent() && !activeRun.value?.executionActive
    } catch (error) {
      if (!isTargetCurrent()) return false
      const problem = error as { status?: number; code?: string; problem?: { status?: number; code?: string }; response?: { status?: number; data?: { code?: string } } } | null
      const status = problem?.status || problem?.response?.status || problem?.problem?.status
      const errorCode = problem?.code || problem?.response?.data?.code || problem?.problem?.code
      if (status === 409 || errorCode === 'CHAT_RECOVERY_NOT_ALLOWED') {
        const fresh = await getChatRunStatus(target.conversationId, target.runId).catch(() => null)
        if (!isTargetCurrent()) return false
        if (fresh && await applyRunStatus(fresh, target.conversationId, session.id, isTargetCurrent)) {
          if (isCurrent()) void pollRunStatusUntilSettled(target.conversationId, target.runId, session.id)
        }
        if (!isCurrent()) return false
        lastErrorCode.value = 'CHAT_RECOVERY_NOT_ALLOWED'
        lastError.value = '当前尝试不可恢复或状态已变更，请查看最新会话状态。'
        return false
      }
      lastErrorCode.value = 'CHAT_RECOVERY_FAILED'
      lastError.value = error instanceof Error ? error.message : '恢复会话状态失败，请重试'
      return false
    } finally {
      if (activeRecoveryToken.value === recoveryToken) {
        activeRecoveryToken.value = null
        recoveryLoginGeneration.value = null
      }
    }
  }

  async function renameSession(sessionId: string, title: string): Promise<ChatSession | null> {
    const trimmed = title.trim().slice(0, 240)
    if (!trimmed) return null
    const session = sessions.value.find((item) => item.id === sessionId)
    if (!session) return null
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    const updated = await renameConversation(session.remoteId, {
      baseVersion: session.version,
      title: trimmed,
    })
    if (auth.loginGeneration !== loginGeneration || auth.user?.id !== ownerId) {
      throw new SyncScopeChangedError()
    }
    const target = sessions.value.find((item) => item.id === sessionId)
    if (!target) return null
    target.title = updated.title?.trim() || trimmed
    target.version = typeof updated.version === 'number' ? updated.version : target.version + 1
    if (updated.updatedAt) target.updatedAt = updated.updatedAt
    return target
  }

  async function deleteSession(sessionId: string): Promise<void> {
    const session = sessions.value.find((item) => item.id === sessionId)
    if (!session) return
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    await deleteConversation(session.remoteId, session.version)
    if (auth.loginGeneration !== loginGeneration || auth.user?.id !== ownerId) {
      throw new SyncScopeChangedError()
    }
    if (ownerId && session.subjectId && typeof localStorage !== 'undefined') {
      const storageKey = `auralis.chat.protocol1.${ownerId}.${session.subjectId}`
      if (localStorage.getItem(storageKey) === session.id) {
        localStorage.removeItem(storageKey)
      }
    }
    sessions.value = sessions.value.filter((item) => item.id !== sessionId)
    const nextDrafts: Record<string, ChatActivityDraft> = {}
    let prunedDrafts = false
    for (const [draftKey, draft] of Object.entries(activityDrafts.value)) {
      if (draftKey.startsWith(`${sessionId}:`)) {
        prunedDrafts = true
      } else {
        nextDrafts[draftKey] = draft
      }
    }
    if (prunedDrafts) activityDrafts.value = nextDrafts
    if (activeSessionId.value === sessionId) {
      abortStream()
      activeSessionId.value = null
      messages.value = []
      activeRun.value = null
      lastError.value = null
      lastErrorCode.value = null
    }
  }

  function abortStream(): void {
    conversationGeneration += 1
    activeRecoveryToken.value = null
    recoveryLoginGeneration.value = null
    controller.abort()
    if (activeRetryAbortController) {
      activeRetryAbortController.abort()
      activeRetryAbortController = null
    }
    clearStreamingBuffers()
  }

  function conversationGuard(): () => boolean {
    const generation = conversationGeneration
    const auth = useAuthStore()
    const loginGeneration = auth.loginGeneration
    const ownerId = auth.user?.id
    const sessionId = activeSessionId.value
    return () => generation === conversationGeneration && auth.loginGeneration === loginGeneration
      && auth.user?.id === ownerId && activeSessionId.value === sessionId
  }

  function getActivityDraft(componentId: string, sessionId = activeSessionId.value): ChatActivityDraft | undefined {
    if (!componentId) return undefined
    return activityDrafts.value[activityDraftKey(componentId, sessionId)]
  }

  function setActivityDraft(componentId: string, draft: ChatActivityDraft, sessionId = activeSessionId.value): void {
    if (!componentId) return
    activityDrafts.value = {
      ...activityDrafts.value,
      [activityDraftKey(componentId, sessionId)]: Array.isArray(draft) ? [...draft] : draft,
    }
  }

  function clearActivityDraft(componentId: string, sessionId = activeSessionId.value): void {
    if (!componentId) return
    const key = activityDraftKey(componentId, sessionId)
    if (!activityDrafts.value[key]) return
    const next = { ...activityDrafts.value }
    delete next[key]
    activityDrafts.value = next
  }

  function clearForOfflineReset(): void {
    sessionsLoadGeneration += 1
    clearChatProtocolMappings(useAuthStore().user?.id)
    abortStream()
    sessions.value = []
    activeSessionId.value = null
    messages.value = []
    lastError.value = null
    lastErrorCode.value = null
    activeRun.value = null
    activeRecoveryToken.value = null
    recoveryLoginGeneration.value = null
    activityDrafts.value = {}
  }

  function clearDeletedSubject(subjectId: string): void {
    if (!subjectId) return
    const ownerId = useAuthStore().user?.id
    if (ownerId && typeof localStorage !== 'undefined') {
      localStorage.removeItem(`auralis.chat.protocol1.${ownerId}.${subjectId}`)
    }
    sessionsLoadGeneration += 1
    const removedSessions = sessions.value.filter(
      (session) => session.subjectId === subjectId || session.chatScope?.subjectId === subjectId,
    )
    if (removedSessions.length === 0) return
    const removedSessionIds = new Set(removedSessions.map((session) => session.id))
    const removedRunConversationIds = new Set(
      removedSessions.flatMap((session) => [session.id, session.remoteId]),
    )
    sessions.value = sessions.value.filter((session) => !removedSessionIds.has(session.id))
    const nextDrafts: Record<string, ChatActivityDraft> = {}
    let prunedDrafts = false
    for (const [key, draft] of Object.entries(activityDrafts.value)) {
      if ([...removedSessionIds].some((id) => key.startsWith(`${id}:`))) {
        prunedDrafts = true
      } else {
        nextDrafts[key] = draft
      }
    }
    if (prunedDrafts) activityDrafts.value = nextDrafts
    const activeRemoved = activeSessionId.value !== null && removedSessionIds.has(activeSessionId.value)
    const runRemoved = activeRun.value !== null && removedRunConversationIds.has(activeRun.value.conversationId)
    if (activeRemoved || runRemoved) {
      conversationGeneration += 1
      abortStream()
      activeSessionId.value = null
      messages.value = []
      lastError.value = null
      lastErrorCode.value = null
      activeRun.value = null
    }
  }

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      clearForOfflineReset()
      return
    }
    if (!change.deletedSubjectIds?.size) return
    for (const id of change.deletedSubjectIds) clearDeletedSubject(id)
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  return {
    sessions,
    activeSessionId,
    activeSession,
    pendingMessage,
    isBoundSession,
    messages,
    activityDrafts,
    getActivityDraft,
    setActivityDraft,
    clearActivityDraft,
    clearDeletedSubject,
    isStreaming,
    streamingContent,
    streamingReasoning,
    streamingParts,
    streamingTools,
    streamingProcessTimeline,
    lastError,
    lastErrorCode,
    activeRun,
    recoverableTarget,
    isRecovering,
    recoverUnknownAttempt,
    loadSessions,
    loadMessages,
    startNewSession,
    startSubjectConversation,
    startNewSubjectConversation,
    sendMessage,
    submitActivity,
    retryPendingMessage,
    requestCancel,
    abortStream,
    clearActiveConversation,
    renameSession,
    deleteSession,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useChatStore, import.meta.hot))
}
