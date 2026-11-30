import { z } from 'zod'

/**
 * Plain ASCII hyphens and spaces in place of the Unicode look-alikes some
 * models emit ("NestJS‑driven" with U+2011), so keyword matching, honesty
 * checks and the PDF all see the same text.
 */
export function normalizeTypography(s: string): string {
  return s
    .replace(/[\u2010\u2011\u2012\u2043]/g, '-')
    .replace(/[\u00a0\u2007\u2009\u200a\u202f]/g, ' ')
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .trim()
}

const text = z
  .string()
  .nullish()
  .transform((v) => normalizeTypography(v ?? ''))

const textList = z
  .array(z.string().nullish())
  .nullish()
  .transform((v) => (v ?? []).map((s) => normalizeTypography(s ?? '')).filter((s) => s.length > 0))

/** What the model returns for "tailor for this job". Lenient on input, normalized on output. */
export const tailorOutputSchema = z.object({
  summary: text,
  bullets: z
    .array(z.object({ id: text, rewritten: text }))
    .nullish()
    .transform((v) => v ?? []),
  coverLetterParagraphs: textList,
  keywordsUsed: textList,
})

export type TailorOutput = z.infer<typeof tailorOutputSchema>

/** Same shape as JSON schema, which constrains Ollama's decoding. */
export const TAILOR_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    bullets: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, rewritten: { type: 'string' } },
        required: ['id', 'rewritten'],
      },
    },
    coverLetterParagraphs: { type: 'array', items: { type: 'string' } },
    keywordsUsed: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'bullets', 'coverLetterParagraphs', 'keywordsUsed'],
}
