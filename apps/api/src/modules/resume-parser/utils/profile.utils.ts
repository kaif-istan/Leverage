import type { WorkHistoryItem } from '../schemas/parsed-resume.schema'

const MONTH_RE = /^(\d{4})-(\d{1,2})$/
const YEAR_RE = /^(\d{4})$/

/** Converts "YYYY-MM" or "YYYY" into a month index (year * 12 + month). */
function toMonthIndex(value: string | null): number | null {
  if (!value) return null
  const m = MONTH_RE.exec(value.trim())
  if (m) {
    const month = Math.min(12, Math.max(1, parseInt(m[2]!, 10)))
    return parseInt(m[1]!, 10) * 12 + (month - 1)
  }
  const y = YEAR_RE.exec(value.trim())
  if (y) return parseInt(y[1]!, 10) * 12
  return null
}

/**
 * Computes total years of experience from work history by merging overlapping
 * date ranges (so two concurrent jobs aren't double-counted).
 * Returns null when no usable dates exist.
 */
export function computeYearsOfExperience(
  workHistory: WorkHistoryItem[],
  now: Date = new Date(),
): number | null {
  const nowIndex = now.getFullYear() * 12 + now.getMonth()
  const ranges: Array<[number, number]> = []

  for (const item of workHistory) {
    const start = toMonthIndex(item.startDate)
    if (start === null) continue
    const end = item.isCurrent || !item.endDate ? nowIndex : toMonthIndex(item.endDate)
    if (end === null || end < start) continue
    // +1 so a role from Jan to Jan counts as one month
    ranges.push([start, Math.min(end, nowIndex) + 1])
  }

  if (ranges.length === 0) return null

  ranges.sort((a, b) => a[0] - b[0])
  let total = 0
  let [curStart, curEnd] = ranges[0]!
  for (const [s, e] of ranges.slice(1)) {
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e)
    } else {
      total += curEnd - curStart
      curStart = s
      curEnd = e
    }
  }
  total += curEnd - curStart

  return Math.round((total / 12) * 10) / 10
}

/**
 * Builds the text that gets embedded for the candidate profile. Shaped like a
 * job description so cosine similarity against job embeddings is meaningful.
 */
export function buildProfileEmbeddingText(profile: {
  targetRoles: string[]
  summary: string | null
  skills: string[]
  technologies: string[]
  workHistory: WorkHistoryItem[]
}): string {
  const lines: string[] = []
  if (profile.targetRoles.length) lines.push(`Title: ${profile.targetRoles.join(', ')}`)
  if (profile.summary) lines.push(`Summary: ${profile.summary}`)
  const allSkills = Array.from(new Set([...profile.skills, ...profile.technologies]))
  if (allSkills.length) lines.push(`Skills: ${allSkills.join(', ')}`)
  if (profile.workHistory.length) {
    lines.push('Experience:')
    for (const job of profile.workHistory) {
      lines.push(`- ${job.title} at ${job.company}`)
      for (const h of job.highlights.slice(0, 6)) lines.push(`  • ${h}`)
    }
  }
  return lines.join('\n').slice(0, 8000)
}
