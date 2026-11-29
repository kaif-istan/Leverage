import { assessExperienceFit, extractRequiredYears, yearsFromTitle } from './experience-fit'

describe('extractRequiredYears', () => {
  it.each([
    ['5+ years of professional software engineering experience', 5],
    ['You have 3-5 years of experience building web apps.', 3],
    ['At least 4 years of industry experience', 4],
    ['Minimum of 6 years experience in backend development', 6],
    ['Three or more years of experience with distributed systems', 3],
    ['2+ yrs experience with React', 2],
  ])('%s → %i', (text, years) => expect(extractRequiredYears(text)?.min).toBe(years))

  it('takes the largest requirement, not the smallest', () => {
    expect(
      extractRequiredYears('5+ years of engineering experience. 2+ years of experience with React.')
        ?.min,
    ).toBe(5)
  })

  it('ignores preferred-only mentions and non-requirements', () => {
    expect(
      extractRequiredYears('3+ years of experience. 7+ years of experience preferred.')?.min,
    ).toBe(3)
    expect(
      extractRequiredYears('Founded 10 years ago, we have served customers for 12 years.'),
    ).toBeNull()
    expect(extractRequiredYears('Equity vests over 4 years.')).toBeNull()
  })

  it('keeps the upper bound of a range', () => {
    expect(extractRequiredYears('0-2 years of experience')).toEqual({ min: 0, max: 2 })
  })
})

describe('yearsFromTitle', () => {
  it.each([
    ['Software Engineer 3', 4],
    ['Software Engineer III', 4],
    ['Software Engineer II — Backend', 2],
    ['SDE II', 2],
    ['Software Engineer 1', 0],
    ['Senior Software Engineer - Backend', 5],
    ['Staff Engineer', 8],
    ['Principal Engineer', 10],
    ['Backend Engineering Intern', 0],
    ['Machine Learning Engineer (L3)', 1],
    ['Software Engineer (L5)', 5],
    ['Software Engineer', null],
  ])('%s → %s', (title, years) => expect(yearsFromTitle(title)).toBe(years))
})

describe('assessExperienceFit for 2.1 years', () => {
  const fit = (jobTitle: string, jobDescription = '') =>
    assessExperienceFit({ candidateYears: 2.1, jobTitle, jobDescription })

  it('description beats title', () => {
    // "Senior" title but description asks for 2+ years → fine
    expect(fit('Senior Software Engineer', '2+ years of experience').factor).toBe(1)
  })

  it('penalizes roles well above the candidate', () => {
    expect(fit('Software Engineer', '5+ years of experience').factor).toBe(0.4)
    expect(fit('Senior Software Engineer').factor).toBe(0.4)
    expect(fit('Software Engineer 3').factor).toBe(0.6)
    expect(fit('Staff Engineer').factor).toBe(0.15)
    expect(fit('Software Engineer', '6+ years of experience').factor).toBe(0.25)
  })

  it('accepts roles at or slightly above level', () => {
    expect(fit('Software Engineer II').factor).toBe(1)
    expect(fit('Software Engineer', '3+ years of experience').factor).toBe(0.85)
  })

  it('mildly discounts roles far below level', () => {
    const r = assessExperienceFit({
      candidateYears: 6,
      jobTitle: 'Engineer',
      jobDescription: '0-1 years of experience',
    })
    expect(r.factor).toBeCloseTo(0.8)
  })

  it('no filtering without candidate years', () => {
    expect(
      assessExperienceFit({ candidateYears: null, jobTitle: 'Staff Engineer', jobDescription: '' })
        .factor,
    ).toBe(1)
  })
})

describe('experience fit edge cases', () => {
  it('reports when neither description nor title gives a level', () => {
    const r = assessExperienceFit({
      candidateYears: 2,
      jobTitle: 'Software Engineer',
      jobDescription: null,
    })
    expect(r).toMatchObject({ factor: 1, requiredYears: null, source: 'unknown' })
  })
  it('skips absurd year counts and word numbers', () => {
    expect(extractRequiredYears('20+ years of experience')).toBeNull()
    expect(extractRequiredYears('five years of professional experience')?.min).toBe(5)
  })
  it('ignores a reversed range upper bound', () => {
    expect(extractRequiredYears('5-3 years of experience')).toEqual({ min: 5, max: null })
  })
  it('handles missing title', () => {
    expect(yearsFromTitle(undefined)).toBeNull()
  })
})
