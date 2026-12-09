import type {
  OverviewMode,
  OverviewResponse,
  SyncRequestScopeTicket,
} from '../services/localCore.ts'

export type {
  FileFingerprintInput,
  FileOverviewRecord,
  OverviewCacheRecord,
  OverviewCacheStatus,
  OverviewInputDescriptor,
  OverviewIntentOrigin,
  OverviewMode,
  OverviewOutboxRecord,
  OverviewOutboxState,
  OverviewResponse,
  OverviewResultCommand,
  OverviewResultView,
  OverviewScopeSnapshot,
  OverviewSourceManifestEntry,
  OverviewSubjectStatusItem,
  OverviewSubjectStatusKind,
  OverviewSubjectStatusesResponse,
  OverviewSyncState,
  SubjectOverviewRecord,
} from '../services/localCore.ts'

export type FileOverviewTrigger = 'SOURCE_READY' | 'RESUME_BOOTSTRAP' | 'RESUME_ONLINE' | 'RESUME_SYNC' | 'JOB_CHANGED' | 'MANUAL_RETRY'
export type OverviewSkipCode =
  | 'AUTO_OVERVIEW_DISABLED'
  | 'SOURCE_NOT_ELIGIBLE'
  | 'SOURCE_NOT_READY'
  | 'SOURCE_UNAVAILABLE'
  | 'NO_USABLE_INPUT'
  | 'CACHE_COMPLETE'
  | 'SKIPPED_FAILED_REQUIRES_MANUAL_RETRY'
  | 'PARTIAL_REQUIRES_MANUAL_RETRY'
  | 'ABORTED'
export type OverviewFailureCode =
  | 'MODEL_PROVIDER_ERROR'
  | 'MODEL_TIMEOUT'
  | 'MODEL_UNAVAILABLE'
  | 'OVERVIEW_STATUS_UNKNOWN'
  | 'OVERVIEW_GENERATION_FAILED'
  | 'SUBJECT_OVERVIEW_FILES_UNAVAILABLE'
  | (string & {})
export type OverviewRegenerationResult =
  | { status: 'STARTED'; requestId?: string }
  | { status: 'LOCAL_EDIT_CONFLICT'; requestId: string; clientWriteId: string }
  | { status: 'SKIPPED'; code: OverviewSkipCode }
  | { status: 'FAILED'; code: OverviewFailureCode; detail?: string; httpStatus?: number; retryAfterSeconds?: number; resetAt?: string }

/** Raw response returned by the generation endpoints before server canonicalization. */
export type GeneratedOverviewResponse = OverviewResponse

export interface SourceOverviewRequest { sourceId: string; mode: OverviewMode; instruction?: string; retryOfRequestId?: string }
export interface SubjectOverviewSourceInput {
  sourceId: string
  title?: string
  outlineMarkdown?: string | null
  summaryMarkdown?: string | null
}
export interface SubjectOverviewRequest {
  subjectId: string
  mode: OverviewMode
  instruction?: string
  retryOfRequestId?: string
  sources: SubjectOverviewSourceInput[]
}

export interface OverviewRequestContext {
  requestId: string
  signal?: AbortSignal
  scope?: SyncRequestScopeTicket
  consumerId?: string
  onRequestDispatched?: () => void
}

export interface OverviewOperationHandle<T = OverviewRegenerationResult> extends Promise<T> {
  readonly consumerId: string
  stop(): void
}

export interface OverviewApi {
  generateSourceOverview(request: SourceOverviewRequest, context?: OverviewRequestContext): Promise<GeneratedOverviewResponse>
  generateSubjectOverview(request: SubjectOverviewRequest, context?: OverviewRequestContext): Promise<GeneratedOverviewResponse>
}
