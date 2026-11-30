import { z } from 'zod'

const text = z
  .string()
  .nullish()
  .transform((v) => v?.trim() ?? '')

const textList = z
  .array(z.string().nullish())
  .nullish()
  .transform((v) => (v ?? []).map((s) => (s ?? '').trim()).filter((s) => s.length > 0))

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
