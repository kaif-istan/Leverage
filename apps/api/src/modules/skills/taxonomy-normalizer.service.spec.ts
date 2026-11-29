import { TaxonomyNormalizerService } from './taxonomy-normalizer.service'

describe('TaxonomyNormalizerService', () => {
  let normalizer: TaxonomyNormalizerService

  beforeEach(() => {
    normalizer = new TaxonomyNormalizerService()
    normalizer.load([
      { name: 'React', category: 'frameworks' },
      { name: 'Node.js', category: 'frameworks' },
      { name: 'PostgreSQL', category: 'databases' },
      { name: 'C++', category: 'languages' },
    ])
  })

  it('maps common spellings to canonical names', () => {
    expect(normalizer.normalizeOne('ReactJS')).toBe('React')
    expect(normalizer.normalizeOne('react.js')).toBe('React')
    expect(normalizer.normalizeOne('nodejs')).toBe('Node.js')
    expect(normalizer.normalizeOne('Node JS')).toBe('Node.js')
    expect(normalizer.normalizeOne('postgres')).toBe('PostgreSQL')
    expect(normalizer.normalizeOne('JavaScript ES6')).toBe('JavaScript')
    expect(normalizer.normalizeOne('k8s')).toBe('Kubernetes')
  })

  it('keeps symbols that matter (C++ is not C)', () => {
    expect(normalizer.normalizeOne('c++')).toBe('C++')
  })

  it('keeps unknown skills instead of dropping them', () => {
    expect(normalizer.normalizeOne('  Some Niche Tool ')).toBe('Some Niche Tool')
  })

  it('de-duplicates case-insensitively after normalization, preserving order', () => {
    expect(
      normalizer.normalize(['React.js', 'reactjs', 'Postgres', 'React', '', 'PostgreSQL']),
    ).toEqual(['React', 'PostgreSQL'])
  })
})

describe('TaxonomyNormalizerService with taxonomy aliases', () => {
  it('maps aliases and case-sensitive spellings from the taxonomy file', () => {
    const n = new TaxonomyNormalizerService()
    n.load([
      { name: 'Spring Boot', category: 'backend', caseSensitive: ['Spring'] },
      { name: 'Microservices', category: 'concepts', aliases: ['micro-services'] },
    ])
    expect(n.normalizeOne('spring')).toBe('Spring Boot')
    expect(n.normalizeOne('Micro-Services')).toBe('Microservices')
    expect(n.isTechnology('Microservices')).toBe(false)
    expect(n.isTechnology('Spring Boot')).toBe(true)
    expect(n.isTechnology('Some Unknown Tool')).toBe(true)
  })
})

describe('TaxonomyNormalizerService combined and suffixed skills', () => {
  const n = new TaxonomyNormalizerService()
  n.load([
    { name: 'Prisma', category: 'databases' },
    { name: 'OAuth', category: 'backend' },
    { name: 'JWT', category: 'backend' },
    { name: 'Agile', category: 'concepts', caseSensitive: ['Agile', 'Scrum'] },
    { name: 'CI/CD', category: 'devops' },
    { name: 'shadcn/ui', category: 'frontend' },
  ])

  it('drops filler suffixes when the base is a known skill', () => {
    expect(n.normalize(['Prisma ORM'])).toEqual(['Prisma'])
    expect(n.normalize(['Weird ORM'])).toEqual(['Weird ORM'])
  })

  it('splits combined entries only when every part is known', () => {
    expect(n.normalize(['OAuth/JWT'])).toEqual(['OAuth', 'JWT'])
    expect(n.normalize(['Agile/Scrum'])).toEqual(['Agile'])
    expect(n.normalize(['Puppeteer/PDFKit'])).toEqual(['Puppeteer/PDFKit'])
  })

  it('keeps known skills that contain a slash intact', () => {
    expect(n.normalize(['CI/CD', 'shadcn/ui'])).toEqual(['CI/CD', 'shadcn/ui'])
  })
})

describe('TaxonomyNormalizerService merging and implications', () => {
  it('merges aliases from duplicate entries, keeping the first definition', () => {
    const n = new TaxonomyNormalizerService()
    n.load([
      { name: 'React', category: 'frontend' },
      { name: 'react', category: 'other', aliases: ['ReactJS 18'] },
      { name: 'Vue', category: 'frontend', aliases: ['VueJS'] },
      { name: 'vue' },
      { name: '' } as any,
    ])
    expect(n.normalizeOne('ReactJS 18')).toBe('React')
    expect(n.entries().find((e) => e.name === 'React')!.category).toBe('frontend')
    expect(n.entries()).toHaveLength(2)
  })

  it('expands implied skills transitively without duplicates', () => {
    const n = new TaxonomyNormalizerService()
    n.load([
      { name: 'GitHub Actions', implies: ['GitHub', 'CI/CD'] },
      { name: 'GitHub', implies: ['Git'] },
      { name: 'Git' },
      { name: 'CI/CD' },
    ])
    expect(n.withImplied(['github actions', 'Git'])).toEqual([
      'GitHub Actions',
      'Git',
      'GitHub',
      'CI/CD',
    ])
  })
})
