import { salaryMidpoint } from './salary'

describe('salaryMidpoint', () => {
  it('averages a full range', () =>
    expect(salaryMidpoint({ salaryMin: 100, salaryMax: 200 })).toBe(150))
  it('uses a single bound as-is', () => {
    expect(salaryMidpoint({ salaryMax: 300 })).toBe(300)
    expect(salaryMidpoint({ salaryMin: 200, salaryMax: null })).toBe(200)
  })
  it('returns null without a salary', () => {
    expect(salaryMidpoint({})).toBeNull()
    expect(salaryMidpoint({ salaryMin: 0, salaryMax: null })).toBeNull()
  })
})
