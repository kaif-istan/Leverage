import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { parseJakeResume } from '../latex/jake-resume'
import { parseLetter } from '../latex/letter'
import { LatexCompilerService } from '../latex/latex-compiler.service'
import { TemplatesRepository, type TemplateKind } from './templates.repository'

export const TEMPLATE_KINDS: readonly TemplateKind[] = ['resume', 'cover_letter']

export interface TemplateCheck {
  /** What the parser found, so the user can see the template was understood */
  summary: string
  /** Pages in the compiled PDF, or null when pdflatex isn't installed yet */
  pages: number | null
  warnings: string[]
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly repo: TemplatesRepository,
    private readonly compiler: LatexCompilerService,
  ) {}

  list(userId: string) {
    return this.repo.list(userId)
  }

  async get(userId: string, kind: TemplateKind) {
    const row = await this.repo.find(userId, kind)
    if (!row) throw new NotFoundException(`No ${kind.replace('_', ' ')} template saved yet`)
    return row
  }

  /** The saved source, or null; used by tailoring. */
  async source(userId: string, kind: TemplateKind): Promise<string | null> {
    return (await this.repo.find(userId, kind))?.source ?? null
  }

  async save(userId: string, kind: TemplateKind, source: string, filename?: string) {
    const check = await this.check(kind, source)
    const saved = await this.repo.upsert(userId, kind, source, filename ?? null)
    return { ...saved, check }
  }

  async remove(userId: string, kind: TemplateKind) {
    if (!(await this.repo.remove(userId, kind))) {
      throw new NotFoundException(`No ${kind.replace('_', ' ')} template saved yet`)
    }
    return { deleted: true }
  }

  /** Parses the template the way tailoring will, then makes sure it compiles. */
  async check(kind: TemplateKind, source: string): Promise<TemplateCheck> {
    let summary: string
    const warnings: string[] = []
    try {
      if (kind === 'resume') {
        const parsed = parseJakeResume(source)
        const bullets = parsed.entries.reduce((n, e) => n + e.bullets.length, 0)
        const withBullets = parsed.entries.filter((e) => e.bullets.length).length
        summary = `${withBullets} roles/projects, ${bullets} bullets, ${parsed.skills.length} skill lines`
        if (!parsed.summary)
          warnings.push('No Summary section found, so the summary will not be tailored.')
        if (!parsed.skills.length)
          warnings.push('No skill lines found, so skills will not be reordered.')
      } else {
        parseLetter(source)
        summary = 'Letter with recipient, opening and closing'
      }
    } catch (err) {
      throw new BadRequestException((err as Error).message)
    }

    let pages: number | null = null
    try {
      pages = (await this.compiler.compile(source)).pages
    } catch (err) {
      if (!(err instanceof ServiceUnavailableException)) {
        throw new BadRequestException((err as Error).message)
      }
      warnings.push(`Saved without a test compile: ${err.message}`)
    }
    if (pages !== null && pages > 1) {
      warnings.push(`It compiles to ${pages} pages; tailored versions are trimmed to one.`)
    }
    return { summary, pages, warnings }
  }
}
