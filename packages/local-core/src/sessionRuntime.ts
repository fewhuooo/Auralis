import { FreezableSqlDatabase } from './freezableSqlDatabase.ts'
import type { SyncCoordinator } from './syncCoordinator.ts'
import type { SyncRequestScopeTicket } from './syncPorts.ts'
import type { LocalSqlDatabase } from './types.ts'

export interface SessionScopeIdentity {
  readonly userId: string
  readonly serverDeviceId: string
  readonly sessionId: string
}

export type SessionDisposeReason = 'auth-change' | 'reset' | 'unmount'

export interface SessionRuntimeExtension {
  readonly name: string
  readonly bootPhase?: 'eager' | 'deferred'
  start?(): Promise<void> | void
  beforeFreeze?(reason: Exclude<SessionDisposeReason, 'reset'>): Promise<void> | void
  stop?(reason: SessionDisposeReason): Promise<void> | void
}

export interface UserSessionRuntimeOptions<TRepository, TOverviewRepo, TFocusRepo, TReviewRepo> {
  identity: SessionScopeIdentity
  database: LocalSqlDatabase | (() => Promise<LocalSqlDatabase>)
  isIdentityCurrent?: () => boolean
  createLocalRepository: (db: FreezableSqlDatabase, identity: SessionScopeIdentity) => TRepository
  createOverviewRepository: (db: FreezableSqlDatabase, identity: SessionScopeIdentity) => TOverviewRepo
  createFocusRepository: (db: FreezableSqlDatabase, identity: SessionScopeIdentity) => TFocusRepo
  createReviewRepository: (db: FreezableSqlDatabase, identity: SessionScopeIdentity) => TReviewRepo
  extensions?: readonly SessionRuntimeExtension[]
}

export class UserSessionRuntime<TRepository, TOverviewRepo, TFocusRepo, TReviewRepo> {
  readonly identity: SessionScopeIdentity
  readonly key: symbol
  readonly abortController: AbortController
  readonly scopeTicket: SyncRequestScopeTicket
  readonly db: FreezableSqlDatabase
  readonly localRepository: TRepository
  readonly overviewRepository: TOverviewRepo
  readonly focusRepository: TFocusRepo
  readonly reviewRepository: TReviewRepo

  private readonly isIdentityCurrentFn?: () => boolean
  private readonly extensions: SessionRuntimeExtension[] = []
  private syncCoordinator: SyncCoordinator | null = null
  private disposed = false
  private disposePromise: Promise<void> | null = null

  constructor(options: UserSessionRuntimeOptions<TRepository, TOverviewRepo, TFocusRepo, TReviewRepo>) {
    this.identity = options.identity
    this.key = Symbol(`session-runtime:${options.identity.userId}:${options.identity.serverDeviceId}`)
    this.abortController = new AbortController()
    this.isIdentityCurrentFn = options.isIdentityCurrent
    this.scopeTicket = {
      key: this.key,
      signal: this.abortController.signal,
      isCurrent: () => !this.disposed && (this.isIdentityCurrentFn?.() ?? true),
    }
    this.db = new FreezableSqlDatabase(options.database)
    this.localRepository = options.createLocalRepository(this.db, options.identity)
    this.overviewRepository = options.createOverviewRepository(this.db, options.identity)
    this.focusRepository = options.createFocusRepository(this.db, options.identity)
    this.reviewRepository = options.createReviewRepository(this.db, options.identity)
    if (options.extensions) {
      for (const ext of options.extensions) {
        this.extensions.push(ext)
      }
    }
  }

  isCurrent(): boolean {
    return this.scopeTicket.isCurrent()
  }

  isDisposed(): boolean {
    return this.disposed
  }

  attachSyncCoordinator(coordinator: SyncCoordinator): void {
    this.syncCoordinator = coordinator
  }

  getSyncCoordinator(): SyncCoordinator | null {
    return this.syncCoordinator
  }

  registerExtension(extension: SessionRuntimeExtension): () => void {
    if (this.disposed) return () => undefined
    this.extensions.push(extension)
    return () => {
      const idx = this.extensions.indexOf(extension)
      if (idx >= 0) this.extensions.splice(idx, 1)
    }
  }

  async startExtensions(bootPhase: 'eager' | 'deferred' = 'eager'): Promise<void> {
    if (this.disposed) return
    const matching = this.extensions.filter((ext) => (ext.bootPhase ?? 'eager') === bootPhase)
    await Promise.allSettled(matching.map((ext) => ext.start?.()))
  }

  dispose(reason: SessionDisposeReason): Promise<void> {
    if (this.disposePromise) return this.disposePromise
    this.disposed = true
    this.disposePromise = (async () => {
      if (reason !== 'reset') {
        await Promise.allSettled(this.extensions.map((ext) => ext.beforeFreeze?.(reason)))
      }
      this.abortController.abort(reason)
      this.syncCoordinator?.cancelScheduled()
      const stopPromise = Promise.allSettled(this.extensions.map((ext) => ext.stop?.(reason)))
      const syncPromise = this.syncCoordinator?.disposeAndWait().catch(() => undefined) ?? Promise.resolve()
      await Promise.allSettled([stopPromise, syncPromise])
      await this.db.disposeAndDrain()
    })()
    return this.disposePromise
  }
}

export class SessionRuntimeManager<
  TRuntime extends {
    readonly identity: SessionScopeIdentity
    isDisposed(): boolean
    dispose(reason: SessionDisposeReason): Promise<void>
  },
> {
  private current: TRuntime | null = null
  private readonly pendingDisposals = new Set<Promise<void>>()

  getCurrent(): TRuntime | null {
    if (!this.current || this.current.isDisposed()) return null
    return this.current
  }

  getCurrentFor(userId: string, serverDeviceId: string, sessionId?: string): TRuntime | null {
    const active = this.getCurrent()
    if (!active) return null
    if (active.identity.userId !== userId || active.identity.serverDeviceId !== serverDeviceId) {
      return null
    }
    if (sessionId !== undefined && active.identity.sessionId !== sessionId) {
      return null
    }
    return active
  }

  private trackDisposal(runtime: TRuntime, reason: SessionDisposeReason): Promise<void> {
    const promise = runtime.dispose(reason).finally(() => {
      this.pendingDisposals.delete(promise)
    })
    this.pendingDisposals.add(promise)
    return promise
  }

  activate(runtime: TRuntime, disposeReason: SessionDisposeReason = 'auth-change'): TRuntime {
    const previous = this.current
    this.current = runtime
    if (previous && previous !== runtime) {
      void this.trackDisposal(previous, disposeReason)
    }
    return runtime
  }

  async deactivate(reason: SessionDisposeReason = 'auth-change'): Promise<void> {
    const previous = this.current
    this.current = null
    if (previous) {
      await this.trackDisposal(previous, reason)
    }
    await this.waitForPreviousDisposals()
  }

  async waitForPreviousDisposals(): Promise<void> {
    while (this.pendingDisposals.size > 0) {
      await Promise.allSettled([...this.pendingDisposals])
    }
  }
}
