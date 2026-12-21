import { LocalQueryService, type LocalSqlDatabase, type SubjectStatsView } from '@/services/localCore'

export class LocalSubjectStats {
  static async compute(
    db: LocalSqlDatabase,
    userId: string,
    deviceId: string,
    subjectId: string,
    days: 7 | 30,
    timeZone: string,
  ): Promise<SubjectStatsView> {
    return await new LocalQueryService(db).getSubjectStats(
      userId,
      deviceId,
      subjectId,
      days,
      timeZone,
    )
  }
}
