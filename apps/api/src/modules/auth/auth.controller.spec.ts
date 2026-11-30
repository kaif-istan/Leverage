import { AuthController } from './auth.controller'

describe('AuthController', () => {
  const auth = {
    login: jest.fn().mockResolvedValue({ accessToken: 't' }),
    register: jest.fn().mockResolvedValue({ id: 'u2', email: 'n@b.com', name: 'New' }),
    isAdmin: jest.fn((email: string) => email === 'admin@b.com'),
    registrationMode: 'invite',
  }
  const controller = new AuthController(auth as any)

  beforeEach(() => jest.clearAllMocks())

  it('login issues a token for the authenticated user', async () => {
    await expect(
      controller.login({ user: { id: 'u1', email: 'a@b.com', name: 'A' } }),
    ).resolves.toEqual({ accessToken: 't' })
    expect(auth.login).toHaveBeenCalledWith('u1', 'a@b.com', 'A')
  })

  it('register creates the user then logs them in', async () => {
    const dto = { email: 'n@b.com', password: 'password1', name: 'New', inviteCode: 'ABCD-EFGH' }
    await controller.register(dto)
    expect(auth.register).toHaveBeenCalledWith(dto)
    expect(auth.login).toHaveBeenCalledWith('u2', 'n@b.com', 'New')
  })

  it('me returns the request user and whether they are the admin', () => {
    const user = { id: 'u1', email: 'a@b.com', name: 'A' }
    expect(controller.me({ user })).toEqual({ ...user, isAdmin: false })
    expect(controller.me({ user: { ...user, email: 'admin@b.com' } }).isAdmin).toBe(true)
  })

  it('signup reports the registration mode', () => {
    expect(controller.signup()).toEqual({ mode: 'invite' })
  })
})
