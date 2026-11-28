import { Injectable, Inject } from '@nestjs/common'
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../../database/database.module'
import { candidateProfiles, resumes } from '../../../database/schema'

type ProfileInsert = typeof candidateProfiles.$inferInsert
export type ProfileFields = Omit<
  ProfileInsert,
  'id' | 'userId' | 'createdAt' | 'updatedAt' | 'version'
>

// Every profile column except the 768-float embedding, which never needs to leave the API.
const { embedding: _embedding, ...profileColumns } = getTableColumns(candidateProfiles)

@Injectable()
export class ResumeRepository {
  constructor(@Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB) {}

  /**
   * In one transaction: deactivates previous resumes, stores the new one as the
   * active baseline, and upserts the candidate profile from it.
   */
  async saveResumeAndProfile(
    userId: string,
    resume: { filename: string; fileSize: number; rawText: string; parsedData: unknown },
    profile: ProfileFields,
  ) {
    return this.db.transaction(async (tx) => {
      await tx
        .update(resumes)
        .set({ isActive: false, updatedAt: new Date() })
        .where(and(eq(resumes.userId, userId), eq(resumes.isActive, true)))

      const [resumeRow] = await tx
        .insert(resumes)
        .values({
          userId,
          filename: resume.filename,
          // Parsed in memory, never written to disk (single-user system).
          filePath: `memory://${resume.filename}`,
          fileSize: resume.fileSize,
          mimeType: 'application/pdf',
          rawText: resume.rawText,
          parsedData: resume.parsedData,
          isActive: true,
        })
        .returning({
          id: resumes.id,
          filename: resumes.filename,
          fileSize: resumes.fileSize,
          isActive: resumes.isActive,
          createdAt: resumes.createdAt,
        })

      const [profileRow] = await tx
        .insert(candidateProfiles)
        .values({ userId, ...profile })
        .onConflictDoUpdate({
          target: candidateProfiles.userId,
          set: {
            ...profile,
            version: sql`${candidateProfiles.version} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning(profileColumns)

      return { resume: resumeRow!, profile: profileRow! }
    })
  }

  async listResumes(userId: string) {
    return this.db
      .select({
        id: resumes.id,
        filename: resumes.filename,
        fileSize: resumes.fileSize,
        isActive: resumes.isActive,
        createdAt: resumes.createdAt,
      })
      .from(resumes)
      .where(eq(resumes.userId, userId))
      .orderBy(desc(resumes.createdAt))
  }

  /** Profile without the embedding (for API responses). */
  async findProfile(userId: string) {
    const [row] = await this.db
      .select(profileColumns)
      .from(candidateProfiles)
      .where(eq(candidateProfiles.userId, userId))
      .limit(1)
    return row ?? null
  }

  async updateProfile(userId: string, patch: Partial<ProfileFields>) {
    const [row] = await this.db
      .update(candidateProfiles)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(candidateProfiles.userId, userId))
      .returning(profileColumns)
    return row ?? null
  }
}
