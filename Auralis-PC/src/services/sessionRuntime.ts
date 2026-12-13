import { getActivePinia } from 'pinia'
import {
  FocusSessionSyncService,
  SessionRuntimeManager,
  UserSessionRuntime,
  resetOverviewScopeLifecycle,
  type LocalSqlDatabase,
  type SessionDisposeReason,
  type SessionRuntimeExtension,
  type SessionScopeIdentity,
} from './localCore.ts'
import { localDb, registerActiveSessionRuntimeAccess } from './localDb.ts'
import { withLocalAssetLifecycleLock } from './localAssetLifecycleLock.ts'
import { publishProjectionChangeAndWait } from './localProjectionEvents.ts'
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

const frozenScopesByPinia = new WeakMap<object, Set<string>>()
const globalFrozenScopes = new Set<string>()
const runtimeOwnerPinia = new WeakMap<PcSessionRuntime, object | null>()

function scopeKey(userId: string, serverDeviceId: string): string {
  return `${userId}\u0000${serverDeviceId}`
}

function getFrozenSetForPinia(piniaKey: object | null, create: boolean): Set<string> | undefined {
  if (!piniaKey) return globalFrozenScopes
  let existing = frozenScopesByPinia.get(piniaKey)
  if (!existing && create) {
    existing = new Set<string>()
    frozenScopesByPinia.set(piniaKey, existing)
  }
  return existing
}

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
      onChanged: async ({ sent, pulled, detached }) => {
        if (!this.isCurrent()) return
        if (sent > 0 || pulled > 0 || detached) {
          await publishProjectionChangeAndWait({ origin: 'sync', resourceTypes: new Set(['STATS', 'FOCUS']) })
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
    this.registerExtension({
      name: 'overview-scope-lifecycle-reset',
      stop: (reason) => {
        if (reason === 'auth-change') {
          resetOverviewScopeLifecycle(identity.userId, identity.serverDeviceId)
        }
      },
    })
  }

  dispose(reason: SessionDisposeReason): Promise<void> {
    if (!this.isDisposed()) {
      const ownerPinia = runtimeOwnerPinia.get(this) ?? null
      const key = scopeKey(this.identity.userId, this.identity.serverDeviceId)
      if (reason === 'unmount') {
        getFrozenSetForPinia(ownerPinia, false)?.delete(key)
      } else {
        const current = pcSessionRuntimeManager.getCurrent()
        const replacedBySameScope = Boolean(
          current
          && current !== this
          && !current.isDisposed()
          && current.identity.userId === this.identity.userId
          && current.identity.serverDeviceId === this.identity.serverDeviceId,
        )
        if (!replacedBySameScope) {
          getFrozenSetForPinia(ownerPinia, true)!.add(key)
        }
      }
    }
    return super.dispose(reason)
  }
}

export type PcSessionExtensionFactory = (runtime: PcSessionRuntime) => SessionRuntimeExtension | null

export const pcSessionRuntimeManager = new SessionRuntimeManager<PcSessionRuntime>()
registerActiveSessionRuntimeAccess({
  getActiveRuntime: () => pcSessionRuntimeManager.getCurrent(),
  isScopeFrozenForCurrentContext: (userId, serverDeviceId) => {
    const currentPinia = getActivePinia() ?? null
    return Boolean(getFrozenSetForPinia(currentPinia, false)?.has(scopeKey(userId, serverDeviceId)))
  },
})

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
  ownerPinia?: object | null,
): PcSessionRuntime {
  const resolvedPinia = ownerPinia !== undefined ? ownerPinia : (getActivePinia() ?? null)
  const runtime = new PcSessionRuntime(identity, () => localDb.init(), isIdentityCurrent)
  runtimeOwnerPinia.set(runtime, resolvedPinia)
  getFrozenSetForPinia(resolvedPinia, false)?.delete(scopeKey(identity.userId, identity.serverDeviceId))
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

export async function deactivatePcSessionRuntimeForIdentity(
  identity: SessionScopeIdentity,
  reason: SessionDisposeReason = 'auth-change',
  ownerPinia?: object | null,
): Promise<void> {
  const current = pcSessionRuntimeManager.getCurrent()
  if (!current) return
  if (
    current.identity.userId !== identity.userId
    || current.identity.serverDeviceId !== identity.serverDeviceId
    || current.identity.sessionId !== identity.sessionId
  ) {
    return
  }
  if (ownerPinia !== undefined && (runtimeOwnerPinia.get(current) ?? null) !== ownerPinia) {
    return
  }
  await pcSessionRuntimeManager.deactivate(reason)
}

export async function deactivatePcSessionRuntimeForPinia(
  ownerPinia: object | null,
  reason: SessionDisposeReason = 'unmount',
): Promise<void> {
  getFrozenSetForPinia(ownerPinia, false)?.clear()
  const current = pcSessionRuntimeManager.getCurrent()
  if (!current) return
  if ((runtimeOwnerPinia.get(current) ?? null) !== ownerPinia) return
  await pcSessionRuntimeManager.deactivate(reason)
}

export function getActivePcSessionRuntime(): PcSessionRuntime | null {
  return pcSessionRuntimeManager.getCurrent()
}
