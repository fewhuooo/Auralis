import { locale, t, type Message } from '@/i18n'
import { getFileExtension } from '@/utils/filePreview'
import type {
  ExplorerItem,
  IconTone,
  NavState,
  NoteItemModel,
  SortField,
  SourceFileModel,
  SubjectModel,
  SubjectSortStats,
} from './assetTypes'

export const SORT_OPTIONS: Array<{ field: SortField; label: Message }> = [
  { field: 'updated', label: { 'zh-CN': '最近修改', en: 'Last modified', ja: '更新日時' } },
  { field: 'name', label: { 'zh-CN': '名称', en: 'Name', ja: '名前' } },
  { field: 'size', label: { 'zh-CN': '文件大小', en: 'File size', ja: 'サイズ' } },
]

export const NOTE_TYPE_KEYWORDS = new Set(['md', '.md', 'markdown', '笔记', 'md笔记', 'note', 'notes', 'ノート'])

export function resolveIconTone(file: SourceFileModel): IconTone {
  const ext = resolveSourceExtension(file)
  if (ext === 'pdf') return 'pdf'
  if (ext === 'ppt' || ext === 'pptx') return 'ppt'
  if (ext === 'doc' || ext === 'docx') return 'doc'
  if (ext === 'md' || ext === 'txt' || ext === 'csv' || ext === 'json' || ext === 'xml') return 'md'
  return 'other'
}

export function formatExtBadge(file: SourceFileModel): string {
  const ext = resolveSourceExtension(file)
  if (!ext) return 'FILE'
  if (ext === 'docx') return 'DOCX'
  if (ext === 'pptx') return 'PPTX'
  return ext.slice(0, 4).toUpperCase()
}

export function resolveSourceExtension(file: SourceFileModel): string {
  const fromName = getFileExtension(file.name)
  if (fromName) return fromName
  return file.fileType.trim().toLowerCase()
}

export function compareSubjects(
  a: SubjectModel,
  b: SubjectModel,
  field: SortField,
  ascending: boolean,
  statsMap: Map<string, SubjectSortStats>,
): number {
  if (field === 'name') {
    const cmp = a.name.localeCompare(b.name, locale.value)
    return ascending ? cmp : -cmp
  }
  const statsA = statsMap.get(a.id)
  const statsB = statsMap.get(b.id)
  if (field === 'size') {
    const sizeDiff = (statsA?.totalSizeBytes ?? 0) - (statsB?.totalSizeBytes ?? 0)
    if (sizeDiff !== 0) return ascending ? sizeDiff : -sizeDiff
  } else {
    const updatedDiff = (statsA?.latestUpdatedMs ?? 0) - (statsB?.latestUpdatedMs ?? 0)
    if (updatedDiff !== 0) return ascending ? updatedDiff : -updatedDiff
  }
  const countDiff = (statsA?.totalCount ?? 0) - (statsB?.totalCount ?? 0)
  if (countDiff !== 0) return ascending ? countDiff : -countDiff
  return a.name.localeCompare(b.name, locale.value)
}

export function wrapFileItem(file: SourceFileModel): ExplorerItem {
  return {
    kind: 'file',
    key: `file:${file.id}`,
    id: file.id,
    subjectId: file.subjectId,
    title: file.name,
    updatedAt: file.updatedAt,
    createdAt: file.createdAt,
    byteSize: file.fileSize ?? 0,
    file,
  }
}

export function wrapNoteItem(note: NoteItemModel): ExplorerItem {
  return {
    kind: 'note',
    key: `note:${note.id}`,
    id: note.id,
    subjectId: note.subjectId,
    title: note.title,
    updatedAt: note.updatedAt,
    createdAt: note.createdAt,
    byteSize: estimateMarkdownBytes(note.contentMarkdown),
    note,
  }
}

export function estimateMarkdownBytes(markdown: string | undefined): number {
  return new TextEncoder().encode(markdown || '').length
}

export function formatNoteKindLabel(note: NoteItemModel): string {
  if (note.noteKind === 'SUBJECT_AI') return t({ 'zh-CN': '学科总览', en: 'Subject overview', ja: '科目サマリー' })
  if (note.noteKind === 'FILE_AI') return t({ 'zh-CN': '文档笔记', en: 'File note', ja: '資料ノート' })
  return t({ 'zh-CN': 'MD 笔记', en: 'MD note', ja: 'MD ノート' })
}

export function formatFolderMetaFromStats(
  subjectId: string,
  statsMap: Map<string, SubjectSortStats>,
): string {
  const stats = statsMap.get(subjectId)
  if (!stats || stats.totalCount === 0) return t({ 'zh-CN': '0 项', en: '0 items', ja: '0 件' })
  if (stats.fileCount > 0 && stats.noteCount > 0) {
    return t(
      { 'zh-CN': '{files} 个文件 · {notes} 篇笔记', en: '{files} files · {notes} notes', ja: '{files} ファイル · {notes} ノート' },
      { files: stats.fileCount, notes: stats.noteCount },
    )
  }
  if (stats.noteCount > 0) {
    return t({ 'zh-CN': '{notes} 篇笔记', en: '{notes} notes', ja: '{notes} ノート' }, { notes: stats.noteCount })
  }
  return t({ 'zh-CN': '{files} 个文件', en: '{files} files', ja: '{files} ファイル' }, { files: stats.fileCount })
}

export function compareExplorerItems(a: ExplorerItem, b: ExplorerItem, field: SortField, ascending: boolean): number {
  if (field === 'name') {
    const result = a.title.localeCompare(b.title, locale.value)
    return ascending ? result : -result
  }
  if (field === 'size') {
    const result = a.byteSize - b.byteSize
    return ascending ? result : -result
  }
  const timeA = Date.parse(a.updatedAt || a.createdAt || '') || 0
  const timeB = Date.parse(b.updatedAt || b.createdAt || '') || 0
  const result = timeA - timeB
  return ascending ? result : -result
}

export function formatExplorerItemMetaForNav(
  item: ExplorerItem,
  nav: NavState,
  subjectMap: Map<string, SubjectModel>,
): string {
  const sizeOrDate = item.byteSize > 0 ? formatByteSize(item.byteSize) : formatShortDate(item.updatedAt)
  if (nav.kind === 'all') {
    const subjectName = subjectMap.get(item.subjectId)?.name
    if (subjectName) {
      return item.kind === 'note'
        ? `${subjectName} · ${formatNoteKindLabel(item.note)}`
        : `${subjectName} · ${sizeOrDate}`
    }
  }
  if (item.kind === 'note') {
    return `${formatNoteKindLabel(item.note)} · ${sizeOrDate}`
  }
  return `${formatExtBadge(item.file)} · ${sizeOrDate}`
}

export function buildNoteExportFilename(note: NoteItemModel): string {
  const sanitized = (note.title.trim() || t({ 'zh-CN': '未命名笔记', en: 'Untitled note', ja: '無題のノート' })).replace(/[\\/:*?"<>|]/g, '_')
  return /\.md$/i.test(sanitized) ? sanitized : `${sanitized}.md`
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

export function formatShortDate(iso: string | undefined): string {
  const justNow = t({ 'zh-CN': '刚刚', en: 'Just now', ja: 'たった今' })
  if (!iso) return justNow
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return justNow
  return `${date.getMonth() + 1}/${date.getDate()}`
}

export function buildDownloadFilename(source: SourceFileModel, resolvedFilename: string): string {
  const rawName = (source.name.trim() || resolvedFilename || 'document').replace(/[\\/:*?"<>|]/g, '_')
  if (getFileExtension(rawName)) return rawName
  const fallbackExt = (getFileExtension(resolvedFilename) || source.fileType.trim().toLowerCase()).replace(/[^a-z0-9]/g, '')
  return fallbackExt ? `${rawName}.${fallbackExt}` : rawName
}

export function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return fallback
}
