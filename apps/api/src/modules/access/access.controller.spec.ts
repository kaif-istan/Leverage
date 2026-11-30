import { AccessController } from './access.controller'

describe('AccessController', () => {
  const usage = { summary: jest.fn().mockResolvedValue({ admin: false }) }
  const invites = {
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ code: 'ABCD-EFGH' }),
    revoke: jest.fn().mockResolvedValue({ revoked: 'ABCD-EFGH' }),
  }
  const controller = new AccessController(usage as any, invites as any)
  const req = { user: { id: 'u0', email: 'owner@b.com' } }

  it('returns the caller usage', async () => {
    await expect(controller.summary(req)).resolves.toEqual({ admin: false })
    expect(usage.summary).toHaveBeenCalledWith(req.user)
  })

  it('lists, creates and revokes invites', async () => {
    await controller.list()
    await expect(controller.create(req, { note: 'Sam' })).resolves.toEqual({ code: 'ABCD-EFGH' })
    await controller.revoke('ABCD-EFGH')
    expect(invites.list).toHaveBeenCalled()
    expect(invites.create).toHaveBeenCalledWith('u0', 'Sam')
    expect(invites.revoke).toHaveBeenCalledWith('ABCD-EFGH')
  })
})
