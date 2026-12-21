import { isOfflineTransportFailure } from './offlineWritePolicy.ts'
import { ReviewRepository } from './reviewRepository.ts'
import {
  extractApiErrorInfo,
  SyncScopeChangedError,
  type ReviewChangesResponse,
  type ReviewRecordRequest,
  type ReviewSubjectSettingRequest,
  type ReviewSyncApiPort,
  type ReviewUndoRequest,
  type SyncRequestScopeTicket,
} from './syncPorts.ts'
import type { LocalSqlDatabase } from './types.ts'

export interface ReviewSyncOptions {
  deferOnStaleCoreVersion?: boolean
}

export interface ReviewSyncResult {
  protocolBlocked: boolean
  conflictCount: number
  syncedCommandCount: number
  needsCoreSync: boolean
  transportError?: unknown
}

export class CoreReviewSyncService {
  private readonly repo: ReviewRepository
  private readonly api: ReviewSyncApiPort

  constructor(db: LocalSqlDatabase, api: ReviewSyncApiPort) {
    this.repo = new ReviewRepository(db)
    this.api = api
  }

  async syncAllPending(
    userId: string,
    deviceId: string,
    scope?: SyncRequestScopeTicket,
    options: ReviewSyncOptions = {},
  ): Promise<ReviewSyncResult> {
    let syncedCommandCount = 0
    let conflictCount = 0
    let needsCoreSync = false
    let transportError: unknown

    const assertCurrent = () => {
      if (scope && !scope.isCurrent()) {
        throw new SyncScopeChangedError()
      }
    }

    const applyChangesPage = async (response: ReviewChangesResponse): Promise<boolean> => {
      let skippedMissingKb = false
      for (const setting of response.subjectSettings ?? []) {
        if (await this.repo.hasActiveIntentForTarget(userId, deviceId, setting.subjectId)) continue
        await this.repo.upsertSubjectSetting({
          userId,
          deviceId,
          subjectId: setting.subjectId,
          courseEndDate: setting.courseEndDate ?? null,
          concluded: Boolean(setting.concluded),
          concludedAt: setting.concludedAt ?? null,
          syncSeq: Number(setting.syncSeq ?? 0),
          version: Number(setting.version ?? 0),
          updatedAt: setting.updatedAt,
        })
      }

      const blockIds = (response.states ?? []).map((item) => item.knowledgeBlockId)
      const subjectMap = await this.repo.lookupBlockSubjectMap(userId, blockIds)
      for (const state of response.states ?? []) {
        if (await this.repo.hasActiveIntentForTarget(userId, deviceId, state.knowledgeBlockId)) continue
        const subjectId = subjectMap.get(state.knowledgeBlockId)
        if (!subjectId) {
          skippedMissingKb = true
          continue
        }
        await this.repo.upsertState({
          userId,
          deviceId,
          knowledgeBlockId: state.knowledgeBlockId,
          subjectId,
          state: state.state,
          difficulty: Number(state.difficulty),
          stability: Number(state.stability),
          dueAt: state.dueAt ?? null,
          lastReviewedAt: state.lastReviewedAt ?? null,
          reps: Number(state.reps ?? 0),
          lapses: Number(state.lapses ?? 0),
          lastEventId: state.lastEventId ?? null,
          lastClientEventId: null,
          contentHash: state.contentHash,
          knowledgeBlockVersion: Number(state.knowledgeBlockVersion ?? 0),
          syncSeq: Number(state.syncSeq ?? 0),
          version: Number(state.version ?? 0),
          updatedAt: state.updatedAt,
        })
      }

      for (const event of response.events ?? []) {
        await this.repo.insertEvent({
          userId,
          deviceId,
          clientEventId: event.clientEventId,
          eventId: event.id,
          knowledgeBlockId: event.knowledgeBlockId,
          action: event.action,
          rating: event.rating ?? null,
          reviewedAt: event.reviewedAt,
          clientLocalDate: null,
          elapsedDays: Number(event.elapsedDays ?? 0),
          scheduledDays: Number(event.scheduledDays ?? 0),
          durationSeconds: Number(event.durationSeconds ?? 0),
          contentHash: event.contentHash,
          beforeStateJson: null,
          undoneAt: event.undoneAt ?? null,
          undoClientEventId: null,
          syncSeq: Number(event.syncSeq ?? 0),
        })
      }
      return skippedMissingKb
    }

    const pullChanges = async () => {
      let afterSeq = await this.repo.getReviewSyncSeq(userId, deviceId)
      let hasMore = true
      while (hasMore) {
        assertCurrent()
        const page = await this.api.getChanges({ afterSeq, limit: 100 }, scope)
        assertCurrent()
        const skippedMissingKb = await applyChangesPage(page)
        if (skippedMissingKb) {
          needsCoreSync = true
          break
        }
        const nextSeq = Number(page.nextSeq ?? afterSeq)
        if (nextSeq > afterSeq) {
          afterSeq = nextSeq
          await this.repo.setReviewSyncSeq(userId, deviceId, afterSeq)
        }
        hasMore = Boolean(page.hasMore) && nextSeq > 0
      }
    }

    try {
      await pullChanges()
    } catch (error) {
      if (error instanceof SyncScopeChangedError) throw error
      if (isOfflineTransportFailure(error)) {
        return { protocolBlocked: false, conflictCount: 0, syncedCommandCount: 0, needsCoreSync: false, transportError: error }
      }
      transportError = error
    }

    const pendingIntents = await this.repo.listPendingIntents(userId, deviceId)
    for (const pending of pendingIntents) {
      assertCurrent()
      const intent = await this.repo.claimIntentForSync(userId, deviceId, pending.intentId)
      if (!intent) continue

      try {
        if (intent.kind === 'SUBJECT_SETTINGS') {
          const payload = intent.payload as unknown as ReviewSubjectSettingRequest & { subjectId: string }
          const response = await this.api.updateSubjectSettings(
            intent.targetId,
            { courseEndDate: payload.courseEndDate ?? null, concluded: Boolean(payload.concluded) },
            scope,
          )
          assertCurrent()
          const hasNewerSettingIntent = await this.repo.hasActiveIntentForTarget(
            userId,
            deviceId,
            response.subjectId,
            intent.intentId,
          )
          if (!hasNewerSettingIntent) {
            await this.repo.upsertSubjectSetting({
              userId,
              deviceId,
              subjectId: response.subjectId,
              courseEndDate: response.courseEndDate ?? null,
              concluded: Boolean(response.concluded),
              concludedAt: response.concludedAt ?? null,
              syncSeq: Number(response.syncSeq ?? 0),
              version: Number(response.version ?? 0),
              updatedAt: response.updatedAt,
            })
          }
          await this.repo.deleteIntent(userId, deviceId, intent.intentId)
          syncedCommandCount += 1
          continue
        }

        if (intent.kind === 'RECORD') {
          const payload = intent.payload as unknown as ReviewRecordRequest
          const response = await this.api.recordReview(payload, scope)
          assertCurrent()
          const subjectMap = await this.repo.lookupBlockSubjectMap(userId, [response.state.knowledgeBlockId])
          const subjectId = subjectMap.get(response.state.knowledgeBlockId)
          const hasNewerBlockIntent = await this.repo.hasActiveIntentForTarget(
            userId,
            deviceId,
            response.state.knowledgeBlockId,
            intent.intentId,
          )
          if (subjectId && !hasNewerBlockIntent) {
            await this.repo.upsertState({
              userId,
              deviceId,
              knowledgeBlockId: response.state.knowledgeBlockId,
              subjectId,
              state: response.state.state,
              difficulty: Number(response.state.difficulty),
              stability: Number(response.state.stability),
              dueAt: response.state.dueAt ?? null,
              lastReviewedAt: response.state.lastReviewedAt ?? null,
              reps: Number(response.state.reps ?? 0),
              lapses: Number(response.state.lapses ?? 0),
              lastEventId: response.state.lastEventId ?? null,
              lastClientEventId: response.state.lastEventId === response.event.id
                ? response.event.clientEventId
                : null,
              contentHash: response.state.contentHash,
              knowledgeBlockVersion: Number(response.state.knowledgeBlockVersion ?? 0),
              syncSeq: Number(response.state.syncSeq ?? 0),
              version: Number(response.state.version ?? 0),
              updatedAt: response.state.updatedAt,
            })
          }
          await this.repo.insertEvent({
            userId,
            deviceId,
            clientEventId: response.event.clientEventId,
            eventId: response.event.id,
            knowledgeBlockId: response.event.knowledgeBlockId,
            action: response.event.action,
            rating: response.event.rating ?? null,
            reviewedAt: response.event.reviewedAt,
            clientLocalDate: payload.clientLocalDate ?? null,
            elapsedDays: Number(response.event.elapsedDays ?? 0),
            scheduledDays: Number(response.event.scheduledDays ?? 0),
            durationSeconds: Number(response.event.durationSeconds ?? 0),
            contentHash: response.event.contentHash,
            beforeStateJson: null,
            undoneAt: response.event.undoneAt ?? null,
            undoClientEventId: null,
            syncSeq: Number(response.event.syncSeq ?? 0),
          })
          await this.repo.deleteIntent(userId, deviceId, intent.intentId)
          syncedCommandCount += 1
          continue
        }

        if (intent.kind === 'UNDO') {
          const payload = intent.payload as unknown as ReviewUndoRequest
          const response = await this.api.undoReview(payload, scope)
          assertCurrent()
          const subjectMap = await this.repo.lookupBlockSubjectMap(userId, [response.state.knowledgeBlockId])
          const subjectId = subjectMap.get(response.state.knowledgeBlockId)
          const hasNewerBlockIntent = await this.repo.hasActiveIntentForTarget(
            userId,
            deviceId,
            response.state.knowledgeBlockId,
            intent.intentId,
          )
          if (subjectId && !hasNewerBlockIntent) {
            await this.repo.upsertState({
              userId,
              deviceId,
              knowledgeBlockId: response.state.knowledgeBlockId,
              subjectId,
              state: response.state.state,
              difficulty: Number(response.state.difficulty),
              stability: Number(response.state.stability),
              dueAt: response.state.dueAt ?? null,
              lastReviewedAt: response.state.lastReviewedAt ?? null,
              reps: Number(response.state.reps ?? 0),
              lapses: Number(response.state.lapses ?? 0),
              lastEventId: response.state.lastEventId ?? null,
              lastClientEventId: null,
              contentHash: response.state.contentHash,
              knowledgeBlockVersion: Number(response.state.knowledgeBlockVersion ?? 0),
              syncSeq: Number(response.state.syncSeq ?? 0),
              version: Number(response.state.version ?? 0),
              updatedAt: response.state.updatedAt,
            })
          }
          await this.repo.markEventUndone(
            userId,
            deviceId,
            response.event.clientEventId,
            response.event.undoneAt ?? new Date().toISOString(),
            payload.clientUndoId,
            Number(response.event.syncSeq ?? 0),
          )
          await this.repo.deleteIntent(userId, deviceId, intent.intentId)
          syncedCommandCount += 1
        }
      } catch (error) {
        if (error instanceof SyncScopeChangedError) throw error
        const info = extractApiErrorInfo(error)
        if (info.status === 404 || info.code === 'RESOURCE_NOT_FOUND') {
          await this.repo.markIntentStatus(userId, deviceId, intent.intentId, 'archived', info.code ?? 'RESOURCE_NOT_FOUND')
          continue
        }
        if (intent.kind === 'UNDO' && info.status === 409) {
          await this.repo.markIntentStatus(userId, deviceId, intent.intentId, 'archived', info.code ?? 'RESOURCE_VERSION_CONFLICT')
          await this.repo.setReviewSyncSeq(userId, deviceId, 0)
          continue
        }
        if (intent.kind === 'RECORD' && info.code === 'RESOURCE_VERSION_CONFLICT' && options.deferOnStaleCoreVersion) {
          await this.repo.markIntentStatus(userId, deviceId, intent.intentId, 'pending', null)
          needsCoreSync = true
          break
        }
        if (info.status === 409 || info.status === 400 || info.status === 422) {
          await this.repo.markIntentStatus(userId, deviceId, intent.intentId, 'conflict', info.code ?? 'CONFLICT')
          conflictCount += 1
          continue
        }
        transportError = error
        break
      }
    }

    const totalConflicts = (await this.repo.listConflictTargetIds(userId, deviceId)).length
    return {
      protocolBlocked: false,
      conflictCount: Math.max(conflictCount, totalConflicts),
      syncedCommandCount,
      needsCoreSync,
      ...(transportError !== undefined ? { transportError } : {}),
    }
  }

  async adoptCloudBlockState(
    userId: string,
    deviceId: string,
    knowledgeBlockId: string,
    scope?: SyncRequestScopeTicket,
  ): Promise<void> {
    const assertCurrent = () => {
      if (scope && !scope.isCurrent()) {
        throw new SyncScopeChangedError()
      }
    }

    const pages: ReviewChangesResponse[] = []
    let afterSeq = 0
    let hasMore = true
    while (hasMore) {
      assertCurrent()
      const page = await this.api.getChanges({ afterSeq, limit: 100 }, scope)
      assertCurrent()
      pages.push(page)
      const nextSeq = Number(page.nextSeq ?? afterSeq)
      if (nextSeq > afterSeq) {
        afterSeq = nextSeq
      }
      hasMore = Boolean(page.hasMore) && nextSeq > 0
    }

    assertCurrent()
    await this.repo.archiveConflictsForTarget(userId, deviceId, knowledgeBlockId)
    await this.repo.setReviewSyncSeq(userId, deviceId, 0)

    let targetFoundInCloud = false
    let skippedMissingKb = false
    let appliedSeq = 0
    for (const page of pages) {
      assertCurrent()
      for (const setting of page.subjectSettings ?? []) {
        if (await this.repo.hasActiveIntentForTarget(userId, deviceId, setting.subjectId)) continue
        await this.repo.upsertSubjectSetting({
          userId,
          deviceId,
          subjectId: setting.subjectId,
          courseEndDate: setting.courseEndDate ?? null,
          concluded: Boolean(setting.concluded),
          concludedAt: setting.concludedAt ?? null,
          syncSeq: Number(setting.syncSeq ?? 0),
          version: Number(setting.version ?? 0),
          updatedAt: setting.updatedAt,
        })
      }

      const blockIds = (page.states ?? []).map((item) => item.knowledgeBlockId)
      const subjectMap = await this.repo.lookupBlockSubjectMap(userId, blockIds)
      for (const state of page.states ?? []) {
        if (state.knowledgeBlockId === knowledgeBlockId) {
          targetFoundInCloud = true
        }
        if (await this.repo.hasActiveIntentForTarget(userId, deviceId, state.knowledgeBlockId)) continue
        const subjectId = subjectMap.get(state.knowledgeBlockId)
        if (!subjectId) {
          skippedMissingKb = true
          continue
        }
        await this.repo.upsertState({
          userId,
          deviceId,
          knowledgeBlockId: state.knowledgeBlockId,
          subjectId,
          state: state.state,
          difficulty: Number(state.difficulty),
          stability: Number(state.stability),
          dueAt: state.dueAt ?? null,
          lastReviewedAt: state.lastReviewedAt ?? null,
          reps: Number(state.reps ?? 0),
          lapses: Number(state.lapses ?? 0),
          lastEventId: state.lastEventId ?? null,
          lastClientEventId: null,
          contentHash: state.contentHash,
          knowledgeBlockVersion: Number(state.knowledgeBlockVersion ?? 0),
          syncSeq: Number(state.syncSeq ?? 0),
          version: Number(state.version ?? 0),
          updatedAt: state.updatedAt,
        })
      }

      for (const event of page.events ?? []) {
        await this.repo.insertEvent({
          userId,
          deviceId,
          clientEventId: event.clientEventId,
          eventId: event.id,
          knowledgeBlockId: event.knowledgeBlockId,
          action: event.action,
          rating: event.rating ?? null,
          reviewedAt: event.reviewedAt,
          clientLocalDate: null,
          elapsedDays: Number(event.elapsedDays ?? 0),
          scheduledDays: Number(event.scheduledDays ?? 0),
          durationSeconds: Number(event.durationSeconds ?? 0),
          contentHash: event.contentHash,
          beforeStateJson: null,
          undoneAt: event.undoneAt ?? null,
          undoClientEventId: null,
          syncSeq: Number(event.syncSeq ?? 0),
        })
      }

      const nextSeq = Number(page.nextSeq ?? appliedSeq)
      if (!skippedMissingKb && nextSeq > appliedSeq) {
        appliedSeq = nextSeq
      }
    }

    if (
      !targetFoundInCloud
      && !skippedMissingKb
      && !(await this.repo.hasActiveIntentForTarget(userId, deviceId, knowledgeBlockId))
    ) {
      await this.repo.deleteState(userId, deviceId, knowledgeBlockId)
    }

    if (!skippedMissingKb && appliedSeq > 0) {
      await this.repo.setReviewSyncSeq(userId, deviceId, appliedSeq)
    }
  }
}
