import * as fs from 'fs/promises'
import { SeedLoaderService } from './seed-loader.service'
import { createDbMock } from '../../../test-utils/drizzle-mock'

jest.mock('fs/promises')
const mockedFs = fs as jest.Mocked<typeof fs>

describe('SeedLoaderService', () => {
  let m: ReturnType<typeof createDbMock>
  let svc: SeedLoaderService

  beforeEach(() => {
    m = createDbMock()
    svc = new SeedLoaderService(m.db)
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined)
    jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined)
  })

  const seeds = (list: object[]) =>
    mockedFs.readFile.mockResolvedValueOnce(JSON.stringify(list) as never)

  it('inserts new seeds and records them in the discovery queue', async () => {
    seeds([{ name: 'Acme', slug: 'acme', atsPlatform: 'ashby' }])
    m.queue([], [], [], [], [])
    await svc.onApplicationBootstrap()
    const values = m.calls('values').map((a) => a[0] as any)
    expect(values[0]).toMatchObject({
      name: 'Acme',
      slug: 'acme',
      atsSlug: 'acme',
      atsPlatform: 'ashby',
      isMonitored: true,
      discoverySource: 'manual_seed',
    })
    expect(values[1]).toMatchObject({
      source: 'manual_seed',
      companyName: 'Acme',
      status: 'confirmed',
    })
  })

  it.each([
    ['a wrong platform', { atsPlatform: 'lever', isMonitored: true, atsSlug: 'acme' }],
    ['monitoring switched off', { atsPlatform: 'ashby', isMonitored: false, atsSlug: 'acme' }],
    ['a missing atsSlug', { atsPlatform: 'ashby', isMonitored: true, atsSlug: null }],
  ])('corrects existing rows with %s', async (_label, existing) => {
    seeds([{ name: 'Acme', slug: 'acme', atsPlatform: 'ashby' }])
    m.queue([{ id: 'c1', ...existing }], [], [{ id: 'q' }], [])
    await svc.seedInitialCompanies()
    expect(m.calls('set')[0]![0]).toMatchObject({
      atsPlatform: 'ashby',
      atsSlug: 'acme',
      isMonitored: true,
    })
    expect(m.calls('insert')).toHaveLength(0)
  })

  it('leaves correct rows alone and retires seeds removed from the file', async () => {
    seeds([{ name: 'Acme', slug: 'acme', atsPlatform: 'ashby' }])
    m.queue(
      [{ id: 'c1', atsPlatform: 'ashby', isMonitored: true, atsSlug: 'acme' }],
      [{ id: 'q' }],
      [{ name: 'Old Co' }],
    )
    await svc.seedInitialCompanies()
    const sets = m.calls('set').map((a) => a[0] as any)
    expect(sets).toEqual([expect.objectContaining({ isMonitored: false })])
    expect((svc as any).logger.log).toHaveBeenCalledWith(
      'Stopped monitoring 1 seeds no longer in companies.json',
    )
  })

  it('logs and swallows errors (e.g. missing seed file)', async () => {
    mockedFs.readFile.mockRejectedValueOnce(new Error('ENOENT') as never)
    await expect(svc.seedInitialCompanies()).resolves.toBeUndefined()
    expect((svc as any).logger.error).toHaveBeenCalledWith(
      'Failed to load seeds: ENOENT',
      expect.any(String),
    )
  })
})
