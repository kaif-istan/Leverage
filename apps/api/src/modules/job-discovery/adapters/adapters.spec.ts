import axios from 'axios'
import { GreenhouseAdapter } from './greenhouse.adapter'
import { LeverAdapter } from './lever.adapter'
import { AshbyAdapter } from './ashby.adapter'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

beforeEach(() => jest.clearAllMocks())

describe('GreenhouseAdapter', () => {
  const adapter = new GreenhouseAdapter()

  it('maps jobs and decodes entity-escaped HTML', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        jobs: [
          {
            id: 42,
            title: 'Backend Engineer',
            location: { name: 'Bengaluru, India' },
            content: '&lt;p&gt;Build &lt;b&gt;APIs&lt;/b&gt;&lt;/p&gt;',
            updated_at: '2026-11-01T00:00:00Z',
          },
        ],
      },
    })
    const [job] = await adapter.fetchJobs('acme')
    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true',
      { timeout: 10000 },
    )
    expect(job).toMatchObject({
      externalId: '42',
      title: 'Backend Engineer',
      url: 'https://boards.greenhouse.io/acme/jobs/42',
      location: 'Bengaluru, India',
      descriptionHtml: '<p>Build <b>APIs</b></p>',
      descriptionText: 'Build APIs',
    })
    expect(job!.postedAt.toISOString()).toBe('2026-11-01T00:00:00.000Z')
  })

  it('applies defaults for missing fields', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { jobs: [{ id: 1 }] } })
    const [job] = await adapter.fetchJobs('acme')
    expect(job).toMatchObject({
      title: 'Untitled Role',
      location: 'Onsite / Remote',
      descriptionHtml: '',
      descriptionText: '',
    })
    expect(job!.postedAt).toBeInstanceOf(Date)
  })

  it('handles a response with no jobs array', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: {} })
    await expect(adapter.fetchJobs('acme')).resolves.toEqual([])
  })

  it('returns [] on request failure', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('404'))
    await expect(adapter.fetchJobs('nope')).resolves.toEqual([])
  })
})

describe('LeverAdapter', () => {
  const adapter = new LeverAdapter()

  it('combines description, lists and additional sections', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: [
        {
          id: 'abc',
          text: 'Full Stack Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/abc',
          categories: { location: 'Remote - India' },
          description: '<p>About</p>',
          lists: [{ text: 'Requirements', content: '<li>React</li>' }],
          additional: '<p>Benefits</p>',
          createdAt: 1793000000000,
        },
      ],
    })
    const [job] = await adapter.fetchJobs('acme')
    expect(job).toMatchObject({
      externalId: 'abc',
      title: 'Full Stack Engineer',
      url: 'https://jobs.lever.co/acme/abc',
      location: 'Remote - India',
    })
    expect(job!.descriptionHtml).toContain('<h3>Requirements</h3><ul><li>React</li></ul>')
    expect(job!.descriptionText).toBe('About\nRequirements\n• React\nBenefits')
    expect(job!.postedAt.getTime()).toBe(1793000000000)
  })

  it('applies defaults for missing fields', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: [{ id: 'x' }] })
    const [job] = await adapter.fetchJobs('acme')
    expect(job).toMatchObject({
      title: 'Untitled Role',
      url: 'https://jobs.lever.co/acme/x',
      location: 'Onsite / Remote',
      descriptionText: '',
    })
  })

  it('returns [] when the response is not an array', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { ok: false } })
    await expect(adapter.fetchJobs('acme')).resolves.toEqual([])
  })

  it('returns [] on request failure', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('timeout'))
    await expect(adapter.fetchJobs('acme')).resolves.toEqual([])
  })
})

describe('AshbyAdapter', () => {
  const adapter = new AshbyAdapter()

  it('maps jobs', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        jobs: [
          {
            id: 'j1',
            title: 'AI Engineer',
            jobUrl: 'https://jobs.ashbyhq.com/acme/j1',
            location: 'Remote',
            descriptionHtml: '<h2>Nice to have</h2><ul><li>Rust</li></ul>',
            publishedAt: '2026-10-10T00:00:00Z',
          },
        ],
      },
    })
    const [job] = await adapter.fetchJobs('acme')
    expect(mockedAxios.get).toHaveBeenCalledWith(
      'https://api.ashbyhq.com/posting-api/job-board/acme',
      { timeout: 10000 },
    )
    expect(job).toMatchObject({
      externalId: 'j1',
      title: 'AI Engineer',
      location: 'Remote',
      descriptionText: 'Nice to have\n• Rust',
    })
  })

  it('applies defaults for missing fields', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: { jobs: [{ id: 'j2' }] } })
    const [job] = await adapter.fetchJobs('acme')
    expect(job).toMatchObject({
      title: 'Untitled Role',
      url: 'https://jobs.ashbyhq.com/acme/j2',
      location: 'Onsite / Remote',
      descriptionHtml: '',
    })
  })

  it('handles a response with no jobs array', async () => {
    mockedAxios.get.mockResolvedValueOnce({ data: {} })
    await expect(adapter.fetchJobs('acme')).resolves.toEqual([])
  })

  it('returns [] on request failure', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('500'))
    await expect(adapter.fetchJobs('acme')).resolves.toEqual([])
  })
})
