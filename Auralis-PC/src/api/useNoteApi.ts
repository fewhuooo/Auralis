import request from './request.ts'
import type { components } from './generated/schema.ts'

export type NoteKind = 'FILE_AI' | 'SUBJECT_AI' | 'STANDALONE'
export type NoteView = components['schemas']['NoteResponse']
export type NoteListResponse = components['schemas']['NoteListResponse']
export type NoteCreateRequest = components['schemas']['NoteCreateRequest']
export type NoteUpdateRequest = components['schemas']['NoteUpdateRequest']
export type NoteVersionRequest = components['schemas']['NoteVersionRequest']

export interface NoteQuery {
  subjectId?: string
  cursor?: string
  limit?: number
}

/** REST client for Markdown notes synced via `/api/notes`. */
export const useNoteApi = {
  list(params?: NoteQuery): Promise<NoteListResponse> {
    return request.get('/api/notes', { params }) as unknown as Promise<NoteListResponse>
  },
  get(id: string): Promise<NoteView> {
    return request.get(`/api/notes/${encodeURIComponent(id)}`) as unknown as Promise<NoteView>
  },
  create(data: NoteCreateRequest): Promise<NoteView> {
    return request.post('/api/notes', data) as unknown as Promise<NoteView>
  },
  update(id: string, data: NoteUpdateRequest): Promise<NoteView> {
    return request.put(`/api/notes/${encodeURIComponent(id)}`, data) as unknown as Promise<NoteView>
  },
  delete(id: string, data: NoteVersionRequest): Promise<void> {
    return request.delete(`/api/notes/${encodeURIComponent(id)}`, { data }) as unknown as Promise<void>
  },
  restore(id: string, data: NoteVersionRequest): Promise<NoteView> {
    return request.post(`/api/notes/${encodeURIComponent(id)}/restore`, data) as unknown as Promise<NoteView>
  },
}
