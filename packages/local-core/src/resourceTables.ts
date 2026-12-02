import {
  STRUCTURED_RESOURCE_TYPES,
  type LocalEntity,
  type LocalSqlDatabase,
  type LocalSyncStatus,
  type StructuredResourceType,
} from './types.ts'
import { computeKnowledgeBlockContentHashSync, normalizeIsoTimestamp } from './contentHash.ts'

interface TableDescriptor {
  resourceType: StructuredResourceType
  tableName: string
  pkColumn: string
  columns: readonly string[]
  extractValues: (payload: Record<string, unknown>) => unknown[]
}

interface RawStructuredRow {
  user_id: string
  resource_id: string
  version: number
  deleted_at: string | null
  sync_status: LocalSyncStatus
  payload: string
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function nullableInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  return Number.isSafeInteger(numeric) ? numeric : null
}

function timestampOrNull(value: unknown): string | null {
  return typeof value === 'string' ? normalizeIsoTimestamp(value) : null
}

const TABLE_DESCRIPTORS: Record<StructuredResourceType, TableDescriptor> = {
  SUBJECT: {
    resourceType: 'SUBJECT',
    tableName: 'subjects',
    pkColumn: 'subject_id',
    columns: ['name', 'description', 'icon_key', 'sort_key', 'created_at', 'updated_at'],
    extractValues: (payload) => [
      stringOrEmpty(payload.name),
      nullableString(payload.description),
      nonEmptyString(payload.iconKey),
      nonEmptyString(payload.sortKey),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  SOURCE: {
    resourceType: 'SOURCE',
    tableName: 'sources',
    pkColumn: 'source_id',
    columns: [
      'subject_id', 'type', 'title', 'asset_id', 'local_asset_id',
      'server_source_id', 'local_source_id', 'ingestion_status',
      'ingestion_revision', 'parsed_cache_status', 'created_at', 'updated_at',
    ],
    extractValues: (payload) => [
      nonEmptyString(payload.subjectId),
      nonEmptyString(payload.type),
      stringOrEmpty(payload.title ?? payload.originalName ?? payload.name),
      nonEmptyString(payload.assetId),
      nonEmptyString(payload.localAssetId),
      nonEmptyString(payload.serverSourceId),
      nonEmptyString(payload.localSourceId),
      nonEmptyString(payload.ingestionStatus),
      nonEmptyString(payload.ingestionRevision),
      nonEmptyString(payload.parsedCacheStatus),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  KNOWLEDGE_BLOCK: {
    resourceType: 'KNOWLEDGE_BLOCK',
    tableName: 'knowledge_blocks',
    pkColumn: 'knowledge_block_id',
    columns: [
      'subject_id', 'source_id', 'title', 'content', 'color_override',
      'content_hash', 'created_at', 'updated_at',
    ],
    extractValues: (payload) => [
      nonEmptyString(payload.subjectId),
      nonEmptyString(payload.sourceId),
      stringOrEmpty(payload.title),
      nullableString(payload.content),
      nullableString(payload.colorOverride),
      computeKnowledgeBlockContentHashSync(payload),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  TASK: {
    resourceType: 'TASK',
    tableName: 'tasks',
    pkColumn: 'task_id',
    columns: [
      'subject_id', 'title', 'description', 'status', 'scheduled_at', 'due_at',
      'duration_minutes', 'location', 'completed_at', 'sort_key', 'created_at', 'updated_at',
    ],
    extractValues: (payload) => [
      nonEmptyString(payload.subjectId),
      stringOrEmpty(payload.title),
      nullableString(payload.description),
      nonEmptyString(payload.status),
      timestampOrNull(payload.scheduledAt),
      timestampOrNull(payload.dueAt ?? payload.deadline),
      nullableInteger(payload.durationMinutes),
      nullableString(payload.location),
      timestampOrNull(payload.completedAt),
      nonEmptyString(payload.sortKey),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  NOTE: {
    resourceType: 'NOTE',
    tableName: 'notes',
    pkColumn: 'note_id',
    columns: [
      'subject_id', 'source_id', 'note_kind', 'source_ingestion_revision',
      'title', 'content_markdown', 'created_at', 'updated_at',
    ],
    extractValues: (payload) => [
      nonEmptyString(payload.subjectId),
      nonEmptyString(payload.sourceId),
      nonEmptyString(payload.noteKind),
      nonEmptyString(payload.sourceIngestionRevision),
      stringOrEmpty(payload.title),
      nullableString(payload.contentMarkdown ?? payload.content),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  RELATION: {
    resourceType: 'RELATION',
    tableName: 'relations',
    pkColumn: 'relation_id',
    columns: [
      'source_type', 'source_id', 'target_type', 'target_id',
      'relation_type', 'label', 'created_at', 'updated_at',
    ],
    extractValues: (payload) => [
      nonEmptyString(payload.sourceType),
      nonEmptyString(payload.sourceId),
      nonEmptyString(payload.targetType),
      nonEmptyString(payload.targetId),
      nonEmptyString(payload.relationType ?? payload.type),
      nullableString(payload.label),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
  ASSET: {
    resourceType: 'ASSET',
    tableName: 'assets',
    pkColumn: 'asset_id',
    columns: ['original_name', 'mime_type', 'size_bytes', 'sha256', 'status', 'created_at', 'updated_at'],
    extractValues: (payload) => [
      nonEmptyString(payload.originalName ?? payload.name),
      nonEmptyString(payload.mimeType),
      nullableInteger(payload.sizeBytes),
      nonEmptyString(payload.sha256),
      nonEmptyString(payload.status),
      timestampOrNull(payload.createdAt),
      timestampOrNull(payload.updatedAt),
    ],
  },
}

const ORDERED_DESCRIPTOR_LIST = [...STRUCTURED_RESOURCE_TYPES]
  .sort()
  .map((type) => TABLE_DESCRIPTORS[type])

export function isStructuredResourceType(resourceType: string): resourceType is StructuredResourceType {
  return STRUCTURED_RESOURCE_TYPES.includes(resourceType as StructuredResourceType)
}

export function getStructuredTableMeta(resourceType: string): TableDescriptor {
  if (!isStructuredResourceType(resourceType)) {
    throw new Error(`Unsupported structured resource type: ${resourceType}`)
  }
  return TABLE_DESCRIPTORS[resourceType]
}

function parseEntityPayload<T>(payload: string): T {
  try {
    return JSON.parse(payload) as T
  } catch (error) {
    throw new Error(`Invalid local payload: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function entityFromRow<T>(resourceType: StructuredResourceType, row: RawStructuredRow): LocalEntity<T> {
  return {
    id: row.resource_id,
    resourceType,
    userId: row.user_id,
    version: Number(row.version ?? 0),
    deletedAt: row.deleted_at ?? null,
    syncStatus: row.sync_status,
    value: parseEntityPayload<T>(row.payload),
  }
}

export async function readStructuredResourceRaw<T>(
  db: LocalSqlDatabase,
  userId: string,
  resourceType: string,
  resourceId: string,
): Promise<{ entity: LocalEntity<T>; payload: string } | null> {
  const meta = getStructuredTableMeta(resourceType)
  const rows = await db.select<RawStructuredRow>(
    `SELECT user_id, ${meta.pkColumn} AS resource_id, version, deleted_at, sync_status, payload
     FROM ${meta.tableName}
     WHERE user_id = $1 AND ${meta.pkColumn} = $2`,
    [userId, resourceId],
  )
  return rows[0] ? { entity: entityFromRow<T>(meta.resourceType, rows[0]), payload: rows[0].payload } : null
}

export async function readStructuredResource<T>(
  db: LocalSqlDatabase,
  userId: string,
  resourceType: string,
  resourceId: string,
): Promise<LocalEntity<T> | null> {
  const result = await readStructuredResourceRaw<T>(db, userId, resourceType, resourceId)
  return result?.entity ?? null
}

export async function listStructuredResources<T>(
  db: LocalSqlDatabase,
  userId: string,
  resourceType?: string,
  includeDeleted = true,
): Promise<LocalEntity<T>[]> {
  if (resourceType) {
    const meta = getStructuredTableMeta(resourceType)
    const whereDeleted = includeDeleted ? '' : ' AND deleted_at IS NULL'
    const rows = await db.select<RawStructuredRow>(
      `SELECT user_id, ${meta.pkColumn} AS resource_id, version, deleted_at, sync_status, payload
       FROM ${meta.tableName}
       WHERE user_id = $1${whereDeleted}
       ORDER BY ${meta.pkColumn} ASC`,
      [userId],
    )
    return rows.map((row) => entityFromRow<T>(meta.resourceType, row))
  }

  const results: LocalEntity<T>[] = []
  const whereDeleted = includeDeleted ? '' : ' AND deleted_at IS NULL'
  for (const meta of ORDERED_DESCRIPTOR_LIST) {
    const rows = await db.select<RawStructuredRow>(
      `SELECT user_id, ${meta.pkColumn} AS resource_id, version, deleted_at, sync_status, payload
       FROM ${meta.tableName}
       WHERE user_id = $1${whereDeleted}
       ORDER BY ${meta.pkColumn} ASC`,
      [userId],
    )
    for (const row of rows) {
      results.push(entityFromRow<T>(meta.resourceType, row))
    }
  }
  return results
}

export async function upsertStructuredResource(
  db: LocalSqlDatabase,
  userId: string,
  resourceType: string,
  resourceId: string,
  value: unknown,
  options: { version: number; deletedAt: string | null; syncStatus: LocalSyncStatus },
): Promise<void> {
  const meta = getStructuredTableMeta(resourceType)
  const payloadObject = asObject(value)
  const serializedPayload = JSON.stringify(value)
  const allColumns = [
    'user_id',
    meta.pkColumn,
    ...meta.columns,
    'version',
    'deleted_at',
    'sync_status',
    'payload',
  ]
  const values = [
    userId,
    resourceId,
    ...meta.extractValues(payloadObject),
    options.version,
    options.deletedAt,
    options.syncStatus,
    serializedPayload,
  ]
  const placeholders = allColumns.map((_, index) => `$${index + 1}`).join(', ')
  const updateAssignments = allColumns
    .slice(2)
    .map((column) => `${column} = excluded.${column}`)
    .join(', ')

  await db.execute(
    `INSERT INTO ${meta.tableName} (${allColumns.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT(user_id, ${meta.pkColumn}) DO UPDATE SET ${updateAssignments}`,
    values,
  )
}

export async function updateStructuredResourceStatus(
  db: LocalSqlDatabase,
  userId: string,
  resourceType: string,
  resourceId: string,
  syncStatus: LocalSyncStatus,
): Promise<void> {
  const meta = getStructuredTableMeta(resourceType)
  await db.execute(
    `UPDATE ${meta.tableName}
     SET sync_status = $1
     WHERE user_id = $2 AND ${meta.pkColumn} = $3`,
    [syncStatus, userId, resourceId],
  )
}

export async function tombstoneStructuredResource(
  db: LocalSqlDatabase,
  userId: string,
  resourceType: string,
  resourceId: string,
  deletedAt: string,
  syncStatus: LocalSyncStatus,
): Promise<void> {
  const meta = getStructuredTableMeta(resourceType)
  await db.execute(
    `UPDATE ${meta.tableName}
     SET deleted_at = $1, sync_status = $2
     WHERE user_id = $3 AND ${meta.pkColumn} = $4`,
    [deletedAt, syncStatus, userId, resourceId],
  )
}

export async function clearAllStructuredResources(
  db: LocalSqlDatabase,
  userId: string,
): Promise<void> {
  for (const meta of ORDERED_DESCRIPTOR_LIST) {
    await db.execute(`DELETE FROM ${meta.tableName} WHERE user_id = $1`, [userId])
  }
}

export async function clearSyncedStructuredResources(
  db: LocalSqlDatabase,
  userId: string,
): Promise<void> {
  for (const meta of ORDERED_DESCRIPTOR_LIST) {
    if (meta.resourceType === 'ASSET') continue
    await db.execute(`DELETE FROM ${meta.tableName} WHERE user_id = $1`, [userId])
  }
}
