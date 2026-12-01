export interface SubjectView {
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

export interface SubjectCreateRequest {
  baseVersion: number
  name: string
  description?: string
  iconKey?: string
  sortKey?: string
}

export type SubjectUpdateRequest = SubjectCreateRequest

export interface SubjectVersionRequest {
  baseVersion: number
}
