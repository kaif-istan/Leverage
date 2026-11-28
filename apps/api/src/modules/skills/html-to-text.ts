const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  bull: '•',
  middot: '·',
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, ent: string) => {
    if (ent.startsWith('#')) {
      const code =
        ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : match
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? match
  })
}

const BLOCK_TAGS =
  /<\/?(?:p|div|ul|ol|h[1-6]|section|article|header|footer|tr|td|th|table|blockquote|pre|hr)\b[^>]*>/gi

/**
 * Converts job-description HTML into plain text that keeps one line per
 * paragraph / list item / heading, so section structure ("Requirements",
 * "Nice to have") survives. Handles Greenhouse's entity-escaped HTML
 * ("&lt;p&gt;...") by decoding it first.
 */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return ''
  let s = html

  // Escaped markup with no real tags → decode once to get real tags.
  if (/&lt;\/?[a-z]/i.test(s) && !/<\/?[a-z][^>]*>/i.test(s)) s = decodeEntities(s)

  s = s
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(BLOCK_TAGS, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '') // inline tags (strong, em, a, span…)

  return decodeEntities(s)
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0 && line !== '•')
    .join('\n')
}
