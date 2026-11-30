import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { TemplatesService } from './templates.service'
import { COVER_TEX, RESUME_TEX } from '../latex/__fixtures__/templates'

describe('TemplatesService', () => {
  let repo: Record<string, jest.Mock>
  let compiler: { compile: jest.Mock }
  let svc: TemplatesService

  beforeEach(() => {
    repo = {
      find: jest.fn(),
      list: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ kind: 'resume' }),
      remove: jest.fn(),
    }
    compiler = { compile: jest.fn().mockResolvedValue({ pages: 1 }) }
    svc = new TemplatesService(repo as any, compiler as any)
  })

  it('lists templates', async () => {
    await expect(svc.list('u1')).resolves.toEqual([])
  })

  it('gets a template or 404s', async () => {
    repo.find!.mockResolvedValueOnce({ source: 'x' }).mockResolvedValueOnce(null)
    await expect(svc.get('u1', 'resume')).resolves.toEqual({ source: 'x' })
    await expect(svc.get('u1', 'cover_letter')).rejects.toThrow('No cover letter template')
  })

  it('returns the source or null', async () => {
    repo.find!.mockResolvedValueOnce({ source: 'x' }).mockResolvedValueOnce(null)
    await expect(svc.source('u1', 'resume')).resolves.toBe('x')
    await expect(svc.source('u1', 'resume')).resolves.toBeNull()
  })

  it('validates, compiles and saves a resume', async () => {
    const r = await svc.save('u1', 'resume', RESUME_TEX, 'resume.tex')
    expect(repo.upsert).toHaveBeenCalledWith('u1', 'resume', RESUME_TEX, 'resume.tex')
    expect(r.check).toEqual({
      summary: '2 roles/projects, 4 bullets, 2 skill lines',
      pages: 1,
      warnings: [],
    })
  })

  it('saves a cover letter without a filename', async () => {
    const r = await svc.save('u1', 'cover_letter', COVER_TEX)
    expect(repo.upsert).toHaveBeenCalledWith('u1', 'cover_letter', COVER_TEX, null)
    expect(r.check.summary).toMatch(/Letter/)
  })

  it('warns about missing summary/skills and multi-page templates', async () => {
    compiler.compile.mockResolvedValue({ pages: 2 })
    const src = RESUME_TEX.replace('\\section{Summary}', '\\section{Intro}').replace(
      '\\section{Technical Skills}',
      '\\section{Tools}',
    )
    const { warnings } = await svc.check('resume', src)
    expect(warnings).toEqual([
      'No Summary section found, so the summary will not be tailored.',
      'No skill lines found, so skills will not be reordered.',
      'It compiles to 2 pages; tailored versions are trimmed to one.',
    ])
  })

  it('rejects templates it cannot parse or compile', async () => {
    await expect(svc.check('resume', 'no document')).rejects.toBeInstanceOf(BadRequestException)
    await expect(svc.check('cover_letter', RESUME_TEX)).rejects.toThrow('letter class')
    compiler.compile.mockRejectedValue(new UnprocessableEntityException('LaTeX failed: boom'))
    await expect(svc.check('resume', RESUME_TEX)).rejects.toThrow('LaTeX failed: boom')
  })

  it('still saves when pdflatex is not installed', async () => {
    compiler.compile.mockRejectedValue(new ServiceUnavailableException('pdflatex is not installed'))
    const check = await svc.check('resume', RESUME_TEX)
    expect(check.pages).toBeNull()
    expect(check.warnings).toEqual(['Saved without a test compile: pdflatex is not installed'])
  })

  it('deletes or 404s', async () => {
    repo.remove!.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await expect(svc.remove('u1', 'resume')).resolves.toEqual({ deleted: true })
    await expect(svc.remove('u1', 'resume')).rejects.toBeInstanceOf(NotFoundException)
  })
})
