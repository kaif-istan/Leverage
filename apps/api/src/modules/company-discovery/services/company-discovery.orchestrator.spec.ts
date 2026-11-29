import { CompanyDiscoveryOrchestrator } from './company-discovery.orchestrator'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('CompanyDiscoveryOrchestrator', () => {
  let m: ReturnType<typeof createDbMock>
  let yc: { scrapeYCDirectory: jest.Mock }
  let wellfound: { scrapeWellfoundDirectory: jest.Mock }
  let queue: { add: jest.Mock }
  let svc: CompanyDiscoveryOrchestrator

  beforeEach(() => {
    m = createDbMock()
    yc = { scrapeYCDirectory: jest.fn().mockResolvedValue(3) }
    wellfound = { scrapeWellfoundDirectory: jest.fn().mockResolvedValue(2) }
    queue = { add: jest.fn().mockResolvedValue(undefined) }
    svc = new CompanyDiscoveryOrchestrator(m.db, yc as any, wellfound as any, queue as any)
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined)
    jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined)
  })

  it('dispatches pending items to the probe queue', async () => {
    m.queue([{ id: 'q1' }, { id: 'q2' }])
    await svc.dispatchPendingProbes()
    expect(queue.add).toHaveBeenCalledTimes(2)
    expect(queue.add).toHaveBeenCalledWith(
      'probe-company',
      { queueId: 'q1' },
      expect.objectContaining({ attempts: 3 }),
    )
  })

  it('does nothing when the queue is empty', async () => {
    m.queue([])
    await svc.onApplicationBootstrap()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('logs dispatch failures', async () => {
    m.queue(new Error('db down'))
    await svc.dispatchPendingProbes()
    expect((svc as any).logger.error).toHaveBeenCalledWith(
      'Dispatching probes failed: db down',
      expect.any(String),
    )
  })

  it('runs YC discovery then dispatches', async () => {
    m.queue([])
    await svc.runYcDiscovery()
    expect(yc.scrapeYCDirectory).toHaveBeenCalledWith(200)
    expect(m.calls('select')).toHaveLength(1)
  })

  it('runs Wellfound discovery then dispatches', async () => {
    m.queue([])
    await svc.runWellfoundDiscovery()
    expect(wellfound.scrapeWellfoundDirectory).toHaveBeenCalled()
    expect(m.calls('select')).toHaveLength(1)
  })
})
