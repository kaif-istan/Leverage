import {
  changesScope,
  extractNumbers,
  guardTailorOutput,
  mentionsSkill,
  misattributed,
  namedTerms,
  normalize,
  type GuardInput,
  type SourceBullet,
} from './tailor-guard'

const bullets: SourceBullet[] = [
  {
    id: 'E1.B1',
    text: 'Built a booking API in NestJS serving 1,200 requests per second.',
    entry: 'SDE II, Techdome',
  },
  {
    id: 'E1.B2',
    text: 'Cut page load time by 40% by moving to Next.js SSR.',
    entry: 'SDE II, Techdome',
  },
  { id: 'E2.B1', text: 'Mentored two interns on React and testing.', entry: 'Intern, Acme' },
]

const input = (
  o: Partial<GuardInput> = {},
  output: Partial<GuardInput['output']> = {},
): GuardInput => ({
  bullets,
  originalSummary: 'Full stack engineer with 2 years in NestJS.',
  missingSkills: ['Kubernetes', 'C++'],
  resumeText: 'Full stack engineer with 2 years in NestJS. 1,200 requests. 40%.',
  allowedNumbersText: 'Cut page load by 40%. 2 years.',
  jobText: 'We use NestJS, PostgreSQL and React. Title: Backend Engineer',
  ...o,
  output: {
    summary: '',
    bullets: [],
    coverLetterParagraphs: ['Dear team, I have 2 years with NestJS.'],
    keywordsUsed: [],
    ...output,
  },
})

describe('helpers', () => {
  it('normalizes text but keeps tech tokens', () => {
    expect(normalize('  Built   C++ / C# tools in Node.js, 40%. ')).toBe(
      'built c++ c# tools in node.js 40%',
    )
  })
  it('extracts numbers, treating thousands separators alike', () => {
    expect([...extractNumbers('1,200 rps, 40% and 3.5x')]).toEqual(['1200', '40', '3.5'])
    expect(extractNumbers('no digits').size).toBe(0)
  })
  it('finds named terms after the first word', () => {
    expect(
      namedTerms('Built a pipeline with Twilio SMS, Next.js 15, C++ and node.js on AWS'),
    ).toEqual(['Twilio', 'SMS', 'Next.js', 'C++', 'node.js', 'AWS'])
    expect(namedTerms('Mentored interns')).toEqual([])
    expect(namedTerms('')).toEqual([])
  })
  it('flags names that belong to another employer', () => {
    const employers = [
      { name: 'Techdome', terms: ['NestJS', 'Kafka'] },
      { name: 'Propoint Web', terms: ['WebSocket', 'NestJS'] },
    ]
    expect(misattributed('At Techdome I built WebSocket gateways with NestJS.', employers)).toEqual(
      ['WebSocket'],
    )
    // shared tools, no employer, or two employers: nothing to flag
    expect(misattributed('At Propoint Web I used NestJS.', employers)).toEqual([])
    expect(misattributed('I built WebSocket gateways.', employers)).toEqual([])
    expect(misattributed('At Techdome and Propoint Web I used Kafka.', employers)).toEqual([])
    // the employer's own name is never a misplaced term
    expect(
      misattributed('Propoint Web aside, Techdome used Kafka.', [
        ...employers,
        { name: 'Web', terms: ['Web'] },
      ]),
    ).toEqual([])
  })

  it('catches rewrites that change the scope of the work or the role', () => {
    const arch = 'Architected an event-driven messaging engine with NestJS.'
    expect(changesScope(arch, 'Built a prototype messaging engine with NestJS.')).toBe(true)
    expect(changesScope(arch, 'Led the event-driven messaging engine with NestJS.')).toBe(true)
    expect(changesScope(arch, 'Designed an event-driven NestJS messaging engine.')).toBe(false)
    // words the original already uses may stay
    expect(changesScope('Led a team of 3 on the API.', 'Led a 3-person team on the API.')).toBe(
      false,
    )
    // shared work stays shared
    expect(changesScope('Co-architected a RAG system.', 'Developed a RAG system.')).toBe(true)
    expect(changesScope('Co-architected a RAG system.', 'Co-designed a RAG system.')).toBe(false)
    expect(changesScope('', '')).toBe(false)
  })

  it('matches whole skills, including symbols', () => {
    expect(mentionsSkill('Strong C++ and Go', 'c++')).toBe(true)
    expect(mentionsSkill('Built on .NET', '.NET')).toBe(true)
    expect(mentionsSkill('Javascript', 'Java')).toBe(false)
  })
})

describe('guardTailorOutput: bullets', () => {
  it('keeps honest rewrites with their source', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          bullets: [
            {
              id: 'E1.B2',
              rewritten: 'Improved page load time 40% by moving rendering to Next.js SSR.',
            },
          ],
        },
      ),
    )
    expect(r.bullets).toEqual([
      {
        ...bullets[1],
        rewritten: 'Improved page load time 40% by moving rendering to Next.js SSR.',
      },
    ])
    expect(r.warnings).toEqual([])
  })

  it('drops unknown ids, invented numbers and claimed missing skills', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          bullets: [
            { id: 'E1.B2', rewritten: 'Cut load time by 60% with Next.js.' },
            { id: 'E2.B1', rewritten: 'Mentored two interns on React and Kubernetes.' },
            { id: 'E9.B9', rewritten: 'Led 12 engineers.' },
          ],
        },
      ),
    )
    expect(r.bullets).toEqual([])
    expect(r.warnings[0]).toMatch(/^Kept 3 bullets as you wrote them/)
    expect(r.rejectedBullets).toBe(3)
  })

  it('uses the singular for one dropped bullet', () => {
    const r = guardTailorOutput(input({}, { bullets: [{ id: 'nope', rewritten: 'x' }] }))
    expect(r.warnings[0]).toMatch(/^Kept 1 bullet as you wrote it:/)
  })

  it('rejects rewrites that bring in tools from elsewhere or drop named ones', () => {
    const introducedSkills = (original: string, rewritten: string) =>
      /caching/i.test(rewritten) && !/caching/i.test(original) ? ['Caching'] : []
    const r = guardTailorOutput(
      input(
        { introducedSkills },
        {
          bullets: [
            { id: 'E1.B2', rewritten: 'Cut page load time by 40% with Next.js SSR and caching.' },
            { id: 'E1.B1', rewritten: 'Built a booking API serving 1,200 requests per second.' },
            { id: 'E2.B1', rewritten: 'Coached two interns on React and testing.' },
          ],
        },
      ),
    )
    // caching was invented; NestJS was dropped; the third keeps every name
    expect(r.bullets.map((b) => b.id)).toEqual(['E2.B1'])
    expect(r.warnings[0]).toMatch(/^Kept 2 bullets/)
  })

  it('rejects a summary that introduces tools the resume never mentions', () => {
    const r = guardTailorOutput(
      input(
        { introducedSkills: (_o, rw) => (/Rust/.test(rw) ? ['Rust'] : []) },
        {
          summary: 'Engineer with 2 years in NestJS and Rust.',
        },
      ),
    )
    expect(r.summary).toBeNull()
  })

  it('allows a missing skill the original already mentioned', () => {
    const r = guardTailorOutput(
      input(
        { missingSkills: ['React'] },
        {
          bullets: [{ id: 'E2.B1', rewritten: 'Coached two interns in React and testing.' }],
        },
      ),
    )
    expect(r.bullets).toHaveLength(1)
  })

  it('silently skips duplicates, unchanged and empty rewrites', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          bullets: [
            { id: 'E2.B1', rewritten: 'Coached two interns in React and testing.' },
            { id: 'E2.B1', rewritten: 'Again.' },
            { id: 'E1.B1', rewritten: bullets[0]!.text.toUpperCase() },
            { id: 'E1.B2', rewritten: '' },
          ],
        },
      ),
    )
    expect(r.bullets.map((b) => b.id)).toEqual(['E2.B1'])
    expect(r.warnings).toEqual([])
  })
})

describe('guardTailorOutput: summary', () => {
  it('accepts an honest rewrite', () => {
    const r = guardTailorOutput(
      input({}, { summary: 'Backend engineer with 2 years building NestJS APIs.' }),
    )
    expect(r.summary).toBe('Backend engineer with 2 years building NestJS APIs.')
  })

  it('keeps the original when the rewrite invents numbers or claims missing skills', () => {
    for (const summary of ['Engineer with 5 years in NestJS.', 'Engineer skilled in Kubernetes.']) {
      const r = guardTailorOutput(input({}, { summary }))
      expect(r.summary).toBeNull()
      expect(r.warnings).toEqual([
        'Kept your original summary: the rewrite added numbers or skills not in your resume.',
      ])
    }
  })

  it('ignores empty, unchanged or unwanted summaries', () => {
    expect(guardTailorOutput(input()).summary).toBeNull()
    expect(
      guardTailorOutput(input({}, { summary: 'Full stack engineer with 2 years in NestJS' }))
        .summary,
    ).toBeNull()
    expect(
      guardTailorOutput(input({ originalSummary: null }, { summary: 'New' })).summary,
    ).toBeNull()
  })
})

describe('guardTailorOutput: cover letter and keywords', () => {
  it('warns about an empty cover letter', () => {
    const r = guardTailorOutput(input({}, { coverLetterParagraphs: [] }))
    expect(r.warnings).toEqual(["The model didn't write a cover letter. Try regenerating."])
  })

  it('cuts cover letter sentences that claim missing skills', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          coverLetterParagraphs: [
            'I build NestJS services. I also run Kubernetes clusters! Happy to talk?',
            'My C++ is strong.',
          ],
        },
      ),
    )
    expect(r.coverParagraphs).toEqual(['I build NestJS services. Happy to talk?'])
    expect(r.coverNotes).toEqual([
      "Removed sentences claiming skills you don't have (Kubernetes, C++).",
    ])
    expect(r.coverIssues).toEqual([])
    expect(r.warnings).toEqual([])
  })

  it('cuts cover letter sentences that credit work to the wrong employer', () => {
    const employers = [
      { name: 'Techdome', terms: ['NestJS', 'Puppeteer'] },
      { name: 'Propoint Web', terms: ['WebSocket', 'Redis'] },
    ]
    const r = guardTailorOutput(
      input(
        { employers },
        {
          coverLetterParagraphs: [
            'At Techdome I built WebSocket gateways. At Propoint Web I used Redis locks. At Techdome I used Puppeteer.',
            'At Propoint Web I built Puppeteer pipelines.',
          ],
        },
      ),
    )
    expect(r.coverParagraphs).toEqual([
      'At Propoint Web I used Redis locks. At Techdome I used Puppeteer.',
    ])
    expect(r.coverIssues).toEqual(['Removed 2 sentences crediting work to the wrong employer.'])
    const one = guardTailorOutput(
      input({ employers }, { coverLetterParagraphs: ['At Techdome I used Redis.'] }),
    )
    expect(one.coverIssues).toEqual(['Removed 1 sentence crediting work to the wrong employer.'])
  })

  it('splits sentences without breaking names like Socket.io', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          coverLetterParagraphs: [
            'I built dashboards with Socket.io and Node.js. I ran Kubernetes. "Quoted" ends here.',
          ],
        },
      ),
    )
    expect(r.coverParagraphs).toEqual([
      'I built dashboards with Socket.io and Node.js. "Quoted" ends here.',
    ])
  })

  it('warns when the cover letter uses new numbers', () => {
    const r = guardTailorOutput(
      input(
        {},
        {
          coverLetterParagraphs: ['I have 5 years of NestJS.', 'And 2 years of React.'],
        },
      ),
    )
    // skill claims are judged later; new numbers are flagged here
    expect(r.warnings).toEqual([
      "The cover letter uses numbers that aren't in your resume or the posting (5). Check them before sending.",
    ])
    expect(r.coverParagraphs).toHaveLength(2)
  })

  it('keeps only real, unique, non-missing job keywords', () => {
    const r = guardTailorOutput(
      input({}, { keywordsUsed: ['NestJS', 'nestjs', 'Kubernetes', 'Rust', 'PostgreSQL'] }),
    )
    expect(r.keywordsUsed).toEqual(['NestJS', 'PostgreSQL'])
  })
})
