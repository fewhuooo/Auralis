import {
  FocusSessionSyncService,
  SessionRuntimeManager,
  UserSessionRuntime,
  type LocalSqlDatabase,
  type SessionDisposeReason,
  type SessionRuntimeExtension,
  type SessionScopeIdentity,
} from './localCore.ts'
import { getLocalSqlDatabase, localDb, registerActiveSessionRuntimeProvider } from './localDb.ts'
import { withLocalAssetLifecycleLock } from './localAssetLifecycleLock.ts'
import { publishProjectionChange } from './localProjectionEvents.ts'
import { useFocusSessionApi } from '../api/useFocusSessionApi.ts'
import {
  DocumentProcessingJobRepository,
  LocalRepository,
  createLocalRepository,
} from './localRepository.ts'
import { OverviewRepository } from './overviewRepository.ts'
import { FocusSessionRepository } from './focusSessionRepository.ts'
import { ReviewRepository } from './reviewRepository.ts'
import { LocalAssetRepository } from './localAssetRepository.ts'
import { LocalParsedDocumentRepository } from './localParsedDocumentRepository.ts'

export class PcSessionRuntime extends UserSessionRuntime<
  LocalRepository,
  OverviewRepository,
  FocusSessionRepository,
  ReviewRepository
> {
  readonly localAssetRepository: LocalAssetRepository
  readonly localParsedDocumentRepository: LocalParsedDocumentRepository
  readonly documentProcessingJobRepository: DocumentProcessingJobRepository
  readonly focusSyncService: FocusSessionSyncService

  constructor(
    identity: SessionScopeIdentity,
    database: LocalSqlDatabase | (() => Promise<LocalSqlDatabase>),
    isIdentityCurrent?: () => boolean,
  ) {
    super({
      identity,
      database,
      isIdentityCurrent,
      createLocalRepository: (db, id) => createLocalRepository(id.userId, id.serverDeviceId, {
        sql: db,
        schemaReady: Promise.resolve(),
      }),
      createOverviewRepository: (db, id) => new OverviewRepository(id.userId, id.serverDeviceId, {
        sql: db,
        schemaReady: Promise.resolve(),
      }),
      createFocusRepository: (db, id) => new FocusSessionRepository(id.userId, id.serverDeviceId, {
        sql: db,
        schemaReady: Promise.resolve(),
      }),
      createReviewRepository: (db) => new ReviewRepository(db),
    })
    this.localAssetRepository = new LocalAssetRepository(identity.userId, identity.serverDeviceId, {
      sql: this.db,
      schemaReady: Promise.resolve(),
    })
    this.localParsedDocumentRepository = new LocalParsedDocumentRepository(identity.userId, identity.serverDeviceId, {
      sql: this.db,
      schemaReady: Promise.resolve(),
    })
    this.documentProcessingJobRepository = new DocumentProcessingJobRepository(
      identity.userId,
      identity.serverDeviceId,
      {
        sql: this.db,
        schemaReady: Promise.resolve(),
      },
    )
    this.focusSyncService = new FocusSessionSyncService({
      repository: this.focusRepository,
      api: {
        create: (event, requestScope) => useFocusSessionApi.create(event, requestScope),
        list: (query, requestScope) => useFocusSessionApi.list(query, requestScope),
      },
      onChanged: async ({ sent, pulled }) => {
        if (!this.isCurrent()) return
        if (sent > 0 || pulled > 0) {
          publishProjectionChange({ origin: 'sync', resourceTypes: new Set(['STATS', 'FOCUS']) })
        }
      },
      onWarn: (message, error) => console.warn(message, error),
    })
    this.registerExtension({
      name: 'focus-session-sync-service',
      stop: async () => {
        await this.focusSyncService.waitForIdle().catch(() => undefined)
      },
    })
    this.registerExtension({
      name: 'local-asset-lifecycle-lock',
      beforeFreeze: async () => {
        await withLocalAssetLifecycleLock(identity.userId, identity.serverDeviceId, async () => undefined)
          .catch(() => undefined)
      },
    })
  }
}

export type PcSessionExtensionFactory = (runtime: PcSessionRuntime) => SessionRuntimeExtension | null

export const pcSessionRuntimeManager = new SessionRuntimeManager<PcSessionRuntime>()
registerActiveSessionRuntimeProvider(() => pcSessionRuntimeManager.getCurrent())

const extensionFactories = new Set<PcSessionExtensionFactory>()
const attachedExtensionUnsubscribers = new WeakMap<PcSessionRuntime, Map<PcSessionExtensionFactory, () => void>>()

function attachFactoryToRuntime(runtime: PcSessionRuntime, factory: PcSessionExtensionFactory): void {
  let runtimeMap = attachedExtensionUnsubscribers.get(runtime)
  if (!runtimeMap) {
    runtimeMap = new Map()
    attachedExtensionUnsubscribers.set(runtime, runtimeMap)
  }
  if (runtimeMap.has(factory)) return
  const extension = factory(runtime)
  if (!extension) return
  const unregister = runtime.registerExtension(extension)
  runtimeMap.set(factory, unregister)
}

export function registerPcSessionExtensionFactory(factory: PcSessionExtensionFactory): () => void {
  extensionFactories.add(factory)
  const active = pcSessionRuntimeManager.getCurrent()
  if (active) {
    attachFactoryToRuntime(active, factory)
  }
  return () => {
    extensionFactories.delete(factory)
    const current = pcSessionRuntimeManager.getCurrent()
    if (current) {
      const runtimeMap = attachedExtensionUnsubscribers.get(current)
      const unregister = runtimeMap?.get(factory)
      if (unregister) {
        unregister()
        runtimeMap?.delete(factory)
      }
    }
  }
}

export function activatePcSessionRuntime(
  identity: SessionScopeIdentity,
  isIdentityCurrent: () => boolean,
): PcSessionRuntime {
  const runtime = new PcSessionRuntime(identity, () => localDb.init(), isIdentityCurrent)
  for (const factory of extensionFactories) {
    attachFactoryToRuntime(runtime, factory)
  }
  return pcSessionRuntimeManager.activate(runtime, 'auth-change')
}

export async function deactivatePcSessionRuntime(reason: SessionDisposeReason = 'auth-change'): Promise<void> {
  await pcSessionRuntimeManager.deactivate(reason)
}

export async function deactivatePcSessionRuntimeIfCurrent(
  runtime: PcSessionRuntime | null,
  reason: SessionDisposeReason = 'auth-change',
): Promise<void> {
  if (!runtime || pcSessionRuntimeManager.getCurrent() !== runtime) return
  await pcSessionRuntimeManager.deactivate(reason)
}

export function getActivePcSessionRuntime(): PcSessionRuntime | null {
  return pcSessionRuntimeManager.getCurrent()
}

export function getSessionSqlDatabase(
  userId: string,
  serverDeviceId: string,
  sessionId: string,
): LocalSqlDatabase {
  const active = pcSessionRuntimeManager.getCurrentFor(userId, serverDeviceId, sessionId)
  if (active) return active.db
  return getLocalSqlDatabase()
}
