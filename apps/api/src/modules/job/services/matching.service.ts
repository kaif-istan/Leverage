import { Injectable, Logger } from '@nestjs/common'
import { JobMatchRepository } from '../repositories/job-match.repository'
import { JobRepository } from '../repositories/job.repository'
import { LocationType, SeniorityLevel } from '@job-hunter/shared'
import { TaxonomyNormalizerService } from '../../skills/taxonomy-normalizer.service'

/** Titles that are engineering/technical roles (vs. sales, design, ops...) */
const TECH_TITLE_RE =
  /\b(engineer(?:ing)?|developer|dev|swe|sre|devops|architect|programmer|scientist|machine learning|ml|ai|backend|back-end|frontend|front-end|full[\s-]?stack|software|infrastructure|platform)\b/i

/**
 * Technical-sounding titles that aren't product software engineering: support,
 * enterprise-IT/CRM, pre-sales, implementation. Discounted for developer targets.
 */
const ADJACENT_TITLE_RE =
  /\b(support|salesforce|servicenow|workday|netsuite|sap|presales|pre-sales|sales engineer|solutions? (?:engineer|architect|consultant)|applications engineer|implementation|business systems?|people systems?|it systems?|gtm|revops|partner (?:deployed |solutions? )?engineer|it (?:engineer|administrator|support)|helpdesk|help desk|customer|field engineer|deployment strategist)\b/i
const ADJACENT_ROLE_FACTOR = 0.6

const INTERN_RE = /\b(intern|internship|apprentice|co-?op)\b/i
const INTERN_FACTOR = 0.3

/** Keyword score for a job whose description names no recognizable tech skills */
const NO_SKILLS_KEYWORD_SCORE = 0.2

/**
 * Smoothing for skill overlap: each list behaves as if it had SMOOTHING_K extra
 * skills matched at SMOOTHING_PRIOR, so "2 of 2" (≈0.7) can't beat a strong
 * "6 of 8" just because the description happened to name fewer skills.
 */
const SMOOTHING_K = 2
const SMOOTHING_PRIOR = 0.4

/** Multiplier when the candidate targets engineering roles and the job isn't one */
const ROLE_MISMATCH_FACTOR = 0.5

// Seniority ranking mapping for distance calculations
const SENIORITY_RANKS: Record<string, number> = {
  intern: 0,
  junior: 1,
  mid: 2,
  senior: 3,
  staff: 4,
  director: 5,
  unknown: -1,
}

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name)

  constructor(
    private readonly jobMatchRepo: JobMatchRepository,
    private readonly jobRepo: JobRepository,
    private readonly taxonomy: TaxonomyNormalizerService,
  ) {}

  /**
   * Evaluates the hybrid matching metrics for a candidate profile against a job.
   */
  async computeMatchScore(jobId: string, profile: any): Promise<any> {
    const job = await this.jobRepo.findJobById(jobId)
    if (!job) {
      this.logger.warn(`Cannot match. Job ${jobId} not found.`)
      return null
    }

    // 1. Semantic Match (60% weight)
    let semanticScore = 0.5
    if (profile.embedding && job.embedding) {
      semanticScore = await this.jobMatchRepo.calculateSemanticScore(job.id, profile.embedding)
    }

    // 2. Keyword Match (40% weight)
    const { keywordScore, matchedSkills, missingRequiredSkills, missingPreferredSkills } =
      this.calculateKeywordMatch(job, profile)

    // Composite Match Score, discounted when the role family or level doesn't fit
    const roleFitScore = this.calculateRoleFit(job.title, profile.targetRoles)
    const roleTypeFactor = this.calculateRoleTypeFactor(
      job.title,
      profile.targetRoles,
      profile.totalYoe,
    )
    const overallScore = (semanticScore * 0.6 + keywordScore * 0.4) * roleFitScore * roleTypeFactor

    // 3. Seniority Score (0-1)
    const seniorityScore = this.calculateSeniorityScore(
      job.seniorityLevel,
      profile.targetRoles,
      profile.totalYoe,
    )

    // 4. Location Score (0-1)
    const locationScore = this.calculateLocationScore(
      job.locationType,
      profile.remotePreference || 'any',
    )

    // 5. Freshness Score (0-1)
    const freshnessScore = this.calculateFreshnessScore(job.postedAt || job.scrapedAt)

    // Match Reasons Template list
    const matchReasons = [
      {
        factor: 'Semantic Match',
        score: Math.round(semanticScore * 100),
        description:
          semanticScore >= 0.85
            ? 'Exceptional career trajectory & description semantic alignment.'
            : semanticScore >= 0.7
              ? 'Strong functional equivalence to your profile qualifications.'
              : 'Moderate alignment to your professional background.',
      },
      {
        factor: 'Keyword Match',
        score: Math.round(keywordScore * 100),
        description: `Matched ${matchedSkills.length} technical skills / technologies.`,
      },
      ...(roleTypeFactor < 1
        ? [
            {
              factor: 'Role Type',
              score: Math.round(roleTypeFactor * 100),
              description: INTERN_RE.test(job.title ?? '')
                ? 'Internship, below your experience level.'
                : 'Support / IT / pre-sales role rather than product engineering.',
            },
          ]
        : []),
      ...(roleFitScore < 1
        ? [
            {
              factor: 'Role Fit',
              score: Math.round(roleFitScore * 100),
              description: 'Not an engineering role, unlike your target roles.',
            },
          ]
        : []),
      {
        factor: 'Seniority Check',
        score: Math.round(seniorityScore * 100),
        description:
          seniorityScore >= 0.9
            ? 'Matches your target seniority specifications.'
            : 'Slight seniority rank variance relative to your profile.',
      },
    ]

    return {
      overallScore,
      semanticScore,
      keywordScore,
      roleFitScore,
      roleTypeFactor,
      seniorityScore,
      locationScore,
      freshnessScore,
      matchedSkills,
      missingRequiredSkills,
      missingPreferredSkills,
      matchReasons,
    }
  }

  /**
   * Performs set intersection between candidate skills and job skill requirements.
   */
  private calculateKeywordMatch(job: any, profile: any) {
    const candidateSkills: string[] = (profile.skills || []).map((s: any) =>
      typeof s === 'string' ? s.toLowerCase() : s.name.toLowerCase(),
    )
    const candidateTech: string[] = (profile.technologies || []).map((t: string) => t.toLowerCase())

    // Lowercase set of the candidate's skills plus everything they imply
    // (OpenTelemetry → Observability, GitHub Actions → GitHub, Next.js → React…)
    const candidateSet = new Set(
      this.taxonomy.withImplied([...candidateSkills, ...candidateTech]).map((s) => s.toLowerCase()),
    )

    const jobRequired = (job.requiredSkills || []).map((s: string) => s.toLowerCase())
    const jobPreferred = (job.preferredSkills || []).map((s: string) => s.toLowerCase())
    const jobTech = (job.technologies || []).map((t: string) => t.toLowerCase())

    const matchedRequired = (job.requiredSkills || []).filter((s: string) =>
      candidateSet.has(s.toLowerCase()),
    )
    const matchedPreferred = (job.preferredSkills || []).filter((s: string) =>
      candidateSet.has(s.toLowerCase()),
    )
    const matchedTech = (job.technologies || []).filter((t: string) =>
      candidateSet.has(t.toLowerCase()),
    )

    const missingRequired = (job.requiredSkills || []).filter(
      (s: string) => !candidateSet.has(s.toLowerCase()),
    )
    const missingPreferred = (job.preferredSkills || []).filter(
      (s: string) => !candidateSet.has(s.toLowerCase()),
    )

    // Weighted overlap (70% required, 15% preferred, 15% tech stack), computed only
    // over the lists the job actually has. An empty list used to count as a perfect
    // 1.0, which made non-technical roles (no skills listed) look like ideal matches.
    const parts: Array<[number, number, number]> = [
      [matchedRequired.length, jobRequired.length, 0.7],
      [matchedPreferred.length, jobPreferred.length, 0.15],
      [matchedTech.length, jobTech.length, 0.15],
    ]
    const present = parts.filter(([, total]) => total > 0)
    const weightSum = present.reduce((acc, [, , w]) => acc + w, 0)
    const keywordScore =
      present.length === 0
        ? NO_SKILLS_KEYWORD_SCORE
        : present.reduce(
            (acc, [hit, total, w]) =>
              acc + ((hit + SMOOTHING_PRIOR * SMOOTHING_K) / (total + SMOOTHING_K)) * w,
            0,
          ) / weightSum

    return {
      keywordScore: Math.min(1.0, Math.max(0.0, keywordScore)),
      matchedSkills: Array.from(new Set([...matchedRequired, ...matchedPreferred, ...matchedTech])),
      missingRequiredSkills: missingRequired,
      missingPreferredSkills: missingPreferred,
    }
  }

  /**
   * 1.0 when the job is in the candidate's role family, ROLE_MISMATCH_FACTOR when
   * they target engineering roles and the job title isn't technical.
   */
  private calculateRoleFit(
    jobTitle: string | null | undefined,
    targetRoles: string[] | null | undefined,
  ): number {
    const roles = targetRoles ?? []
    const targetsEngineering = roles.length === 0 || roles.some((r) => TECH_TITLE_RE.test(r))
    if (!targetsEngineering) return 1.0
    return TECH_TITLE_RE.test(jobTitle ?? '') ? 1.0 : ROLE_MISMATCH_FACTOR
  }

  /**
   * Discounts support/IT/pre-sales titles for candidates targeting developer
   * roles (unless they target those themselves), and internships for anyone
   * with a year or more of experience.
   */
  private calculateRoleTypeFactor(
    jobTitle: string | null | undefined,
    targetRoles: string[] | null | undefined,
    yoe: number | null | undefined,
  ): number {
    const title = jobTitle ?? ''
    let factor = 1.0
    if (INTERN_RE.test(title) && (yoe ?? 0) >= 1) factor *= INTERN_FACTOR
    const targetsAdjacent = (targetRoles ?? []).some((r) => ADJACENT_TITLE_RE.test(r))
    if (!targetsAdjacent && ADJACENT_TITLE_RE.test(title)) factor *= ADJACENT_ROLE_FACTOR
    return factor
  }

  /**
   * Calculates seniority fit score.
   */
  private calculateSeniorityScore(
    jobLevel: string | null | undefined,
    targetRoles: string[] | null | undefined,
    yoe: number | null | undefined,
  ): number {
    const levelKey = (jobLevel || '').toLowerCase()
    const jobRank =
      SENIORITY_RANKS[levelKey] !== undefined
        ? SENIORITY_RANKS[levelKey]!
        : SENIORITY_RANKS.unknown!
    const years = yoe || 0

    // Fallback: estimate candidate rank based on years of experience
    let candidateRank = SENIORITY_RANKS.mid!
    if (years < 2) candidateRank = SENIORITY_RANKS.junior!
    else if (years >= 8) candidateRank = SENIORITY_RANKS.staff!
    else if (years >= 5) candidateRank = SENIORITY_RANKS.senior!

    // Also look at target roles to see if candidate targets senior
    const roles = targetRoles || []
    const lowercaseRoles = roles.map((r) => r.toLowerCase())
    if (lowercaseRoles.some((r) => r.includes('lead') || r.includes('manager'))) {
      candidateRank = Math.max(candidateRank, SENIORITY_RANKS.staff!)
    }

    if (jobRank === -1 || candidateRank === -1) {
      return 0.5 // neutral
    }

    const diff = Math.abs(jobRank - candidateRank)
    // 0.3 penalty per level difference, capped at 0.9 max penalty
    return Math.max(0.1, 1.0 - diff * 0.3)
  }

  /**
   * Calculates location fit score.
   */
  private calculateLocationScore(jobLocType: string, pref: string): number {
    const jobType = jobLocType.toLowerCase()
    const preference = pref.toLowerCase()

    if (preference === 'any') return 1.0

    if (preference === 'remote') {
      if (jobType === 'remote') return 1.0
      if (jobType === 'hybrid') return 0.5
      return 0.0 // onsite gets 0
    }

    if (preference === 'hybrid') {
      if (jobType === 'hybrid') return 1.0
      if (jobType === 'remote') return 0.7
      return 0.3
    }

    if (preference === 'onsite') {
      if (jobType === 'onsite') return 1.0
      if (jobType === 'hybrid') return 0.6
      return 0.2
    }

    return 0.5
  }

  /**
   * Calculates freshness score.
   */
  private calculateFreshnessScore(datePosted: Date | null): number {
    if (!datePosted) return 0.5

    const diffMs = Date.now() - new Date(datePosted).getTime()
    const hours = diffMs / (1000 * 60 * 60)

    if (hours <= 24) return 1.0
    if (hours <= 72) return 0.8
    if (hours <= 168) return 0.6 // 7 days
    if (hours <= 336) return 0.4 // 14 days
    return 0.2
  }
}
