export type OverviewMode = 'ALL' | 'OUTLINE' | 'SUMMARY'
export type OverviewCacheStatus = 'READY' | 'FAILED'

export interface OverviewInputDescriptor {
  origin: 'SOURCE_REVISION' | 'SOURCE_OVERVIEW_PARTS'
  scopeType: string
  scopeId: string
  sourceIds: string[]
  sourceRevisions: Array<{ sourceId?: string; ingestionRevision?: string }>
  overviewParts: Array<{
    sourceId: string
    ingestionRevision: string
    outlineVersion?: number
    summaryVersion?: number
  }>
  inputFingerprint: string
}

/** v2 OverviewResponse: Dual Markdown fields */
export interface OverviewResponse {
  schemaVersion: 2
  title: string
  outlineMarkdown: string | null
  summaryMarkdown: string | null
}

export interface OverviewCacheRecord {
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
  revisionKey: string
  schemaVersion: 2
  title: string
  outlineMarkdown: string | null
  summaryMarkdown: string | null
  outlineGeneratedAt: string | null
  summaryGeneratedAt: string | null
  inputFingerprint: string | null
  status: OverviewCacheStatus
  errorCode: string | null
  errorDetail: string | null
  updatedAt: string
  syncStatus?: 'LOCAL' | 'PENDING' | 'SYNCED' | 'CONFLICT' | 'ERROR' | 'STALE'
  syncError?: string | null
  generationConflicts?: Array<{
    clientWriteId: string
    mode: OverviewMode
    result: OverviewResponse
  }>
}

export interface FileOverviewRecord extends OverviewCacheRecord {
  scopeType: 'FILE'
  sourceId: string
  ingestionRevision: string
}

export interface SubjectOverviewRecord extends OverviewCacheRecord {
  scopeType: 'SUBJECT'
  subjectId: string
}

export interface FileFingerprintInput {
  sourceId: string
  ingestionRevision: string
  outlineMarkdown: string | null
  summaryMarkdown: string | null
}

export interface OverviewSourceManifestEntry {
  sourceId: string
  ingestionRevision: string
  outlineVersion: number | null
  summaryVersion: number | null
}

export interface OverviewResultCommand {
  baseVersion: number
  clientWriteId: string
  mode: OverviewMode
  ingestionRevision?: string
  sourceManifest?: OverviewSourceManifestEntry[]
  inputFingerprint?: string
  outlineGeneratedAt: string | null
  summaryGeneratedAt: string | null
  result: OverviewResponse
}

/** Current canonical result returned by the independent server Overview API. */
export interface OverviewResultView {
  id: string
  scopeType: 'SOURCE' | 'SUBJECT'
  sourceId: string | null
  subjectId: string | null
  ingestionRevision: string | null
  version: number
  outlineVersion: number
  summaryVersion: number
  schemaVersion: 2
  title: string
  outlineMarkdown: string
  summaryMarkdown: string
  outlineSourceManifest: OverviewSourceManifestEntry[] | null
  summarySourceManifest: OverviewSourceManifestEntry[] | null
  outlineInputFingerprint: string | null
  summaryInputFingerprint: string | null
  outlineGeneratedAt: string | null
  summaryGeneratedAt: string | null
  updatedAt: string
  outlineInputDescriptor?: OverviewInputDescriptor
  summaryInputDescriptor?: OverviewInputDescriptor
}

export type OverviewOutboxState = 'PREPARED' | 'PENDING' | 'INFLIGHT' | 'CONFLICT' | 'ERROR' | 'STALE'
export type OverviewIntentOrigin = 'LOCAL_WRITE' | 'LOCAL_CACHE_SEED'

/** A prepared intent may be materialized only after its server baseline is known. */
export interface OverviewOutboxRecord {
  clientWriteId: string
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
  revisionKey: string
  mode: OverviewMode
  origin: OverviewIntentOrigin
  result: OverviewResponse
  inputFingerprint: string | null
  outlineGeneratedAt: string | null
  summaryGeneratedAt: string | null
  state: OverviewOutboxState
  requestBody: OverviewResultCommand | null
  errorCode: string | null
  generationBaseline?: string | null
  createdAt: string
  updatedAt: string
}

export interface OverviewSyncState {
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
  revisionKey: string
  version: number
  outlineVersion: number | null
  summaryVersion: number | null
  outlineSourceManifest: OverviewSourceManifestEntry[] | null
  summarySourceManifest: OverviewSourceManifestEntry[] | null
  outlineInputFingerprint: string | null
  summaryInputFingerprint: string | null
  updatedAt: string
}

export interface OverviewScopeSnapshot {
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
  revisionKey: string
  record: OverviewCacheRecord
}

export type OverviewSubjectStatusKind = 'AVAILABLE' | 'MISSING' | 'UNAVAILABLE'

export interface OverviewSubjectStatusItem {
  subjectId: string
  status: OverviewSubjectStatusKind
  version: number | null
  outlineVersion: number | null
  summaryVersion: number | null
  updatedAt: string | null
}

export interface OverviewSubjectStatusesResponse {
  items: OverviewSubjectStatusItem[]
}

export interface OverviewIntentCreatedDetail {
  userId: string
  serverDeviceId: string
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
}

export interface OverviewCacheUpdatedDetail {
  userId: string
  serverDeviceId: string
  scopeType: 'FILE' | 'SUBJECT'
  scopeId: string
  revisionKey?: string
  removed?: true
}
