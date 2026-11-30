import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import { and, eq, isNull } from 'drizzle-orm'
import { DRIZZLE_TOKEN, type DrizzleDB } from '../../database/database.module'
import { inviteCodes, users, userPreferences } from '../../database/schema'
import type { JwtPayload, LoginResponse } from '@job-hunter/shared'
import {
  ACCESS_POLICY,
  isAdminEmail,
  normalizeInviteCode,
  type AccessPolicy,
  type RegistrationMode,
} from '../access/access-policy'

export interface RegisterInput {
  email: string
  password: string
  name: string
  inviteCode?: string | undefined
}

/** Emails are matched case-insensitively */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DRIZZLE_TOKEN) private readonly db: DrizzleDB,
    private readonly jwtService: JwtService,
    @Inject(ACCESS_POLICY) private readonly policy: AccessPolicy,
  ) {}

  async validateUser(email: string, password: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1)
    if (!user || !user.passwordHash) return null

    const isValid = await bcrypt.compare(password, user.passwordHash)
    if (!isValid) return null

    return user
  }

  async login(userId: string, email: string, name: string): Promise<LoginResponse> {
    const payload: JwtPayload = { sub: userId, email }
    const accessToken = this.jwtService.sign(payload)

    return {
      accessToken,
      user: { id: userId, email, name },
    }
  }

  async findUserById(id: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, id)).limit(1)
    return user ?? null
  }

  isAdmin(email: string): boolean {
    return isAdminEmail(this.policy, email)
  }

  get registrationMode(): RegistrationMode {
    return this.policy.registrationMode
  }

  /**
   * Creates an account. In invite mode a single-use code is claimed in the
   * same transaction, so a failed claim leaves no account behind. Admin
   * emails never need a code, which is how the owner bootstraps a fresh deploy.
   */
  async register(input: RegisterInput) {
    const mode = this.policy.registrationMode
    const email = normalizeEmail(input.email)
    const admin = isAdminEmail(this.policy, email)
    if (mode === 'closed' && !admin) {
      throw new ForbiddenException('Sign-ups are closed right now.')
    }
    const needsInvite = mode === 'invite' && !admin
    const code = normalizeInviteCode(input.inviteCode)
    if (needsInvite && !code) {
      throw new BadRequestException('An invite code is required to sign up during the beta.')
    }

    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1)
    if (existing) throw new ConflictException('An account with this email already exists.')

    const passwordHash = await bcrypt.hash(input.password, 12)

    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email, passwordHash, name: input.name.trim() })
        .returning()
      if (!user) throw new UnauthorizedException('User creation failed')

      if (needsInvite) {
        const claimed = await tx
          .update(inviteCodes)
          .set({ usedBy: user.id, usedAt: new Date() })
          .where(and(eq(inviteCodes.code, code), isNull(inviteCodes.usedAt)))
          .returning({ code: inviteCodes.code })
        if (!claimed.length) {
          throw new BadRequestException('That invite code is invalid or has already been used.')
        }
      }

      await tx.insert(userPreferences).values({ userId: user.id }).onConflictDoNothing()
      return user
    })
  }
}
