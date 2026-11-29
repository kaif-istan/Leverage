import axios from 'axios'
import { PlatformProbeService } from './platform-probe.service'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

describe('PlatformProbeService', () => {
  let service: PlatformProbeService

  beforeEach(() => {
    jest.resetAllMocks()
    service = new PlatformProbeService()
    jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined)
  })

  describe('generateSlugCandidates', () => {
    it('normalizes names into hyphenated and joined variants', () => {
      expect(service.generateSlugCandidates('Rippling, Inc.')).toEqual(
        expect.arrayContaining(['rippling-inc', 'ripplinginc', 'rippling']),
      )
    })

    it.each(['Stripe Ltd', 'Stripe Corp', 'Stripe Software', 'Stripe Tech', 'Stripe Co'])(
      'strips the suffix in "%s"',
      (name) => {
        expect(service.generateSlugCandidates(name)).toContain('stripe')
      },
    )

    it('drops candidates that are too short', () => {
      expect(service.generateSlugCandidates('X')).toEqual([])
    })

    it('handles names without suffixes', () => {
      expect(service.generateSlugCandidates('Vercel')).toEqual(['vercel'])
    })
  })

  describe('probe', () => {
    it('confirms Greenhouse first', async () => {
      mockedAxios.head.mockResolvedValueOnce({ status: 200 })
      await expect(service.probe('Stripe')).resolves.toEqual({
        platform: 'greenhouse',
        slug: 'stripe',
      })
      expect(mockedAxios.head).toHaveBeenCalledWith(
        'https://boards.greenhouse.io/stripe',
        expect.objectContaining({ timeout: 4000 }),
      )
      const validate = (mockedAxios.head.mock.calls[0]![1] as any).validateStatus
      expect(validate(200)).toBe(true)
      expect(validate(404)).toBe(false)
    })

    it('falls back to Lever, then Ashby', async () => {
      mockedAxios.head
        .mockRejectedValueOnce(new Error('404'))
        .mockResolvedValueOnce({ status: 200 })
      await expect(service.probe('Ramp')).resolves.toEqual({ platform: 'lever', slug: 'ramp' })

      mockedAxios.head
        .mockRejectedValueOnce(new Error('404'))
        .mockRejectedValueOnce(new Error('404'))
        .mockResolvedValueOnce({ status: 200 })
      await expect(service.probe('Linear')).resolves.toEqual({ platform: 'ashby', slug: 'linear' })
      const validateLever = (mockedAxios.head.mock.calls[3]![1] as any).validateStatus
      const validateAshby = (mockedAxios.head.mock.calls[4]![1] as any).validateStatus
      expect(validateLever(200) && validateAshby(200)).toBe(true)
    })

    it('ignores non-200 responses', async () => {
      mockedAxios.head.mockResolvedValue({ status: 204 })
      await expect(service.probe('Nobody')).resolves.toBeNull()
    })

    it('returns null when nothing matches and no website is given', async () => {
      mockedAxios.head.mockRejectedValue(new Error('404'))
      await expect(service.probe('UnknownTech')).resolves.toBeNull()
    })

    describe('career page fallback', () => {
      beforeEach(() => mockedAxios.head.mockRejectedValue(new Error('404')))

      it.each([
        ['<a href="https://boards.greenhouse.io/acme-co/jobs">Jobs</a>', 'greenhouse', 'acme-co'],
        ['<a href="https://jobs.lever.co/acme">Jobs</a>', 'lever', 'acme'],
        ['<a href="https://jobs.ashbyhq.com/acme_ai">Jobs</a>', 'ashby', 'acme_ai'],
      ])('finds ATS links in the HTML', async (html, platform, slug) => {
        mockedAxios.get.mockResolvedValueOnce({ data: html })
        await expect(service.probe('Acme', 'acme.com')).resolves.toEqual({ platform, slug })
        expect(mockedAxios.get).toHaveBeenCalledWith('https://acme.com', expect.any(Object))
      })

      it('keeps full URLs as-is', async () => {
        mockedAxios.get.mockResolvedValueOnce({ data: 'no links here' })
        await expect(service.probe('Acme', 'http://acme.com/careers')).resolves.toBeNull()
        expect(mockedAxios.get).toHaveBeenCalledWith('http://acme.com/careers', expect.any(Object))
      })

      it('returns null for non-HTML responses and errors', async () => {
        mockedAxios.get.mockResolvedValueOnce({ data: { json: true } })
        await expect(service.probe('Acme', 'acme.com')).resolves.toBeNull()
        mockedAxios.get.mockRejectedValueOnce(new Error('ENOTFOUND'))
        await expect(service.probe('Acme', 'acme.com')).resolves.toBeNull()
      })
    })
  })
})
