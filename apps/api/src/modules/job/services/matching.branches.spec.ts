import { MatchingService } from './matching.service'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'

describe('MatchingService (all branches)', () => {
  const taxonomy = new TaxonomyNormalizerService()
  taxonomy.load([])
  let jobRepo: { findJobById: jest.Mock }
  let matchRepo: { calculateSemanticScore: jest.Mock }
  let svc: MatchingService
  const job = (over: Record<string, any> = {}) => ({
    id: 'j',
    title: 'Software Engineer',
    requiredSkills: ['React'],
    preferredSkills: [],
    technologies: [],
    seniorityLevel: 'mid',
    locationType: 'remote',
    postedAt: new Date(),
    embedding: [1],
    ...over,
  })

  beforeEach(() => {
    jobRepo = { findJobById: jest.fn().mockResolvedValue(job()) }
    matchRepo = { calculateSemanticScore: jest.fn().mockResolvedValue(0.8) }
    svc = new MatchingService(matchRepo as any, jobRepo as any, taxonomy)
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined)
  })

  it('returns null for a missing job', async () => {
    jobRepo.findJobById.mockResolvedValueOnce(null)
    await expect(svc.computeMatchScore('x', {})).resolves.toBeNull()
  })

  it('uses a neutral semantic score when either side lacks an embedding', async () => {
    const r = await svc.computeMatchScore('j', { skills: ['React'] })
    expect(r.semanticScore).toBe(0.5)
    jobRepo.findJobById.mockResolvedValueOnce(job({ embedding: null }))
    expect((await svc.computeMatchScore('j', { embedding: [1] })).semanticScore).toBe(0.5)
  })

  it.each([
    [0.9, 'Exceptional'],
    [0.75, 'Strong functional'],
    [0.5, 'Moderate'],
  ])('semantic %f is described as %s', async (score, phrase) => {
    matchRepo.calculateSemanticScore.mockResolvedValueOnce(score)
    const r = await svc.computeMatchScore('j', { embedding: [1], skills: [] })
    expect(r.matchReasons[0].description).toContain(phrase)
  })

  it('handles skills as objects or strings, and missing lists on both sides', async () => {
    const r = await svc.computeMatchScore('j', {
      skills: [{ name: 'react' }],
      technologies: ['Go'],
    })
    expect(r.matchedSkills).toEqual(['React'])
    jobRepo.findJobById.mockResolvedValueOnce(
      job({ requiredSkills: null, preferredSkills: null, technologies: null }),
    )
    const empty = await svc.computeMatchScore('j', {})
    expect(empty.keywordScore).toBeCloseTo(0.2)
    expect(empty.missingRequiredSkills).toEqual([])
  })

  it('reports level fit in the reasons', async () => {
    const r = await svc.computeMatchScore('j', {
      totalYoe: 2.5,
      targetRoles: ['Backend Developer'],
    })
    expect(r.matchReasons.find((x: any) => x.factor === 'Seniority Check').description).toContain(
      'Matches',
    )
    jobRepo.findJobById.mockResolvedValueOnce(job({ seniorityLevel: 'staff' }))
    const off = await svc.computeMatchScore('j', { totalYoe: 2.5 })
    expect(off.matchReasons.find((x: any) => x.factor === 'Seniority Check').description).toContain(
      'variance',
    )
  })

  describe('calculateSeniorityScore', () => {
    const score = (level: any, roles: any, yoe: any) =>
      (svc as any).calculateSeniorityScore(level, roles, yoe)
    it.each([
      ['junior', null, 1, 1],
      ['mid', [], 3, 1],
      ['senior', null, 6, 1],
      ['staff', null, 9, 1],
      ['staff', ['Engineering Lead'], 3, 1],
      ['staff', ['Engineering Manager'], 3, 1],
      ['director', null, null, 0.1],
      ['unknown', null, 3, 0.5],
      [null, null, 3, 0.5],
      ['wizard', null, 3, 0.5],
    ])('%s with roles %j and %s yrs → %f', (level, roles, yoe, expected) => {
      expect(score(level, roles, yoe)).toBeCloseTo(expected)
    })
  })

  describe('calculateLocationScore', () => {
    const loc = (job: string, pref: string) => (svc as any).calculateLocationScore(job, pref)
    it.each([
      ['onsite', 'ANY', 1],
      ['remote', 'remote', 1],
      ['hybrid', 'remote', 0.5],
      ['onsite', 'remote', 0],
      ['hybrid', 'hybrid', 1],
      ['remote', 'hybrid', 0.7],
      ['onsite', 'hybrid', 0.3],
      ['onsite', 'onsite', 1],
      ['hybrid', 'onsite', 0.6],
      ['remote', 'onsite', 0.2],
      ['remote', 'other', 0.5],
    ])('job %s, pref %s → %f', (job, pref, expected) => expect(loc(job, pref)).toBe(expected))

    it('defaults the preference to any', async () => {
      expect((await svc.computeMatchScore('j', {})).locationScore).toBe(1)
    })
  })

  describe('calculateFreshnessScore', () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600 * 1000)
    const fresh = (d: any) => (svc as any).calculateFreshnessScore(d)
    it.each([
      [1, 1],
      [48, 0.8],
      [100, 0.6],
      [200, 0.4],
      [500, 0.2],
    ])('%i hours old → %f', (h, expected) => expect(fresh(hoursAgo(h))).toBe(expected))
    it('is neutral without a date and falls back to scrapedAt', async () => {
      expect(fresh(null)).toBe(0.5)
      jobRepo.findJobById.mockResolvedValueOnce(job({ postedAt: null, scrapedAt: hoursAgo(1) }))
      expect((await svc.computeMatchScore('j', {})).freshnessScore).toBe(1)
    })
  })

  describe('role fit', () => {
    const fit = (title: any, roles: any) => (svc as any).calculateRoleFit(title, roles)
    it('treats an empty target list as engineering', () =>
      expect(fit('Account Executive', [])).toBe(0.5))
    it('does not penalize when targets are not engineering', () =>
      expect(fit('Account Executive', ['Sales Lead'])).toBe(1))
    it('handles missing title and roles', () => {
      expect(fit(undefined, undefined)).toBe(0.5)
      expect((svc as any).calculateRoleTypeFactor(undefined, undefined, undefined)).toBe(1)
      expect((svc as any).calculateRoleTypeFactor('Backend Intern', [], undefined)).toBe(1)
    })
  })
})
