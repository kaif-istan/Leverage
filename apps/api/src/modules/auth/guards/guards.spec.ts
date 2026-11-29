import { JwtAuthGuard } from './jwt-auth.guard'
import { LocalAuthGuard } from './local-auth.guard'

describe('auth guards', () => {
  it('can be constructed', () => {
    expect(new JwtAuthGuard()).toBeInstanceOf(JwtAuthGuard)
    expect(new LocalAuthGuard()).toBeInstanceOf(LocalAuthGuard)
  })
})
