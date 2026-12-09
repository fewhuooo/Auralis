import request, { buildScopedRequestConfig, type ScopedRequestOptions } from './request.ts'
import type { components } from './generated/schema.ts'

export type SourceView = components['schemas']['SourceResponse']
export type SourceType = NonNullable<SourceView['type']>

export interface SourceCreateRequest {
  baseVersion: number
  subjectId: string
  type: SourceType
  title: string
  assetId?: string
  originUrl?: string
  rawText?: string
  outline?: string
}

export type SourceUpdateRequest = SourceCreateRequest
export type SourceVersionRequest = components['schemas']['SourceVersionRequest']
export type ParsedDocumentUploadIntentRequest = components['schemas']['ParsedDocumentUploadIntentRequest']
export type ParsedDocumentUploadIntentResponse = components['schemas']['ParsedDocumentUploadIntentResponse']
export type ParsedDocumentCompleteResponse = components['schemas']['ParsedDocumentCompleteResponse']

export const useSourceApi = {
  get(id: string, options?: ScopedRequestOptions): Promise<SourceView> {
    return request.get(`/api/sources/${encodeURIComponent(id)}`, buildScopedRequestConfig(options)) as unknown as Promise<SourceView>
  },
  reingest(id: string, data: SourceVersionRequest): Promise<SourceView> {
    return request.post(`/api/sources/${encodeURIComponent(id)}/reingest`, data) as unknown as Promise<SourceView>
  },
  createParsedDocumentUploadIntent(
    sourceId: string,
    data: ParsedDocumentUploadIntentRequest,
    options?: ScopedRequestOptions,
  ): Promise<ParsedDocumentUploadIntentResponse> {
    return request.post(
      `/api/sources/${encodeURIComponent(sourceId)}/parsed-documents/upload-intents`,
      data,
      buildScopedRequestConfig(options),
    ) as unknown as Promise<ParsedDocumentUploadIntentResponse>
  },
  completeParsedDocument(
    sourceId: string,
    parsedDocumentId: string,
    options?: ScopedRequestOptions,
  ): Promise<ParsedDocumentCompleteResponse> {
    return request.post(
      `/api/sources/${encodeURIComponent(sourceId)}/parsed-documents/${encodeURIComponent(parsedDocumentId)}/complete`,
      undefined,
      buildScopedRequestConfig(options),
    ) as unknown as Promise<ParsedDocumentCompleteResponse>
  },
}

export const createParsedDocumentUploadIntent = useSourceApi.createParsedDocumentUploadIntent
export const completeParsedDocument = useSourceApi.completeParsedDocument
