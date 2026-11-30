import { buildTailorMessages, MAX_DESCRIPTION_CHARS, type TailorContext } from './tailor-prompt'

const base: TailorContext = {
  candidateName: 'Kaif',
  summary: 'Full stack dev',
  entries: [
    {
      id: 'E1',
      section: 'Experience',
      title: 'SDE II',
      subtitle: 'Techdome',
      bullets: [{ id: 'E1.B1', text: 'Built an API' }],
    },
    {
      id: 'E2',
      section: 'Projects',
      title: 'Leverage',
      subtitle: 'Leverage',
      bullets: [{ id: 'E2.B1', text: 'Ranked jobs' }],
    },
    { id: 'E3', section: 'Education', title: 'NIT', subtitle: 'B.Tech', bullets: [] },
  ],
  skills: ['React', 'NestJS'],
  job: { title: 'Backend Engineer', companyName: 'Razorpay', descriptionText: 'y'.repeat(9000) },
  matchedSkills: ['NestJS'],
  missingSkills: ['Kubernetes'],
  coverExample: 'I am excited to apply.',
}

describe('buildTailorMessages', () => {
  it('lists bullets by id with their entry, the job, skill gaps and the cover example', () => {
    const [system, user] = buildTailorMessages(base)
    expect(system!.content).toMatch(/Never invent/)
    expect(system!.content).toMatch(/No em dashes/)
    const c = user!.content
    expect(c).toContain('Summary: Full stack dev')
    expect(c).toContain('Skills: React, NestJS')
    expect(c).toContain('[Experience] SDE II, Techdome\nE1.B1: Built an API')
    // a project whose subtitle repeats the title isn't printed twice
    expect(c).toContain('[Projects] Leverage\nE2.B1: Ranked jobs')
    expect(c).not.toContain('NIT')
    expect(c).toContain('Skills the candidate has: NestJS')
    expect(c).toContain('Skills the candidate does NOT have: Kubernetes')
    expect(c).toContain('y'.repeat(MAX_DESCRIPTION_CHARS))
    expect(c).not.toContain('y'.repeat(MAX_DESCRIPTION_CHARS + 1))
    expect(c).toContain("## The candidate's own cover letter")
    expect(c).not.toContain('previous attempt')
  })

  it('handles a sparse context', () => {
    const [, user] = buildTailorMessages({
      ...base,
      candidateName: '',
      summary: null,
      skills: [],
      entries: [{ ...base.entries[0]!, subtitle: '' }],
      matchedSkills: [],
      missingSkills: [],
      coverExample: null,
    })
    const c = user!.content
    expect(c).toContain('Name: The candidate')
    expect(c).toContain('[Experience] SDE II\n')
    expect(c).not.toMatch(/Summary:|Skills:|Skills the candidate|own cover letter/)
  })

  it('adds the judge feedback on a retry', () => {
    const [, user] = buildTailorMessages({
      ...base,
      feedback: {
        problems: ['Job match: 70 → 68'],
        underusedKeywords: ['Kafka'],
        flaggedBullets: ['Did things.'],
      },
    })
    expect(user!.content).toContain(
      '## Your previous attempt was rejected. Fix this:\n- Job match: 70 → 68',
    )
    expect(user!.content).toContain(
      'no bullet shows them. Work them into bullets that already describe that work: Kafka',
    )
    expect(user!.content).toContain('- Too vague or padded, make it concrete: "Did things."')

    const [, bare] = buildTailorMessages({
      ...base,
      feedback: { problems: [], underusedKeywords: [], flaggedBullets: [] },
    })
    expect(bare!.content).not.toContain('no bullet shows them')
  })
})
