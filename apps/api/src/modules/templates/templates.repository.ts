import { Inject, Injectable } from '@nestjs/common'
import { and, eq } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../database/database.module'
import { latexTemplates } from '../../database/schema'

export type TemplateKind = (typeof latexTemplates.$inferSelect)['kind']

@Injectable()
export class TemplatesRepository {
  constructor(@Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB) {}

  async find(userId: string, kind: TemplateKind) {
    const [row] = await this.db
      .select({
        kind: latexTemplates.kind,
        source: latexTemplates.source,
        filename: latexTemplates.filename,
        updatedAt: latexTemplates.updatedAt,
      })
      .from(latexTemplates)
      .where(and(eq(latexTemplates.userId, userId), eq(latexTemplates.kind, kind)))
      .limit(1)
    return row ?? null
  }

  async list(userId: string) {
    return this.db
      .select({
        kind: latexTemplates.kind,
        filename: latexTemplates.filename,
        updatedAt: latexTemplates.updatedAt,
      })
      .from(latexTemplates)
      .where(eq(latexTemplates.userId, userId))
  }

  async upsert(userId: string, kind: TemplateKind, source: string, filename: string | null) {
    const [row] = await this.db
      .insert(latexTemplates)
      .values({ userId, kind, source, filename })
      .onConflictDoUpdate({
        target: [latexTemplates.userId, latexTemplates.kind],
        set: { source, filename, updatedAt: new Date() },
      })
      .returning({
        kind: latexTemplates.kind,
        filename: latexTemplates.filename,
        updatedAt: latexTemplates.updatedAt,
      })
    return row!
  }

  async remove(userId: string, kind: TemplateKind): Promise<boolean> {
    const rows = await this.db
      .delete(latexTemplates)
      .where(and(eq(latexTemplates.userId, userId), eq(latexTemplates.kind, kind)))
      .returning({ kind: latexTemplates.kind })
    return rows.length > 0
  }
}
