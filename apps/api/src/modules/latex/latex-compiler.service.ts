import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { execFile } from 'child_process'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import pdfParse from 'pdf-parse'

export interface CompiledPdf {
  pdf: Buffer
  pages: number
  /** Text layer extracted from the PDF, roughly what an ATS parser sees */
  text: string
}

const INSTALL_HINT =
  'pdflatex is not installed. On macOS run: brew install --cask basictex, then sudo tlmgr install titlesec enumitem preprint'

/** Compiles LaTeX to PDF with pdflatex in a throwaway directory (shell escape disabled). */
@Injectable()
export class LatexCompilerService {
  private readonly logger = new Logger(LatexCompilerService.name)
  private readonly bin: string
  private readonly timeoutMs: number

  constructor(config: ConfigService) {
    this.bin = config.get<string>('LATEX_BIN', 'pdflatex')
    this.timeoutMs = Number(config.get('LATEX_TIMEOUT_MS', 60_000))
  }

  async compile(source: string): Promise<CompiledPdf> {
    const dir = await mkdtemp(join(tmpdir(), 'leverage-tex-'))
    try {
      await writeFile(join(dir, 'main.tex'), source, 'utf8')
      await this.run(dir)
      const pdf = await readFile(join(dir, 'main.pdf'))
      const parsed = await pdfParse(pdf)
      return { pdf, pages: parsed.numpages, text: parsed.text }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  private run(dir: string): Promise<void> {
    return new Promise((resolve, reject) => {
      execFile(
        this.bin,
        ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'main.tex'],
        { cwd: dir, timeout: this.timeoutMs },
        async (err) => {
          if (!err) return resolve()
          const e = err as NodeJS.ErrnoException & { killed?: boolean }
          if (e.code === 'ENOENT') return reject(new ServiceUnavailableException(INSTALL_HINT))
          if (e.killed) {
            return reject(
              new ServiceUnavailableException(
                `LaTeX compile took longer than ${Math.round(this.timeoutMs / 1000)}s`,
              ),
            )
          }
          const log = await readFile(join(dir, 'main.log'), 'utf8').catch(() => '')
          const reason = firstError(log) ?? e.message
          this.logger.warn(`pdflatex failed: ${reason}`)
          reject(new UnprocessableEntityException(`LaTeX failed to compile: ${reason}`))
        },
      )
    })
  }
}

/** The first "! ..." error from a pdflatex log, plus the line that caused it. */
export function firstError(log: string): string | null {
  const lines = log.split('\n')
  const i = lines.findIndex((l) => l.startsWith('!'))
  if (i < 0) return null
  const context = lines.slice(i + 1, i + 3).find((l) => /^l\.\d+/.test(l))
  return [lines[i]!.slice(1).trim(), context?.trim()].filter(Boolean).join(' at ')
}
