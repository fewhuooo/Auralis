import { LocalQueryService, type LocalSearchResourceType } from './localCore.ts'
import type { LocalSqlDatabase } from './localSchema.ts'

export const GLOBAL_SEARCH_TYPE_ORDER: readonly LocalSearchResourceType[] = [
  'SUBJECT',
  'KNOWLEDGE_BLOCK',
  'NOTE',
  'SOURCE',
  'TASK',
]

export interface GlobalSearchItem {
  resourceType: LocalSearchResourceType
  id: string
  subjectId: string | null
  subjectName: string | null
  title: string
  snippet: string | null
  updatedAt: string | null
}

export interface GlobalSearchRouteTarget {
  path: string
  query?: Record<string, string>
}

export async function searchGlobalLocal(
  userId: string,
  query: string,
  databaseOrOptions?: LocalSqlDatabase | { database?: LocalSqlDatabase; serverDeviceId?: string },
): Promise<GlobalSearchItem[]> {
  const normalized = query.trim()
  if (!userId || !normalized) return []

  const options = databaseOrOptions && typeof (databaseOrOptions as LocalSqlDatabase).select === 'function'
    ? { database: databaseOrOptions as LocalSqlDatabase }
    : (databaseOrOptions as { database?: LocalSqlDatabase; serverDeviceId?: string } | undefined)
  let db = options?.database
  if (!db) {
    if (!options?.serverDeviceId) return []
    const { getScopedSqlDatabase, localDb } = await import('./localDb.ts')
    await localDb.init()
    db = getScopedSqlDatabase(userId, options.serverDeviceId)
  }
  const queryService = new LocalQueryService(db)

  const rawItems = (await Promise.all(
    GLOBAL_SEARCH_TYPE_ORDER.map((type) =>
      queryService.searchLocal(userId, { query: normalized, types: [type], limit: 5 })),
  )).flatMap((result) => result.items)

  if (rawItems.length === 0) return []

  const needsSubjectNames = rawItems.some((item) => item.resourceType !== 'SUBJECT' && Boolean(item.subjectId))
  const subjectNameMap = needsSubjectNames ? await loadSubjectNameMap(db, userId) : new Map<string, string>()

  return rawItems.map((item) => ({
    resourceType: item.resourceType,
    id: item.id,
    subjectId: item.subjectId,
    subjectName: item.resourceType === 'SUBJECT' || !item.subjectId
      ? null
      : (subjectNameMap.get(item.subjectId) ?? null),
    title: item.title,
    snippet: item.snippet,
    updatedAt: item.updatedAt,
  }))
}

export function resolveGlobalSearchRoute(item: GlobalSearchItem): GlobalSearchRouteTarget | null {
  switch (item.resourceType) {
    case 'SUBJECT':
      return { path: `/subject/${item.id}` }
    case 'KNOWLEDGE_BLOCK':
      return { path: '/', query: { openBlock: item.id } }
    case 'NOTE':
      return item.subjectId ? { path: `/subject/${item.subjectId}`, query: { noteId: item.id } } : null
    case 'SOURCE':
      return item.subjectId ? { path: `/subject/${item.subjectId}`, query: { sourceId: item.id } } : null
    case 'TASK':
      return { path: '/timeline', query: { taskId: item.id } }
  }
}

async function loadSubjectNameMap(db: LocalSqlDatabase, userId: string): Promise<Map<string, string>> {
  const rows = await db.select<{ subject_id: string; name: string }>(
    `SELECT subject_id, name
     FROM subjects
     WHERE user_id = $1 AND deleted_at IS NULL`,
    [userId],
  )
  return new Map(rows.map((row) => [row.subject_id, row.name]))
}
