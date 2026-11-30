import { renderReport, summarize, type BakeoffRow } from './bakeoff-report'

const row = (o: Partial<BakeoffRow>): BakeoffRow => ({
  provider: 'groq:x',
  job: 'SE (Acme)',
  ok: true,
  ready: true,
  base: 60,
  tailored: 70,
  achievable: 80,
  rewrites: 4,
  rejected: 1,
  coverCuts: 0,
  attempts: 1,
  seconds: 10,
  ...o,
})

describe('bakeoff report', () => {
  const rows = [
    row({}),
    row({
      ready: false,
      base: 50,
      tailored: 50,
      achievable: 50,
      rewrites: 2,
      rejected: 2,
      coverCuts: 1,
      seconds: 20,
    }),
    row({ ok: false, error: 'Groq rate limit hit | again', ready: false }),
    row({ provider: 'ollama:q', ready: false, rewrites: 0, rejected: 0, tailored: 60 }),
  ]

  it('summarizes each provider and ranks by ready rate, then gap closed', () => {
    const [groq, ollama] = summarize(rows)
    expect(groq).toEqual({
      provider: 'groq:x',
      runs: 3,
      errors: 1,
      readyRate: 0.5,
      avgGain: 5,
      // only the first run had room to improve: 10 of 20 points
      gapClosed: 0.5,
      avgRewrites: 3,
      rejectRate: 3 / 9,
      coverCutRate: 0.5,
      avgSeconds: 15,
    })
    expect(ollama).toMatchObject({
      provider: 'ollama:q',
      readyRate: 0,
      rejectRate: 0,
      gapClosed: 0,
    })
  })

  it('handles a provider whose every run failed', () => {
    expect(summarize([row({ ok: false })])[0]).toMatchObject({
      readyRate: 0,
      avgGain: 0,
      coverCutRate: 0,
      avgSeconds: 0,
    })
  })

  it('breaks ties by gap closed, then by fewer errors', () => {
    const tied = summarize([
      row({ provider: 'a', ready: false, tailored: 62 }),
      row({ provider: 'b', ready: false, tailored: 70 }),
      row({ provider: 'c', ready: false, tailored: 70 }),
      row({ provider: 'c', ok: false }),
    ])
    expect(tied.map((s) => s.provider)).toEqual(['b', 'c', 'a'])
  })

  it('renders a markdown report with skipped providers and every run', () => {
    const md = renderReport({
      rows,
      skipped: [{ spec: 'xai:grok', available: false, reason: 'XAI_API_KEY is not set' }],
      startedAt: new Date('2026-11-30T10:00:00Z'),
      finishedAt: new Date('2026-11-30T10:30:00Z'),
    })
    expect(md).toContain('# Model comparison')
    expect(md).toContain('| groq:x | 50% | 5 | 50% | 3 | 33% | 50% | 15s | 1/3 |')
    expect(md).toContain('- xai:grok: XAI_API_KEY is not set')
    expect(md).toContain('| groq:x | SE (Acme) | ready | 60 → 70 / 80 | 4 | 1 | 0 | 1 | 10s |')
    expect(md).toContain('| groq:x | SE (Acme) | error: Groq rate limit hit / again |')
    expect(
      renderReport({ rows: [], skipped: [], startedAt: new Date(), finishedAt: new Date() }),
    ).not.toContain('Skipped')
  })
})
