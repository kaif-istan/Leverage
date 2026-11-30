import {
  describeWait,
  isAdminEmail,
  newInviteCode,
  normalizeInviteCode,
  readAccessPolicy,
} from './access-policy'

describe('readAccessPolicy', () => {
  it('defaults to invite-only with no admins and the default caps', () => {
    expect(readAccessPolicy({})).toEqual({
      registrationMode: 'invite',
      adminEmails: [],
      limits: { tailor: 10, resume_upload: 5 },
    })
  })

  it('reads mode, admins and caps from env', () => {
    expect(
      readAccessPolicy({
        REGISTRATION_MODE: ' Open ',
        ADMIN_EMAILS: ' Kaif@X.com, ,b@y.com ',
        TAILOR_DAILY_LIMIT: '3',
        RESUME_UPLOAD_DAILY_LIMIT: '0',
      }),
    ).toEqual({
      registrationMode: 'open',
      adminEmails: ['kaif@x.com', 'b@y.com'],
      limits: { tailor: 3, resume_upload: 0 },
    })
    expect(readAccessPolicy({ REGISTRATION_MODE: 'closed' }).registrationMode).toBe('closed')
  })

  it('falls back on unknown modes and invalid caps', () => {
    const p = readAccessPolicy({
      REGISTRATION_MODE: 'everyone',
      TAILOR_DAILY_LIMIT: '-1',
      RESUME_UPLOAD_DAILY_LIMIT: ' ',
    })
    expect(p.registrationMode).toBe('invite')
    expect(p.limits).toEqual({ tailor: 10, resume_upload: 5 })
    expect(readAccessPolicy({ TAILOR_DAILY_LIMIT: '2.5' }).limits.tailor).toBe(10)
  })
})

it('isAdminEmail matches case-insensitively', () => {
  const p = readAccessPolicy({ ADMIN_EMAILS: 'kaif@x.com' })
  expect(isAdminEmail(p, ' KAIF@x.com')).toBe(true)
  expect(isAdminEmail(p, 'other@x.com')).toBe(false)
})

describe('invite codes', () => {
  it('generates XXXX-XXXX from the unambiguous alphabet', () => {
    let i = 0
    const code = newInviteCode(() => i++)
    expect(code).toBe('ABCD-EFGH')
    expect(newInviteCode((max) => max - 1)).toBe('9999-9999')
  })

  it('normalizes what people type', () => {
    expect(normalizeInviteCode(' abcd efgh ')).toBe('ABCD-EFGH')
    expect(normalizeInviteCode('ABCD-EFGH')).toBe('ABCD-EFGH')
    expect(normalizeInviteCode('abc')).toBe('ABC')
    expect(normalizeInviteCode(undefined)).toBe('')
  })
})

it('describeWait rounds up to minutes or hours', () => {
  expect(describeWait(0)).toBe('1 minute')
  expect(describeWait(25 * 60_000)).toBe('25 minutes')
  expect(describeWait(60 * 60_000)).toBe('1 hour')
  expect(describeWait(150 * 60_000)).toBe('3 hours')
})
