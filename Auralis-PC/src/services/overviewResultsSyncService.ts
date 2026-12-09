import {
  CoreOverviewResultsSyncService,
  computeOverviewManifestFingerprint,
  runOverviewConflictResolutionOnce,
  type OverviewReconcileResult,
  type OverviewResultsApiPort,
  type OverviewSyncOptions,
  type OverviewSyncSource,
} from './localCore.ts'
import type { OverviewRepository } from './overviewRepository.ts'

export type OverviewResultsApi = OverviewResultsApiPort
export type { OverviewReconcileResult, OverviewSyncOptions, OverviewSyncSource }
export { computeOverviewManifestFingerprint, runOverviewConflictResolutionOnce }

const lazyOverviewResultsApi: OverviewResultsApiPort = {
  async getFile(sourceId, ingestionRevision, scope) {
    return (await import('../api/useOverviewResultsApi.ts')).useOverviewResultsApi.getFile(sourceId, ingestionRevision, scope)
  },
  async putFile(sourceId, command, scope) {
    return (await import('../api/useOverviewResultsApi.ts')).useOverviewResultsApi.putFile(sourceId, command, scope)
  },
  async getSubject(subjectId, scope) {
    return (await import('../api/useOverviewResultsApi.ts')).useOverviewResultsApi.getSubject(subjectId, scope)
  },
  async putSubject(subjectId, command, scope) {
    return (await import('../api/useOverviewResultsApi.ts')).useOverviewResultsApi.putSubject(subjectId, command, scope)
  },
  async getSubjectStatuses(subjectIds, scope) {
    return (await import('../api/useOverviewResultsApi.ts')).useOverviewResultsApi.getSubjectStatuses(subjectIds, scope)
  },
}

export class OverviewResultsSyncService extends CoreOverviewResultsSyncService {
  constructor(
    repository: OverviewRepository,
    userId: string,
    serverDeviceId: string,
    api: OverviewResultsApiPort = lazyOverviewResultsApi,
  ) {
    super(repository, userId, serverDeviceId, api)
  }
}

export async function reconcileOverviewResults(
  repository: OverviewRepository,
  options: OverviewSyncOptions,
): Promise<OverviewReconcileResult> {
  return new OverviewResultsSyncService(repository, repository.userId, repository.serverDeviceId).reconcile(options)
}
