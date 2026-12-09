import type { DocumentJobPhase, DocumentProcessingJob, OcrCheckpointDiagnostic } from '@/types/documentProcessing'
import { DOCUMENT_JOB_PHASES } from '@/types/documentProcessing'
import type { DocumentCacheReceipt, LocalCacheReceipt } from '@/api/tauri'
import { DOCUMENT_PAYLOAD_FORMAT, isDocumentCacheReceiptV1, isLocalCacheReceiptV1, MAX_PACKAGE_METADATA_CHARS } from '@/api/tauri'
import {
  LOCAL_ASSET_STATES,
  LOCAL_ASSET_SYNC_PHASES,
  LOCAL_SOURCE_DRAFT_STATES,
  type LocalAssetFile,
  type LocalAssetState,
  type LocalAssetSyncJob,
  type LocalAssetSyncPhase,
  type LocalSourceDraft,
  type LocalSourceDraftState,
} from '@/types/localAsset'
import {
  LOCAL_PARSED_DOCUMENT_PHASES,
  type LocalParsedDocumentPhase,
  type LocalParsedDocumentRecord,
} from '@/types/localParsedDocument'
import {
  LOCAL_CORE_SCHEMA_SQL,
  LOCAL_CORE_SCHEMA_VERSION,
  createStructuredLocalSchema,
  mutationFromRow,
  type LocalMutationRow,
  type LocalReviewIntentRow,
  type LocalSqlDatabase,
} from '@/services/localCore'

export const PC_EXTENSION_SCHEMA_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS document_processing_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    ingestion_revision TEXT NOT NULL CHECK (length(trim(ingestion_revision)) > 0),
    phase TEXT NOT NULL CHECK (phase IN (${DOCUMENT_JOB_PHASES.map((phase) => `'${phase}'`).join(', ')})),
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    checkpoint_page INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_page >= 0),
    checkpoint_ordinal INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_ordinal >= 0),
    checkpoint_json TEXT,
    payload_cache_id TEXT,
    payload_receipt_json TEXT,
    error_code TEXT,
    error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, device_id, source_id, ingestion_revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_document_jobs_user_device_phase
    ON document_processing_jobs (user_id, device_id, phase, updated_at)`,
  `CREATE TABLE IF NOT EXISTS local_asset_files (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_asset_id TEXT NOT NULL,
    server_asset_id TEXT,
    relative_path TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    state TEXT NOT NULL CHECK (state IN (${LOCAL_ASSET_STATES.map((s) => `'${s}'`).join(', ')})),
    created_at TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    last_accessed_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (user_id, device_id, local_asset_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_local_asset_files_server_asset
    ON local_asset_files (user_id, device_id, server_asset_id)
    WHERE server_asset_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_local_asset_files_user_device_state
    ON local_asset_files (user_id, device_id, state, last_accessed_at)`,
  `CREATE TABLE IF NOT EXISTS local_asset_sync_jobs (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_asset_id TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN (${LOCAL_ASSET_SYNC_PHASES.map((p) => `'${p}'`).join(', ')})),
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    next_retry_at TEXT,
    server_asset_id TEXT,
    safe_error_code TEXT,
    safe_error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_local_asset_sync_jobs_active
    ON local_asset_sync_jobs (user_id, device_id, local_asset_id)
    WHERE phase <> 'SYNCED'`,
  `CREATE INDEX IF NOT EXISTS idx_local_asset_sync_jobs_claim
    ON local_asset_sync_jobs (user_id, device_id, phase, next_retry_at, created_at)`,
  `CREATE TABLE IF NOT EXISTS local_source_drafts (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_source_id TEXT NOT NULL,
    server_source_id TEXT,
    local_asset_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    title TEXT NOT NULL,
    local_content_revision TEXT NOT NULL,
    server_ingestion_revision TEXT,
    state TEXT NOT NULL CHECK (state IN (${LOCAL_SOURCE_DRAFT_STATES.map((s) => `'${s}'`).join(', ')})),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, local_source_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_source_drafts_asset
    ON local_source_drafts (user_id, device_id, local_asset_id)`,
  `CREATE TABLE IF NOT EXISTS local_parsed_documents (
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    local_source_id TEXT NOT NULL CHECK (length(trim(local_source_id)) > 0),
    local_content_revision TEXT NOT NULL CHECK (length(trim(local_content_revision)) > 0),
    local_asset_id TEXT NOT NULL CHECK (length(trim(local_asset_id)) > 0),
    source_asset_sha256 TEXT NOT NULL CHECK (length(source_asset_sha256) = 64 AND source_asset_sha256 NOT GLOB '*[^a-f0-9]*'),
    parser_id TEXT NOT NULL CHECK (length(trim(parser_id)) > 0),
    parser_version TEXT NOT NULL CHECK (length(trim(parser_version)) > 0),
    normalization_version TEXT NOT NULL CHECK (length(trim(normalization_version)) > 0),
    ocr_model_version TEXT,
    local_cache_id TEXT CHECK (local_cache_id IS NULL OR length(trim(local_cache_id)) > 0),
    local_receipt_json TEXT,
    phase TEXT NOT NULL CHECK (phase IN (${LOCAL_PARSED_DOCUMENT_PHASES.map((p) => `'${p}'`).join(', ')})),
    server_source_id TEXT CHECK (server_source_id IS NULL OR length(trim(server_source_id)) > 0),
    server_ingestion_revision TEXT CHECK (server_ingestion_revision IS NULL OR length(trim(server_ingestion_revision)) > 0),
    server_cache_id TEXT CHECK (server_cache_id IS NULL OR length(trim(server_cache_id)) > 0),
    server_receipt_json TEXT,
    safe_error_code TEXT,
    safe_error_detail TEXT,
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    checkpoint_page INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_page >= 0),
    checkpoint_ordinal INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_ordinal >= 0),
    checkpoint_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, device_id, local_source_id, local_content_revision)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_scope_phase
    ON local_parsed_documents (user_id, device_id, phase, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_asset
    ON local_parsed_documents (user_id, device_id, local_asset_id)`,
  `CREATE INDEX IF NOT EXISTS idx_local_parsed_docs_server
    ON local_parsed_documents (user_id, device_id, server_source_id, server_ingestion_revision)
    WHERE server_source_id IS NOT NULL AND server_ingestion_revision IS NOT NULL`,
]

export const LOCAL_SCHEMA_VERSION = LOCAL_CORE_SCHEMA_VERSION
export const VERSIONED_LOCAL_SCHEMA_SQL: readonly string[] = [
  ...LOCAL_CORE_SCHEMA_SQL,
  ...PC_EXTENSION_SCHEMA_SQL,
]
export const createVersionedLocalSchema = (db: LocalSqlDatabase): Promise<void> =>
  createStructuredLocalSchema(db, { extraStatements: PC_EXTENSION_SCHEMA_SQL })
export { mutationFromRow }
export type { LocalMutationRow, LocalReviewIntentRow, LocalSqlDatabase }

export interface DocumentProcessingJobRow {
  job_id: string
  user_id: string
  device_id: string
  source_id: string
  ingestion_revision: string
  phase: DocumentJobPhase
  attempt: number
  checkpoint_page: number
  checkpoint_ordinal: number
  checkpoint_json: string | null
  payload_cache_id: string | null
  payload_receipt_json: string | null
  error_code: string | null
  error_detail: string | null
  created_at: string
  updated_at: string
}

export interface LocalAssetFileRow {
  user_id: string
  device_id: string
  local_asset_id: string
  server_asset_id: string | null
  relative_path: string
  original_name: string
  mime_type: string
  size_bytes: number
  sha256: string
  state: LocalAssetState
  created_at: string
  verified_at: string
  last_accessed_at: string
  deleted_at: string | null
}

export interface LocalAssetSyncJobRow {
  job_id: string
  user_id: string
  device_id: string
  local_asset_id: string
  phase: LocalAssetSyncPhase
  attempt: number
  next_retry_at: string | null
  server_asset_id: string | null
  safe_error_code: string | null
  safe_error_detail: string | null
  created_at: string
  updated_at: string
}

export interface LocalSourceDraftRow {
  user_id: string
  device_id: string
  local_source_id: string
  server_source_id: string | null
  local_asset_id: string
  subject_id: string
  title: string
  local_content_revision: string
  server_ingestion_revision: string | null
  state: LocalSourceDraftState
  created_at: string
  updated_at: string
}

export interface LocalParsedDocumentRow {
  user_id: string
  device_id: string
  local_source_id: string
  local_content_revision: string
  local_asset_id: string
  source_asset_sha256: string
  parser_id: string
  parser_version: string
  normalization_version: string
  ocr_model_version: string | null
  local_cache_id: string | null
  local_receipt_json: string | null
  phase: LocalParsedDocumentPhase
  server_source_id: string | null
  server_ingestion_revision: string | null
  server_cache_id: string | null
  server_receipt_json: string | null
  safe_error_code: string | null
  safe_error_detail: string | null
  attempt: number
  checkpoint_page: number
  checkpoint_ordinal: number
  checkpoint_json: string | null
  created_at: string
  updated_at: string
}

function parsePayload<T>(payload: string): T {
  try {
    return JSON.parse(payload) as T
  } catch (error) {
    throw new Error(`Invalid local payload: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Keep legacy receipts readable, but never promote partial metadata to v1. */
export function sanitizeDocumentCacheReceipt(value: unknown): DocumentCacheReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  const base: DocumentCacheReceipt = {
    cacheId: typeof candidate.cacheId === 'string' ? candidate.cacheId : '',
    envelopeVersion: 1,
    chunkCount: Number(candidate.chunkCount ?? 0),
    encryptedBytes: Number(candidate.encryptedBytes ?? 0),
    plainTextSha256: typeof candidate.plainTextSha256 === 'string' ? candidate.plainTextSha256 : '',
    payloadSha256: typeof candidate.payloadSha256 === 'string' ? candidate.payloadSha256 : '',
    payloadBytes: Number(candidate.payloadBytes ?? 0),
  }
  const metadata = {
    payloadFormat: candidate.payloadFormat,
    sourceAssetSha256: candidate.sourceAssetSha256,
    parserId: candidate.parserId,
    parserVersion: candidate.parserVersion,
    normalizationVersion: candidate.normalizationVersion,
    ocrModelVersion: candidate.ocrModelVersion,
  }
  const bounded = (item: unknown): item is string => typeof item === 'string' && item.trim().length > 0 && item.length <= MAX_PACKAGE_METADATA_CHARS
  const validGroup = metadata.payloadFormat === DOCUMENT_PAYLOAD_FORMAT
    && typeof metadata.sourceAssetSha256 === 'string' && /^[a-f0-9]{64}$/i.test(metadata.sourceAssetSha256)
    && bounded(metadata.parserId) && bounded(metadata.parserVersion) && bounded(metadata.normalizationVersion)
    && (metadata.ocrModelVersion === null || bounded(metadata.ocrModelVersion))
  if (!validGroup) return base
  const normalized: DocumentCacheReceipt = {
    ...base,
    payloadFormat: DOCUMENT_PAYLOAD_FORMAT,
    sourceAssetSha256: (metadata.sourceAssetSha256 as string).toLowerCase(),
    parserId: metadata.parserId as string,
    parserVersion: metadata.parserVersion as string,
    normalizationVersion: metadata.normalizationVersion as string,
    ocrModelVersion: metadata.ocrModelVersion as string | null,
  }
  return isDocumentCacheReceiptV1(normalized) ? normalized : base
}

export function sanitizeParsedDocumentServerReceipt(value: unknown): DocumentCacheReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  const normalized: DocumentCacheReceipt = {
    cacheId: typeof candidate.cacheId === 'string' ? candidate.cacheId.trim() : '',
    envelopeVersion: 1,
    chunkCount: typeof candidate.chunkCount === 'number' && Number.isInteger(candidate.chunkCount) ? candidate.chunkCount : Number(candidate.chunkCount ?? 0),
    encryptedBytes: typeof candidate.encryptedBytes === 'number' && Number.isInteger(candidate.encryptedBytes) ? candidate.encryptedBytes : Number(candidate.encryptedBytes ?? 0),
    plainTextSha256: typeof candidate.plainTextSha256 === 'string' ? candidate.plainTextSha256.trim().toLowerCase() : '',
    payloadSha256: typeof candidate.payloadSha256 === 'string' ? candidate.payloadSha256.trim().toLowerCase() : '',
    payloadBytes: typeof candidate.payloadBytes === 'number' && Number.isInteger(candidate.payloadBytes) ? candidate.payloadBytes : Number(candidate.payloadBytes ?? 0),
    payloadFormat: typeof candidate.payloadFormat === 'string' ? (candidate.payloadFormat.trim() as 'parsed-document-v1') : DOCUMENT_PAYLOAD_FORMAT,
    sourceAssetSha256: typeof candidate.sourceAssetSha256 === 'string' ? candidate.sourceAssetSha256.trim().toLowerCase() : '',
    parserId: typeof candidate.parserId === 'string' ? candidate.parserId.trim() : '',
    parserVersion: typeof candidate.parserVersion === 'string' ? candidate.parserVersion.trim() : '',
    normalizationVersion: typeof candidate.normalizationVersion === 'string' ? candidate.normalizationVersion.trim() : '',
    ocrModelVersion: candidate.ocrModelVersion === null || candidate.ocrModelVersion === undefined
      ? null
      : (typeof candidate.ocrModelVersion === 'string' && candidate.ocrModelVersion.trim() ? candidate.ocrModelVersion.trim() : null),
  }
  return isDocumentCacheReceiptV1(normalized) ? normalized : null
}

export function sanitizeLocalCacheReceipt(value: unknown): LocalCacheReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  const normalized: LocalCacheReceipt = {
    cacheId: typeof candidate.cacheId === 'string' ? candidate.cacheId.trim() : '',
    envelopeVersion: 1,
    chunkCount: typeof candidate.chunkCount === 'number' && Number.isInteger(candidate.chunkCount) ? candidate.chunkCount : Number(candidate.chunkCount ?? 0),
    encryptedBytes: typeof candidate.encryptedBytes === 'number' && Number.isInteger(candidate.encryptedBytes) ? candidate.encryptedBytes : Number(candidate.encryptedBytes ?? 0),
    plainTextSha256: typeof candidate.plainTextSha256 === 'string' ? candidate.plainTextSha256.trim().toLowerCase() : '',
    payloadSha256: typeof candidate.payloadSha256 === 'string' ? candidate.payloadSha256.trim().toLowerCase() : '',
    payloadBytes: typeof candidate.payloadBytes === 'number' && Number.isInteger(candidate.payloadBytes) ? candidate.payloadBytes : Number(candidate.payloadBytes ?? 0),
    localSourceId: typeof candidate.localSourceId === 'string' ? candidate.localSourceId.trim() : '',
    localContentRevision: typeof candidate.localContentRevision === 'string' ? candidate.localContentRevision.trim() : '',
    sourceAssetSha256: typeof candidate.sourceAssetSha256 === 'string' ? candidate.sourceAssetSha256.trim().toLowerCase() : '',
    payloadFormat: typeof candidate.payloadFormat === 'string' ? candidate.payloadFormat.trim() : 'parsed-document-local-v1',
    parserId: typeof candidate.parserId === 'string' ? candidate.parserId.trim() : '',
    parserVersion: typeof candidate.parserVersion === 'string' ? candidate.parserVersion.trim() : '',
    normalizationVersion: typeof candidate.normalizationVersion === 'string' ? candidate.normalizationVersion.trim() : '',
    ocrModelVersion: candidate.ocrModelVersion === null || candidate.ocrModelVersion === undefined
      ? null
      : (typeof candidate.ocrModelVersion === 'string' && candidate.ocrModelVersion.trim() ? candidate.ocrModelVersion.trim() : null),
  }
  return isLocalCacheReceiptV1(normalized) ? normalized : null
}

function sanitizeOcrDiagnostic(value: unknown): OcrCheckpointDiagnostic | undefined {
  if (!value || typeof value !== 'object') return undefined
  const candidate = value as Record<string, unknown>
  const integerInRange = (item: unknown, max: number): item is number => typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= max
  if (!integerInRange(candidate.pageNumber, 1_000_000)
    || !integerInRange(candidate.totalPages, 1_000_000)
    || !integerInRange(candidate.imageBytes, 100_000_000)
    || !['running', 'text', 'empty', 'failed'].includes(String(candidate.outcome))) return undefined
  const diagnostic: OcrCheckpointDiagnostic = {
    pageNumber: candidate.pageNumber,
    totalPages: candidate.totalPages,
    imageBytes: candidate.imageBytes,
    outcome: candidate.outcome as OcrCheckpointDiagnostic['outcome'],
  }
  if (integerInRange(candidate.rawLineCount, 1_000_000)) diagnostic.rawLineCount = candidate.rawLineCount
  if (integerInRange(candidate.normalizedLineCount, 1_000_000)) diagnostic.normalizedLineCount = candidate.normalizedLineCount
  if (integerInRange(candidate.totalMs, 86_400_000)) diagnostic.totalMs = candidate.totalMs
  const hasValidPageCounts = integerInRange(candidate.ocrProcessedPages, 1_000_000)
    && integerInRange(candidate.ocrTextPages, 1_000_000)
    && integerInRange(candidate.ocrEmptyPages, 1_000_000)
    && candidate.ocrProcessedPages === candidate.ocrTextPages + candidate.ocrEmptyPages
  if (hasValidPageCounts) {
    diagnostic.ocrProcessedPages = candidate.ocrProcessedPages as number
    diagnostic.ocrTextPages = candidate.ocrTextPages as number
    diagnostic.ocrEmptyPages = candidate.ocrEmptyPages as number
  }
  if (integerInRange(candidate.totalRawLineCount, 10_000_000)) diagnostic.totalRawLineCount = candidate.totalRawLineCount
  if (integerInRange(candidate.totalNormalizedLineCount, 10_000_000)) diagnostic.totalNormalizedLineCount = candidate.totalNormalizedLineCount
  return diagnostic
}

export function normalizeDocumentJobCheckpoint(value: unknown, fallback: DocumentProcessingJob['checkpoint'] = { pageNumber: 0, blockOrdinal: 0 }): DocumentProcessingJob['checkpoint'] {
  if (!value || typeof value !== 'object') return fallback
  const candidate = value as Record<string, unknown>
  const pageNumber = typeof candidate.pageNumber === 'number' && Number.isInteger(candidate.pageNumber) && candidate.pageNumber >= 0 ? candidate.pageNumber : fallback.pageNumber
  const blockOrdinal = typeof candidate.blockOrdinal === 'number' && Number.isInteger(candidate.blockOrdinal) && candidate.blockOrdinal >= 0 ? candidate.blockOrdinal : fallback.blockOrdinal
  const diagnostic = sanitizeOcrDiagnostic(candidate.diagnostic)
  return {
    pageNumber,
    blockOrdinal,
    ...(typeof candidate.parserState === 'string' ? { parserState: candidate.parserState.slice(0, 200) } : {}),
    ...(diagnostic ? { diagnostic } : {}),
  }
}

export function documentProcessingJobFromRow(row: DocumentProcessingJobRow): DocumentProcessingJob {
  let checkpoint: DocumentProcessingJob['checkpoint'] = {
    pageNumber: Number(row.checkpoint_page ?? 0),
    blockOrdinal: Number(row.checkpoint_ordinal ?? 0),
  }
  if (row.checkpoint_json) {
    try {
      const parsed = JSON.parse(row.checkpoint_json) as Partial<DocumentProcessingJob['checkpoint']>
      checkpoint = normalizeDocumentJobCheckpoint(parsed, checkpoint)
    } catch {
      throw new Error('Invalid document job checkpoint')
    }
  }
  return {
    jobId: row.job_id,
    userId: row.user_id,
    serverDeviceId: row.device_id,
    sourceId: row.source_id,
    ingestionRevision: String(row.ingestion_revision),
    phase: row.phase,
    attempt: Number(row.attempt ?? 0),
    checkpoint,
    payloadCacheId: row.payload_cache_id ?? null,
    payloadReceipt: row.payload_receipt_json ? sanitizeDocumentCacheReceipt(parsePayload<unknown>(row.payload_receipt_json)) : null,
    errorCode: row.error_code ?? null,
    errorDetail: row.error_detail ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function localAssetFileFromRow(row: LocalAssetFileRow): LocalAssetFile {
  return {
    userId: row.user_id,
    serverDeviceId: row.device_id,
    localAssetId: row.local_asset_id,
    serverAssetId: row.server_asset_id ?? null,
    relativePath: row.relative_path,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    state: row.state,
    createdAt: row.created_at,
    verifiedAt: row.verified_at,
    lastAccessedAt: row.last_accessed_at,
    deletedAt: row.deleted_at ?? null,
  }
}

export function localAssetSyncJobFromRow(row: LocalAssetSyncJobRow): LocalAssetSyncJob {
  return {
    jobId: row.job_id,
    userId: row.user_id,
    serverDeviceId: row.device_id,
    localAssetId: row.local_asset_id,
    phase: row.phase,
    attempt: Number(row.attempt),
    nextRetryAt: row.next_retry_at ?? null,
    serverAssetId: row.server_asset_id ?? null,
    safeErrorCode: row.safe_error_code ?? null,
    safeErrorDetail: row.safe_error_detail ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function localSourceDraftFromRow(row: LocalSourceDraftRow): LocalSourceDraft {
  return {
    userId: row.user_id,
    serverDeviceId: row.device_id,
    localSourceId: row.local_source_id,
    serverSourceId: row.server_source_id ?? null,
    localAssetId: row.local_asset_id,
    subjectId: row.subject_id,
    title: row.title,
    localContentRevision: row.local_content_revision,
    serverIngestionRevision: row.server_ingestion_revision ?? null,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function localParsedDocumentFromRow(row: LocalParsedDocumentRow): LocalParsedDocumentRecord {
  let localReceipt: LocalCacheReceipt | null = null
  if (row.local_receipt_json) {
    try {
      const parsed = JSON.parse(row.local_receipt_json)
      localReceipt = sanitizeLocalCacheReceipt(parsed)
    } catch {
      localReceipt = null
    }
  }

  let serverReceipt: DocumentCacheReceipt | null = null
  if (row.server_receipt_json) {
    try {
      const parsed = JSON.parse(row.server_receipt_json)
      serverReceipt = sanitizeParsedDocumentServerReceipt(parsed)
    } catch {
      serverReceipt = null
    }
  }

  return {
    userId: row.user_id,
    serverDeviceId: row.device_id,
    localSourceId: row.local_source_id,
    localContentRevision: row.local_content_revision,
    localAssetId: row.local_asset_id,
    sourceAssetSha256: row.source_asset_sha256,
    parserId: row.parser_id,
    parserVersion: row.parser_version,
    normalizationVersion: row.normalization_version,
    ocrModelVersion: row.ocr_model_version ?? null,
    localCacheId: row.local_cache_id ?? null,
    localReceipt,
    phase: row.phase,
    serverSourceId: row.server_source_id ?? null,
    serverIngestionRevision: row.server_ingestion_revision ?? null,
    serverCacheId: row.server_cache_id ?? null,
    serverReceipt,
    safeErrorCode: row.safe_error_code ?? null,
    safeErrorDetail: row.safe_error_detail ?? null,
    attempt: Number(row.attempt ?? 0),
    checkpointPage: Number(row.checkpoint_page ?? 0),
    checkpointOrdinal: Number(row.checkpoint_ordinal ?? 0),
    checkpointJson: row.checkpoint_json ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
