import { ConflictException } from '@nestjs/common'
import { BakeoffService, DEFAULT_JOBS } from './bakeoff.service'

const jobs = [
  { id: 'j1', title: 'SE', company: { name: 'Acme' } },
  { id: 'j2', title: 'BE', companyName: 'Beta' },
  { id: 'j3', title: 'FE' },
]

const result = (ready: boolean) => ({
  judge: { ready, score: { base: 60, tailored: 66, achievable: 70 } },
  bullets: [{}, {}],
  stats: { rejectedBullets: 1, coverCuts: 0 },
  attempts: ready ? 1 : 2,
})

const flush = () => new Promise((r) => setImmediate(r))

describe('BakeoffService', () => {
  let tailor: { tailor: jest.Mock }
  let jobService: { getJobsForUser: jest.Mock }
  let llm: { providers: jest.Mock }
  let svc: BakeoffService

  beforeEach(() => {
    tailor = { tailor: jest.fn().mockResolvedValue(result(true)) }
    jobService = { getJobsForUser: jest.fn().mockResolvedValue({ jobs, total: 3 }) }
    llm = {
      providers: jest.fn((chain: Array<{ kind: string; model: string }>) =>
        chain.map((s) =>
          s.kind === 'xai'
            ? { spec: `${s.kind}:${s.model}`, available: false, reason: 'XAI_API_KEY is not set' }
            : { spec: `${s.kind}:${s.model}`, available: true },
        ),
      ),
    }
    svc = new BakeoffService(tailor as any, jobService as any, llm as any)
    jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined)
  })

  it('starts idle', () => {
    expect(svc.status()).toMatchObject({ status: 'idle', done: 0, rows: [] })
  })

  it('runs every usable provider on the top jobs without saving, then reports', async () => {
    tailor.tailor.mockImplementation(async (_u: string, jobId: string, opts: any) => {
      if (jobId === 'j2' && opts.chain[0].kind === 'groq') throw new Error('Groq rate limit hit')
      return result(opts.chain[0].kind === 'groq')
    })
    const started = await svc.start('u1', {
      providers: 'groq:openai/gpt-oss-120b,ollama:qwen2.5:7b,xai:grok-4.3',
      jobs: 3,
    })
    expect(started).toMatchObject({ status: 'running', total: 6 })
    expect(started.skipped).toEqual([
      { spec: 'xai:grok-4.3', available: false, reason: 'XAI_API_KEY is not set' },
    ])
    expect(jobService.getJobsForUser).toHaveBeenCalledWith('u1', {
      page: 1,
      limit: 3,
      level: 'mine',
      eligibleOnly: true,
    })

    for (let i = 0; i < 20 && svc.status().status === 'running'; i++) await flush()
    const s = svc.status()
    expect(s.status).toBe('done')
    expect(s.done).toBe(6)
    // providers interleave per job
    expect(tailor.tailor.mock.calls.map((c) => `${c[1]}/${c[2].chain[0].kind}`)).toEqual([
      'j1/groq',
      'j1/ollama',
      'j2/groq',
      'j2/ollama',
      'j3/groq',
      'j3/ollama',
    ])
    expect(tailor.tailor.mock.calls[0][2].persist).toBe(false)
    expect(s.rows[0]).toMatchObject({
      provider: 'groq:openai/gpt-oss-120b',
      job: 'SE (Acme)',
      ok: true,
      ready: true,
      base: 60,
      tailored: 66,
      achievable: 70,
      rewrites: 2,
      rejected: 1,
      coverCuts: 0,
      attempts: 1,
    })
    expect(s.rows[2]).toMatchObject({ job: 'BE (Beta)', ok: false, error: 'Groq rate limit hit' })
    expect(s.rows[4]!.job).toBe('FE (?)')
    expect(s.summary!.map((x) => x.provider)).toEqual([
      'groq:openai/gpt-oss-120b',
      'ollama:qwen2.5:7b',
    ])
    expect(s.report).toContain('# Model comparison')
  })

  it('uses the default candidates and job count, clamped to 1–20', async () => {
    await svc.start('u1')
    expect(jobService.getJobsForUser.mock.calls[0][1].limit).toBe(DEFAULT_JOBS)
    expect(llm.providers.mock.calls[0][0].length).toBeGreaterThan(3)
    for (let i = 0; i < 40 && svc.status().status === 'running'; i++) await flush()
    await svc.start('u1', { jobs: 99 })
    expect(jobService.getJobsForUser.mock.calls[1][1].limit).toBe(20)
    for (let i = 0; i < 40 && svc.status().status === 'running'; i++) await flush()
    await svc.start('u1', { jobs: 0 })
    expect(jobService.getJobsForUser.mock.calls[2][1].limit).toBe(1)
  })

  it('refuses a second run while one is going', async () => {
    tailor.tailor.mockReturnValue(new Promise(() => undefined))
    await svc.start('u1', { providers: 'ollama:q', jobs: 1 })
    await expect(svc.start('u1')).rejects.toBeInstanceOf(ConflictException)
  })

  it('records a failure of the run itself', async () => {
    jest.spyOn(svc as any, 'run').mockRejectedValueOnce(new Error('db down'))
    await svc.start('u1', { providers: 'ollama:q', jobs: 1 })
    await flush()
    expect(svc.status()).toMatchObject({ status: 'failed', error: 'db down' })
  })
})
