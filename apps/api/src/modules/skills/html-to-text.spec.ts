import { decodeEntities, htmlToText } from './html-to-text'

describe('htmlToText', () => {
  it('keeps one line per block element and list item', () => {
    const html =
      '<h3>Requirements</h3><ul><li>React</li><li><strong>Node.js</strong> &amp; Postgres</li></ul><p>Thanks!</p>'
    expect(htmlToText(html)).toBe('Requirements\n• React\n• Node.js & Postgres\nThanks!')
  })

  it("decodes Greenhouse's entity-escaped HTML before stripping tags", () => {
    const escaped =
      '&lt;p&gt;We use &lt;b&gt;Go&lt;/b&gt;&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Kubernetes&lt;/li&gt;&lt;/ul&gt;'
    expect(htmlToText(escaped)).toBe('We use Go\n• Kubernetes')
  })

  it('handles null/empty input', () => {
    expect(htmlToText(null)).toBe('')
    expect(htmlToText('')).toBe('')
  })

  it('decodes numeric entities', () => {
    expect(decodeEntities('it&#39;s &#x2014; ok&nbsp;now')).toBe('it’s — ok now'.replace('’', "'"))
  })
})
