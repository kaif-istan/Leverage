import { NotFoundException } from '@nestjs/common'
import { createDbMock } from '../../test-utils/drizzle-mock'
import { InviteService } from './invite.service'

describe('InviteService', () => {
  let m: ReturnType<typeof createDbMock>
  let svc: InviteService

  beforeEach(() => {
    m = createDbMock()
    svc = new InviteService(m.db)
  })

  it('creates a code with an optional note', async () => {
    m.queue([{ code: 'ABCD-EFGH' }], [{ code: 'JKLM-NPQR' }])
    await expect(svc.create('u0', '  for Sam ')).resolves.toEqual({ code: 'ABCD-EFGH' })
    await svc.create('u0')
    const [first, second] = m.calls('values') as any[][]
    expect(first![0]).toMatchObject({ note: 'for Sam', createdBy: 'u0' })
    expect(first![0].code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(second![0].note).toBeNull()
  })

  it('lists codes with who used them', async () => {
    m.queue([{ code: 'ABCD-EFGH', usedBy: 'sam@b.com' }])
    await expect(svc.list()).resolves.toEqual([{ code: 'ABCD-EFGH', usedBy: 'sam@b.com' }])
    expect(m.calls('leftJoin')).toHaveLength(1)
  })

  it('revokes an unused code', async () => {
    m.queue([{ code: 'ABCD-EFGH' }])
    await expect(svc.revoke('abcd-efgh')).resolves.toEqual({ revoked: 'ABCD-EFGH' })
  })

  it('404s when the code is unknown or already used', async () => {
    m.queue([])
    await expect(svc.revoke('ABCD-EFGH')).rejects.toBeInstanceOf(NotFoundException)
  })
})
