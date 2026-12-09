import {
  asKnowledgeBlockConflictSnapshot,
  asNoteConflictSnapshot,
  asSourceConflictSnapshot,
  asSubjectConflictSnapshot,
  asTaskConflictSnapshot,
  CoreLocalRepository,
  LocalConflictError,
  type KnowledgeBlockConflictResolution,
  type LocalCommitInput,
  type LocalKnowledgeBlockView,
  type LocalListOptions,
  type LocalMutationInput,
  type LocalMutationSettlement,
  type LocalNoteKind,
  type LocalNoteView,
  type LocalRepositoryOptions,
  type LocalResourceKey,
  type LocalSnapshotItem,
  type LocalSqlDatabase,
  type LocalSubjectCascadeResource,
  type LocalSyncState,
  type LocalWriteOptions,
  type NoteConflictResolution,
} from '@/services/localCore'
import {
  createVersionedLocalSchema,
  documentProcessingJobFromRow,
  sanitizeDocumentCacheReceipt,
  type DocumentProcessingJobRow,
} from '@/services/localSchema'
import {
  DOCUMENT_JOB_PHASES,
  type CreateDocumentProcessingJobInput,
  type DocumentJobPhase,
  type DocumentJobTransitionOptions,
  type DocumentProcessingJob,
} from '@/types/documentProcessing'
import { withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'

export {
  asKnowledgeBlockConflictSnapshot,
  asNoteConflictSnapshot,
  asSourceConflictSnapshot,
  asSubjectConflictSnapshot,
  asTaskConflictSnapshot,
  LocalConflictError,
}
export type {
  KnowledgeBlockConflictResolution,
  LocalCommitInput,
  LocalKnowledgeBlockView,
  LocalListOptions,
  LocalMutationInput,
  LocalMutationSettlement,
  LocalNoteKind,
  LocalNoteView,
  LocalRepositoryOptions,
  LocalResourceKey,
  LocalSnapshotItem,
  LocalSubjectCascadeResource,
  LocalSyncState,
  LocalWriteOptions,
  NoteConflictResolution,
}

export class LocalRepository extends CoreLocalRepository {
  constructor(userId: string, serverDeviceId: string, options: LocalRepositoryOptions) {
    super(userId, serverDeviceId, {
      ...options,
      schemaReady: options?.schemaReady ?? (options?.sql ? createVersionedLocalSchema(options.sql) : undefined),
      withSourceLifecycleLock: options.withSourceLifecycleLock
        ?? ((operation) => withLocalAssetLifecycleLock(userId, serverDeviceId, operation)),
      listProtectedSourceIds: options.listProtectedSourceIds
        ?? (async (database) => {
          const rows = await database.select<{ local_source_id: string }>(
            `SELECT local_source_id FROM local_source_drafts WHERE user_id = $1 AND state = 'DRAFT'`,
            [userId],
          )
          return rows.map((row) => row.local_source_id)
        }),
      onResetOfflineStorageInTx: options.onResetOfflineStorageInTx
        ?? (async (database) => {
          await database.execute('DELETE FROM local_source_drafts WHERE user_id = $1 AND device_id = $2', [userId, serverDeviceId])
          await database.execute('DELETE FROM local_asset_sync_jobs WHERE user_id = $1 AND device_id = $2', [userId, serverDeviceId])
          await database.execute('DELETE FROM local_asset_files WHERE user_id = $1 AND device_id = $2', [userId, serverDeviceId])
          await database.execute('DELETE FROM local_parsed_documents WHERE user_id = $1 AND device_id = $2', [userId, serverDeviceId])
          await database.execute('DELETE FROM document_processing_jobs WHERE user_id = $1 AND device_id = $2', [userId, serverDeviceId])
        }),
    })
  }
}

const DOCUMENT_JOB_TRANSITIONS: Record<DocumentJobPhase, readonly DocumentJobPhase[]> = {
  QUEUED: ['DOWNLOADING_SOURCE', 'EXTRACTING', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  DOWNLOADING_SOURCE: ['EXTRACTING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  EXTRACTING: ['OCR_RUNNING', 'QUEUED', 'PACKAGING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  OCR_RUNNING: ['QUEUED', 'PACKAGING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  PACKAGING: ['UPLOADING', 'PAUSED_NETWORK', 'FAILED_LOCAL'],
  UPLOADING: ['SERVER_VALIDATING', 'QUEUED', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  SERVER_VALIDATING: ['SERVER_INDEXING', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  SERVER_INDEXING: ['READY', 'UPLOADING', 'PAUSED_NETWORK', 'FAILED_SERVER', 'FAILED_LOCAL'],
  READY: [],
  FAILED_LOCAL: ['QUEUED'],
  FAILED_SERVER: ['QUEUED'],
  PAUSED_NETWORK: ['QUEUED', 'DOWNLOADING_SOURCE', 'UPLOADING', 'FAILED_LOCAL'],
}

interface DocumentJobRepositoryOptions {
  sql: LocalSqlDatabase
  schemaReady?: Promise<void>
  now?: () => string
}

export class DocumentProcessingJobRepository {
  readonly userId: string
  readonly serverDeviceId: string

  private readonly sql: LocalSqlDatabase
  private readonly schemaReady?: Promise<void>
  private readonly now: () => string
  private sqlReady: Promise<void> | null = null

  constructor(userId: string, serverDeviceId: string, options: DocumentJobRepositoryOptions) {
    if (!userId.trim()) throw new Error('DocumentProcessingJobRepository requires a userId')
    if (!serverDeviceId.trim()) throw new Error('DocumentProcessingJobRepository requires a serverDeviceId')
    if (!options?.sql) throw new Error('DocumentProcessingJobRepository requires sql')
    this.userId = userId
    this.serverDeviceId = serverDeviceId
    this.sql = options.sql
    this.schemaReady = options.schemaReady
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private async ensureSql(): Promise<void> {
    if (!this.sqlReady) this.sqlReady = this.schemaReady ?? createVersionedLocalSchema(this.sql)
    await this.sqlReady
  }

  async create(input: CreateDocumentProcessingJobInput): Promise<DocumentProcessingJob> {
    if (!input.jobId.trim() || !input.sourceId.trim() || !input.ingestionRevision.trim()) {
      throw new Error('DOCUMENT_JOB_INPUT_INVALID')
    }
    const createdAt = this.now()
    const job: DocumentProcessingJob = {
      jobId: input.jobId,
      userId: this.userId,
      serverDeviceId: this.serverDeviceId,
      sourceId: input.sourceId,
      ingestionRevision: input.ingestionRevision,
      phase: 'QUEUED',
      attempt: 0,
      checkpoint: { pageNumber: 0, blockOrdinal: 0 },
      payloadCacheId: null,
      payloadReceipt: null,
      errorCode: null,
      errorDetail: null,
      createdAt,
      updatedAt: createdAt,
    }
    await this.ensureSql()
    const duplicate = await this.sql.select<{ job_id: string }>(
      `SELECT job_id FROM document_processing_jobs
       WHERE user_id = $1 AND device_id = $2 AND source_id = $3 AND ingestion_revision = $4`,
      [this.userId, this.serverDeviceId, input.sourceId, input.ingestionRevision],
    )
    if (duplicate[0]) throw new Error('DOCUMENT_JOB_DUPLICATE_REVISION')
    await this.sql.execute(
      `INSERT INTO document_processing_jobs
        (job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
        checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
         error_code, error_detail, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [job.jobId, job.userId, job.serverDeviceId, job.sourceId, job.ingestionRevision, job.phase, job.attempt,
        job.checkpoint.pageNumber, job.checkpoint.blockOrdinal, null, null, null, null, null, job.createdAt, job.updatedAt],
    )
    return job
  }

  async get(jobId: string): Promise<DocumentProcessingJob | null> {
    await this.ensureSql()
    const rows = await this.sql.select<DocumentProcessingJobRow>(
      `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
              checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
              error_code, error_detail, created_at, updated_at
       FROM document_processing_jobs WHERE job_id = $1 AND user_id = $2 AND device_id = $3`,
      [jobId, this.userId, this.serverDeviceId],
    )
    return rows[0] ? documentProcessingJobFromRow(rows[0]) : null
  }

  async list(): Promise<DocumentProcessingJob[]> {
    await this.ensureSql()
    const rows = await this.sql.select<DocumentProcessingJobRow>(
      `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
              checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
              error_code, error_detail, created_at, updated_at
       FROM document_processing_jobs WHERE user_id = $1 AND device_id = $2 ORDER BY updated_at ASC, job_id ASC`,
      [this.userId, this.serverDeviceId],
    )
    return rows.map(documentProcessingJobFromRow)
  }

  async removeBySource(sourceId: string): Promise<DocumentProcessingJob[]> {
    if (!sourceId.trim()) throw new Error('DOCUMENT_JOB_SOURCE_INVALID')
    await this.ensureSql()
    const rows = await this.sql.select<DocumentProcessingJobRow>(
      `SELECT job_id, user_id, device_id, source_id, ingestion_revision, phase, attempt,
              checkpoint_page, checkpoint_ordinal, checkpoint_json, payload_cache_id, payload_receipt_json,
              error_code, error_detail, created_at, updated_at
       FROM document_processing_jobs
       WHERE user_id = $1 AND device_id = $2 AND source_id = $3
       ORDER BY updated_at ASC, job_id ASC`,
      [this.userId, this.serverDeviceId, sourceId],
    )
    if (!rows.length) return []
    await this.sql.execute(
      `DELETE FROM document_processing_jobs
       WHERE user_id = $1 AND device_id = $2 AND source_id = $3`,
      [this.userId, this.serverDeviceId, sourceId],
    )
    return rows.map(documentProcessingJobFromRow)
  }

  async remove(jobId: string): Promise<DocumentProcessingJob | null> {
    const current = await this.get(jobId)
    if (!current) return null
    await this.ensureSql()
    await this.sql.execute(
      `DELETE FROM document_processing_jobs WHERE job_id = $1 AND user_id = $2 AND device_id = $3`,
      [jobId, this.userId, this.serverDeviceId],
    )
    return current
  }

  async transition(jobId: string, phase: DocumentJobPhase, options: DocumentJobTransitionOptions = {}): Promise<DocumentProcessingJob> {
    if (!DOCUMENT_JOB_PHASES.includes(phase)) throw new Error('DOCUMENT_JOB_PHASE_INVALID')
    const current = await this.get(jobId)
    if (!current) throw new Error('DOCUMENT_JOB_NOT_FOUND')
    if (current.phase !== phase && !DOCUMENT_JOB_TRANSITIONS[current.phase].includes(phase)) {
      throw new Error('DOCUMENT_JOB_ILLEGAL_TRANSITION')
    }
    const checkpoint = options.checkpoint ?? current.checkpoint
    const updatedAt = this.now()
    const next: DocumentProcessingJob = {
      ...current,
      phase,
      attempt: options.attempt ?? current.attempt,
      checkpoint,
      payloadCacheId: options.payloadCacheId === undefined ? current.payloadCacheId : options.payloadCacheId,
      payloadReceipt: options.payloadReceipt === undefined
        ? current.payloadReceipt
        : (options.payloadReceipt ? sanitizeDocumentCacheReceipt(options.payloadReceipt) : null),
      errorCode: options.errorCode === undefined ? current.errorCode : options.errorCode,
      errorDetail: options.errorDetail === undefined ? current.errorDetail : options.errorDetail,
      updatedAt,
    }
    await this.ensureSql()
    await this.sql.execute(
      `UPDATE document_processing_jobs
       SET phase = $1, attempt = $2, checkpoint_page = $3, checkpoint_ordinal = $4,
           checkpoint_json = $5, payload_cache_id = $6, payload_receipt_json = $7, error_code = $8,
           error_detail = $9, updated_at = $10
       WHERE job_id = $11 AND user_id = $12 AND device_id = $13 AND phase = $14`,
      [next.phase, next.attempt, checkpoint.pageNumber, checkpoint.blockOrdinal,
         (checkpoint.parserState || checkpoint.diagnostic) ? JSON.stringify(checkpoint) : null, next.payloadCacheId,
        next.payloadReceipt ? JSON.stringify(next.payloadReceipt) : null,
        next.errorCode, next.errorDetail, next.updatedAt, jobId, this.userId, this.serverDeviceId, current.phase],
    )
    const persisted = await this.get(jobId)
    if (!persisted || persisted.phase !== phase) throw new Error('DOCUMENT_JOB_CONFLICT')
    return persisted
  }
}

export function createLocalRepository(
  userId: string,
  serverDeviceId: string,
  options: LocalRepositoryOptions,
): LocalRepository {
  return new LocalRepository(userId, serverDeviceId, options)
}
