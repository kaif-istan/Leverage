import type { TailorOutput } from '../schemas/tailor-output.schema'

/** A resume bullet the model may rewrite. */
export interface SourceBullet {
  id: string
  text: string
  /** "Title, Company" label for display */
  entry: string
}

export interface TailoredBullet extends SourceBullet {
  rewritten: string
}

export interface GuardInput {
  output: TailorOutput
  bullets: SourceBullet[]
  originalSummary: string | null
  /** Required skills the candidate doesn't have; the output must not claim them */
  missingSkills: string[]
  /** The original resume's text: rewrites may only use numbers found here */
  resumeText: string
  /** Resume + posting text: numbers the cover letter may use */
  allowedNumbersText: string
  /** Posting text + listed skills: keywords must actually come from the job */
  jobText: string
  /** Skills/tools named in `rewritten` that `original` neither names nor implies */
  introducedSkills?: (original: string, rewritten: string) => string[]
  /** Employers/projects with the names their bullets use, to catch work credited to the wrong place */
  employers?: Array<{ name: string; terms: string[] }>
}

export interface GuardResult {
  /** Accepted new summary, or null to keep the original */
  summary: string | null
  bullets: TailoredBullet[]
  coverParagraphs: string[]
  keywordsUsed: string[]
  warnings: string[]
  /** Sentences cut for crediting the wrong employer (the judge fails the letter) */
  coverIssues: string[]
  /** Sentences cut for mentioning skills the candidate lacks (honest afterwards; a warning) */
  coverNotes: string[]
  /** Suggested bullet rewrites refused for honesty */
  rejectedBullets: number
}

/** Lower-case, punctuation-insensitive form used to compare text. Keeps c++, c#, node.js, 40%. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9%+#.]+/g, ' ')
    .replace(/\.(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Every number in the text, "1,200" and "1200" treated alike. */
export function extractNumbers(s: string): Set<string> {
  return new Set((s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '')))
}

/** Whole-word, case-insensitive skill mention that also works for "C++" and ".NET". */
export function mentionsSkill(text: string, skill: string): boolean {
  const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`).test(text.toLowerCase())
}

const addsNumbers = (text: string, allowed: Set<string>) =>
  [...extractNumbers(text)].some((n) => !allowed.has(n))

/**
 * Names in a bullet (tools, products, acronyms): capitalized words after the
 * first, plus tokens like "Next.js", "C++", "RTK". A rewrite must keep them all.
 */
export function namedTerms(text: string): string[] {
  const tokens = text.match(/[A-Za-z][A-Za-z0-9.+#-]*[A-Za-z0-9+#]/g) ?? []
  return [
    ...new Set(tokens.slice(1).filter((t) => /^[A-Z]/.test(t) || /[A-Z].*[A-Z]|[.+#]/.test(t))),
  ]
}

/**
 * Names in a sentence that belong to a different employer than the one the
 * sentence credits ("At Techdome I built … WebSocket gateways" when the
 * WebSockets were at Propoint). Empty when the sentence names no single employer.
 */
export function misattributed(
  sentence: string,
  employers: Array<{ name: string; terms: string[] }>,
): string[] {
  const named = employers.filter((e) => mentionsSkill(sentence, e.name))
  if (named.length !== 1) return []
  const own = new Set(named[0]!.terms)
  const employerWords = new Set(employers.flatMap((e) => e.name.split(/\s+/)))
  const others = new Set(employers.filter((e) => e !== named[0]).flatMap((e) => e.terms))
  return namedTerms(`x ${sentence}`).filter(
    (t) => others.has(t) && !own.has(t) && !employerWords.has(t),
  )
}

const dropsNames = (original: string, rewritten: string) =>
  namedTerms(original).some((t) => !rewritten.includes(t))

/**
 * Words that change what the work was or the candidate's role in it. A rewrite
 * may keep them but never introduce them: "architected" must not become
 * "led" (inflation) or "built a prototype" (a production system recast to
 * mirror a posting).
 */
export const SCOPE_WORDS = [
  'prototype',
  'prototyped',
  'prototyping',
  'poc',
  'proof-of-concept',
  'mvp',
  'led',
  'lead',
  'leading',
  'managed',
  'manager',
  'managing',
  'mentored',
  'mentoring',
  'owned',
  'headed',
  'directed',
  'founded',
  'sole',
  'solely',
  'single-handedly',
  'independently',
  'team',
]

const lowerWords = (s: string) => s.toLowerCase().match(/[a-z][a-z-]*/g) ?? []

/** Scope words the rewrite adds, or a "co-" (shared work) it drops. */
export function changesScope(original: string, rewritten: string): boolean {
  const before = new Set(lowerWords(original))
  const after = lowerWords(rewritten)
  if (after.some((w) => SCOPE_WORDS.includes(w) && !before.has(w))) return true
  const shared = [...before].some((w) => w.startsWith('co-'))
  return shared && !after.some((w) => w.startsWith('co-'))
}

/**
 * Keeps only what the candidate can stand behind: a rewritten bullet must
 * target a real bullet, add no numbers, claim no missing skill, bring in no
 * tool its original doesn't mention, and keep every name the original has.
 * The summary falls back to the original when it breaks those rules. Cover
 * letter claims are judged later (see resume-judge); new numbers there warn.
 */
export function guardTailorOutput(input: GuardInput): GuardResult {
  const { output, missingSkills } = input
  const warnings: string[] = []
  const byId = new Map(input.bullets.map((b) => [b.id, b]))
  const introduced = input.introducedSkills ?? (() => [])
  const claims = (text: string, original: string) =>
    missingSkills.some((s) => mentionsSkill(text, s) && !mentionsSkill(original, s))

  const bullets: TailoredBullet[] = []
  let rejected = 0
  for (const b of output.bullets) {
    const source = byId.get(b.id)
    if (!source) {
      rejected++
      continue
    }
    // Duplicates and unchanged bullets aren't fabrication, just noise
    if (bullets.some((x) => x.id === b.id) || !b.rewritten) continue
    if (normalize(b.rewritten) === normalize(source.text)) continue
    if (
      addsNumbers(b.rewritten, extractNumbers(source.text)) ||
      claims(b.rewritten, source.text) ||
      introduced(source.text, b.rewritten).length > 0 ||
      dropsNames(source.text, b.rewritten) ||
      changesScope(source.text, b.rewritten)
    ) {
      rejected++
      continue
    }
    bullets.push({ ...source, rewritten: b.rewritten })
  }
  if (rejected) {
    warnings.push(
      `Kept ${rejected} bullet${rejected === 1 ? '' : 's'} as you wrote ${rejected === 1 ? 'it' : 'them'}: the rewrite added numbers or tools the original doesn't mention, or dropped some it does.`,
    )
  }

  let summary: string | null = null
  const original = input.originalSummary ?? ''
  if (
    input.originalSummary &&
    output.summary &&
    normalize(output.summary) !== normalize(original)
  ) {
    if (
      addsNumbers(output.summary, extractNumbers(input.resumeText)) ||
      claims(output.summary, original) ||
      introduced(input.resumeText, output.summary).length > 0
    ) {
      warnings.push(
        'Kept your original summary: the rewrite added numbers or skills not in your resume.',
      )
    } else {
      summary = output.summary
    }
  }

  // Sentences claiming a skill the candidate lacks are cut, not just flagged
  const removed = new Set<string>()
  let misplaced = 0
  const coverParagraphs = output.coverLetterParagraphs
    .map((para) =>
      // split at sentence ends only, so "Socket.io" and "Node.js" stay whole
      para
        .split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
        .filter((sentence) => {
          const hit = missingSkills.filter((s) => mentionsSkill(sentence, s))
          hit.forEach((s) => removed.add(s))
          const wrong = misattributed(sentence, input.employers ?? [])
          if (wrong.length) misplaced++
          return hit.length === 0 && wrong.length === 0
        })
        .join(' ')
        .trim(),
    )
    .filter((para) => para.length > 0)
  const coverIssues: string[] = []
  const coverNotes: string[] = []
  if (removed.size) {
    coverNotes.push(
      `Removed sentences claiming skills you don't have (${[...removed].join(', ')}).`,
    )
  }
  if (misplaced) {
    coverIssues.push(
      `Removed ${misplaced} sentence${misplaced === 1 ? '' : 's'} crediting work to the wrong employer.`,
    )
  }
  const letter = coverParagraphs.join('\n')
  if (!letter) {
    warnings.push("The model didn't write a cover letter. Try regenerating.")
  } else {
    const allowed = extractNumbers(input.allowedNumbersText)
    const newNumbers = [...extractNumbers(letter)].filter((n) => !allowed.has(n))
    if (newNumbers.length) {
      warnings.push(
        `The cover letter uses numbers that aren't in your resume or the posting (${newNumbers.join(', ')}). Check them before sending.`,
      )
    }
  }

  const missing = new Set(missingSkills.map((s) => s.toLowerCase()))
  const seen = new Set<string>()
  const keywordsUsed = output.keywordsUsed.filter((k) => {
    const key = k.toLowerCase()
    if (seen.has(key) || missing.has(key) || !mentionsSkill(input.jobText, k)) return false
    seen.add(key)
    return true
  })

  return {
    summary,
    bullets,
    coverParagraphs,
    keywordsUsed,
    warnings,
    coverIssues,
    coverNotes,
    rejectedBullets: rejected,
  }
}
