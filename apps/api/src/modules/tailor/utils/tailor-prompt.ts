import type { ChatMessage } from '../../llm/llm-client.service'
import { AI_WORDS } from '../judge/resume-judge'

export const MAX_DESCRIPTION_CHARS = 6000

export interface PromptEntry {
  id: string
  section: string
  title: string
  subtitle: string
  bullets: Array<{ id: string; text: string }>
}

export interface RetryFeedback {
  /** Job keywords the candidate has that bullets don't show yet */
  underusedKeywords: string[]
  /** Rewrites the judge found vague or padded */
  flaggedBullets: string[]
  /** Judge findings to fix, in plain words */
  problems: string[]
}

export interface TailorContext {
  candidateName: string
  summary: string | null
  entries: PromptEntry[]
  skills: string[]
  job: { title: string; companyName: string; descriptionText: string }
  matchedSkills: string[]
  missingSkills: string[]
  /** The candidate's own cover letter, as a tone reference */
  coverExample: string | null
  feedback?: RetryFeedback | undefined
}

const SYSTEM_PROMPT = `You tailor a job seeker's resume and cover letter to one job. Respond with a single JSON object and nothing else.

JSON shape:
{
  "summary": string,                 // the summary rewritten for this job, 2-3 sentences
  "bullets": [{
    "id": string,                    // id of a resume bullet below, e.g. "E1.B2"
    "rewritten": string              // that bullet reworded for this job
  }],
  "coverLetterParagraphs": string[], // 3 or 4 body paragraphs only: no greeting, no sign-off, no placeholders
  "keywordsUsed": string[]           // job keywords you worked in, each one taken from the posting
}

Hard rules, never break them:
- Use only facts from the resume. Never invent employers, projects, metrics, numbers, team sizes or skills.
- A rewritten bullet keeps every number, tool and outcome of its original and adds none. Reorder and reword it so what this job cares about comes first, in the job's own terms. Keep roughly the original length.
- Rewrite only the 4 to 8 bullets where it helps; leave the rest out of "bullets".
- Never claim a skill listed under "Skills the candidate does NOT have".
- Write plainly, like a strong engineer would. No em dashes. Never use these words: ${AI_WORDS.slice(0, 18).join(', ')}.
- The summary may only use numbers that already appear in the resume.
- The cover letter uses the exact role title given under "Role", names the company, and ties 2 or 3 real achievements to the job's needs. Credit each achievement to the employer or project it is listed under, never another one.
- If the candidate's own cover letter is given, match its voice only. It was written for a different company and role: never reuse its company, title or claims.`

export function buildTailorMessages(ctx: TailorContext): ChatMessage[] {
  const lines: string[] = ['## Resume', `Name: ${ctx.candidateName || 'The candidate'}`]
  if (ctx.summary) lines.push(`Summary: ${ctx.summary}`)
  if (ctx.skills.length) lines.push(`Skills: ${ctx.skills.join(', ')}`)
  for (const e of ctx.entries) {
    if (!e.bullets.length) continue
    lines.push(
      '',
      `[${e.section}] ${e.title}${e.subtitle && e.subtitle !== e.title ? `, ${e.subtitle}` : ''}`,
    )
    for (const b of e.bullets) lines.push(`${b.id}: ${b.text}`)
  }

  const { job } = ctx
  lines.push('', '## Job', `Role: ${job.title}`, `Company: ${job.companyName}`)
  if (ctx.matchedSkills.length)
    lines.push(`Skills the candidate has: ${ctx.matchedSkills.join(', ')}`)
  if (ctx.missingSkills.length) {
    lines.push(`Skills the candidate does NOT have: ${ctx.missingSkills.join(', ')}`)
  }
  lines.push('Posting:', '"""', job.descriptionText.slice(0, MAX_DESCRIPTION_CHARS), '"""')

  if (ctx.coverExample) {
    lines.push(
      '',
      "## The candidate's own cover letter (match its voice, don't copy it)",
      ctx.coverExample,
    )
  }

  const f = ctx.feedback
  if (f) {
    lines.push('', '## Your previous attempt was rejected. Fix this:')
    for (const p of f.problems) lines.push(`- ${p}`)
    if (f.underusedKeywords.length) {
      lines.push(
        `- These job keywords are real skills of the candidate but no bullet shows them. Work them into bullets that already describe that work: ${f.underusedKeywords.join(', ')}`,
      )
    }
    for (const b of f.flaggedBullets) lines.push(`- Too vague or padded, make it concrete: "${b}"`)
  }

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') },
  ]
}
