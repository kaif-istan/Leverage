import { classifyEligibility, detectCandidateCountry } from './location-eligibility'

const ind = (jobLocation: string, jobLocationType = 'onsite', jobDescription = '') =>
  classifyEligibility({
    candidateLocation: 'Hyderabad',
    jobLocation,
    jobLocationType,
    jobDescription,
  }).kind

describe('location eligibility (candidate in Hyderabad)', () => {
  it('detects the candidate country from a city', () => {
    expect(detectCandidateCountry('Hyderabad')).toBe('india')
    expect(detectCandidateCountry('San Francisco, CA')).toBe('us')
    expect(detectCandidateCountry('')).toBeNull()
  })

  it.each([
    'Bengaluru, India',
    'Bangalore',
    'Gurugram',
    'Noida, Delhi NCR',
    'Pune or Bangalore, India',
    'Bengaluru, IND',
    'Bengaluru, Karnataka, India, APAC',
    'Hybrid in Bangalore, India',
  ])('in-country: %s', (loc) => expect(ind(loc)).toBe('in_country'))

  it('remote India counts as in-country', () =>
    expect(ind('Remote - India', 'remote')).toBe('in_country'))

  it.each([
    'Remote - USA',
    'Remote - United States',
    'Remote Canada',
    'Remote US',
    'United States - Remote',
    'Remote Spain',
    'Remote (United States | Canada)',
    'San Francisco, CA, US; Remote, US',
    'Canada - Remote (ON, AB, BC, or NS Only)',
    'Remote, Europe',
    'Remote - Americas',
  ])('remote restricted: %s', (loc) => expect(ind(loc, 'remote')).toBe('remote_restricted'))

  it('global remote', () => {
    expect(ind('Remote - Anywhere', 'remote')).toBe('remote_global')
    expect(ind('Worldwide', 'remote')).toBe('remote_global')
  })

  it('APAC remote is a region match', () =>
    expect(ind('Remote - APAC', 'remote')).toBe('remote_region'))

  it('bare "Remote" checks the description for restrictions', () => {
    expect(ind('Remote', 'remote')).toBe('remote_unspecified')
    expect(ind('Remote', 'remote', 'You must be based in the United States.')).toBe(
      'remote_restricted',
    )
    expect(ind('Distributed', 'onsite', 'This is a US-based role.')).toBe('remote_restricted')
  })

  it.each([
    'San Francisco',
    'London',
    'Singapore',
    'Sunnyvale, CA',
    'New York, NY (HQ)',
    'Dublin, Ireland',
    'Tokyo, Japan',
    'Toronto',
  ])('other country: %s', (loc) => expect(ind(loc)).toBe('other_country'))

  it('unknown when the location says nothing', () => {
    expect(ind('Hybrid', 'hybrid')).toBe('unknown')
    expect(ind('In-Office')).toBe('unknown')
  })

  it('does not filter when the candidate location is unknown', () => {
    const r = classifyEligibility({
      candidateLocation: '',
      jobLocation: 'Remote - USA',
      jobLocationType: 'remote',
    })
    expect(r.kind).toBe('no_candidate_location')
    expect(r.factor).toBe(1)
  })
})

describe('location eligibility edge cases', () => {
  it('handles missing job location and type', () => {
    const r = classifyEligibility({
      candidateLocation: 'Hyderabad',
      jobLocation: null,
      jobLocationType: null,
    })
    expect(r.kind).toBe('unknown')
    expect(r.description).toContain('unspecified location')
  })
  it('treats an ambiguous candidate location (two countries) as unknown', () => {
    expect(detectCandidateCountry('London or Bangalore')).toBeNull()
  })
})
