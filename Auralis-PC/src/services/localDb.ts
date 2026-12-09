import Database from '@tauri-apps/plugin-sql';
import {
  createLocalRepository,
  DocumentProcessingJobRepository,
  type LocalRepository,
} from '@/services/localRepository';
import { createVersionedLocalSchema, type LocalSqlDatabase } from '@/services/localSchema';
import { LocalDatabaseRuntime } from '@/services/localDatabaseRuntime';
import { LocalSqlQueue, serializeLocalSqlDatabase } from '@/services/localSqlQueue';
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

let db: LocalSqlDatabase | undefined;
let activeRuntimeProvider: (() => ActiveSessionRuntimeRepos | null) | null = null;
const localDatabaseRuntime = new LocalDatabaseRuntime<LocalSqlDatabase>();
const localSqlQueue = new LocalSqlQueue();

export function registerActiveSessionRuntimeProvider(
  provider: (() => ActiveSessionRuntimeRepos | null) | null,
): void {
  activeRuntimeProvider = provider;
}

function getMatchingActiveRuntime(userId: string, serverDeviceId: string): ActiveSessionRuntimeRepos | null {
  const active = activeRuntimeProvider?.() ?? null;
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

export const getLocalSqlDatabase = (): LocalSqlDatabase => {
  if (!db) throw new Error('LOCAL_DATABASE_NOT_INITIALIZED');
  return db;
};

export const getScopedSqlDatabase = (userId: string, serverDeviceId: string): LocalSqlDatabase => {
  if (!db) throw new Error('LOCAL_DATABASE_NOT_INITIALIZED');
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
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

/** Returns the current owner/device-scoped resource repository. */
export async function getLocalRepository(userId: string, serverDeviceId: string): Promise<LocalRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.localRepository;
  return localDatabaseRuntime.getOrCreate(
    `repository:${userId}:${serverDeviceId}`,
    () => createLocalRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/**
 * Returns the durable, user/device-isolated document job repository used by
 * the Tauri processing runtime. It intentionally shares the same initialized
 * SQLite connection as the rest of the local repository layer.
 */
export async function getDocumentProcessingJobRepository(
  userId: string,
  serverDeviceId: string,
): Promise<DocumentProcessingJobRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.documentProcessingJobRepository;
  return localDatabaseRuntime.getOrCreate(
    `document-jobs:${userId}:${serverDeviceId}`,
    () => new DocumentProcessingJobRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the owner/device-scoped derived overview cache on the shared DB. */
export async function getOverviewRepository(userId: string, serverDeviceId: string): Promise<OverviewRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.overviewRepository;
  return localDatabaseRuntime.getOrCreate(
    `overviews:${userId}:${serverDeviceId}`,
    () => new OverviewRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the durable, owner/device-scoped Pomodoro runtime and focus outbox. */
export async function getFocusSessionRepository(userId: string, serverDeviceId: string): Promise<FocusSessionRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.focusRepository;
  return localDatabaseRuntime.getOrCreate(
    `focus-sessions:${userId}:${serverDeviceId}`,
    () => new FocusSessionRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the owner/device-scoped LocalAssetRepository on the shared DB. */
export async function getLocalAssetRepository(userId: string, serverDeviceId: string): Promise<LocalAssetRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.localAssetRepository;
  return localDatabaseRuntime.getOrCreate(
    `local-assets:${userId}:${serverDeviceId}`,
    () => new LocalAssetRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the owner/device-scoped LocalParsedDocumentRepository on the shared DB. */
export async function getLocalParsedDocumentRepository(
  userId: string,
  serverDeviceId: string,
): Promise<LocalParsedDocumentRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.localParsedDocumentRepository;
  return localDatabaseRuntime.getOrCreate(
    `local-parsed-docs:${userId}:${serverDeviceId}`,
    () => new LocalParsedDocumentRepository(userId, serverDeviceId, {
      sql: database,
      schemaReady: Promise.resolve(),
    }),
  );
}

/** Returns the cached owner/device-scoped ReviewRepository on the shared DB. */
export async function getReviewRepository(
  userId: string,
  serverDeviceId: string,
): Promise<ReviewRepository> {
  const database = await localDb.init();
  const active = getMatchingActiveRuntime(userId, serverDeviceId);
  if (active) return active.reviewRepository;
  return localDatabaseRuntime.getOrCreate(
    `reviews:${userId}:${serverDeviceId}`,
    () => new ReviewRepository(database),
  );
}
