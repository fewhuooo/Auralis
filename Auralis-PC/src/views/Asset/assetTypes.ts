import type { useNoteStore } from '@/store/useNoteStore'
import type { useSourceStore } from '@/store/useSourceStore'
import type { useSubjectStore } from '@/store/useSubjectStore'

export type SourceFileModel = ReturnType<typeof useSourceStore>['sources'][number]
export type SubjectModel = ReturnType<typeof useSubjectStore>['subjects'][number]
export type NoteItemModel = ReturnType<typeof useNoteStore>['notes'][number]

export type ExplorerItem =
  | {
      kind: 'file'
      key: string
      id: string
      subjectId: string
      title: string
      updatedAt?: string
      createdAt?: string
      byteSize: number
      file: SourceFileModel
    }
  | {
      kind: 'note'
      key: string
      id: string
      subjectId: string
      title: string
      updatedAt?: string
      createdAt?: string
      byteSize: number
      note: NoteItemModel
    }

export type NavState =
  | { kind: 'all' }
  | { kind: 'subject'; subjectId: string }

export type SortField = 'updated' | 'name' | 'size'

export type ContextMenuState =
  | { kind: 'file'; x: number; y: number; file: SourceFileModel }
  | { kind: 'note'; x: number; y: number; note: NoteItemModel }
  | { kind: 'batch'; x: number; y: number; items: ExplorerItem[] }
  | { kind: 'folder'; x: number; y: number; subject: SubjectModel }

export type PreviewTarget =
  | { kind: 'file'; id: string }
  | { kind: 'note'; id: string }

export type RenameTarget = {
  kind: 'file' | 'note'
  id: string
}

export type IconTone = 'pdf' | 'ppt' | 'doc' | 'md' | 'other'

export interface RegisterSubmitPayload {
  file: File
  name: string
  subjectId: string
}

export interface SubjectSortStats {
  fileCount: number
  noteCount: number
  totalCount: number
  totalSizeBytes: number
  latestUpdatedMs: number
}
