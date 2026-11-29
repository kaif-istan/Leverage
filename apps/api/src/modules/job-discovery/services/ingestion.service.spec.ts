import { IngestionService, isEngineeringRole } from './ingestion.service'
import { createDbMock } from '../../../test-utils/drizzle-mock'

const crawled = (over: Partial<Record<string, any>> = {}) =>
  ({
    externalId: 'ext-1',
    title: 'Backend Engineer',
    url: 'https://jobs.example.com/1',
    location: 'Remote - India',
    descriptionHtml: '<p>Node.js</p>',
    descriptionText: 'Node.js',
    postedAt: new Date('2026-11-01'),
    rawPayload: {},
    ...over,
  }) as any

describe('IngestionService', () => {
  let m: ReturnType<typeof createDbMock>
  let embedding: { getEmbedding: jest.Mock }
  let extractor: { extract: jest.Mock }
  let service: IngestionService
  const env = process.env['INGEST_ROLES']

  beforeEach(() => {
    m = createDbMock()
    embedding = { getEmbedding: jest.fn().mockResolvedValue([0.1, 0.2]) }
    extractor = {
      extract: jest.fn().mockReturnValue({
        required: ['Node.js'],
        preferred: ['Kubernetes'],
        technologies: ['Node.js', 'Kubernetes'],
      }),
    }
    service = new IngestionService(m.db, embedding as any, extractor as any)
    delete process.env['INGEST_ROLES']
  })
  afterAll(() => {
    if (env === undefined) delete process.env['INGEST_ROLES']
    else process.env['INGEST_ROLES'] = env
  })

  describe('ingestJob', () => {
    it('ingests a new engineering job with extracted skills and an embedding', async () => {
      m.queue([], [])
      await expect(service.ingestJob(crawled(), 'company-1', 'source-1')).resolves.toBe(true)
      expect(extractor.extract).toHaveBeenCalledWith('<p>Node.js</p>')
      expect(embedding.getEmbedding).toHaveBeenCalledWith(
        'Title: Backend Engineer\nLocation: Remote - India\nDescription: Node.js',
      )
      expect(m.calls('values')[0]![0]).toMatchObject({
        companyId: 'company-1',
        sourceId: 'source-1',
        externalId: 'ext-1',
        requiredSkills: ['Node.js'],
        preferredSkills: ['Kubernetes'],
        technologies: ['Node.js', 'Kubernetes'],
        skillsExtractedMethod: 'taxonomy',
        locationType: 'remote',
        embedding: [0.1, 0.2],
        ingestionStage: 'embedded',
      })
    })

    it('falls back to plain text when there is no HTML', async () => {
      m.queue([], [])
      await service.ingestJob(crawled({ descriptionHtml: '' }), 'c', 's')
      expect(extractor.extract).toHaveBeenCalledWith('Node.js')
    })

    it('skips jobs it has already ingested', async () => {
      m.queue([{ id: 'existing' }])
      await expect(service.ingestJob(crawled(), 'c', 's')).resolves.toBe(false)
      expect(m.calls('insert')).toHaveLength(0)
    })

    it('skips non-engineering roles by default', async () => {
      m.queue([])
      await expect(
        service.ingestJob(crawled({ title: 'Account Executive' }), 'c', 's'),
      ).resolves.toBe(false)
      expect(embedding.getEmbedding).not.toHaveBeenCalled()
      expect(m.calls('insert')).toHaveLength(0)
    })

    it('keeps all roles when INGEST_ROLES=all', async () => {
      process.env['INGEST_ROLES'] = 'all'
      m.queue([], [])
      await expect(
        service.ingestJob(crawled({ title: 'Account Executive' }), 'c', 's'),
      ).resolves.toBe(true)
    })

    it('returns false (and inserts nothing) when embedding fails', async () => {
      m.queue([])
      embedding.getEmbedding.mockRejectedValueOnce(new Error('ollama down'))
      await expect(service.ingestJob(crawled(), 'c', 's')).resolves.toBe(false)
      expect(m.calls('insert')).toHaveLength(0)
    })
  })

  describe('reprocessExistingJobs', () => {
    const row = (id: string, over: Record<string, any> = {}) => ({
      id,
      title: 'Engineer',
      location: 'Remote',
      descriptionRaw: '<p>React</p>',
      descriptionText: 'old',
      ...over,
    })

    it('re-extracts skills and cleans text in batches without re-embedding', async () => {
      m.queue(
        [row('a'), row('b', { descriptionRaw: null, descriptionText: 'Plain text' })],
        [],
        [],
        [],
      )
      await expect(service.reprocessExistingJobs()).resolves.toEqual({
        processed: 2,
        reembedded: 0,
        failed: 0,
      })
      expect(m.calls('set')[0]![0]).toMatchObject({
        descriptionText: 'React',
        requiredSkills: ['Node.js'],
        skillsExtractedMethod: 'taxonomy',
      })
      expect(m.calls('set')[1]![0]).toMatchObject({ descriptionText: 'Plain text' })
      expect(m.calls('set')[0]![0]).not.toHaveProperty('embedding')
      expect(embedding.getEmbedding).not.toHaveBeenCalled()
    })

    it('handles rows with no description at all', async () => {
      m.queue([row('a', { descriptionRaw: null, descriptionText: null, location: null })], [], [])
      await service.reprocessExistingJobs({ reembed: true })
      expect(m.calls('set')[0]![0]).toMatchObject({ descriptionText: '' })
      expect(embedding.getEmbedding).toHaveBeenCalledWith(
        'Title: Engineer\nLocation: \nDescription: ',
      )
    })

    it('re-embeds when asked and counts failures', async () => {
      embedding.getEmbedding.mockResolvedValueOnce([1]).mockRejectedValueOnce(new Error('timeout'))
      m.queue([row('a'), row('b')], [], [])
      await expect(service.reprocessExistingJobs({ reembed: true })).resolves.toEqual({
        processed: 1,
        reembedded: 1,
        failed: 1,
      })
      expect(m.calls('set')[0]![0]).toMatchObject({ embedding: [1] })
    })

    it('pages through batches using the last id', async () => {
      const first = Array.from({ length: 200 }, (_, i) => row(`id-${String(i).padStart(3, '0')}`))
      m.queue(first, ...Array(200).fill([]), [row('id-200')], [], [])
      await expect(service.reprocessExistingJobs()).resolves.toMatchObject({ processed: 201 })
      expect(m.calls('where').length).toBeGreaterThan(200)
    })
  })

  describe('detectSeniority', () => {
    const detect = (t: string) => (service as any).detectSeniority(t)
    it.each([
      ['Staff Software Architect', 'staff'],
      ['Principal Platform Engineer', 'staff'],
      ['Engineering Manager', 'manager'],
      ['Head of Platform', 'manager'],
      ['Tech Lead, Payments', 'lead'],
      ['Senior Frontend Developer', 'senior'],
      ['Sr. Backend Engineer', 'senior'],
      ['Sr Backend Engineer', 'senior'],
      ['Junior Developer', 'junior'],
      ['Jr. Developer', 'junior'],
      ['Associate Engineer', 'junior'],
      ['Backend Intern', 'junior'],
      ['Software Engineer II', 'mid'],
      ['Software Engineer 3', 'mid'],
      ['Software Engineer', 'senior'],
    ])('%s → %s', (title, level) => expect(detect(title)).toBe(level))
  })

  describe('detectLocationType', () => {
    const detect = (loc: string, text = '') => (service as any).detectLocationType(loc, text)
    it.each([
      ['Remote - US', '', 'remote'],
      ['Anywhere', '', 'remote'],
      ['Virtual', '', 'remote'],
      ['Hybrid - London', '', 'hybrid'],
      ['Flexible', '', 'hybrid'],
      ['Onsite, NYC', '', 'onsite'],
      ['In-Office', '', 'onsite'],
      ['San Francisco, CA', 'This is a hybrid role', 'hybrid'],
      ['San Francisco, CA', 'hybrid work model', 'hybrid'],
      ['San Francisco, CA', 'requiring 3 days a week in office', 'hybrid'],
      ['Bengaluru', 'We are 100% remote', 'remote'],
      ['Bengaluru', 'fully remote team', 'remote'],
      ['Bengaluru', 'work from home allowed', 'remote'],
      ['Bengaluru', 'Great team', 'onsite'],
    ])('%s / %s → %s', (loc, text, type) => expect(detect(loc, text)).toBe(type))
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
