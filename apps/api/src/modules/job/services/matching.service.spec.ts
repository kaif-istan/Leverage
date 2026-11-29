import { Test, TestingModule } from '@nestjs/testing'
import { MatchingService } from './matching.service'
import { JobMatchRepository } from '../repositories/job-match.repository'
import { JobRepository } from '../repositories/job.repository'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'

const taxonomy = new TaxonomyNormalizerService()
taxonomy.load([
  { name: 'OpenTelemetry', category: 'devops', implies: ['Observability'] },
  { name: 'Observability', category: 'concepts' },
  { name: 'GitHub Actions', category: 'devops', implies: ['GitHub'] },
  { name: 'GitHub', category: 'tools', implies: ['Git'] },
  { name: 'Git', category: 'tools' },
])

// Smoothed overlap: (hit + 0.4*2) / (total + 2)
const smooth = (hit: number, total: number) => (hit + 0.8) / (total + 2)

describe('MatchingService', () => {
  let service: MatchingService
  let mockJobMatchRepo: any
  let mockJobRepo: any

  beforeEach(async () => {
    mockJobMatchRepo = {
      calculateSemanticScore: jest.fn().mockResolvedValue(0.85),
    }

    mockJobRepo = {
      findJobById: jest.fn().mockResolvedValue({
        id: 'job-123',
        title: 'Senior Software Engineer',
        companyId: 'company-abc',
        requiredSkills: ['React', 'Node.js', 'TypeScript'],
        preferredSkills: ['PostgreSQL'],
        technologies: ['React', 'TypeScript'],
        seniorityLevel: 'senior',
        locationType: 'remote',
        postedAt: new Date(),
        embedding: Array(768).fill(0.1),
      }),
    }

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchingService,
        { provide: JobMatchRepository, useValue: mockJobMatchRepo },
        { provide: JobRepository, useValue: mockJobRepo },
        { provide: TaxonomyNormalizerService, useValue: taxonomy },
      ],
    }).compile()

    service = module.get<MatchingService>(MatchingService)
  })

  it('should calculate complete hybrid match score correctly', async () => {
    const profile = {
      id: 'profile-xyz',
      skills: [{ name: 'React' }, { name: 'Node.js' }],
      technologies: ['TypeScript', 'GraphQL'],
      targetRoles: ['Senior Engineer'],
      totalYoe: 6,
      remotePreference: 'remote',
      embedding: Array(768).fill(0.1),
    }

    const result = await service.computeMatchScore('job-123', profile)

    expect(result).toBeDefined()
    expect(result.overallScore).toBeGreaterThan(0.5)
    expect(result.semanticScore).toBe(0.85)
    // React, Node.js, TypeScript are matched -> 3 out of 3 required (100% required)
    // PostgreSQL is not matched -> 0 out of 1 preferred (0% preferred)
    // React, TypeScript are matched -> 2 out of 2 tech (100% tech)
    // Smoothed: required 3/3, preferred 0/1, tech 2/2
    expect(result.keywordScore).toBeCloseTo(
      smooth(3, 3) * 0.7 + smooth(0, 1) * 0.15 + smooth(2, 2) * 0.15,
      4,
    )
    // Seniority matches Senior target -> 100% (1.0)
    expect(result.seniorityScore).toBe(1.0)
    // Location matches Remote -> 100% (1.0)
    expect(result.locationScore).toBe(1.0)
    // Freshly posted -> 100% (1.0)
    expect(result.freshnessScore).toBe(1.0)
    expect(result.matchedSkills).toContain('React')
  })

  it('does not treat a job with no listed skills as a perfect keyword match', async () => {
    mockJobRepo.findJobById.mockResolvedValueOnce({
      id: 'job-sales',
      title: 'Account Executive',
      requiredSkills: [],
      preferredSkills: [],
      technologies: [],
      seniorityLevel: 'mid',
      locationType: 'remote',
      postedAt: new Date(),
      embedding: Array(768).fill(0.1),
    })
    const result = await service.computeMatchScore('job-sales', {
      skills: ['React'],
      technologies: [],
      targetRoles: ['Full Stack Developer'],
      totalYoe: 2,
      embedding: Array(768).fill(0.1),
    })
    expect(result.keywordScore).toBeCloseTo(0.2, 2)
    // non-engineering title for an engineering candidate is halved
    expect(result.roleFitScore).toBe(0.5)
    expect(result.overallScore).toBeCloseTo((0.85 * 0.6 + 0.2 * 0.4) * 0.5, 4)
  })

  it('only weighs the skill lists a job actually has', async () => {
    mockJobRepo.findJobById.mockResolvedValueOnce({
      id: 'job-2',
      title: 'Backend Engineer',
      requiredSkills: ['Go', 'Kafka'],
      preferredSkills: [],
      technologies: ['Go', 'Kafka'],
      seniorityLevel: 'mid',
      locationType: 'remote',
      postedAt: new Date(),
      embedding: Array(768).fill(0.1),
    })
    const result = await service.computeMatchScore('job-2', {
      skills: ['Kafka'],
      technologies: [],
      targetRoles: ['Backend Developer'],
      totalYoe: 2,
      embedding: Array(768).fill(0.1),
    })
    // required 1/2 (w .7) + tech 1/2 (w .15), renormalized over .85
    expect(result.keywordScore).toBeCloseTo(smooth(1, 2), 4)
    expect(result.roleFitScore).toBe(1)
  })

  it('credits implied skills and does not let a 2-skill job score a perfect match', async () => {
    mockJobRepo.findJobById.mockResolvedValueOnce({
      id: 'job-3',
      title: 'Platform Engineer',
      requiredSkills: ['Observability', 'Git'],
      preferredSkills: [],
      technologies: [],
      seniorityLevel: 'mid',
      locationType: 'remote',
      postedAt: new Date(),
      embedding: Array(768).fill(0.1),
    })
    const result = await service.computeMatchScore('job-3', {
      skills: ['OpenTelemetry', 'GitHub Actions'],
      technologies: [],
      targetRoles: ['Backend Developer'],
      totalYoe: 2,
      embedding: Array(768).fill(0.1),
    })
    expect(result.matchedSkills).toEqual(['Observability', 'Git'])
    expect(result.keywordScore).toBeCloseTo(smooth(2, 2), 4)
    expect(result.keywordScore).toBeLessThan(0.75)
  })

  it('does not treat "Data Analyst" as an engineering role', async () => {
    mockJobRepo.findJobById.mockResolvedValueOnce({
      id: 'job-4',
      title: 'Data Analyst, Trust & Safety',
      requiredSkills: ['SQL'],
      preferredSkills: [],
      technologies: ['SQL'],
      seniorityLevel: 'mid',
      locationType: 'remote',
      postedAt: new Date(),
      embedding: Array(768).fill(0.1),
    })
    const result = await service.computeMatchScore('job-4', {
      skills: ['SQL'],
      technologies: [],
      targetRoles: ['Full Stack Developer'],
      totalYoe: 2,
      embedding: Array(768).fill(0.1),
    })
    expect(result.roleFitScore).toBe(0.5)
  })

  it('discounts support/CRM titles and internships for an experienced developer', async () => {
    const factorFor = async (title: string, yoe = 2.1, targetRoles = ['Full Stack Developer']) => {
      mockJobRepo.findJobById.mockResolvedValueOnce({
        id: 'j',
        title,
        requiredSkills: ['React'],
        preferredSkills: [],
        technologies: [],
        seniorityLevel: 'mid',
        locationType: 'remote',
        postedAt: new Date(),
        embedding: Array(768).fill(0.1),
      })
      const r = await service.computeMatchScore('j', {
        skills: ['React'],
        technologies: [],
        targetRoles,
        totalYoe: yoe,
        embedding: Array(768).fill(0.1),
      })
      return r.roleTypeFactor
    }
    expect(await factorFor('Software Engineer 3')).toBe(1)
    expect(await factorFor('Technical Support Engineer 2')).toBe(0.6)
    expect(await factorFor('Salesforce Developer III')).toBe(0.6)
    expect(await factorFor('Business System Engineer')).toBe(0.6)
    expect(await factorFor('People Systems Engineer')).toBe(0.6)
    expect(await factorFor('Partner Deployed Engineer - APAC')).toBe(0.6)
    expect(await factorFor('Backend Engineering Intern')).toBe(0.3)
    expect(await factorFor('Backend Engineering Intern', 0)).toBe(1)
    expect(await factorFor('Solutions Engineer', 2, ['Solutions Engineer'])).toBe(1)
  })
})
