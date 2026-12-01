export type NoteKind = 'FILE_AI' | 'SUBJECT_AI' | 'STANDALONE'

export interface NoteView {
  id?: string
  subjectId?: string
  sourceId?: string
  noteKind?: NoteKind
  title?: string
  contentMarkdown?: string
  sourceIngestionRevision?: string
  version?: number
  createdAt?: string
  updatedAt?: string
  deletedAt?: string | null
}

export interface NoteCreateRequest {
  baseVersion: number
  subjectId: string
  sourceId?: string
  noteKind: NoteKind
  title: string
  contentMarkdown: string
  sourceIngestionRevision?: string
}

export type NoteUpdateRequest = NoteCreateRequest
