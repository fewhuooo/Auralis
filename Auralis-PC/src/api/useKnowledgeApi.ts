import request from './request.ts'
import type { components } from './generated/schema.ts'

type GeneratedResponse = components['schemas']['KnowledgeBlockResponse']

export type KnowledgeBlockView = Pick<
  GeneratedResponse,
  'id' | 'subjectId' | 'title' | 'version' | 'createdAt' | 'updatedAt' | 'deletedAt'
> & {
  sourceId?: string
  content?: string
  colorOverride?: string
}

export interface KnowledgeBlockCreateRequest {
  baseVersion: number
  subjectId: string
  sourceId?: string
  title: string
  content: string
  colorOverride?: string
}

export type KnowledgeBlockUpdateRequest = KnowledgeBlockCreateRequest

export interface KnowledgeBlockVersionRequest {
  baseVersion: number
}

export const useKnowledgeApi = {
  get(id: string): Promise<KnowledgeBlockView> {
    return request.get(`/api/knowledge-blocks/${encodeURIComponent(id)}`) as unknown as Promise<KnowledgeBlockView>
  },
}
