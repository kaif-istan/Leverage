import axios from 'axios'
import { YcDiscoveryService } from './yc-discovery.service'
import { WellfoundDiscoveryService } from './wellfound-discovery.service'
import { createDbMock } from '../../../test-utils/drizzle-mock'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

describe('YcDiscoveryService', () => {
  let m: ReturnType<typeof createDbMock>
  let svc: YcDiscoveryService

  beforeEach(() => {
    jest.resetAllMocks()
    m = createDbMock()
    svc = new YcDiscoveryService(m.db)
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined)
    jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined)
  })

  it('enqueues new companies and skips existing or nameless ones', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        hits: [
          { name: 'Acme', website: 'acme.com' },
          { name: 'Known' },
          { name: '' },
          { name: 'NoSite' },
        ],
      },
    })
    m.queue([], [], [{ id: 'q1' }], [], [])
    await expect(svc.scrapeYCDirectory(50)).resolves.toBe(2)
    const payload = mockedAxios.post.mock.calls[0]![1] as any
    expect(payload.params).toContain('hitsPerPage=50')
    expect(m.calls('values')[0]![0]).toMatchObject({
      source: 'yc_directory',
      companyName: 'Acme',
      websiteUrl: 'acme.com',
      status: 'pending',
    })
    expect(m.calls('values')[1]![0]).toMatchObject({ companyName: 'NoSite', websiteUrl: '' })
  })

  it('uses a default limit and handles a response without hits', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: {} })
    await expect(svc.scrapeYCDirectory()).resolves.toBe(0)
    expect((mockedAxios.post.mock.calls[0]![1] as any).params).toContain('hitsPerPage=100')
  })

  it('returns 0 when the request fails', async () => {
    mockedAxios.post.mockRejectedValueOnce(new Error('403'))
    await expect(svc.scrapeYCDirectory()).resolves.toBe(0)
  })
})

describe('WellfoundDiscoveryService', () => {
  it('enqueues curated companies that are not already queued', async () => {
    const m = createDbMock()
    const svc = new WellfoundDiscoveryService(m.db)
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined)
    // first company exists, the rest are new (each new one = select [] then insert [])
    m.queue([{ id: 'existing' }])
    await expect(svc.scrapeWellfoundDirectory()).resolves.toBe(12)
    expect(m.calls('values')[0]![0]).toMatchObject({
      source: 'wellfound',
      companyName: 'Linear',
      status: 'pending',
    })
  })
})
