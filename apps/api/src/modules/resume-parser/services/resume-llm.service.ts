import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosError } from 'axios'
import { parsedResumeSchema, type ParsedResume } from '../schemas/parsed-resume.schema'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

type ChatMessage = { role: 'system' | 'user'; content: string }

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
  private readonly logger = new Logger(ResumeLlmService.name)
  private readonly provider: 'ollama' | 'openai'
  private readonly apiKey: string
  private readonly openAiModel: string
  private readonly ollamaUrl: string
  private readonly ollamaModel: string
  private readonly ollamaTimeoutMs: number
  private readonly ollamaNumCtx: number

  constructor(config: ConfigService) {
    this.provider = config.get<'ollama' | 'openai'>('llm.provider', 'ollama')
    this.apiKey = config.get<string>('openai.apiKey', '')
    this.openAiModel = config.get<string>('openai.defaultModel', 'gpt-4o-mini')
    this.ollamaUrl = config.get<string>('ollama.baseUrl', 'http://localhost:11434')
    this.ollamaModel = config.get<string>('llm.ollamaModel', 'qwen2.5:7b')
    this.ollamaTimeoutMs = config.get<number>('llm.ollamaTimeoutMs', 300_000)
    this.ollamaNumCtx = config.get<number>('llm.ollamaNumCtx', 12_288)
  }

  async extract(rawText: string): Promise<ParsedResume> {
    if (this.provider === 'openai' && !this.apiKey) {
      throw new ServiceUnavailableException('OPENAI_API_KEY is not configured')
    }

    const today = new Date().toISOString().slice(0, 7)
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Today is ${today}.\n\nResume text:\n"""\n${rawText.slice(0, MAX_INPUT_CHARS)}\n"""`,
      },
    ]

    const started = Date.now()
    const content =
      this.provider === 'ollama'
        ? await this.callOllama(messages)
        : await this.callWithRetry(messages)
    const model = this.provider === 'ollama' ? this.ollamaModel : this.openAiModel
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    this.logger.log(`Resume parsed with ${model} in ${seconds}s`)

    let json: unknown
    try {
      json = JSON.parse(content)
    } catch {
      throw new UnprocessableEntityException('Resume parser returned invalid JSON')
    }

    const result = parsedResumeSchema.safeParse(json)
    if (!result.success) {
      this.logger.warn(`Resume JSON failed validation: ${result.error.message}`)
      throw new UnprocessableEntityException('Resume parser returned an unexpected structure')
    }
    return result.data
  }

  /** Local model via Ollama's /api/chat with schema-constrained JSON output. */
  private async callOllama(messages: ChatMessage[]): Promise<string> {
    try {
      const { data } = await axios.post(
        `${this.ollamaUrl}/api/chat`,
        {
          model: this.ollamaModel,
          messages,
          stream: false,
          format: RESUME_JSON_SCHEMA,
          options: { temperature: 0, num_ctx: this.ollamaNumCtx },
        },
        { timeout: this.ollamaTimeoutMs },
      )
      const content: unknown = data?.message?.content
      if (typeof content !== 'string' || !content) {
        throw new UnprocessableEntityException('Local model returned an empty response')
      }
      return content
    } catch (err) {
      if (err instanceof UnprocessableEntityException) throw err
      const axiosErr = err as AxiosError<any>
      const apiMessage: string = axiosErr.response?.data?.error ?? axiosErr.message
      this.logger.error(`Ollama resume parse failed: ${apiMessage}`)
      if (axiosErr.code === 'ECONNREFUSED') {
        throw new ServiceUnavailableException(
          `Ollama isn't running at ${this.ollamaUrl}. Start it, then retry.`,
        )
      }
      if (axiosErr.code === 'ECONNABORTED' || /timeout/i.test(axiosErr.message)) {
        throw new ServiceUnavailableException(
          `Local model took longer than ${Math.round(this.ollamaTimeoutMs / 1000)}s. Use a smaller model (OLLAMA_LLM_MODEL=qwen2.5:3b) or native Ollama instead of Docker.`,
        )
      }
      if (/not found/i.test(apiMessage)) {
        throw new ServiceUnavailableException(
          `Model "${this.ollamaModel}" isn't downloaded. Run: ollama pull ${this.ollamaModel}`,
        )
      }
      throw new ServiceUnavailableException(`Local resume parsing failed: ${apiMessage}`)
    }
  }

  private async callWithRetry(messages: ChatMessage[], attempts = 2): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { data } = await axios.post(
          OPENAI_URL,
          {
            model: this.openAiModel,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages,
          },
          {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            timeout: 60_000,
          },
        )
        const content: unknown = data?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content) {
          throw new UnprocessableEntityException('Resume parser returned an empty response')
        }
        return content
      } catch (err) {
        const status = (err as AxiosError).response?.status
        const retryable = status === undefined || status === 429 || status >= 500
        if (err instanceof UnprocessableEntityException || !retryable || attempt >= attempts) {
          if (err instanceof UnprocessableEntityException) throw err
          const apiMessage: string =
            (err as AxiosError<any>).response?.data?.error?.message ?? (err as Error).message
          this.logger.error(
            `OpenAI resume parse failed (status ${status ?? 'network'}): ${apiMessage}`,
          )
          throw new ServiceUnavailableException(describeOpenAiFailure(status, apiMessage))
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt))
      }
    }
  }
}

/** Turns an OpenAI failure into a message that says what to actually fix. */
function describeOpenAiFailure(status: number | undefined, apiMessage: string): string {
  if (status === 401)
    return 'OpenAI rejected the API key. Check OPENAI_API_KEY in .env and restart the API.'
  if (status === 429 && /quota|billing/i.test(apiMessage))
    return 'OpenAI account has no credits left. Add billing at platform.openai.com, then retry.'
  if (status === 429) return 'OpenAI rate limit hit. Wait a minute and retry.'
  if (status === 404 || (status === 400 && /model/i.test(apiMessage)))
    return `OpenAI model not available: ${apiMessage}. Check LLM_DEFAULT_MODEL in .env.`
  if (status === undefined)
    return 'Could not reach OpenAI (network error or timeout). Retry in a moment.'
  return `Resume parsing failed (OpenAI ${status}): ${apiMessage}`
}
