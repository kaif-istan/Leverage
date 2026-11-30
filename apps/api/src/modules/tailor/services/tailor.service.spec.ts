import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { TailorService, feedbackFrom, MAX_DROPS } from './tailor.service'
import { tailorOutputSchema } from '../schemas/tailor-output.schema'
import { COVER_TEX, RESUME_TEX } from '../../latex/__fixtures__/templates'
import { latexToText } from '../../latex/latex-text'
import * as judge from '../judge/resume-judge'
import type { Verdict } from '../judge/resume-judge'

jest.mock('../judge/resume-judge', () => {
  const actual = jest.requireActual('../judge/resume-judge')
  return { ...actual, judgeResume: jest.fn(actual.judgeResume) }
})
const judgeMock = judge.judgeResume as jest.MockedFunction<typeof judge.judgeResume>
const realJudge = jest.requireActual('../judge/resume-judge').judgeResume

const createdAt = new Date('2026-11-30T10:00:00Z')
const profile = { id: 'p1', name: 'Jane Doe', skills: ['Go'], technologies: ['Docker'] }
const detail = {
  id: 'j1',
  title: 'Backend Engineer',
  descriptionText: 'We use Go, GitHub Actions, Redis and Docker. Kubernetes a plus.',
  requiredSkills: ['Go', 'GitHub Actions', 'Kubernetes'],
  preferredSkills: ['Redis'],
  technologies: ['Docker'],
  company: { name: 'Razor Pay' },
  matchDetail: { matchedSkills: ['Go'], missingRequiredSkills: ['Kubernetes'] },
}
const output = {
  summary: 'Backend engineer with 3+ years building Go APIs and GitHub Actions pipelines.',
  bullets: [
    { id: 'E1.B1', rewritten: 'Built a Go billing API serving 1,200 requests per second.' },
    { id: 'E1.B3', rewritten: 'Mentored two interns on Kubernetes.' },
  ],
  coverLetterParagraphs: ['I want to join Razor Pay.', 'I build Go services.'],
  keywordsUsed: ['Go', 'Kubernetes'],
}

/** Fake compile: the "PDF text" is the LaTeX body as plain text. */
const compileText = (src: string) => latexToText(src.slice(src.indexOf('\\begin{document}')))

const ready = (v: Verdict, isReady: boolean): Verdict => ({ ...v, ready: isReady })

describe('TailorService', () => {
  let jobService: { getJobDetailForUser: jest.Mock }
  let jobRepo: { findProfileByUserId: jest.Mock }
  let repo: Record<string, jest.Mock>
  let llm: { generateJson: jest.Mock; generate: jest.Mock; model: string }
  let compiler: { compile: jest.Mock }
  let templates: { source: jest.Mock }
  let taxonomy: { entries: jest.Mock; normalizeOne: jest.Mock; withImplied: jest.Mock }
  let svc: TailorService

  beforeEach(() => {
    judgeMock.mockImplementation(realJudge)
    jobService = { getJobDetailForUser: jest.fn().mockResolvedValue(detail) }
    jobRepo = { findProfileByUserId: jest.fn().mockResolvedValue(profile) }
    repo = {
      findActiveResumeId: jest.fn().mockResolvedValue('r1'),
      saveTailoring: jest.fn().mockResolvedValue({ id: 'tv1', createdAt }),
      findLatest: jest.fn(),
      findFiles: jest.fn(),
    }
    llm = {
      generateJson: jest.fn().mockResolvedValue(output),
      // generate() reports which provider answered; the tests drive generateJson
      generate: jest.fn(async (req: unknown, opts: unknown) => ({
        data: await llm.generateJson(req, opts),
        model: 'qwen2.5:7b',
      })),
      model: 'qwen2.5:7b',
    }
    compiler = {
      compile: jest.fn(async (src: string) => ({
        pdf: Buffer.from('pdf'),
        pages: 1,
        text: compileText(src),
      })),
    }
    templates = {
      source: jest.fn(async (_u: string, kind: string) =>
        kind === 'resume' ? RESUME_TEX : COVER_TEX,
      ),
    }
    taxonomy = {
      entries: jest.fn().mockReturnValue([{ name: 'Caching' }]),
      normalizeOne: jest.fn((s: string) => s),
      withImplied: jest.fn((s: string[]) => s),
    }
    svc = new TailorService(
      jobService as any,
      jobRepo as any,
      repo as any,
      llm as any,
      compiler as any,
      templates as any,
      taxonomy as any,
    )
  })

  describe('tailor', () => {
    it('generates, compiles, judges and stores the resume and cover letter', async () => {
      const r = await svc.tailor('u1', 'j1')

      const call = llm.generateJson.mock.calls[0][0]
      expect(call).toMatchObject({
        task: 'job tailoring',
        temperature: 0.3,
        schema: tailorOutputSchema,
      })
      expect(call.messages[1].content).toContain('E1.B1: Built a billing API in Go')
      expect(call.messages[1].content).toContain("## The candidate's own cover letter")

      // the made-up Kubernetes bullet is dropped, the honest one kept
      expect(r.bullets).toEqual([
        {
          id: 'E1.B1',
          text: 'Built a billing API in Go serving 1,200 requests per second.',
          entry: 'Software Engineer, Acme Corp',
          rewritten: 'Built a Go billing API serving 1,200 requests per second.',
        },
      ])
      expect(r.summary).toEqual({
        original: 'Backend engineer with 3+ years building APIs in Go and Node.js. 50% faster.',
        rewritten: output.summary,
      })
      expect(r.keywordsUsed).toEqual(['Go'])
      expect(r.missingSkills).toEqual(['Kubernetes'])
      expect(r.judge!.checks.find((c) => c.id === 'honesty')!.status).toBe('pass')
      expect(r).toMatchObject({
        attempts: r.judge!.ready ? 1 : 2,
        files: { resume: true, coverLetter: true },
      })

      const saved = repo.saveTailoring!.mock.calls[0][0]
      expect(saved.resume.latex).toContain(
        '\\resumeItem{Built a Go billing API serving 1,200 requests per second.}',
      )
      expect(saved.resume.latex).toContain(
        '\\small{Backend engineer with 3+ years building Go APIs',
      )
      // job skills lead the skills line
      expect(saved.resume.latex).toContain('\\textbf{Tools}: Docker, Redis')
      expect(saved.coverLetter.latex).toContain('\\begin{letter}{Hiring Team \\\\ Razor Pay}')
      expect(saved.coverLetter.text).toBe('I want to join Razor Pay.\n\nI build Go services.')
      expect(saved.content).toMatchObject({ fileStem: 'Jane_Doe_Razor_Pay', model: 'qwen2.5:7b' })
      // the cover letter didn't name the role
      expect(r.judge!.checks.find((c) => c.id === 'cover')!.status).toBe('warn')
    })

    it('retries once with the judge feedback and keeps the better attempt', async () => {
      judgeMock
        .mockImplementationOnce((i) => ready(realJudge(i), false))
        .mockImplementationOnce((i) => ready(realJudge(i), true))
      const r = await svc.tailor('u1', 'j1')
      expect(r.attempts).toBe(2)
      expect(r.judge!.ready).toBe(true)
      const retry = llm.generateJson.mock.calls[1][0]
      expect(retry.temperature).toBe(0.5)
      expect(retry.messages[1].content).toContain('previous attempt was rejected')
    })

    it('keeps the first attempt when the retry is worse', async () => {
      llm.generateJson
        .mockResolvedValueOnce(output)
        .mockResolvedValueOnce({ ...output, summary: 'Other summary.' })
      judgeMock
        .mockImplementationOnce((i) => ({
          ...ready(realJudge(i), false),
          score: { base: 50, tailored: 60, achievable: 80 },
        }))
        .mockImplementationOnce((i) => ({
          ...ready(realJudge(i), false),
          score: { base: 50, tailored: 40, achievable: 80 },
        }))
      const r = await svc.tailor('u1', 'j1')
      expect(r.attempts).toBe(2)
      expect(r.summary!.rewritten).toBe(output.summary)
    })

    it('trims the least relevant bullets until the resume fits one page', async () => {
      let calls = 0
      compiler.compile.mockImplementation(async (src: string) => {
        calls++
        // base compile, then two tailored compiles that run long
        return {
          pdf: Buffer.from('pdf'),
          pages: calls === 2 || calls === 3 ? 2 : 1,
          text: compileText(src),
        }
      })
      judgeMock.mockImplementation((i) => ready(realJudge(i), true))
      llm.generateJson.mockResolvedValue({
        ...output,
        bullets: [
          ...output.bullets,
          { id: 'E1.B2', rewritten: 'Cut deploy time by 40% using GitHub Actions pipelines.' },
        ],
      })
      const r = await svc.tailor('u1', 'j1')
      expect(r.dropped).toEqual([
        'Mentored two interns.',
        'Cut deploy time by 40% with GitHub Actions.',
      ])
      // a dropped rewrite isn't reported as kept
      expect(r.bullets.map((b) => b.id)).toEqual(['E1.B1'])
    })

    it(`stops trimming after ${MAX_DROPS} bullets or when nothing more can go`, async () => {
      const many = RESUME_TEX.replace(
        '\\resumeItem{Mentored two interns.}',
        Array.from({ length: 8 }, (_, i) => `\\resumeItem{Extra bullet ${i}.}`).join('\n        '),
      )
      templates.source.mockImplementation(async (_u: string, kind: string) =>
        kind === 'resume' ? many : null,
      )
      compiler.compile.mockImplementation(async (src: string) => ({
        pdf: Buffer.from('p'),
        pages: 2,
        text: compileText(src),
      }))
      judgeMock.mockImplementation((i) => ready(realJudge(i), true))
      const r = await svc.tailor('u1', 'j1')
      expect(r.dropped).toHaveLength(MAX_DROPS)

      templates.source.mockImplementation(async (_u: string, kind: string) =>
        kind === 'resume' ? RESUME_TEX : null,
      )
      const r2 = await svc.tailor('u1', 'j1')
      expect(r2.dropped).toHaveLength(2)
    })

    it('uses a default cover template and skips the cover PDF when there is no letter', async () => {
      templates.source.mockImplementation(async (_u: string, kind: string) =>
        kind === 'resume' ? RESUME_TEX : null,
      )
      llm.generateJson.mockResolvedValue({ ...output, coverLetterParagraphs: [] })
      jobService.getJobDetailForUser.mockResolvedValue({ ...detail, company: null })
      jobRepo.findProfileByUserId.mockResolvedValue({ ...profile, name: '' })
      const r = await svc.tailor('u1', 'j1')
      expect(r.files).toEqual({ resume: true, coverLetter: false })
      const saved = repo.saveTailoring!.mock.calls[0][0]
      expect(saved.coverLetter).toEqual({ text: '', latex: null, pdf: null })
      expect(saved.content.fileStem).toBe('Resume')
      // default template has no example body worth imitating... except the placeholder
      expect(llm.generateJson.mock.calls[0][0].messages[1].content).toContain('Body.')
    })

    it('copes with sparse job data and a template without a summary', async () => {
      const noSummary = RESUME_TEX.replace('\\section{Summary}', '\\section{Intro}')
      const emptyLetter = COVER_TEX.replace(/I am excited[\s\S]*systems\./, '')
      templates.source.mockImplementation(async (_u: string, kind: string) =>
        kind === 'resume' ? noSummary : emptyLetter,
      )
      jobService.getJobDetailForUser.mockResolvedValue({
        id: 'j1',
        title: 'Backend Engineer',
        descriptionText: null,
        company: { name: 'X' },
        matchDetail: null,
      })
      compiler.compile.mockImplementation(async (src: string) => ({
        pdf: Buffer.from('p'),
        pages: 1,
        text: compileText(src).replace(/jane@example\.com|\+1 555 0100/g, ''),
      }))
      const r = await svc.tailor('u1', 'j1')
      expect(r.summary).toBeNull()
      expect(r.missingSkills).toEqual([])
      expect(llm.generateJson.mock.calls[0][0].messages[1].content).not.toContain(
        'own cover letter',
      )
    })

    it('requires a profile, an active resume and a usable LaTeX template', async () => {
      jobRepo.findProfileByUserId.mockResolvedValueOnce(null)
      await expect(svc.tailor('u1', 'j1')).rejects.toBeInstanceOf(NotFoundException)
      repo.findActiveResumeId!.mockResolvedValueOnce(null)
      await expect(svc.tailor('u1', 'j1')).rejects.toBeInstanceOf(NotFoundException)
      templates.source.mockResolvedValueOnce(null)
      await expect(svc.tailor('u1', 'j1')).rejects.toThrow('Save your LaTeX resume')
      templates.source.mockImplementation(async () => '\\begin{document}nothing\\end{document}')
      await expect(svc.tailor('u1', 'j1')).rejects.toBeInstanceOf(BadRequestException)
      expect(llm.generateJson).not.toHaveBeenCalled()
    })

    it('refuses a second request for the same job while one is running', async () => {
      let release!: (v: unknown) => void
      llm.generateJson.mockReturnValueOnce(new Promise((r) => (release = r)))
      judgeMock.mockImplementation((i) => ready(realJudge(i), true))
      const first = svc.tailor('u1', 'j1')
      await new Promise((r) => setTimeout(r, 20))
      await expect(svc.tailor('u1', 'j1')).rejects.toBeInstanceOf(ConflictException)
      release(output)
      await first
      llm.generateJson.mockRejectedValueOnce(new Error('boom'))
      await expect(svc.tailor('u1', 'j1')).rejects.toThrow('boom')
      await expect(svc.tailor('u1', 'j1')).resolves.toMatchObject({ id: 'tv1' })
      // the taxonomy matcher is built once and reused (entries are also read per plan)
      expect(taxonomy.entries.mock.calls.length).toBeLessThan(6)
    })

    it("cuts cover sentences crediting one job with another job's work", async () => {
      llm.generateJson.mockResolvedValue({
        ...output,
        coverLetterParagraphs: [
          'At Acme Corp I shipped a caching layer with Redis. I want the Backend Engineer role.',
        ],
      })
      const r = await svc.tailor('u1', 'j1')
      // Redis only appears under the Gizmo project, not Acme Corp
      expect(r.coverLetter).toBe('I want the Backend Engineer role.')
      expect(r.judge!.checks.find((c) => c.id === 'cover')).toMatchObject({
        status: 'fail',
        detail: 'Removed 1 sentence crediting work to the wrong employer.',
      })
      // a letter that needed surgery is never "ready"; it was retried
      expect(r.judge!.ready).toBe(false)
      expect(r.attempts).toBe(2)
    })

    it('rejects rewrites that move a tool onto a bullet and ignores the company name as a skill gap', async () => {
      jobService.getJobDetailForUser.mockResolvedValue({
        ...detail,
        company: { name: 'Kubernetes Inc' },
      })
      llm.generateJson.mockResolvedValue({
        ...output,
        bullets: [
          { id: 'E1.B2', rewritten: 'Cut deploy time by 40% with GitHub Actions and Caching.' },
        ],
        coverLetterParagraphs: ['I want to join Kubernetes Inc.'],
      })
      judgeMock.mockImplementation((i) => ready(realJudge(i), true))
      const r = await svc.tailor('u1', 'j1')
      expect(r.bullets).toEqual([])
      expect(r.warnings[0]).toMatch(/^Kept 1 bullet/)
      expect(r.missingSkills).toEqual([])
      expect(r.judge!.checks.find((c) => c.id === 'honesty')!.status).toBe('pass')
    })
  })

  describe('model comparisons', () => {
    it('uses the given providers and stores nothing when persist is false', async () => {
      const chain = [{ kind: 'groq' as const, model: 'openai/gpt-oss-120b' }]
      const r = await svc.tailor('u1', 'j1', { chain, persist: false })
      expect(llm.generate.mock.calls[0][1]).toEqual({ chain })
      expect(repo.saveTailoring).not.toHaveBeenCalled()
      expect(r).toMatchObject({ id: '', files: { resume: false, coverLetter: false } })
      // only the base and tailored resumes compile, never the cover letter
      expect(
        compiler.compile.mock.calls.every(([src]: [string]) => !src.includes('\\opening')),
      ).toBe(true)
    })

    it('reports refused rewrites and cover cuts', async () => {
      llm.generateJson.mockResolvedValue({
        ...output,
        coverLetterParagraphs: ['I run Kubernetes clusters. I want the Backend Engineer role.'],
      })
      const r = await svc.tailor('u1', 'j1')
      expect(llm.generate.mock.calls[0][1]).toEqual({})
      expect(r.stats).toEqual({ rejectedBullets: 1, coverCuts: 1 })
      expect(repo.saveTailoring!.mock.calls[0][0].content.stats).toEqual(r.stats)
    })
  })

  describe('getLatest', () => {
    it('returns null when nothing has been generated', async () => {
      repo.findLatest!.mockResolvedValue(null)
      await expect(svc.getLatest('u1', 'j1')).resolves.toBeNull()
    })

    it('maps the stored row', async () => {
      const verdict = { ready: true } as Verdict
      repo.findLatest!.mockResolvedValue({
        id: 'tv1',
        contentJson: {
          summary: { original: 'a', rewritten: 'b' },
          bullets: [{ id: 'E1.B1' }],
          dropped: ['E2.B1'],
          warnings: ['w'],
          missingSkills: ['Go'],
          judge: verdict,
          attempts: 2,
          model: 'm',
          stats: { rejectedBullets: 3, coverCuts: 1 },
        },
        addedKeywords: ['React'],
        coverLetterText: 'Dear team',
        hasResumePdf: true,
        hasCoverPdf: false,
        createdAt,
      })
      await expect(svc.getLatest('u1', 'j1')).resolves.toEqual({
        id: 'tv1',
        jobId: 'j1',
        coverLetter: 'Dear team',
        summary: { original: 'a', rewritten: 'b' },
        bullets: [{ id: 'E1.B1' }],
        dropped: ['E2.B1'],
        keywordsUsed: ['React'],
        missingSkills: ['Go'],
        warnings: ['w'],
        judge: verdict,
        attempts: 2,
        model: 'm',
        stats: { rejectedBullets: 3, coverCuts: 1 },
        files: { resume: true, coverLetter: false },
        createdAt,
      })
    })

    it('fills defaults for rows from before LaTeX output', async () => {
      repo.findLatest!.mockResolvedValue({
        id: 'tv1',
        contentJson: null,
        addedKeywords: [],
        coverLetterText: null,
        hasResumePdf: false,
        hasCoverPdf: false,
        createdAt,
      })
      await expect(svc.getLatest('u1', 'j1')).resolves.toMatchObject({
        coverLetter: '',
        summary: null,
        bullets: [],
        dropped: [],
        judge: null,
        attempts: 1,
        model: null,
        stats: { rejectedBullets: 0, coverCuts: 0 },
      })
    })
  })

  describe('file', () => {
    const row = {
      contentJson: { fileStem: 'Jane_Doe_Acme' },
      resumeLatex: '\\resume',
      resumePdf: Buffer.from('r'),
      coverLatex: '\\cover',
      coverPdf: Buffer.from('c'),
    }

    it.each([
      ['resume.pdf', 'application/pdf', 'Jane_Doe_Acme_Resume.pdf', 'r'],
      ['resume.tex', 'application/x-tex', 'Jane_Doe_Acme_Resume.tex', '\\resume'],
      ['cover-letter.pdf', 'application/pdf', 'Jane_Doe_Acme_Cover_Letter.pdf', 'c'],
      ['cover-letter.tex', 'application/x-tex', 'Jane_Doe_Acme_Cover_Letter.tex', '\\cover'],
    ] as const)('serves %s', async (file, type, filename, body) => {
      repo.findFiles!.mockResolvedValue(row)
      const f = await svc.file('u1', 'j1', file)
      expect(f.type).toBe(type)
      expect(f.filename).toBe(filename)
      expect(f.buffer.toString()).toBe(body)
    })

    it('names files generically without a stored stem', async () => {
      repo.findFiles!.mockResolvedValue({ ...row, contentJson: null })
      await expect(svc.file('u1', 'j1', 'resume.pdf')).resolves.toMatchObject({
        filename: 'Tailored_Resume.pdf',
      })
    })

    it('404s when nothing was generated or the file is missing', async () => {
      repo.findFiles!.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...row, coverPdf: null })
      await expect(svc.file('u1', 'j1', 'resume.pdf')).rejects.toBeInstanceOf(NotFoundException)
      await expect(svc.file('u1', 'j1', 'cover-letter.pdf')).rejects.toBeInstanceOf(
        NotFoundException,
      )
    })
  })

  it('turns a verdict into retry feedback', () => {
    expect(
      feedbackFrom({
        ready: false,
        score: { base: 1, tailored: 1, achievable: 2 },
        underusedKeywords: ['Kafka'],
        flaggedBullets: ['x'],
        checks: [
          { id: 'match', label: 'Job match', status: 'warn', detail: '1 → 1' },
          { id: 'parse', label: 'ATS readability', status: 'pass', detail: 'ok' },
        ],
      }),
    ).toEqual({
      underusedKeywords: ['Kafka'],
      flaggedBullets: ['x'],
      problems: ['Job match: 1 → 1'],
    })
  })
})
