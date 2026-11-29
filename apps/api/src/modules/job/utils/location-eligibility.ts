/**
 * Decides whether a candidate can realistically take a job given where they
 * live and where the job is (or which countries a remote role is open to).
 *
 * Job location strings from ATS boards are messy ("Remote - USA",
 * "Bengaluru, IND", "San Francisco, CA | New York City, NY", "Distributed"),
 * so this is keyword-based: detect countries/regions mentioned, then apply rules.
 */

export type Eligibility =
  | 'in_country' // job is in the candidate's country (onsite, hybrid or remote)
  | 'remote_global' // remote, open anywhere
  | 'remote_region' // remote, open to a region that includes the candidate's country
  | 'remote_unspecified' // remote, no country stated and no restriction found
  | 'remote_restricted' // remote, but only for other countries
  | 'unknown' // can't tell where the job is
  | 'other_country' // onsite/hybrid in another country
  | 'no_candidate_location' // candidate location unknown → no filtering

export interface EligibilityResult {
  kind: Eligibility
  /** Multiplier applied to the Opportunity Score */
  factor: number
  description: string
}

export const ELIGIBILITY_FACTOR: Record<Eligibility, number> = {
  in_country: 1.0,
  remote_global: 1.0,
  remote_region: 0.85,
  remote_unspecified: 0.6,
  unknown: 0.45,
  remote_restricted: 0.15,
  other_country: 0.1,
  no_candidate_location: 1.0,
}

type Country = string

/** Case-insensitive markers per country. */
const COUNTRY_MARKERS: Record<Country, RegExp> = {
  india:
    /\b(india|indian|ind|bengaluru|bangalore|blr|hyderabad|pune|gurgaon|gurugram|noida|delhi|ncr|new delhi|mumbai|chennai|kolkata|ahmedabad|kochi|jaipur|karnataka|telangana|maharashtra|haryana|tamil nadu|uttar pradesh)\b/i,
  us: /\b(united states|usa|u\.s\.a?\.?|america|san francisco|sf bay|bay area|new york|nyc|seattle|boston|austin|chicago|los angeles|sunnyvale|mountain view|palo alto|menlo park|san jose|san mateo|redwood city|denver|portland|atlanta|miami|washington,? d\.?c|dallas|houston|philadelphia|pittsburgh|salt lake|raleigh|california|texas|colorado|oregon|massachusetts|illinois|georgia|virginia|florida)\b/i,
  canada:
    /\b(canada|canadian|toronto|vancouver|montreal|montréal|ottawa|calgary|waterloo|ontario|british columbia|quebec|alberta)\b/i,
  uk: /\b(united kingdom|uk|u\.k\.|england|scotland|london|manchester|edinburgh|cambridge, uk)\b/i,
  ireland: /\b(ireland|dublin|cork)\b/i,
  germany: /\b(germany|berlin|munich|münchen|hamburg|frankfurt)\b/i,
  france: /\b(france|paris)\b/i,
  netherlands: /\b(netherlands|amsterdam|rotterdam)\b/i,
  spain: /\b(spain|madrid|barcelona)\b/i,
  portugal: /\b(portugal|lisbon)\b/i,
  poland: /\b(poland|warsaw|kraków|krakow|wroclaw)\b/i,
  switzerland: /\b(switzerland|zurich|zürich|geneva)\b/i,
  sweden: /\b(sweden|stockholm)\b/i,
  israel: /\b(israel|tel aviv)\b/i,
  brazil: /\b(brazil|brasil|são paulo|sao paulo)\b/i,
  mexico: /\b(mexico|méxico|guadalajara)\b/i,
  argentina: /\b(argentina|buenos aires)\b/i,
  colombia: /\b(colombia|bogotá|bogota|medellín|medellin)\b/i,
  singapore: /\b(singapore|sg)\b/i,
  japan: /\b(japan|tokyo|osaka)\b/i,
  australia: /\b(australia|sydney|melbourne)\b/i,
  korea: /\b(korea|seoul)\b/i,
  uae: /\b(uae|dubai|abu dhabi|united arab emirates)\b/i,
}

/** Case-sensitive short codes that are too ambiguous lowercase ("us", "ca"). */
const CASE_SENSITIVE_MARKERS: Array<[Country, RegExp]> = [
  ['us', /\b(US|U\.S\.|USA)\b|,\s?(CA|NY|WA|TX|MA|CO|OR|IL|GA|VA|FL|NC|NJ|PA|UT|DC)\b/],
  ['canada', /,\s?(ON|BC|AB|QC|NS)\b/],
]

const REGION_MEMBERS: Record<string, { re: RegExp; members: Country[] }> = {
  apac: {
    re: /\b(apac|asia|asia[\s-]pacific|south asia)\b/i,
    members: ['india', 'singapore', 'japan', 'australia', 'korea'],
  },
  emea: {
    re: /\b(emea)\b/i,
    members: [
      'uk',
      'ireland',
      'germany',
      'france',
      'netherlands',
      'spain',
      'portugal',
      'poland',
      'switzerland',
      'sweden',
      'israel',
      'uae',
    ],
  },
  europe: {
    re: /\b(europe|european|eu)\b/i,
    members: [
      'uk',
      'ireland',
      'germany',
      'france',
      'netherlands',
      'spain',
      'portugal',
      'poland',
      'switzerland',
      'sweden',
    ],
  },
  americas: {
    re: /\b(americas|north america|latam|latin america|south america)\b/i,
    members: ['us', 'canada', 'brazil', 'mexico', 'argentina', 'colombia'],
  },
}

const REMOTE_RE = /\b(remote|anywhere|worldwide|global|distributed|work from home|wfh)\b/i
const GLOBAL_RE =
  /\b(anywhere|worldwide|global(?:ly)?|any location|all locations|fully distributed)\b/i
/** "must be based in the US", "US-based", "authorized to work in the United States"… */
const RESTRICTION_RE =
  /\b(?:based|located|reside|residing|live|living|authori[sz]ed to work|eligible to work)\s+(?:in|within)\s+(?:the\s+)?(?:US|U\.S\.|USA|United States|Canada|North America|Europe|EU|UK|United Kingdom|EMEA|Americas)\b|\b(?:US|U\.S\.)[\s-](?:based|only)\b|\bonly (?:open|available) to (?:candidates|residents) in\b/i

export function detectCountries(text: string): Set<Country> {
  const found = new Set<Country>()
  if (!text) return found
  for (const [country, re] of Object.entries(COUNTRY_MARKERS)) if (re.test(text)) found.add(country)
  for (const [country, re] of CASE_SENSITIVE_MARKERS) if (re.test(text)) found.add(country)
  return found
}

function regionsFor(text: string): Array<{ name: string; members: Country[] }> {
  return Object.entries(REGION_MEMBERS)
    .filter(([, r]) => r.re.test(text))
    .map(([name, r]) => ({ name, members: r.members }))
}

/** Candidate's country from their free-text profile location ("Hyderabad"). */
export function detectCandidateCountry(location: string | null | undefined): Country | null {
  const countries = detectCountries(location ?? '')
  return countries.size === 1 ? Array.from(countries)[0]! : null
}

export function classifyEligibility(input: {
  candidateLocation: string | null | undefined
  jobLocation: string | null | undefined
  jobLocationType: string | null | undefined
  jobDescription?: string | null
}): EligibilityResult {
  const candidate = detectCandidateCountry(input.candidateLocation)
  const make = (kind: Eligibility, description: string): EligibilityResult => ({
    kind,
    factor: ELIGIBILITY_FACTOR[kind],
    description,
  })

  if (!candidate) {
    return make(
      'no_candidate_location',
      'Set your location in your profile to filter by eligibility.',
    )
  }

  const loc = input.jobLocation ?? ''
  const countries = detectCountries(loc)
  const regions = regionsFor(loc)
  const isRemote = (input.jobLocationType ?? '').toLowerCase() === 'remote' || REMOTE_RE.test(loc)
  const where = loc || 'unspecified location'

  if (countries.has(candidate)) return make('in_country', `Open in your country (${where}).`)

  if (isRemote) {
    if (GLOBAL_RE.test(loc) && countries.size === 0) {
      return make('remote_global', 'Remote and open worldwide.')
    }
    if (regions.some((r) => r.members.includes(candidate))) {
      return make('remote_region', `Remote within a region that includes your country (${where}).`)
    }
    if (countries.size > 0 || regions.length > 0) {
      return make('remote_restricted', `Remote only for other countries (${where}).`)
    }
    if (input.jobDescription && RESTRICTION_RE.test(input.jobDescription)) {
      return make(
        'remote_restricted',
        'Remote, but the description restricts where you can be based.',
      )
    }
    return make(
      'remote_unspecified',
      "Remote; the posting doesn't say which countries are eligible.",
    )
  }

  if (countries.size > 0 || regions.length > 0) {
    return make('other_country', `On-site/hybrid outside your country (${where}).`)
  }
  return make('unknown', `Can't tell where this role is based (${where}).`)
}
