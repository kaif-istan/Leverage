import { BadRequestException } from '@nestjs/common'
import { ResumeParserController, pdfOnlyFileFilter } from './resume-parser.controller'

describe('ResumeParserController', () => {
  const svc = {
    uploadResume: jest.fn().mockResolvedValue({ rescoring: true }),
    listResumes: jest.fn().mockResolvedValue([]),
    getProfile: jest.fn().mockResolvedValue({ id: 'p1' }),
    updateProfile: jest.fn().mockResolvedValue({ profile: {} }),
  }
  const usage = { meter: jest.fn((_u: unknown, _k: string, run: () => Promise<unknown>) => run()) }
  const controller = new ResumeParserController(svc as any, usage as any)
  const req = { user: { id: 'u1', email: 'a@b.com' } }

  it('uploads a file', async () => {
    const file = { originalname: 'cv.pdf' } as any
    await controller.upload(req, file)
    expect(svc.uploadResume).toHaveBeenCalledWith('u1', file)
    expect(usage.meter).toHaveBeenCalledWith(req.user, 'resume_upload', expect.any(Function))
  })

  it('rejects a request without a file', async () => {
    await expect(controller.upload(req, undefined)).rejects.toBeInstanceOf(BadRequestException)
  })

  it('lists resumes, gets and updates the profile', async () => {
    await controller.list(req)
    await controller.getProfile(req)
    await controller.updateProfile(req, { name: 'K' })
    expect(svc.listResumes).toHaveBeenCalledWith('u1')
    expect(svc.getProfile).toHaveBeenCalledWith('u1')
    expect(svc.updateProfile).toHaveBeenCalledWith('u1', { name: 'K' })
  })
})

describe('pdfOnlyFileFilter', () => {
  it('accepts PDFs and rejects everything else', () => {
    const cb = jest.fn()
    pdfOnlyFileFilter(null, { mimetype: 'application/pdf' }, cb)
    pdfOnlyFileFilter(null, { mimetype: 'image/png' }, cb)
    expect(cb.mock.calls[0]).toEqual([null, true])
    expect(cb.mock.calls[1]![0]).toBeInstanceOf(BadRequestException)
    expect(cb.mock.calls[1]![1]).toBe(false)
  })
})
