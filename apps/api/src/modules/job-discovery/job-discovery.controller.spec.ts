import { JobDiscoveryController } from './job-discovery.controller'

describe('JobDiscoveryController', () => {
  const scraper = {
    triggerFullRound: jest.fn().mockReturnValue({ started: true }),
    scrapeCompanyJobs: jest.fn().mockResolvedValue({ success: true, jobsFound: 3, jobsNew: 1 }),
  }
  const ingestion = { reprocessExistingJobs: jest.fn().mockResolvedValue({ processed: 5 }) }
  const controller = new JobDiscoveryController(scraper as any, ingestion as any)

  it('reprocess passes reembed=true only when asked', async () => {
    await controller.reprocessJobs('true')
    await controller.reprocessJobs(undefined)
    expect(ingestion.reprocessExistingJobs).toHaveBeenNthCalledWith(1, { reembed: true })
    expect(ingestion.reprocessExistingJobs).toHaveBeenNthCalledWith(2, { reembed: false })
  })

  it('scrape-all triggers a background round', () => {
    expect(controller.scrapeAll()).toEqual({ started: true })
  })

  it('scrapes a single company and returns its stats', async () => {
    await expect(controller.scrapeCompany('c1')).resolves.toEqual({
      success: true,
      jobsFound: 3,
      jobsNew: 1,
    })
    expect(scraper.scrapeCompanyJobs).toHaveBeenCalledWith('c1')
  })
})
