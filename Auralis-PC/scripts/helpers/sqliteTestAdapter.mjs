import { DatabaseSync } from 'node:sqlite'

class InlineSqlQueue {
  constructor() {
    this.tail = Promise.resolve()
  }

  enqueue(operation) {
    const running = this.tail.then(operation, operation)
    this.tail = running.then(() => undefined, () => undefined)
    return running
  }
}

export function normalizeBindValue(value) {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

export function bindPositionalSql(sql, bindValues = []) {
  const params = []
  let hasDollar = false
  const normalized = sql.replace(/\$(\d+)/g, (_match, rawIndex) => {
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

export function createRawTestSqlite() {
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  const queue = new InlineSqlQueue()
  const driver = {
    raw,
    async execute(sql, bindValues = []) {
      const bound = bindPositionalSql(sql, bindValues)
      return raw.prepare(bound.sql).run(...bound.params)
    },
    async select(sql, bindValues = []) {
      const bound = bindPositionalSql(sql, bindValues)
      return raw.prepare(bound.sql).all(...bound.params)
    },
  }
  return {
    raw,
    execute: (sql, bindValues = []) => queue.enqueue(() => driver.execute(sql, bindValues)),
    select: (sql, bindValues = []) => queue.enqueue(() => driver.select(sql, bindValues)),
    transaction: (operation) => queue.enqueue(async () => {
      await driver.execute('BEGIN IMMEDIATE')
      try {
        const result = await operation(driver)
        await driver.execute('COMMIT')
        return result
      } catch (error) {
        try {
          await driver.execute('ROLLBACK')
        } catch {
          // ignore secondary rollback errors
        }
        throw error
      }
    }),
    close: () => raw.close(),
  }
}

export async function createTestSqlDatabase() {
  const db = createRawTestSqlite()
  const { createVersionedLocalSchema } = await import('../../src/services/localSchema.ts')
  await createVersionedLocalSchema(db)
  return db
}
