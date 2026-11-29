import { Injectable, Inject, Logger } from '@nestjs/common'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../../database/database.module'
import { jobs, companies, jobSources } from '../../../database/schema'
import { eq, and, asc, gt } from 'drizzle-orm'
import { CrawledJob } from '../adapters/greenhouse.adapter'
import { EmbeddingService } from './embedding.service'
import { SkillExtractorService } from '../../skills/skill-extractor.service'
import { htmlToText } from '../../skills/html-to-text'

/**
 * Roles worth ingesting for an engineer's job search. Everything else (sales,
 * ops, G&A…) is skipped to save embedding time; set INGEST_ROLES=all to keep all.
 */
const ENGINEERING_TITLE_RE =
  /\b(engineer(?:ing)?|developer|swe|sde|sre|devops|architect|programmer|scientist|research(?:er)?|machine learning|ml|ai|full[\s-]?stack|backend|back-end|frontend|front-end|software|platform|infrastructure|mobile|ios|android|qa|sdet|test automation|tech(?:nical)? lead|cto)\b/i

export function isEngineeringRole(title: string): boolean {
  return ENGINEERING_TITLE_RE.test(title)
}

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name)

  constructor(
    @Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB,
    private readonly embeddingService: EmbeddingService,
    private readonly skillExtractor: SkillExtractorService,
  ) {}

  /**
   * Processes a crawled job through Stage 1 pipeline:
   * Deduplication -> Normalization -> Taxonomy Extraction -> Vector Embedding -> DB Insert.
   */
  async ingestJob(crawled: CrawledJob, companyId: string, sourceId: string): Promise<boolean> {
    try {
      // 1. Deduplication Check
      const [existing] = await this.db
        .select()
        .from(jobs)
        .where(and(eq(jobs.companyId, companyId), eq(jobs.externalId, crawled.externalId)))
        .limit(1)

      if (existing) {
        // Job already exists, let's skip to avoid duplicates
        return false
      }

      if (process.env['INGEST_ROLES'] !== 'all' && !isEngineeringRole(crawled.title)) {
        return false
      }

      // 2. Skill extraction against the shared taxonomy (required vs preferred by section)
      const extracted = this.skillExtractor.extract(
        crawled.descriptionHtml || crawled.descriptionText,
      )

      // 3. Seniority Detection Heuristic
      const seniority = this.detectSeniority(crawled.title)

      // 4. Generate local vector embedding
      this.logger.log(`Generating embedding for role: ${crawled.title}`)
      const textToEmbed = `Title: ${crawled.title}\nLocation: ${crawled.location}\nDescription: ${crawled.descriptionText}`
      const embedding = await this.embeddingService.getEmbedding(textToEmbed)

      // 5. Detect Remote/Onsite/Hybrid
      const locationType = this.detectLocationType(crawled.location, crawled.descriptionText)

      // 6. DB Ingestion
      await this.db.insert(jobs).values({
        companyId,
        sourceId,
        externalId: crawled.externalId,
        title: crawled.title,
        url: crawled.url,
        applyUrl: crawled.url,
        urlHash: crawled.url,
        fingerprintHash: crawled.externalId,
        location: crawled.location,
        locationType,
        descriptionRaw: crawled.descriptionHtml,
        descriptionText: crawled.descriptionText,
        requiredSkills: extracted.required,
        preferredSkills: extracted.preferred,
        skillsExtractedMethod: 'taxonomy',
        seniorityLevel: seniority as any,
        seniorityDetectedMethod: 'rule_based',
        technologies: extracted.technologies,
        embedding, // Store 768 float array
        postedAt: crawled.postedAt,
        ingestionStage: 'embedded',
      })

      this.logger.log(`Successfully ingested job: ${crawled.title} (${crawled.location})`)
      return true
    } catch (err: any) {
      this.logger.error(`Failed to ingest job ${crawled.title}: ${err.message}`, err.stack)
      return false
    }
  }

  /**
   * Re-runs text cleanup + skill extraction (and optionally embeddings) over every
   * stored job. Needed once after extraction logic changes, because ingestion
   * skips jobs it has already seen.
   */
  async reprocessExistingJobs(options: { reembed?: boolean } = {}) {
    const batchSize = 200
    let lastId: string | null = null
    let processed = 0
    let reembedded = 0
    let failed = 0

    for (;;) {
      const batch: Array<{
        id: string
        title: string
        location: string | null
        descriptionRaw: string | null
        descriptionText: string | null
      }> = await this.db
        .select({
          id: jobs.id,
          title: jobs.title,
          location: jobs.location,
          descriptionRaw: jobs.descriptionRaw,
          descriptionText: jobs.descriptionText,
        })
        .from(jobs)
        .where(lastId ? gt(jobs.id, lastId) : undefined)
        .orderBy(asc(jobs.id))
        .limit(batchSize)

      if (batch.length === 0) break
      lastId = batch[batch.length - 1]!.id

      for (const job of batch) {
        try {
          const text = htmlToText(job.descriptionRaw) || job.descriptionText || ''
          const extracted = this.skillExtractor.extract(text)
          const update: Partial<typeof jobs.$inferInsert> = {
            descriptionText: text,
            requiredSkills: extracted.required,
            preferredSkills: extracted.preferred,
            technologies: extracted.technologies,
            skillsExtractedMethod: 'taxonomy',
            updatedAt: new Date(),
          }
          if (options.reembed) {
            update.embedding = await this.embeddingService.getEmbedding(
              `Title: ${job.title}\nLocation: ${job.location ?? ''}\nDescription: ${text}`,
            )
            reembedded++
          }
          await this.db.update(jobs).set(update).where(eq(jobs.id, job.id))
          processed++
        } catch (err: any) {
          failed++
          this.logger.warn(`Reprocess failed for job ${job.id}: ${err.message}`)
        }
      }
      this.logger.log(`Reprocessed ${processed} jobs so far...`)
    }

    return { processed, reembedded, failed }
  }

  private detectSeniority(
    title: string,
  ): 'junior' | 'mid' | 'senior' | 'staff' | 'lead' | 'manager' | 'unknown' {
    const raw = title.toLowerCase()
    if (raw.includes('staff') || raw.includes('principal') || raw.includes('architect'))
      return 'staff'
    if (raw.includes('manager') || raw.includes('director') || raw.includes('head'))
      return 'manager'
    if (raw.includes('lead') || raw.includes('tech lead')) return 'lead'
    if (raw.includes('senior') || raw.includes('sr.') || raw.includes('sr ')) return 'senior'
    if (
      raw.includes('junior') ||
      raw.includes('jr.') ||
      raw.includes('associate') ||
      raw.includes('intern')
    )
      return 'junior'
    if (raw.includes('ii') || raw.includes('iii') || raw.includes('2') || raw.includes('3'))
      return 'mid'
    return 'senior' // Default to senior for software engineer listings to be safe
  }

  private detectLocationType(
    location: string,
    text: string,
  ): 'remote' | 'hybrid' | 'onsite' | 'unknown' {
    const rawLoc = location.toLowerCase()
    const rawText = text.toLowerCase()

    if (rawLoc.includes('remote') || rawLoc.includes('anywhere') || rawLoc.includes('virtual'))
      return 'remote'
    if (rawLoc.includes('hybrid') || rawLoc.includes('flexible')) return 'hybrid'
    if (rawLoc.includes('onsite') || rawLoc.includes('office')) return 'onsite'

    // Look inside descriptions if location name is generic (e.g. "San Francisco, CA")
    if (
      rawText.includes('hybrid role') ||
      rawText.includes('hybrid work') ||
      rawText.includes('days a week in office')
    )
      return 'hybrid'
    if (
      rawText.includes('100% remote') ||
      rawText.includes('fully remote') ||
      rawText.includes('work from home')
    )
      return 'remote'

    return 'onsite'
  }
}
