import { Injectable, Inject, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../../database/database.module'
import {
  candidateProfiles,
  companies,
  jobs,
  jobSources,
  scrapeLogs,
} from '../../../database/schema'
import { eq, and, inArray, notInArray } from 'drizzle-orm'
import { JobService } from '../../job/services/job.service'
import { GreenhouseAdapter } from '../adapters/greenhouse.adapter'
import { LeverAdapter } from '../adapters/lever.adapter'
import { AshbyAdapter } from '../adapters/ashby.adapter'
import { IngestionService } from './ingestion.service'

@Injectable()
export class ScraperOrchestrator {
  private readonly logger = new Logger(ScraperOrchestrator.name)

  constructor(
    @Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB,
    private readonly greenhouse: GreenhouseAdapter,
    private readonly lever: LeverAdapter,
    private readonly ashby: AshbyAdapter,
    private readonly ingestion: IngestionService,
    private readonly jobService: JobService,
  ) {}

  private roundInProgress = false

  /**
   * Automatically crawls all monitored companies.
   * Runs twice daily (every 12 hours) in production, but triggers on-demand as well.
   */
  @Cron(CronExpression.EVERY_12_HOURS)
  async runAllScrapers() {
    if (this.roundInProgress) {
      this.logger.warn('Scrape round already running — skipping this trigger.')
      return { started: false, reason: 'already running' }
    }
    this.roundInProgress = true
    const started = Date.now()
    try {
      this.logger.log('Starting scheduled job scrape cycles across monitored companies...')

      const monitored = await this.db
        .select()
        .from(companies)
        .where(eq(companies.isMonitored, true))

      this.logger.log(`Found ${monitored.length} companies to scrape.`)

      let done = 0
      for (const company of monitored) {
        if (!company.atsPlatform || company.atsPlatform === 'unknown') continue
        await this.scrapeCompanyJobs(company.id)
        done++
        if (done % 10 === 0) this.logger.log(`Scraped ${done}/${monitored.length} companies...`)
      }

      this.logger.log(
        `Scraper ingestion round completed in ${Math.round((Date.now() - started) / 1000)}s.`,
      )
      await this.rescoreAllProfiles()
      return { started: true }
    } finally {
      this.roundInProgress = false
    }
  }

  /** Kicks off a full round without waiting for it (for the HTTP endpoint). */
  triggerFullRound(): { started: boolean } {
    if (this.roundInProgress) return { started: false }
    void this.runAllScrapers().catch((err) =>
      this.logger.error(`Scrape round failed: ${err.message}`, err.stack),
    )
    return { started: true }
  }

  /** New jobs only get scores once re-ranked, so re-score every profile after a round. */
  private async rescoreAllProfiles() {
    const profiles = await this.db
      .select({ userId: candidateProfiles.userId })
      .from(candidateProfiles)
    for (const { userId } of profiles) {
      const { processedCount } = await this.jobService.recomputeAllGlobalRanks(userId)
      this.logger.log(`Re-scored ${processedCount} jobs for user ${userId} after scrape`)
    }
  }

  /**
   * Scrapes jobs for a single company.
   */
  async scrapeCompanyJobs(
    companyId: string,
  ): Promise<{ success: boolean; jobsFound: number; jobsNew: number; errorMessage?: string }> {
    const [company] = await this.db
      .select()
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)

    if (!company) {
      this.logger.warn(`Could not scrape company ${companyId}: Not found.`)
      return { success: false, jobsFound: 0, jobsNew: 0, errorMessage: 'Company not found' }
    }

    const atsSlug = company.atsSlug || company.slug
    if (!atsSlug) {
      this.logger.warn(`Could not scrape company ${companyId}: Missing ATS slug.`)
      return {
        success: false,
        jobsFound: 0,
        jobsNew: 0,
        errorMessage: 'Missing ATS slug configuration',
      }
    }

    this.logger.log(
      `Starting scrape for ${company.name} (${company.atsPlatform}) using slug: ${atsSlug}`,
    )

    // Create or find default jobSource for the ATS platform
    let [source] = await this.db
      .select()
      .from(jobSources)
      .where(eq(jobSources.adapterType, company.atsPlatform as any))
      .limit(1)

    if (!source) {
      const [newSource] = await this.db
        .insert(jobSources)
        .values({
          name: `${company.atsPlatform} API Source`,
          displayName: `${company.atsPlatform} Engine`,
          baseUrl:
            company.atsPlatform === 'greenhouse'
              ? 'https://boards-api.greenhouse.io/v1'
              : company.atsPlatform === 'lever'
                ? 'https://api.lever.co/v0'
                : 'https://api.ashbyhq.com/v1',
          adapterType: company.atsPlatform as any,
          isEnabled: true,
        })
        .returning()
      source = newSource
    }

    if (!source) {
      this.logger.error(`Unable to find or create job source for ${company.atsPlatform}`)
      return {
        success: false,
        jobsFound: 0,
        jobsNew: 0,
        errorMessage: 'Could not create or find job source configuration',
      }
    }

    const logId = await this.logScrapeStart(company.id, source.id)

    try {
      let crawledJobs: any[] = []

      if (company.atsPlatform === 'greenhouse') {
        crawledJobs = await this.greenhouse.fetchJobs(atsSlug)
      } else if (company.atsPlatform === 'lever') {
        crawledJobs = await this.lever.fetchJobs(atsSlug)
      } else if (company.atsPlatform === 'ashby') {
        crawledJobs = await this.ashby.fetchJobs(atsSlug)
      }

      this.logger.log(`Processing ${crawledJobs.length} crawled roles for ${company.name}`)

      let successCount = 0
      for (const job of crawledJobs) {
        const isNew = await this.ingestion.ingestJob(job, company.id, source.id)
        if (isNew) successCount++
      }

      await this.syncActiveFlags(
        company.id,
        crawledJobs.map((j) => String(j.externalId)),
      )

      await this.logScrapeSuccess(logId, crawledJobs.length, successCount)
      return { success: true, jobsFound: crawledJobs.length, jobsNew: successCount }
    } catch (err: any) {
      this.logger.error(`Failed crawling company ${company.name}: ${err.message}`, err.stack)
      await this.logScrapeFailure(logId, err.message)
      return { success: false, jobsFound: 0, jobsNew: 0, errorMessage: err.message }
    }
  }

  /**
   * Postings no longer on the company's board are closed → mark inactive (and
   * reactivate any that came back). Skipped when the board returned nothing,
   * because adapters return [] on network errors and that would close everything.
   */
  private async syncActiveFlags(companyId: string, seenExternalIds: string[]) {
    if (seenExternalIds.length === 0) return

    const closed = await this.db
      .update(jobs)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(
          eq(jobs.companyId, companyId),
          eq(jobs.isActive, true),
          notInArray(jobs.externalId, seenExternalIds),
        ),
      )
      .returning({ id: jobs.id })

    await this.db
      .update(jobs)
      .set({ isActive: true, updatedAt: new Date() })
      .where(
        and(
          eq(jobs.companyId, companyId),
          eq(jobs.isActive, false),
          inArray(jobs.externalId, seenExternalIds),
        ),
      )

    if (closed.length) this.logger.log(`Marked ${closed.length} closed postings inactive`)
  }

  private async logScrapeStart(companyId: string, sourceId: string): Promise<string> {
    const [log] = await this.db
      .insert(scrapeLogs)
      .values({
        companyId,
        sourceId,
        status: 'running',
        startedAt: new Date(),
      })
      .returning()
    if (!log) throw new Error('Failed to create scrape log')
    return log.id
  }

  private async logScrapeSuccess(logId: string, found: number, ingested: number) {
    await this.db
      .update(scrapeLogs)
      .set({
        status: 'success',
        completedAt: new Date(),
        jobsFound: found,
        jobsNew: ingested,
      })
      .where(eq(scrapeLogs.id, logId))
  }

  private async logScrapeFailure(logId: string, error: string) {
    await this.db
      .update(scrapeLogs)
      .set({
        status: 'failed',
        completedAt: new Date(),
        errorMessage: error,
      })
      .where(eq(scrapeLogs.id, logId))
  }
}
