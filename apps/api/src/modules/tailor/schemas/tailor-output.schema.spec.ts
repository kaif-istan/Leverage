import { tailorOutputSchema, TAILOR_JSON_SCHEMA } from './tailor-output.schema'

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

  it('exposes a matching JSON schema', () => {
    expect(TAILOR_JSON_SCHEMA.required).toEqual([
      'summary',
      'bullets',
      'coverLetterParagraphs',
      'keywordsUsed',
    ])
  })
})
