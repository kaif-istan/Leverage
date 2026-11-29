/**
 * Chainable Drizzle mock for unit tests.
 *
 * Every builder method (select/from/where/insert/values/update/set/returning/
 * leftJoin/orderBy/limit/offset/onConflictDoUpdate/execute…) returns another
 * chain, and awaiting a chain resolves to the next queued result (default []).
 * Queue an Error to make that query reject. `transaction(cb)` runs cb with the
 * same mock.
 *
 *   const db = createDbMock()
 *   db.queue([{ id: '1' }], [])          // results for the next two awaited queries
 *   await repo.doThing()
 *   expect(db.calls('insert')).toHaveLength(1)
 */
export interface DbMock {
  /** The object to inject as DRIZZLE_TOKEN */
  db: any
  /** Queue results for subsequent awaited queries, in order */
  queue: (...results: unknown[]) => void
  /** Recorded calls to a builder method, each with its arguments */
  calls: (method: string) => unknown[][]
  /** Number of queued results not yet consumed */
  pending: () => number
}

export function createDbMock(): DbMock {
  const results: unknown[] = []
  const recorded: Array<{ method: string; args: unknown[] }> = []

  const chain = (): any =>
    new Proxy(function () {}, {
      get(_target, prop) {
        if (prop === 'then') {
          // Consume a result only when awaited, not when something merely checks for `then`
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
            const value = results.length ? results.shift() : []
            return value instanceof Error ? reject(value) : resolve(value)
          }
        }
        if (prop === 'transaction') {
          return async (cb: (tx: any) => unknown) => {
            recorded.push({ method: 'transaction', args: [] })
            return cb(db)
          }
        }
        return (...args: unknown[]) => {
          recorded.push({ method: String(prop), args })
          return chain()
        }
      },
    })

  const db = chain()
  return {
    db,
    queue: (...r) => results.push(...r),
    calls: (method) => recorded.filter((c) => c.method === method).map((c) => c.args),
    pending: () => results.length,
  }
}
