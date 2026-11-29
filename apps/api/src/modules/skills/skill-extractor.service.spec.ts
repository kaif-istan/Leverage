import { TaxonomyNormalizerService } from './taxonomy-normalizer.service'
import { SkillExtractorService } from './skill-extractor.service'

function makeExtractor() {
  const taxonomy = new TaxonomyNormalizerService()
  taxonomy.load([
    { name: 'TypeScript', category: 'languages' },
    {
      name: 'Go',
      category: 'languages',
      aliases: ['Golang'],
      caseSensitive: ['Go'],
      notFollowedBy: '[\\s-](?:to|ahead|live)\\b',
    },
    { name: 'Java', category: 'languages', caseSensitive: ['Java'] },
    {
      name: 'React',
      category: 'frontend',
      aliases: ['ReactJS', 'React.js'],
      caseSensitive: ['React'],
    },
    { name: 'React Native', category: 'mobile' },
    { name: 'Node.js', category: 'backend', aliases: ['NodeJS'], caseSensitive: ['Node'] },
    { name: 'PostgreSQL', category: 'databases', aliases: ['Postgres'] },
    { name: 'SQL', category: 'languages' },
    { name: 'Kubernetes', category: 'devops', aliases: ['K8s'] },
    { name: 'Terraform', category: 'devops' },
    { name: 'C++', category: 'languages' },
    { name: 'Microservices', category: 'concepts', aliases: ['microservice'] },
    { name: 'Spring Boot', category: 'backend', caseSensitive: ['Spring'] },
  ])
  const extractor = new SkillExtractorService(taxonomy)
  extractor.build()
  return extractor
}

describe('SkillExtractorService', () => {
  const extractor = makeExtractor()

  it('splits required vs preferred by section headings', () => {
    const html = `
      <p>About the role</p>
      <h3>What you'll bring</h3>
      <ul><li>3+ years with TypeScript and React</li><li>Experience with Postgres</li></ul>
      <h3>Nice to have</h3>
      <ul><li>Kubernetes</li><li>Terraform</li></ul>
      <h3>Benefits</h3>
      <ul><li>Learning budget for Go courses</li></ul>`
    const result = extractor.extract(html)
    expect(result.required).toEqual(['TypeScript', 'React', 'PostgreSQL'])
    expect(result.preferred).toEqual(['Kubernetes', 'Terraform'])
    expect(result.required).not.toContain('Go') // benefits section ignored
  })

  it('treats inline cues as preferred', () => {
    const r = extractor.extract(
      '• Node.js experience\n• Kubernetes is a plus\n• Terraform: nice to have',
    )
    expect(r.required).toEqual(['Node.js'])
    expect(r.preferred).toEqual(['Kubernetes', 'Terraform'])
  })

  it('handles "Label: skills" lines', () => {
    const r = extractor.extract('Must have: TypeScript, Node\nBonus: Golang, K8s')
    expect(r.required).toEqual(['TypeScript', 'Node.js'])
    expect(r.preferred).toEqual(['Go', 'Kubernetes'])
  })

  it('required wins when a skill appears in both', () => {
    const r = extractor.extract('Requirements\n• React\nNice to have\n• React and Terraform')
    expect(r.required).toEqual(['React'])
    expect(r.preferred).toEqual(['Terraform'])
  })

  it('avoids false positives on ambiguous words', () => {
    const r = extractor.extract(
      'We go-to-market fast. Our go-to tools. Go ahead and apply. We react quickly to node failures in our JavaScript-free stack, PostgreSQL not MySQL.',
    )
    expect(r.required).toEqual(['PostgreSQL'])
  })

  it('does not match substrings (Java in JavaScript, SQL in PostgreSQL, Go in Google)', () => {
    const r = extractor.extract('JavaScript, PostgreSQL and Google Cloud')
    expect(r.required).toEqual(['PostgreSQL'])
  })

  it('handles symbols and punctuation (C++, Node.js at end of sentence)', () => {
    expect(extractor.extract('Strong C++ skills. We love Node.js.').required).toEqual([
      'C++',
      'Node.js',
    ])
  })

  it('prefers the longer overlapping match', () => {
    expect(extractor.extract('Build apps with React Native').required).toEqual(['React Native'])
    expect(extractor.extract('Java with Spring Boot').required).toEqual(['Java', 'Spring Boot'])
  })

  it('excludes concepts from technologies', () => {
    const r = extractor.extract('Microservices in Go and Kubernetes')
    expect(r.required).toEqual(['Microservices', 'Go', 'Kubernetes'])
    expect(r.technologies).toEqual(['Go', 'Kubernetes'])
  })

  it('does not treat short skill lines as headings', () => {
    const r = extractor.extract('Experience with Kubernetes\nTypeScript')
    expect(r.required).toEqual(['Kubernetes', 'TypeScript'])
  })
})

describe('SkillExtractorService initialization and input handling', () => {
  it('loads the taxonomy and builds matchers on module init', () => {
    const taxonomy = new TaxonomyNormalizerService()
    jest.spyOn((taxonomy as any).logger, 'log').mockImplementation(() => undefined)
    const extractor = new SkillExtractorService(taxonomy)
    extractor.onModuleInit()
    expect(extractor.extract('We use TypeScript and Kubernetes').required).toEqual([
      'TypeScript',
      'Kubernetes',
    ])
  })

  it('handles empty input and lines that only contain skills after a non-label colon', () => {
    const extractor = makeExtractor()
    expect(extractor.extract(null)).toEqual({ required: [], preferred: [], technologies: [] })
    expect(extractor.extract(undefined).required).toEqual([])
    expect(extractor.extract('\n\n  \n').required).toEqual([])
    expect(extractor.extract('Note: we deploy with Terraform').required).toEqual(['Terraform'])
    expect(extractor.extract('Benefits: free Go lessons').required).toEqual([])
  })

  it('treats headings ending in a colon as headings even when long', () => {
    const extractor = makeExtractor()
    const r = extractor.extract(
      'What would make you stand out from other applicants:\n• Kubernetes\nNot a heading at all.\n• Terraform',
    )
    expect(r.preferred).toEqual(['Kubernetes', 'Terraform'])
  })

  it('ignores headings it does not recognize', () => {
    const extractor = makeExtractor()
    expect(extractor.extract('Our mission\n• TypeScript').required).toEqual(['TypeScript'])
  })
})

describe('SkillExtractorService edge cases', () => {
  it('ignores empty aliases instead of matching everywhere', () => {
    const taxonomy = new TaxonomyNormalizerService()
    taxonomy.load([{ name: 'React', aliases: [''] }])
    const extractor = new SkillExtractorService(taxonomy)
    extractor.build()
    expect(extractor.extract('We use React daily').required).toEqual(['React'])
    expect(extractor.extract('Nothing relevant here').required).toEqual([])
  })

  it('does not treat symbol-only or overly long lines as headings', () => {
    const extractor = makeExtractor()
    const longHeading =
      'Here is a very long line that ends with a colon but is far too long to be a heading:'
    expect(extractor.extract(`Nice to have\n###\n• Terraform`).preferred).toEqual(['Terraform'])
    expect(extractor.extract(`Nice to have\n${longHeading}\n• Terraform`).preferred).toEqual([
      'Terraform',
    ])
  })
})

describe('SkillExtractorService list items', () => {
  it('never treats a bullet as a heading, even when it reads like one', () => {
    const extractor = makeExtractor()
    const r = extractor.extract('Nice to have\n• Requirements\n• Terraform')
    expect(r.preferred).toEqual(['Terraform'])
  })
})
