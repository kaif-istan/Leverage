import { escapeLatex, latexToText, readArgs, readGroup } from './latex-text'

describe('escapeLatex', () => {
  it('escapes every special character', () => {
    expect(escapeLatex('50% & $5 #1 a_b {x} ~ ^ \\')).toBe(
      '50\\% \\& \\$5 \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}',
    )
  })
  it('turns look-alike hyphens and spaces into plain ones', () => {
    expect(escapeLatex('NestJS\u2011driven in 200\u202fms\u200b')).toBe('NestJS-driven in 200 ms')
  })
  it('maps common unicode and drops what pdflatex cannot typeset', () => {
    expect(escapeLatex('“Hi” it’s 2–3 — ok… → ≥ ≤ × •\u00a0é 🚀 中')).toBe(
      `"Hi" it's 2--3 --- ok\\ldots{} $\\rightarrow$ $\\geq$ $\\leq$ $\\times$ \\textbullet{} é`,
    )
  })
})

describe('latexToText', () => {
  it('turns LaTeX into readable text', () => {
    expect(
      latexToText(
        '\\textbf{\\emph{Go}} \\href{https://x.io}{x.io} $|$ 50\\% \\& 2023 -- 2024 --- yes~no \\\\ next % comment\n\\vspace{2pt}\\textbackslash{}\\textasciitilde{}\\textasciicircum{}\\ldots{} \\item[a] {done}',
      ),
    ).toBe('Go x.io | 50% & 2023 – 2024 — yes no\nnext\n\\~^… done')
  })
})

describe('readGroup / readArgs', () => {
  it('reads balanced groups, skipping escaped braces', () => {
    const src = '{a {b} \\} c} {d}'
    expect(readGroup(src, 0)).toEqual({ content: 'a {b} \\} c', start: 0, end: 12 })
    expect(readArgs(src, 0, 2).map((g) => g.content)).toEqual(['a {b} \\} c', 'd'])
  })
  it('rejects bad input', () => {
    expect(() => readGroup('x', 0)).toThrow('Expected "{"')
    expect(() => readGroup('{abc', 0)).toThrow('Unbalanced')
    expect(() => readArgs('{a} ', 0, 2)).toThrow('Expected "{"')
  })
})
