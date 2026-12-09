import {
  CoreReviewSyncService,
  type LocalSqlDatabase,
  type ReviewSyncApiPort,
  type ReviewSyncOptions,
  type ReviewSyncResult,
} from './localCore.ts'
import type { LocalRepository } from './localRepository.ts'
import { useReviewApi } from '../api/useReviewApi.ts'

export type { ReviewSyncOptions, ReviewSyncResult }

const liveReviewApi: ReviewSyncApiPort = {
  selectReview: (data, scope) => useReviewApi.selectReview(data, scope),
  confirmReview: (reviewId, data, scope) => useReviewApi.confirmReview(reviewId, data, scope),
  correctReview: (reviewId, data, scope) => useReviewApi.correctReview(reviewId, data, scope),
  completeLearning: (data, scope) => useReviewApi.completeLearning(data, scope),
  reopenLearning: (data, scope) => useReviewApi.reopenLearning(data, scope),
  getLifecycleHistory: (params, scope) => useReviewApi.getLifecycleHistory(params, scope),
  getLifecycleChanges: (params, scope) => useReviewApi.getLifecycleChanges(params, scope),
}

export class ReviewSyncService extends CoreReviewSyncService {
  constructor(
    db: LocalSqlDatabase,
    localRepository: LocalRepository,
    api: ReviewSyncApiPort = liveReviewApi,
  ) {
    super(db, localRepository, api)
  }
}
