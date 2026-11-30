import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, sql } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../../database/database.module'
import { coverLetters, resumeTailoredVersions, resumes } from '../../../database/schema'

export interface SaveTailoringInput {
  userId: string
  jobId: string
  baseResumeId: string
  coverLetter: { text: string; latex: string | null; pdf: Buffer | null }
  resume: { latex: string; pdf: Buffer }
  /** Bullets, summary, judge verdict, warnings…; stored as content_json */
  content: Record<string, unknown>
  keywords: string[]
}

const coverJoin = sql`${coverLetters.id} = (${resumeTailoredVersions.contentJson}->>'coverLetterId')::uuid`

@Injectable()
export class TailorRepository {
  constructor(@Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB) {}

  async findActiveResumeId(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: resumes.id })
      .from(resumes)
      .where(and(eq(resumes.userId, userId), eq(resumes.isActive, true)))
      .orderBy(desc(resumes.createdAt))
      .limit(1)
    return row?.id ?? null
  }

  /** Stores the cover letter and the tailored resume (LaTeX + PDF) together. */
  async saveTailoring(input: SaveTailoringInput) {
    return this.db.transaction(async (tx) => {
      const [letter] = await tx
        .insert(coverLetters)
        .values({
          userId: input.userId,
          jobId: input.jobId,
          type: 'cover_letter',
          contentText: input.coverLetter.text,
          contentLatex: input.coverLetter.latex,
          contentPdf: input.coverLetter.pdf,
        })
        .returning({ id: coverLetters.id })

      const [version] = await tx
        .insert(resumeTailoredVersions)
        .values({
          userId: input.userId,
          baseResumeId: input.baseResumeId,
          jobId: input.jobId,
          contentJson: { ...input.content, coverLetterId: letter!.id },
          contentLatex: input.resume.latex,
          contentPdf: input.resume.pdf,
          addedKeywords: input.keywords,
        })
        .returning({ id: resumeTailoredVersions.id, createdAt: resumeTailoredVersions.createdAt })

      return version!
    })
  }

  /** The most recent tailoring for this job (without file contents). */
  async findLatest(userId: string, jobId: string) {
    const [row] = await this.db
      .select({
        id: resumeTailoredVersions.id,
        contentJson: resumeTailoredVersions.contentJson,
        addedKeywords: resumeTailoredVersions.addedKeywords,
        createdAt: resumeTailoredVersions.createdAt,
        coverLetterText: coverLetters.contentText,
        hasResumePdf: sql<boolean>`${resumeTailoredVersions.contentPdf} is not null`,
        hasCoverPdf: sql<boolean>`coalesce(${coverLetters.contentPdf} is not null, false)`,
      })
      .from(resumeTailoredVersions)
      .leftJoin(coverLetters, coverJoin)
      .where(
        and(eq(resumeTailoredVersions.userId, userId), eq(resumeTailoredVersions.jobId, jobId)),
      )
      .orderBy(desc(resumeTailoredVersions.createdAt))
      .limit(1)
    return row ?? null
  }

  /** LaTeX and PDF of the latest tailoring for this job. */
  async findFiles(userId: string, jobId: string) {
    const [row] = await this.db
      .select({
        contentJson: resumeTailoredVersions.contentJson,
        resumeLatex: resumeTailoredVersions.contentLatex,
        resumePdf: resumeTailoredVersions.contentPdf,
        coverLatex: coverLetters.contentLatex,
        coverPdf: coverLetters.contentPdf,
      })
      .from(resumeTailoredVersions)
      .leftJoin(coverLetters, coverJoin)
      .where(
        and(eq(resumeTailoredVersions.userId, userId), eq(resumeTailoredVersions.jobId, jobId)),
      )
      .orderBy(desc(resumeTailoredVersions.createdAt))
      .limit(1)
    return row ?? null
  }
}
