import { LocalSqlQueue, serializeLocalSqlDatabase } from '@/services/localSqlQueue'
import type { LocalSqlDatabase } from '@/services/localSchema'

type NodeProcessLike = { versions?: { node?: string } }

interface NodeSqliteStatement {
  run(...args: unknown[]): unknown
  all(...args: unknown[]): Record<string, unknown>[]
}

interface NodeSqliteDatabaseSync {
  exec(sql: string): void
  prepare(sql: string): NodeSqliteStatement
  close(): void
}

export function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: NodeProcessLike }).process
  return Boolean(proc?.versions?.node)
}

function normalizeBindValue(value: unknown): unknown {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

export function bindPositionalSql(
  sql: string,
  bindValues: readonly unknown[] = [],
): { sql: string; params: unknown[] } {
  const params: unknown[] = []
  let hasDollar = false
  const normalized = sql.replace(/\$(\d+)/g, (_match, rawIndex: string) => {
    hasDollar = true
    const index = Number.parseInt(rawIndex, 10) - 1
    params.push(normalizeBindValue(bindValues[index]))
    return '?'
  })
  return {
    sql: normalized,
    params: hasDollar ? params : bindValues.map(normalizeBindValue),
  }
}

export async function createNodeSqliteDatabase(): Promise<LocalSqlDatabase> {
  const specifier = `node:${'sqlite'}`
  const sqliteModule = (await import(/* @vite-ignore */ specifier)) as {
    DatabaseSync: new (location: string) => NodeSqliteDatabaseSync
  }
  const database = new sqliteModule.DatabaseSync(':memory:')
  database.exec('PRAGMA foreign_keys = ON')
  const raw: LocalSqlDatabase = {
    async execute(sql, bindValues = []) {
      const bound = bindPositionalSql(sql, bindValues)
      return database.prepare(bound.sql).run(...bound.params)
    },
    async select<T>(sql: string, bindValues: unknown[] = []): Promise<T[]> {
      const bound = bindPositionalSql(sql, bindValues)
      return database.prepare(bound.sql).all(...bound.params) as T[]
    },
  }
  return serializeLocalSqlDatabase(raw, new LocalSqlQueue())
}
