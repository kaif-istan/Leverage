import { PgDialect } from 'drizzle-orm/pg-core'
import { JobRepository } from './job.repository'

const dialect = new PgDialect()
const toSql = (cond: any) => dialect.sqlToQuery(cond).sql
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('JobRepository', () => {
  let m: ReturnType<typeof createDbMock>
  let repo: JobRepository

  beforeEach(() => {
    m = createDbMock()
    repo = new JobRepository(m.db)
  })

  it.each([
    ['findProfileByUserId', [{ id: 'p1' }], { id: 'p1' }],
    ['findProfileByUserId', [], null],
    ['findPreferencesByUserId', [{ userId: 'u1' }], { userId: 'u1' }],
    ['findPreferencesByUserId', [], null],
  ])('%s returns the row or null', async (method, rows, expected) => {
    m.queue(rows)
    await expect((repo as any)[method]('u1')).resolves.toEqual(expected)
  })

  it('updatePreferences upserts on userId', async () => {
    await repo.updatePreferences('u1', {
      opportunityWeights: { matchWeight: 1 },
      salaryMin: 5,
      remotePreference: 'remote',
    })
    expect(m.calls('values')[0]![0]).toMatchObject({
      userId: 'u1',
      salaryMin: 5,
      remotePreference: 'remote',
    })
    expect((m.calls('onConflictDoUpdate')[0]![0] as any).set).toMatchObject({ salaryMin: 5 })
  })

  describe('findJobs', () => {
    const base = { page: 2, limit: 10, profileId: 'p1' }
    const whereArg = () => m.calls('where').map((a) => toSql(a[0]))

    it('returns data and total with default sort and personalized filters', async () => {
      m.queue([{ value: 42 }], [{ id: 'j1' }])
      await expect(repo.findJobs({ ...base, level: 'mine', eligibleOnly: true })).resolves.toEqual({
        data: [{ id: 'j1' }],
        total: 42,
      })
      expect(m.calls('offset')[0]).toEqual([10])
      expect(m.calls('limit')[0]).toEqual([10])
      // count query and data query use the same where clause
      expect(whereArg()[0]).toEqual(whereArg()[1])
      expect(whereArg()[0]).toContain('"job_matches"."experience_factor" >= $')
      expect(whereArg()[0]).toContain('"job_matches"."eligibility_factor" > $')
    })

    it('treats a missing count as 0 and applies every optional filter', async () => {
      m.queue([], [])
      await expect(
        repo.findJobs({
          ...base,
          search: 'react',
          locationType: 'remote',
          level: 'stretch',
          eligibleOnly: false,
        }),
      ).resolves.toEqual({ data: [], total: 0 })
      const where = whereArg()[0]!
      expect(where).toContain('"jobs"."location_type" = $')
      expect(where).toContain('ilike')
      expect(where).not.toContain('experience_factor')
      expect(where).not.toContain('eligibility_factor')
    })

    it('adds more conditions for my-level + eligible-only than for stretch + all', async () => {
      m.queue([], [])
      await repo.findJobs({ ...base, level: 'mine', eligibleOnly: true })
      const strict = whereArg()[0]!.length
      m.queue([], [])
      await repo.findJobs({ ...base, level: 'stretch', eligibleOnly: false })
      expect(strict).toBeGreaterThan(whereArg()[2]!.length)
    })

    it.each([
      'overallScore',
      'postedAt',
      'salary',
      'opportunityRank',
      'opportunityScore',
      undefined,
    ])('sorts by %s', async (sort) => {
      m.queue([], [])
      await repo.findJobs({ ...base, sort })
      expect(m.calls('orderBy')).toHaveLength(1)
      expect(m.calls('orderBy')[0]).toHaveLength(3)
    })
  })

  it.each([
    ['findJobDetail', [{ id: 'j1' }], { id: 'j1' }],
    ['findJobDetail', [], null],
    ['findJobById', [{ id: 'j1' }], { id: 'j1' }],
    ['findJobById', [], null],
  ])('%s returns the row or null', async (method, rows, expected) => {
    m.queue(rows)
    await expect((repo as any)[method]('j1', 'p1')).resolves.toEqual(expected)
  })

  it('findActiveJobIds maps rows to ids', async () => {
    m.queue([{ id: 'a' }, { id: 'b' }])
    await expect(repo.findActiveJobIds()).resolves.toEqual(['a', 'b'])
  })
})
