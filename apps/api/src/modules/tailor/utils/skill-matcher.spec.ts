import { buildMentions, mentionsSpelling } from './skill-matcher'

describe('mentionsSpelling', () => {
  it('matches whole words, case-insensitively by default', () => {
    expect(mentionsSpelling('Built with node.js and C++', 'Node.js')).toBe(true)
    expect(mentionsSpelling('Built with C++.', 'c++')).toBe(true)
    expect(mentionsSpelling('JavaScript', 'Java')).toBe(false)
  })
  it('supports case-sensitive spellings and ignores excluded follow-ups', () => {
    expect(mentionsSpelling('we go fast', 'Go', { caseSensitive: true })).toBe(false)
    const opts = { caseSensitive: true, notFollowedBy: '[\\s-](?:to)\\b' }
    expect(mentionsSpelling('Go to market', 'Go', opts)).toBe(false)
    expect(mentionsSpelling('Go to market, then Go services', 'Go', opts)).toBe(true)
  })
})

describe('buildMentions', () => {
  const entries = [
    { name: 'PostgreSQL', aliases: ['Postgres'] },
    { name: 'Kafka' },
    { name: 'Go', aliases: ['Golang'], caseSensitive: ['Go'], notFollowedBy: '[\\s-](?:to)\\b' },
  ]
  const normalizeOne = (s: string) =>
    ({ postgres: 'PostgreSQL', golang: 'Go', go: 'Go' })[s.toLowerCase()] ?? s
  const mentions = buildMentions(entries, normalizeOne)

  it('uses taxonomy spellings', () => {
    expect(mentions('Tuned Postgres queries', 'PostgreSQL')).toBe(true)
    expect(mentions('postgresql indexes', 'postgres')).toBe(true)
    expect(mentions('Wrote golang services', 'Go')).toBe(true)
    expect(mentions('Built Go services', 'Go')).toBe(true)
    expect(mentions('let us go to market', 'Go')).toBe(false)
  })

  it('falls back to the plain skill for unknown ones', () => {
    expect(mentions('Used Kafka streams', 'Kafka')).toBe(true)
    expect(mentions('Used Redis', 'Kafka')).toBe(false)
  })
})
