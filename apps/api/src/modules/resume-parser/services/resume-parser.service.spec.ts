import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import pdfParse from 'pdf-parse'
import { ResumeParserService } from './resume-parser.service'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'

jest.mock('pdf-parse', () => jest.fn())
const mockedPdf = pdfParse as unknown as jest.Mock

const LONG_TEXT =
  'Md Kaif\r\nSoftware Engineer   at Techdome\n\n\n\n' +
  'Built things with React and NestJS. '.repeat(10)
const pdfFile = (over: Partial<{ originalname: string; size: number; buffer: Buffer }> = {}) => ({
  originalname: 'cv.pdf',
  size: 1234,
  buffer: Buffer.from('%PDF-1.7 fake'),
  ...over,
})
const parsed = {
  name: 'Md Kaif',
  email: 'k@x.com',
  phone: null,
  location: 'Hyderabad',
  linkedinUrl: null,
  githubUrl: null,
  portfolioUrl: null,
  summary: 'Engineer',
  totalYoe: 9,
  skills: ['ReactJS', 'Prisma ORM'],
  technologies: ['postgres'],
  targetRoles: ['SDE'],
  workHistory: [
    {
      company: 'Techdome',
      title: 'SDE',
      location: null,
      startDate: '2025-01',
      endDate: null,
      isCurrent: true,
      highlights: [],
    },
  ],
  education: [],
}

describe('ResumeParserService', () => {
  let repo: Record<string, jest.Mock>
  let llm: { extract: jest.Mock }
  let embeddings: { getEmbedding: jest.Mock }
  let jobService: { recomputeAllGlobalRanks: jest.Mock }
  let svc: ResumeParserService
  const normalizer = new TaxonomyNormalizerService()
  normalizer.load([{ name: 'React' }, { name: 'Prisma' }, { name: 'PostgreSQL' }])

  const flush = () => new Promise((r) => setImmediate(r))

  beforeEach(() => {
    mockedPdf.mockReset().mockResolvedValue({ text: LONG_TEXT })
    repo = {
      saveResumeAndProfile: jest
        .fn()
        .mockResolvedValue({ resume: { id: 'r1' }, profile: { id: 'p1' } }),
      listResumes: jest.fn().mockResolvedValue([{ id: 'r1' }]),
      findProfile: jest.fn().mockResolvedValue({
        id: 'p1',
        summary: 'Old',
        skills: ['Go'],
        technologies: ['Docker'],
        targetRoles: ['SDE'],
        workHistory: [],
      }),
      updateProfile: jest.fn().mockResolvedValue({ id: 'p1' }),
    }
    llm = { extract: jest.fn().mockResolvedValue(parsed) }
    embeddings = { getEmbedding: jest.fn().mockResolvedValue([0.1]) }
    jobService = { recomputeAllGlobalRanks: jest.fn().mockResolvedValue({ processedCount: 5 }) }
    svc = new ResumeParserService(
      repo as any,
      llm as any,
      normalizer,
      embeddings as any,
      jobService as any,
    )
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn((svc as any).logger, level).mockImplementation(() => undefined)
  })

  describe('uploadResume', () => {
    it('parses, normalizes, embeds as a query, saves and re-scores in the background', async () => {
      const out = await svc.uploadResume('u1', pdfFile())
      expect(out).toEqual({ resume: { id: 'r1' }, profile: { id: 'p1' }, rescoring: true })
      const cleanText = llm.extract.mock.calls[0]![0] as string
      expect(cleanText).not.toMatch(/\r|   |\n\n\n/)
      expect(embeddings.getEmbedding).toHaveBeenCalledWith(
        expect.stringContaining('Skills: React, Prisma, PostgreSQL'),
        'query',
      )
      const [, resume, profile] = repo.saveResumeAndProfile!.mock.calls[0]!
      expect(resume).toMatchObject({ filename: 'cv.pdf', fileSize: 1234 })
      expect(profile).toMatchObject({
        skills: ['React', 'Prisma'],
        technologies: ['PostgreSQL'],
        embedding: [0.1],
      })
      // YOE computed from dates, not the LLM's 9
      expect(profile.totalYoe).toBeLessThan(9)
      await flush()
      expect(jobService.recomputeAllGlobalRanks).toHaveBeenCalledWith('u1')
    })

    it('saves null years when neither dates nor the LLM provide them', async () => {
      llm.extract.mockResolvedValueOnce({ ...parsed, workHistory: [], totalYoe: null })
      await svc.uploadResume('u1', pdfFile())
      expect(repo.saveResumeAndProfile!.mock.calls[0]![2].totalYoe).toBeNull()
    })

    it("uses the LLM's years when work history has no dates", async () => {
      llm.extract.mockResolvedValueOnce({ ...parsed, workHistory: [] })
      await svc.uploadResume('u1', pdfFile())
      expect(repo.saveResumeAndProfile!.mock.calls[0]![2].totalYoe).toBe(9)
    })

    it('rejects files that are not PDFs', async () => {
      await expect(
        svc.uploadResume('u1', pdfFile({ buffer: Buffer.from('hello') })),
      ).rejects.toThrow('File is not a valid PDF')
    })

    it('rejects unreadable PDFs', async () => {
      mockedPdf.mockRejectedValueOnce(new Error('encrypted'))
      await expect(svc.uploadResume('u1', pdfFile())).rejects.toThrow('password-protected')
    })

    it('rejects scanned PDFs with almost no text', async () => {
      mockedPdf.mockResolvedValueOnce({ text: 'tiny' })
      await expect(svc.uploadResume('u1', pdfFile())).rejects.toBeInstanceOf(BadRequestException)
    })

    it('reports embedding failures clearly', async () => {
      embeddings.getEmbedding.mockRejectedValueOnce(new Error('ollama down'))
      await expect(svc.uploadResume('u1', pdfFile())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      )
      expect(repo.saveResumeAndProfile).not.toHaveBeenCalled()
    })
  })

  it('lists resumes', async () => {
    await expect(svc.listResumes('u1')).resolves.toEqual([{ id: 'r1' }])
  })

  it('getProfile throws when there is none', async () => {
    repo.findProfile!.mockResolvedValueOnce(null)
    await expect(svc.getProfile('u1')).rejects.toBeInstanceOf(NotFoundException)
  })

  describe('updateProfile', () => {
    it('applies every field, normalizes skills and re-embeds', async () => {
      await svc.updateProfile('u1', {
        name: 'K',
        location: 'Hyderabad',
        summary: 'New',
        totalYoe: 2,
        skills: ['reactjs'],
        technologies: ['postgres'],
        targetRoles: ['Backend'],
        targetLocations: ['India'],
        salaryMin: 1,
        salaryMax: 2,
        remotePreference: 'remote',
      })
      const patch = repo.updateProfile!.mock.calls[0]![1]
      expect(patch).toMatchObject({
        name: 'K',
        skills: ['React'],
        technologies: ['PostgreSQL'],
        targetLocations: ['India'],
        remotePreference: 'remote',
        embedding: [0.1],
      })
      expect(embeddings.getEmbedding).toHaveBeenCalledWith(
        expect.stringContaining('Summary: New'),
        'query',
      )
      await flush()
    })

    it('re-embeds using current values for fields not in the patch', async () => {
      await svc.updateProfile('u1', { skills: ['React'] })
      expect(embeddings.getEmbedding).toHaveBeenCalledWith(
        expect.stringContaining('Summary: Old'),
        'query',
      )
      expect(embeddings.getEmbedding.mock.calls[0]![0]).toContain('Title: SDE')
      await flush()
    })

    it('re-embeds a summary-only change with current skills and technologies', async () => {
      await svc.updateProfile('u1', { summary: 'Fresh summary' })
      const text = embeddings.getEmbedding.mock.calls[0]![0] as string
      expect(text).toContain('Summary: Fresh summary')
      expect(text).toContain('Skills: Go, Docker')
      await flush()
    })

    it('does not re-embed for preference-only changes', async () => {
      await expect(svc.updateProfile('u1', { salaryMin: 5 })).resolves.toEqual({
        profile: { id: 'p1' },
        rescoring: true,
      })
      expect(embeddings.getEmbedding).not.toHaveBeenCalled()
      await flush()
    })
  })

  describe('background re-scoring', () => {
    it('queues exactly one follow-up run when triggered during a run', async () => {
      let release!: () => void
      jobService.recomputeAllGlobalRanks
        .mockImplementationOnce(
          () => new Promise((r) => (release = () => r({ processedCount: 1 }))),
        )
        .mockResolvedValue({ processedCount: 2 })
      await svc.updateProfile('u1', { salaryMin: 1 })
      await svc.updateProfile('u1', { salaryMin: 2 })
      await svc.updateProfile('u1', { salaryMin: 3 })
      release()
      await flush()
      await flush()
      expect(jobService.recomputeAllGlobalRanks).toHaveBeenCalledTimes(2)
    })

    it('logs failures and keeps working', async () => {
      jobService.recomputeAllGlobalRanks.mockRejectedValueOnce(new Error('db down'))
      await svc.updateProfile('u1', { salaryMin: 1 })
      await flush()
      expect((svc as any).logger.error).toHaveBeenCalledWith(
        'Background re-scoring failed: db down',
      )
      await svc.updateProfile('u1', { salaryMin: 2 })
      await flush()
      expect(jobService.recomputeAllGlobalRanks).toHaveBeenCalledTimes(2)
    })
  })
})
