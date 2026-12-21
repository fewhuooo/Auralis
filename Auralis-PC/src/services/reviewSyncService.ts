import {
  CoreReviewSyncService,
  type LocalSqlDatabase,
  type ReviewChangesResponse,
  type ReviewRecordResponse,
  type ReviewSubjectSettingView,
  type ReviewSyncApiPort,
  type ReviewSyncOptions,
  type ReviewSyncResult,
  type ReviewUndoResponse,
} from './localCore.ts'
import { useReviewApi } from '../api/useReviewApi.ts'

export type { ReviewSyncOptions, ReviewSyncResult }

const liveReviewApi: ReviewSyncApiPort = {
  recordReview: async (data, scope) => {
    const response = await useReviewApi.recordReview(
      {
        ...data,
        rating: data.rating ?? undefined,
      },
      scope,
    )
    if (!response?.event || !response?.state) {
      throw new Error('INVALID_REVIEW_RECORD_RESPONSE')
    }
    return response as ReviewRecordResponse
  },
  undoReview: async (data, scope) => {
    const response = await useReviewApi.undoReview(data, scope)
    if (!response?.event || !response?.state) {
      throw new Error('INVALID_REVIEW_UNDO_RESPONSE')
    }
    return response as ReviewUndoResponse
  },
  updateSubjectSettings: async (subjectId, data, scope) => {
    const response = await useReviewApi.updateSubjectSettings(subjectId, data, scope)
    if (!response?.subjectId) {
      throw new Error('INVALID_REVIEW_SETTING_RESPONSE')
    }
    return response as ReviewSubjectSettingView
  },
  getChanges: async (params, scope) => {
    const response = await useReviewApi.getChanges(params, scope)
    return {
      states: Array.isArray(response?.states) ? response.states : [],
      subjectSettings: Array.isArray(response?.subjectSettings) ? response.subjectSettings : [],
      events: Array.isArray(response?.events) ? response.events : [],
      nextSeq: Number(response?.nextSeq ?? 0),
      hasMore: Boolean(response?.hasMore),
    } as ReviewChangesResponse
  },
}

export class ReviewSyncService extends CoreReviewSyncService {
  constructor(
    db: LocalSqlDatabase,
    api: ReviewSyncApiPort = liveReviewApi,
  ) {
    super(db, api)
  }
}
