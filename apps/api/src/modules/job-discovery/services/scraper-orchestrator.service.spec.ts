import { ScraperOrchestrator } from './scraper-orchestrator.service'
import { createDbMock } from '../../../test-utils/drizzle-mock'

const job = (externalId: string) => ({ externalId, title: 'Engineer' })

describe('ScraperOrchestrator', () => {
  let m: ReturnType<typeof createDbMock>
  let gh: { fetchJobs: jest.Mock }
  let lever: { fetchJobs: jest.Mock }
  let ashby: { fetchJobs: jest.Mock }
  let ingestion: { ingestJob: jest.Mock }
  let jobService: { recomputeAllGlobalRanks: jest.Mock }
  let svc: ScraperOrchestrator

  beforeEach(() => {
    m = createDbMock()
    gh = { fetchJobs: jest.fn().mockResolvedValue([job('a'), job('b')]) }
    lever = { fetchJobs: jest.fn().mockResolvedValue([job('l1')]) }
    ashby = { fetchJobs: jest.fn().mockResolvedValue([job('s1')]) }
    ingestion = { ingestJob: jest.fn().mockResolvedValue(true) }
    jobService = { recomputeAllGlobalRanks: jest.fn().mockResolvedValue({ processedCount: 7 }) }
    svc = new ScraperOrchestrator(
      m.db,
      gh as any,
      lever as any,
      ashby as any,
      ingestion as any,
      jobService as any,
    )
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn((svc as any).logger, level).mockImplementation(() => undefined)
    }
  })

  const company = (over: Record<string, any> = {}) => ({
    id: 'c1',
    name: 'Acme',
    slug: 'acme',
    atsSlug: 'acme',
    atsPlatform: 'greenhouse',
    ...over,
  })

  describe('scrapeCompanyJobs', () => {
    it('scrapes, ingests, syncs active flags and logs success', async () => {
      ingestion.ingestJob.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      m.queue([company()], [{ id: 'src' }], [{ id: 'log1' }], [{ id: 'closed1' }], [], [])
      await expect(svc.scrapeCompanyJobs('c1')).resolves.toEqual({
        success: true,
        jobsFound: 2,
        jobsNew: 1,
      })
      expect(gh.fetchJobs).toHaveBeenCalledWith('acme')
      expect(ingestion.ingestJob).toHaveBeenCalledWith(job('a'), 'c1', 'src')
      const sets = m.calls('set').map((a) => a[0] as any)
      expect(sets[0]).toMatchObject({ isActive: false })
      expect(sets[1]).toMatchObject({ isActive: true })
      expect(sets[2]).toMatchObject({ status: 'success', jobsFound: 2, jobsNew: 1 })
      expect((svc as any).logger.log).toHaveBeenCalledWith('Marked 1 closed postings inactive')
    })

    it.each([
      ['lever', 'l1'],
      ['ashby', 's1'],
    ])('uses the %s adapter', async (platform) => {
      m.queue([company({ atsPlatform: platform })], [{ id: 'src' }], [{ id: 'log1' }], [], [], [])
      const res = await svc.scrapeCompanyJobs('c1')
      expect(res).toMatchObject({ success: true, jobsFound: 1 })
      expect((platform === 'lever' ? lever : ashby).fetchJobs).toHaveBeenCalledWith('acme')
    })

    it('does not close anything when the board returns no jobs', async () => {
      m.queue([company({ atsPlatform: 'unknown' })], [{ id: 'src' }], [{ id: 'log1' }], [])
      await expect(svc.scrapeCompanyJobs('c1')).resolves.toEqual({
        success: true,
        jobsFound: 0,
        jobsNew: 0,
      })
      expect(m.calls('set').map((a) => a[0] as any)).toEqual([
        expect.objectContaining({ status: 'success' }),
      ])
    })

    it('falls back to slug when atsSlug is missing', async () => {
      m.queue([company({ atsSlug: null })], [{ id: 'src' }], [{ id: 'log1' }], [], [], [])
      await svc.scrapeCompanyJobs('c1')
      expect(gh.fetchJobs).toHaveBeenCalledWith('acme')
    })

    it.each([
      ['greenhouse', 'https://boards-api.greenhouse.io/v1'],
      ['lever', 'https://api.lever.co/v0'],
      ['ashby', 'https://api.ashbyhq.com/v1'],
    ])('creates a %s job source when none exists', async (platform, baseUrl) => {
      m.queue(
        [company({ atsPlatform: platform })],
        [],
        [{ id: 'new-src' }],
        [{ id: 'log1' }],
        [],
        [],
        [],
      )
      await svc.scrapeCompanyJobs('c1')
      expect(m.calls('values')[0]![0]).toMatchObject({ adapterType: platform, baseUrl })
    })

    it('reports a missing company', async () => {
      m.queue([])
      await expect(svc.scrapeCompanyJobs('nope')).resolves.toMatchObject({
        success: false,
        errorMessage: 'Company not found',
      })
    })

    it('reports a missing slug', async () => {
      m.queue([company({ atsSlug: null, slug: '' })])
      await expect(svc.scrapeCompanyJobs('c1')).resolves.toMatchObject({
        success: false,
        errorMessage: 'Missing ATS slug configuration',
      })
    })

    it('reports when no job source can be created', async () => {
      m.queue([company()], [], [])
      await expect(svc.scrapeCompanyJobs('c1')).resolves.toMatchObject({
        success: false,
        errorMessage: 'Could not create or find job source configuration',
      })
    })

    it('logs a failure when crawling throws', async () => {
      gh.fetchJobs.mockRejectedValueOnce(new Error('rate limited'))
      m.queue([company()], [{ id: 'src' }], [{ id: 'log1' }], [])
      await expect(svc.scrapeCompanyJobs('c1')).resolves.toMatchObject({
        success: false,
        errorMessage: 'rate limited',
      })
      expect(m.calls('set')[0]![0]).toMatchObject({
        status: 'failed',
        errorMessage: 'rate limited',
      })
    })

    it('throws when the scrape log cannot be created', async () => {
      m.queue([company()], [{ id: 'src' }], [])
      await expect(svc.scrapeCompanyJobs('c1')).rejects.toThrow('Failed to create scrape log')
    })
  })

  describe('runAllScrapers', () => {
    it('scrapes every monitored company with a known platform, then re-scores all profiles', async () => {
      const scrape = jest
        .spyOn(svc, 'scrapeCompanyJobs')
        .mockResolvedValue({ success: true, jobsFound: 0, jobsNew: 0 })
      const companies = [
        ...Array.from({ length: 10 }, (_, i) => company({ id: `c${i}` })),
        company({ id: 'skip1', atsPlatform: 'unknown' }),
        company({ id: 'skip2', atsPlatform: null }),
      ]
      m.queue(companies, [{ userId: 'u1' }, { userId: 'u2' }])
      await expect(svc.runAllScrapers()).resolves.toEqual({ started: true })
      expect(scrape).toHaveBeenCalledTimes(10)
      expect(jobService.recomputeAllGlobalRanks).toHaveBeenCalledWith('u1')
      expect(jobService.recomputeAllGlobalRanks).toHaveBeenCalledWith('u2')
      expect((svc as any).logger.log).toHaveBeenCalledWith('Scraped 10/12 companies...')
    })

    it('skips a trigger while a round is running, and resets after an error', async () => {
      let release!: () => void
      jest
        .spyOn(svc, 'scrapeCompanyJobs')
        .mockImplementation(
          () =>
            new Promise((r) => (release = () => r({ success: true, jobsFound: 0, jobsNew: 0 }))),
        )
      m.queue([company()], [])
      const first = svc.runAllScrapers()
      await new Promise((r) => setImmediate(r))
      await expect(svc.runAllScrapers()).resolves.toEqual({
        started: false,
        reason: 'already running',
      })
      release()
      await first

      m.queue(new Error('db down'))
      await expect(svc.runAllScrapers()).rejects.toThrow('db down')
      m.queue([], [])
      await expect(svc.runAllScrapers()).resolves.toEqual({ started: true })
    })
  })

  describe('triggerFullRound', () => {
    it('starts a round in the background', async () => {
      const run = jest.spyOn(svc, 'runAllScrapers').mockResolvedValue({ started: true })
      expect(svc.triggerFullRound()).toEqual({ started: true })
      expect(run).toHaveBeenCalled()
    })

    it('logs background failures', async () => {
      jest.spyOn(svc, 'runAllScrapers').mockRejectedValue(new Error('boom'))
      svc.triggerFullRound()
      await new Promise((r) => setImmediate(r))
      expect((svc as any).logger.error).toHaveBeenCalledWith(
        'Scrape round failed: boom',
        expect.any(String),
      )
    })

    it('refuses while a round is in progress', () => {
      ;(svc as any).roundInProgress = true
      expect(svc.triggerFullRound()).toEqual({ started: false })
    })
  })
})
