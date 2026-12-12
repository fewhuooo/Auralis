import type { LocalMutation } from './types.ts'

export interface StableMutationInput {
  clientMutationId: string
  resourceType: LocalMutation['resourceType']
  resourceId: string
  mutationType: LocalMutation['mutationType']
  baseVersion: number
  payload: Record<string, unknown>
}

export function isOfflineTransportFailure(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (error instanceof TypeError) return true
  if (!error || typeof error !== 'object') return false

  const candidate = error as { status?: unknown; code?: unknown }
  if (typeof candidate.status === 'number' && Number.isFinite(candidate.status)) {
    return candidate.status === 0
  }
  return candidate.code === 'ERR_NETWORK' || candidate.code === 'ECONNABORTED' || candidate.code === 'NETWORK_OFFLINE'
}

export function createStableMutation(input: StableMutationInput): StableMutationInput {
  return { ...input, payload: { ...input.payload } }
}
