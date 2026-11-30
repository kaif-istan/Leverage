import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { BakeoffController, StartBakeoffDto } from './bakeoff.controller'

describe('BakeoffController', () => {
  const bakeoff = {
    start: jest.fn().mockResolvedValue({ status: 'running' }),
    status: jest.fn().mockReturnValue({ status: 'idle' }),
  }
  const llm = {
    model: 'groq:x',
    providers: jest.fn().mockReturnValue([{ spec: 'groq:x', available: true }]),
  }
  const c = new BakeoffController(bakeoff as any, llm as any)

  it('lists providers, starts a run and reports status', async () => {
    expect(c.providers()).toEqual({
      active: 'groq:x',
      chain: [{ spec: 'groq:x', available: true }],
    })
    await expect(c.start({ user: { id: 'u1' } }, { jobs: 3 })).resolves.toEqual({
      status: 'running',
    })
    expect(bakeoff.start).toHaveBeenCalledWith('u1', { jobs: 3 })
    expect(c.status()).toEqual({ status: 'idle' })
  })

  it('validates the request body', async () => {
    expect(await validate(plainToInstance(StartBakeoffDto, {}))).toEqual([])
    expect(
      await validate(plainToInstance(StartBakeoffDto, { providers: 'groq:x', jobs: 5 })),
    ).toEqual([])
    expect(await validate(plainToInstance(StartBakeoffDto, { jobs: 50 }))).toHaveLength(1)
  })
})
