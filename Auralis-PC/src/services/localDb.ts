import Database from '@tauri-apps/plugin-sql';
import {
  createLocalRepository,
  DocumentProcessingJobRepository,
  type LocalRepository,
} from '@/services/localRepository';
import { createVersionedLocalSchema, type LocalSqlDatabase } from '@/services/localSchema';
import { LocalDatabaseRuntime } from '@/services/localDatabaseRuntime';
import { LocalSqlQueue, serializeLocalSqlDatabase } from '@/services/localSqlQueue';
import { SessionDatabaseFrozenError } from '@/services/localCore';
import { initializeLocalDatabasePool, isTauriEnvironment } from '@/api/tauri';
import { createNodeSqliteDatabase, isNodeRuntime } from '@/services/nodeSqliteAdapter';
import { OverviewRepository } from '@/services/overviewRepository';
import { FocusSessionRepository } from '@/services/focusSessionRepository';
import { LocalAssetRepository } from '@/services/localAssetRepository';
import { LocalParsedDocumentRepository } from '@/services/localParsedDocumentRepository';
import { ReviewRepository } from '@/services/reviewRepository';

export interface ActiveSessionRuntimeRepos {
  readonly identity: {
    readonly userId: string;
    readonly serverDeviceId: string;
  };
  readonly db: LocalSqlDatabase;
  readonly localRepository: LocalRepository;
  readonly overviewRepository: OverviewRepository;
  readonly focusRepository: FocusSessionRepository;
  readonly reviewRepository: ReviewRepository;
  readonly localAssetRepository: LocalAssetRepository;
  readonly localParsedDocumentRepository: LocalParsedDocumentRepository;
  readonly documentProcessingJobRepository: DocumentProcessingJobRepository;
  isCurrent(): boolean;
}

export interface ActiveSessionRuntimeAccess {
  getActiveRuntime(): ActiveSessionRuntimeRepos | null;
  isScopeFrozenForCurrentContext(userId: string, serverDeviceId: string): boolean;
}

let db: LocalSqlDatabase | undefined;
let runtimeAccess: ActiveSessionRuntimeAccess | null = null;
const localDatabaseRuntime = new LocalDatabaseRuntime<LocalSqlDatabase>();
const localSqlQueue = new LocalSqlQueue();
const resettingScopeCounts = new Map<string, number>();

function scopeKey(userId: string, serverDeviceId: string): string {
  return `${userId}\u0000${serverDeviceId}`;
}

export function registerActiveSessionRuntimeAccess(access: ActiveSessionRuntimeAccess | null): void {
  runtimeAccess = access;
}

export function beginLocalDatabaseResetBarrier(userId: string, serverDeviceId: string): () => void {
  const key = scopeKey(userId, serverDeviceId);
  resettingScopeCounts.set(key, (resettingScopeCounts.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (resettingScopeCounts.get(key) ?? 0) - 1;
    if (next <= 0) resettingScopeCounts.delete(key);
    else resettingScopeCounts.set(key, next);
  };
}

function isScopeResetting(userId: string, serverDeviceId: string): boolean {
  return (resettingScopeCounts.get(scopeKey(userId, serverDeviceId)) ?? 0) > 0;
}

function getMatchingActiveRuntime(userId: string, serverDeviceId: string): ActiveSessionRuntimeRepos | null {
  const active = runtimeAccess?.getActiveRuntime() ?? null;
  if (
    active
    && active.isCurrent()
    && active.identity.userId === userId
    && active.identity.serverDeviceId === serverDeviceId
  ) {
    return active;
  }
  return null;
}

function resolveScopedSqlDatabaseOrGuard(userId: string, serverDeviceId: string): ActiveSessionRuntimeRepos | null {
  if (isScopeResetting(userId, serverDeviceId)) {
    throw new SessionDatabaseFrozenError();
  }
  const active = runtimeAccess?.getActiveRuntime() ?? null;
  if (active && active.isCurrent()) {
    if (active.identity.userId === userId && active.identity.serverDeviceId === serverDeviceId) {
      return active;
    }
    throw new SessionDatabaseFrozenError();
  }
  if (runtimeAccess?.isScopeFrozenForCurrentContext(userId, serverDeviceId)) {
    throw new SessionDatabaseFrozenError();
  }
  return null;
}

export const getLocalSqlDatabase = (): LocalSqlDatabase => {
  if (!db) throw new Error('LOCAL_DATABASE_NOT_INITIALIZED');
  return db;
};

export const getScopedSqlDatabase = (userId: string, serverDeviceId: string): LocalSqlDatabase => {
  if (!db) throw new Error('LOCAL_DATABASE_NOT_INITIALIZED');
  const active = resolveScopedSqlDatabaseOrGuard(userId, serverDeviceId);
  if (active) return active.db;
  return db;
};

export const localDb = {
  async init(): Promise<LocalSqlDatabase> {
    db = await localDatabaseRuntime.initialize(async () => {
      if (isTauriEnvironment()) {
        const rawDatabase = await Database.load('sqlite:auralis.db') as LocalSqlDatabase;
        await initializeLocalDatabasePool();
        const loaded = serializeLocalSqlDatabase(rawDatabase, localSqlQueue);
        await loaded.execute('PRAGMA journal_mode = WAL');
        await loaded.execute('PRAGMA synchronous = NORMAL');
        await loaded.execute('PRAGMA temp_store = MEMORY');
        await loaded.execute('PRAGMA busy_timeout = 5000');
        await createVersionedLocalSchema(loaded);
        console.log('[SQLite PC] Database initialized and tables verified.');
        return loaded;
      }
      if (isNodeRuntime()) {
        const loaded = await createNodeSqliteDatabase();
        await createVersionedLocalSchema(loaded);
        return loaded;
      }
      throw new Error('DESKTOP_TAURI_REQUIRED');
    });
    return db;
  },
};

function getOrCreateScopedRepo<K extends Exclude<keyof ActiveSessionRuntimeRepos, 'identity' | 'db' | 'isCurrent'>>(
  userId: string,
  serverDeviceId: string,
  cachePrefix: string,
  runtimeKey: K,
  factory: (database: LocalSqlDatabase) => ActiveSessionRuntimeRepos[K],
): Promise<ActiveSessionRuntimeRepos[K]> {
  return (async () => {
    if (isScopeResetting(userId, serverDeviceId)) {
      throw new SessionDatabaseFrozenError();
    }
    const initialActive = getMatchingActiveRuntime(userId, serverDeviceId);
    const database = await localDb.init();
    if (isScopeResetting(userId, serverDeviceId)) {
      throw new SessionDatabaseFrozenError();
    }
    const currentActive = getMatchingActiveRuntime(userId, serverDeviceId);
    if (currentActive) return currentActive[runtimeKey];
    // If this call started inside an active session runtime that was disposed
    // during await localDb.init(), return that runtime's frozen repository
    // instead of falling back to an unfrozen bare DB repository.
    if (initialActive) return initialActive[runtimeKey];
    return localDatabaseRuntime.getOrCreate(
      `${cachePrefix}:${userId}:${serverDeviceId}`,
      () => factory(database),
    );
  })();
}

function getOrCreateResetRepo<T>(
  userId: string,
  serverDeviceId: string,
  cachePrefix: string,
  factory: (database: LocalSqlDatabase) => T,
): Promise<T> {
  return localDb.init().then((database) =>
    localDatabaseRuntime.getOrCreate(
      `${cachePrefix}:${userId}:${serverDeviceId}`,
      () => factory(database),
    ));
}

/** Returns the current owner/device-scoped resource repository. */
export function getLocalRepository(userId: string, serverDeviceId: string): Promise<LocalRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'repository',
    'localRepository',
    (database) => createLocalRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

/**
 * Returns the durable, user/device-isolated document job repository used by
 * the Tauri processing runtime. It intentionally shares the same initialized
 * SQLite connection as the rest of the local repository layer.
 */
export function getDocumentProcessingJobRepository(
  userId: string,
  serverDeviceId: string,
): Promise<DocumentProcessingJobRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'document-jobs',
    'documentProcessingJobRepository',
    (database) => new DocumentProcessingJobRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the owner/device-scoped derived overview cache on the shared DB. */
export function getOverviewRepository(userId: string, serverDeviceId: string): Promise<OverviewRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'overviews',
    'overviewRepository',
    (database) => new OverviewRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

/** Returns the durable, owner/device-scoped Pomodoro runtime and focus outbox. */
export function getFocusSessionRepository(userId: string, serverDeviceId: string): Promise<FocusSessionRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'focus-sessions',
    'focusRepository',
    (database) => new FocusSessionRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

/** Returns the owner/device-scoped LocalAssetRepository on the shared DB. */
export function getLocalAssetRepository(userId: string, serverDeviceId: string): Promise<LocalAssetRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'local-assets',
    'localAssetRepository',
    (database) => new LocalAssetRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

/** Returns the owner/device-scoped LocalParsedDocumentRepository on the shared DB. */
export function getLocalParsedDocumentRepository(
  userId: string,
  serverDeviceId: string,
): Promise<LocalParsedDocumentRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'local-parsed-docs',
    'localParsedDocumentRepository',
    (database) => new LocalParsedDocumentRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the cached owner/device-scoped ReviewRepository on the shared DB. */
export function getReviewRepository(
  userId: string,
  serverDeviceId: string,
): Promise<ReviewRepository> {
  return getOrCreateScopedRepo(
    userId,
    serverDeviceId,
    'reviews',
    'reviewRepository',
    (database) => new ReviewRepository(database),
  );
}

export function getLocalRepositoryForReset(userId: string, serverDeviceId: string): Promise<LocalRepository> {
  return getOrCreateResetRepo(
    userId,
    serverDeviceId,
    'repository',
    (database) => createLocalRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

export function getLocalAssetRepositoryForReset(
  userId: string,
  serverDeviceId: string,
): Promise<LocalAssetRepository> {
  return getOrCreateResetRepo(
    userId,
    serverDeviceId,
    'local-assets',
    (database) => new LocalAssetRepository(userId, serverDeviceId, { sql: database, schemaReady: Promise.resolve() }),
  );
}

export function getDocumentProcessingJobRepositoryForReset(
  userId: string,
  serverDeviceId: string,
): Promise<DocumentProcessingJobRepository> {
  return getOrCreateResetRepo(
    userId,
    serverDeviceId,
    'document-jobs',
    (database) => new DocumentProcessingJobRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

export function getLocalParsedDocumentRepositoryForReset(
  userId: string,
  serverDeviceId: string,
): Promise<LocalParsedDocumentRepository> {
  return getOrCreateResetRepo(
    userId,
    serverDeviceId,
    'local-parsed-docs',
    (database) => new LocalParsedDocumentRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}
