import { AuthController } from './auth.controller'

describe('AuthController', () => {
  const auth = {
    login: jest.fn().mockResolvedValue({ accessToken: 't' }),
    createInitialUser: jest.fn().mockResolvedValue({ id: 'u2', email: 'n@b.com', name: 'New' }),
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
    await controller.register({ email: 'n@b.com', password: 'password1', name: 'New' })
    expect(auth.createInitialUser).toHaveBeenCalledWith('n@b.com', 'password1', 'New')
    expect(auth.login).toHaveBeenCalledWith('u2', 'n@b.com', 'New')
  })

  it('me returns the request user', () => {
    const user = { id: 'u1', email: 'a@b.com', name: 'A' }
    expect(controller.me({ user })).toBe(user)
  })
})
