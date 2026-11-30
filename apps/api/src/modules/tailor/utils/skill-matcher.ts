import type { TaxonomyEntry } from '../../skills/taxonomy-normalizer.service'
import type { Mentions } from '../judge/resume-judge'

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whole-word match that also works for "C++", ".NET" and "Node.js". */
export function mentionsSpelling(
  text: string,
  spelling: string,
  opts: { caseSensitive?: boolean; notFollowedBy?: string | undefined } = {},
): boolean {
  const flags = opts.caseSensitive ? 'g' : 'gi'
  const re = new RegExp(`(^|[^A-Za-z0-9])(${escapeRe(spelling)})(?=$|[^A-Za-z0-9])`, flags)
  const guard = opts.notFollowedBy ? new RegExp(`^(?:${opts.notFollowedBy})`, 'i') : null
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const after = text.slice(m.index + m[0].length)
    if (!guard || !guard.test(after)) return true
  }
  return false
}

/**
 * Builds a skill matcher from the taxonomy, so "Postgres" counts for
 * "PostgreSQL" and "Go" only matches the language, not "go to market".
 */
export function buildMentions(
  entries: TaxonomyEntry[],
  normalizeOne: (raw: string) => string,
): Mentions {
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]))
  return (text, skill) => {
    const entry = byName.get(normalizeOne(skill).toLowerCase())
    if (!entry) return mentionsSpelling(text, skill)
    const sensitive = entry.caseSensitive ?? []
    const insensitive = [entry.name, ...(entry.aliases ?? [])].filter((s) => !sensitive.includes(s))
    const notFollowedBy = entry.notFollowedBy
    return (
      insensitive.some((s) => mentionsSpelling(text, s, { notFollowedBy })) ||
      sensitive.some((s) => mentionsSpelling(text, s, { caseSensitive: true, notFollowedBy }))
    )
  }
}
