import {
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosError } from 'axios'
import type { ZodType, ZodTypeDef } from 'zod'
import { PRESETS, parseChain, specLabel, type HostedKind, type ProviderSpec } from './providers'

export type ChatMessage = { role: 'system' | 'user'; content: string }

export interface JsonRequest<T> {
  /** Lower-case label used in logs and error messages, e.g. "resume parsing" */
  task: string
  messages: ChatMessage[]
  /** JSON schema that constrains Ollama's decoding (and is described to hosted models) */
  jsonSchema: object
  /** Zod schema that validates (and normalizes) the parsed result */
  schema: ZodType<T, ZodTypeDef, unknown>
  /** Sampling temperature, 0 for extraction (default), a little higher for writing */
  temperature?: number
}

export interface GenerateOptions {
  /** Providers to try in order; defaults to the configured chain */
  chain?: ProviderSpec[]
}

export interface ProviderStatus {
  spec: string
  available: boolean
  /** Why it can't be used, e.g. the missing API key variable */
  reason?: string
}

/** Hosted models answer in seconds; a hung one should fall through to the next provider quickly */
const HOSTED_TIMEOUT_MS = 60_000
const MAX_RETRY_AFTER_S = 20

/**
 * One place that talks to LLMs. Tries the configured providers in order
 * (e.g. Groq, then Gemini, then local Ollama), skipping ones without an API
 * key and falling through on rate limits, outages or invalid output.
 */
@Injectable()
export class LlmClientService {
  private readonly logger = new Logger(LlmClientService.name)
  private readonly chain: ProviderSpec[]
  private readonly ollamaUrl: string
  private readonly ollamaTimeoutMs: number
  private readonly ollamaNumCtx: number

  constructor(private readonly config: ConfigService) {
    const explicit = config.get<string>('llm.chain', '')
    this.chain = explicit
      ? parseChain(explicit)
      : // Before LLM_PROVIDERS existed: a single provider picked by LLM_PROVIDER
        [
          config.get<string>('llm.provider', 'ollama') === 'openai'
            ? { kind: 'openai', model: config.get<string>('openai.defaultModel', 'gpt-4o-mini') }
            : { kind: 'ollama', model: config.get<string>('llm.ollamaModel', 'qwen2.5:7b') },
        ]
    this.ollamaUrl = config.get<string>('ollama.baseUrl', 'http://localhost:11434')
    this.ollamaTimeoutMs = config.get<number>('llm.ollamaTimeoutMs', 300_000)
    this.ollamaNumCtx = config.get<number>('llm.ollamaNumCtx', 12_288)
  }

  /** The first provider in the chain (what normally serves requests). */
  get model(): string {
    return specLabel(this.chain[0]!)
  }

  /** Every configured provider and whether it has what it needs to run. */
  providers(chain: ProviderSpec[] = this.chain): ProviderStatus[] {
    return chain.map((spec) => {
      if (spec.kind === 'ollama' || this.apiKey(spec.kind)) {
        return { spec: specLabel(spec), available: true }
      }
      return {
        spec: specLabel(spec),
        available: false,
        reason: `${PRESETS[spec.kind].keyEnv} is not set`,
      }
    })
  }

  async generateJson<T>(req: JsonRequest<T>, opts?: GenerateOptions): Promise<T> {
    return (await this.generate(req, opts)).data
  }

  /** Like generateJson, but also says which provider answered. */
  async generate<T>(
    req: JsonRequest<T>,
    opts: GenerateOptions = {},
  ): Promise<{ data: T; model: string }> {
    const chain = opts.chain ?? this.chain
    const usable = chain.filter((s) => s.kind === 'ollama' || this.apiKey(s.kind))
    if (!usable.length) {
      const missing = this.providers(chain).map((p) => p.reason)
      throw new ServiceUnavailableException(`No LLM provider is configured: ${missing.join('; ')}`)
    }

    const failures: string[] = []
    for (const [i, spec] of usable.entries()) {
      const label = specLabel(spec)
      const started = Date.now()
      try {
        const content =
          spec.kind === 'ollama'
            ? await this.callOllama(spec.model, req)
            : await this.callHosted(spec.kind, spec.model, req)
        const data = this.parse(content, req)
        const seconds = ((Date.now() - started) / 1000).toFixed(1)
        this.logger.log(`${capitalize(req.task)} done with ${label} in ${seconds}s`)
        return { data, model: label }
      } catch (err) {
        if (!(err instanceof HttpException)) throw err
        // One provider: surface its own error. Several: fall through to the next.
        if (usable.length === 1) throw err
        failures.push(`${label}: ${err.message}`)
        if (i < usable.length - 1) this.logger.warn(`${label} failed, trying the next provider`)
      }
    }
    throw new ServiceUnavailableException(
      `Every LLM provider failed for ${req.task}. ${failures.join(' | ')}`,
    )
  }

  private apiKey(kind: HostedKind): string {
    return this.config.get<string>(PRESETS[kind].keyEnv, '')
  }

  private parse<T>(content: string, req: JsonRequest<T>): T {
    let json: unknown
    try {
      // Some hosted models wrap JSON in a ```json fence despite JSON mode
      json = JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))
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
  private async callOllama(model: string, req: JsonRequest<unknown>): Promise<string> {
    try {
      const { data } = await axios.post(
        `${this.ollamaUrl}/api/chat`,
        {
          model,
          messages: req.messages,
          stream: false,
          format: req.jsonSchema,
          options: { temperature: req.temperature ?? 0, num_ctx: this.ollamaNumCtx },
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
          `Local model took longer than ${Math.round(this.ollamaTimeoutMs / 1000)}s. Use a smaller model or a hosted provider.`,
        )
      }
      if (/not found/i.test(apiMessage)) {
        throw new ServiceUnavailableException(
          `Model "${model}" isn't downloaded. Run: ollama pull ${model}`,
        )
      }
      throw new ServiceUnavailableException(`Local ${req.task} failed: ${apiMessage}`)
    }
  }

  /**
   * OpenAI-compatible chat completions in JSON mode. The JSON schema is spelled
   * out in the system message, since JSON mode alone only guarantees valid JSON.
   * Retries once on network errors, 429s and 5xx, honoring a short Retry-After.
   */
  private async callHosted(
    kind: HostedKind,
    model: string,
    req: JsonRequest<unknown>,
    attempts = 2,
  ): Promise<string> {
    const preset = PRESETS[kind]
    const [system, ...rest] = req.messages
    const messages = [
      {
        role: 'system',
        content: `${system!.content}\n\nReturn only JSON that matches this JSON schema:\n${JSON.stringify(req.jsonSchema)}`,
      },
      ...rest,
    ]
    for (let attempt = 1; ; attempt++) {
      try {
        const { data } = await axios.post(
          `${preset.baseUrl}/chat/completions`,
          {
            model,
            temperature: req.temperature ?? 0,
            response_format: { type: 'json_object' },
            messages,
          },
          {
            headers: {
              Authorization: `Bearer ${this.apiKey(kind)}`,
              ...(kind === 'openrouter' ? { 'X-Title': 'Leverage' } : {}),
            },
            timeout: HOSTED_TIMEOUT_MS,
          },
        )
        const content: unknown = data?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content) {
          throw new UnprocessableEntityException('The model returned an empty response')
        }
        return content
      } catch (err) {
        if (err instanceof UnprocessableEntityException) throw err
        const axiosErr = err as AxiosError<any>
        const status = axiosErr.response?.status
        const timedOut = axiosErr.code === 'ECONNABORTED' || /timeout/i.test(axiosErr.message)
        const retryable = !timedOut && (status === undefined || status === 429 || status >= 500)
        if (!retryable || attempt >= attempts) {
          const body = axiosErr.response?.data
          const apiMessage: string =
            body?.error?.message ??
            (Array.isArray(body) ? body[0]?.error?.message : undefined) ??
            axiosErr.message
          this.logger.error(
            `${preset.label} ${req.task} failed (status ${status ?? 'network'}): ${apiMessage}`,
          )
          throw new ServiceUnavailableException(
            describeHostedFailure(preset.label, preset.keyEnv, model, status, apiMessage),
          )
        }
        const retryAfter = Number(axiosErr.response?.headers?.['retry-after'])
        const waitS =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter, MAX_RETRY_AFTER_S)
            : 1.5 * attempt
        await new Promise((r) => setTimeout(r, waitS * 1000))
      }
    }
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Turns a hosted-provider failure into a message that says what to actually fix. */
export function describeHostedFailure(
  label: string,
  keyEnv: string,
  model: string,
  status: number | undefined,
  apiMessage: string,
): string {
  if (status === 401 || status === 403)
    return `${label} rejected the API key. Check ${keyEnv} in .env and restart the API.`
  if (status === 429 && /per minute|TPM|RPM/i.test(apiMessage))
    return `${label} rate limit hit. Wait a minute and retry.`
  if (status === 429 && /quota|billing|credit|per day|TPD|RPD/i.test(apiMessage))
    return `${label} quota or credits are used up: ${apiMessage}`
  if (status === 429) return `${label} rate limit hit. Wait a minute and retry.`
  if (status === 404 || (status === 400 && /model/i.test(apiMessage)))
    return `${label} model "${model}" is not available: ${apiMessage}`
  if (status === undefined)
    return `Could not reach ${label} (network error or timeout). Retry in a moment.`
  return `${label} failed (${status}): ${apiMessage}`
}
