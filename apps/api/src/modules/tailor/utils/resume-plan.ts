import type { ParsedResume } from '../../latex/jake-resume'
import { latexToText } from '../../latex/latex-text'
import { requirements, type JudgeJob, type Mentions } from '../judge/resume-judge'

/**
 * Deterministic layout decisions: which bullets come first, which skills lead,
 * and what to trim when the resume runs past one page. No model involved.
 */

export function relevance(text: string, job: JudgeJob, mentions: Mentions): number {
  return requirements(job).reduce((n, r) => n + (mentions(text, r.skill) ? r.weight : 0), 0)
}

/** Most job-relevant bullets first within each entry (stable for ties). */
export function orderBullets(
  parsed: ParsedResume,
  texts: Map<string, string>,
  job: JudgeJob,
  mentions: Mentions,
): Record<string, string[]> {
  const order: Record<string, string[]> = {}
  for (const entry of parsed.entries) {
    if (!entry.bullets.length) continue
    order[entry.id] = entry.bullets
      .map((b, i) => ({ id: b.id, i, score: relevance(texts.get(b.id) ?? b.text, job, mentions) }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .map((x) => x.id)
  }
  return order
}

/** Skills the job asks for move to the front of each line. */
export function orderSkills(
  parsed: ParsedResume,
  job: JudgeJob,
  mentions: Mentions,
): Record<number, string[]> {
  const out: Record<number, string[]> = {}
  parsed.skills.forEach((line, idx) => {
    const ranked = line.items
      .map((item, i) => ({ item, i, score: relevance(latexToText(item), job, mentions) }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .map((x) => x.item)
    out[idx] = ranked
  })
  return out
}

/**
 * The bullet to cut when the resume is too long: the least relevant one in an
 * entry that keeps at least one other bullet, preferring later entries
 * (projects before jobs) and later positions.
 */
export function pickBulletToDrop(
  parsed: ParsedResume,
  order: Record<string, string[]>,
  texts: Map<string, string>,
  job: JudgeJob,
  mentions: Mentions,
): { entryId: string; bulletId: string } | null {
  let best: { entryId: string; bulletId: string; score: number; rank: number } | null = null
  parsed.entries.forEach((entry, entryIndex) => {
    const ids = order[entry.id] ?? []
    if (ids.length < 2) return
    ids.forEach((id, pos) => {
      const score = relevance(texts.get(id)!, job, mentions)
      const rank = entryIndex * 100 + pos
      if (!best || score < best.score || (score === best.score && rank > best.rank)) {
        best = { entryId: entry.id, bulletId: id, score, rank }
      }
    })
  })
  if (!best) return null
  const { entryId, bulletId } = best
  return { entryId, bulletId }
}
