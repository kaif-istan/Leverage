/**
 * How realistic a role is for the candidate's experience level.
 *
 * Primary signal: years of experience stated in the description ("5+ years",
 * "3-5 years of professional experience"). Fallback: the level in the title,
 * including numbered ladders ("Software Engineer 3", "Engineer III", "L4").
 */

export interface ExperienceFit {
  /** Multiplier applied to the Opportunity Score */
  factor: number
  /** Minimum years the role appears to want (null if unknown) */
  requiredYears: number | null
  source: 'description' | 'title' | 'unknown'
  description: string
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
}
const NUM = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen)`

/** "5+ years", "3-5 years", "3 to 5 yrs", "at least 4 years", "minimum of 6 years", "5 or more years" */
const YEARS_RE = new RegExp(
  String.raw`(?:at least|minimum(?: of)?|min\.?|over)?\s*${NUM}\s*(?:\+|plus)?\s*(?:(?:-|–|—|to)\s*${NUM}\s*\+?)?\s*(?:or more\s*)?(?:years?|yrs?)\b`,
  'gi',
)
/** The sentence must be about experience, not company age or customers. */
const EXPERIENCE_CONTEXT_RE =
  /\b(experience|experienced|industry|professional|background|track record|working (?:as|in|with|on)|building|developing|shipping|engineering)\b/i
const NOT_REQUIREMENT_RE =
  /\b(founded|in business|years old|years ago|for over \d+ years|anniversary|vesting|warranty|years of (?:growth|history)|customers? for)\b/i
const PREFERRED_RE = /\b(preferred|nice[\s-]to[\s-]have|bonus|a plus|ideally|desired)\b/i

function toNumber(s: string | undefined): number | null {
  if (!s) return null
  // NUM only captures digits or listed number words, so this is always a number
  return WORD_NUMBERS[s.toLowerCase()] ?? parseInt(s, 10)
}

/**
 * Minimum years the description asks for. When several requirements appear
 * ("5+ years of engineering… 2+ years with React") the largest lower bound is
 * the real bar. Preferred-only mentions are ignored.
 */
export function extractRequiredYears(
  description: string | null | undefined,
): { min: number; max: number | null } | null {
  if (!description) return null
  let best: { min: number; max: number | null } | null = null
  const sentences = description.split(/(?<=[.!?;•\n])\s+|\n+/)
  for (const sentence of sentences) {
    if (!EXPERIENCE_CONTEXT_RE.test(sentence) || NOT_REQUIREMENT_RE.test(sentence)) continue
    if (PREFERRED_RE.test(sentence)) continue
    YEARS_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = YEARS_RE.exec(sentence)) !== null) {
      const min = toNumber(m[1])
      const max = toNumber(m[2])
      if (min === null || min > 15) continue
      if (!best || min > best.min) best = { min, max: max !== null && max >= min ? max : null }
    }
  }
  return best
}

/** Typical minimum years implied by a job title's level. */
export function yearsFromTitle(title: string | null | undefined): number | null {
  const t = title ?? ''
  if (
    /\b(intern|internship|apprentice|new grad|graduate|entry[\s-]level|junior|jr\.?|associate)\b/i.test(
      t,
    )
  )
    return 0
  if (/\b(principal|distinguished|fellow|director|head of|vp)\b/i.test(t)) return 10
  if (/\b(staff|lead|architect|manager)\b/i.test(t)) return 8
  if (/\b(senior|sr\.?)\b/i.test(t)) return 5

  // Numbered ladders: "Engineer 3", "Engineer III", "SDE II", "SWE 2"
  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5 }
  const ladder =
    /\b(?:engineer|developer|sde|swe|scientist|programmer)\s*(?:,\s*)?(?:level\s*)?(I{1,3}|IV|V|[1-5])\b/i.exec(
      t,
    ) ?? /\b(?:sde|swe)[\s-]?(I{1,3}|IV|[1-4])\b/i.exec(t)
  if (ladder) {
    const raw = ladder[1]!
    const level = roman[raw.toUpperCase()] ?? parseInt(raw, 10)
    // The regex only captures levels 1–5, all of which are mapped
    return ({ 1: 0, 2: 2, 3: 4, 4: 6, 5: 8 } as Record<number, number>)[level]!
  }

  // Company "L" levels (L3 ≈ entry/mid, L4 ≈ mid, L5 ≈ senior, L6+ ≈ staff)
  const lLevel = /\bL([2-8])\b/.exec(t)
  if (lLevel)
    return ({ 2: 0, 3: 1, 4: 3, 5: 5, 6: 8, 7: 10, 8: 12 } as Record<number, number>)[
      parseInt(lLevel[1]!, 10)
    ]!

  return null
}

/** Multiplier for how far the requirement is above the candidate's experience. */
export function factorForGap(gapYears: number): number {
  if (gapYears <= 0) return 1.0
  if (gapYears <= 1) return 0.85
  if (gapYears <= 2) return 0.6
  if (gapYears <= 3) return 0.4
  if (gapYears <= 5) return 0.25
  return 0.15
}

export function assessExperienceFit(input: {
  candidateYears: number | null | undefined
  jobTitle: string | null | undefined
  jobDescription: string | null | undefined
}): ExperienceFit {
  const yoe = input.candidateYears
  if (yoe === null || yoe === undefined) {
    return {
      factor: 1,
      requiredYears: null,
      source: 'unknown',
      description: 'Add your years of experience to filter by level.',
    }
  }

  const fromDescription = extractRequiredYears(input.jobDescription)
  const fromTitle = yearsFromTitle(input.jobTitle)
  const required = fromDescription?.min ?? fromTitle
  const source: ExperienceFit['source'] = fromDescription
    ? 'description'
    : fromTitle !== null
      ? 'title'
      : 'unknown'

  if (required === null) {
    return {
      factor: 1,
      requiredYears: null,
      source,
      description: "The posting doesn't state an experience level.",
    }
  }

  let factor = factorForGap(required - yoe)
  const max = fromDescription?.max ?? null
  // Clearly over-qualified (e.g. "0-1 years" for someone with 6): mild discount
  if (max !== null && yoe > max + 3) factor *= 0.8

  const asks =
    source === 'description' ? `Asks for ${required}+ years` : `Title suggests ~${required}+ years`
  const you = `you have ${Math.round(yoe * 10) / 10}`
  const verdict =
    factor >= 1
      ? 'within your range'
      : factor >= 0.8
        ? 'a slight stretch'
        : factor >= 0.5
          ? 'a stretch'
          : 'well above your level'
  return { factor, requiredYears: required, source, description: `${asks}; ${you} (${verdict}).` }
}
