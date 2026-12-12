export interface ApiFieldError {
  field?: string
  message?: string
}

export interface ApiProblemDetails {
  type?: string
  title: string
  status: number
  detail?: string
  instance?: string
  code?: string
  traceId?: string
  fieldErrors?: ApiFieldError[]
  [key: string]: unknown
}

export class ApiProblemError extends Error {
  readonly problem: ApiProblemDetails
  readonly status: number

  constructor(problem: ApiProblemDetails) {
    super(problem.detail || problem.title)
    this.name = 'ApiProblemError'
    this.problem = problem
    this.status = problem.status
  }
}

export interface RealtimeEvent {
  type: string
  resourceType: string
  resourceId: string
  cursor: string
  occurredAt: string
}

export interface RealtimeEventLike {
  type: string
  resourceType: string
  resourceId: string
  cursor: string | number
  occurredAt?: string
}

export function isProblemDetails(value: unknown): value is ApiProblemDetails {
  if (!value || typeof value !== 'object') return false

  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.title === 'string' &&
    typeof candidate.status === 'number' &&
    Number.isInteger(candidate.status) &&
    candidate.status >= 400 &&
    candidate.status <= 599
  )
}

export function parseProblemDetails(value: unknown): ApiProblemDetails {
  if (!isProblemDetails(value)) {
    throw new TypeError('Response is not RFC 9457 Problem Details')
  }

  return value
}

export function normalizeCursor(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null
    return String(value)
  }
  if (typeof value === 'string') {
    const normalized = value.trim()
    return normalized.length > 0 ? normalized : null
  }
  return null
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function decodeBase64UrlUint64(cursor: string): bigint | null {
  if (cursor.length !== 11) return null
  let acc = 0n
  for (let i = 0; i < 11; i += 1) {
    const code = BASE64URL_ALPHABET.indexOf(cursor[i])
    if (code < 0) return null
    if (i === 10 && (code & 0x3) !== 0) return null
    acc = (acc << 6n) | BigInt(code)
  }
  const value = acc >> 2n
  return (value >> 63n) === 0n ? value : null
}

export function isNewerCursor(candidate: unknown, current: unknown): boolean {
  const next = normalizeCursor(candidate)
  const previous = normalizeCursor(current)
  if (next === null) return false
  if (previous === null) return true

  if (/^\d+$/.test(next) && /^\d+$/.test(previous)) {
    return BigInt(next) > BigInt(previous)
  }

  const nextEncoded = decodeBase64UrlUint64(next)
  const prevEncoded = decodeBase64UrlUint64(previous)
  if (nextEncoded !== null && prevEncoded !== null) {
    return nextEncoded > prevEncoded
  }

  return next !== previous
}

export function dedupeEventKey(event: RealtimeEventLike): string {
  return [event.type, event.resourceType, event.resourceId, normalizeCursor(event.cursor) ?? ''].join(':')
}
