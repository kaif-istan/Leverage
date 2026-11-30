import { defaultCoverTemplate, LetterTemplateError, parseLetter, renderLetter } from './letter'
import { COVER_TEX } from './__fixtures__/templates'

describe('letter templates', () => {
  it('parses the recipient and body', () => {
    const p = parseLetter(COVER_TEX)
    expect(COVER_TEX.slice(p.recipient.start, p.recipient.end)).toBe('Hiring Team \\\\ OldCo')
    expect(p.body.text).toBe('I am excited to apply to OldCo.\nI build reliable systems.')
  })

  it('fills in a new recipient and escaped paragraphs', () => {
    const out = renderLetter(COVER_TEX, parseLetter(COVER_TEX), {
      recipientLines: ['Hiring Team', 'R&D Co'],
      paragraphs: ['First 100%.', 'Second.'],
    })
    expect(out).toContain('\\begin{letter}{Hiring Team \\\\ R\\&D Co}')
    expect(out).toContain(
      '\\opening{Dear Hiring Team,}\n\nFirst 100\\%.\n\nSecond.\n\n\\closing{Sincerely,}',
    )
    expect(out).not.toContain('OldCo')
  })

  it('rejects templates without the letter structure', () => {
    expect(() => parseLetter('\\documentclass{article}')).toThrow(LetterTemplateError)
    expect(() => parseLetter('\\begin{letter}{x}\\closing{a}\\opening{b}')).toThrow(
      LetterTemplateError,
    )
  })

  it('builds a default template from contact details', () => {
    const t = defaultCoverTemplate({
      name: 'Jane Doe',
      email: 'jane@example.com',
      phone: '+1 555',
      githubUrl: 'https://github.com/jane',
      linkedinUrl: 'https://www.linkedin.com/in/jane',
    })
    expect(t).toContain('Phone: +1 555')
    expect(t).toContain('Email: \\href{mailto:jane@example.com}{jane@example.com}')
    expect(t).toContain('GitHub: \\href{https://github.com/jane}{github.com/jane}')
    expect(t).toContain('LinkedIn: \\href{https://www.linkedin.com/in/jane}{linkedin.com/in/jane}')
    expect(() => parseLetter(t)).not.toThrow()

    const bare = defaultCoverTemplate({ name: '' })
    expect(bare).toContain('Candidate')
    expect(bare).not.toMatch(/Phone|Email|GitHub|LinkedIn/)
  })
})
