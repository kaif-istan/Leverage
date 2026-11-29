import { NotFoundException } from '@nestjs/common'
import { JobService } from './job.service'

describe('JobService', () => {
  const profile = { id: 'p1', userId: 'u1' }
  let jobRepo: Record<string, jest.Mock>
  let matchRepo: Record<string, jest.Mock>
  let matching: { computeMatchScore: jest.Mock }
  let opportunity: { computeOpportunityScore: jest.Mock }
  let svc: JobService

  const match = {
    overallScore: 0.7,
    semanticScore: 0.7,
    keywordScore: 0.6,
    seniorityScore: 1,
    locationScore: 1,
    freshnessScore: 1,
    matchedSkills: ['React'],
    missingRequiredSkills: [],
    missingPreferredSkills: [],
    matchReasons: [],
  }
  const opp = {
    opportunityScore: 55,
    salarySignal: 0.5,
    companyQualitySignal: 0.5,
    hiringVelocitySignal: 0.5,
    remoteSignal: 0.7,
    freshnessSignal: 0.4,
    weightsSnapshot: {},
    opportunityBoostReasons: [],
    experienceFactor: 0.85,
    requiredYears: 3,
    eligibility: 'in_country',
    eligibilityFactor: 1,
  }

  beforeEach(() => {
    jobRepo = {
      findProfileByUserId: jest.fn().mockResolvedValue(profile),
      findPreferencesByUserId: jest.fn().mockResolvedValue({ salaryMin: 1 }),
      updatePreferences: jest.fn().mockResolvedValue(undefined),
      findJobs: jest.fn().mockResolvedValue({ data: [{ id: 'j1' }], total: 1 }),
      findJobDetail: jest.fn().mockResolvedValue({ id: 'j1' }),
      findActiveJobIds: jest.fn().mockResolvedValue(['j1', 'j2']),
    }
    matchRepo = {
      findMatch: jest.fn().mockResolvedValue({ id: 'm1' }),
      upsertMatch: jest.fn().mockResolvedValue(undefined),
      recomputeGlobalRanks: jest.fn().mockResolvedValue(undefined),
    }
    matching = { computeMatchScore: jest.fn().mockResolvedValue(match) }
    opportunity = { computeOpportunityScore: jest.fn().mockResolvedValue(opp) }
    svc = new JobService(jobRepo as any, matchRepo as any, matching as any, opportunity as any)
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined)
    jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined)
  })

  it('getPreferencesForUser delegates to the repository', async () => {
    await expect(svc.getPreferencesForUser('u1')).resolves.toEqual({ salaryMin: 1 })
  })

  it('savePreferencesForUser saves then re-ranks', async () => {
    await expect(
      svc.savePreferencesForUser('u1', {
        opportunityWeights: {},
        salaryMin: 1,
        remotePreference: 'any',
      }),
    ).resolves.toEqual({ success: true })
    expect(jobRepo.updatePreferences).toHaveBeenCalled()
    expect(matchRepo.recomputeGlobalRanks).toHaveBeenCalledWith('p1')
  })

  describe('getJobsForUser', () => {
    it('passes filters through with a default limit', async () => {
      await expect(
        svc.getJobsForUser('u1', { page: 1, level: 'mine', eligibleOnly: true }),
      ).resolves.toEqual({ jobs: [{ id: 'j1' }], total: 1 })
      expect(jobRepo.findJobs).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 15, level: 'mine', eligibleOnly: true, profileId: 'p1' }),
      )
    })
    it('uses a custom limit', async () => {
      await svc.getJobsForUser('u1', { page: 1, limit: 50 })
      expect(jobRepo.findJobs).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }))
    })
    it('returns an empty list without a profile', async () => {
      jobRepo.findProfileByUserId!.mockResolvedValueOnce(null)
      await expect(svc.getJobsForUser('u1', { page: 1 })).resolves.toEqual({ jobs: [], total: 0 })
    })
  })

  describe('getJobDetailForUser', () => {
    it('returns detail without rescoring when a match exists', async () => {
      await expect(svc.getJobDetailForUser('u1', 'j1')).resolves.toEqual({ id: 'j1' })
      expect(matching.computeMatchScore).not.toHaveBeenCalled()
    })
    it('scores on first view', async () => {
      matchRepo.findMatch!.mockResolvedValueOnce(null)
      await svc.getJobDetailForUser('u1', 'j1')
      expect(matching.computeMatchScore).toHaveBeenCalledWith('j1', profile)
    })
    it('throws without a profile', async () => {
      jobRepo.findProfileByUserId!.mockResolvedValueOnce(null)
      await expect(svc.getJobDetailForUser('u1', 'j1')).rejects.toBeInstanceOf(NotFoundException)
    })
    it('throws when the job does not exist', async () => {
      jobRepo.findJobDetail!.mockResolvedValueOnce(null)
      await expect(svc.getJobDetailForUser('u1', 'nope')).rejects.toThrow(
        'Job with ID nope not found.',
      )
    })
  })

  describe('recalculateJobMatch', () => {
    it('saves match + opportunity data including the ranking gates, then re-ranks', async () => {
      const res = await svc.recalculateJobMatch('u1', 'j1')
      expect(res).toMatchObject({
        opportunityScore: 55,
        experienceFactor: 0.85,
        requiredYears: 3,
        eligibilityKind: 'in_country',
        eligibilityFactor: 1,
      })
      expect(matchRepo.upsertMatch).toHaveBeenCalledTimes(2)
      expect(matchRepo.upsertMatch!.mock.calls[1]![0]).toMatchObject({
        eligibilityKind: 'in_country',
        opportunityComputedAt: expect.any(Date),
      })
      expect(matchRepo.recomputeGlobalRanks).toHaveBeenCalledWith('p1')
    })
    it('returns the match data when opportunity scoring yields nothing', async () => {
      opportunity.computeOpportunityScore.mockResolvedValueOnce(null)
      await expect(svc.recalculateJobMatch('u1', 'j1')).resolves.toBe(match)
      expect(matchRepo.upsertMatch).toHaveBeenCalledTimes(1)
    })
    it('returns null when the job cannot be matched', async () => {
      matching.computeMatchScore.mockResolvedValueOnce(null)
      await expect(svc.recalculateJobMatch('u1', 'j1')).resolves.toBeNull()
    })
    it('throws without a profile', async () => {
      jobRepo.findProfileByUserId!.mockResolvedValueOnce(null)
      await expect(svc.recalculateJobMatch('u1', 'j1')).rejects.toBeInstanceOf(NotFoundException)
    })
  })

  describe('recomputeAllGlobalRanks', () => {
    it('scores every active job and keeps going past failures', async () => {
      matching.computeMatchScore
        .mockRejectedValueOnce(new Error('bad job'))
        .mockResolvedValueOnce(match)
      await expect(svc.recomputeAllGlobalRanks('u1')).resolves.toEqual({ processedCount: 1 })
      expect((svc as any).logger.error).toHaveBeenCalledWith(expect.stringContaining('bad job'))
      expect(matchRepo.recomputeGlobalRanks).toHaveBeenCalledWith('p1')
    })
    it('does nothing without a profile', async () => {
      jobRepo.findProfileByUserId!.mockResolvedValueOnce(null)
      await expect(svc.recomputeAllGlobalRanks('u1')).resolves.toEqual({ processedCount: 0 })
    })
  })
})
