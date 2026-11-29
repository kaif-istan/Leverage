import { WinstonModule } from 'nest-winston'
import { createWinstonLogger } from './winston.logger'

const LEVEL = Symbol.for('level')
const MESSAGE = Symbol.for('message')

function captureTransport() {
  const spy = jest.spyOn(WinstonModule, 'createLogger')
  createWinstonLogger()
  const transport = (spy.mock.calls[0]![0] as any).transports[0]
  return transport as { level: string; format: { transform: (info: any) => any } }
}

describe('createWinstonLogger', () => {
  const env = { ...process.env }
  afterEach(() => {
    process.env = { ...env }
    jest.restoreAllMocks()
  })

  it('uses a readable console format and info level outside production', () => {
    delete process.env['NODE_ENV']
    delete process.env['LOG_LEVEL']
    const t = captureTransport()
    expect(t.level).toBe('info')
    const withCtx = t.format.transform({
      level: 'info',
      message: 'hi',
      context: 'Ctx',
      [LEVEL]: 'info',
    })
    const noCtx = t.format.transform({ level: 'info', message: 'hi', [LEVEL]: 'info' })
    expect(withCtx[MESSAGE]).toContain('[Ctx] hi')
    expect(noCtx[MESSAGE]).not.toContain('[Ctx]')
    expect(noCtx[MESSAGE]).toMatch(/: hi$/)
    expect(noCtx[MESSAGE]).toContain('hi')
  })

  it('uses JSON and the configured level in production', () => {
    process.env['NODE_ENV'] = 'production'
    process.env['LOG_LEVEL'] = 'warn'
    const t = captureTransport()
    expect(t.level).toBe('warn')
    const out = t.format.transform({ level: 'warn', message: 'x', [LEVEL]: 'warn' })
    expect(JSON.parse(out[MESSAGE])).toMatchObject({ level: 'warn', message: 'x' })
  })
})
