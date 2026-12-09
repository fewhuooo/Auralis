import type { LocalSqlDatabase } from './types.ts'

export class SessionDatabaseFrozenError extends Error {
  readonly code = 'SESSION_DATABASE_FROZEN'

  constructor(message = 'SESSION_DATABASE_FROZEN') {
    super(message)
    this.name = 'SessionDatabaseFrozenError'
  }
}

export type FreezableDatabaseState = 'active' | 'draining' | 'frozen'

export class FreezableSqlDatabase implements LocalSqlDatabase {
  private readonly source: LocalSqlDatabase | (() => Promise<LocalSqlDatabase>)
  private resolved: LocalSqlDatabase | null = null
  private resolving: Promise<LocalSqlDatabase> | null = null
  private state: FreezableDatabaseState = 'active'
  private inFlightCount = 0
  private drainResolvers: Array<() => void> = []

  constructor(source: LocalSqlDatabase | (() => Promise<LocalSqlDatabase>)) {
    this.source = source
  }

  getState(): FreezableDatabaseState {
    return this.state
  }

  isFrozen(): boolean {
    return this.state !== 'active'
  }

  private enterOp(): void {
    if (this.state !== 'active') {
      throw new SessionDatabaseFrozenError()
    }
    this.inFlightCount += 1
  }

  private leaveOp(): void {
    if (this.inFlightCount > 0) {
      this.inFlightCount -= 1
    }
    if (this.inFlightCount === 0 && this.state === 'draining') {
      this.state = 'frozen'
      const resolvers = this.drainResolvers.splice(0)
      for (const resolve of resolvers) {
        resolve()
      }
    }
  }

  private async resolveInner(): Promise<LocalSqlDatabase> {
    if (this.resolved) return this.resolved
    if (typeof this.source !== 'function') {
      this.resolved = this.source
      return this.resolved
    }
    if (!this.resolving) {
      this.resolving = this.source().then(
        (database) => {
          this.resolved = database
          this.resolving = null
          return database
        },
        (error) => {
          this.resolving = null
          throw error
        },
      )
    }
    return this.resolving
  }

  async execute(sql: string, bindValues?: unknown[]): Promise<unknown> {
    this.enterOp()
    try {
      const database = await this.resolveInner()
      if (this.state !== 'active') throw new SessionDatabaseFrozenError()
      return await database.execute(sql, bindValues)
    } finally {
      this.leaveOp()
    }
  }

  async select<T>(sql: string, bindValues?: unknown[]): Promise<T[]> {
    this.enterOp()
    try {
      const database = await this.resolveInner()
      if (this.state !== 'active') throw new SessionDatabaseFrozenError()
      return await database.select<T>(sql, bindValues)
    } finally {
      this.leaveOp()
    }
  }

  async transaction<T>(operation: (transaction: LocalSqlDatabase) => Promise<T>): Promise<T> {
    this.enterOp()
    try {
      const database = await this.resolveInner()
      if (this.state !== 'active') throw new SessionDatabaseFrozenError()
      const wrapTx = (rawTx: LocalSqlDatabase): LocalSqlDatabase => ({
        execute: async (sql, bindValues) => {
          if (this.state !== 'active') throw new SessionDatabaseFrozenError()
          return await rawTx.execute(sql, bindValues)
        },
        select: async <U>(sql: string, bindValues?: unknown[]) => {
          if (this.state !== 'active') throw new SessionDatabaseFrozenError()
          return await rawTx.select<U>(sql, bindValues)
        },
      })
      if (database.transaction) {
        return await database.transaction(async (rawTx) => {
          if (this.state !== 'active') throw new SessionDatabaseFrozenError()
          const result = await operation(wrapTx(rawTx))
          if (this.state !== 'active') throw new SessionDatabaseFrozenError()
          return result
        })
      }
      await database.execute('BEGIN IMMEDIATE')
      try {
        if (this.state !== 'active') throw new SessionDatabaseFrozenError()
        const result = await operation(wrapTx(database))
        if (this.state !== 'active') throw new SessionDatabaseFrozenError()
        await database.execute('COMMIT')
        return result
      } catch (error) {
        // Bypass frozen check intentionally so an interrupted transaction rolls back cleanly.
        await database.execute('ROLLBACK').catch(() => undefined)
        throw error
      }
    } finally {
      this.leaveOp()
    }
  }

  disposeAndDrain(): Promise<void> {
    if (this.state === 'frozen') return Promise.resolve()
    if (this.inFlightCount === 0) {
      this.state = 'frozen'
      return Promise.resolve()
    }
    this.state = 'draining'
    return new Promise<void>((resolve) => {
      if (this.state === 'frozen' || this.inFlightCount === 0) {
        this.state = 'frozen'
        resolve()
        return
      }
      this.drainResolvers.push(resolve)
    })
  }
}
