import { HealthController } from './health.controller'

describe('HealthController', () => {
  it('runs a liveness check with no indicators', async () => {
    const health = { check: jest.fn().mockResolvedValue({ status: 'ok' }) }
    await expect(new HealthController(health as any).check()).resolves.toEqual({ status: 'ok' })
    expect(health.check).toHaveBeenCalledWith([])
  })
})
