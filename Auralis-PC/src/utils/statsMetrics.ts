export interface MasteryDistribution {
  total: number
  pendingPct: number
  reviewingPct: number
  masteredPct: number
}

export interface FocusDurationParts {
  kind: 'zero' | 'under_minute' | 'minutes' | 'hours_only' | 'hours_minutes'
  hours: number
  minutes: number
}

export interface CanonicalSourceCandidate {
  id: string
  subjectId?: string
  deletedAt?: string | null
  type?: string
  serverSourceId?: string
  server_source_id?: string
  localSourceId?: string
  local_source_id?: string
}

/**
 * Computes integer percentages summing to 100 across pending, reviewing, and mastered states
 * via largest-remainder rounding so hero % and stacked bars never disagree.
 */
export function computeMasteryDistribution(
  pendingLearningCount: number,
  reviewingCount: number,
  masteredCount: number,
): MasteryDistribution {
  const counts = [
    Math.max(0, Math.floor(Number(pendingLearningCount) || 0)),
    Math.max(0, Math.floor(Number(reviewingCount) || 0)),
    Math.max(0, Math.floor(Number(masteredCount) || 0)),
  ] as const
  const total = counts[0] + counts[1] + counts[2]
  if (total === 0) {
    return { total: 0, pendingPct: 0, reviewingPct: 0, masteredPct: 0 }
  }

  const exact = counts.map((count) => (count * 100) / total)
  const floors = exact.map((value) => Math.floor(value))
  const remainder = 100 - (floors[0] + floors[1] + floors[2])
  // Prefer mastered -> reviewing -> pending on ties so midpoint rounding (e.g. 1/200) is consistent.
  const entries = [
    { index: 0, priority: 2, exact: exact[0], frac: exact[0] - floors[0] },
    { index: 1, priority: 1, exact: exact[1], frac: exact[1] - floors[1] },
    { index: 2, priority: 0, exact: exact[2], frac: exact[2] - floors[2] },
  ]
    .filter((entry) => entry.exact > 0)
    .sort((left, right) => {
      const diff = right.frac - left.frac
      return Math.abs(diff) > 1e-12 ? diff : left.priority - right.priority
    })

  for (let i = 0; i < remainder && entries.length > 0; i += 1) {
    floors[entries[i % entries.length].index] += 1
  }

  return {
    total,
    pendingPct: floors[0],
    reviewingPct: floors[1],
    masteredPct: floors[2],
  }
}

/**
 * Summarizes elapsed focus seconds using floored whole minutes.
 */
export function summarizeFocusDuration(totalSeconds: number): FocusDurationParts {
  const clamped = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  if (clamped === 0) {
    return { kind: 'zero', hours: 0, minutes: 0 }
  }
  if (clamped < 60) {
    return { kind: 'under_minute', hours: 0, minutes: 0 }
  }
  const totalMinutes = Math.floor(clamped / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours > 0 && minutes > 0) {
    return { kind: 'hours_minutes', hours, minutes }
  }
  if (hours > 0) {
    return { kind: 'hours_only', hours, minutes: 0 }
  }
  return { kind: 'minutes', hours: 0, minutes }
}

/**
 * Formats focus duration compactly for summary pills using unified floored minute semantics.
 */
export function formatCompactFocusDuration(totalSeconds: number): string {
  const parts = summarizeFocusDuration(totalSeconds)
  switch (parts.kind) {
    case 'zero':
      return '0m'
    case 'under_minute':
      return '<1m'
    case 'minutes':
      return `${parts.minutes}m`
    case 'hours_only':
      return `${parts.hours}h`
    case 'hours_minutes':
      return `${parts.hours}h ${parts.minutes}m`
  }
}

/**
 * Detects the host IANA time zone identifier when supported by Intl.
 */
export function detectLocalIanaTimeZone(): string | undefined {
  if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat !== 'function') return undefined
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim()
  if (!timeZone) return undefined
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0)
    return timeZone
  } catch {
    return undefined
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function normalizeCanonicalSourceType(rawType: unknown): 'FILE' | 'TEXT' | 'URL' | null {
  if (typeof rawType !== 'string' || !rawType.trim()) return 'FILE'
  const normalized = rawType.trim().toUpperCase()
  if (normalized === 'FILE' || normalized === 'TEXT' || normalized === 'URL') return normalized
  return null
}

/**
 * Filters active material sources by subject/type and removes duplicate sync aliases.
 */
export function dedupeActiveSubjectSources<T extends CanonicalSourceCandidate>(
  sources: readonly T[],
  subjectId?: string,
): T[] {
  const seen = new Set<string>()
  const result: T[] = []
  for (const source of sources) {
    if (source.deletedAt) continue
    if (subjectId !== undefined && source.subjectId !== subjectId) continue
    if (normalizeCanonicalSourceType(source.type) === null) continue
    const aliases = [
      nonEmptyString(source.id),
      nonEmptyString(source.serverSourceId),
      nonEmptyString(source.server_source_id),
      nonEmptyString(source.localSourceId),
      nonEmptyString(source.local_source_id),
    ].filter((alias): alias is string => Boolean(alias))
    if (aliases.some((alias) => seen.has(alias))) continue
    for (const alias of aliases) seen.add(alias)
    result.push(source)
  }
  return result
}
