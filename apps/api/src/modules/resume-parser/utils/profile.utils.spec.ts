import { buildProfileEmbeddingText, computeYearsOfExperience } from './profile.utils'

const role = (startDate: string | null, endDate: string | null, isCurrent = false) => ({
  company: 'Acme',
  title: 'Engineer',
  location: null,
  startDate,
  endDate,
  isCurrent,
  highlights: [],
})

describe('computeYearsOfExperience', () => {
  const now = new Date('2026-12-15')

  it('sums sequential roles', () => {
    // Jan 2025 – Dec 2025 (12 months) + Dec 2025 – now (overlaps Dec)
    expect(
      computeYearsOfExperience([role('2025-12', null, true), role('2025-01', '2025-12')], now),
    ).toBe(2)
  })

  it('does not double count overlapping roles', () => {
    expect(
      computeYearsOfExperience([role('2024-01', '2024-12'), role('2024-06', '2024-12')], now),
    ).toBe(1)
  })

  it('returns null when no dates are usable', () => {
    expect(computeYearsOfExperience([role(null, null)], now)).toBeNull()
    expect(computeYearsOfExperience([], now)).toBeNull()
  })

  it('ignores ranges where end is before start', () => {
    expect(computeYearsOfExperience([role('2025-06', '2025-01')], now)).toBeNull()
  })
})

describe('buildProfileEmbeddingText', () => {
  it('produces a job-description-shaped document', () => {
    const text = buildProfileEmbeddingText({
      targetRoles: ['Full Stack Engineer'],
      summary: 'Builds things.',
      skills: ['React', 'NestJS'],
      technologies: ['React', 'PostgreSQL'],
      workHistory: [{ ...role('2025-01', null, true), highlights: ['Shipped X'] }],
    })
    expect(text).toContain('Title: Full Stack Engineer')
    expect(text).toContain('Skills: React, NestJS, PostgreSQL')
    expect(text).toContain('- Engineer at Acme')
    expect(text).toContain('• Shipped X')
  })
})
