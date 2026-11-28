import { Test, TestingModule } from '@nestjs/testing'
import { IngestionService, isEngineeringRole } from './ingestion.service'
import { EmbeddingService } from './embedding.service'
import { SkillExtractorService } from '../../skills/skill-extractor.service'
import { DRIZZLE_TOKEN } from '../../../database/database.module'

const mockDrizzle = {
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  limit: jest.fn().mockImplementation(() => []),
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockResolvedValue([{ id: 'mock-job-uuid' }]),
}

const mockEmbeddingService = {
  getEmbedding: jest.fn().mockResolvedValue(Array(768).fill(0.1)),
}

const mockSkillExtractor = {
  extract: jest.fn().mockReturnValue({
    required: ['React'],
    preferred: ['Kubernetes'],
    technologies: ['React', 'Kubernetes'],
  }),
}

describe('IngestionService', () => {
  let service: IngestionService

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngestionService,
        { provide: DRIZZLE_TOKEN, useValue: mockDrizzle },
        { provide: EmbeddingService, useValue: mockEmbeddingService },
        { provide: SkillExtractorService, useValue: mockSkillExtractor },
      ],
    }).compile()

    service = module.get<IngestionService>(IngestionService)
    jest.clearAllMocks()
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  describe('detectSeniority', () => {
    it('should identify staff/principal positions from role titles', () => {
      const staffTitle = service['detectSeniority']('Staff Software Architect')
      const principalTitle = service['detectSeniority']('Principal Platform Engineer')
      expect(staffTitle).toBe('staff')
      expect(principalTitle).toBe('staff')
    })

    it('should identify senior roles', () => {
      const seniorTitle = service['detectSeniority']('Senior Frontend Developer')
      const srTitle = service['detectSeniority']('Sr. Backend Engineer')
      expect(seniorTitle).toBe('senior')
      expect(srTitle).toBe('senior')
    })

    it('should identify junior positions', () => {
      const internTitle = service['detectSeniority']('Software Engineer Intern')
      const juniorTitle = service['detectSeniority']('Junior Developer')
      expect(internTitle).toBe('junior')
      expect(juniorTitle).toBe('junior')
    })
  })

  describe('detectLocationType', () => {
    it('should classify locations containing remote tags as remote', () => {
      const loc = service['detectLocationType']('Remote - US Only', 'Standard engineering post')
      expect(loc).toBe('remote')
    })

    it('should identify hybrid work schedules from descriptions', () => {
      const loc = service['detectLocationType'](
        'San Francisco, CA',
        'This role is hybrid, requiring 3 days a week in office',
      )
      expect(loc).toBe('hybrid')
    })
  })

  describe('ingestJob', () => {
    it('stores required and preferred skills from the shared extractor', async () => {
      await service.ingestJob(
        {
          externalId: '1',
          title: 'Engineer',
          url: 'https://example.com/1',
          location: 'Remote',
          descriptionHtml: '<p>React</p>',
          descriptionText: 'React',
          postedAt: new Date(),
          rawPayload: {},
        } as any,
        'company-id',
        'source-id',
      )
      expect(mockSkillExtractor.extract).toHaveBeenCalledWith('<p>React</p>')
      expect(mockDrizzle.values).toHaveBeenCalledWith(
        expect.objectContaining({
          requiredSkills: ['React'],
          preferredSkills: ['Kubernetes'],
          technologies: ['React', 'Kubernetes'],
          skillsExtractedMethod: 'taxonomy',
        }),
      )
    })
  })

  describe('isEngineeringRole', () => {
    it('keeps engineering titles and skips sales/ops/G&A', () => {
      for (const t of [
        'Senior Full-Stack Engineer',
        'Backend Developer',
        'SDE II',
        'Staff SRE',
        'ML Research Scientist',
        'iOS Engineer',
        'Tech Lead, Payments',
      ]) {
        expect(isEngineeringRole(t)).toBe(true)
      }
      for (const t of [
        'Account Executive',
        'Product Designer',
        'Recruiter',
        'Data Analyst, Trust & Safety',
        'Office Manager',
      ]) {
        expect(isEngineeringRole(t)).toBe(false)
      }
    })
  })

  it('skips non-engineering roles at ingestion', async () => {
    await service.ingestJob(
      {
        externalId: '2',
        title: 'Account Executive',
        url: 'u',
        location: 'Remote',
        descriptionHtml: '',
        descriptionText: '',
        postedAt: new Date(),
        rawPayload: {},
      } as any,
      'company-id',
      'source-id',
    )
    expect(mockDrizzle.insert).not.toHaveBeenCalled()
    expect(mockEmbeddingService.getEmbedding).not.toHaveBeenCalled()
  })
})
