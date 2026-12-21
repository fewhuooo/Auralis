export type ReviewCardState = 'NEW' | 'LEARNING' | 'REVIEW' | 'ARCHIVED'
export type ReviewAction = 'REVIEW' | 'ARCHIVE' | 'REOPEN'
export type ReviewRating = 'AGAIN' | 'HARD' | 'GOOD' | 'EASY'

export interface Fsrs6Snapshot {
  state: ReviewCardState
  difficulty: number
  stability: number
  dueAt: string | null
  lastReviewedAt: string | null
  reps: number
  lapses: number
}

export interface Fsrs6ScheduleResult extends Fsrs6Snapshot {
  elapsedDays: number
  scheduledDays: number
}

export interface Fsrs6IntervalPreview {
  rating: ReviewRating
  scheduledDays: number
  dueAt: string
  stability: number
  difficulty: number
  state: ReviewCardState
}

export interface ReviewSubjectSettingLike {
  courseEndDate?: string | null
  concluded?: boolean | null
}

export interface ReviewCardClassifiable {
  state: ReviewCardState
  stability: number
  dueAt: string | null
  contentHash: string
}

export type ReviewCardBucket = 'learning' | 'due' | 'reviewing' | 'mastered'

export const FSRS6_WEIGHTS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956,
  6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796, 1.4835,
  0.0614, 0.2629, 1.6483, 0.6014,
  1.8729,
  0.5425, 0.0912, 0.0658,
  0.1542,
]

export const FSRS6_DECAY = -FSRS6_WEIGHTS[20]
export const FSRS6_FACTOR = Math.pow(0.9, 1.0 / FSRS6_DECAY) - 1.0
export const FSRS6_DESIRED_RETENTION = 0.90
export const FSRS6_AGAIN_LEARNING_SECONDS = 600
export const FSRS6_MAX_INTERVAL_DAYS = 36500
export const FSRS6_MIN_STABILITY = 0.01
export const FSRS6_DEFAULT_DIFFICULTY = 5.0
export const FSRS6_MASTERED_STABILITY_DAYS = 14.0

const RATING_GRADE: Record<ReviewRating, number> = {
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4,
}

export function round6(value: number): number {
  return Math.round(value * 1_000_000.0) / 1_000_000.0
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function parseLocalDateUtcDays(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`)
  if (!Number.isFinite(ms)) return null
  return Math.floor(ms / 86_400_000)
}

function addMillisecondsIso(baseIso: string, addMs: number): string {
  const baseMs = Date.parse(baseIso)
  const fraction = baseIso.match(/\.(\d+)(?=Z|[+-]\d\d:\d\d$)/)?.[1] ?? ''
  const subMs = fraction.length > 3 ? fraction.slice(3, 6) : ''
  const result = new Date(baseMs + addMs).toISOString()
  if (!subMs || subMs === '000') return result
  return result.replace(/\.(\d{3})Z$/, `.$1${subMs}Z`)
}

export function formatLocalDate(nowMs: number, timeZone?: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    const parts = formatter.formatToParts(new Date(nowMs))
    const year = parts.find((part) => part.type === 'year')?.value
    const month = parts.find((part) => part.type === 'month')?.value
    const day = parts.find((part) => part.type === 'day')?.value
    if (year && month && day) return `${year}-${month}-${day}`
  } catch {
    // Fall back to UTC date below.
  }
  return new Date(nowMs).toISOString().slice(0, 10)
}

export function computeRetrievability(stability: number, elapsedDays: number): number {
  if (!Number.isFinite(stability) || stability <= 0) return 0
  if (!Number.isFinite(elapsedDays) || elapsedDays <= 0) return 1
  return Math.pow(1.0 + FSRS6_FACTOR * elapsedDays / stability, FSRS6_DECAY)
}

export function elapsedDaysBetween(lastReviewedAt: string | null | undefined, nowMs: number): number {
  if (!lastReviewedAt) return 0
  const lastMs = Date.parse(lastReviewedAt)
  if (!Number.isFinite(lastMs)) return 0
  return round6(Math.max(0, nowMs - lastMs) / 86_400_000.0)
}

export function scheduleFsrs6(
  before: Fsrs6Snapshot | null,
  rating: ReviewRating,
  reviewedAtIso: string,
  clientLocalDate?: string | null,
  courseEndDate?: string | null,
): Fsrs6ScheduleResult {
  const grade = RATING_GRADE[rating]
  const w = FSRS6_WEIGHTS
  const isInitial = !before
    || before.state === 'NEW'
    || before.reps === 0
    || !before.lastReviewedAt

  let elapsedDays = 0
  let nextDifficulty: number
  let nextStability: number
  let nextReps: number
  let nextLapses: number

  if (isInitial) {
    nextDifficulty = round6(clamp(w[4] - Math.exp(w[5] * (grade - 1)) + 1.0, 1.0, 10.0))
    nextStability = round6(Math.max(FSRS6_MIN_STABILITY, w[grade - 1]))
    nextReps = 1
    nextLapses = grade === 1 ? 1 : 0
  } else {
    const reviewedMs = Date.parse(reviewedAtIso)
    const lastMs = Date.parse(before.lastReviewedAt!)
    const elapsedMillis = Math.max(0, reviewedMs - lastMs)
    elapsedDays = round6(elapsedMillis / 86_400_000.0)
    const s = Math.max(FSRS6_MIN_STABILITY, before.stability)
    const d = clamp(before.difficulty, 1.0, 10.0)

    const d0Easy = clamp(w[4] - Math.exp(w[5] * 3.0) + 1.0, 1.0, 10.0)
    const deltaD = -w[6] * (grade - 3)
    const damped = d + deltaD * ((10.0 - d) / 9.0)
    nextDifficulty = round6(clamp(w[7] * d0Easy + (1.0 - w[7]) * damped, 1.0, 10.0))

    if (elapsedDays < 1.0) {
      let sInc = Math.exp(w[17] * (grade - 3 + w[18])) * Math.pow(s, -w[19])
      if (grade >= 3) {
        sInc = Math.max(1.0, sInc)
      }
      nextStability = round6(Math.max(FSRS6_MIN_STABILITY, s * sInc))
    } else {
      const retrievability = Math.pow(1.0 + FSRS6_FACTOR * elapsedDays / s, FSRS6_DECAY)
      if (grade === 1) {
        const sf = w[11]
          * Math.pow(d, -w[12])
          * (Math.pow(s + 1.0, w[13]) - 1.0)
          * Math.exp((1.0 - retrievability) * w[14])
        nextStability = round6(Math.min(s, Math.max(FSRS6_MIN_STABILITY, sf)))
      } else {
        const hardPenalty = grade === 2 ? w[15] : 1.0
        const easyBonus = grade === 4 ? w[16] : 1.0
        const sr = s * (1.0
          + Math.exp(w[8])
          * (11.0 - d)
          * Math.pow(s, -w[9])
          * (Math.exp((1.0 - retrievability) * w[10]) - 1.0)
          * hardPenalty
          * easyBonus)
        nextStability = round6(Math.max(s, Math.max(FSRS6_MIN_STABILITY, sr)))
      }
    }
    nextReps = before.reps + 1
    nextLapses = before.lapses + (grade === 1 ? 1 : 0)
  }

  if (grade === 1) {
    return {
      state: 'LEARNING',
      difficulty: nextDifficulty,
      stability: nextStability,
      dueAt: addMillisecondsIso(reviewedAtIso, FSRS6_AGAIN_LEARNING_SECONDS * 1000),
      lastReviewedAt: reviewedAtIso,
      reps: nextReps,
      lapses: nextLapses,
      elapsedDays,
      scheduledDays: 0,
    }
  }

  const rawDays = (nextStability / FSRS6_FACTOR)
    * (Math.pow(FSRS6_DESIRED_RETENTION, 1.0 / FSRS6_DECAY) - 1.0)
  const baseDays = Math.min(FSRS6_MAX_INTERVAL_DAYS, Math.max(1, Math.round(rawDays)))
  let scheduledDays = baseDays
  if (courseEndDate) {
    const todayStr = clientLocalDate || reviewedAtIso.slice(0, 10)
    const todayDays = parseLocalDateUtcDays(todayStr)
    const endDays = parseLocalDateUtcDays(courseEndDate)
    if (todayDays !== null && endDays !== null && todayDays <= endDays) {
      const remainingDays = endDays - todayDays
      const capDays = remainingDays >= 2 ? Math.max(1, Math.floor(remainingDays / 2)) : 1
      scheduledDays = Math.min(baseDays, capDays)
    }
  }

  return {
    state: 'REVIEW',
    difficulty: nextDifficulty,
    stability: nextStability,
    dueAt: addMillisecondsIso(reviewedAtIso, scheduledDays * 86_400_000),
    lastReviewedAt: reviewedAtIso,
    reps: nextReps,
    lapses: nextLapses,
    elapsedDays,
    scheduledDays,
  }
}

export function previewFsrs6Intervals(
  before: Fsrs6Snapshot | null,
  nowIso: string,
  clientLocalDate?: string | null,
  courseEndDate?: string | null,
): Record<ReviewRating, Fsrs6IntervalPreview> {
  const ratings: readonly ReviewRating[] = ['AGAIN', 'HARD', 'GOOD', 'EASY']
  const entries = ratings.map((rating) => {
    const result = scheduleFsrs6(before, rating, nowIso, clientLocalDate, courseEndDate)
    const preview: Fsrs6IntervalPreview = {
      rating,
      scheduledDays: result.scheduledDays,
      dueAt: result.dueAt ?? nowIso,
      stability: result.stability,
      difficulty: result.difficulty,
      state: result.state,
    }
    return [rating, preview] as const
  })
  return Object.fromEntries(entries) as Record<ReviewRating, Fsrs6IntervalPreview>
}

export function isSubjectConcluded(
  setting: ReviewSubjectSettingLike | null | undefined,
  todayLocalDate: string,
): boolean {
  if (!setting) return false
  if (setting.concluded === true) return true
  if (setting.courseEndDate && /^\d{4}-\d{2}-\d{2}$/.test(setting.courseEndDate)) {
    return todayLocalDate > setting.courseEndDate
  }
  return false
}

export function classifyReviewCard(
  state: ReviewCardClassifiable | null | undefined,
  contentHash: string,
  nowMs: number,
  isConcludedSubject = false,
): ReviewCardBucket {
  if (!state || !contentHash || state.contentHash !== contentHash || state.state === 'NEW') {
    return 'learning'
  }
  if (state.state === 'ARCHIVED') {
    return 'mastered'
  }
  const dueMs = state.dueAt ? Date.parse(state.dueAt) : Number.NaN
  const isDue = Number.isFinite(dueMs) && dueMs <= nowMs
  if (state.state === 'REVIEW' && state.stability >= FSRS6_MASTERED_STABILITY_DAYS) {
    return !isConcludedSubject && isDue ? 'due' : 'mastered'
  }
  if (!isConcludedSubject && isDue) {
    return 'due'
  }
  return 'reviewing'
}
