import type {
  CommandHistory,
  EffectiveReview,
  LifecycleAction,
  LifecycleRating,
  LifecycleStateView,
  LocalMutation,
} from './types.ts'
import type {
  OverviewResultCommand,
  OverviewResultView,
  OverviewSubjectStatusesResponse,
} from './overviewTypes.ts'
import type { FocusSessionEvent } from './pomodoroSessionRuntime.ts'

export interface SyncRequestScopeTicket {
  readonly key: symbol
  isCurrent(): boolean
  readonly signal?: AbortSignal
}

export class SyncScopeChangedError extends Error {
  readonly code = 'SYNC_SCOPE_CHANGED'

  constructor() {
    super('SYNC_SCOPE_CHANGED')
    this.name = 'SyncScopeChangedError'
  }
}

export interface ExtractedApiErrorInfo {
  status: number | null
  code: string | null
  detail: string | null
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function extractApiErrorInfo(error: unknown): ExtractedApiErrorInfo {
  if (!isObjectRecord(error)) {
    return {
      status: null,
      code: null,
      detail: typeof error === 'string' && error.trim() ? error : null,
    }
  }

  const problem = isObjectRecord(error.problem) ? error.problem : null
  const response = isObjectRecord(error.response) ? error.response : null

  const rawStatus = error.status ?? problem?.status ?? response?.status
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : null

  const rawCode = problem?.code ?? error.code
  const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : null

  const rawDetail = problem?.detail ?? error.message
  const detail = typeof rawDetail === 'string' && rawDetail.trim() ? rawDetail : null

  return { status, code, detail }
}

export type SyncResourceType = 'SUBJECT' | 'SOURCE' | 'KNOWLEDGE_BLOCK' | 'TASK' | 'NOTE'
export type SyncMutationType = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE'
export type SyncChangeMutationType = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE'
export type SyncMutationDecision = 'PROCESSING' | 'APPLIED' | 'CONFLICT' | 'REJECTED'

export interface SyncMutationRequest {
  clientMutationId: string
  resourceType: SyncResourceType
  resourceId: string
  mutationType: SyncMutationType
  baseVersion?: number
  payload?: Record<string, unknown> | null
}

export interface SyncMutationResponse {
  clientMutationId?: string
  decision?: SyncMutationDecision
  resourceType?: SyncResourceType
  resourceId?: string
  mutationType?: SyncMutationType
  changeCursor?: string
  current?: unknown
  code?: string
  recordedAt?: string
}

export interface SyncChange {
  cursor: string | null
  resourceType: SyncResourceType
  resourceId: string
  mutationType: SyncChangeMutationType
  version: number
  deletedAt: string | null
  payload: unknown
  createdAt: string | null
}

export interface SyncPullQuery {
  cursor?: string
  limit?: number
}

export interface SyncPullResponse {
  changes: SyncChange[]
  nextCursor: string | null
  hasMore: boolean
  resetRequired: boolean
}

export interface SyncPushResponse {
  results: SyncMutationResponse[]
  serverCursor: string | null
}

export interface SyncSnapshotPageQuery {
  resourceType: SyncResourceType
  cursor?: string
  limit?: number
}

export interface SyncSnapshotPageResponse {
  latestCursor: string | null
  resourceType: SyncResourceType
  items: unknown[]
  nextCursor: string | null
  hasMore: boolean
}

export interface SyncSnapshotResponse {
  snapshotCursor: string | null
  subjects: unknown[]
  sources: unknown[]
  knowledgeBlocks: unknown[]
  tasks: unknown[]
  notes: unknown[]
}

export interface CoreSyncApiPort {
  pushChanges(
    input: { serverDeviceId: string; mutations: LocalMutation[] },
    scope?: SyncRequestScopeTicket,
  ): Promise<SyncPushResponse>
  pullChanges(input: SyncPullQuery, scope?: SyncRequestScopeTicket): Promise<SyncPullResponse>
  getSnapshotPage(input: SyncSnapshotPageQuery, scope?: SyncRequestScopeTicket): Promise<SyncSnapshotPageResponse>
  getSnapshot(scope?: SyncRequestScopeTicket): Promise<SyncSnapshotResponse>
}

export interface FocusSessionApiItem {
  id?: string
  userSeq?: number
  clientSessionId?: string
  taskId?: string | null
  startedAt?: string
  endedAt?: string
  durationSeconds?: number
  completed?: boolean
  createdAt?: string
}

export interface FocusSessionListQuery {
  afterSeq?: number
  limit?: number
}

export interface FocusSessionListPage {
  items?: FocusSessionApiItem[]
  nextSeq?: number
  hasMore?: boolean
}

export interface FocusSessionApiPort {
  create(event: FocusSessionEvent, scope?: SyncRequestScopeTicket): Promise<FocusSessionApiItem>
  list(query?: FocusSessionListQuery, scope?: SyncRequestScopeTicket): Promise<FocusSessionListPage>
}

export interface ReviewStateView extends Omit<
  LifecycleStateView,
  | 'knowledgeBlockId'
  | 'dueAt'
  | 'version'
  | 'knowledgeBlockVersion'
  | 'needsLearning'
  | 'mastered'
  | 'stableSuccessCount'
  | 'nextReviewStage'
  | 'lastPracticeAt'
  | 'lastReviewId'
  | 'pendingReviewId'
  | 'contentHash'
> {
  knowledgeBlockId?: string
  dueAt?: string
  version?: number
  knowledgeBlockVersion?: number
  needsLearning?: boolean
  mastered?: boolean
  stableSuccessCount?: number
  nextReviewStage?: string | null
  lastPracticeAt?: string | null
  lastReviewId?: string | null
  pendingReviewId?: string | null
  contentHash?: string | null
}

export interface CursorPageReviewStateView {
  items?: ReviewStateView[]
  nextCursor?: string
  hasMore?: boolean
}

export interface LifecycleCommandBase {
  clientCommandId: string
  knowledgeBlockId: string
  knowledgeBlockVersion: number
  baseVersion: number
  contentHash: string
  expectedStateAbsent: boolean
  occurredAt?: string | null
}

export interface LearningCompletionRequest extends LifecycleCommandBase {
  reviewId?: string
}

export interface ReviewAttemptRequest extends LifecycleCommandBase {
  reviewId: string
  rating: LifecycleRating
  durationSeconds?: number
}

export interface LearningReopenRequest extends LifecycleCommandBase {
  reviewId?: string
}

export interface LifecycleCommandResponse {
  commandId: string
  clientCommandId: string
  action: LifecycleAction
  occurredAt: string
  knowledgeBlockVersion: number
  state: LifecycleStateView
  effectiveReview: EffectiveReview | null
}

export interface LifecycleHistoryQuery {
  knowledgeBlockId: string
}

export interface LifecycleHistoryResponse {
  knowledgeBlockId: string
  knowledgeBlockVersion: number
  protocolVersion?: number
  state: LifecycleStateView | null
  commands: CommandHistory[]
  effectiveReviews: EffectiveReview[]
}

export interface LifecycleChangesQuery {
  afterSeq?: number
  limit?: number
}

export interface LifecycleChangeItem {
  seq: number
  history: LifecycleHistoryResponse
}

export interface LifecycleChangesResponse {
  items: LifecycleChangeItem[]
  nextSeq: number
  hasMore: boolean
}

export interface ReviewSyncApiPort {
  selectReview(data: ReviewAttemptRequest, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse>
  confirmReview(reviewId: string, data: LifecycleCommandBase, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse>
  correctReview(reviewId: string, data: LifecycleCommandBase, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse>
  completeLearning(data: LearningCompletionRequest, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse>
  reopenLearning(data: LearningReopenRequest, scope?: SyncRequestScopeTicket): Promise<LifecycleCommandResponse>
  getLifecycleHistory(params: LifecycleHistoryQuery, scope?: SyncRequestScopeTicket): Promise<LifecycleHistoryResponse>
  getLifecycleChanges(params?: LifecycleChangesQuery, scope?: SyncRequestScopeTicket): Promise<LifecycleChangesResponse>
}

export interface OverviewResultsApiPort {
  getFile(sourceId: string, ingestionRevision: string, scope?: SyncRequestScopeTicket): Promise<OverviewResultView | null>
  putFile(sourceId: string, command: OverviewResultCommand, scope?: SyncRequestScopeTicket): Promise<OverviewResultView>
  getSubject(subjectId: string, scope?: SyncRequestScopeTicket): Promise<OverviewResultView | null>
  putSubject(subjectId: string, command: OverviewResultCommand, scope?: SyncRequestScopeTicket): Promise<OverviewResultView>
  getSubjectStatuses(subjectIds: string[], scope?: SyncRequestScopeTicket): Promise<OverviewSubjectStatusesResponse>
}
