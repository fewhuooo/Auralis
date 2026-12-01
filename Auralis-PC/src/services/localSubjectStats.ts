import type { SubjectStatsView } from '@/api/useStatsApi'
import { LocalQueryService, type LocalSqlDatabase } from '@/services/localCore'
import type { LocalRepository } from '@/services/localRepository'
import { LocalReviewService } from '@/services/localReviewService'

export class LocalSubjectStats {
  static async compute(
    db: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    subjectId: string,
    days: 7 | 30,
    timeZone: string,
    localRepository?: LocalRepository,
  ): Promise<SubjectStatsView> {
    const repository = localRepository
    if (!repository) throw new Error('无法打开当前账号的本地资料。')

    // Reading state also checks current local body hashes and persists any reset.
    const reviewService = new LocalReviewService(db, repository)
    await reviewService.getSubjectStates(userId, deviceId, subjectId)

    return await new LocalQueryService(db).getSubjectStats(
      userId,
      deviceId,
      subjectId,
      days,
      timeZone,
    ) as unknown as SubjectStatsView
  }
}
