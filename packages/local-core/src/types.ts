export interface LocalSqlDatabase {
  execute(sql: string, bindValues?: unknown[]): Promise<unknown>
  select<T>(sql: string, bindValues?: unknown[]): Promise<T[]>
  transaction?<T>(operation: (transaction: LocalSqlDatabase) => Promise<T>): Promise<T>
}

export type LocalSyncStatus = 'synced' | 'pending' | 'error' | 'conflict'
export type LocalMutationType = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE'
export type LocalMutationStatus = 'pending' | 'inflight' | 'applied' | 'rejected' | 'conflict' | 'error'

export const STRUCTURED_RESOURCE_TYPES = [
  'SUBJECT',
  'SOURCE',
  'KNOWLEDGE_BLOCK',
  'TASK',
  'NOTE',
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
export type LifecycleRating = 'GOOD' | 'HARD' | 'AGAIN'
export type NextReviewStage = 'EARLY_RECALL' | 'CROSS_DAY' | 'FINAL_VERIFICATION' | null
export type ReviewCommandAction =
  | 'LEARNING_COMPLETED'
  | 'REVIEW_SELECTED'
  | 'REVIEW_CONFIRMED'
  | 'REVIEW_CORRECTED'
  | 'LEARNING_REOPENED'
export type LifecycleAction = ReviewCommandAction
export type ReviewResolution = 'CONFIRMED' | 'CORRECTED_AGAIN' | 'AGAIN_SELECTED' | 'SUPERSEDED'
export type ReviewIntentStatus = 'pending' | 'inflight' | 'applied' | 'conflict' | 'archived' | 'error'

export interface SchedulingBaseline {
  dueAt?: string | null
  mastered?: boolean
  stableSuccessCount?: number
  nextReviewStage?: NextReviewStage
  lastPracticeAt?: string | null
  stability?: number
}

export interface EffectiveReview {
  reviewId: string
  knowledgeBlockVersion?: number
  contentHash?: string | null
  selectedRating: LifecycleRating
  selectedAt: string
  effectiveRating: LifecycleRating | null
  resolution: ReviewResolution | null
  schedulingBaseline?: SchedulingBaseline
  resolvedAt: string | null
  pending?: boolean
}

export type EffectiveReviewView = EffectiveReview

export interface CommandHistory {
  commandId: string
  clientCommandId: string
  action: ReviewCommandAction
  occurredAt: string
  baseVersion: number
  knowledgeBlockVersion: number
  reviewId: string | null
  rating: LifecycleRating | null
  durationSeconds: number | null
  baseUpdatedAt?: string | null
  contentHash?: string | null
}

export type LifecycleHistoryCommandView = CommandHistory

export interface LifecycleStateView {
  id?: string
  userId?: string
  parameterSetId?: string
  difficulty?: number
  stability?: number
  knowledgeBlockId: string
  contentHash: string | null
  knowledgeBlockVersion: number
  lastReviewId: string | null
  pendingReviewId: string | null
  dueAt: string
  lastReviewedAt?: string
  reps?: number
  lapses?: number
  intervalSeconds?: number
  nextReviewStage: NextReviewStage
  stableSuccessCount: number
  lastPracticeAt: string | null
  mastered: boolean
  needsLearning: boolean
  createdAt?: string
  updatedAt?: string
  version: number
  canonicalVersion?: number | null
  pendingReviewRating?: ReviewRating | null
  pendingReviewSelectedAt?: string | null
  pendingReviewBaseline?: SchedulingBaseline | null
  historyImported?: boolean
  persistedStatePresent?: boolean
  statePresenceKnown?: boolean
}

export interface CanonicalAnchor {
  knowledgeBlockVersion: number
  subjectId: string
  contentHash: string
  state: LifecycleStateView | null
  commands: CommandHistory[]
  effectiveReviews: EffectiveReview[]
}

export type LocalReviewCanonicalAnchor = CanonicalAnchor

export interface LocalReviewPreparation {
  anchorFingerprint: string | null
  anchorSubjectId: string | null
  anchorContentHash: string | null
  anchorCommandIds: string[]
  predecessorClientCommandIds: string[]
  knownLocalCreate: boolean
  allowContentInvalidation: boolean
  sequence: number
}

export interface LocalReviewIntent {
  clientCommandId: string
  userId: string
  deviceId: string
  knowledgeBlockId: string
  action: LifecycleAction
  occurredAt: string
  payload: Record<string, unknown>
  status: ReviewIntentStatus
  createdAt: string
  prepared: boolean
  preparation: LocalReviewPreparation
}

export interface LocalReviewIntentRow {
  client_command_id: string
  user_id: string
  device_id: string
  knowledge_block_id: string
  action: string
  occurred_at: string
  payload_json: string
  status: string
  created_at: string
  prepared: number
  preparation_json: string
}

export interface LocalReviewRecord {
  userId?: string
  deviceId?: string
  knowledgeBlockId: string
  subjectId: string
  localRevision: number
  serverKnowledgeBlockVersion: number
  contentHash: string
  state: LifecycleStateView | null
  history: CommandHistory[] | null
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

export type LocalReviewStateSummary = ReviewStateSummary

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
