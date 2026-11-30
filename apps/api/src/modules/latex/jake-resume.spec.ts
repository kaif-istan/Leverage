import { applyResumeEdits, bulletsById, parseJakeResume, ResumeTemplateError } from './jake-resume'
import { RESUME_TEX } from './__fixtures__/templates'

describe('parseJakeResume', () => {
  const p = parseJakeResume(RESUME_TEX)

  it('finds the summary', () => {
    expect(p.summary!.text).toBe(
      'Backend engineer with 3+ years building APIs in Go and Node.js. 50% faster.',
    )
    expect(RESUME_TEX.slice(p.summary!.start, p.summary!.end)).toContain('\\textbf{Go}')
  })

  it('finds entries and bullets, ignoring the preamble definitions', () => {
    expect(p.entries.map((e) => [e.id, e.section, e.title, e.subtitle, e.bullets.length])).toEqual([
      ['E1', 'Experience', 'Software Engineer', 'Acme Corp', 3],
      ['E2', 'Projects', 'Gizmo | React, Redis', 'Gizmo | React, Redis', 1],
      ['E3', 'Education', 'State University', 'B.S. Computer Science', 0],
    ])
    expect(p.entries[0]!.bullets[1]).toMatchObject({
      id: 'E1.B2',
      text: 'Cut deploy time by 40% with GitHub Actions.',
      latex: '\\resumeItem{Cut deploy time by 40\\% with GitHub Actions.}',
    })
    expect(bulletsById(p).get('E2.B1')!.text).toBe('Shipped a caching layer with Redis.')
  })

  it('finds skill lines', () => {
    expect(p.skills.map((s) => [s.category, s.items])).toEqual([
      ['Languages', ['Go', 'TypeScript', 'SQL']],
      ['Tools', ['Docker', 'Redis']],
    ])
  })

  it('reads skills when that section is the last one', () => {
    const last = RESUME_TEX.slice(0, RESUME_TEX.indexOf('\\section{Education}'))
    expect(parseJakeResume(last).skills).toHaveLength(2)
  })

  it('reads a plain-paragraph summary and works without summary or skills', () => {
    const plain = RESUME_TEX.replace(
      /\\small\{Backend[^\n]*\n/,
      'Plain summary line one.\nline two.\n',
    )
    expect(parseJakeResume(plain).summary!.text).toBe('Plain summary line one.\nline two.')
    const bare = RESUME_TEX.replace('\\section{Summary}', '\\section{Intro}').replace(
      '\\section{Technical Skills}',
      '\\section{Tools}',
    )
    const parsed = parseJakeResume(bare)
    expect(parsed.summary).toBeNull()
    expect(parsed.skills).toEqual([])
  })

  it('reads a summary that runs to the end of the file', () => {
    const tail =
      '\\begin{document}\\resumeSubheading{a}{b}{c}{d}\\resumeItem{x}\n\\section{Summary}\nLast words'
    expect(parseJakeResume(tail).summary!.text).toBe('Last words')
  })

  it('treats \\small without a group as a plain paragraph', () => {
    const src = RESUME_TEX.replace('\\small{Backend', '\\small Backend').replace(
      '50\\% faster.}',
      '50\\% faster.',
    )
    expect(parseJakeResume(src).summary!.text).toMatch(/^Backend engineer/)
  })

  it('rejects files that are not Jake-style resumes', () => {
    expect(() => parseJakeResume('\\section{x}')).toThrow(ResumeTemplateError)
    expect(() => parseJakeResume('\\begin{document}hello\\end{document}')).toThrow(
      'No \\resumeItem bullets',
    )
  })
})

describe('applyResumeEdits', () => {
  const p = parseJakeResume(RESUME_TEX)

  it('changes nothing without edits', () => {
    expect(applyResumeEdits(RESUME_TEX, p, {})).toBe(RESUME_TEX)
    // an explicit order identical to the original is also a no-op
    expect(applyResumeEdits(RESUME_TEX, p, { order: { E1: ['E1.B1', 'E1.B2', 'E1.B3'] } })).toBe(
      RESUME_TEX,
    )
  })

  it('rewrites, reorders and drops bullets, escaping new text', () => {
    const out = applyResumeEdits(RESUME_TEX, p, {
      summary: 'Go & Node.js engineer, 50% faster',
      bullets: { 'E1.B1': 'Built a Go billing API at 1,200 req/s & more' },
      order: { E1: ['E1.B2', 'E1.B1', 'nope'] },
      skills: { 1: ['Redis', 'Docker'], 9: ['ignored'] },
    })
    expect(out).toContain('\\small{Go \\& Node.js engineer, 50\\% faster}')
    const e1 = out.slice(out.indexOf('Acme Corp'), out.indexOf('\\section{Projects}'))
    expect(e1.indexOf('Cut deploy')).toBeLessThan(e1.indexOf('Built a Go billing'))
    expect(e1).toContain('\\resumeItem{Built a Go billing API at 1,200 req/s \\& more}')
    expect(e1).not.toContain('Mentored')
    expect(out).toContain('\\textbf{Tools}: Redis, Docker \\\\')
    // untouched entries keep their exact text
    expect(out).toContain('\\resumeItem{Shipped a caching layer with Redis.}')
  })

  it('rewrites a single-bullet entry', () => {
    const out = applyResumeEdits(RESUME_TEX, p, { bullets: { 'E2.B1': 'Shipped Redis caching.' } })
    expect(out).toContain('\\resumeItem{Shipped Redis caching.}')
  })

  it('ignores a summary edit when the template has no summary', () => {
    const src = RESUME_TEX.replace('\\section{Summary}', '\\section{Intro}')
    expect(applyResumeEdits(src, parseJakeResume(src), { summary: 'x' })).toBe(src)
  })
})
