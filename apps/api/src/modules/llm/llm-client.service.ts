import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosError } from 'axios'
import type { ZodType, ZodTypeDef } from 'zod'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

export type ChatMessage = { role: 'system' | 'user'; content: string }

export interface JsonRequest<T> {
  /** Lower-case label used in logs and error messages, e.g. "resume parsing" */
  task: string
  messages: ChatMessage[]
  /** JSON schema that constrains Ollama's decoding to this shape */
  jsonSchema: object
  /** Zod schema that validates (and normalizes) the parsed result */
  schema: ZodType<T, ZodTypeDef, unknown>
  /** Sampling temperature, 0 for extraction (default), a little higher for writing */
  temperature?: number
}

/**
 * One place that talks to the configured LLM provider (local Ollama by default,
 * OpenAI when LLM_PROVIDER=openai) and turns failures into messages that say
 * what to fix. Callers get back a validated object.
 */
@Injectable()
export class LlmClientService {
  private readonly logger = new Logger(LlmClientService.name)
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

  /** Model name that will serve requests (stored alongside generated content). */
  get model(): string {
    return this.provider === 'ollama' ? this.ollamaModel : this.openAiModel
  }

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    if (this.provider === 'openai' && !this.apiKey) {
      throw new ServiceUnavailableException('OPENAI_API_KEY is not configured')
    }
    const temperature = req.temperature ?? 0

    const started = Date.now()
    const content =
      this.provider === 'ollama'
        ? await this.callOllama(req, temperature)
        : await this.callOpenAi(req, temperature)
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    this.logger.log(`${capitalize(req.task)} done with ${this.model} in ${seconds}s`)

    let json: unknown
    try {
      json = JSON.parse(content)
    } catch {
      throw new UnprocessableEntityException(`The model returned invalid JSON for ${req.task}`)
    }

    const result = req.schema.safeParse(json)
    if (!result.success) {
      this.logger.warn(`${capitalize(req.task)} JSON failed validation: ${result.error.message}`)
      throw new UnprocessableEntityException(
        `The model returned an unexpected structure for ${req.task}`,
      )
    }
    return result.data
  }

  /** Local model via Ollama's /api/chat with schema-constrained JSON output. */
  private async callOllama(req: JsonRequest<unknown>, temperature: number): Promise<string> {
    try {
      const { data } = await axios.post(
        `${this.ollamaUrl}/api/chat`,
        {
          model: this.ollamaModel,
          messages: req.messages,
          stream: false,
          format: req.jsonSchema,
          options: { temperature, num_ctx: this.ollamaNumCtx },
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
      this.logger.error(`Ollama ${req.task} failed: ${apiMessage}`)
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
      throw new ServiceUnavailableException(`Local ${req.task} failed: ${apiMessage}`)
    }
  }

  /** OpenAI JSON mode, retrying network errors, 429s and 5xx once. */
  private async callOpenAi(
    req: JsonRequest<unknown>,
    temperature: number,
    attempts = 2,
  ): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { data } = await axios.post(
          OPENAI_URL,
          {
            model: this.openAiModel,
            temperature,
            response_format: { type: 'json_object' },
            messages: req.messages,
          },
          {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            timeout: 60_000,
          },
        )
        const content: unknown = data?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content) {
          throw new UnprocessableEntityException('The model returned an empty response')
        }
        return content
      } catch (err) {
        if (err instanceof UnprocessableEntityException) throw err
        const status = (err as AxiosError).response?.status
        const retryable = status === undefined || status === 429 || status >= 500
        if (!retryable || attempt >= attempts) {
          const apiMessage: string =
            (err as AxiosError<any>).response?.data?.error?.message ?? (err as Error).message
          this.logger.error(
            `OpenAI ${req.task} failed (status ${status ?? 'network'}): ${apiMessage}`,
          )
          throw new ServiceUnavailableException(describeOpenAiFailure(req.task, status, apiMessage))
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt))
      }
    }
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Turns an OpenAI failure into a message that says what to actually fix. */
export function describeOpenAiFailure(
  task: string,
  status: number | undefined,
  apiMessage: string,
): string {
  if (status === 401)
    return 'OpenAI rejected the API key. Check OPENAI_API_KEY in .env and restart the API.'
  if (status === 429 && /quota|billing/i.test(apiMessage))
    return 'OpenAI account has no credits left. Add billing at platform.openai.com, then retry.'
  if (status === 429) return 'OpenAI rate limit hit. Wait a minute and retry.'
  if (status === 404 || (status === 400 && /model/i.test(apiMessage)))
    return `OpenAI model not available: ${apiMessage}. Check LLM_DEFAULT_MODEL in .env.`
  if (status === undefined)
    return 'Could not reach OpenAI (network error or timeout). Retry in a moment.'
  return `${capitalize(task)} failed (OpenAI ${status}): ${apiMessage}`
}
