export interface ApiErrorShape {
  message?: string
  problem?: {
    detail?: string
  }
}

export function extractErrorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const candidate = error as ApiErrorShape
    if (candidate.problem?.detail) return candidate.problem.detail
    if (candidate.message) return candidate.message
  }
  return fallback
}
