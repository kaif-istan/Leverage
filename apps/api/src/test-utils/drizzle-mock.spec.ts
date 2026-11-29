import { createDbMock } from './drizzle-mock'

describe('createDbMock', () => {
  it('resolves queued results in order and defaults to []', async () => {
    const m = createDbMock()
    m.queue([{ id: 1 }], new Error('boom'))
    expect(await m.db.select().from('t').where('x')).toEqual([{ id: 1 }])
    await expect(async () => await m.db.update('t').set({})).rejects.toThrow('boom')
    expect(await m.db.select().from('t')).toEqual([])
    expect(m.calls('from')).toEqual([['t'], ['t']])
    expect(m.pending()).toBe(0)
  })

  it('runs transactions with the same mock', async () => {
    const m = createDbMock()
    m.queue([{ ok: true }])
    const out = await m.db.transaction(async (tx: any) => tx.insert('t').values({}))
    expect(out).toEqual([{ ok: true }])
    expect(m.calls('transaction')).toHaveLength(1)
  })
})
