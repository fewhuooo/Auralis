import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { SyncScopeChangedError, type SyncRequestScopeTicket } from '@/api/request'
import { useAuthStore } from '@/store/useAuthStore'
import { LocalQueryService, SessionDatabaseFrozenError, type SubjectStatsView } from '@/services/localCore'
import { type StatsOverviewModel } from '@/services/domainMappers'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { detectLocalIanaTimeZone } from '@/utils/statsMetrics'

export interface StatsQuery {
  at?: string
}

export interface WeeklyStatsQuery {
  from: string
  to: string
  timeZone?: string
}

export interface SubjectStatsQuery {
  days: 7 | 30
  timeZone: string
}

export type { SubjectStatsView }

export interface WeeklyStatsDayModel {
  date: string
  reviewedCount: number
  studySeconds: number
  focusSeconds: number
  focusCompletedCount: number
  completedTaskCount: number
  createdKnowledgeCount: number
}

export interface WeeklyStatsModel {
  days: WeeklyStatsDayModel[]
}

export interface PcStatsOverviewModel extends StatsOverviewModel {
  focusSeconds: number
  focusCompletedCount: number
}

type RequiredFields<T> = { [K in keyof T]-?: NonNullable<T[K]> }
type SubjectStatsOverviewModel = RequiredFields<NonNullable<SubjectStatsView['overview']>>
type SubjectStatsDailyModel = RequiredFields<NonNullable<NonNullable<SubjectStatsView['daily']>[number]>>
type SubjectStatsRatingsModel = RequiredFields<NonNullable<SubjectStatsView['ratingCounts']>>

export type SubjectStatsModel = RequiredFields<Omit<SubjectStatsView, 'overview' | 'daily' | 'ratingCounts'>> & {
  overview: SubjectStatsOverviewModel
  daily: SubjectStatsDailyModel[]
  ratingCounts: SubjectStatsRatingsModel
}

interface SessionIdentity {
  userId: string
  deviceId: string
  sessionId: string
}

interface StatsScopeTicket extends SyncRequestScopeTicket, SessionIdentity {
  generation: number
}

interface CachedSubjectStats {
  subjectId: string
  value: SubjectStatsModel
}

const overviewCountFields = [
  'fileSourceCount', 'textSourceCount', 'urlSourceCount', 'activeKnowledgeBlockCount', 'activeTaskCount',
  'todoTaskCount', 'inProgressTaskCount', 'doneTaskCount', 'cancelledTaskCount', 'newLearningCount',
  'dueReviewCount', 'scheduledReviewCount', 'pendingLearningCount', 'reviewingCount', 'masteredCount',
] as const
const dailyCountFields = [
  'nonSkipReviewEventCount', 'distinctReviewedKnowledgeBlockCount', 'firstLearningKnowledgeBlockCount',
  'subsequentReviewKnowledgeBlockCount', 'createdKnowledgeBlockCount', 'completedTaskCount',
  'learningCompletionCount', 'distinctStudiedKnowledgeBlockCount',
] as const
const ratingCountFields = ['againCount', 'hardCount', 'goodCount', 'easyCount'] as const

function requiredObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`学科统计缺少有效的 ${field}。`)
  return value as Record<string, unknown>
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`学科统计缺少有效的 ${field}。`)
  return value
}

function requiredCount(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`学科统计 ${field} 无效。`)
  }
  return value
}

function validDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

function normalizeSubjectStats(
  view: SubjectStatsView,
  subjectId: string,
  query: SubjectStatsQuery,
): SubjectStatsModel {
  const source = requiredObject(view, '响应')
  const responseSubjectId = requiredString(source.subjectId, '学科标识')
  const generatedAt = requiredString(source.generatedAt, '生成时间')
  const timeZone = requiredString(source.timeZone, '时区')
  const from = requiredString(source.from, '起始日期')
  const to = requiredString(source.to, '结束日期')
  if (responseSubjectId !== subjectId) throw new Error('学科统计响应的学科标识不匹配。')
  if (timeZone !== query.timeZone) throw new Error('学科统计响应的时区不匹配。')
  if (!Number.isFinite(Date.parse(generatedAt))) throw new Error('学科统计生成时间无效。')
  if (!validDateOnly(from) || !validDateOnly(to)) {
    throw new Error('学科统计日期范围无效。')
  }

  const overviewSource = requiredObject(source.overview, '概况')
  const overview = Object.fromEntries(overviewCountFields.map((field) => [field, requiredCount(overviewSource[field], field)])) as SubjectStatsOverviewModel
  if (overview.pendingLearningCount + overview.reviewingCount + overview.masteredCount !== overview.activeKnowledgeBlockCount) {
    throw new Error('学科统计的三类复习状态未覆盖全部活动知识块。')
  }
  if (overview.dueReviewCount > overview.reviewingCount + overview.masteredCount) {
    throw new Error('学科统计的今日到期数量不能超过可复习知识块数量。')
  }
  const ratingSource = requiredObject(source.ratingCounts, '评分分布')
  const ratingCounts = Object.fromEntries(ratingCountFields.map((field) => [field, requiredCount(ratingSource[field], field)])) as SubjectStatsRatingsModel
  if (!Array.isArray(source.daily) || source.daily.length !== query.days) {
    throw new Error(`学科统计应包含完整的 ${query.days} 天趋势数据。`)
  }
  const daily = source.daily.map((rawDay, index) => {
    const day = requiredObject(rawDay, `第 ${index + 1} 天`)
    const date = requiredString(day.date, '趋势日期')
    if (!validDateOnly(date)) {
      throw new Error('学科统计趋势日期无效。')
    }
    const counts = Object.fromEntries(dailyCountFields.map((field) => [field, requiredCount(day[field], field)]))
    return { date, ...counts } as SubjectStatsDailyModel
  })
  if (daily[0]?.date !== from || daily[daily.length - 1]?.date !== to) {
    throw new Error('学科统计日期范围与趋势数据不一致。')
  }
  for (let index = 1; index < daily.length; index += 1) {
    const previous = Date.parse(`${daily[index - 1].date}T00:00:00.000Z`)
    const current = Date.parse(`${daily[index].date}T00:00:00.000Z`)
    if (current - previous !== 24 * 60 * 60 * 1000) throw new Error('学科统计趋势日期不连续。')
  }

  const historyCoverage = source.historyCoverage === 'COMPLETE' ? 'COMPLETE' : 'INCOMPLETE'
  const pendingReviewCommandCount = requiredCount(source.pendingReviewCommandCount, '待同步复习操作数量')
  return { subjectId: responseSubjectId, generatedAt, timeZone, from, to, overview, daily, ratingCounts, historyCoverage, pendingReviewCommandCount }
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

function isoDate(value: Date): string {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function currentWeekDates(): string[] {
  const today = new Date()
  const day = today.getDay() || 7
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - day + 1)
  return Array.from({ length: 7 }, (_, offset) => isoDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset)))
}

function currentWeekQuery(): WeeklyStatsQuery {
  const days = currentWeekDates()
  const timeZone = detectLocalIanaTimeZone()
  return {
    from: days[0],
    to: days[6],
    ...(timeZone ? { timeZone } : {}),
  }
}

function createEmptyOverview(): PcStatsOverviewModel {
  return {
    activeKnowledgeBlocks: 0,
    activeTasks: 0,
    dueReviews: 0,
    completedReviewEvents: 0,
    activeSources: 0,
    focusSeconds: 0,
    focusCompletedCount: 0,
  }
}

export const useStatsStore = defineStore('stats', () => {
  const authStore = useAuthStore()
  const overview = ref<PcStatsOverviewModel>(createEmptyOverview())
  const weekly = ref<WeeklyStatsModel>({ days: [] })
  const isLoading = ref(false)
  const lastError = ref<string | null>(null)
  const subjectStats = ref<SubjectStatsModel | null>(null)
  const subjectStatsStatus = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
  const subjectStatsError = ref<string | null>(null)
  const isSubjectStatsLoading = computed(() => subjectStatsStatus.value === 'loading')

  let dashboardGeneration = 0
  let dashboardRequestSeq = 0
  let overviewRequestSeq = 0
  let weeklyRequestSeq = 0
  let hasLoadedDashboard = false
  let subjectStatsGeneration = 0
  let observedIdentity = currentIdentity(authStore)
  let activeSubjectStatsKey: string | null = null
  const subjectStatsCache = new Map<string, CachedSubjectStats>()
  const subjectStatsCacheVersion = ref(0)
  const subjectStatsRequestVersions = new Map<string, number>()

  function clearDashboardStats(): void {
    dashboardRequestSeq += 1
    overviewRequestSeq += 1
    weeklyRequestSeq += 1
    hasLoadedDashboard = false
    overview.value = createEmptyOverview()
    weekly.value = { days: [] }
    isLoading.value = false
    lastError.value = null
  }

  function clearSubjectStats(): void {
    subjectStatsCache.clear()
    subjectStatsCacheVersion.value += 1
    subjectStatsRequestVersions.clear()
    activeSubjectStatsKey = null
    subjectStats.value = null
    subjectStatsStatus.value = 'idle'
    subjectStatsError.value = null
  }

  watch(
    () => currentIdentity(authStore),
    (identity) => {
      if (!sameIdentity(identity, observedIdentity)) {
        observedIdentity = identity
        dashboardGeneration += 1
        subjectStatsGeneration += 1
        clearDashboardStats()
        clearSubjectStats()
      }
    },
    { flush: 'sync' },
  )

  function createSubjectStatsTicket(): StatsScopeTicket {
    const identity = currentIdentity(authStore)
    if (!identity) throw new SyncScopeChangedError()
    const generation = subjectStatsGeneration
    return {
      ...identity,
      generation,
      key: Symbol('subject-stats-scope'),
      isCurrent: () => subjectStatsGeneration === generation && sameIdentity(currentIdentity(authStore), identity),
    }
  }

  function createDashboardScopeCheck(): { identity: SessionIdentity | null; isCurrent: () => boolean } {
    const generation = dashboardGeneration
    const identity = currentIdentity(authStore)
    return {
      identity,
      isCurrent: () => dashboardGeneration === generation && sameIdentity(currentIdentity(authStore), identity),
    }
  }

  async function openQueryService(
    identity: SessionIdentity | null,
    isCurrent: () => boolean,
  ): Promise<LocalQueryService | null> {
    if (!identity || !isCurrent()) return null
    const { localDb, getScopedSqlDatabase } = await import('@/services/localDb')
    await localDb.init()
    if (!isCurrent()) return null
    return new LocalQueryService(getScopedSqlDatabase(identity.userId, identity.deviceId))
  }

  async function loadOverview(params: StatsQuery = { at: new Date().toISOString() }): Promise<PcStatsOverviewModel> {
    const base = createDashboardScopeCheck()
    const overviewSeq = ++overviewRequestSeq
    const isCurrent = () => base.isCurrent() && overviewSeq === overviewRequestSeq
    const queryService = await openQueryService(base.identity, isCurrent)
    if (!queryService || !base.identity || !isCurrent()) return overview.value
    const parsedAt = params.at ? Date.parse(params.at) : Number.NaN
    const nowMs = Number.isFinite(parsedAt) ? parsedAt : Date.now()
    const summary = await queryService.getDashboardSummary(base.identity.userId, base.identity.deviceId, {
      timeZone: detectLocalIanaTimeZone(),
      nowMs,
    })
    if (!isCurrent()) return overview.value
    overview.value = {
      activeKnowledgeBlocks: summary.overview.activeKnowledgeBlocks,
      activeTasks: summary.overview.activeTasks,
      dueReviews: summary.overview.dueReviews,
      completedReviewEvents: summary.overview.completedReviewEvents,
      activeSources: summary.overview.activeSources,
      focusSeconds: summary.overview.focusSeconds,
      focusCompletedCount: summary.overview.focusCompletedCount,
    }
    hasLoadedDashboard = true
    return overview.value
  }

  async function loadWeekly(params: WeeklyStatsQuery = currentWeekQuery()): Promise<WeeklyStatsModel> {
    const base = createDashboardScopeCheck()
    const weeklySeq = ++weeklyRequestSeq
    const isCurrent = () => base.isCurrent() && weeklySeq === weeklyRequestSeq
    const queryService = await openQueryService(base.identity, isCurrent)
    if (!queryService || !base.identity || !isCurrent()) return weekly.value
    const result = await queryService.getWeeklyStats(
      base.identity.userId,
      base.identity.deviceId,
      params.from,
      params.to,
      params.timeZone ?? detectLocalIanaTimeZone(),
    )
    if (!isCurrent()) return weekly.value
    weekly.value = { days: result.days }
    hasLoadedDashboard = true
    return weekly.value
  }

  async function loadDashboard(): Promise<void> {
    const base = createDashboardScopeCheck()
    const requestSeq = ++dashboardRequestSeq
    const overviewSeq = ++overviewRequestSeq
    const weeklySeq = ++weeklyRequestSeq
    const isCurrent = () => base.isCurrent() && requestSeq === dashboardRequestSeq
    isLoading.value = true
    lastError.value = null
    try {
      const queryService = await openQueryService(base.identity, isCurrent)
      if (!queryService || !base.identity || !isCurrent()) return
      const weekQuery = currentWeekQuery()
      const summary = await queryService.getDashboardSummary(base.identity.userId, base.identity.deviceId, {
        timeZone: weekQuery.timeZone,
        weekFrom: weekQuery.from,
        weekTo: weekQuery.to,
      })
      if (!isCurrent()) return
      if (overviewSeq === overviewRequestSeq) {
        overview.value = {
          activeKnowledgeBlocks: summary.overview.activeKnowledgeBlocks,
          activeTasks: summary.overview.activeTasks,
          dueReviews: summary.overview.dueReviews,
          completedReviewEvents: summary.overview.completedReviewEvents,
          activeSources: summary.overview.activeSources,
          focusSeconds: summary.overview.focusSeconds,
          focusCompletedCount: summary.overview.focusCompletedCount,
        }
      }
      if (weeklySeq === weeklyRequestSeq) {
        weekly.value = { days: summary.weekly.days }
      }
      hasLoadedDashboard = true
    } catch (error) {
      if (error instanceof SessionDatabaseFrozenError || error instanceof SyncScopeChangedError) {
        return
      }
      if (isCurrent()) {
        lastError.value = error instanceof Error ? error.message : '统计数据加载失败'
      }
      throw error
    } finally {
      if (isCurrent()) {
        isLoading.value = false
      }
    }
  }

  async function loadSubjectStats(subjectId: string, query: SubjectStatsQuery): Promise<SubjectStatsModel> {
    if (typeof subjectId !== 'string' || !subjectId.trim()) throw new Error('学科标识无效。')
    if (query.days !== 7 && query.days !== 30) throw new Error('统计范围只能是 7 天或 30 天。')
    if (typeof query.timeZone !== 'string' || !query.timeZone.trim()) throw new Error('统计时区不能为空。')
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: query.timeZone }).format(new Date())
    } catch {
      throw new Error('统计时区不是有效的 IANA 时区。')
    }

    const ticket = createSubjectStatsTicket()
    const key = JSON.stringify([
      ticket.generation, ticket.userId, ticket.deviceId, ticket.sessionId,
      subjectId, query.days, query.timeZone,
    ])
    const requestVersion = (subjectStatsRequestVersions.get(key) ?? 0) + 1
    subjectStatsRequestVersions.set(key, requestVersion)
    activeSubjectStatsKey = key
    subjectStats.value = subjectStatsCache.get(key)?.value ?? null
    subjectStatsStatus.value = 'loading'
    subjectStatsError.value = null

    try {
      const { localDb, getScopedSqlDatabase } = await import('@/services/localDb')
      const { LocalSubjectStats } = await import('@/services/localSubjectStats')
      await localDb.init()
      const view = await LocalSubjectStats.compute(
        getScopedSqlDatabase(ticket.userId, ticket.deviceId), ticket.userId, ticket.deviceId, subjectId, query.days, query.timeZone,
      )
      if (!ticket.isCurrent()) throw new SyncScopeChangedError()
      if (subjectStatsRequestVersions.get(key) !== requestVersion) throw new SyncScopeChangedError()
      const normalized = normalizeSubjectStats(view, subjectId, query)
      subjectStatsCache.set(key, { subjectId, value: normalized })
      subjectStatsCacheVersion.value += 1
      if (activeSubjectStatsKey === key) {
        subjectStats.value = normalized
        subjectStatsStatus.value = 'success'
        subjectStatsError.value = null
      }
      return normalized
    } catch (error) {
      if (ticket.isCurrent() && subjectStatsRequestVersions.get(key) === requestVersion && activeSubjectStatsKey === key) {
        subjectStatsError.value = error instanceof Error ? error.message : '学科统计加载失败。'
        subjectStatsStatus.value = subjectStats.value ? 'success' : 'error'
      }
      throw error
    }
  }

  function getCachedSubjectStats(subjectId: string, days: 7 | 30, timeZone: string): SubjectStatsModel | null {
    void subjectStatsCacheVersion.value
    const identity = currentIdentity(authStore)
    if (!identity) return null
    const key = JSON.stringify([
      subjectStatsGeneration, identity.userId, identity.deviceId, identity.sessionId,
      subjectId, days, timeZone,
    ])
    return subjectStatsCache.get(key)?.value ?? null
  }

  function invalidateSubjectStats(subjectId: string): void {
    for (const [key, entry] of subjectStatsCache) {
      if (entry.subjectId === subjectId) subjectStatsCache.delete(key)
    }
    subjectStatsCacheVersion.value += 1
    for (const key of subjectStatsRequestVersions.keys()) {
      if (key.includes(JSON.stringify(subjectId))) {
        subjectStatsRequestVersions.set(key, (subjectStatsRequestVersions.get(key) ?? 0) + 1)
      }
    }
    if (activeSubjectStatsKey?.includes(JSON.stringify(subjectId))) {
      activeSubjectStatsKey = null
      subjectStats.value = null
      subjectStatsStatus.value = 'idle'
      subjectStatsError.value = null
    }
  }

  function invalidateAllSubjectStats(): void {
    if (subjectStatsCache.size > 0) {
      subjectStatsCache.clear()
    }
    subjectStatsCacheVersion.value += 1
    for (const key of subjectStatsRequestVersions.keys()) {
      subjectStatsRequestVersions.set(key, (subjectStatsRequestVersions.get(key) ?? 0) + 1)
    }
    activeSubjectStatsKey = null
    subjectStats.value = null
    subjectStatsStatus.value = 'idle'
    subjectStatsError.value = null
  }

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      dashboardGeneration += 1
      subjectStatsGeneration += 1
      clearDashboardStats()
      clearSubjectStats()
      return
    }
    if (!currentIdentity(authStore)) return
    const affectsCoreStats = change.resourceTypes.has('SOURCE')
      || change.resourceTypes.has('KNOWLEDGE_BLOCK')
      || change.resourceTypes.has('TASK')
      || change.resourceTypes.has('REVIEW_STATE')
      || change.resourceTypes.has('SUBJECT')
    if (affectsCoreStats) {
      if (change.subjectId) {
        invalidateSubjectStats(change.subjectId)
      } else {
        invalidateAllSubjectStats()
      }
    }
    if (
      (affectsCoreStats || change.resourceTypes.has('STATS'))
      && !(change.origin === 'review' && change.resourceTypes.has('REVIEW_STATE'))
      && hasLoadedDashboard
    ) {
      void loadDashboard().catch(() => undefined)
    }
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  const totalStudySeconds = computed(() => weekly.value.days.reduce((sum, day) => sum + day.studySeconds, 0))

  return {
    overview,
    weekly,
    isLoading,
    lastError,
    totalStudySeconds,
    loadOverview,
    loadWeekly,
    loadDashboard,
    subjectStats,
    subjectStatsStatus,
    subjectStatsError,
    isSubjectStatsLoading,
    getCachedSubjectStats,
    loadSubjectStats,
    invalidateSubjectStats,
  }
})
