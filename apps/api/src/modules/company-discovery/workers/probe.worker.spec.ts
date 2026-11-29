import { ProbeWorker } from './probe.worker'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('ProbeWorker', () => {
  let m: ReturnType<typeof createDbMock>
  let probe: { probe: jest.Mock }
  let worker: ProbeWorker
  const job = { id: 'job-1', data: { queueId: 'q1' } } as any
  const item = (over: Record<string, any> = {}) => ({
    id: 'q1',
    companyName: 'Acme',
    websiteUrl: 'acme.com',
    status: 'pending',
    probeAttempts: 0,
    source: 'yc_directory',
    ...over,
  })

  beforeEach(() => {
    m = createDbMock()
    probe = { probe: jest.fn() }
    worker = new ProbeWorker(m.db, probe as any)
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn((worker as any).logger, level).mockImplementation(() => undefined)
  })

  it('confirms the company and creates a monitored companies row', async () => {
    probe.probe.mockResolvedValueOnce({ platform: 'ashby', slug: 'acme' })
    m.queue([item()], [], [], [])
    await worker.process(job)
    expect(probe.probe).toHaveBeenCalledWith('Acme', 'acme.com')
    const sets = m.calls('set').map((a) => a[0] as any)
    expect(sets[0]).toMatchObject({ status: 'probing' })
    expect(sets[1]).toMatchObject({ status: 'confirmed', probeAttempts: 1 })
    expect(m.calls('values')[0]![0]).toMatchObject({
      name: 'Acme',
      atsPlatform: 'ashby',
      atsSlug: 'acme',
      isMonitored: true,
    })
    expect(m.calls('onConflictDoUpdate')).toHaveLength(1)
  })

  it('schedules a retry in 7 days when nothing is found', async () => {
    probe.probe.mockResolvedValueOnce(null)
    m.queue([item({ websiteUrl: null })], [], [])
    await worker.process(job)
    expect(probe.probe).toHaveBeenCalledWith('Acme', undefined)
    const last = m.calls('set').at(-1)![0] as any
    expect(last).toMatchObject({ status: 'pending', probeAttempts: 1 })
    expect(last.nextProbeAt).toBeInstanceOf(Date)
  })

  it('gives up after 3 attempts', async () => {
    probe.probe.mockResolvedValueOnce(null)
    m.queue([item({ probeAttempts: 2 })], [], [])
    await worker.process(job)
    expect(m.calls('set').at(-1)![0]).toMatchObject({
      status: 'failed',
      probeAttempts: 3,
      nextProbeAt: null,
    })
  })

  it('resets to pending with the error on failure', async () => {
    probe.probe.mockRejectedValueOnce(new Error('network'))
    m.queue([item()], [], [])
    await worker.process(job)
    expect(m.calls('set').at(-1)![0]).toMatchObject({ status: 'pending', errorMessage: 'network' })
  })

  it.each([
    ['missing', []],
    ['not pending', [item({ status: 'confirmed' })]],
  ])('skips items that are %s', async (_label, rows) => {
    m.queue(rows)
    await worker.process(job)
    expect(probe.probe).not.toHaveBeenCalled()
  })
})
