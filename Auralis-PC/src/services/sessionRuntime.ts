import {
  SessionRuntimeManager,
  UserSessionRuntime,
  type LocalSqlDatabase,
  type SessionDisposeReason,
  type SessionRuntimeExtension,
  type SessionScopeIdentity,
} from './localCore.ts'
import { getLocalSqlDatabase, localDb } from './localDb.ts'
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
import { clearLocalAssetServiceCache } from './localAssetService.ts'
import { clearLocalSourceDraftServiceCache } from './localSourceDraftService.ts'

export class PcSessionRuntime extends UserSessionRuntime<
  LocalRepository,
  OverviewRepository,
  FocusSessionRepository,
  ReviewRepository
> {
  readonly localAssetRepository: LocalAssetRepository
  readonly localParsedDocumentRepository: LocalParsedDocumentRepository
  readonly documentProcessingJobRepository: DocumentProcessingJobRepository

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
  }
}

export type PcSessionExtensionFactory = (runtime: PcSessionRuntime) => SessionRuntimeExtension | null

export const pcSessionRuntimeManager = new SessionRuntimeManager<PcSessionRuntime>()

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
  runtime.registerExtension({
    name: 'pc-static-service-caches',
    stop: () => {
      clearLocalAssetServiceCache(identity.userId, identity.serverDeviceId)
      clearLocalSourceDraftServiceCache(identity.userId, identity.serverDeviceId)
    },
  })
  for (const factory of extensionFactories) {
    attachFactoryToRuntime(runtime, factory)
  }
  return pcSessionRuntimeManager.activate(runtime, 'auth-change')
}

export async function deactivatePcSessionRuntime(reason: SessionDisposeReason = 'auth-change'): Promise<void> {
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
