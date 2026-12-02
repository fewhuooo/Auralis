export interface LocalSqlDatabase {
  execute(sql: string, bindValues?: unknown[]): Promise<unknown>
  select<T>(sql: string, bindValues?: unknown[]): Promise<T[]>
  transaction?<T>(operation: (transaction: LocalSqlDatabase) => Promise<T>): Promise<T>
}

export type LocalSyncStatus = 'synced' | 'pending' | 'error' | 'conflict'
export type LocalMutationType = 'CREATE' | 'UPDATE' | 'DELETE'
export type LocalMutationStatus = 'pending' | 'inflight' | 'applied' | 'rejected' | 'conflict' | 'error'

export const STRUCTURED_RESOURCE_TYPES = [
  'SUBJECT',
  'SOURCE',
  'KNOWLEDGE_BLOCK',
  'TASK',
  'NOTE',
  'RELATION',
  'ASSET',
] as const

export type StructuredResourceType = typeof STRUCTURED_RESOURCE_TYPES[number]

export interface LocalEntity<T = Record<string, unknown>> {
  id: string
  resourceType: string
  userId: string
  version: number
  deletedAt: string | null
  syncStatus: LocalSyncStatus
  value: T
}

export interface LocalMutation {
  clientMutationId: string
  userId: string
  resourceType: string
  resourceId: string
  mutationType: LocalMutationType
  baseVersion: number
  payload: Record<string, unknown>
  status: LocalMutationStatus
  createdAt: string
  error?: string
  inFlightAt?: string
  remoteValue?: unknown
  remoteVersion?: number
}

export type ReviewRating = 'AGAIN' | 'HARD' | 'GOOD' | 'EASY'
export type ReviewCommandAction = 'LEARNING_COMPLETED' | 'REVIEW_SELECTED' | 'REVIEW_CONFIRMED'
export type ReviewResolution = 'USER_CONFIRMED' | 'AUTO_CONFIRMED_TIMEOUT' | 'SUPERSEDED'
export type ReviewIntentStatus = 'pending' | 'inflight' | 'error'

export interface SchedulingBaseline {
  mastered: boolean
  dueAt: string | null
  intervalSeconds: number
  nextReviewStage: number | null
  stableSuccessCount: number
  needsLearning: boolean
}

export interface EffectiveReview {
  reviewId: string
  knowledgeBlockVersion: number
  contentHash: string | null
  selectedRating: ReviewRating
  selectedAt: string
  effectiveRating: ReviewRating | null
  resolution: ReviewResolution | null
  schedulingBaseline: SchedulingBaseline | null
  resolvedAt: string | null
  pending?: boolean
}

export interface CommandHistory {
  clientCommandId: string
  action: ReviewCommandAction
  occurredAt: string
  knowledgeBlockVersion: number
  reviewId?: string
  rating?: ReviewRating
  baseUpdatedAt?: string
  contentHash?: string
}

export interface LifecycleStateView {
  knowledgeBlockId: string
  contentHash: string | null
  knowledgeBlockVersion: number
  lastReviewId: string | null
  pendingReviewId: string | null
  dueAt: string | null
  intervalSeconds: number
  nextReviewStage: number | null
  stableSuccessCount: number
  mastered: boolean
  needsLearning: boolean
  updatedAt: string
  version: number
  pendingReviewRating?: ReviewRating | null
  pendingReviewSelectedAt?: string | null
  pendingReviewBaseline?: SchedulingBaseline | null
  historyImported?: boolean
  persistedStatePresent?: boolean
  statePresenceKnown?: boolean
}

export interface CanonicalAnchor {
  state: LifecycleStateView | null
  history: CommandHistory[]
  effectiveReviews: EffectiveReview[]
}

export interface LocalReviewRecord {
  userId: string
  deviceId: string
  knowledgeBlockId: string
  subjectId: string
  localRevision: number
  serverKnowledgeBlockVersion: number
  contentHash: string
  state: LifecycleStateView | null
  history: CommandHistory[]
  effectiveReviews: EffectiveReview[]
  historyImported: boolean
  canonicalAnchor: CanonicalAnchor | null
  isPresenceMarker: boolean
  updatedAt: string
}

export interface ReviewStateSummary {
  knowledgeBlockId: string
  subjectId: string
  contentHash: string
  state: LifecycleStateView | null
  hasValidPendingSelection: boolean
}

export interface FocusSessionRecord {
  userId: string
  clientSessionId: string
  originDeviceId: string
  serverId: string | null
  userSeq: number | null
  taskId: string | null
  startedAt: string
  endedAt: string
  durationSeconds: number
  completed: boolean
  syncStatus: 'pending' | 'synced'
  createdAt: string
  syncedAt: string | null
}

export interface TodayFocusStats {
  date: string
  timeZone: string
  completedCount: number
  completedSeconds: number
  activeRunningSeconds: number
  totalSeconds: number
}

export interface WeeklyStatsDay {
  date: string
  reviewedCount: number
  studySeconds: number
  focusSeconds: number
  focusCompletedCount: number
  completedTaskCount: number
  createdKnowledgeCount: number
}

export interface DashboardOverviewStats {
  activeKnowledgeBlocks: number
  activeTasks: number
  dueReviews: number
  completedReviewEvents: number
  activeSources: number
  focusSeconds: number
  focusCompletedCount: number
}

export interface SubjectDueSummaryCounts {
  dueCount: number
  pendingLearningCount: number
}

export interface SubjectResourceCounts {
  blockCount: number
  fileCount: number
  taskCount: number
  noteCount: number
}

export interface SubjectReviewSummaryCounts extends SubjectDueSummaryCounts {
  reviewingCount: number
  masteredCount: number
  totalCount: number
}

export interface DashboardSummary {
  overview: DashboardOverviewStats
  weekly: {
    from: string
    to: string
    timeZone: string
    days: WeeklyStatsDay[]
  }
  todayFocus: TodayFocusStats
  dueBySubject: Record<string, SubjectDueSummaryCounts>
  pendingSyncCount: number
}

export interface SubjectStatsOverview {
  fileSourceCount: number
  textSourceCount: number
  urlSourceCount: number
  activeKnowledgeBlockCount: number
  activeTaskCount: number
  todoTaskCount: number
  inProgressTaskCount: number
  doneTaskCount: number
  cancelledTaskCount: number
  newLearningCount: number
  dueReviewCount: number
  scheduledReviewCount: number
  pendingLearningCount: number
  reviewingCount: number
  masteredCount: number
}

export interface SubjectStatsDaily {
  date: string
  nonSkipReviewEventCount: number
  distinctReviewedKnowledgeBlockCount: number
  firstLearningKnowledgeBlockCount: number
  subsequentReviewKnowledgeBlockCount: number
  createdKnowledgeBlockCount: number
  completedTaskCount: number
  learningCompletionCount: number
  distinctStudiedKnowledgeBlockCount: number
}

export interface SubjectStatsRatingCounts {
  againCount: number
  hardCount: number
  goodCount: number
  easyCount: number
}

export interface SubjectStatsView {
  subjectId: string
  generatedAt: string
  timeZone: string
  from: string
  to: string
  overview: SubjectStatsOverview
  daily: SubjectStatsDaily[]
  ratingCounts: SubjectStatsRatingCounts
  historyCoverage: 'COMPLETE' | 'INCOMPLETE'
  pendingReviewCommandCount: number
}

export type LocalSearchResourceType = 'SUBJECT' | 'SOURCE' | 'KNOWLEDGE_BLOCK' | 'TASK' | 'NOTE'

export interface LocalSearchQuery {
  query: string
  subjectId?: string
  types?: readonly LocalSearchResourceType[]
  limit?: number
}

export interface LocalSearchResultItem {
  resourceType: LocalSearchResourceType
  id: string
  subjectId: string | null
  title: string
  snippet: string | null
  updatedAt: string | null
}

export interface LocalSearchResult {
  query: string
  items: LocalSearchResultItem[]
}

export type SubjectOverviewStalenessReason =
  | 'CURRENT'
  | 'NOT_GENERATED'
  | 'NO_READY_SOURCES'
  | 'MANIFEST_CHANGED'

export interface SubjectOverviewStaleness {
  subjectId: string
  isStale: boolean
  reason: SubjectOverviewStalenessReason
  readyFileCount: number
  currentFingerprint: string | null
  cachedFingerprint: string | null
}
