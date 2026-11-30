import { BadRequestException, StreamableFile } from '@nestjs/common'
import { TailorController } from './tailor.controller'

describe('TailorController', () => {
  const svc = {
    getLatest: jest.fn().mockResolvedValue(null),
    tailor: jest.fn().mockResolvedValue({ id: 'tv1' }),
    file: jest.fn().mockResolvedValue({
      buffer: Buffer.from('pdf'),
      type: 'application/pdf',
      filename: 'Md_Kaif_Resume_GitLab.pdf',
    }),
  }
  const usage = { meter: jest.fn((_u: unknown, _k: string, run: () => Promise<unknown>) => run()) }
  const controller = new TailorController(svc as any, usage as any)
  const req = { user: { id: 'u1', email: 'a@b.com' } }

  it('returns the latest tailoring wrapped', async () => {
    await expect(controller.latest(req, 'j1')).resolves.toEqual({ tailoring: null })
    expect(svc.getLatest).toHaveBeenCalledWith('u1', 'j1')
  })

  it('generates a new tailoring', async () => {
    await expect(controller.tailor(req, 'j1')).resolves.toEqual({ tailoring: { id: 'tv1' } })
    expect(svc.tailor).toHaveBeenCalledWith('u1', 'j1')
    expect(usage.meter).toHaveBeenCalledWith(req.user, 'tailor', expect.any(Function))
  })

  it('streams a generated file with its name and type', async () => {
    const f = await controller.file(req, 'j1', 'resume.pdf')
    expect(f).toBeInstanceOf(StreamableFile)
    expect(f.getHeaders()).toEqual({
      type: 'application/pdf',
      disposition: 'inline; filename="Md_Kaif_Resume_GitLab.pdf"',
      length: 3,
    })
    expect(svc.file).toHaveBeenCalledWith('u1', 'j1', 'resume.pdf')
  })

  it('rejects unknown file names', async () => {
    const args = Reflect.getMetadata('__routeArguments__', TailorController, 'file') as Record<
      string,
      { pipes: any[]; data: string }
    >
    const pipe = Object.values(args).find((a) => a.data === 'file')!.pipes[0]
    await expect(pipe.transform('secrets.txt', { type: 'param' })).rejects.toBeInstanceOf(
      BadRequestException,
    )
    await expect(pipe.transform('cover-letter.tex', { type: 'param' })).resolves.toBe(
      'cover-letter.tex',
    )
  })
})
