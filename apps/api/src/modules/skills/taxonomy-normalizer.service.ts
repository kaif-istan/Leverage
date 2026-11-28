import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import * as fs from 'fs'
import * as path from 'path'

export interface TaxonomyEntry {
  name: string
  category?: string
  /** Case-insensitive alternative spellings ("ReactJS", "Postgres") */
  aliases?: string[]
  /** Spellings that only count when the case matches exactly ("Go", "Rust", "REST") */
  caseSensitive?: string[]
  /** Regex source; a match is ignored when followed by this ("Go" + " to market") */
  notFollowedBy?: string
  /** Skills this one implies for matching ("OpenTelemetry" → "Observability") */
  implies?: string[]
}

/** Categories that describe practices rather than concrete technologies. */
const NON_TECH_CATEGORIES = new Set(['concepts', 'practices'])

/**
 * Short forms that are fine for normalizing a skill someone typed or that the
 * LLM returned, but too ambiguous to search for inside free text.
 */
const BUILTIN_ALIASES: Record<string, string> = {
  js: 'JavaScript',
  es6: 'JavaScript',
  'javascript es6': 'JavaScript',
  ts: 'TypeScript',
  reactjs: 'React',
  'react.js': 'React',
  'react js': 'React',
  nextjs: 'Next.js',
  'next js': 'Next.js',
  nodejs: 'Node.js',
  'node js': 'Node.js',
  node: 'Node.js',
  nestjs: 'NestJS',
  'nest.js': 'NestJS',
  'nest js': 'NestJS',
  expressjs: 'Express',
  'express.js': 'Express',
  vuejs: 'Vue',
  'vue.js': 'Vue',
  angularjs: 'Angular',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  psql: 'PostgreSQL',
  mongo: 'MongoDB',
  mongodb: 'MongoDB',
  golang: 'Go',
  k8s: 'Kubernetes',
  tailwind: 'Tailwind CSS',
  tailwindcss: 'Tailwind CSS',
  aws: 'AWS',
  'amazon web services': 'AWS',
  gcp: 'GCP',
  'google cloud': 'GCP',
  'google cloud platform': 'GCP',
  azure: 'Azure',
  'ci/cd': 'CI/CD',
  cicd: 'CI/CD',
  'github actions': 'GitHub Actions',
  graphql: 'GraphQL',
  grpc: 'gRPC',
  rest: 'REST APIs',
  'rest api': 'REST APIs',
  'rest apis': 'REST APIs',
  'restful apis': 'REST APIs',
  'restful api': 'REST APIs',
  'socket.io': 'Socket.IO',
  socketio: 'Socket.IO',
  'openai api': 'OpenAI',
  openai: 'OpenAI',
  langchain: 'LangChain',
  llamaindex: 'LlamaIndex',
  'drizzle orm': 'Drizzle',
  drizzle: 'Drizzle',
  prisma: 'Prisma',
  typeorm: 'TypeORM',
  bullmq: 'BullMQ',
  pgvector: 'pgvector',
}

/**
 * Single source of truth for skill names. Loads seeds/skills-taxonomy.json
 * (+ seeds/tech-taxonomy.json) and maps any spelling onto its canonical name,
 * so resume skills and job skills compare like with like.
 * Unknown skills are kept as-is rather than dropped.
 */
@Injectable()
export class TaxonomyNormalizerService implements OnModuleInit {
  private readonly logger = new Logger(TaxonomyNormalizerService.name)
  private readonly lookup = new Map<string, string>()
  private readonly byName = new Map<string, TaxonomyEntry>()

  onModuleInit() {
    if (this.byName.size === 0) this.load()
  }

  /** (Re)builds the taxonomy. Pass entries in tests; omit to read the seed files. */
  load(entries?: TaxonomyEntry[]) {
    this.lookup.clear()
    this.byName.clear()

    for (const entry of entries ?? this.readSeedFiles()) {
      if (!entry?.name) continue
      const k = entry.name.toLowerCase()
      const existing = this.byName.get(k)
      if (existing) {
        // Later files only add spellings; the first definition wins otherwise.
        existing.aliases = [...(existing.aliases ?? []), ...(entry.aliases ?? [])]
        continue
      }
      this.byName.set(k, { ...entry, aliases: [...(entry.aliases ?? [])] })
    }

    for (const entry of this.byName.values()) {
      this.register(entry.name, entry.name)
      for (const alias of [...(entry.aliases ?? []), ...(entry.caseSensitive ?? [])]) {
        this.register(alias, entry.name)
      }
    }
    for (const [alias, canonical] of Object.entries(BUILTIN_ALIASES)) {
      if (!this.lookup.has(key(alias))) this.register(alias, canonical)
    }
    this.logger.log(
      `Skill taxonomy loaded: ${this.byName.size} skills, ${this.lookup.size} spellings`,
    )
  }

  /** Canonical taxonomy entries (used by SkillExtractorService to build matchers). */
  entries(): TaxonomyEntry[] {
    return Array.from(this.byName.values())
  }

  /**
   * Adds skills implied by the given ones (transitively), for matching only:
   * someone with GitHub Actions also has GitHub and Git. Returns canonical names.
   */
  withImplied(skills: string[]): string[] {
    const result = new Map<string, string>()
    const queue = skills.map((s) => this.normalizeOne(s))
    while (queue.length) {
      const name = queue.shift()!
      const k = name.toLowerCase()
      if (result.has(k)) continue
      result.set(k, name)
      for (const implied of this.byName.get(k)?.implies ?? []) queue.push(implied)
    }
    return Array.from(result.values())
  }

  /** True for concrete technologies, false for practices like "Microservices". Unknown → true. */
  isTechnology(canonical: string): boolean {
    const category = this.byName.get(canonical.toLowerCase())?.category
    return !category || !NON_TECH_CATEGORIES.has(category)
  }

  normalizeOne(raw: string): string {
    const trimmed = raw.trim().replace(/\s+/g, ' ')
    return this.lookup.get(key(trimmed)) ?? this.lookup.get(compact(trimmed)) ?? trimmed
  }

  /**
   * Normalizes and de-duplicates (case-insensitive), preserving first-seen order.
   * Also splits combined entries ("OAuth/JWT") and drops filler suffixes
   * ("Prisma ORM" → "Prisma") when that yields known skills.
   */
  normalize(raw: string[]): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const r of raw) {
      if (!r || !r.trim()) continue
      for (const canonical of this.expand(r)) {
        const k = canonical.toLowerCase()
        if (seen.has(k)) continue
        seen.add(k)
        out.push(canonical)
      }
    }
    return out
  }

  /** True if the spelling maps to a taxonomy skill (vs. kept as-is). */
  isKnown(raw: string): boolean {
    const t = raw.trim().replace(/\s+/g, ' ')
    return this.lookup.has(key(t)) || this.lookup.has(compact(t))
  }

  private expand(raw: string): string[] {
    const trimmed = raw.trim().replace(/\s+/g, ' ')
    if (this.isKnown(trimmed)) return [this.normalizeOne(trimmed)] // "CI/CD", "shadcn/ui"

    // "OAuth/JWT", "Agile/Scrum", "React & Redux" → split only if every part is a known skill
    const parts = trimmed.split(/\s*(?:\/|&|\+(?=\s)|,)\s*/).filter(Boolean)
    if (parts.length > 1 && parts.every((p) => this.isKnown(this.stripFiller(p)))) {
      return parts.map((p) => this.normalizeOne(this.stripFiller(p)))
    }

    const stripped = this.stripFiller(trimmed)
    return [this.isKnown(stripped) ? this.normalizeOne(stripped) : trimmed]
  }

  /** "Prisma ORM" → "Prisma", "Express framework" → "Express" (only used if result is known) */
  private stripFiller(s: string): string {
    const stripped = s.replace(FILLER_SUFFIX, '').trim()
    return stripped && this.isKnown(stripped) ? stripped : s
  }

  private register(alias: string, canonical: string) {
    this.lookup.set(key(alias), canonical)
    const c = compact(alias)
    if (c && !this.lookup.has(c)) this.lookup.set(c, canonical)
  }

  private readSeedFiles(): TaxonomyEntry[] {
    const seedsDir = [
      path.resolve(process.cwd(), 'seeds'),
      path.resolve(process.cwd(), '../../seeds'),
      path.resolve(__dirname, '../../../../../seeds'),
      path.resolve(__dirname, '../../../../seeds'),
    ].find((dir) => fs.existsSync(path.join(dir, 'skills-taxonomy.json')))

    if (!seedsDir) {
      this.logger.warn('seeds/skills-taxonomy.json not found — using built-in aliases only')
      return []
    }

    const entries: TaxonomyEntry[] = []
    for (const file of ['skills-taxonomy.json', 'tech-taxonomy.json']) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(seedsDir, file), 'utf8'))
        if (Array.isArray(data)) entries.push(...data)
      } catch (err: any) {
        this.logger.warn(`Could not read ${file}: ${err.message}`)
      }
    }
    return entries
  }
}

const FILLER_SUFFIX = /\s+(orm|framework|library|lib|database|db|platform|toolkit|sdk)$/i

function key(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** "Node.js" / "node js" / "node-js" -> "nodejs" (keeps + and # for C++ / C#) */
function compact(s: string): string {
  return s.toLowerCase().replace(/[\s.\-_]/g, '')
}
