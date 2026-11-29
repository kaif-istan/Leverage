import { parsedResumeSchema } from './parsed-resume.schema'

describe('parsedResumeSchema', () => {
  it('normalizes loose LLM output', () => {
    const r = parsedResumeSchema.parse({
      name: '  Md Kaif ',
      email: null,
      phone: '  ',
      location: 'Hyderabad',
      summary: undefined,
      totalYoe: '2.5',
      skills: [' React ', null, '', 'Node.js'],
      technologies: null,
      targetRoles: undefined,
      workHistory: [
        {
          company: 'Techdome',
          title: null,
          startDate: '2025-12',
          endDate: null,
          isCurrent: null,
          highlights: null,
        },
      ],
      education: [
        {
          institution: 'NIT Allahabad',
          degree: 'B.Tech',
          field: null,
          startYear: 2021,
          endYear: '2025',
        },
      ],
    })
    expect(r).toMatchObject({
      name: 'Md Kaif',
      email: '',
      phone: null,
      location: 'Hyderabad',
      summary: null,
      totalYoe: 2.5,
      skills: ['React', 'Node.js'],
      technologies: [],
      targetRoles: [],
    })
    expect(r.workHistory[0]).toEqual({
      company: 'Techdome',
      title: '',
      location: null,
      startDate: '2025-12',
      endDate: null,
      isCurrent: false,
      highlights: [],
    })
    expect(r.education[0]).toMatchObject({ field: null, startYear: 2021, endYear: 2025 })
  })

  it('defaults missing arrays and rejects non-numeric years', () => {
    const r = parsedResumeSchema.parse({
      totalYoe: 'lots',
      workHistory: null,
      education: undefined,
    })
    expect(r.totalYoe).toBeNull()
    expect(r.workHistory).toEqual([])
    expect(r.education).toEqual([])
  })

  it('accepts numeric years and true isCurrent', () => {
    const r = parsedResumeSchema.parse({
      totalYoe: 3,
      workHistory: [{ company: 'A', title: 'B', isCurrent: true, highlights: ['x'] }],
    })
    expect(r.totalYoe).toBe(3)
    expect(r.workHistory[0]!.isCurrent).toBe(true)
  })

  it('fails on wrong shapes', () => {
    expect(parsedResumeSchema.safeParse({ skills: 'React' }).success).toBe(false)
  })
})
