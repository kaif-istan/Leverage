import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common'
import * as bcrypt from 'bcryptjs'
import { AuthService, normalizeEmail } from './auth.service'
import { readAccessPolicy, type AccessPolicy } from '../access/access-policy'
import { createDbMock } from '../../test-utils/drizzle-mock'

jest.mock('bcryptjs')
const mockedBcrypt = bcrypt as jest.Mocked<typeof bcrypt>

describe('AuthService', () => {
  const jwt = { sign: jest.fn().mockReturnValue('signed-token') }
  let m: ReturnType<typeof createDbMock>
  let service: AuthService
  let policy: AccessPolicy

  beforeEach(() => {
    jest.clearAllMocks()
    m = createDbMock()
    policy = readAccessPolicy({ ADMIN_EMAILS: 'owner@b.com' })
    service = new AuthService(m.db, jwt as any, policy)
  })

  describe('validateUser', () => {
    it('returns the user when the password matches', async () => {
      m.queue([{ id: 'u1', email: 'a@b.com', passwordHash: 'hash' }])
      mockedBcrypt.compare.mockResolvedValueOnce(true as never)
      await expect(service.validateUser('a@b.com', 'pw')).resolves.toMatchObject({ id: 'u1' })
      expect(mockedBcrypt.compare).toHaveBeenCalledWith('pw', 'hash')
    })

    it('returns null when no user exists', async () => {
      m.queue([])
      await expect(service.validateUser('x@y.com', 'pw')).resolves.toBeNull()
    })

    it('returns null when the user has no password hash', async () => {
      m.queue([{ id: 'u1', passwordHash: null }])
      await expect(service.validateUser('a@b.com', 'pw')).resolves.toBeNull()
      expect(mockedBcrypt.compare).not.toHaveBeenCalled()
    })

    it('returns null when the password is wrong', async () => {
      m.queue([{ id: 'u1', passwordHash: 'hash' }])
      mockedBcrypt.compare.mockResolvedValueOnce(false as never)
      await expect(service.validateUser('a@b.com', 'bad')).resolves.toBeNull()
    })
  })

  it('login signs a JWT with sub and email', async () => {
    await expect(service.login('u1', 'a@b.com', 'Kaif')).resolves.toEqual({
      accessToken: 'signed-token',
      user: { id: 'u1', email: 'a@b.com', name: 'Kaif' },
    })
    expect(jwt.sign).toHaveBeenCalledWith({ sub: 'u1', email: 'a@b.com' })
  })

  describe('findUserById', () => {
    it('returns the user', async () => {
      m.queue([{ id: 'u1' }])
      await expect(service.findUserById('u1')).resolves.toEqual({ id: 'u1' })
    })
    it('returns null when missing', async () => {
      m.queue([])
      await expect(service.findUserById('nope')).resolves.toBeNull()
    })
  })

  it('reports admins and the registration mode', () => {
    expect(service.isAdmin('Owner@B.com')).toBe(true)
    expect(service.isAdmin('a@b.com')).toBe(false)
    expect(service.registrationMode).toBe('invite')
  })

  it('normalizes emails', () => {
    expect(normalizeEmail('  Kaif@Example.COM ')).toBe('kaif@example.com')
  })

  describe('register', () => {
    const input = { email: 'New@B.com ', password: 'pw', name: ' Kaif ', inviteCode: 'abcd efgh' }

    beforeEach(() => mockedBcrypt.hash.mockResolvedValue('hashed' as never))

    it('claims the invite, creates the user and default preferences in one transaction', async () => {
      m.queue([], [{ id: 'u1', email: 'new@b.com', name: 'Kaif' }], [{ code: 'ABCD-EFGH' }], [])
      await expect(service.register(input)).resolves.toMatchObject({ id: 'u1' })
      expect(mockedBcrypt.hash).toHaveBeenCalledWith('pw', 12)
      expect(m.calls('transaction')).toHaveLength(1)
      expect(m.calls('values')[0]).toEqual([
        { email: 'new@b.com', passwordHash: 'hashed', name: 'Kaif' },
      ])
      expect(m.calls('set')[0]![0]).toMatchObject({ usedBy: 'u1', usedAt: expect.any(Date) })
      expect(m.calls('values')[1]).toEqual([{ userId: 'u1' }])
    })

    it('rejects a missing invite code', async () => {
      await expect(service.register({ ...input, inviteCode: undefined })).rejects.toBeInstanceOf(
        BadRequestException,
      )
      expect(m.calls('select')).toHaveLength(0)
    })

    it('rejects an invalid or used invite code', async () => {
      m.queue([], [{ id: 'u1' }], [])
      await expect(service.register(input)).rejects.toThrow('invalid or has already been used')
      expect(m.calls('values')).toHaveLength(1)
    })

    it('rejects an email that is already registered', async () => {
      m.queue([{ id: 'u0' }])
      await expect(service.register(input)).rejects.toBeInstanceOf(ConflictException)
      expect(mockedBcrypt.hash).not.toHaveBeenCalled()
    })

    it('throws when the insert returns nothing', async () => {
      m.queue([], [])
      await expect(service.register(input)).rejects.toBeInstanceOf(UnauthorizedException)
    })

    it('lets admins sign up without a code, even when sign-ups are closed', async () => {
      policy.registrationMode = 'closed'
      m.queue([], [{ id: 'u9', email: 'owner@b.com', name: 'Owner' }], [])
      await expect(
        service.register({ email: 'owner@b.com', password: 'pw', name: 'Owner' }),
      ).resolves.toMatchObject({ id: 'u9' })
      expect(m.calls('update')).toHaveLength(0)
    })

    it('refuses everyone else when sign-ups are closed', async () => {
      policy.registrationMode = 'closed'
      await expect(service.register(input)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('needs no code in open mode', async () => {
      policy.registrationMode = 'open'
      m.queue([], [{ id: 'u2', email: 'new@b.com', name: 'Kaif' }], [])
      await service.register({ ...input, inviteCode: undefined })
      expect(m.calls('update')).toHaveLength(0)
    })
  })
})
