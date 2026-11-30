import { extractNumbers } from '../utils/tailor-guard'

/**
 * Decides whether a tailored resume is worth sending. Deterministic on purpose:
 * LLMs grading LLM output prefer their own writing and are unreliable with
 * numeric scores, so every check here is a rule that can be explained.
 *
 *  1. Parse: the compiled PDF reads back the way an ATS would see it.
 *  2. Match: weighted coverage of the job's requirements (Jobscan-style),
 *     compared with the untouched resume.
 *  3. Honesty: no numbers or missing skills that the original doesn't have,
 *     in the resume or the cover letter.
 *  4. Slop: no buzzword padding, keyword stuffing or vague rewrites.
 */

export type Mentions = (text: string, skill: string) => boolean

export interface JudgeJob {
  title: string
  requiredSkills: string[]
  preferredSkills: string[]
  technologies: string[]
}

export interface JudgeInput {
  job: JudgeJob
  /** PDF text of the resume as the user wrote it */
  baseText: string
  /** PDF text of the tailored resume */
  tailoredText: string
  pages: number
  /** Plain text the tailored PDF must contain (summary + bullets) */
  expectedText: string
  /** Strings an ATS must be able to read, e.g. email and phone */
  contact: string[]
  /** Required skills the candidate doesn't have */
  missingSkills: string[]
  /** Text the model wrote (rewritten summary and bullets) */
  rewrittenBullets: string[]
  rewrittenSummary: string | null
  /** The generated cover letter, held to the same honesty rules */
  coverLetterText: string
  /** Sentences cut for crediting the wrong employer */
  coverIssues: string[]
  /** Sentences cut for mentioning skills the candidate lacks */
  coverNotes?: string[]
  /** Skills the candidate has, used to spot vague bullets */
  knownSkills: string[]
  mentions: Mentions
  maxPages?: number
}

export type CheckStatus = 'pass' | 'warn' | 'fail'

export interface JudgeCheck {
  id: 'pages' | 'parse' | 'contact' | 'headings' | 'match' | 'honesty' | 'cover' | 'slop'
  label: string
  status: CheckStatus
  detail: string
}

export interface MatchScores {
  base: number
  tailored: number
  /** Best honest score: every skill the candidate has shown in a bullet */
  achievable: number
}

export interface Verdict {
  ready: boolean
  score: MatchScores
  checks: JudgeCheck[]
  /** Job skills the candidate has that the tailored bullets still don't show */
  underusedKeywords: string[]
  /** Rewritten bullets that read as filler */
  flaggedBullets: string[]
}

export const TARGET_SCORE = 75
export const MIN_GAIN = 3
/** Within this many points of the best honest score there is nothing left to gain */
export const NEAR_CEILING = 2
const PARSE_RECALL_PASS = 0.97
const PARSE_RECALL_WARN = 0.9
const STUFFING_MIN = 5
const STUFFING_GAIN = 3
const MAX_BULLET_WORDS = 45
const COVER_TITLE_MIN = 0.75

/** Words that make a resume read as machine-written (Simplify, recruiter surveys). */
export const AI_WORDS = [
  'spearheaded',
  'leveraged',
  'leveraging',
  'orchestrated',
  'honed',
  'utilized',
  'utilizing',
  'synergy',
  'synergies',
  'delved',
  'fostered',
  'showcased',
  'seamless',
  'seamlessly',
  'cutting-edge',
  'dynamic',
  'results-driven',
  'passionate',
  'innovative',
  'transformative',
  'revolutionized',
  'pivotal',
  'meticulous',
  'meticulously',
  'adept',
  'robust',
  'tapestry',
  'myriad',
  'plethora',
]

const TITLE_NOISE = new Set([
  'senior',
  'sr',
  'junior',
  'jr',
  'lead',
  'staff',
  'principal',
  'i',
  'ii',
  'iii',
  'iv',
  'of',
  'and',
  'the',
  'for',
  'with',
])

const words = (s: string) => s.toLowerCase().match(/[a-z][a-z0-9+#.-]*/g) ?? []

/** PDF text with line-break hyphenation undone. */
export function normalizePdfText(text: string): string {
  return text.replace(/-\n(?=[a-z])/g, '').replace(/\r/g, '')
}

/** Splits resume text into the skills list and everything else (summary, bullets). */
export function splitSections(text: string): { body: string; skills: string } {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => /^\s*(technical\s+)?skills\b/i.test(l))
  if (start < 0) return { body: text, skills: '' }
  let end = lines.findIndex((l, i) => i > start && /^\s*education\b/i.test(l))
  if (end < 0) end = lines.length
  return {
    body: [...lines.slice(0, start), ...lines.slice(end)].join('\n'),
    skills: lines.slice(start, end).join('\n'),
  }
}

interface Requirement {
  skill: string
  weight: number
}

export function requirements(job: JudgeJob): Requirement[] {
  const seen = new Set<string>()
  const out: Requirement[] = []
  const add = (list: string[], weight: number) => {
    for (const skill of list) {
      const key = skill.toLowerCase()
      if (!skill.trim() || seen.has(key)) continue
      seen.add(key)
      out.push({ skill, weight })
    }
  }
  add(job.requiredSkills, 3)
  add(job.preferredSkills, 1)
  add(job.technologies, 1)
  return out
}

/** Share of the job title's core words that appear in the resume (0–1). */
export function titleCredit(title: string, text: string): number {
  const core = words(title).filter((w) => !TITLE_NOISE.has(w) && !/^\d+$/.test(w))
  if (!core.length) return 1
  const have = new Set(words(text))
  return core.filter((w) => have.has(w)).length / core.length
}

/** A skill shown in a bullet counts fully; one only in the skills list counts 0.75. */
export function skillCredit(text: string, skill: string, mentions: Mentions): number {
  const { body, skills } = splitSections(text)
  if (mentions(body, skill)) return 1
  return mentions(skills, skill) ? 0.75 : 0
}

const TITLE_WEIGHT = 3

function weighted(reqs: Requirement[], credit: (skill: string) => number, title: number) {
  const total = reqs.reduce((n, r) => n + r.weight, TITLE_WEIGHT)
  const got = reqs.reduce((n, r) => n + r.weight * credit(r.skill), TITLE_WEIGHT * title)
  return Math.round((100 * got) / total)
}

export function matchScores(
  input: Pick<JudgeInput, 'job' | 'baseText' | 'tailoredText' | 'mentions'>,
): MatchScores {
  const reqs = requirements(input.job)
  const { mentions, baseText, tailoredText } = input
  const baseTitle = titleCredit(input.job.title, baseText)
  const tailoredTitle = titleCredit(input.job.title, tailoredText)
  const has = (s: string) => mentions(baseText, s) || mentions(tailoredText, s)
  return {
    base: weighted(reqs, (s) => skillCredit(baseText, s, mentions), baseTitle),
    tailored: weighted(reqs, (s) => skillCredit(tailoredText, s, mentions), tailoredTitle),
    achievable: weighted(reqs, (s) => (has(s) ? 1 : 0), Math.max(baseTitle, tailoredTitle)),
  }
}

const count = (text: string, skill: string, mentions: Mentions) =>
  text.split('\n').filter((line) => mentions(line, skill)).length

export function judgeResume(input: JudgeInput): Verdict {
  const checks: JudgeCheck[] = []
  const tailoredText = normalizePdfText(input.tailoredText)
  const baseText = normalizePdfText(input.baseText)
  const { mentions } = input
  const maxPages = input.maxPages ?? 1

  // 1. Parse
  checks.push(
    input.pages <= maxPages
      ? { id: 'pages', label: 'Length', status: 'pass', detail: `${input.pages} page` }
      : {
          id: 'pages',
          label: 'Length',
          status: 'fail',
          detail: `Runs to ${input.pages} pages; keep it to ${maxPages}.`,
        },
  )

  const expected = words(input.expectedText).filter((w) => w.length >= 4)
  const present = new Set(words(tailoredText))
  const recall = expected.length
    ? expected.filter((w) => present.has(w)).length / expected.length
    : 1
  const pct = Math.round(recall * 100)
  checks.push({
    id: 'parse',
    label: 'ATS readability',
    status: recall >= PARSE_RECALL_PASS ? 'pass' : recall >= PARSE_RECALL_WARN ? 'warn' : 'fail',
    detail: `${pct}% of your text reads back cleanly from the PDF`,
  })

  const flat = tailoredText.replace(/\s+/g, '')
  const lostContact = input.contact.filter((c) => !flat.includes(c.replace(/\s+/g, '')))
  checks.push(
    lostContact.length
      ? {
          id: 'contact',
          label: 'Contact details',
          status: 'fail',
          detail: `Not readable from the PDF: ${lostContact.join(', ')}`,
        }
      : {
          id: 'contact',
          label: 'Contact details',
          status: 'pass',
          detail: 'Email and phone are readable',
        },
  )

  const headingMissing = ['experience', 'education', 'skills'].filter(
    (h) => !new RegExp(`^\\s*(technical\\s+)?${h}\\b`, 'im').test(tailoredText),
  )
  checks.push(
    headingMissing.length
      ? {
          id: 'headings',
          label: 'Section headings',
          status: 'warn',
          detail: `No standard heading for: ${headingMissing.join(', ')}`,
        }
      : {
          id: 'headings',
          label: 'Section headings',
          status: 'pass',
          detail: 'Standard headings found',
        },
  )

  // 2. Match
  const score = matchScores({ job: input.job, baseText, tailoredText, mentions })
  const neededGain = Math.min(MIN_GAIN, Math.max(0, score.achievable - score.base))
  const improved =
    score.tailored >= score.base + neededGain ||
    score.tailored >= TARGET_SCORE ||
    score.tailored >= score.achievable - NEAR_CEILING
  checks.push({
    id: 'match',
    label: 'Job match',
    status: score.tailored < score.base ? 'fail' : improved ? 'pass' : 'warn',
    detail: `${score.base} → ${score.tailored} (best honest score ${score.achievable})`,
  })

  // 3. Honesty
  const baseNumbers = extractNumbers(baseText)
  const newNumbers = [...extractNumbers(tailoredText)].filter((n) => !baseNumbers.has(n))
  const claimed = input.missingSkills.filter(
    (s) => mentions(tailoredText, s) && !mentions(baseText, s),
  )
  const honesty: string[] = []
  if (newNumbers.length) honesty.push(`numbers not in your resume: ${newNumbers.join(', ')}`)
  if (claimed.length) honesty.push(`claims skills you don't have: ${claimed.join(', ')}`)
  const coverClaims = input.missingSkills.filter(
    (s) => mentions(input.coverLetterText, s) && !mentions(baseText, s),
  )
  if (coverClaims.length) {
    honesty.push(`cover letter claims skills you don't have: ${coverClaims.join(', ')}`)
  }
  checks.push(
    honesty.length
      ? { id: 'honesty', label: 'Honesty', status: 'fail', detail: capitalize(honesty.join('; ')) }
      : {
          id: 'honesty',
          label: 'Honesty',
          status: 'pass',
          detail: 'Nothing added that your resume lacks',
        },
  )

  // Cover letter: nothing cut out of it, and it names the role
  const cover = input.coverLetterText
  checks.push(
    input.coverIssues.length
      ? { id: 'cover', label: 'Cover letter', status: 'fail', detail: input.coverIssues.join(' ') }
      : input.coverNotes?.length
        ? { id: 'cover', label: 'Cover letter', status: 'warn', detail: input.coverNotes.join(' ') }
        : !cover.trim()
          ? {
              id: 'cover',
              label: 'Cover letter',
              status: 'warn',
              detail: 'No cover letter was written',
            }
          : titleCredit(input.job.title, cover) < COVER_TITLE_MIN
            ? {
                id: 'cover',
                label: 'Cover letter',
                status: 'warn',
                detail: `Doesn't clearly name the role "${input.job.title.trim()}"`,
              }
            : {
                id: 'cover',
                label: 'Cover letter',
                status: 'pass',
                detail: 'Names the role and claims only your own work',
              },
  )

  // 4. Slop
  const written = [input.rewrittenSummary ?? '', ...input.rewrittenBullets].join('\n')
  const baseWords = new Set(words(baseText))
  const buzz = [...new Set(words(written).filter((w) => AI_WORDS.includes(w) && !baseWords.has(w)))]
  const stuffed = requirements(input.job)
    .map((r) => ({
      skill: r.skill,
      tailored: count(tailoredText, r.skill, mentions),
      base: count(baseText, r.skill, mentions),
    }))
    .filter((r) => r.tailored >= STUFFING_MIN && r.tailored >= r.base + STUFFING_GAIN)
  const flaggedBullets = input.rewrittenBullets.filter(
    (b) =>
      words(b).length > MAX_BULLET_WORDS ||
      (!/\d/.test(b) && !input.knownSkills.some((s) => mentions(b, s))),
  )
  const openers = input.rewrittenBullets.map((b) => words(b)[0]).filter(Boolean)
  const repeated = [...new Set(openers.filter((w, i) => openers.indexOf(w) !== i))]

  const slop: string[] = []
  let slopStatus: CheckStatus = 'pass'
  if (stuffed.length) {
    slopStatus = 'fail'
    slop.push(`keyword stuffing (${stuffed.map((s) => `${s.skill} ×${s.tailored}`).join(', ')})`)
  }
  if (buzz.length >= 3) slopStatus = 'fail'
  if (buzz.length) slop.push(`buzzwords: ${buzz.join(', ')}`)
  if (/—/.test(written)) slop.push('em dashes')
  if (flaggedBullets.length) slop.push(`${flaggedBullets.length} vague or overlong bullet(s)`)
  if (repeated.length) slop.push(`bullets repeat openers: ${repeated.join(', ')}`)
  if (slop.length && slopStatus === 'pass') slopStatus = 'warn'
  checks.push({
    id: 'slop',
    label: 'Sounds human',
    status: slopStatus,
    detail: slop.length ? capitalize(slop.join('; ')) : 'No filler or keyword stuffing',
  })

  const { body } = splitSections(tailoredText)
  const underusedKeywords = requirements(input.job)
    .map((r) => r.skill)
    .filter((s) => (mentions(baseText, s) || mentions(tailoredText, s)) && !mentions(body, s))

  return {
    ready: !checks.some((c) => c.status === 'fail') && improved && score.tailored >= score.base,
    score,
    checks,
    underusedKeywords,
    flaggedBullets,
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Ranks two attempts: ready beats not ready, then the higher tailored score wins. */
export function better(a: Verdict, b: Verdict): boolean {
  if (a.ready !== b.ready) return a.ready
  return a.score.tailored >= b.score.tailored
}
