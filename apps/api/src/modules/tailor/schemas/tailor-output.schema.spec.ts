import { normalizeTypography, tailorOutputSchema, TAILOR_JSON_SCHEMA } from './tailor-output.schema'

describe('tailorOutputSchema', () => {
  it('trims and fills defaults', () => {
    expect(
      tailorOutputSchema.parse({
        summary: '  Hi  ',
        bullets: [{ id: ' E1.B1 ', rewritten: null }],
        coverLetterParagraphs: [' One ', '', null],
        keywordsUsed: [' React '],
      }),
    ).toEqual({
      summary: 'Hi',
      bullets: [{ id: 'E1.B1', rewritten: '' }],
      coverLetterParagraphs: ['One'],
      keywordsUsed: ['React'],
    })
    expect(tailorOutputSchema.parse({})).toEqual({
      summary: '',
      bullets: [],
      coverLetterParagraphs: [],
      keywordsUsed: [],
    })
  })

  it('normalizes model typography in every text field', () => {
    expect(normalizeTypography(' Full\u2011stack\u00a0dev\ufeff ')).toBe('Full-stack dev')
    const parsed = tailorOutputSchema.parse({
      summary: 'Node\u2010based',
      bullets: [{ id: 'E1.B1', rewritten: 'Cut 40\u202f%' }],
      coverLetterParagraphs: ['Event\u2011driven'],
    })
    expect(parsed.summary).toBe('Node-based')
    expect(parsed.bullets[0]!.rewritten).toBe('Cut 40 %')
    expect(parsed.coverLetterParagraphs).toEqual(['Event-driven'])
  })

  it('exposes a matching JSON schema', () => {
    expect(TAILOR_JSON_SCHEMA.required).toEqual([
      'summary',
      'bullets',
      'coverLetterParagraphs',
      'keywordsUsed',
    ])
  })
})
