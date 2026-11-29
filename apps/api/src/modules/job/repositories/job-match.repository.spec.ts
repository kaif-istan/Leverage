import { JobMatchRepository } from './job-match.repository'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('JobMatchRepository', () => {
  let m: ReturnType<typeof createDbMock>
  let repo: JobMatchRepository

  beforeEach(() => {
    m = createDbMock()
    repo = new JobMatchRepository(m.db)
  })

  describe('calculateSemanticScore', () => {
    it('returns the cosine similarity', async () => {
      m.queue([{ score: 0.72 }])
      await expect(repo.calculateSemanticScore('j1', [0.1, 0.2])).resolves.toBe(0.72)
    })
    it('clamps negative similarity to 0', async () => {
      m.queue([{ score: -0.2 }])
      await expect(repo.calculateSemanticScore('j1', [1])).resolves.toBe(0)
    })
    it.each([[[]], [[{ score: NaN }]], [[{}]]])(
      'returns 0 when there is no usable score (%j)',
      async (rows) => {
        m.queue(rows)
        await expect(repo.calculateSemanticScore('j1', [1])).resolves.toBe(0)
      },
    )
  })

  it('findMatch returns the row or null', async () => {
    m.queue([{ id: 'm1' }], [])
    await expect(repo.findMatch('j1', 'p1')).resolves.toEqual({ id: 'm1' })
    await expect(repo.findMatch('j1', 'p1')).resolves.toBeNull()
  })

  it('upsertMatch updates everything except the key columns on conflict', async () => {
    await repo.upsertMatch({ jobId: 'j1', profileId: 'p1', overallScore: 0.8 } as any)
    const conflict = m.calls('onConflictDoUpdate')[0]![0] as any
    expect(conflict.set).toEqual({ overallScore: 0.8 })
  })

  it('recomputeGlobalRanks runs a ROW_NUMBER update in a transaction', async () => {
    await repo.recomputeGlobalRanks('p1')
    expect(m.calls('transaction')).toHaveLength(1)
    expect(m.calls('execute')).toHaveLength(1)
  })

  it('findAllMatchesForProfile returns rows', async () => {
    m.queue([{ id: 'm1' }])
    await expect(repo.findAllMatchesForProfile('p1')).resolves.toEqual([{ id: 'm1' }])
  })
})
