import type {
  LocalMutation,
  ReviewAction,
  ReviewCardState,
  ReviewRating,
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

export interface ReviewStateView {
  id: string
  userId: string
  knowledgeBlockId: string
  knowledgeBlockVersion: number
  state: ReviewCardState
  difficulty: number
  stability: number
  dueAt: string | null
  lastReviewedAt: string | null
  reps: number
  lapses: number
  lastEventId: string | null
  contentHash: string
  syncSeq: number
  version: number
  createdAt: string
  updatedAt: string
}

export interface ReviewEventView {
  id: string
  knowledgeBlockId: string
  clientEventId: string
  action: ReviewAction
  rating: ReviewRating | null
  reviewedAt: string
  elapsedDays: number
  scheduledDays: number
  durationSeconds: number
  contentHash: string
  undoneAt: string | null
  syncSeq: number
}

export interface ReviewRecordRequest {
  clientEventId: string
  knowledgeBlockId: string
  action: ReviewAction
  rating?: ReviewRating | null
  reviewedAt?: string | null
  clientLocalDate?: string | null
  durationSeconds?: number | null
  contentHash: string
}

export interface ReviewRecordResponse {
  event: ReviewEventView
  state: ReviewStateView
}

export interface ReviewUndoRequest {
  clientUndoId: string
  knowledgeBlockId: string
  targetClientEventId: string
}

export interface ReviewUndoResponse {
  event: ReviewEventView
  state: ReviewStateView
}

export interface ReviewSubjectSettingRequest {
  courseEndDate: string | null
  concluded: boolean
}

export interface ReviewSubjectSettingView {
  subjectId: string
  courseEndDate: string | null
  concluded: boolean
  concludedAt: string | null
  syncSeq: number
  version: number
  updatedAt: string
}

export interface ReviewChangesQuery {
  afterSeq?: number
  limit?: number
}

export interface ReviewChangesResponse {
  states: ReviewStateView[]
  subjectSettings: ReviewSubjectSettingView[]
  events: ReviewEventView[]
  nextSeq: number
  hasMore: boolean
}

export interface ReviewSyncApiPort {
  recordReview(data: ReviewRecordRequest, scope?: SyncRequestScopeTicket): Promise<ReviewRecordResponse>
  undoReview(data: ReviewUndoRequest, scope?: SyncRequestScopeTicket): Promise<ReviewUndoResponse>
  updateSubjectSettings(subjectId: string, data: ReviewSubjectSettingRequest, scope?: SyncRequestScopeTicket): Promise<ReviewSubjectSettingView>
  getChanges(params?: ReviewChangesQuery, scope?: SyncRequestScopeTicket): Promise<ReviewChangesResponse>
}

export interface OverviewResultsApiPort {
  getFile(sourceId: string, ingestionRevision: string, scope?: SyncRequestScopeTicket): Promise<OverviewResultView | null>
  putFile(sourceId: string, command: OverviewResultCommand, scope?: SyncRequestScopeTicket): Promise<OverviewResultView>
  getSubject(subjectId: string, scope?: SyncRequestScopeTicket): Promise<OverviewResultView | null>
  putSubject(subjectId: string, command: OverviewResultCommand, scope?: SyncRequestScopeTicket): Promise<OverviewResultView>
  getSubjectStatuses(subjectIds: string[], scope?: SyncRequestScopeTicket): Promise<OverviewSubjectStatusesResponse>
}
