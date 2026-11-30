import { HttpException } from '@nestjs/common'
import { createDbMock } from '../../test-utils/drizzle-mock'
import { readAccessPolicy } from './access-policy'
import { UsageService } from './usage.service'

describe('UsageService', () => {
  const NOW = new Date('2026-12-01T12:00:00Z').getTime()
  const user = { id: 'u1', email: 'a@b.com' }
  const admin = { id: 'u0', email: 'owner@b.com' }
  let m: ReturnType<typeof createDbMock>
  let svc: UsageService

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW)
    m = createDbMock()
    svc = new UsageService(
      m.db,
      readAccessPolicy({ ADMIN_EMAILS: 'owner@b.com', TAILOR_DAILY_LIMIT: '2' }),
    )
  })
  afterEach(() => jest.useRealTimers())

  describe('consume', () => {
    it('records the action when under the cap', async () => {
      m.queue([{ used: 1, oldest: new Date(NOW - 1000) }], [{ id: 'e1' }])
      await expect(svc.consume(user, 'tailor')).resolves.toBe('e1')
      expect(m.calls('values')[0]).toEqual([{ userId: 'u1', kind: 'tailor' }])
    })

    it('throws 429 with the wait when at the cap', async () => {
      // oldest event 21.5 hours ago frees up in 2.5h → "3 hours"
      m.queue([{ used: '2', oldest: new Date(NOW - 21.5 * 3600_000).toISOString() }])
      const err = await svc.consume(user, 'tailor').catch((e) => e)
      expect(err).toBeInstanceOf(HttpException)
      expect(err.getStatus()).toBe(429)
      expect(err.message).toBe(
        'Daily limit reached: 2 tailorings per 24 hours during the beta. Try again in 3 hours.',
      )
      expect(m.calls('insert')).toHaveLength(0)
    })

    it('says 24 hours when a zero cap leaves nothing to wait for', async () => {
      svc = new UsageService(m.db, readAccessPolicy({ RESUME_UPLOAD_DAILY_LIMIT: '0' }))
      m.queue([])
      await expect(svc.consume(user, 'resume_upload')).rejects.toThrow(
        '0 resume uploads per 24 hours during the beta. Try again in 24 hours.',
      )
    })

    it('never caps the admin but still records', async () => {
      m.queue([{ id: 'e2' }])
      await expect(svc.consume(admin, 'tailor')).resolves.toBe('e2')
      expect(m.calls('select')).toHaveLength(0)
    })
  })

  describe('meter', () => {
    it('runs the action after consuming a slot', async () => {
      m.queue([{ used: 0, oldest: null }], [{ id: 'e1' }])
      await expect(svc.meter(user, 'tailor', async () => 'done')).resolves.toBe('done')
      expect(m.calls('delete')).toHaveLength(0)
    })

    it('refunds the slot when the action fails', async () => {
      m.queue([{ used: 0, oldest: null }], [{ id: 'e1' }], [])
      const boom = new Error('provider down')
      await expect(
        svc.meter(user, 'tailor', async () => {
          throw boom
        }),
      ).rejects.toBe(boom)
      expect(m.calls('delete')).toHaveLength(1)
    })

    it('does not run the action when over the cap', async () => {
      m.queue([{ used: 5, oldest: new Date(NOW) }])
      const run = jest.fn()
      await expect(svc.meter(user, 'tailor', run)).rejects.toBeInstanceOf(HttpException)
      expect(run).not.toHaveBeenCalled()
    })
  })

  it('summarizes usage with reset times', async () => {
    m.queue([{ used: 1, oldest: new Date(NOW - 3600_000) }], [])
    await expect(svc.summary(user)).resolves.toEqual({
      admin: false,
      tailor: { used: 1, limit: 2, resetsAt: new Date(NOW + 23 * 3600_000).toISOString() },
      resume_upload: { used: 0, limit: 5, resetsAt: null },
    })
  })

  it('shows no limits for the admin', async () => {
    m.queue([{ used: 4, oldest: null }], [{ used: 0, oldest: null }])
    const s = await svc.summary(admin)
    expect(s.admin).toBe(true)
    expect(s.tailor.limit).toBeNull()
    expect(s.resume_upload).toEqual({ used: 0, limit: null, resetsAt: null })
  })
})
