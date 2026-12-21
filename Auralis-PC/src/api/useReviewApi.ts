import request, { buildScopedRequestConfig, type SyncRequestScopeTicket } from './request'
import type { components } from './generated/schema'

export type ReviewStateView = components['schemas']['ReviewStateView']
export type ReviewEventView = components['schemas']['EventView']
export type ReviewRecordRequest = components['schemas']['RecordRequest']
export type ReviewRecordResponse = components['schemas']['RecordResponse']
export type ReviewUndoRequest = components['schemas']['UndoRequest']
export type ReviewUndoResponse = components['schemas']['UndoResponse']
export type ReviewSubjectSettingRequest = components['schemas']['SubjectSettingRequest']
export type ReviewSubjectSettingView = components['schemas']['SubjectSettingView']
export type ReviewChangesResponse = components['schemas']['ChangesResponse']
export type ReviewCardState = NonNullable<ReviewStateView['state']>
export type ReviewAction = NonNullable<ReviewRecordRequest['action']>
export type ReviewRating = NonNullable<ReviewRecordRequest['rating']>

export interface ReviewChangesQuery {
  afterSeq?: number
  limit?: number
}

export const useReviewApi = {
  recordReview: (data: ReviewRecordRequest, scope?: SyncRequestScopeTicket) =>
    request.post<ReviewRecordResponse, ReviewRecordResponse>(
      '/api/reviews/records',
      data,
      buildScopedRequestConfig(scope),
    ),
  undoReview: (data: ReviewUndoRequest, scope?: SyncRequestScopeTicket) =>
    request.post<ReviewUndoResponse, ReviewUndoResponse>(
      '/api/reviews/undo',
      data,
      buildScopedRequestConfig(scope),
    ),
  updateSubjectSettings: (
    subjectId: string,
    data: ReviewSubjectSettingRequest,
    scope?: SyncRequestScopeTicket,
  ) =>
    request.put<ReviewSubjectSettingView, ReviewSubjectSettingView>(
      `/api/reviews/subjects/${encodeURIComponent(subjectId)}/settings`,
      data,
      buildScopedRequestConfig(scope),
    ),
  getChanges: (params: ReviewChangesQuery = {}, scope?: SyncRequestScopeTicket) =>
    request.get<ReviewChangesResponse, ReviewChangesResponse>('/api/reviews/changes', {
      params,
      ...(buildScopedRequestConfig(scope) ?? {}),
    }),
}
