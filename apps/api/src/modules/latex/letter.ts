import { escapeLatex, latexToText, readGroup } from './latex-text'

/** Reads and fills cover letters written with LaTeX's letter class. */

export interface ParsedLetter {
  recipient: { start: number; end: number }
  body: { start: number; end: number; text: string }
}

export class LetterTemplateError extends Error {}

export function parseLetter(src: string): ParsedLetter {
  const begin = src.indexOf('\\begin{letter}')
  const opening = src.indexOf('\\opening')
  const closing = src.indexOf('\\closing')
  if (begin < 0 || opening < 0 || closing < 0 || closing < opening) {
    throw new LetterTemplateError(
      'Cover letter template must use the letter class with \\begin{letter}, \\opening and \\closing',
    )
  }
  const recipient = readGroup(src, src.indexOf('{', begin + '\\begin{letter}'.length))
  const open = readGroup(src, src.indexOf('{', opening))
  return {
    recipient: { start: recipient.start + 1, end: recipient.end - 1 },
    body: { start: open.end, end: closing, text: latexToText(src.slice(open.end, closing)) },
  }
}

export function renderLetter(
  src: string,
  parsed: ParsedLetter,
  content: { recipientLines: string[]; paragraphs: string[] },
): string {
  const body = `\n\n${content.paragraphs.map(escapeLatex).join('\n\n')}\n\n`
  const recipient = content.recipientLines.map(escapeLatex).join(' \\\\ ')
  return (
    src.slice(0, parsed.recipient.start) +
    recipient +
    src.slice(parsed.recipient.end, parsed.body.start) +
    body +
    src.slice(parsed.body.end)
  )
}

export interface Contact {
  name: string
  email?: string | null
  phone?: string | null
  linkedinUrl?: string | null
  githubUrl?: string | null
}

/** Used when the user hasn't saved a cover letter template of their own. */
export function defaultCoverTemplate(contact: Contact): string {
  const link = (label: string, url: string | null | undefined) => {
    if (!url) return null
    const shown = url.replace(/^https?:\/\/(www\.)?/, '')
    return `${label}: \\href{${url.replace(/[%#\\{}]/g, '')}}{${escapeLatex(shown)}}`
  }
  const lines = [
    escapeLatex(contact.name || 'Candidate'),
    contact.phone ? `Phone: ${escapeLatex(contact.phone)}` : null,
    contact.email
      ? `Email: \\href{mailto:${contact.email.replace(/[%#\\{}]/g, '')}}{${escapeLatex(contact.email)}}`
      : null,
    link('GitHub', contact.githubUrl),
    link('LinkedIn', contact.linkedinUrl),
  ].filter(Boolean)
  return `\\documentclass[11pt]{letter}
\\usepackage[a4paper, margin=1in]{geometry}
\\usepackage{hyperref}

\\begin{document}

\\begin{letter}{Hiring Team}

\\opening{Dear Hiring Team,}

Body.

\\closing{Sincerely,}

${lines.join(' \\\\\n')}

\\end{letter}

\\end{document}
`
}
