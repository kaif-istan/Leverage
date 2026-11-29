import { UnauthorizedException } from '@nestjs/common'
import { JwtStrategy } from './jwt.strategy'
import { LocalStrategy } from './local.strategy'

describe('JwtStrategy', () => {
  const auth = { findUserById: jest.fn() }
  const config = { get: jest.fn().mockReturnValue('secret') }
  const strategy = new JwtStrategy(config as any, auth as any)

  it('reads the secret from config', () => {
    expect(config.get).toHaveBeenCalledWith('app.jwtSecret')
  })

  it('returns a slim user for a valid token', async () => {
    auth.findUserById.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.com',
      name: 'A',
      passwordHash: 'x',
    })
    await expect(strategy.validate({ sub: 'u1', email: 'a@b.com' } as any)).resolves.toEqual({
      id: 'u1',
      email: 'a@b.com',
      name: 'A',
    })
  })

  it('returns null when the user no longer exists', async () => {
    auth.findUserById.mockResolvedValueOnce(null)
    await expect(strategy.validate({ sub: 'gone', email: 'x' } as any)).resolves.toBeNull()
  })
})

describe('LocalStrategy', () => {
  const auth = { validateUser: jest.fn() }
  const strategy = new LocalStrategy(auth as any)

  it('returns a slim user for valid credentials', async () => {
    auth.validateUser.mockResolvedValueOnce({
      id: 'u1',
      email: 'a@b.com',
      name: 'A',
      passwordHash: 'x',
    })
    await expect(strategy.validate('a@b.com', 'pw')).resolves.toEqual({
      id: 'u1',
      email: 'a@b.com',
      name: 'A',
    })
  })

  it('throws for invalid credentials', async () => {
    auth.validateUser.mockResolvedValueOnce(null)
    await expect(strategy.validate('a@b.com', 'bad')).rejects.toBeInstanceOf(UnauthorizedException)
  })
})
