import { ForbiddenException } from '@nestjs/common'
import { AdminGuard } from './admin.guard'
import { readAccessPolicy } from './access-policy'

describe('AdminGuard', () => {
  const guard = new AdminGuard(readAccessPolicy({ ADMIN_EMAILS: 'owner@b.com' }))
  const ctx = (user?: { email?: string }) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any

  it('lets the admin through', () => {
    expect(guard.canActivate(ctx({ email: 'Owner@b.com' }))).toBe(true)
  })

  it('rejects everyone else, including requests without a user', () => {
    expect(() => guard.canActivate(ctx({ email: 'a@b.com' }))).toThrow(ForbiddenException)
    expect(() => guard.canActivate(ctx({}))).toThrow(ForbiddenException)
    expect(() => guard.canActivate(ctx())).toThrow(ForbiddenException)
  })
})
