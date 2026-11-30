import { Inject, Injectable, NotFoundException } from '@nestjs/common'
import { randomInt } from 'crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../database/database.module'
import { inviteCodes, users } from '../../database/schema'
import { newInviteCode, normalizeInviteCode } from './access-policy'

/** Single-use invite codes for the closed beta */
@Injectable()
export class InviteService {
  constructor(@Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB) {}

  async create(createdBy: string, note?: string) {
    const [invite] = await this.db
      .insert(inviteCodes)
      .values({ code: newInviteCode(randomInt), note: note?.trim() || null, createdBy })
      .returning()
    return invite!
  }

  /** Newest first, with the email of whoever used each code */
  async list() {
    return this.db
      .select({
        code: inviteCodes.code,
        note: inviteCodes.note,
        createdAt: inviteCodes.createdAt,
        usedAt: inviteCodes.usedAt,
        usedBy: users.email,
      })
      .from(inviteCodes)
      .leftJoin(users, eq(inviteCodes.usedBy, users.id))
      .orderBy(desc(inviteCodes.createdAt))
  }

  /** Deletes an unused code */
  async revoke(code: string) {
    const deleted = await this.db
      .delete(inviteCodes)
      .where(and(eq(inviteCodes.code, normalizeInviteCode(code)), isNull(inviteCodes.usedAt)))
      .returning({ code: inviteCodes.code })
    if (!deleted.length) throw new NotFoundException('No unused invite with that code.')
    return { revoked: deleted[0]!.code }
  }
}
