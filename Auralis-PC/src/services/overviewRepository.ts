import {
  CoreOverviewRepository,
  beginOverviewScopeDeletion,
  cancelOverviewScopeDeletion,
  completeOverviewScopeDeletion,
  computeSubjectInputFingerprint,
  isOverviewGenerationEditConflict,
  isOverviewSaveNotCurrent,
  reactivateRestoredOverviewScope,
  resetOverviewScopeLifecycle,
  type GenerationEditConflictResolution,
  type OverviewIntentCreatedDetail,
  type OverviewRepositoryOptions,
  type OverviewScopeDeletionTicket,
  type OverviewScopeFenceToken,
  type OverviewScopeType,
  type SaveFileOverviewPartInput,
  type SaveSubjectOverviewPartInput,
} from './localCore.ts'
import { OVERVIEW_INTENT_CREATED_EVENT, notifyOverviewCacheUpdated } from './overviewSyncWakeup.ts'

export type {
  GenerationEditConflictResolution,
  OverviewRepositoryOptions,
  OverviewScopeDeletionTicket,
  OverviewScopeFenceToken,
  OverviewScopeType,
  SaveFileOverviewPartInput,
  SaveSubjectOverviewPartInput,
}
export {
  beginOverviewScopeDeletion,
  cancelOverviewScopeDeletion,
  completeOverviewScopeDeletion,
  computeSubjectInputFingerprint,
  isOverviewGenerationEditConflict,
  isOverviewSaveNotCurrent,
  reactivateRestoredOverviewScope,
  resetOverviewScopeLifecycle,
}

function notifyOverviewIntentCreated(detail: OverviewIntentCreatedDetail): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  window.dispatchEvent(new CustomEvent(OVERVIEW_INTENT_CREATED_EVENT, { detail }))
}

export class OverviewRepository extends CoreOverviewRepository {
  constructor(userId: string, serverDeviceId: string, options: OverviewRepositoryOptions) {
    super(userId, serverDeviceId, {
      ...options,
      onIntentCreated: options.onIntentCreated ?? notifyOverviewIntentCreated,
      onCacheUpdated: options.onCacheUpdated ?? ((detail) => {
        notifyOverviewCacheUpdated(
          detail.removed ? undefined : (typeof window !== 'undefined' ? window : undefined),
          detail,
        )
      }),
    })
  }
}
