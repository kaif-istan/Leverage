import { JobController } from './job.controller'

describe('JobController', () => {
  const svc = {
    getPreferencesForUser: jest.fn().mockResolvedValue({}),
    savePreferencesForUser: jest.fn().mockResolvedValue({ success: true }),
    getJobsForUser: jest.fn().mockResolvedValue({ jobs: [], total: 0 }),
    getJobDetailForUser: jest.fn().mockResolvedValue({ id: 'j1' }),
    recalculateJobMatch: jest.fn().mockResolvedValue({}),
    recomputeAllGlobalRanks: jest.fn().mockResolvedValue({ processedCount: 3 }),
  }
  const controller = new JobController(svc as any)
  const req = { user: { id: 'u1' } }

  beforeEach(() => jest.clearAllMocks())

  it('gets and saves preferences', async () => {
    await controller.getPreferences(req)
    const body = { opportunityWeights: {}, salaryMin: 1, remotePreference: 'any' }
    await controller.savePreferences(req, body)
    expect(svc.getPreferencesForUser).toHaveBeenCalledWith('u1')
    expect(svc.savePreferencesForUser).toHaveBeenCalledWith('u1', body)
  })

  it('defaults to page 1, 15 per page, my level and eligible-only', async () => {
    await controller.getJobs(req)
    expect(svc.getJobsForUser).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ page: 1, limit: 15, level: 'mine', eligibleOnly: true }),
    )
  })

  it('passes explicit filters', async () => {
    await controller.getJobs(req, '2', '50', 'react', 'remote', 'stretch', 'false', 'postedAt')
    expect(svc.getJobsForUser).toHaveBeenCalledWith('u1', {
      page: 2,
      limit: 50,
      search: 'react',
      locationType: 'remote',
      level: 'stretch',
      eligibleOnly: false,
      sort: 'postedAt',
    })
  })

  it('treats unknown level values as my level', async () => {
    await controller.getJobs(req, undefined, undefined, undefined, undefined, 'senior')
    expect(svc.getJobsForUser).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ level: 'mine' }),
    )
  })

  it('detail, match and recompute delegate with the user id', async () => {
    await controller.getJobDetail(req, 'j1')
    await controller.matchJob(req, 'j1')
    await expect(controller.recomputeRanks(req)).resolves.toEqual({ processedCount: 3 })
    expect(svc.getJobDetailForUser).toHaveBeenCalledWith('u1', 'j1')
    expect(svc.recalculateJobMatch).toHaveBeenCalledWith('u1', 'j1')
  })
})
