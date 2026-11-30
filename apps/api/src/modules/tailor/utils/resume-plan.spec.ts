import { parseJakeResume } from '../../latex/jake-resume'
import { RESUME_TEX } from '../../latex/__fixtures__/templates'
import { mentionsSkill } from './tailor-guard'
import { orderBullets, orderSkills, pickBulletToDrop, relevance } from './resume-plan'

const parsed = parseJakeResume(RESUME_TEX)
const job = {
  title: 'Backend',
  requiredSkills: ['GitHub Actions'],
  preferredSkills: ['Redis'],
  technologies: ['Docker'],
}
const texts = new Map(parsed.entries.flatMap((e) => e.bullets.map((b) => [b.id, b.text] as const)))

describe('resume plan', () => {
  it('weights required skills above the rest', () => {
    expect(relevance('GitHub Actions and Redis', job, mentionsSkill)).toBe(4)
    expect(relevance('nothing', job, mentionsSkill)).toBe(0)
  })

  it('puts the most relevant bullets first, stable for ties', () => {
    expect(orderBullets(parsed, texts, job, mentionsSkill)).toEqual({
      E1: ['E1.B2', 'E1.B1', 'E1.B3'],
      E2: ['E2.B1'],
    })
    // falls back to the original text when a bullet has no entry in the map
    expect(orderBullets(parsed, new Map(), job, mentionsSkill).E1).toEqual([
      'E1.B2',
      'E1.B1',
      'E1.B3',
    ])
  })

  it('moves job skills to the front of each skills line', () => {
    expect(orderSkills(parsed, job, mentionsSkill)).toEqual({
      0: ['Go', 'TypeScript', 'SQL'],
      1: ['Docker', 'Redis'],
    })
  })

  it('cuts the least relevant bullet, preferring later entries and positions', () => {
    const order = { E1: ['E1.B2', 'E1.B1', 'E1.B3'], E2: ['E2.B1'] }
    expect(pickBulletToDrop(parsed, order, texts, job, mentionsSkill)).toEqual({
      entryId: 'E1',
      bulletId: 'E1.B3',
    })
    // never empties an entry
    expect(
      pickBulletToDrop(parsed, { E1: ['E1.B1'], E2: ['E2.B1'] }, texts, job, mentionsSkill),
    ).toBeNull()
    // a lower-relevance bullet wins over a later one
    const t = new Map(texts).set('E1.B3', 'Mentored on Redis and GitHub Actions')
    expect(pickBulletToDrop(parsed, order, t, job, mentionsSkill)).toEqual({
      entryId: 'E1',
      bulletId: 'E1.B1',
    })
  })
})
