import { BadRequestException } from '@nestjs/common'
import { TemplatesController } from './templates.controller'

describe('TemplatesController', () => {
  const svc = {
    list: jest.fn().mockResolvedValue([]),
    get: jest.fn().mockResolvedValue({ source: 'x' }),
    save: jest.fn().mockResolvedValue({ kind: 'resume' }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
  }
  const c = new TemplatesController(svc as any)
  const req = { user: { id: 'u1' } }

  it('delegates to the service', async () => {
    await c.list(req)
    await c.get(req, 'resume')
    await c.save(req, 'resume', { source: 'src', filename: 'r.tex' })
    await c.remove(req, 'cover_letter')
    expect(svc.list).toHaveBeenCalledWith('u1')
    expect(svc.get).toHaveBeenCalledWith('u1', 'resume')
    expect(svc.save).toHaveBeenCalledWith('u1', 'resume', 'src', 'r.tex')
    expect(svc.remove).toHaveBeenCalledWith('u1', 'cover_letter')
  })

  it('rejects unknown kinds', async () => {
    const pipe = Reflect.getMetadata('__routeArguments__', TemplatesController, 'get')
    const kindArg = Object.values(pipe as Record<string, { pipes: any[] }>).find(
      (a) => a.pipes?.length,
    )!
    await expect(kindArg.pipes[0].transform('nope', { type: 'param' })).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(kindArg.pipes[0].transform('resume', { type: 'param' })).resolves.toBe('resume')
  })
})
