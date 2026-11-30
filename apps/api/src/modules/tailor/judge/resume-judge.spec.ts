import { mentionsSkill } from '../utils/tailor-guard'
import {
  better,
  judgeResume,
  matchScores,
  normalizePdfText,
  requirements,
  skillCredit,
  splitSections,
  titleCredit,
  type JudgeInput,
  type Verdict,
} from './resume-judge'

const BASE = `Jane Doe
jane@example.com | +1 555 0100
Summary
Backend engineer with 3 years of experience.
Experience
Built a billing API in Go serving 1200 requests per second.
Cut deploy time by 40% with Docker.
Technical Skills
Languages: Go, TypeScript, Kubernetes-free, PostgreSQL
Education
State University`

const TAILORED = `Jane Doe
jane@example.com | +1 555 0100
Summary
Backend engineer with 3 years building PostgreSQL-backed APIs in Go.
Experience
Built a Go billing API on PostgreSQL serving 1200 requests per second.
Cut deploy time by 40% with Docker.
Technical Skills
Languages: Go, TypeScript, PostgreSQL
Education
State University`

const job = {
  title: 'Senior Backend Engineer II',
  requiredSkills: ['Go', 'PostgreSQL', 'Kafka'],
  preferredSkills: ['Docker', 'go'],
  technologies: ['TypeScript', ' '],
}

const input = (o: Partial<JudgeInput> = {}): JudgeInput => ({
  job,
  baseText: BASE,
  tailoredText: TAILORED,
  pages: 1,
  expectedText: 'Built a Go billing API on PostgreSQL serving requests',
  contact: ['jane@example.com', '+1 555 0100'],
  missingSkills: ['Kafka'],
  rewrittenBullets: ['Built a Go billing API on PostgreSQL serving 1200 requests per second.'],
  rewrittenSummary: 'Backend engineer with 3 years building PostgreSQL-backed APIs in Go.',
  coverLetterText: 'I want the Backend Engineer role. I build Go services on PostgreSQL.',
  coverIssues: [],
  knownSkills: ['Go', 'PostgreSQL', 'Docker'],
  mentions: mentionsSkill,
  ...o,
})

const check = (v: Verdict, id: string) => v.checks.find((c) => c.id === id)!

describe('helpers', () => {
  it('undoes line-break hyphenation', () => {
    expect(normalizePdfText('applica-\ntions\r\nend-\nTo')).toBe('applications\nend-\nTo')
  })

  it('splits the skills list from the body', () => {
    const { body, skills } = splitSections(BASE)
    expect(skills).toMatch(/^Technical Skills\nLanguages/)
    expect(body).toContain('Education')
    expect(body).not.toContain('Languages')
    expect(splitSections('no skills here')).toEqual({ body: 'no skills here', skills: '' })
    expect(splitSections('Skills\nGo').skills).toBe('Skills\nGo')
  })

  it('dedupes requirements, keeping the heaviest weight', () => {
    expect(requirements(job)).toEqual([
      { skill: 'Go', weight: 3 },
      { skill: 'PostgreSQL', weight: 3 },
      { skill: 'Kafka', weight: 3 },
      { skill: 'Docker', weight: 1 },
      { skill: 'TypeScript', weight: 1 },
    ])
  })

  it('scores title words, ignoring seniority', () => {
    expect(titleCredit('Senior Backend Engineer II', 'backend developer')).toBe(0.5)
    expect(titleCredit('Senior II 3', 'x')).toBe(1)
  })

  it('credits skills in bullets more than skills-list-only', () => {
    expect(skillCredit(BASE, 'Docker', mentionsSkill)).toBe(1)
    expect(skillCredit(BASE, 'PostgreSQL', mentionsSkill)).toBe(0.75)
    expect(skillCredit(BASE, 'Kafka', mentionsSkill)).toBe(0)
  })

  it('computes base, tailored and achievable scores', () => {
    const s = matchScores(input())
    expect(s.tailored).toBeGreaterThan(s.base)
    expect(s.achievable).toBeGreaterThanOrEqual(s.tailored)
    // Kafka is missing, so even the best honest score is below 100
    expect(s.achievable).toBeLessThan(100)
  })

  it('ranks attempts', () => {
    const v = (ready: boolean, tailored: number) =>
      ({ ready, score: { base: 0, tailored, achievable: 0 } }) as Verdict
    expect(better(v(true, 50), v(false, 90))).toBe(true)
    expect(better(v(false, 90), v(true, 50))).toBe(false)
    expect(better(v(false, 60), v(false, 50))).toBe(true)
    expect(better(v(false, 40), v(false, 50))).toBe(false)
  })
})

describe('judgeResume', () => {
  it('passes an honest, better-matching, readable resume', () => {
    const v = judgeResume(input())
    expect(v.checks.map((c) => [c.id, c.status])).toEqual([
      ['pages', 'pass'],
      ['parse', 'pass'],
      ['contact', 'pass'],
      ['headings', 'pass'],
      ['match', 'pass'],
      ['honesty', 'pass'],
      ['cover', 'pass'],
      ['slop', 'pass'],
    ])
    expect(v.ready).toBe(true)
    expect(v.underusedKeywords).toEqual(['TypeScript'])
  })

  it('fails long resumes and garbled PDFs', () => {
    const v = judgeResume(
      input({ pages: 2, tailoredText: TAILORED.replace(/billing|serving|requests/g, '') }),
    )
    expect(check(v, 'pages')).toMatchObject({
      status: 'fail',
      detail: 'Runs to 2 pages; keep it to 1.',
    })
    expect(check(v, 'parse').status).toBe('fail')
    expect(v.ready).toBe(false)
  })

  it('warns on slightly lossy extraction and treats empty expected text as clean', () => {
    const long = Array.from({ length: 20 }, (_, i) => `wordnumber${i}`).join(' ')
    const v = judgeResume(
      input({
        expectedText: long,
        tailoredText: `${TAILORED}\n${long.replace('wordnumber0 ', '')}`,
      }),
    )
    expect(check(v, 'parse').status).toBe('warn')
    expect(check(judgeResume(input({ expectedText: '' })), 'parse').status).toBe('pass')
  })

  it('fails when contact details are unreadable and warns on missing headings', () => {
    const v = judgeResume(
      input({
        tailoredText: TAILORED.replace('+1 555 0100', '').replace('Education', 'Schooling'),
      }),
    )
    expect(check(v, 'contact')).toMatchObject({
      status: 'fail',
      detail: 'Not readable from the PDF: +1 555 0100',
    })
    expect(check(v, 'headings')).toMatchObject({
      status: 'warn',
      detail: 'No standard heading for: education',
    })
  })

  it('fails a resume that matches worse than the original', () => {
    const v = judgeResume(input({ tailoredText: TAILORED.replace(/PostgreSQL|Go\b/g, 'X') }))
    expect(check(v, 'match').status).toBe('fail')
    expect(v.ready).toBe(false)
  })

  it('warns when the match did not improve enough', () => {
    const v = judgeResume(
      input({ tailoredText: BASE, rewrittenBullets: [], rewrittenSummary: null }),
    )
    expect(check(v, 'match').status).toBe('warn')
    expect(v.ready).toBe(false)
  })

  it('counts as improved when the base is already at the best honest score', () => {
    const v = judgeResume(input({ baseText: TAILORED }))
    expect(check(v, 'match').status).toBe('pass')
  })

  it('fails invented numbers and claimed missing skills', () => {
    const v = judgeResume(
      input({ tailoredText: `${TAILORED}\nShipped Kafka pipelines for 9000 users.` }),
    )
    expect(check(v, 'honesty')).toMatchObject({
      status: 'fail',
      detail: "Numbers not in your resume: 9000; claims skills you don't have: Kafka",
    })
  })

  it('fails a cover letter that claims missing skills', () => {
    const v = judgeResume(input({ coverLetterText: 'I run Kafka in production.' }))
    expect(check(v, 'honesty')).toMatchObject({
      status: 'fail',
      detail: "Cover letter claims skills you don't have: Kafka",
    })
    expect(v.ready).toBe(false)
  })

  it('fails a cover letter that needed cuts and warns when it is empty or misses the role', () => {
    const cut = judgeResume(
      input({ coverIssues: ['Removed 1 sentence crediting work to the wrong employer.'] }),
    )
    expect(check(cut, 'cover')).toMatchObject({
      status: 'fail',
      detail: 'Removed 1 sentence crediting work to the wrong employer.',
    })
    expect(cut.ready).toBe(false)
    // cutting sentences about missing skills leaves an honest letter: a warning
    const noted = judgeResume(
      input({ coverNotes: ["Removed sentences claiming skills you don't have (Kafka)."] }),
    )
    expect(check(noted, 'cover')).toMatchObject({ status: 'warn' })
    expect(noted.ready).toBe(true)
    expect(check(judgeResume(input({ coverLetterText: ' ' })), 'cover')).toMatchObject({
      status: 'warn',
      detail: 'No cover letter was written',
    })
    expect(check(judgeResume(input({ coverLetterText: 'Hello Go team.' })), 'cover')).toMatchObject(
      {
        status: 'warn',
        detail: 'Doesn\'t clearly name the role "Senior Backend Engineer II"',
      },
    )
  })

  it('counts as improved when within reach of the best honest score', () => {
    // base already near the ceiling: no gain needed beyond holding the score
    const near = TAILORED.replace('Docker', 'Dockerfile')
    const v = judgeResume(input({ baseText: TAILORED, tailoredText: near }))
    expect(v.score.tailored).toBeLessThan(v.score.base)
    expect(check(v, 'match').status).toBe('fail')
    const same = judgeResume(
      input({
        baseText: BASE,
        tailoredText: BASE,
        rewrittenBullets: [],
        rewrittenSummary: null,
        job: { ...job, requiredSkills: ['Go', 'Docker'], preferredSkills: [], technologies: [] },
      }),
    )
    expect(check(same, 'match').status).toBe('pass')
  })

  it('flags buzzwords, em dashes, vague or long bullets and repeated openers', () => {
    const v = judgeResume(
      input({
        rewrittenSummary: 'Passionate engineer — robust systems',
        rewrittenBullets: [
          'Built things for the team.',
          `Built ${'very '.repeat(50)}long Go bullet`,
        ],
      }),
    )
    expect(check(v, 'slop')).toMatchObject({
      status: 'warn',
      detail:
        'Buzzwords: passionate, robust; em dashes; 2 vague or overlong bullet(s); bullets repeat openers: built',
    })
    expect(v.flaggedBullets).toHaveLength(2)
  })

  it('fails on three buzzwords or keyword stuffing', () => {
    expect(
      check(
        judgeResume(input({ rewrittenSummary: 'Passionate, innovative, robust Go engineer' })),
        'slop',
      ).status,
    ).toBe('fail')
    const stuffed = `${TAILORED}\nGo\nGo\nGo\nGo`
    const v = judgeResume(input({ tailoredText: stuffed }))
    expect(check(v, 'slop').detail).toMatch(/^Keyword stuffing \(Go ×\d+\)/)
    expect(check(v, 'slop').status).toBe('fail')
  })

  it('allows a configurable page limit', () => {
    expect(check(judgeResume(input({ pages: 2, maxPages: 2 })), 'pages').status).toBe('pass')
  })
})
