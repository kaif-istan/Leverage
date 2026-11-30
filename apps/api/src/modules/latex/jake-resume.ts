import { escapeLatex, latexToText, readArgs, readGroup } from './latex-text'

/**
 * Reads and edits resumes built on the "Jake's Resume" LaTeX template
 * (\resumeSubheading, \resumeProjectHeading, \resumeItem). Edits are surgical:
 * everything not explicitly changed stays byte-for-byte as the user wrote it.
 */

export interface ResumeBullet {
  /** Stable id used in prompts, e.g. "E2.B3" */
  id: string
  /** The full original \resumeItem{…} command */
  latex: string
  text: string
  start: number
  end: number
}

export interface ResumeEntry {
  id: string
  section: string
  title: string
  /** Company for jobs, tech stack line for projects */
  subtitle: string
  bullets: ResumeBullet[]
}

export interface SkillLine {
  category: string
  /** Items as written in LaTeX (reordered verbatim, never rewritten) */
  items: string[]
  start: number
  end: number
}

export interface ParsedResume {
  summary: { text: string; start: number; end: number } | null
  entries: ResumeEntry[]
  skills: SkillLine[]
}

export interface ResumeEdits {
  /** New summary (plain text) */
  summary?: string | undefined
  /** Rewritten bullets by id (plain text) */
  bullets?: Record<string, string>
  /** Bullet ids per entry, in the order to print; ids left out are removed */
  order?: Record<string, string[]>
  /** Reordered items per skill line index */
  skills?: Record<number, string[]>
}

const SUMMARY_RE =
  /\\section\{\s*(?:professional\s+)?(?:summary|profile|objective|about(?: me)?)\s*\}/i
const HEADING_RE = /\\(resumeSubheading|resumeProjectHeading)(?![A-Za-z])/g
const ITEM_RE = /\\resumeItem(?![A-Za-z])/g
const SECTION_RE = /\\section\{([^}]*)\}/g

export class ResumeTemplateError extends Error {}

export function parseJakeResume(src: string): ParsedResume {
  const bodyStart = src.indexOf('\\begin{document}')
  if (bodyStart < 0) throw new ResumeTemplateError('No \\begin{document} found')

  const sections: Array<{ name: string; start: number }> = []
  for (const m of src.matchAll(SECTION_RE)) {
    if (m.index! > bodyStart) sections.push({ name: m[1]!.trim(), start: m.index! })
  }
  const sectionAt = (i: number) => sections.filter((s) => s.start < i).pop()?.name ?? ''
  const nextSectionAfter = (i: number) =>
    sections.find((s) => s.start > i)?.start ?? src.indexOf('\\end{document}')

  const headings = [...src.matchAll(HEADING_RE)].filter((m) => m.index! > bodyStart)
  const entries: ResumeEntry[] = headings.map((m, n) => {
    const argCount = m[1] === 'resumeSubheading' ? 4 : 2
    const args = readArgs(src, m.index! + m[0].length, argCount)
    const id = `E${n + 1}`
    const limit = Math.min(headings[n + 1]?.index ?? Infinity, nextSectionAfter(m.index!))
    const bullets: ResumeBullet[] = []
    ITEM_RE.lastIndex = args[argCount - 1]!.end
    for (let im = ITEM_RE.exec(src); im && im.index < limit; im = ITEM_RE.exec(src)) {
      const [g] = readArgs(src, im.index + im[0].length, 1)
      bullets.push({
        id: `${id}.B${bullets.length + 1}`,
        latex: src.slice(im.index, g!.end),
        text: latexToText(g!.content),
        start: im.index,
        end: g!.end,
      })
      ITEM_RE.lastIndex = g!.end
    }
    return {
      id,
      section: sectionAt(m.index!),
      title: latexToText(args[0]!.content),
      subtitle: latexToText((argCount === 4 ? args[2]! : args[0]!).content),
      bullets,
    }
  })

  if (!entries.some((e) => e.bullets.length)) {
    throw new ResumeTemplateError('No \\resumeItem bullets found under any \\resumeSubheading')
  }

  return { summary: findSummary(src), entries, skills: findSkills(src, sections) }
}

function findSummary(src: string): ParsedResume['summary'] {
  const m = SUMMARY_RE.exec(src)
  if (!m) return null
  let i = m.index + m[0].length
  while (/\s/.test(src[i]!)) i++
  if (src.startsWith('\\small', i)) {
    let j = i + '\\small'.length
    while (/\s/.test(src[j]!)) j++
    if (src[j] === '{') {
      const g = readGroup(src, j)
      return { text: latexToText(g.content), start: g.start + 1, end: g.end - 1 }
    }
  }
  // Plain paragraph: runs until a blank line or the next command line
  const rest = src.slice(i)
  const stop = rest.search(/\n\s*\n|\n\s*\\(?:vspace|section)/)
  const end = i + (stop < 0 ? rest.length : stop)
  return { text: latexToText(src.slice(i, end)), start: i, end }
}

function findSkills(src: string, sections: Array<{ name: string; start: number }>): SkillLine[] {
  const idx = sections.findIndex((s) => /skill/i.test(s.name))
  if (idx < 0) return []
  const from = sections[idx]!.start
  const to = sections[idx + 1]?.start ?? src.length
  const lines: SkillLine[] = []
  const re = /\\textbf\{([^{}]*)\}\s*:\s*([^\n]*?)\s*(?:\\\\)?[ \t]*$/gm
  re.lastIndex = from
  for (let m = re.exec(src); m && m.index < to; m = re.exec(src)) {
    const itemsText = m[2]!
    const start = m.index + m[0].indexOf(itemsText, m[0].indexOf(':'))
    lines.push({
      category: latexToText(m[1]!),
      items: itemsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      start,
      end: start + itemsText.length,
    })
  }
  return lines
}

/** Every bullet keyed by id. */
export function bulletsById(parsed: ParsedResume): Map<string, ResumeBullet> {
  return new Map(parsed.entries.flatMap((e) => e.bullets.map((b) => [b.id, b] as const)))
}

export function applyResumeEdits(src: string, parsed: ParsedResume, edits: ResumeEdits): string {
  const replacements: Array<{ start: number; end: number; text: string }> = []

  if (edits.summary !== undefined && parsed.summary) {
    replacements.push({ ...parsed.summary, text: escapeLatex(edits.summary) })
  }

  const rewritten = edits.bullets ?? {}
  for (const entry of parsed.entries) {
    if (!entry.bullets.length) continue
    const byId = new Map(entry.bullets.map((b) => [b.id, b]))
    const order = (edits.order?.[entry.id] ?? entry.bullets.map((b) => b.id)).filter((id) =>
      byId.has(id),
    )
    const changed =
      order.length !== entry.bullets.length ||
      order.some((id, i) => id !== entry.bullets[i]!.id || rewritten[id] !== undefined)
    if (!changed) continue
    const first = entry.bullets[0]!
    const last = entry.bullets[entry.bullets.length - 1]!
    const separator =
      entry.bullets.length > 1 ? src.slice(first.end, entry.bullets[1]!.start) : '\n        '
    const text = order
      .map((id) =>
        rewritten[id] !== undefined
          ? `\\resumeItem{${escapeLatex(rewritten[id]!)}}`
          : byId.get(id)!.latex,
      )
      .join(separator)
    replacements.push({ start: first.start, end: last.end, text })
  }

  for (const [index, items] of Object.entries(edits.skills ?? {})) {
    const line = parsed.skills[Number(index)]
    if (line) replacements.push({ start: line.start, end: line.end, text: items.join(', ') })
  }

  let out = src
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, r.start) + r.text + out.slice(r.end)
  }
  return out
}
