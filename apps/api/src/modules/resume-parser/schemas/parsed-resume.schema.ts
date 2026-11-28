import { z } from 'zod'

/**
 * Zod schema for the structured resume the LLM returns.
 * LLMs are loose with types (nulls for strings, numbers as strings), so every
 * field is lenient on input and normalized on output.
 */
const str = z
  .string()
  .nullish()
  .transform((v) => v?.trim() ?? '')

const optStr = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim() ? v.trim() : null))

const strArr = z
  .array(z.string().nullish())
  .nullish()
  .transform((v) => (v ?? []).map((s) => (s ?? '').trim()).filter((s) => s.length > 0))

const optNum = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined) return null
    const n = typeof v === 'string' ? parseFloat(v) : v
    return Number.isFinite(n) ? n : null
  })

export const workHistoryItemSchema = z.object({
  company: str,
  title: str,
  location: optStr,
  /** YYYY-MM */
  startDate: optStr,
  /** YYYY-MM, or null when current */
  endDate: optStr,
  isCurrent: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  highlights: strArr,
})

export const educationItemSchema = z.object({
  institution: str,
  degree: optStr,
  field: optStr,
  startYear: optNum,
  endYear: optNum,
})

export const parsedResumeSchema = z.object({
  name: str,
  email: str,
  phone: optStr,
  location: optStr,
  linkedinUrl: optStr,
  githubUrl: optStr,
  portfolioUrl: optStr,
  summary: optStr,
  totalYoe: optNum,
  skills: strArr,
  technologies: strArr,
  targetRoles: strArr,
  workHistory: z
    .array(workHistoryItemSchema)
    .nullish()
    .transform((v) => v ?? []),
  education: z
    .array(educationItemSchema)
    .nullish()
    .transform((v) => v ?? []),
})

export type ParsedResume = z.infer<typeof parsedResumeSchema>
export type WorkHistoryItem = z.infer<typeof workHistoryItemSchema>
