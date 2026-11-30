import { Controller, Post, Param, Query, UseGuards, HttpCode, HttpStatus } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { AdminGuard } from '../access/admin.guard'
import { ScraperOrchestrator } from './services/scraper-orchestrator.service'
import { IngestionService } from './services/ingestion.service'

/** Crawls are shared by every user, so only the admin can start them */
@Controller('jobs')
@UseGuards(JwtAuthGuard, AdminGuard)
export class JobDiscoveryController {
  constructor(
    private readonly scraperOrchestrator: ScraperOrchestrator,
    private readonly ingestion: IngestionService,
  ) {}

  /**
   * POST /jobs/maintenance/reprocess?reembed=true
   * Re-extracts skills (and optionally re-embeds) all stored jobs. Run once after
   * upgrading extraction, then POST /jobs/recompute-ranks to re-score.
   */
  @Post('maintenance/reprocess')
  @HttpCode(HttpStatus.OK)
  async reprocessJobs(@Query('reembed') reembed?: string) {
    return this.ingestion.reprocessExistingJobs({ reembed: reembed === 'true' })
  }

  // GET /jobs and GET /jobs/:id live in JobController (ranked + scored).
  // They used to be duplicated here too, and because this module loads first,
  // these unscored versions shadowed them (and /jobs/preferences).

  /**
   * POST /jobs/scrape-all
   * Starts a full scrape of every monitored company in the background, then
   * closes removed postings and re-scores all profiles. Returns immediately.
   */
  @Post('scrape-all')
  @HttpCode(HttpStatus.ACCEPTED)
  scrapeAll() {
    return this.scraperOrchestrator.triggerFullRound()
  }

  @Post('scrape/:companyId')
  @HttpCode(HttpStatus.OK)
  async scrapeCompany(@Param('companyId') companyId: string) {
    return this.scraperOrchestrator.scrapeCompanyJobs(companyId)
  }
}
