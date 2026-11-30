import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { JobService } from '../../job/services/job.service'
import { JobRepository } from '../../job/repositories/job.repository'
import { LlmClientService } from '../../llm/llm-client.service'
import type { ProviderSpec } from '../../llm/providers'
import { LatexCompilerService, type CompiledPdf } from '../../latex/latex-compiler.service'
import {
  applyResumeEdits,
  bulletsById,
  parseJakeResume,
  type ParsedResume,
  type ResumeEdits,
} from '../../latex/jake-resume'
import { defaultCoverTemplate, parseLetter, renderLetter } from '../../latex/letter'
import { latexToText } from '../../latex/latex-text'
import { TemplatesService } from '../../templates/templates.service'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'
import { TailorRepository } from '../repositories/tailor.repository'
import { TAILOR_JSON_SCHEMA, tailorOutputSchema } from '../schemas/tailor-output.schema'
import {
  guardTailorOutput,
  namedTerms,
  type GuardResult,
  type TailoredBullet,
} from '../utils/tailor-guard'
import { buildTailorMessages, type RetryFeedback, type TailorContext } from '../utils/tailor-prompt'
import { orderBullets, orderSkills, pickBulletToDrop } from '../utils/resume-plan'
import { buildMentions } from '../utils/skill-matcher'
import {
  better,
  judgeResume,
  requirements,
  type JudgeJob,
  type Mentions,
  type Verdict,
} from '../judge/resume-judge'

export const MAX_ATTEMPTS = 2
export const MAX_DROPS = 6

export type TailorFile = 'resume.pdf' | 'resume.tex' | 'cover-letter.pdf' | 'cover-letter.tex'
export const TAILOR_FILES: readonly TailorFile[] = [
  'resume.pdf',
  'resume.tex',
  'cover-letter.pdf',
  'cover-letter.tex',
]

export interface TailorOptions {
  /** Providers to use instead of the configured chain (model comparisons) */
  chain?: ProviderSpec[]
  /** Store the result as this job's latest tailoring (default true) */
  persist?: boolean
}

export interface TailorStats {
  /** Suggested rewrites refused for honesty */
  rejectedBullets: number
  /** Sentences cut from the cover letter */
  coverCuts: number
}

export interface TailorResult {
  id: string
  jobId: string
  coverLetter: string
  summary: { original: string; rewritten: string } | null
  bullets: TailoredBullet[]
  /** Text of the bullets cut to keep the resume to one page */
  dropped: string[]
  keywordsUsed: string[]
  /** Required skills the candidate lacks: never claimed */
  missingSkills: string[]
  warnings: string[]
  judge: Verdict | null
  attempts: number
  model: string | null
  stats: TailorStats
  files: { resume: boolean; coverLetter: boolean }
  createdAt: Date
}

interface StoredContent {
  summary?: TailorResult['summary']
  bullets?: TailoredBullet[]
  dropped?: string[]
  warnings?: string[]
  missingSkills?: string[]
  judge?: Verdict
  attempts?: number
  model?: string
  stats?: TailorStats
  fileStem?: string
}

interface Attempt {
  model: string
  guarded: GuardResult
  latex: string
  pdf: CompiledPdf
  verdict: Verdict
  dropped: string[]
}

interface Plan {
  template: string
  /** Each job/project with the names its bullets use */
  employers: Array<{ name: string; terms: string[] }>
  parsed: ParsedResume
  base: CompiledPdf
  /** Every skill/tool name worth checking rewrites against */
  skillNames: string[]
  job: JudgeJob
  missingSkills: string[]
  knownSkills: string[]
  contact: string[]
  context: TailorContext
  jobText: string
  allowedNumbersText: string
}

const NO_RESUME = 'Upload your resume on the profile page before tailoring.'
const NO_TEMPLATE = 'Save your LaTeX resume on the profile page before tailoring.'

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0) : []

const stem = (...parts: string[]) =>
  parts
    .join('_')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

@Injectable()
export class TailorService {
  /** user:job pairs being generated right now; a local model takes a while */
  private readonly inFlight = new Set<string>()
  private matcher: Mentions | null = null

  constructor(
    private readonly jobService: JobService,
    private readonly jobRepo: JobRepository,
    private readonly repo: TailorRepository,
    private readonly llm: LlmClientService,
    private readonly compiler: LatexCompilerService,
    private readonly templates: TemplatesService,
    private readonly taxonomy: TaxonomyNormalizerService,
  ) {}

  private get mentions(): Mentions {
    this.matcher ??= buildMentions(this.taxonomy.entries(), (s) => this.taxonomy.normalizeOne(s))
    return this.matcher
  }

  async getLatest(userId: string, jobId: string): Promise<TailorResult | null> {
    const row = await this.repo.findLatest(userId, jobId)
    if (!row) return null
    const c = (row.contentJson ?? {}) as StoredContent
    return {
      id: row.id,
      jobId,
      coverLetter: row.coverLetterText ?? '',
      summary: c.summary ?? null,
      bullets: c.bullets ?? [],
      dropped: c.dropped ?? [],
      keywordsUsed: row.addedKeywords,
      missingSkills: c.missingSkills ?? [],
      warnings: c.warnings ?? [],
      judge: c.judge ?? null,
      attempts: c.attempts ?? 1,
      model: c.model ?? null,
      stats: c.stats ?? { rejectedBullets: 0, coverCuts: 0 },
      files: { resume: row.hasResumePdf, coverLetter: row.hasCoverPdf },
      createdAt: row.createdAt,
    }
  }

  async file(userId: string, jobId: string, file: TailorFile) {
    const row = await this.repo.findFiles(userId, jobId)
    const content = {
      'resume.pdf': row?.resumePdf,
      'resume.tex': row?.resumeLatex,
      'cover-letter.pdf': row?.coverPdf,
      'cover-letter.tex': row?.coverLatex,
    }[file]
    if (!row || !content) {
      throw new NotFoundException('No generated file yet. Tailor this job (or regenerate) first.')
    }
    const c = (row.contentJson ?? {}) as StoredContent
    const pdf = file.endsWith('.pdf')
    const kind = file.startsWith('resume') ? 'Resume' : 'Cover_Letter'
    return {
      buffer: pdf ? (content as Buffer) : Buffer.from(content as string, 'utf8'),
      type: pdf ? 'application/pdf' : 'application/x-tex',
      filename: `${stem(c.fileStem ?? 'Tailored', kind)}.${pdf ? 'pdf' : 'tex'}`,
    }
  }

  async tailor(userId: string, jobId: string, opts: TailorOptions = {}): Promise<TailorResult> {
    const key = `${userId}:${jobId}`
    if (this.inFlight.has(key)) {
      throw new ConflictException('Already tailoring this job. Give it a minute.')
    }
    this.inFlight.add(key)
    try {
      return await this.generate(userId, jobId, opts)
    } finally {
      this.inFlight.delete(key)
    }
  }

  private async generate(
    userId: string,
    jobId: string,
    opts: TailorOptions,
  ): Promise<TailorResult> {
    const profile = await this.jobRepo.findProfileByUserId(userId)
    if (!profile) throw new NotFoundException(NO_RESUME)
    const baseResumeId = await this.repo.findActiveResumeId(userId)
    if (!baseResumeId) throw new NotFoundException(NO_RESUME)
    const template = await this.templates.source(userId, 'resume')
    if (!template) throw new BadRequestException(NO_TEMPLATE)
    const coverTemplate =
      (await this.templates.source(userId, 'cover_letter')) ??
      defaultCoverTemplate({ ...profile, name: profile.name })

    const detail = await this.jobService.getJobDetailForUser(userId, jobId)
    const plan = await this.plan(template, coverTemplate, profile, detail)

    // Generate, judge, and give the model one targeted retry when it falls short
    let best = await this.attempt(plan, undefined, opts.chain)
    let attempts = 1
    while (!best.verdict.ready && attempts < MAX_ATTEMPTS) {
      attempts++
      const next = await this.attempt(plan, feedbackFrom(best.verdict), opts.chain)
      if (better(next.verdict, best.verdict)) best = next
    }

    const companyName: string = detail.company?.name ?? ''
    const coverLatex = renderLetter(coverTemplate, parseLetter(coverTemplate), {
      recipientLines: ['Hiring Team', companyName].filter(Boolean),
      paragraphs: best.guarded.coverParagraphs,
    })
    const persist = opts.persist ?? true
    const coverPdf =
      persist && best.guarded.coverParagraphs.length
        ? (await this.compiler.compile(coverLatex)).pdf
        : null

    const g = best.guarded
    const summary =
      g.summary && plan.parsed.summary
        ? { original: plan.parsed.summary.text, rewritten: g.summary }
        : null
    const keptBullets = g.bullets.filter((b) => !best.dropped.includes(b.id))
    const byId = bulletsById(plan.parsed)
    const dropped = best.dropped.map((id) => byId.get(id)!.text)
    const model = best.model
    const stats: TailorStats = {
      rejectedBullets: g.rejectedBullets,
      coverCuts: g.coverIssues.length + g.coverNotes.length,
    }
    const fileStem = stem(profile.name || 'Resume', companyName)
    const content = {
      summary,
      bullets: keptBullets,
      dropped,
      warnings: g.warnings,
      missingSkills: plan.missingSkills,
      judge: best.verdict,
      attempts,
      model,
      stats,
      fileStem,
    }
    const coverText = g.coverParagraphs.join('\n\n')
    const saved = persist
      ? await this.repo.saveTailoring({
          userId,
          jobId,
          baseResumeId,
          coverLetter: { text: coverText, latex: coverPdf ? coverLatex : null, pdf: coverPdf },
          resume: { latex: best.latex, pdf: best.pdf.pdf },
          content,
          keywords: g.keywordsUsed,
        })
      : { id: '', createdAt: new Date() }

    return {
      id: saved.id,
      jobId,
      coverLetter: coverText,
      summary,
      bullets: keptBullets,
      dropped,
      keywordsUsed: g.keywordsUsed,
      missingSkills: plan.missingSkills,
      warnings: g.warnings,
      judge: best.verdict,
      attempts,
      model,
      stats,
      files: { resume: persist, coverLetter: Boolean(coverPdf) },
      createdAt: saved.createdAt,
    }
  }

  private async plan(
    template: string,
    coverTemplate: string,
    profile: any,
    detail: any,
  ): Promise<Plan> {
    let parsed: ParsedResume
    let coverExample: string
    try {
      parsed = parseJakeResume(template)
      coverExample = parseLetter(coverTemplate).body.text
    } catch (err) {
      throw new BadRequestException(`Your saved template can't be used: ${(err as Error).message}`)
    }
    const base = await this.compiler.compile(template)

    const job: JudgeJob = {
      title: detail.title,
      requiredSkills: strings(detail.requiredSkills),
      preferredSkills: strings(detail.preferredSkills),
      technologies: strings(detail.technologies),
    }
    const companyName: string = detail.company?.name ?? ''
    // A posting naming its own product ("New Relic") isn't a skill gap to avoid mentioning
    const missingSkills = strings(detail.matchDetail?.missingRequiredSkills).filter(
      (s) => !companyName || !companyName.toLowerCase().includes(s.toLowerCase()),
    )
    const resumeSkills = parsed.skills.flatMap((l) => l.items.map(latexToText))
    const knownSkills = [
      ...new Set([...resumeSkills, ...strings(profile.skills), ...strings(profile.technologies)]),
    ]
    const descriptionText: string = detail.descriptionText ?? ''

    const email = base.text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0]
    const phone = base.text.match(/\+?\d[\d -]{7,}\d/)?.[0]

    const skillNames = [
      ...new Set([
        ...this.taxonomy.entries().map((e) => e.name),
        ...knownSkills,
        ...requirements(job).map((r) => r.skill),
      ]),
    ]

    const employers = parsed.entries
      .filter((e) => e.bullets.length)
      .map((e) => ({
        // jobs are known by company, projects by the name before " – "
        name: /experience/i.test(e.section) ? e.subtitle : e.title.split(/\s+[–|-]\s+/)[0]!,
        terms: [...new Set(e.bullets.flatMap((b) => namedTerms(`x ${b.text}`)))],
      }))
      .filter((e) => e.name.trim().length > 0)

    return {
      template,
      employers,
      parsed,
      base,
      skillNames,
      job,
      missingSkills,
      knownSkills,
      contact: [email, phone].filter((x): x is string => Boolean(x)),
      jobText: [
        job.title,
        descriptionText,
        ...job.requiredSkills,
        ...job.preferredSkills,
        ...job.technologies,
      ].join('\n'),
      allowedNumbersText: [base.text, descriptionText].join('\n'),
      context: {
        candidateName: profile.name,
        summary: parsed.summary?.text ?? null,
        entries: parsed.entries.map((e) => ({
          id: e.id,
          section: e.section,
          title: e.title,
          subtitle: e.subtitle,
          bullets: e.bullets.map((b) => ({ id: b.id, text: b.text })),
        })),
        skills: resumeSkills,
        job: { title: job.title, companyName, descriptionText },
        matchedSkills: strings(detail.matchDetail?.matchedSkills),
        missingSkills,
        coverExample: coverExample || null,
      },
    }
  }

  private async attempt(
    plan: Plan,
    feedback?: RetryFeedback,
    chain?: ProviderSpec[],
  ): Promise<Attempt> {
    const { parsed, job } = plan
    const { data: output, model } = await this.llm.generate(
      {
        task: 'job tailoring',
        jsonSchema: TAILOR_JSON_SCHEMA,
        schema: tailorOutputSchema,
        temperature: feedback ? 0.5 : 0.3,
        messages: buildTailorMessages({ ...plan.context, feedback }),
      },
      chain ? { chain } : {},
    )

    const sources = parsed.entries.flatMap((e) =>
      e.bullets.map((b) => ({
        id: b.id,
        text: b.text,
        entry: e.subtitle && e.subtitle !== e.title ? `${e.title}, ${e.subtitle}` : e.title,
      })),
    )
    const guarded = guardTailorOutput({
      output,
      bullets: sources,
      originalSummary: parsed.summary?.text ?? null,
      missingSkills: plan.missingSkills,
      resumeText: plan.base.text,
      allowedNumbersText: plan.allowedNumbersText,
      jobText: plan.jobText,
      introducedSkills: (original, rewritten) => this.introducedSkills(plan, original, rewritten),
      employers: plan.employers,
    })

    const texts = new Map(sources.map((s) => [s.id, s.text]))
    for (const b of guarded.bullets) texts.set(b.id, b.rewritten)
    const edits: ResumeEdits & { order: Record<string, string[]> } = {
      summary: guarded.summary ?? undefined,
      bullets: Object.fromEntries(guarded.bullets.map((b) => [b.id, b.rewritten])),
      order: orderBullets(parsed, texts, job, this.mentions),
      skills: orderSkills(parsed, job, this.mentions),
    }

    // Keep it to one page by cutting the least relevant bullets
    let latex = applyResumeEdits(plan.template, parsed, edits)
    let pdf = await this.compiler.compile(latex)
    const dropped: string[] = []
    while (pdf.pages > 1 && dropped.length < MAX_DROPS) {
      const cut = pickBulletToDrop(parsed, edits.order, texts, job, this.mentions)
      if (!cut) break
      edits.order[cut.entryId] = edits.order[cut.entryId]!.filter((id) => id !== cut.bulletId)
      dropped.push(cut.bulletId)
      latex = applyResumeEdits(plan.template, parsed, edits)
      pdf = await this.compiler.compile(latex)
    }

    const kept = Object.values(edits.order).flat()
    const rewrittenKept = guarded.bullets.filter((b) => kept.includes(b.id)).map((b) => b.rewritten)
    const verdict = judgeResume({
      job,
      baseText: plan.base.text,
      tailoredText: pdf.text,
      pages: pdf.pages,
      expectedText: [
        guarded.summary ?? parsed.summary?.text ?? '',
        ...kept.map((id) => texts.get(id)!),
      ].join('\n'),
      contact: plan.contact,
      missingSkills: plan.missingSkills,
      rewrittenBullets: rewrittenKept,
      rewrittenSummary: guarded.summary,
      coverLetterText: guarded.coverParagraphs.join('\n'),
      coverIssues: guarded.coverIssues,
      coverNotes: guarded.coverNotes,
      knownSkills: plan.knownSkills,
      mentions: this.mentions,
    })

    return { model, guarded, latex, pdf, verdict, dropped }
  }

  /** Tools named in a rewrite that the original neither names nor implies ("caching" moved onto a bullet). */
  private introducedSkills(plan: Plan, original: string, rewritten: string): string[] {
    const inOriginal = plan.skillNames.filter((n) => this.mentions(original, n))
    const implied = new Set(this.taxonomy.withImplied(inOriginal).map((n) => n.toLowerCase()))
    return plan.skillNames.filter(
      (n) =>
        this.mentions(rewritten, n) &&
        !this.mentions(original, n) &&
        !implied.has(this.taxonomy.normalizeOne(n).toLowerCase()),
    )
  }
}

/** Turns a judge verdict into concrete instructions for the retry. */
export function feedbackFrom(v: Verdict): RetryFeedback {
  return {
    underusedKeywords: v.underusedKeywords,
    flaggedBullets: v.flaggedBullets,
    problems: v.checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}: ${c.detail}`),
  }
}
