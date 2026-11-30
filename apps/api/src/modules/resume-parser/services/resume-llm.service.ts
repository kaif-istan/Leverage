import { Injectable } from '@nestjs/common'
import { LlmClientService } from '../../llm/llm-client.service'
import { parsedResumeSchema, type ParsedResume } from '../schemas/parsed-resume.schema'

const nullableString = { type: ['string', 'null'] }
const stringArray = { type: 'array', items: { type: 'string' } }

/**
 * JSON schema passed to Ollama's structured-output mode, which constrains the
 * local model's decoding so it can only emit this shape. (Zod still validates.)
 */
const RESUME_JSON_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    email: { type: 'string' },
    phone: nullableString,
    location: nullableString,
    linkedinUrl: nullableString,
    githubUrl: nullableString,
    portfolioUrl: nullableString,
    summary: nullableString,
    totalYoe: { type: ['number', 'null'] },
    skills: stringArray,
    technologies: stringArray,
    targetRoles: stringArray,
    workHistory: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          company: { type: 'string' },
          title: { type: 'string' },
          location: nullableString,
          startDate: nullableString,
          endDate: nullableString,
          isCurrent: { type: 'boolean' },
          highlights: stringArray,
        },
        required: ['company', 'title', 'startDate', 'endDate', 'isCurrent', 'highlights'],
      },
    },
    education: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          institution: { type: 'string' },
          degree: nullableString,
          field: nullableString,
          startYear: { type: ['integer', 'null'] },
          endYear: { type: ['integer', 'null'] },
        },
        required: ['institution'],
      },
    },
  },
  required: ['name', 'email', 'skills', 'technologies', 'targetRoles', 'workHistory', 'education'],
}
const MAX_INPUT_CHARS = 20_000

const SYSTEM_PROMPT = `You extract structured data from resumes. Respond with a single JSON object and nothing else.

JSON shape:
{
  "name": string,
  "email": string,
  "phone": string | null,
  "location": string | null,
  "linkedinUrl": string | null,
  "githubUrl": string | null,
  "portfolioUrl": string | null,
  "summary": string | null,          // 2-3 sentence professional summary; write one from the resume if none is given
  "totalYoe": number | null,         // total professional years of experience, internships count
  "skills": string[],                // every skill, language, framework, tool and concept explicitly mentioned
  "technologies": string[],          // the concrete technologies subset (languages, frameworks, databases, cloud, tools)
  "targetRoles": string[],           // 2-4 job titles this person is best suited for next, based on recent experience
  "workHistory": [{
    "company": string,
    "title": string,
    "location": string | null,
    "startDate": string | null,      // "YYYY-MM"
    "endDate": string | null,        // "YYYY-MM"; null if current
    "isCurrent": boolean,
    "highlights": string[]           // bullet points, verbatim or lightly cleaned
  }],
  "education": [{
    "institution": string,
    "degree": string | null,
    "field": string | null,
    "startYear": number | null,
    "endYear": number | null
  }]
}

Rules:
- Only use information present in the resume. Never invent employers, dates, links or skills.
- Use null (or []) for anything missing.
- Most recent role first in workHistory.
- Keep skill names short and canonical ("React", not "React.js framework").`

@Injectable()
export class ResumeLlmService {
  constructor(private readonly llm: LlmClientService) {}

  extract(rawText: string): Promise<ParsedResume> {
    const today = new Date().toISOString().slice(0, 7)
    return this.llm.generateJson({
      task: 'resume parsing',
      jsonSchema: RESUME_JSON_SCHEMA,
      schema: parsedResumeSchema,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Today is ${today}.\n\nResume text:\n"""\n${rawText.slice(0, MAX_INPUT_CHARS)}\n"""`,
        },
      ],
    })
  }
}
