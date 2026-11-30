import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common'
import { and, count, eq, gte, min } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../database/database.module'
import { usageEvents } from '../../database/schema'
import {
  ACCESS_POLICY,
  USAGE_KINDS,
  describeWait,
  isAdminEmail,
  type AccessPolicy,
  type UsageKind,
} from './access-policy'

const DAY_MS = 24 * 60 * 60 * 1000

const LABELS: Record<UsageKind, string> = {
  tailor: 'tailorings',
  resume_upload: 'resume uploads',
}

export interface MeteredUser {
  id: string
  email: string
}

export interface UsageLine {
  used: number
  /** null for admins: no cap */
  limit: number | null
  /** When the oldest counted action drops out of the 24-hour window */
  resetsAt: string | null
}

/**
 * Per-user rolling 24-hour caps. The free LLM tier is shared by every user,
 * so one heavy user must not be able to burn everyone's quota.
 */
@Injectable()
export class UsageService {
  constructor(
    @Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB,
    @Inject(ACCESS_POLICY) private readonly policy: AccessPolicy,
  ) {}

  /**
   * Counts the action against the user's cap, runs it, and refunds the slot
   * if it fails, so provider outages don't eat anyone's allowance.
   */
  async meter<T>(user: MeteredUser, kind: UsageKind, run: () => Promise<T>): Promise<T> {
    const eventId = await this.consume(user, kind)
    try {
      return await run()
    } catch (err) {
      await this.db.delete(usageEvents).where(eq(usageEvents.id, eventId))
      throw err
    }
  }

  /** Records one action, or throws 429 when the user is at their cap. Returns the event id. */
  async consume(user: MeteredUser, kind: UsageKind): Promise<string> {
    if (!isAdminEmail(this.policy, user.email)) {
      const limit = this.policy.limits[kind]
      const { used, oldest } = await this.window(user.id, kind)
      if (used >= limit) {
        const wait = oldest ? describeWait(oldest.getTime() + DAY_MS - Date.now()) : '24 hours'
        throw new HttpException(
          `Daily limit reached: ${limit} ${LABELS[kind]} per 24 hours during the beta. Try again in ${wait}.`,
          HttpStatus.TOO_MANY_REQUESTS,
        )
      }
    }
    const [event] = await this.db
      .insert(usageEvents)
      .values({ userId: user.id, kind })
      .returning({ id: usageEvents.id })
    return event!.id
  }

  /** What the user has used and has left, per metered action */
  async summary(user: MeteredUser): Promise<{ admin: boolean } & Record<UsageKind, UsageLine>> {
    const admin = isAdminEmail(this.policy, user.email)
    const lines = await Promise.all(
      USAGE_KINDS.map(async (kind) => {
        const { used, oldest } = await this.window(user.id, kind)
        const line: UsageLine = {
          used,
          limit: admin ? null : this.policy.limits[kind],
          resetsAt: oldest ? new Date(oldest.getTime() + DAY_MS).toISOString() : null,
        }
        return [kind, line] as const
      }),
    )
    return { admin, ...(Object.fromEntries(lines) as Record<UsageKind, UsageLine>) }
  }

  private async window(userId: string, kind: UsageKind) {
    const since = new Date(Date.now() - DAY_MS)
    const [row] = await this.db
      .select({ used: count(), oldest: min(usageEvents.createdAt) })
      .from(usageEvents)
      .where(
        and(
          eq(usageEvents.userId, userId),
          eq(usageEvents.kind, kind),
          gte(usageEvents.createdAt, since),
        ),
      )
    return { used: Number(row?.used ?? 0), oldest: row?.oldest ? new Date(row.oldest) : null }
  }
}
