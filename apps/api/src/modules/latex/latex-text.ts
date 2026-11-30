/**
 * Small, dependency-free LaTeX helpers: escape plain text for LaTeX, turn
 * LaTeX back into plain text, and read balanced {…} groups.
 */

const SPECIALS: Record<string, string> = {
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}

const UNICODE: Array<[RegExp, string]> = [
  [/[‘’]/g, "'"],
  [/[“”]/g, '"'],
  [/—/g, '---'],
  [/–/g, '--'],
  [/…/g, '\\ldots{}'],
  [/→/g, '$\\rightarrow$'],
  [/≥/g, '$\\geq$'],
  [/≤/g, '$\\leq$'],
  [/×/g, '$\\times$'],
  [/•/g, '\\textbullet{}'],
  // Hyphens and spaces some models emit (non-breaking hyphen, narrow no-break space…)
  [/[\u2010\u2011\u2012\u2043]/g, '-'],
  [/[\u00a0\u2007\u2009\u200a\u202f]/g, ' '],
  [/[\u200b\u200c\u200d\ufeff]/g, ''],
]

/** Plain text → LaTeX that pdflatex renders as exactly that text. */
export function escapeLatex(text: string): string {
  let out = text.replace(/\\/g, '\u0000')
  out = out.replace(/[&%$#_{}~^]/g, (c) => SPECIALS[c]!)
  out = out.replace(/\u0000/g, '\\textbackslash{}')
  for (const [re, rep] of UNICODE) out = out.replace(re, rep)
  // pdflatex can't typeset emoji, CJK etc. without extra packages: drop them
  return out
    .replace(/[^\u0000-\u017f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** LaTeX → readable plain text (for prompts, matching and checks). */
export function latexToText(latex: string): string {
  let s = latex.replace(/(^|[^\\])%.*$/gm, '$1')
  // Layout commands whose arguments are not text
  s = s.replace(/\\(?:vspace|hspace)\*?\{[^{}]*\}/g, '')
  s = s.replace(/(^|[^\\])~/g, '$1 ')
  s = s.replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1')
  let prev: string
  do {
    prev = s
    s = s.replace(
      /\\(?:textbf|textit|emph|underline|small|large|Large|Huge|mbox)\{([^{}]*)\}/g,
      '$1',
    )
  } while (s !== prev)
  s = s
    .replace(/\$\|\$/g, '|')
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\ldots\{\}/g, '…')
    .replace(/\\\\/g, '\n')
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, '')
    .replace(/[{}]/g, '')
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

export interface Group {
  /** Text between the braces */
  content: string
  /** Index of the opening brace */
  start: number
  /** Index just past the closing brace */
  end: number
}

/** Reads the balanced {…} group that opens at `open`. */
export function readGroup(src: string, open: number): Group {
  if (src[open] !== '{') throw new Error(`Expected "{" at ${open}`)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) {
      return { content: src.slice(open + 1, i), start: open, end: i + 1 }
    }
  }
  throw new Error(`Unbalanced braces starting at ${open}`)
}

/** Reads `count` consecutive {…} arguments starting at `from`, skipping whitespace. */
export function readArgs(src: string, from: number, count: number): Group[] {
  const groups: Group[] = []
  let i = from
  for (let n = 0; n < count; n++) {
    while (/\s/.test(src[i] ?? '')) i++
    const g = readGroup(src, i)
    groups.push(g)
    i = g.end
  }
  return groups
}
