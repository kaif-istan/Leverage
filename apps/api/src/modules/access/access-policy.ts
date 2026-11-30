export type RegistrationMode = 'open' | 'invite' | 'closed'
export type UsageKind = 'tailor' | 'resume_upload'

export const USAGE_KINDS: readonly UsageKind[] = ['tailor', 'resume_upload']

/** Who may sign up, who is an admin, and how much each user may spend per day */
export interface AccessPolicy {
  registrationMode: RegistrationMode
  /** Lower-cased; admins skip invites and daily caps and can run crawls and bake-offs */
  adminEmails: string[]
  /** Actions allowed per user in any rolling 24 hours */
  limits: Record<UsageKind, number>
}

/** Injection token for the resolved AccessPolicy */
export const ACCESS_POLICY = Symbol('ACCESS_POLICY')

export const DEFAULT_LIMITS: Record<UsageKind, number> = { tailor: 10, resume_upload: 5 }

function limit(raw: string | undefined, fallback: number): number {
  const n = Number(raw)
  return raw !== undefined && raw.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : fallback
}

/** Reads the policy from env. Unknown or missing REGISTRATION_MODE means invite-only. */
export function readAccessPolicy(env: Record<string, string | undefined>): AccessPolicy {
  const mode = env['REGISTRATION_MODE']?.trim().toLowerCase()
  return {
    registrationMode: mode === 'open' || mode === 'closed' ? mode : 'invite',
    adminEmails: (env['ADMIN_EMAILS'] ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    limits: {
      tailor: limit(env['TAILOR_DAILY_LIMIT'], DEFAULT_LIMITS.tailor),
      resume_upload: limit(env['RESUME_UPLOAD_DAILY_LIMIT'], DEFAULT_LIMITS.resume_upload),
    },
  }
}

export function isAdminEmail(policy: AccessPolicy, email: string): boolean {
  return policy.adminEmails.includes(email.trim().toLowerCase())
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** XXXX-XXXX from an unambiguous alphabet (no 0/O, 1/I/L) */
export function newInviteCode(randomInt: (max: number) => number): string {
  const chars = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

/** Accepts codes typed in any case, with or without the dash or stray spaces */
export function normalizeInviteCode(raw: string | undefined): string {
  const compact = (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return compact.length === 8 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : compact
}

/** "3 hours" / "1 hour" / "25 minutes" until a usage slot frees up */
export function describeWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`
  const hours = Math.ceil(minutes / 60)
  return `${hours} hour${hours === 1 ? '' : 's'}`
}
