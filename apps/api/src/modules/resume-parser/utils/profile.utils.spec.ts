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

describe('computeYearsOfExperience edge cases', () => {
  const now = new Date('2026-12-15')
  const r = (startDate: string | null, endDate: string | null) => ({
    company: '',
    title: '',
    location: null,
    startDate,
    endDate,
    isCurrent: false,
    highlights: [],
  })

  it('accepts year-only dates and ignores unparseable ones', () => {
    expect(computeYearsOfExperience([r('2023', '2024')], now)).toBe(1.1)
    expect(computeYearsOfExperience([r('Jan 2023', '2024-01')], now)).toBeNull()
    expect(computeYearsOfExperience([r('2023-01', 'sometime')], now)).toBeNull()
  })

  it('sums separate, non-overlapping ranges', () => {
    expect(computeYearsOfExperience([r('2020-01', '2020-12'), r('2022-01', '2022-12')], now)).toBe(
      2,
    )
  })

  it('clamps out-of-range months', () => {
    expect(computeYearsOfExperience([r('2024-13', '2024-12')], now)).toBe(0.1)
  })
})

describe('buildProfileEmbeddingText edge cases', () => {
  it('omits empty sections', () => {
    expect(
      buildProfileEmbeddingText({
        targetRoles: [],
        summary: null,
        skills: [],
        technologies: [],
        workHistory: [],
      }),
    ).toBe('')
  })
})

describe('computeYearsOfExperience default clock', () => {
  it('uses the current date when none is given', () => {
    const years = computeYearsOfExperience([
      {
        company: '',
        title: '',
        location: null,
        startDate: '2020-01',
        endDate: null,
        isCurrent: true,
        highlights: [],
      },
    ])
    expect(years).toBeGreaterThan(6)
  })
})
