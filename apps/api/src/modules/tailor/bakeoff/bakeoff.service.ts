import { ConflictException, Injectable, Logger } from '@nestjs/common'
import { JobService } from '../../job/services/job.service'
import { LlmClientService, type ProviderStatus } from '../../llm/llm-client.service'
import { parseChain, specLabel, type ProviderSpec } from '../../llm/providers'
import { TailorService } from '../services/tailor.service'
import { renderReport, summarize, type BakeoffRow, type BakeoffSummary } from './bakeoff-report'

/** Free or near-free candidates; ones without an API key are skipped. */
export const DEFAULT_CANDIDATES =
  'ollama:qwen2.5:7b,groq:openai/gpt-oss-120b,groq:llama-3.3-70b-versatile,gemini:gemini-flash-latest,openrouter:google/gemma-4-31b-it:free,xai:grok-4.3'

export const DEFAULT_JOBS = 6

export interface BakeoffState {
  status: 'idle' | 'running' | 'done' | 'failed'
  startedAt?: Date
  finishedAt?: Date
  done: number
  total: number
  rows: BakeoffRow[]
  skipped: ProviderStatus[]
  summary?: BakeoffSummary[]
  report?: string
  error?: string
}

/**
 * Runs the same top-ranked jobs through several LLM providers without saving
 * anything, and scores each with the judge. One run at a time.
 */
@Injectable()
export class BakeoffService {
  private readonly logger = new Logger(BakeoffService.name)
  private state: BakeoffState = { status: 'idle', done: 0, total: 0, rows: [], skipped: [] }

  constructor(
    private readonly tailor: TailorService,
    private readonly jobs: JobService,
    private readonly llm: LlmClientService,
  ) {}

  status(): BakeoffState {
    return this.state
  }

  /** Starts a run in the background and returns immediately. */
  async start(
    userId: string,
    opts: { providers?: string; jobs?: number } = {},
  ): Promise<BakeoffState> {
    if (this.state.status === 'running') {
      throw new ConflictException('A model comparison is already running.')
    }
    const candidates = parseChain(opts.providers || DEFAULT_CANDIDATES)
    const statuses = this.llm.providers(candidates)
    const usable = candidates.filter((_, i) => statuses[i]!.available)
    const { jobs } = await this.jobs.getJobsForUser(userId, {
      page: 1,
      limit: Math.min(Math.max(opts.jobs ?? DEFAULT_JOBS, 1), 20),
      level: 'mine',
      eligibleOnly: true,
    })

    this.state = {
      status: 'running',
      startedAt: new Date(),
      done: 0,
      total: usable.length * jobs.length,
      rows: [],
      skipped: statuses.filter((s) => !s.available),
    }
    void this.run(userId, usable, jobs).catch((err: Error) => {
      this.logger.error(`Model comparison failed: ${err.message}`)
      this.state = { ...this.state, status: 'failed', error: err.message, finishedAt: new Date() }
    })
    return this.state
  }

  /** Interleaves providers per job, which also spreads out free-tier rate limits. */
  private async run(userId: string, providers: ProviderSpec[], jobs: any[]): Promise<void> {
    for (const job of jobs) {
      for (const spec of providers) {
        this.state.rows.push(await this.one(userId, spec, job))
        this.state.done++
      }
    }
    const finishedAt = new Date()
    this.state = {
      ...this.state,
      status: 'done',
      finishedAt,
      summary: summarize(this.state.rows),
      report: renderReport({
        rows: this.state.rows,
        skipped: this.state.skipped,
        startedAt: this.state.startedAt!,
        finishedAt,
      }),
    }
  }

  private async one(userId: string, spec: ProviderSpec, job: any): Promise<BakeoffRow> {
    const provider = specLabel(spec)
    const label = `${job.title} (${job.company?.name ?? job.companyName ?? '?'})`
    const started = Date.now()
    const seconds = () => (Date.now() - started) / 1000
    try {
      const r = await this.tailor.tailor(userId, job.id, { chain: [spec], persist: false })
      const score = r.judge!.score
      return {
        provider,
        job: label,
        ok: true,
        ready: r.judge!.ready,
        base: score.base,
        tailored: score.tailored,
        achievable: score.achievable,
        rewrites: r.bullets.length,
        rejected: r.stats.rejectedBullets,
        coverCuts: r.stats.coverCuts,
        attempts: r.attempts,
        seconds: seconds(),
      }
    } catch (err) {
      return {
        provider,
        job: label,
        ok: false,
        error: (err as Error).message,
        ready: false,
        base: 0,
        tailored: 0,
        achievable: 0,
        rewrites: 0,
        rejected: 0,
        coverCuts: 0,
        attempts: 0,
        seconds: seconds(),
      }
    }
  }
}
