import { OpportunityScoreService } from './opportunity-score.service'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('OpportunityScoreService (all signals)', () => {
  let m: ReturnType<typeof createDbMock>
  let jobRepo: { findJobById: jest.Mock }
  let matchRepo: { findMatch: jest.Mock }
  let svc: OpportunityScoreService

  const job = (over: Record<string, any> = {}) => ({
    id: 'j1',
    companyId: 'c1',
    title: 'Software Engineer',
    location: 'Bengaluru, India',
    locationType: 'remote',
    descriptionText: '',
    ...over,
  })
  const profile = (over: Record<string, any> = {}) => ({
    id: 'p1',
    userId: 'u1',
    location: 'Hyderabad',
    totalYoe: 2,
    ...over,
  })

  beforeEach(() => {
    m = createDbMock()
    jobRepo = { findJobById: jest.fn().mockResolvedValue(job()) }
    matchRepo = {
      findMatch: jest.fn().mockResolvedValue({ overallScore: 0.7, freshnessScore: 0.6 }),
    }
    svc = new OpportunityScoreService(m.db, jobRepo as any, matchRepo as any)
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined)
  })

  /** Queue company intel then user preferences for the next computation */
  const run = async (opts: { job?: any; profile?: any; intel?: any; prefs?: any } = {}) => {
    if (opts.job) jobRepo.findJobById.mockResolvedValueOnce(opts.job)
    m.queue(opts.intel ? [opts.intel] : [], opts.prefs ? [opts.prefs] : [])
    return svc.computeOpportunityScore('j1', opts.profile ?? profile())
  }

  it('returns null when the job or match is missing', async () => {
    jobRepo.findJobById.mockResolvedValueOnce(null)
    await expect(svc.computeOpportunityScore('x', profile())).resolves.toBeNull()
    matchRepo.findMatch.mockResolvedValueOnce(null)
    await expect(svc.computeOpportunityScore('j1', profile())).resolves.toBeNull()
  })

  describe('salary', () => {
    it.each([
      [{ salaryMin: 150000, salaryMax: 150000 }, { salaryMin: 100000 }, 1],
      [{ salaryMax: 100000 }, { salaryMin: 100000 }, 1 / 1.5],
      [{ salaryMin: 50000 }, undefined, 0.5 / 1.5],
    ])('job %j with prefs %j → signal %f', async (salary, prefs, expected) => {
      const r = await run({ job: job(salary), prefs })
      expect(r.salarySignal).toBeCloseTo(expected, 4)
    })

    it('treats a single posted bound as the midpoint (not half of it)', async () => {
      const r = await run({ job: job({ salaryMax: 150000 }), prefs: { salaryMin: 100000 } })
      expect(r.salarySignal).toBeCloseTo(1, 4)
    })

    it('falls back to the profile minimum, then 100k', async () => {
      const r1 = await run({
        job: job({ salaryMin: 200000 }),
        profile: profile({ salaryMin: 200000 }),
      })
      expect(r1.salarySignal).toBeCloseTo(1 / 1.5, 4)
    })

    it('is neutral when unlisted', async () => {
      expect((await run()).salarySignal).toBe(0.5)
    })
  })

  describe('company quality and hiring velocity', () => {
    it.each([
      [5, 0.4],
      [30, 0.55],
      [150, 0.7],
      [400, 0.8],
      [900, 0.85],
      [5000, 0.75],
    ])('employee count %i → size score %f', async (employeeCount, size) => {
      const r = await run({ intel: { employeeCount, fundingStage: 'seed', glassdoorRating: 3.5 } })
      expect(r.companyQualitySignal).toBeCloseTo(0.5 * 0.4 + 0.5 * 0.3 + size * 0.3, 4)
    })

    it('uses neutral sub-scores for unknown or missing data', async () => {
      const r = await run({ intel: { fundingStage: 'mystery_round' } })
      expect(r.companyQualitySignal).toBeCloseTo(0.5, 4)
      const r2 = await run({ intel: {} })
      expect(r2.companyQualitySignal).toBeCloseTo(0.5, 4)
      expect(r2.hiringVelocitySignal).toBe(0.5)
    })

    it('clamps Glassdoor ratings to [0, 1]', async () => {
      const high = await run({ intel: { glassdoorRating: 6 } })
      const low = await run({ intel: { glassdoorRating: 1 } })
      expect(high.companyQualitySignal).toBeCloseTo(0.5 * 0.4 + 1 * 0.3 + 0.5 * 0.3, 4)
      expect(low.companyQualitySignal).toBeCloseTo(0.5 * 0.4 + 0 * 0.3 + 0.5 * 0.3, 4)
    })

    it.each([
      ['growing', 1],
      ['Stable', 0.6],
      ['shrinking', 0.2],
      ['weird', 0.5],
    ])('velocity %s → %f', async (hiringVelocity, expected) => {
      expect((await run({ intel: { hiringVelocity } })).hiringVelocitySignal).toBe(expected)
    })
  })

  describe('remote preference', () => {
    it.each([
      ['any', 'onsite', 0.7],
      ['remote', 'remote', 1],
      ['remote', 'hybrid', 0.6],
      ['remote', 'onsite', 0.1],
      ['hybrid', 'hybrid', 1],
      ['hybrid', 'remote', 0.8],
      ['hybrid', 'onsite', 0.3],
      ['onsite', 'onsite', 1],
      ['onsite', 'hybrid', 0.7],
      ['onsite', 'remote', 0.5],
      ['unexpected', 'remote', 0.5],
    ])('prefers %s, job %s → %f', async (pref, locationType, expected) => {
      const r = await run({ job: job({ locationType }), prefs: { remotePreference: pref } })
      expect(r.remoteSignal).toBe(expected)
    })

    it('falls back to the profile preference, then any; unknown job type', async () => {
      expect((await run({ profile: profile({ remotePreference: 'remote' }) })).remoteSignal).toBe(1)
      expect((await run({ job: job({ locationType: null }) })).remoteSignal).toBe(0.7)
    })
  })

  it('applies a full custom weight set', async () => {
    const weights = {
      matchWeight: 0,
      salaryWeight: 0,
      companyQualityWeight: 0,
      hiringVelocityWeight: 0,
      remoteWeight: 1,
      freshnessWeight: 0,
    }
    const r = await run({ prefs: { opportunityWeights: weights, remotePreference: 'remote' } })
    expect(r.opportunityScore).toBe(100)
  })

  it('falls back to default weights for keys missing from a saved weight set', async () => {
    const withEmpty = await run({ prefs: { opportunityWeights: {} } })
    const withDefaults = await run()
    expect(withEmpty.opportunityScore).toBe(withDefaults.opportunityScore)
  })

  it('uses custom weights from preferences and defaults for missing ones', async () => {
    const r = await run({ prefs: { opportunityWeights: { matchWeight: 1 } } })
    expect(r.weightsSnapshot).toEqual({ matchWeight: 1 })
  })

  describe('ranking gates and their reasons', () => {
    const reason = (r: any, factor: string) =>
      r.opportunityBoostReasons.find((x: any) => x.factor === factor)

    it('in-country, within level → both boosts', async () => {
      const r = await run({ job: job({ descriptionText: '1+ years of experience' }) })
      expect(r).toMatchObject({
        eligibility: 'in_country',
        eligibilityFactor: 1,
        experienceFactor: 1,
        requiredYears: 1,
      })
      expect(reason(r, 'Location Eligibility').direction).toBe('boost')
      expect(reason(r, 'Experience Fit').direction).toBe('boost')
    })

    it('unspecified remote and a slight stretch → both neutral', async () => {
      const r = await run({
        job: job({ location: 'Remote', descriptionText: '3+ years of experience' }),
      })
      expect(r.eligibility).toBe('remote_unspecified')
      expect(reason(r, 'Location Eligibility').direction).toBe('neutral')
      expect(reason(r, 'Experience Fit').direction).toBe('neutral')
    })

    it('restricted remote and well above level → both drags and a much lower score', async () => {
      const ok = await run()
      const r = await run({ job: job({ location: 'Remote - USA', title: 'Staff Engineer' }) })
      expect(reason(r, 'Location Eligibility').direction).toBe('drag')
      expect(reason(r, 'Experience Fit').direction).toBe('drag')
      expect(r.opportunityScore).toBeLessThan(ok.opportunityScore * 0.1)
    })

    it('unknown candidate location / years / requirement → neutral reasons, no penalty', async () => {
      const r = await run({ profile: profile({ location: null, totalYoe: null }) })
      expect(r.eligibility).toBe('no_candidate_location')
      expect(reason(r, 'Location Eligibility').direction).toBe('neutral')
      expect(reason(r, 'Experience Fit').direction).toBe('neutral')
      expect(r.eligibilityFactor * r.experienceFactor).toBe(1)
    })
  })
})
