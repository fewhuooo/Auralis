export type ResourceMutationType = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE'

export interface SubjectModel {
  id: string
  name: string
  description: string
  icon: string
  iconKey: string
  sortKey?: string
  version: number
  createdAt?: string
  updatedAt?: string
  deletedAt: string | null
  blockCount?: number
  fileCount?: number
  taskCount?: number
  noteCount?: number
}

export interface SourceFileModel {
  id: string
  subjectId: string
  type?: 'FILE' | 'TEXT' | 'URL'
  name: string
  filePath: string
  fileType: string
  fileSize: number
  assetId?: string
  originUrl?: string
  rawText?: string
  outline?: string
  ingestionStatus?: 'AWAITING_CLIENT' | 'VALIDATING' | 'PENDING' | 'PARSING' | 'INDEXING' | 'READY' | 'FAILED'
  ingestionRevision?: string
  safeErrorCode?: string
  safeErrorDetail?: string
  version: number
  createdAt?: string
  updatedAt?: string
  deletedAt: string | null
  serverSourceId?: string
  localSourceId?: string
}

export interface KnowledgeBlockModel {
  id: string
  subject: string
  subjectId: string
  title: string
  content: string
  time: string
  source: string
  version: number
  createdAt?: string
  updatedAt?: string
  deletedAt: string | null
  sourceFileId?: string
  difficulty?: 'easy' | 'medium' | 'hard'
  reviewAt?: string
}

export interface AssetModel {
  id: string
  name: string
  sizeBytes: number
  mimeType: string
  sha256?: string
  status: 'UPLOADING' | 'READY' | 'FAILED' | 'ORPHANED'
  completedAt?: string
  createdAt?: string
  updatedAt?: string
}

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED'

export function isCanonicalTaskStatus(value: unknown): value is TaskStatus {
  return value === 'TODO' || value === 'IN_PROGRESS' || value === 'DONE' || value === 'CANCELLED'
}

export interface TaskModel {
  id: string
  subjectId: string
  title: string
  description: string
  status: TaskStatus
  scheduledAt?: string
  dueAt?: string
  durationMinutes: number
  location?: string
  sortKey?: string
  version: number
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  deletedAt: string | null
}

export type NoteKind = 'FILE_AI' | 'SUBJECT_AI' | 'STANDALONE'

export function isCanonicalNoteKind(value: unknown): value is NoteKind {
  return value === 'FILE_AI' || value === 'SUBJECT_AI' || value === 'STANDALONE'
}

export interface NoteModel {
  id: string
  subjectId: string
  sourceId?: string
  noteKind: NoteKind
  title: string
  contentMarkdown: string
  sourceIngestionRevision?: string
  version: number
  createdAt?: string
  updatedAt?: string
  deletedAt: string | null
}

export interface ReviewStateModel {
  id?: string
  knowledgeBlockId: string
  state?: 'NEW' | 'LEARNING' | 'REVIEW' | 'ARCHIVED'
  dueAt?: string | null
  difficulty?: number
  stability?: number
  lastReviewedAt?: string | null
  reps: number
  lapses: number
  lastEventId?: string | null
  contentHash?: string
  syncSeq?: number
  version: number
  createdAt?: string
  updatedAt?: string
}

export interface StatsOverviewModel {
  activeKnowledgeBlocks: number
  activeTasks: number
  dueReviews: number
  completedReviewEvents: number
  activeSources: number
}

export interface SubjectDtoLike {
  id?: string
  name?: string
  description?: string
  iconKey?: string
  sortKey?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  deletedAt?: string | null
}

export interface SourceDtoLike {
  id?: string
  subjectId?: string
  type?: 'FILE' | 'TEXT' | 'URL'
  title?: string
  assetId?: string
  assetSizeBytes?: number | null
  originUrl?: string
  rawText?: string
  outline?: string
  ingestionStatus?: SourceFileModel['ingestionStatus']
  ingestionRevision?: string
  safeErrorCode?: string
  safeErrorDetail?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  deletedAt?: string | null
  serverSourceId?: string
  localSourceId?: string
}

export interface KnowledgeBlockDtoLike {
  id?: string
  subjectId?: string
  sourceId?: string
  title?: string
  content?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  deletedAt?: string | null
}

export interface AssetDtoLike {
  id?: string
  originalName?: string
  sizeBytes?: number
  mimeType?: string
  sha256?: string
  uploadStatus?: AssetModel['status']
  completedAt?: string
  createdAt?: string
  updatedAt?: string
}

export interface TaskDtoLike {
  id?: string
  subjectId?: string | null
  title?: string
  description?: string
  status?: TaskStatus
  scheduledAt?: string
  dueAt?: string
  durationMinutes?: number | null
  location?: string | null
  sortKey?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  deletedAt?: string | null
}

export interface NoteDtoLike {
  id?: string
  subjectId?: string
  sourceId?: string | null
  noteKind?: NoteKind
  title?: string
  contentMarkdown?: string
  sourceIngestionRevision?: string | null
  version?: number
  createdAt?: string
  updatedAt?: string
  deletedAt?: string | null
}

export interface ReviewStateDtoLike {
  id?: string
  knowledgeBlockId?: string
  state?: 'NEW' | 'LEARNING' | 'REVIEW' | 'ARCHIVED'
  dueAt?: string | null
  difficulty?: number
  stability?: number
  lastReviewedAt?: string | null
  reps?: number
  lapses?: number
  lastEventId?: string | null
  contentHash?: string
  syncSeq?: number
  version?: number
  createdAt?: string
  updatedAt?: string
}

export interface StatsOverviewDtoLike {
  activeKnowledgeBlocks?: number
  activeTasks?: number
  dueReviews?: number
  completedReviewEvents?: number
  activeSources?: number
}

function requiredId(id: string | undefined, resource: string): string {
  if (!id) throw new Error(`${resource} DTO is missing id`)
  return id
}

export function mapSubjectView(view: SubjectDtoLike, counts: Pick<SubjectModel, 'blockCount' | 'fileCount' | 'taskCount' | 'noteCount'> = {}): SubjectModel {
  const iconKey = view.iconKey || 'book'
  return {
    id: requiredId(view.id, 'Subject'),
    name: view.name || '未命名学科',
    description: view.description || '',
    icon: iconKey,
    iconKey,
    sortKey: view.sortKey,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    deletedAt: view.deletedAt ?? null,
    ...(counts.blockCount !== undefined ? { blockCount: counts.blockCount } : {}),
    ...(counts.fileCount !== undefined ? { fileCount: counts.fileCount } : {}),
    ...(counts.taskCount !== undefined ? { taskCount: counts.taskCount } : {}),
    ...(counts.noteCount !== undefined ? { noteCount: counts.noteCount } : {}),
  }
}

function fileTypeForSource(view: SourceDtoLike): string {
  if (view.type === 'TEXT') return 'text/plain'
  if (view.type === 'URL') return 'text/html'
  return 'application/octet-stream'
}

export function mapSourceView(view: SourceDtoLike): SourceFileModel {
  const name = view.title || '未命名资料'
  const serverSourceId = view.serverSourceId
  const localSourceId = view.localSourceId
  return {
    id: requiredId(view.id, 'Source'),
    subjectId: view.subjectId || '',
    type: view.type || 'FILE',
    name,
    filePath: view.assetId || view.originUrl || '',
    fileType: fileTypeForSource(view),
    fileSize: view.assetSizeBytes ?? 0,
    assetId: view.assetId,
    originUrl: view.originUrl,
    rawText: view.rawText,
    outline: view.outline,
    ingestionStatus: view.ingestionStatus,
    ingestionRevision: view.ingestionRevision,
    safeErrorCode: view.safeErrorCode,
    safeErrorDetail: view.safeErrorDetail,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    deletedAt: view.deletedAt ?? null,
    ...(serverSourceId ? { serverSourceId } : {}),
    ...(localSourceId ? { localSourceId } : {}),
  }
}

export function isClientFileSource(view: Pick<SourceDtoLike, 'type' | 'assetId' | 'ingestionRevision'>): boolean {
  return view.type === 'FILE' && Boolean(view.assetId && view.ingestionRevision)
}

export function mapKnowledgeBlockView(view: KnowledgeBlockDtoLike, sourceTitle?: string, subjectName?: string): KnowledgeBlockModel {
  const source = sourceTitle?.trim() || (view.sourceId ? '来源资料' : '未分类材料')
  const subject = subjectName?.trim() || '未分类学科'
  return {
    id: requiredId(view.id, 'Knowledge block'),
    subject,
    subjectId: view.subjectId || '',
    title: view.title || '无标题块',
    content: view.content || '',
    time: view.updatedAt || view.createdAt || '',
    source,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    deletedAt: view.deletedAt ?? null,
    sourceFileId: view.sourceId,
  }
}

export function mapLocalKnowledgeBlockRows(
  blockRows: ReadonlyArray<{ value?: unknown }>,
  sourceRows: ReadonlyArray<{ value?: { id?: string; title?: string } | null }>,
  subjectRows: ReadonlyArray<{ value?: { id?: string; name?: string } | null }>,
  subjectId?: string,
): KnowledgeBlockModel[] {
  const sourceTitles = new Map(sourceRows.flatMap((row) => {
    const source = row.value
    return source?.id && source.title ? [[source.id, source.title] as const] : []
  }))
  const subjectNames = new Map(subjectRows.flatMap((row) => {
    const subject = row.value
    return subject?.id && subject.name ? [[subject.id, subject.name] as const] : []
  }))
  return blockRows
    .map((row) => {
      const value = row.value
      if (!value || typeof value !== 'object') return null
      const candidate = value as KnowledgeBlockDtoLike
      return typeof candidate.id === 'string' ? candidate : null
    })
    .filter((value): value is KnowledgeBlockDtoLike => value !== null && (!subjectId || value.subjectId === subjectId))
    .map((value) => mapKnowledgeBlockView(
      value,
      value.sourceId ? sourceTitles.get(value.sourceId) : undefined,
      value.subjectId ? subjectNames.get(value.subjectId) : undefined,
    ))
}

export function mapAssetView(view: AssetDtoLike): AssetModel {
  return {
    id: requiredId(view.id, 'Asset'),
    name: view.originalName || '未命名资产',
    sizeBytes: view.sizeBytes ?? 0,
    mimeType: view.mimeType || 'application/octet-stream',
    sha256: view.sha256,
    status: view.uploadStatus || 'UPLOADING',
    completedAt: view.completedAt,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

export function mapTaskView(view: TaskDtoLike): TaskModel {
  return {
    id: requiredId(view.id, 'Task'),
    subjectId: view.subjectId || '',
    title: view.title || '未命名任务',
    description: view.description || '',
    status: view.status || 'TODO',
    scheduledAt: view.scheduledAt,
    dueAt: view.dueAt,
    durationMinutes: normalizeTaskDurationMinutes(view.durationMinutes),
    location: view.location?.trim() || undefined,
    sortKey: view.sortKey,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    ...(view.completedAt !== undefined ? { completedAt: view.completedAt } : {}),
    deletedAt: view.deletedAt ?? null,
  }
}

function normalizeTaskDurationMinutes(value: number | null | undefined): number {
  if (value === null || value === undefined) return 30
  if (!Number.isInteger(value) || value < 0 || value > 2_147_483_647) return 30
  return value
}

export function mapReviewStateView(view: ReviewStateDtoLike): ReviewStateModel {
  return {
    id: view.id,
    knowledgeBlockId: view.knowledgeBlockId || '',
    state: view.state,
    dueAt: view.dueAt ?? null,
    difficulty: view.difficulty,
    stability: view.stability,
    lastReviewedAt: view.lastReviewedAt ?? null,
    reps: view.reps ?? 0,
    lapses: view.lapses ?? 0,
    lastEventId: view.lastEventId ?? null,
    contentHash: view.contentHash,
    syncSeq: view.syncSeq,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

export function mapNoteView(view: NoteDtoLike): NoteModel {
  return {
    id: requiredId(view.id, 'Note'),
    subjectId: view.subjectId || '',
    sourceId: view.sourceId || undefined,
    noteKind: isCanonicalNoteKind(view.noteKind) ? view.noteKind : 'STANDALONE',
    title: view.title?.trim() || '未命名笔记',
    contentMarkdown: typeof view.contentMarkdown === 'string' ? view.contentMarkdown : '',
    sourceIngestionRevision: view.sourceIngestionRevision || undefined,
    version: view.version ?? 0,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    deletedAt: view.deletedAt ?? null,
  }
}

/** Merges Overview AI outline and summary outputs into an initial Markdown note body without fabricating blank sections. */
export function composeInitialNoteMarkdown(input: {
  title?: string | null
  outlineMarkdown?: string | null
  summaryMarkdown?: string | null
}): string {
  const outline = input.outlineMarkdown?.trim() ?? ''
  const summary = input.summaryMarkdown?.trim() ?? ''
  if (!outline && !summary) return ''

  const sections: string[] = []
  if (outline) {
    const hasHeading = /^#{1,3}\s+/m.test(outline)
    sections.push(hasHeading ? outline : `## 结构大纲\n\n${outline}`)
  }
  if (summary) {
    const hasHeading = /^#{1,3}\s+/m.test(summary)
    sections.push(hasHeading ? summary : `## 核心总结\n\n${summary}`)
  }

  const body = sections.join('\n\n')
  const title = input.title?.trim() ?? ''
  if (!title || /^#\s+/.test(body)) return body
  return `# ${title}\n\n${body}`
}

export function mapStatsOverviewView(view: StatsOverviewDtoLike): StatsOverviewModel {
  return {
    activeKnowledgeBlocks: view.activeKnowledgeBlocks ?? 0,
    activeTasks: view.activeTasks ?? 0,
    dueReviews: view.dueReviews ?? 0,
    completedReviewEvents: view.completedReviewEvents ?? 0,
    activeSources: view.activeSources ?? 0,
  }
}

export interface OptimisticMutationInput {
  resourceType: string
  resourceId: string
  mutationType: ResourceMutationType
  baseVersion: number
  payload: Record<string, unknown>
  clientMutationId: string
}

export function createOptimisticMutation(input: OptimisticMutationInput): OptimisticMutationInput {
  return {
    ...input,
    payload: { ...input.payload },
  }
}

export function nextPageCursor(page: { hasMore?: boolean; nextCursor?: string }): string | undefined {
  return page.hasMore && page.nextCursor ? page.nextCursor : undefined
}

export function sortSources(items: SourceFileModel[]): SourceFileModel[] {
  return [...items].sort((a, b) => {
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0
    const timeDifference = (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0)
    if (timeDifference !== 0) return timeDifference
    return b.id.localeCompare(a.id)
  })
}
