import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import pdfParse from 'pdf-parse'
import { EmbeddingService } from '../../job-discovery/services/embedding.service'
import { JobService } from '../../job/services/job.service'
import { ResumeRepository, type ProfileFields } from '../repositories/resume.repository'
import { ResumeLlmService } from './resume-llm.service'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'
import type { UpdateProfileDto } from '../dto/update-profile.dto'
import type { WorkHistoryItem } from '../schemas/parsed-resume.schema'
import { buildProfileEmbeddingText, computeYearsOfExperience } from '../utils/profile.utils'

/** Below this, the PDF is almost certainly a scan/image with no text layer. */
const MIN_TEXT_CHARS = 200

@Injectable()
export class ResumeParserService {
  private readonly logger = new Logger(ResumeParserService.name)
  /** userId -> whether another recompute was requested while one was running */
  private readonly recomputes = new Map<string, boolean>()

  constructor(
    private readonly repo: ResumeRepository,
    private readonly llm: ResumeLlmService,
    private readonly normalizer: TaxonomyNormalizerService,
    private readonly embeddings: EmbeddingService,
    private readonly jobService: JobService,
  ) {}

  /**
   * PDF -> text -> structured profile (LLM) -> normalized skills -> embedding -> DB,
   * then re-scores every job against the new profile in the background.
   */
  async uploadResume(userId: string, file: { originalname: string; size: number; buffer: Buffer }) {
    if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('File is not a valid PDF')
    }

    const rawText = await this.extractText(file.buffer)
    const parsed = await this.llm.extract(rawText)

    const skills = this.normalizer.normalize(parsed.skills)
    const technologies = this.normalizer.normalize(parsed.technologies)
    const totalYoe = computeYearsOfExperience(parsed.workHistory) ?? parsed.totalYoe

    const embedding = await this.embed({
      targetRoles: parsed.targetRoles,
      summary: parsed.summary,
      skills,
      technologies,
      workHistory: parsed.workHistory,
    })

    const profile: ProfileFields = {
      name: parsed.name,
      email: parsed.email,
      phone: parsed.phone,
      location: parsed.location,
      linkedinUrl: parsed.linkedinUrl,
      githubUrl: parsed.githubUrl,
      portfolioUrl: parsed.portfolioUrl,
      summary: parsed.summary,
      totalYoe,
      skills,
      technologies,
      education: parsed.education,
      workHistory: parsed.workHistory,
      targetRoles: parsed.targetRoles,
      embedding,
      // salary / remote / target locations are user preferences: never overwritten by a re-upload
    }

    const saved = await this.repo.saveResumeAndProfile(
      userId,
      { filename: file.originalname, fileSize: file.size, rawText, parsedData: parsed },
      profile,
    )

    this.logger.log(
      `Parsed resume for user ${userId}: ${skills.length} skills, ${parsed.workHistory.length} roles, ${totalYoe ?? '?'} YOE`,
    )
    this.triggerRecompute(userId)

    return { ...saved, rescoring: true }
  }

  listResumes(userId: string) {
    return this.repo.listResumes(userId)
  }

  async getProfile(userId: string) {
    const profile = await this.repo.findProfile(userId)
    if (!profile) throw new NotFoundException('No profile yet. Upload a resume first.')
    return profile
  }

  /** Applies manual corrections; re-embeds if anything that feeds the embedding changed. */
  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const current = await this.getProfile(userId)

    const patch: Partial<ProfileFields> = {}
    if (dto.name !== undefined) patch.name = dto.name
    if (dto.location !== undefined) patch.location = dto.location
    if (dto.summary !== undefined) patch.summary = dto.summary
    if (dto.totalYoe !== undefined) patch.totalYoe = dto.totalYoe
    if (dto.skills !== undefined) patch.skills = this.normalizer.normalize(dto.skills)
    if (dto.technologies !== undefined)
      patch.technologies = this.normalizer.normalize(dto.technologies)
    if (dto.targetRoles !== undefined) patch.targetRoles = dto.targetRoles
    if (dto.targetLocations !== undefined) patch.targetLocations = dto.targetLocations
    if (dto.salaryMin !== undefined) patch.salaryMin = dto.salaryMin
    if (dto.salaryMax !== undefined) patch.salaryMax = dto.salaryMax
    if (dto.remotePreference !== undefined) patch.remotePreference = dto.remotePreference

    const affectsEmbedding = ['summary', 'skills', 'technologies', 'targetRoles'].some(
      (k) => k in patch,
    )
    if (affectsEmbedding) {
      patch.embedding = await this.embed({
        targetRoles: patch.targetRoles ?? current.targetRoles,
        summary: patch.summary !== undefined ? (patch.summary ?? null) : current.summary,
        skills: (patch.skills ?? current.skills) as string[],
        technologies: patch.technologies ?? current.technologies,
        workHistory: current.workHistory as WorkHistoryItem[],
      })
    }

    const updated = await this.repo.updateProfile(userId, patch)
    this.triggerRecompute(userId)
    return { profile: updated, rescoring: true }
  }

  private async extractText(buffer: Buffer): Promise<string> {
    let text: string
    try {
      text = (await pdfParse(buffer)).text
    } catch (err: any) {
      this.logger.warn(`pdf-parse failed: ${err.message}`)
      throw new BadRequestException('Could not read this PDF. Is it password-protected?')
    }
    const cleaned = text
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (cleaned.length < MIN_TEXT_CHARS) {
      throw new BadRequestException(
        'Almost no text found in this PDF. Scanned/image resumes are not supported — export it as a text PDF.',
      )
    }
    return cleaned
  }

  private async embed(input: Parameters<typeof buildProfileEmbeddingText>[0]): Promise<number[]> {
    try {
      return await this.embeddings.getEmbedding(buildProfileEmbeddingText(input), 'query')
    } catch (err: any) {
      this.logger.error(`Profile embedding failed: ${err.message}`)
      throw new ServiceUnavailableException(
        'Embedding service is unavailable. Is Ollama running with nomic-embed-text pulled?',
      )
    }
  }

  /**
   * Re-scores all jobs for this user without blocking the request. If a run is
   * already in progress, queues exactly one follow-up run.
   */
  private triggerRecompute(userId: string) {
    if (this.recomputes.has(userId)) {
      this.recomputes.set(userId, true)
      return
    }
    this.recomputes.set(userId, false)

    const run = async () => {
      do {
        this.recomputes.set(userId, false)
        try {
          const { processedCount } = await this.jobService.recomputeAllGlobalRanks(userId)
          this.logger.log(`Re-scored ${processedCount} jobs for user ${userId}`)
        } catch (err: any) {
          this.logger.error(`Background re-scoring failed: ${err.message}`)
        }
      } while (this.recomputes.get(userId))
      this.recomputes.delete(userId)
    }
    void run()
  }
}
