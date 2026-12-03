export const TIMELINE_START_MINUTES = 8 * 60
export const TIMELINE_END_MINUTES = 22 * 60 + 30
export const TIMELINE_SLOT_MINUTES = 30

export const WEEK_HOUR_HEIGHT = 60
export const WEEK_SNAP_MINUTES = 15
export const WEEK_DAY_END_MINUTES = 24 * 60
export const MIN_TASK_DURATION_MINUTES = 5
export const MAX_TASK_DURATION_MINUTES = 480

export function trimTaskText(value: string): string {
  return value.replace(/^[\u0000-\u0020\s]+|[\u0000-\u0020\s]+$/g, '')
}

export type PlannerLocale = 'zh-CN' | 'en' | 'ja'

const WEEKDAY_NAMES_MON_FIRST_BY_LOCALE: Record<PlannerLocale, readonly string[]> = {
  'zh-CN': ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ja: ['月', '火', '水', '木', '金', '土', '日'],
}
const WEEKDAY_NAMES_SUN_FIRST_BY_LOCALE: Record<PlannerLocale, readonly string[]> = {
  'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
}

export interface WeekDayInfo {
  dateKey: string
  date: Date
  dayOfWeek: number
  weekdayLabel: string
  dayNum: number
  monthNum: number
  isToday: boolean
}

export interface MonthGridCell {
  date: Date
  dateKey: string
  dayNum: number
  monthNum: number
  isOutsideMonth: boolean
  isToday: boolean
}

export interface LayoutableDayEvent {
  id: string
  startMin: number
  endMin: number
}

export type PositionedDayEvent<T extends LayoutableDayEvent> = T & {
  colIndex: number
  colCount: number
}

export function timelineDateKey(value?: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return dateKeyFromLocalDate(date)
}

export function dateKeyFromLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function startOfWeekMonday(date: Date): Date {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = result.getDay()
  const diff = day === 0 ? -6 : 1 - day
  result.setDate(result.getDate() + diff)
  return result
}

export function getWeekDays(
  anchorDate: Date,
  today = new Date(),
  targetLocale: PlannerLocale = 'zh-CN',
): WeekDayInfo[] {
  const monday = startOfWeekMonday(anchorDate)
  const todayKey = dateKeyFromLocalDate(today)
  const weekdays = WEEKDAY_NAMES_MON_FIRST_BY_LOCALE[targetLocale] ?? WEEKDAY_NAMES_MON_FIRST_BY_LOCALE['zh-CN']
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index)
    const dateKey = dateKeyFromLocalDate(date)
    return {
      dateKey,
      date,
      dayOfWeek: date.getDay(),
      weekdayLabel: weekdays[index],
      dayNum: date.getDate(),
      monthNum: date.getMonth() + 1,
      isToday: dateKey === todayKey,
    }
  })
}

export function snapMinutes(rawMinutes: number, step = WEEK_SNAP_MINUTES, max = WEEK_DAY_END_MINUTES - WEEK_SNAP_MINUTES): number {
  const snapped = Math.round(rawMinutes / step) * step
  return Math.max(0, Math.min(max, snapped))
}

export function localIsoFromDateAndMinutes(dateKey: string, totalMinutes: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(year, (month || 1) - 1, day || 1, Math.floor(totalMinutes / 60), totalMinutes % 60, 0, 0)
  return date.toISOString()
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(WEEK_DAY_END_MINUTES, Math.round(totalMinutes)))
  const hours = Math.floor(clamped / 60)
  const mins = clamped % 60
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
}

export function formatDateTimeRangeSummary(
  startIso: string,
  durationMinutes: number,
  targetLocale: PlannerLocale = 'zh-CN',
): string {
  const start = new Date(startIso)
  if (Number.isNaN(start.getTime())) return ''
  const effectiveDuration = Math.max(MIN_TASK_DURATION_MINUTES, durationMinutes || 30)
  const end = new Date(start.getTime() + effectiveDuration * 60_000)
  const startDateKey = dateKeyFromLocalDate(start)
  const endDateKey = dateKeyFromLocalDate(end)
  const month = String(start.getMonth() + 1).padStart(2, '0')
  const day = String(start.getDate()).padStart(2, '0')
  const weekdays = WEEKDAY_NAMES_SUN_FIRST_BY_LOCALE[targetLocale] ?? WEEKDAY_NAMES_SUN_FIRST_BY_LOCALE['zh-CN']
  const weekday = weekdays[start.getDay()]
  const startTime = formatMinutesAsClock(start.getHours() * 60 + start.getMinutes())
  const endMinutes = end.getHours() * 60 + end.getMinutes()
  let endTime = formatMinutesAsClock(endMinutes)
  if (endDateKey !== startDateKey) {
    if (endMinutes === 0) {
      endTime = '24:00'
    } else {
      const endMonth = String(end.getMonth() + 1).padStart(2, '0')
      const endDay = String(end.getDate()).padStart(2, '0')
      endTime = `${endMonth}/${endDay} ${endTime}`
    }
  }
  return `${month}/${day} (${weekday}) ${startTime}–${endTime}`
}

/** Partition overlapping same-day events into connected clusters and assign non-overlapping columns. */
export function layoutDayEvents<T extends LayoutableDayEvent>(events: readonly T[]): Array<PositionedDayEvent<T>> {
  if (events.length === 0) return []
  const sorted = [...events].sort(
    (left, right) => left.startMin - right.startMin
      || (right.endMin - right.startMin) - (left.endMin - left.startMin)
      || left.id.localeCompare(right.id),
  )

  const positioned: Array<PositionedDayEvent<T>> = []
  let cluster: T[] = []
  let clusterMaxEnd = -1

  const flushCluster = () => {
    if (cluster.length === 0) return
    const colEnds: number[] = []
    const assignments = cluster.map((event) => {
      let colIndex = colEnds.findIndex((endMin) => endMin <= event.startMin)
      if (colIndex === -1) {
        colIndex = colEnds.length
        colEnds.push(event.endMin)
      } else {
        colEnds[colIndex] = event.endMin
      }
      return { event, colIndex }
    })
    const colCount = colEnds.length
    for (const item of assignments) {
      positioned.push({ ...item.event, colIndex: item.colIndex, colCount })
    }
    cluster = []
    clusterMaxEnd = -1
  }

  for (const event of sorted) {
    if (cluster.length > 0 && event.startMin >= clusterMaxEnd) {
      flushCluster()
    }
    cluster.push(event)
    clusterMaxEnd = Math.max(clusterMaxEnd, event.endMin)
  }
  flushCluster()
  return positioned
}

export function findOverlappingActiveTasks(
  tasks: ReadonlyArray<{ id: string; title: string; scheduledAt?: string; durationMinutes?: number; status?: string }>,
  scheduledAtIso: string,
  durationMinutes: number,
  excludeTaskId?: string,
): Array<{ id: string; title: string }> {
  const candidateStart = Date.parse(scheduledAtIso)
  if (!Number.isFinite(candidateStart) || durationMinutes <= 0) return []
  const candidateEnd = candidateStart + durationMinutes * 60_000

  return tasks.filter((task) => {
    if (task.id === excludeTaskId || task.status === 'cancelled' || task.status === 'CANCELLED' || !task.scheduledAt) {
      return false
    }
    const start = Date.parse(task.scheduledAt)
    const dur = Math.max(0, task.durationMinutes ?? 30)
    if (!Number.isFinite(start) || dur <= 0) return false
    const end = start + dur * 60_000
    return candidateStart < end && start < candidateEnd
  }).map((task) => ({ id: task.id, title: task.title }))
}

export function findNextFreeSlot(
  tasks: ReadonlyArray<{ id?: string; scheduledAt?: string; durationMinutes?: number; status?: string }>,
  durationMinutes: number,
  now = new Date(),
  searchDays = 14,
): { scheduledAt: string; durationMinutes: number } {
  const effectiveDuration = Math.max(MIN_TASK_DURATION_MINUTES, durationMinutes || 30)
  const occupied = tasks
    .filter((task) => task.scheduledAt && task.status !== 'cancelled' && task.status !== 'CANCELLED')
    .map((task) => {
      const start = Date.parse(task.scheduledAt!)
      const dur = Math.max(0, task.durationMinutes ?? 30)
      return Number.isFinite(start) && dur > 0 ? { start, end: start + dur * 60_000 } : null
    })
    .filter((interval): interval is { start: number; end: number } => interval !== null)

  const stepMs = WEEK_SNAP_MINUTES * 60_000
  const earliestMs = Math.ceil((now.getTime() + 1) / stepMs) * stepMs

  for (let dayOffset = 0; dayOffset < searchDays; dayOffset += 1) {
    const dayAnchor = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, 12, 0, 0, 0)
    const startMin = dayOffset === 0
      ? Math.max(0, Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / WEEK_SNAP_MINUTES) * WEEK_SNAP_MINUTES)
      : 8 * 60
    const maxStartMin = WEEK_DAY_END_MINUTES - effectiveDuration

    for (let min = startMin; min <= maxStartMin; min += WEEK_SNAP_MINUTES) {
      const candidateStartDate = new Date(
        dayAnchor.getFullYear(),
        dayAnchor.getMonth(),
        dayAnchor.getDate(),
        Math.floor(min / 60),
        min % 60,
        0,
        0,
      )
      const candidateStart = candidateStartDate.getTime()
      if (candidateStart <= now.getTime()) continue
      const candidateEnd = candidateStart + effectiveDuration * 60_000
      const hasOverlap = occupied.some((interval) => candidateStart < interval.end && interval.start < candidateEnd)
      if (!hasOverlap) {
        return { scheduledAt: candidateStartDate.toISOString(), durationMinutes: effectiveDuration }
      }
    }
  }

  return { scheduledAt: new Date(earliestMs).toISOString(), durationMinutes: effectiveDuration }
}

export function parseDateKeyToLocalDate(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const candidate = new Date(year, month - 1, day, 12, 0, 0, 0)
  if (
    candidate.getFullYear() !== year
    || candidate.getMonth() !== month - 1
    || candidate.getDate() !== day
  ) {
    return null
  }
  return candidate
}

export function getSingleDayInfo(
  anchorDate: Date,
  today = new Date(),
  targetLocale: PlannerLocale = 'zh-CN',
): WeekDayInfo {
  const date = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate(), 12, 0, 0, 0)
  const dayOfWeek = date.getDay()
  const monFirstIndex = dayOfWeek === 0 ? 6 : dayOfWeek - 1
  const dateKey = dateKeyFromLocalDate(date)
  const weekdays = WEEKDAY_NAMES_MON_FIRST_BY_LOCALE[targetLocale] ?? WEEKDAY_NAMES_MON_FIRST_BY_LOCALE['zh-CN']
  return {
    dateKey,
    date,
    dayOfWeek,
    weekdayLabel: weekdays[monFirstIndex],
    dayNum: date.getDate(),
    monthNum: date.getMonth() + 1,
    isToday: dateKey === dateKeyFromLocalDate(today),
  }
}

export function getMonthGridCells(anchorDate: Date, today = new Date()): MonthGridCell[] {
  const targetYear = anchorDate.getFullYear()
  const targetMonth = anchorDate.getMonth()
  const firstOfMonth = new Date(targetYear, targetMonth, 1, 12, 0, 0, 0)
  const gridStart = startOfWeekMonday(firstOfMonth)
  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate()
  const leadDays = (firstOfMonth.getDay() + 6) % 7
  const totalCells = Math.ceil((leadDays + daysInMonth) / 7) * 7
  const todayKey = dateKeyFromLocalDate(today)

  return Array.from({ length: totalCells }, (_, index) => {
    const date = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + index,
      12,
      0,
      0,
      0,
    )
    const dateKey = dateKeyFromLocalDate(date)
    return {
      date,
      dateKey,
      dayNum: date.getDate(),
      monthNum: date.getMonth() + 1,
      isOutsideMonth: date.getMonth() !== targetMonth,
      isToday: dateKey === todayKey,
    }
  })
}

export function findFirstFreeSlotOnDate(
  tasks: ReadonlyArray<{ id?: string; title?: string; scheduledAt?: string; durationMinutes?: number; status?: string }>,
  dateKey: string,
  durationMinutes: number,
  now = new Date(),
): { scheduledAt: string; durationMinutes: number } | null {
  if (!parseDateKeyToLocalDate(dateKey)) return null
  const todayKey = dateKeyFromLocalDate(now)
  if (dateKey < todayKey) return null

  const effectiveDuration = Math.max(MIN_TASK_DURATION_MINUTES, durationMinutes || 30)
  const earliestMin = dateKey === todayKey
    ? Math.ceil((now.getHours() * 60 + now.getMinutes() + (now.getSeconds() > 0 || now.getMilliseconds() > 0 ? 1 : 0)) / WEEK_SNAP_MINUTES) * WEEK_SNAP_MINUTES
    : 9 * 60
  const maxStartMin = WEEK_DAY_END_MINUTES - effectiveDuration
  if (earliestMin > maxStartMin) return null

  const comparableTasks = tasks
    .filter((task) => Boolean(task.scheduledAt && task.status !== 'cancelled' && task.status !== 'CANCELLED'))
    .map((task, idx) => ({
      id: task.id ?? `occupied-${idx}`,
      title: task.title ?? '',
      scheduledAt: task.scheduledAt,
      durationMinutes: task.durationMinutes,
      status: task.status,
    }))

  for (let min = earliestMin; min <= maxStartMin; min += WEEK_SNAP_MINUTES) {
    const scheduledAt = localIsoFromDateAndMinutes(dateKey, min)
    if (findOverlappingActiveTasks(comparableTasks, scheduledAt, effectiveDuration).length === 0) {
      return { scheduledAt, durationMinutes: effectiveDuration }
    }
  }

  return {
    scheduledAt: localIsoFromDateAndMinutes(dateKey, earliestMin),
    durationMinutes: effectiveDuration,
  }
}
