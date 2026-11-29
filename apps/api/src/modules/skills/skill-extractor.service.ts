import { Injectable, OnModuleInit } from '@nestjs/common'
import { TaxonomyNormalizerService } from './taxonomy-normalizer.service'
import { htmlToText } from './html-to-text'

export interface ExtractedSkills {
  /** Skills from requirement/responsibility sections (or unlabeled text) */
  required: string[]
  /** Skills from "nice to have / bonus / preferred" sections or lines */
  preferred: string[]
  /** required ∪ preferred, minus practices like "Microservices" */
  technologies: string[]
}

type Section = 'required' | 'preferred' | 'ignore'

interface Matcher {
  canonical: string
  regexes: RegExp[]
}

const PREFERRED_RE =
  /\b(nice[\s-]to[\s-]haves?|bonus(?:\s+points)?|preferred|good[\s-]to[\s-]have|pluses|desired|extra\s+credit|stand\s+out|ideally|a\s+plus)\b/i
const IGNORE_RE =
  /\b(benefits|perks|compensation|salary|pay\s+range|equal\s+opportunit|eeo|about\s+us|about\s+the\s+company|who\s+we\s+are|why\s+join|what\s+we\s+offer|our\s+values|our\s+culture|how\s+to\s+apply|accommodation)/i
const REQUIRED_RE =
  /\b(requirements?|required|must[\s-]haves?|qualifications|you\s+(?:have|bring|need)|what\s+you|about\s+you|who\s+you\s+are|looking\s+for|responsibilities|the\s+role|tech(?:nology)?\s+stack|our\s+stack|skills|experience)\b/i
/** Inline signals inside a single line, e.g. "Kubernetes experience is a plus". */
const INLINE_PREFERRED_RE =
  /\b(nice[\s-]to[\s-]have|is\s+a\s+(?:big\s+)?plus|are\s+a\s+(?:big\s+)?plus|bonus|preferred|good[\s-]to[\s-]have|ideally)\b/i

/**
 * Finds taxonomy skills in a job description and splits them into required vs
 * preferred using section headings ("Requirements", "Nice to have") and inline
 * cues ("... is a plus"). Benefit / about-us / EEO sections are ignored.
 */
@Injectable()
export class SkillExtractorService implements OnModuleInit {
  private matchers: Matcher[] = []

  constructor(private readonly taxonomy: TaxonomyNormalizerService) {}

  onModuleInit() {
    this.taxonomy.onModuleInit()
    this.build()
  }

  /** Compiles one regex per spelling. Call again after taxonomy.load() in tests. */
  build() {
    this.matchers = this.taxonomy.entries().map((entry) => {
      const cs = new Set(entry.caseSensitive ?? [])
      const regexes: RegExp[] = []
      const nfb = entry.notFollowedBy
      // entries() always carries an aliases array; empty spellings would match everywhere
      for (const p of [entry.name, ...entry.aliases!]) {
        if (p && !cs.has(p)) regexes.push(compile(p, false, nfb))
      }
      for (const p of cs) regexes.push(compile(p, true, nfb))
      return { canonical: entry.name, regexes }
    })
  }

  extract(htmlOrText: string | null | undefined): ExtractedSkills {
    const text = /<[a-z/!]|&lt;[a-z/]/i.test(htmlOrText ?? '')
      ? htmlToText(htmlOrText)
      : (htmlOrText ?? '')

    const required = new Set<string>()
    const preferred = new Set<string>()
    let section: Section = 'required'

    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue

      const skills = this.matchLine(line)

      // A line that names skills is content, never a heading.
      const heading = skills.length === 0 ? classifyHeading(line) : null
      if (heading) {
        section = heading
        continue
      }
      if (skills.length === 0) continue

      // "Nice to have: Kubernetes, Terraform" — a label applying to this line only
      let lineSection = section
      const colon = line.indexOf(':')
      if (colon > 0 && colon <= 40) {
        const label = classifyLabel(line.slice(0, colon))
        if (label) lineSection = label
      }
      if (lineSection === 'ignore') continue
      if (lineSection === 'required' && INLINE_PREFERRED_RE.test(line)) lineSection = 'preferred'

      for (const skill of skills) {
        ;(lineSection === 'preferred' ? preferred : required).add(skill)
      }
    }

    for (const s of required) preferred.delete(s) // required wins
    const req = Array.from(required)
    const pref = Array.from(preferred)
    return {
      required: req,
      preferred: pref,
      technologies: [...req, ...pref].filter((s) => this.taxonomy.isTechnology(s)),
    }
  }

  /**
   * Finds skills in a line. Longer matches win over overlapping shorter ones,
   * so "React Native" doesn't also count as "React", "Spring Boot" not "Spring".
   */
  private matchLine(line: string): string[] {
    const hits: Array<{ canonical: string; start: number; end: number }> = []
    for (const m of this.matchers) {
      for (const re of m.regexes) {
        re.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = re.exec(line)) !== null) {
          hits.push({
            canonical: m.canonical,
            start: match.index,
            end: match.index + match[0].length,
          })
        }
      }
    }
    hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)

    const kept: typeof hits = []
    for (const h of hits) {
      if (kept.some((k) => h.start < k.end && h.end > k.start)) continue
      kept.push(h)
    }
    // Report in reading order
    kept.sort((a, b) => a.start - b.start)
    return Array.from(new Set(kept.map((k) => k.canonical)))
  }
}

function compile(pattern: string, caseSensitive: boolean, notFollowedBy?: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ +/g, '[\\s-]+')
  const tail = notFollowedBy ? `(?!${notFollowedBy})` : ''
  return new RegExp(
    `(?<![A-Za-z0-9+#])${escaped}(?![A-Za-z0-9+#])${tail}`,
    caseSensitive ? 'g' : 'gi',
  )
}

/** A standalone short line like "Nice to have:" or "## Requirements". */
function classifyHeading(line: string): Section | null {
  const cleaned = line
    .replace(/^[#*•\-–\d.)\s]+/, '')
    .replace(/[:\s]+$/, '')
    .trim()
  if (/^[•\-–*]/.test(line.trim())) return null // list items aren't headings
  if (!cleaned || cleaned.length > 70) return null
  // Headings are short, or explicitly end with a colon ("What you'll bring to the team:")
  const words = cleaned.split(/\s+/).length
  if (!line.trim().endsWith(':') && (words > 5 || /[.!?]$/.test(cleaned))) return null
  return classifyLabel(cleaned)
}

function classifyLabel(label: string): Section | null {
  if (PREFERRED_RE.test(label)) return 'preferred'
  if (IGNORE_RE.test(label)) return 'ignore'
  if (REQUIRED_RE.test(label)) return 'required'
  return null
}
