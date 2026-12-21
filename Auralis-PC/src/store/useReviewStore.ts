import { onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  formatLocalDate,
  LocalQueryService,
  LocalReviewService,
  SyncScopeChangedError,
  publishProjectionChange,
  subscribeProjectionChange,
  type ReviewAction,
  type ReviewRating,
  type ReviewStateRecord,
  type ReviewSubjectSetting,
  type SubjectDueSummaryCounts,
  type SubjectReviewSummaryCounts,
  type SyncRequestScopeTicket,
} from '@/services/localCore'
import { getScopedSqlDatabase } from '@/services/localDb'
import { ReviewSyncService } from '@/services/reviewSyncService'
import { useAuthStore } from '@/store/useAuthStore'
import { useSyncStore } from '@/store/useSyncStore'

interface SessionIdentity {
  userId: string
  deviceId: string
  sessionId: string
}

interface ReviewScopeTicket extends SyncRequestScopeTicket, SessionIdentity {
  generation: number
}

function currentIdentity(authStore: ReturnType<typeof useAuthStore>): SessionIdentity | null {
  const userId = authStore.user?.id
  const deviceId = authStore.serverDeviceId
  const sessionId = authStore.sessionId
  if (!authStore.isAuthenticated || !userId || !deviceId || !sessionId) return null
  return { userId, deviceId, sessionId }
}

function sameIdentity(left: SessionIdentity | null, right: SessionIdentity | null): boolean {
  return left?.userId === right?.userId
    && left?.deviceId === right?.deviceId
    && left?.sessionId === right?.sessionId
}

export const useReviewStore = defineStore('review', () => {
  const authStore = useAuthStore()

  const subjectStatesBySubjectId = ref<Record<string, ReviewStateRecord[]>>({})
  const subjectStatesLoadedBySubjectId = ref<Record<string, boolean>>({})
  const subjectStatesLoadingBySubjectId = ref<Record<string, boolean>>({})
  const subjectStatesErrorBySubjectId = ref<Record<string, string | null>>({})
  const subjectSettingsBySubjectId = ref<Record<string, ReviewSubjectSetting>>({})
  const conflictBlockIds = ref<string[]>([])

  let scopeGeneration = 0
  const stateRequestVersions = new Map<string, number>()
  const issuedScopeTickets = new WeakSet<object>()

  function clearSessionBoundState(): void {
    subjectStatesBySubjectId.value = {}
    subjectStatesLoadedBySubjectId.value = {}
    subjectStatesLoadingBySubjectId.value = {}
    subjectStatesErrorBySubjectId.value = {}
    subjectSettingsBySubjectId.value = {}
    conflictBlockIds.value = []
    stateRequestVersions.clear()
  }

  let observedIdentity = currentIdentity(authStore)
  watch(
    () => currentIdentity(authStore),
    (identity) => {
      if (!sameIdentity(identity, observedIdentity)) {
        observedIdentity = identity
        scopeGeneration += 1
        clearSessionBoundState()
      }
    },
    { flush: 'sync' },
  )

  function createScopeTicket(): ReviewScopeTicket {
    const identity = currentIdentity(authStore)
    if (!identity) throw new SyncScopeChangedError()
    const generation = scopeGeneration
    const key = Symbol('review-scope')
    const ticket: ReviewScopeTicket = {
      ...identity,
      generation,
      key,
      isCurrent: () => {
        const current = currentIdentity(authStore)
        return scopeGeneration === generation && sameIdentity(current, identity)
      },
    }
    issuedScopeTickets.add(ticket)
    return ticket
  }

  function assertCurrent(ticket: SyncRequestScopeTicket): void {
    if (!ticket.isCurrent()) throw new SyncScopeChangedError()
  }

  function nextStateVersion(subjectId: string): number {
    const next = (stateRequestVersions.get(subjectId) ?? 0) + 1
    stateRequestVersions.set(subjectId, next)
    return next
  }

  function isSubjectStatesLoaded(subjectId: string): boolean {
    return subjectStatesLoadedBySubjectId.value[subjectId] === true
  }

  function captureScopeTicket(): SyncRequestScopeTicket {
    return createScopeTicket()
  }

  function clearDeletedSubject(subjectId: string, ticket: SyncRequestScopeTicket): boolean {
    if (!subjectId || !issuedScopeTickets.has(ticket) || !ticket.isCurrent()) return false
    const scope = ticket as ReviewScopeTicket
    if (scope.generation !== scopeGeneration || !sameIdentity(currentIdentity(authStore), scope)) return false

    nextStateVersion(subjectId)
    const nextStates = { ...subjectStatesBySubjectId.value }
    delete nextStates[subjectId]
    subjectStatesBySubjectId.value = nextStates
    const nextLoaded = { ...subjectStatesLoadedBySubjectId.value }
    delete nextLoaded[subjectId]
    subjectStatesLoadedBySubjectId.value = nextLoaded
    const nextLoading = { ...subjectStatesLoadingBySubjectId.value }
    delete nextLoading[subjectId]
    subjectStatesLoadingBySubjectId.value = nextLoading
    const nextError = { ...subjectStatesErrorBySubjectId.value }
    delete nextError[subjectId]
    subjectStatesErrorBySubjectId.value = nextError
    const nextSettings = { ...subjectSettingsBySubjectId.value }
    delete nextSettings[subjectId]
    subjectSettingsBySubjectId.value = nextSettings
    return true
  }

  function upsertCachedState(subjectId: string, record: ReviewStateRecord): void {
    const current = subjectStatesBySubjectId.value[subjectId] ?? []
    const index = current.findIndex((item) => item.knowledgeBlockId === record.knowledgeBlockId)
    const nextList = index >= 0
      ? current.map((item, i) => (i === index ? record : item))
      : [...current, record]
    subjectStatesBySubjectId.value = {
      ...subjectStatesBySubjectId.value,
      [subjectId]: nextList,
    }
    subjectStatesLoadedBySubjectId.value = {
      ...subjectStatesLoadedBySubjectId.value,
      [subjectId]: true,
    }
  }

  async function loadSubjectStates(subjectId: string): Promise<ReviewStateRecord[]> {
    const ticket = createScopeTicket()
    const requestVersion = nextStateVersion(subjectId)
    subjectStatesLoadingBySubjectId.value = {
      ...subjectStatesLoadingBySubjectId.value,
      [subjectId]: true,
    }
    subjectStatesErrorBySubjectId.value = {
      ...subjectStatesErrorBySubjectId.value,
      [subjectId]: null,
    }
    try {
      const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
      assertCurrent(ticket)
      const service = new LocalReviewService(db)
      const [states, setting, conflicts] = await Promise.all([
        service.getSubjectStates(ticket.userId, ticket.deviceId, subjectId),
        service.getSubjectSetting(ticket.userId, ticket.deviceId, subjectId),
        service.listConflictBlockIds(ticket.userId, ticket.deviceId),
      ])
      assertCurrent(ticket)
      if (stateRequestVersions.get(subjectId) !== requestVersion) {
        return subjectStatesBySubjectId.value[subjectId] ?? []
      }
      subjectStatesBySubjectId.value = {
        ...subjectStatesBySubjectId.value,
        [subjectId]: states,
      }
      subjectStatesLoadedBySubjectId.value = {
        ...subjectStatesLoadedBySubjectId.value,
        [subjectId]: true,
      }
      if (setting) {
        subjectSettingsBySubjectId.value = {
          ...subjectSettingsBySubjectId.value,
          [subjectId]: setting,
        }
      } else if (subjectSettingsBySubjectId.value[subjectId]) {
        const nextSettings = { ...subjectSettingsBySubjectId.value }
        delete nextSettings[subjectId]
        subjectSettingsBySubjectId.value = nextSettings
      }
      conflictBlockIds.value = conflicts
      return states
    } catch (error) {
      if (!(error instanceof SyncScopeChangedError) && stateRequestVersions.get(subjectId) === requestVersion) {
        subjectStatesErrorBySubjectId.value = {
          ...subjectStatesErrorBySubjectId.value,
          [subjectId]: error instanceof Error ? error.message : '加载复习状态失败',
        }
      }
      throw error
    } finally {
      if (ticket.isCurrent() && stateRequestVersions.get(subjectId) === requestVersion) {
        subjectStatesLoadingBySubjectId.value = {
          ...subjectStatesLoadingBySubjectId.value,
          [subjectId]: false,
        }
      }
    }
  }

  async function loadAllSubjectSettings(): Promise<Record<string, ReviewSubjectSetting>> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const list = await new LocalReviewService(db).listSubjectSettings(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const map: Record<string, ReviewSubjectSetting> = {}
    for (const item of list) {
      map[item.subjectId] = item
    }
    subjectSettingsBySubjectId.value = map
    return map
  }

  async function loadAllSubjectsReviewSummary(nowMs = Date.now()): Promise<Record<string, SubjectReviewSummaryCounts>> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const summary = await new LocalQueryService(db).getAllSubjectsReviewSummary(
      ticket.userId,
      ticket.deviceId,
      nowMs,
    )
    assertCurrent(ticket)
    return summary
  }

  async function loadAllSubjectsDueSummary(nowMs = Date.now()): Promise<Record<string, SubjectDueSummaryCounts>> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const summary = await new LocalQueryService(db).getAllSubjectsDueSummary(
      ticket.userId,
      ticket.deviceId,
      nowMs,
    )
    assertCurrent(ticket)
    return summary
  }

  async function submitReviewAction(params: {
    subjectId: string
    knowledgeBlockId: string
    knowledgeBlockVersion: number
    contentHash: string
    action: ReviewAction
    rating?: ReviewRating | null
    durationSeconds?: number
    reviewedAt?: string
  }): Promise<{ eventId: string; state: ReviewStateRecord; scheduledDays: number }> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const nowIso = params.reviewedAt ?? new Date().toISOString()
    const result = await new LocalReviewService(db).recordLocalAction({
      userId: ticket.userId,
      deviceId: ticket.deviceId,
      subjectId: params.subjectId,
      knowledgeBlockId: params.knowledgeBlockId,
      knowledgeBlockVersion: params.knowledgeBlockVersion,
      contentHash: params.contentHash,
      action: params.action,
      rating: params.rating ?? null,
      durationSeconds: params.durationSeconds ?? 0,
      reviewedAt: nowIso,
      clientLocalDate: formatLocalDate(Date.parse(nowIso)),
    })
    assertCurrent(ticket)
    upsertCachedState(params.subjectId, result.state)
    publishProjectionChange({
      origin: 'review',
      subjectId: params.subjectId,
      resourceTypes: new Set(['REVIEW_STATE']),
    })
    void useSyncStore().requestBackgroundSync('write', ['review'])
    return {
      eventId: result.event.clientEventId,
      state: result.state,
      scheduledDays: result.event.scheduledDays,
    }
  }

  async function undoReviewAction(params: {
    subjectId: string
    knowledgeBlockId: string
    targetClientEventId: string
  }): Promise<ReviewStateRecord> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const restored = await new LocalReviewService(db).undoLocalAction({
      userId: ticket.userId,
      deviceId: ticket.deviceId,
      knowledgeBlockId: params.knowledgeBlockId,
      targetClientEventId: params.targetClientEventId,
    })
    assertCurrent(ticket)
    upsertCachedState(params.subjectId, restored)
    publishProjectionChange({
      origin: 'review',
      subjectId: params.subjectId,
      resourceTypes: new Set(['REVIEW_STATE']),
    })
    void useSyncStore().requestBackgroundSync('write', ['review'])
    return restored
  }

  async function updateSubjectSettings(
    subjectId: string,
    payload: { courseEndDate: string | null; concluded: boolean },
  ): Promise<ReviewSubjectSetting> {
    const ticket = createScopeTicket()
    const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
    assertCurrent(ticket)
    const updated = await new LocalReviewService(db).updateSubjectSettingsLocal({
      userId: ticket.userId,
      deviceId: ticket.deviceId,
      subjectId,
      courseEndDate: payload.courseEndDate,
      concluded: payload.concluded,
    })
    assertCurrent(ticket)
    subjectSettingsBySubjectId.value = {
      ...subjectSettingsBySubjectId.value,
      [subjectId]: updated,
    }
    publishProjectionChange({
      origin: 'review',
      subjectId,
      resourceTypes: new Set(['REVIEW_STATE']),
    })
    void useSyncStore().requestBackgroundSync('write', ['review'])
    return updated
  }

  async function adoptCloudReviewProgress(subjectId: string, knowledgeBlockId: string): Promise<void> {
    const ticket = createScopeTicket()
    const syncStore = useSyncStore()
    if (typeof syncStore.adoptReviewConflict === 'function') {
      await syncStore.adoptReviewConflict(knowledgeBlockId)
    } else {
      const db = await getScopedSqlDatabase(ticket.userId, ticket.deviceId)
      assertCurrent(ticket)
      await new ReviewSyncService(db).adoptCloudBlockState(
        ticket.userId,
        ticket.deviceId,
        knowledgeBlockId,
        ticket,
      )
    }
    assertCurrent(ticket)
    await loadSubjectStates(subjectId)
    publishProjectionChange({
      origin: 'sync',
      subjectId,
      resourceTypes: new Set(['REVIEW_STATE', 'STATS']),
    })
  }

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      scopeGeneration += 1
      clearSessionBoundState()
      return
    }
    if (change.origin === 'review') return
    if (!change.resourceTypes.has('REVIEW_STATE')) return
    if (!currentIdentity(authStore)) return
    if (change.subjectId && isSubjectStatesLoaded(change.subjectId)) {
      void loadSubjectStates(change.subjectId).catch(() => undefined)
      return
    }
    const loadedSubjects = Object.keys(subjectStatesLoadedBySubjectId.value).filter(
      (id) => subjectStatesLoadedBySubjectId.value[id],
    )
    if (loadedSubjects.length > 0) {
      void Promise.all(loadedSubjects.map((id) => loadSubjectStates(id).catch(() => undefined)))
    }
    void loadAllSubjectSettings().catch(() => undefined)
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  return {
    subjectStatesBySubjectId,
    subjectStatesLoadedBySubjectId,
    subjectStatesLoadingBySubjectId,
    subjectStatesErrorBySubjectId,
    subjectSettingsBySubjectId,
    conflictBlockIds,
    isSubjectStatesLoaded,
    captureScopeTicket,
    clearDeletedSubject,
    loadSubjectStates,
    loadAllSubjectSettings,
    loadAllSubjectsReviewSummary,
    loadAllSubjectsDueSummary,
    submitReviewAction,
    undoReviewAction,
    updateSubjectSettings,
    adoptCloudReviewProgress,
  }
})
