import type { ProviderStatus } from '../../llm/llm-client.service'

/** One tailoring run of one provider on one job. */
export interface BakeoffRow {
  provider: string
  job: string
  ok: boolean
  error?: string
  ready: boolean
  base: number
  tailored: number
  achievable: number
  /** Bullet rewrites that made it into the resume */
  rewrites: number
  /** Rewrites refused for honesty */
  rejected: number
  coverCuts: number
  attempts: number
  seconds: number
}

export interface BakeoffSummary {
  provider: string
  runs: number
  errors: number
  /** Share of successful runs the judge marked ready (0–1) */
  readyRate: number
  /** Average tailored − base match points */
  avgGain: number
  /** Share of the possible gain reached: (tailored − base) / (achievable − base) */
  gapClosed: number
  avgRewrites: number
  /** Refused rewrites per accepted+refused rewrite (0–1) */
  rejectRate: number
  coverCutRate: number
  avgSeconds: number
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function summarize(rows: BakeoffRow[]): BakeoffSummary[] {
  const providers = [...new Set(rows.map((r) => r.provider))]
  return providers
    .map((provider) => {
      const all = rows.filter((r) => r.provider === provider)
      const ok = all.filter((r) => r.ok)
      const rewrites = ok.reduce((n, r) => n + r.rewrites, 0)
      const rejected = ok.reduce((n, r) => n + r.rejected, 0)
      const room = ok.filter((r) => r.achievable > r.base)
      return {
        provider,
        runs: all.length,
        errors: all.length - ok.length,
        readyRate: ok.length ? ok.filter((r) => r.ready).length / ok.length : 0,
        avgGain: avg(ok.map((r) => r.tailored - r.base)),
        gapClosed: avg(room.map((r) => (r.tailored - r.base) / (r.achievable - r.base))),
        avgRewrites: avg(ok.map((r) => r.rewrites)),
        rejectRate: rewrites + rejected ? rejected / (rewrites + rejected) : 0,
        coverCutRate: ok.length ? ok.filter((r) => r.coverCuts > 0).length / ok.length : 0,
        avgSeconds: avg(ok.map((r) => r.seconds)),
      }
    })
    .sort((a, b) => b.readyRate - a.readyRate || b.gapClosed - a.gapClosed || a.errors - b.errors)
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const num = (x: number) => (Math.round(x * 10) / 10).toString()

/** A readable markdown report: ranking first, then every run. */
export function renderReport(input: {
  rows: BakeoffRow[]
  skipped: ProviderStatus[]
  startedAt: Date
  finishedAt: Date
}): string {
  const summary = summarize(input.rows)
  const lines = [
    '# Model comparison',
    '',
    `${input.startedAt.toISOString()} to ${input.finishedAt.toISOString()}, ${input.rows.length} runs.`,
    '',
    'Ranked by how often the judge says "ready", then by how much of the possible match gain was reached.',
    '',
    '| Provider | Ready | Gain | Gap closed | Rewrites/job | Refused | Cover cuts | Avg time | Errors |',
    '|---|---|---|---|---|---|---|---|---|',
    ...summary.map(
      (s) =>
        `| ${s.provider} | ${pct(s.readyRate)} | ${num(s.avgGain)} | ${pct(s.gapClosed)} | ${num(s.avgRewrites)} | ${pct(s.rejectRate)} | ${pct(s.coverCutRate)} | ${num(s.avgSeconds)}s | ${s.errors}/${s.runs} |`,
    ),
  ]
  if (input.skipped.length) {
    lines.push(
      '',
      'Skipped (not configured):',
      ...input.skipped.map((s) => `- ${s.spec}: ${s.reason}`),
    )
  }
  lines.push(
    '',
    '## Every run',
    '',
    '| Provider | Job | Result | Match | Rewrites | Refused | Cover cuts | Attempts | Time |',
    '|---|---|---|---|---|---|---|---|---|',
    ...input.rows.map((r) =>
      r.ok
        ? `| ${r.provider} | ${r.job} | ${r.ready ? 'ready' : 'review'} | ${r.base} → ${r.tailored} / ${r.achievable} | ${r.rewrites} | ${r.rejected} | ${r.coverCuts} | ${r.attempts} | ${num(r.seconds)}s |`
        : `| ${r.provider} | ${r.job} | error: ${r.error?.replace(/\|/g, '/')} | | | | | | ${num(r.seconds)}s |`,
    ),
  )
  return lines.join('\n')
}
