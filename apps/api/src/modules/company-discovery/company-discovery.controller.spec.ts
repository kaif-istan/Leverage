import { CompanyDiscoveryController } from './company-discovery.controller'
import { createDbMock } from '../../test-utils/drizzle-mock'

describe('CompanyDiscoveryController', () => {
  let m: ReturnType<typeof createDbMock>
  let probe: { probe: jest.Mock }
  let orchestrator: { runYcDiscovery: jest.Mock; runWellfoundDiscovery: jest.Mock }
  let controller: CompanyDiscoveryController

  beforeEach(() => {
    m = createDbMock()
    probe = { probe: jest.fn() }
    orchestrator = {
      runYcDiscovery: jest.fn().mockResolvedValue(undefined),
      runWellfoundDiscovery: jest.fn().mockResolvedValue(undefined),
    }
    controller = new CompanyDiscoveryController(m.db, probe as any, orchestrator as any)
  })

  it('lists companies', async () => {
    m.queue([{ id: 'c1' }])
    await expect(controller.getMonitoredCompanies()).resolves.toEqual([{ id: 'c1' }])
  })

  it('returns stats', async () => {
    m.queue([{ count: 164 }], [{ total: 10, pending: 1, probing: 2, confirmed: 6, failed: 1 }])
    await expect(controller.getStats()).resolves.toEqual({
      monitoredCount: 164,
      queue: { total: 10, pending: 1, probing: 2, confirmed: 6, failed: 1 },
    })
  })

  it('returns zeroed stats when tables are empty', async () => {
    m.queue([], [])
    await expect(controller.getStats()).resolves.toEqual({
      monitoredCount: 0,
      queue: { total: 0, pending: 0, probing: 0, confirmed: 0, failed: 0 },
    })
  })

  it('probes and upserts a company', async () => {
    probe.probe.mockResolvedValueOnce({ platform: 'greenhouse', slug: 'acme' })
    m.queue([{ id: 'c1', slug: 'acme' }])
    await expect(
      controller.probeCompany({ name: 'Acme', websiteUrl: 'acme.com' }),
    ).resolves.toEqual({ success: true, data: { id: 'c1', slug: 'acme' } })
    expect(probe.probe).toHaveBeenCalledWith('Acme', 'acme.com')
    expect(m.calls('values')[0]![0]).toMatchObject({
      name: 'Acme',
      atsPlatform: 'greenhouse',
      atsSlug: 'acme',
    })
  })

  it('reports when no ATS is found', async () => {
    probe.probe.mockResolvedValueOnce(null)
    await expect(controller.probeCompany({ name: 'Nobody' })).resolves.toMatchObject({
      success: false,
    })
  })

  it('queues YC and Wellfound discovery in the background', async () => {
    await expect(controller.triggerYcDiscovery()).resolves.toMatchObject({
      message: expect.stringContaining('YC'),
    })
    await expect(controller.triggerWellfoundDiscovery()).resolves.toMatchObject({
      message: expect.stringContaining('Wellfound'),
    })
    expect(orchestrator.runYcDiscovery).toHaveBeenCalled()
    expect(orchestrator.runWellfoundDiscovery).toHaveBeenCalled()
  })
})
