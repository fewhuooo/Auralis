import {
  FSRS6_DEFAULT_DIFFICULTY,
  formatLocalDate,
  scheduleFsrs6,
  type Fsrs6Snapshot,
  type ReviewAction,
  type ReviewRating,
} from './fsrs6.ts'
import { ReviewRepository } from './reviewRepository.ts'
import { uuidv7 } from './uuid.ts'
import type {
  LocalSqlDatabase,
  ReviewEventRecord,
  ReviewStateRecord,
  ReviewSubjectSetting,
} from './types.ts'

export interface RecordLocalReviewInput {
  userId: string
  deviceId: string
  subjectId: string
  knowledgeBlockId: string
  knowledgeBlockVersion: number
  contentHash: string
  action: ReviewAction
  rating?: ReviewRating | null
  durationSeconds?: number
  reviewedAt?: string
  clientLocalDate?: string
  clientEventId?: string
}

export interface RecordLocalReviewOutput {
  event: ReviewEventRecord
  state: ReviewStateRecord
}

export interface UndoLocalReviewInput {
  userId: string
  deviceId: string
  knowledgeBlockId: string
  targetClientEventId: string
  clientUndoId?: string
  undoneAt?: string
}

export interface UpdateSubjectSettingInput {
  userId: string
  deviceId: string
  subjectId: string
  courseEndDate: string | null
  concluded: boolean
  updatedAt?: string
}

function snapshotOf(record: ReviewStateRecord): Fsrs6Snapshot {
  return {
    state: record.state,
    difficulty: record.difficulty,
    stability: record.stability,
    dueAt: record.dueAt,
    lastReviewedAt: record.lastReviewedAt,
    reps: record.reps,
    lapses: record.lapses,
  }
}

export class LocalReviewService {
  private readonly repo: ReviewRepository

  constructor(db: LocalSqlDatabase) {
    this.repo = new ReviewRepository(db)
  }

  async getSubjectStates(userId: string, deviceId: string, subjectId: string): Promise<ReviewStateRecord[]> {
    return this.repo.getSubjectStates(userId, deviceId, subjectId)
  }

  async getSubjectSetting(
    userId: string,
    deviceId: string,
    subjectId: string,
  ): Promise<ReviewSubjectSetting | null> {
    return this.repo.getSubjectSetting(userId, deviceId, subjectId)
  }

  async listSubjectSettings(userId: string, deviceId: string): Promise<ReviewSubjectSetting[]> {
    return this.repo.listSubjectSettings(userId, deviceId)
  }

  async listConflictBlockIds(userId: string, deviceId: string): Promise<string[]> {
    return this.repo.listConflictTargetIds(userId, deviceId, 'RECORD')
  }

  async recordLocalAction(input: RecordLocalReviewInput): Promise<RecordLocalReviewOutput> {
    if (input.action === 'REVIEW' && !input.rating) {
      throw new Error('Review rating is required for REVIEW action.')
    }
    const nowIso = input.reviewedAt ?? new Date().toISOString()
    const clientLocalDate = input.clientLocalDate ?? formatLocalDate(Date.parse(nowIso))
    const clientEventId = input.clientEventId ?? uuidv7()
    const durationSeconds = Math.max(0, Math.floor(input.durationSeconds ?? 0))

    const [existing, subjectSetting] = await Promise.all([
      this.repo.getState(input.userId, input.deviceId, input.knowledgeBlockId),
      this.repo.getSubjectSetting(input.userId, input.deviceId, input.subjectId),
    ])

    const validExisting = existing && existing.contentHash === input.contentHash ? existing : null
    const beforeSnapshot = validExisting ? snapshotOf(validExisting) : null
    const beforeStateJson = beforeSnapshot ? JSON.stringify(beforeSnapshot) : null

    let nextState: ReviewStateRecord
    let elapsedDays = 0
    let scheduledDays = 0

    if (input.action === 'REVIEW') {
      const scheduled = scheduleFsrs6(
        beforeSnapshot,
        input.rating!,
        nowIso,
        clientLocalDate,
        subjectSetting?.courseEndDate ?? null,
      )
      elapsedDays = scheduled.elapsedDays
      scheduledDays = scheduled.scheduledDays
      nextState = {
        userId: input.userId,
        deviceId: input.deviceId,
        knowledgeBlockId: input.knowledgeBlockId,
        subjectId: input.subjectId,
        state: scheduled.state,
        difficulty: scheduled.difficulty,
        stability: scheduled.stability,
        dueAt: scheduled.dueAt,
        lastReviewedAt: scheduled.lastReviewedAt,
        reps: scheduled.reps,
        lapses: scheduled.lapses,
        lastEventId: existing?.lastEventId ?? null,
        lastClientEventId: clientEventId,
        contentHash: input.contentHash,
        knowledgeBlockVersion: input.knowledgeBlockVersion,
        syncSeq: existing?.syncSeq ?? 0,
        version: existing?.version ?? 0,
        updatedAt: nowIso,
      }
    } else if (input.action === 'ARCHIVE') {
      nextState = {
        userId: input.userId,
        deviceId: input.deviceId,
        knowledgeBlockId: input.knowledgeBlockId,
        subjectId: input.subjectId,
        state: 'ARCHIVED',
        difficulty: validExisting ? validExisting.difficulty : FSRS6_DEFAULT_DIFFICULTY,
        stability: validExisting ? validExisting.stability : 0,
        dueAt: null,
        lastReviewedAt: validExisting ? validExisting.lastReviewedAt : nowIso,
        reps: validExisting ? validExisting.reps : 0,
        lapses: validExisting ? validExisting.lapses : 0,
        lastEventId: existing?.lastEventId ?? null,
        lastClientEventId: clientEventId,
        contentHash: input.contentHash,
        knowledgeBlockVersion: input.knowledgeBlockVersion,
        syncSeq: existing?.syncSeq ?? 0,
        version: existing?.version ?? 0,
        updatedAt: nowIso,
      }
    } else {
      nextState = {
        userId: input.userId,
        deviceId: input.deviceId,
        knowledgeBlockId: input.knowledgeBlockId,
        subjectId: input.subjectId,
        state: 'NEW',
        difficulty: FSRS6_DEFAULT_DIFFICULTY,
        stability: 0,
        dueAt: null,
        lastReviewedAt: null,
        reps: 0,
        lapses: 0,
        lastEventId: existing?.lastEventId ?? null,
        lastClientEventId: clientEventId,
        contentHash: input.contentHash,
        knowledgeBlockVersion: input.knowledgeBlockVersion,
        syncSeq: existing?.syncSeq ?? 0,
        version: existing?.version ?? 0,
        updatedAt: nowIso,
      }
    }

    const event: ReviewEventRecord = {
      userId: input.userId,
      deviceId: input.deviceId,
      clientEventId,
      eventId: null,
      knowledgeBlockId: input.knowledgeBlockId,
      action: input.action,
      rating: input.action === 'REVIEW' ? (input.rating ?? null) : null,
      reviewedAt: nowIso,
      clientLocalDate,
      elapsedDays,
      scheduledDays,
      durationSeconds,
      contentHash: input.contentHash,
      beforeStateJson,
      undoneAt: null,
      undoClientEventId: null,
      syncSeq: 0,
    }

    await this.repo.upsertState(nextState)
    await this.repo.insertEvent(event)
    await this.repo.enqueueIntent({
      intentId: clientEventId,
      userId: input.userId,
      deviceId: input.deviceId,
      kind: 'RECORD',
      targetId: input.knowledgeBlockId,
      payload: {
        clientEventId,
        knowledgeBlockId: input.knowledgeBlockId,
        action: input.action,
        rating: input.action === 'REVIEW' ? (input.rating ?? null) : null,
        reviewedAt: nowIso,
        clientLocalDate,
        durationSeconds,
        contentHash: input.contentHash,
      },
      status: 'pending',
      errorCode: null,
      createdAt: nowIso,
    })

    return { event, state: nextState }
  }

  async undoLocalAction(input: UndoLocalReviewInput): Promise<ReviewStateRecord> {
    const existing = await this.repo.getState(input.userId, input.deviceId, input.knowledgeBlockId)
    if (!existing) {
      throw new Error('No review state available to undo.')
    }
    const targetEvent = await this.repo.getEventByClientId(
      input.userId,
      input.deviceId,
      input.targetClientEventId,
    )
    if (!targetEvent || targetEvent.undoneAt) {
      throw new Error('Target review event cannot be undone.')
    }
    if (existing.lastClientEventId !== input.targetClientEventId) {
      throw new Error('Only the latest review action can be undone.')
    }

    const undoneAt = input.undoneAt ?? new Date().toISOString()
    const clientUndoId = input.clientUndoId ?? uuidv7()
    const restoredSnapshot = targetEvent.beforeStateJson
      ? (JSON.parse(targetEvent.beforeStateJson) as Fsrs6Snapshot)
      : null

    const restoredState: ReviewStateRecord = restoredSnapshot
      ? {
          ...existing,
          state: restoredSnapshot.state,
          difficulty: restoredSnapshot.difficulty,
          stability: restoredSnapshot.stability,
          dueAt: restoredSnapshot.dueAt,
          lastReviewedAt: restoredSnapshot.lastReviewedAt,
          reps: restoredSnapshot.reps,
          lapses: restoredSnapshot.lapses,
          lastEventId: null,
          lastClientEventId: null,
          updatedAt: undoneAt,
        }
      : {
          ...existing,
          state: 'NEW',
          difficulty: FSRS6_DEFAULT_DIFFICULTY,
          stability: 0,
          dueAt: null,
          lastReviewedAt: null,
          reps: 0,
          lapses: 0,
          lastEventId: null,
          lastClientEventId: null,
          updatedAt: undoneAt,
        }

    await this.repo.upsertState(restoredState)
    await this.repo.markEventUndone(
      input.userId,
      input.deviceId,
      input.targetClientEventId,
      undoneAt,
      clientUndoId,
    )

    const recordIntent = await this.repo.getIntent(input.userId, input.deviceId, input.targetClientEventId)
    if (recordIntent && recordIntent.status === 'pending') {
      await this.repo.deleteIntent(input.userId, input.deviceId, input.targetClientEventId)
      await this.repo.setReviewSyncSeq(input.userId, input.deviceId, 0)
      return restoredState
    }

    await this.repo.enqueueIntent({
      intentId: clientUndoId,
      userId: input.userId,
      deviceId: input.deviceId,
      kind: 'UNDO',
      targetId: input.knowledgeBlockId,
      payload: {
        clientUndoId,
        knowledgeBlockId: input.knowledgeBlockId,
        targetClientEventId: input.targetClientEventId,
      },
      status: 'pending',
      errorCode: null,
      createdAt: undoneAt,
    })
    return restoredState
  }

  async updateSubjectSettingsLocal(input: UpdateSubjectSettingInput): Promise<ReviewSubjectSetting> {
    const nowIso = input.updatedAt ?? new Date().toISOString()
    const existing = await this.repo.getSubjectSetting(input.userId, input.deviceId, input.subjectId)
    const concludedAt = input.concluded
      ? (existing?.concluded && existing.concludedAt ? existing.concludedAt : nowIso)
      : null

    const setting: ReviewSubjectSetting = {
      userId: input.userId,
      deviceId: input.deviceId,
      subjectId: input.subjectId,
      courseEndDate: input.courseEndDate,
      concluded: input.concluded,
      concludedAt,
      syncSeq: existing?.syncSeq ?? 0,
      version: existing?.version ?? 0,
      updatedAt: nowIso,
    }

    await this.repo.upsertSubjectSetting(setting)
    await this.repo.enqueueIntent({
      intentId: uuidv7(),
      userId: input.userId,
      deviceId: input.deviceId,
      kind: 'SUBJECT_SETTINGS',
      targetId: input.subjectId,
      payload: {
        subjectId: input.subjectId,
        courseEndDate: input.courseEndDate,
        concluded: input.concluded,
      },
      status: 'pending',
      errorCode: null,
      createdAt: nowIso,
    })
    return setting
  }
}
