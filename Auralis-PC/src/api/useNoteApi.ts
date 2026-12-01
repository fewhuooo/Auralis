import type { components } from './generated/schema.ts'

export type NoteKind = 'FILE_AI' | 'SUBJECT_AI' | 'STANDALONE'
export type NoteView = components['schemas']['NoteResponse']
export type NoteCreateRequest = components['schemas']['NoteCreateRequest']
export type NoteUpdateRequest = components['schemas']['NoteUpdateRequest']
