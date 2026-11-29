import { ExplanationBuilder } from './explanation-builder'

describe('ExplanationBuilder.buildMatchExplanation', () => {
  it.each([
    [0.9, 'Excellent'],
    [0.75, 'Very strong'],
    [0.5, 'Moderate'],
  ])('semantic %f → %s', (semanticScore, phrase) => {
    const [semantic] = ExplanationBuilder.buildMatchExplanation({
      semanticScore,
      keywordScore: 0.5,
      seniorityScore: 1,
      matchedSkills: ['a'],
    })
    expect(semantic!.description).toContain(phrase)
  })

  it('describes skills and seniority', () => {
    const r = ExplanationBuilder.buildMatchExplanation({
      semanticScore: 0.5,
      keywordScore: 0.6,
      seniorityScore: 0.5,
      matchedSkills: ['a', 'b'],
    })
    expect(r[1]!.description).toContain('2 of your target skills')
    expect(r[2]!.description).toContain('vary slightly')
    const ok = ExplanationBuilder.buildMatchExplanation({
      semanticScore: 0.5,
      keywordScore: 0.6,
      seniorityScore: 0.95,
      matchedSkills: [],
    })
    expect(ok[2]!.description).toContain('Matches your target seniority')
  })
})

describe('ExplanationBuilder.buildOpportunityExplanation', () => {
  const base = {
    salarySignal: 0.5,
    companyQualitySignal: 0.5,
    hiringVelocitySignal: 0.5,
    remoteSignal: 0.5,
    freshnessSignal: 0.5,
    job: {},
    companyIntel: null,
    preferences: {},
  }
  const factors = (r: any[]) => r.map((x) => `${x.factor}:${x.direction}`)

  it('marks unlisted salary as neutral and adds nothing else for neutral signals', () => {
    expect(factors(ExplanationBuilder.buildOpportunityExplanation(base))).toEqual([
      'Salary Attractiveness:neutral',
    ])
  })

  it('boosts high salaries (with and without a percentage)', () => {
    const above = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      salarySignal: 0.9,
      job: { salaryMin: 150000, salaryMax: 170000 },
      preferences: { salaryMin: 100000 },
    })
    expect(above[0]).toMatchObject({
      direction: 'boost',
      description: expect.stringContaining('+60%'),
    })
    const equal = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      salarySignal: 0.9,
      job: { salaryMax: 90000 },
      preferences: {},
    })
    expect(equal[0]!.description).toContain('Above')
  })

  it('drags low salaries and stays silent in the middle band', () => {
    const low = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      salarySignal: 0.2,
      job: { salaryMin: 50000 },
      preferences: { salaryMin: 100000 },
    })
    expect(low[0]).toMatchObject({
      direction: 'drag',
      description: expect.stringContaining('50% below'),
    })
    const mid = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      salarySignal: 0.6,
      job: { salaryMin: 90000 },
    })
    expect(factors(mid)).toEqual([])
  })

  it('describes company quality with funding and rating when available', () => {
    const strong = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      companyQualitySignal: 0.8,
      companyIntel: { fundingStage: 'series_b', glassdoorRating: 4.4 },
    })
    expect(strong.find((r) => r.factor === 'Company Quality')!.description).toBe(
      'Strong company credentials, currently at series b stage with 4.4★ Glassdoor rating.',
    )
    const bare = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      companyQualitySignal: 0.8,
      companyIntel: { fundingStage: 'unknown' },
    })
    expect(bare.find((r) => r.factor === 'Company Quality')!.description).toBe(
      'Strong company credentials.',
    )
    const weak = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      companyQualitySignal: 0.3,
      companyIntel: {},
    })
    expect(factors(weak)).toContain('Company Quality:drag')
    const mid = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      companyQualitySignal: 0.6,
      companyIntel: {},
    })
    expect(factors(mid)).not.toContain('Company Quality:drag')
  })

  it('reports hiring momentum', () => {
    expect(
      factors(
        ExplanationBuilder.buildOpportunityExplanation({
          ...base,
          companyIntel: { hiringVelocity: 'growing' },
        }),
      ),
    ).toContain('Hiring Momentum:boost')
    expect(
      factors(
        ExplanationBuilder.buildOpportunityExplanation({
          ...base,
          companyIntel: { hiringVelocity: 'shrinking' },
        }),
      ),
    ).toContain('Hiring Momentum:drag')
  })

  it('reports remote fit and freshness', () => {
    const good = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      remoteSignal: 1,
      freshnessSignal: 1,
      preferences: { remotePreference: 'remote' },
    })
    expect(factors(good)).toEqual(
      expect.arrayContaining(['Location Match:boost', 'Posting Freshness:boost']),
    )
    expect(good.find((r) => r.factor === 'Location Match')!.description).toContain('(remote)')
    const anyPref = ExplanationBuilder.buildOpportunityExplanation({ ...base, remoteSignal: 1 })
    expect(anyPref.find((r) => r.factor === 'Location Match')!.description).toContain('(any)')
    const bad = ExplanationBuilder.buildOpportunityExplanation({
      ...base,
      remoteSignal: 0.1,
      freshnessSignal: 0.2,
      preferences: { remotePreference: 'remote' },
    })
    expect(factors(bad)).toEqual(
      expect.arrayContaining(['Location Match:drag', 'Posting Freshness:drag']),
    )
  })
})
