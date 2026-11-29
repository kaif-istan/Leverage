import { UnauthorizedException } from '@nestjs/common'
import * as bcrypt from 'bcryptjs'
import { AuthService } from './auth.service'
import { createDbMock } from '../../test-utils/drizzle-mock'

jest.mock('bcryptjs')
const mockedBcrypt = bcrypt as jest.Mocked<typeof bcrypt>

describe('AuthService', () => {
  const jwt = { sign: jest.fn().mockReturnValue('signed-token') }
  let m: ReturnType<typeof createDbMock>
  let service: AuthService

  beforeEach(() => {
    jest.clearAllMocks()
    m = createDbMock()
    service = new AuthService(m.db, jwt as any, {} as any)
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

  describe('createInitialUser', () => {
    it('hashes the password, creates the user and default preferences', async () => {
      mockedBcrypt.hash.mockResolvedValueOnce('hashed' as never)
      m.queue([{ id: 'u1', email: 'a@b.com', name: 'Kaif' }], [])
      await expect(service.createInitialUser('a@b.com', 'pw', 'Kaif')).resolves.toMatchObject({
        id: 'u1',
      })
      expect(mockedBcrypt.hash).toHaveBeenCalledWith('pw', 12)
      expect(m.calls('values')[0]).toEqual([
        { email: 'a@b.com', passwordHash: 'hashed', name: 'Kaif' },
      ])
      expect(m.calls('values')[1]).toEqual([{ userId: 'u1' }])
    })

    it('throws when the insert returns nothing', async () => {
      mockedBcrypt.hash.mockResolvedValueOnce('hashed' as never)
      m.queue([])
      await expect(service.createInitialUser('a@b.com', 'pw', 'Kaif')).rejects.toBeInstanceOf(
        UnauthorizedException,
      )
    })
  })
})
