import { UnprocessableEntityException } from '@nestjs/common'
import axios from 'axios'
import { z } from 'zod'
import { LlmClientService, describeHostedFailure, type JsonRequest } from './llm-client.service'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

const VALID = JSON.stringify({ name: 'Kaif' })
const schema = z.object({ name: z.string() })
const req = (overrides: Partial<JsonRequest<{ name: string }>> = {}) => ({
  task: 'resume parsing',
  messages: [
    { role: 'system' as const, content: 'sys' },
    { role: 'user' as const, content: 'hi' },
  ],
  jsonSchema: { type: 'object' },
  schema,
  ...overrides,
})
const config = (overrides: Record<string, unknown> = {}) => ({
  get: jest.fn((key: string, fallback: unknown) => (key in overrides ? overrides[key] : fallback)),
})
const axiosError = (opts: {
  status?: number
  message?: string
  code?: string
  data?: unknown
  headers?: Record<string, string>
}) =>
  Object.assign(new Error(opts.message ?? 'request failed'), {
    code: opts.code,
    response:
      opts.status !== undefined
        ? { status: opts.status, data: opts.data, headers: opts.headers ?? {} }
        : undefined,
  })
const hostedOk = (content = VALID) => ({ data: { choices: [{ message: { content } }] } })

describe('LlmClientService', () => {
  let waits: number[]
  beforeEach(() => {
    jest.resetAllMocks()
    waits = []
    jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms: number) => {
      waits.push(ms)
      fn()
      return 0
    }) as any)
  })
  afterEach(() => jest.restoreAllMocks())

  const make = (overrides?: Record<string, unknown>) => {
    const svc = new LlmClientService(config(overrides) as any)
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn((svc as any).logger, level).mockImplementation(() => undefined)
    return svc
  }

  describe('configuration', () => {
    it('defaults to local Ollama, or OpenAI when LLM_PROVIDER says so', () => {
      expect(make().model).toBe('ollama:qwen2.5:7b')
      expect(make({ 'llm.provider': 'openai' }).model).toBe('openai:gpt-4o-mini')
    })

    it('uses LLM_PROVIDERS as an ordered chain and reports which have keys', () => {
      const svc = make({
        'llm.chain': 'groq:openai/gpt-oss-120b,gemini:gemini-flash-latest,ollama:qwen2.5:7b',
        GROQ_API_KEY: 'gsk',
      })
      expect(svc.model).toBe('groq:openai/gpt-oss-120b')
      expect(svc.providers()).toEqual([
        { spec: 'groq:openai/gpt-oss-120b', available: true },
        {
          spec: 'gemini:gemini-flash-latest',
          available: false,
          reason: 'GEMINI_API_KEY is not set',
        },
        { spec: 'ollama:qwen2.5:7b', available: true },
      ])
    })
  })

  describe('with Ollama', () => {
    it('sends a schema-constrained chat request and validates the result', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { message: { content: VALID } } })
      await expect(make().generate(req())).resolves.toEqual({
        data: { name: 'Kaif' },
        model: 'ollama:qwen2.5:7b',
      })
      const [url, body, opts] = mockedAxios.post.mock.calls[0]!
      expect(url).toBe('http://localhost:11434/api/chat')
      expect(body).toEqual({
        model: 'qwen2.5:7b',
        messages: req().messages,
        stream: false,
        format: { type: 'object' },
        options: { temperature: 0, num_ctx: 12288 },
      })
      expect(opts).toEqual({ timeout: 300000 })
    })

    it('passes a custom temperature through', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { message: { content: VALID } } })
      await make().generateJson(req({ temperature: 0.4 }))
      expect((mockedAxios.post.mock.calls[0]![1] as any).options.temperature).toBe(0.4)
    })

    it('rejects empty responses', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: {} })
      await expect(make().generateJson(req())).rejects.toBeInstanceOf(UnprocessableEntityException)
    })

    it.each([
      [{ code: 'ECONNREFUSED' }, "isn't running"],
      [{ code: 'ECONNABORTED' }, 'took longer than 300s'],
      [{ message: 'timeout of 300000ms exceeded' }, 'took longer than'],
      [{ status: 404, data: { error: 'model "qwen2.5:7b" not found' } }, 'ollama pull qwen2.5:7b'],
      [
        { status: 500, data: { error: 'out of memory' } },
        'Local resume parsing failed: out of memory',
      ],
      [{ message: 'socket hang up' }, 'Local resume parsing failed: socket hang up'],
    ])('maps %j to a helpful error', async (err, phrase) => {
      mockedAxios.post.mockRejectedValueOnce(axiosError(err))
      await expect(make().generateJson(req())).rejects.toThrow(phrase)
    })
  })

  describe('with hosted providers', () => {
    const groq = { 'llm.chain': 'groq:openai/gpt-oss-120b', GROQ_API_KEY: 'gsk-test' }

    it('calls the OpenAI-compatible endpoint in JSON mode with the schema spelled out', async () => {
      mockedAxios.post.mockResolvedValueOnce(hostedOk())
      await expect(make(groq).generate(req({ temperature: 0.3 }))).resolves.toEqual({
        data: { name: 'Kaif' },
        model: 'groq:openai/gpt-oss-120b',
      })
      const [url, body, opts] = mockedAxios.post.mock.calls[0]! as any
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
      expect(body).toMatchObject({
        model: 'openai/gpt-oss-120b',
        temperature: 0.3,
        response_format: { type: 'json_object' },
      })
      expect(body.messages[0].content).toBe(
        'sys\n\nReturn only JSON that matches this JSON schema:\n{"type":"object"}',
      )
      expect(body.messages[1]).toEqual({ role: 'user', content: 'hi' })
      expect(opts).toEqual({ headers: { Authorization: 'Bearer gsk-test' }, timeout: 60000 })
    })

    it('identifies itself to OpenRouter and strips code fences from replies', async () => {
      mockedAxios.post.mockResolvedValueOnce(hostedOk('```json\n{"name":"Kaif"}\n```'))
      const svc = make({
        'llm.chain': 'openrouter:google/gemma-4-31b-it:free',
        OPENROUTER_API_KEY: 'or',
      })
      await expect(svc.generateJson(req())).resolves.toEqual({ name: 'Kaif' })
      expect((mockedAxios.post.mock.calls[0]![2] as any).headers['X-Title']).toBe('Leverage')
    })

    it('retries once, honoring a short Retry-After, then a default backoff', async () => {
      mockedAxios.post
        .mockRejectedValueOnce(axiosError({ status: 429, headers: { 'retry-after': '7' } }))
        .mockResolvedValueOnce(hostedOk())
      await expect(make(groq).generateJson(req())).resolves.toEqual({ name: 'Kaif' })
      mockedAxios.post
        .mockRejectedValueOnce(axiosError({ status: 503 }))
        .mockResolvedValueOnce(hostedOk())
      await make(groq).generateJson(req())
      mockedAxios.post
        .mockRejectedValueOnce(axiosError({ status: 429, headers: { 'retry-after': '600' } }))
        .mockResolvedValueOnce(hostedOk())
      await make(groq).generateJson(req())
      expect(waits).toEqual([7000, 1500, 20000])
    })

    it('rejects empty completions without retrying', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { choices: [] } })
      await expect(make(groq).generateJson(req())).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      )
      expect(mockedAxios.post).toHaveBeenCalledTimes(1)
    })

    it('reads error messages from object or array bodies, or the transport error', async () => {
      mockedAxios.post.mockRejectedValueOnce(
        axiosError({ status: 400, data: [{ error: { message: 'bad model id' } }] }),
      )
      await expect(make(groq).generateJson(req())).rejects.toThrow(
        'Groq model "openai/gpt-oss-120b" is not available: bad model id',
      )
      mockedAxios.post.mockRejectedValueOnce(
        axiosError({ status: 400, message: 'plain', data: {} }),
      )
      await expect(make(groq).generateJson(req())).rejects.toThrow('Groq failed (400): plain')
      mockedAxios.post.mockRejectedValue(axiosError({ message: 'ENOTFOUND' }))
      await expect(make(groq).generateJson(req())).rejects.toThrow('Could not reach Groq')
    })

    it('does not retry a timed-out request', async () => {
      mockedAxios.post.mockRejectedValue(
        axiosError({ code: 'ECONNABORTED', message: 'timeout of 60000ms exceeded' }),
      )
      await expect(make(groq).generateJson(req())).rejects.toThrow('Could not reach Groq')
      expect(mockedAxios.post).toHaveBeenCalledTimes(1)
      mockedAxios.post.mockReset()
      mockedAxios.post.mockRejectedValue(axiosError({ message: 'timeout exceeded' }))
      await expect(make(groq).generateJson(req())).rejects.toThrow('Could not reach Groq')
      expect(mockedAxios.post).toHaveBeenCalledTimes(1)
    })
  })

  describe('fallback chain', () => {
    const chain = {
      'llm.chain': 'groq:openai/gpt-oss-120b,gemini:gemini-flash-latest,ollama:qwen2.5:7b',
      GROQ_API_KEY: 'gsk',
    }

    it('skips providers without keys and falls through on failures', async () => {
      mockedAxios.post
        .mockRejectedValueOnce(axiosError({ status: 401 }))
        .mockResolvedValueOnce({ data: { message: { content: VALID } } })
      await expect(make(chain).generate(req())).resolves.toEqual({
        data: { name: 'Kaif' },
        model: 'ollama:qwen2.5:7b',
      })
      // Gemini has no key, so only Groq and Ollama were called
      expect(mockedAxios.post).toHaveBeenCalledTimes(2)
    })

    it('falls through on invalid output too, and reports every failure when all fail', async () => {
      mockedAxios.post
        .mockResolvedValueOnce(hostedOk('not json'))
        .mockRejectedValueOnce(axiosError({ code: 'ECONNREFUSED' }))
      await expect(make(chain).generateJson(req())).rejects.toThrow(
        "Every LLM provider failed for resume parsing. groq:openai/gpt-oss-120b: The model returned invalid JSON for resume parsing | ollama:qwen2.5:7b: Ollama isn't running",
      )
    })

    it('can be overridden per call', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { message: { content: VALID } } })
      const r = await make(chain).generate(req(), { chain: [{ kind: 'ollama', model: 'llama3' }] })
      expect(r.model).toBe('ollama:llama3')
    })

    it('explains when no provider can run', async () => {
      await expect(
        make({ 'llm.chain': 'gemini:gemini-flash-latest,xai:grok-4.3' }).generateJson(req()),
      ).rejects.toThrow(
        'No LLM provider is configured: GEMINI_API_KEY is not set; XAI_API_KEY is not set',
      )
    })

    it('does not swallow programming errors', async () => {
      mockedAxios.post.mockImplementationOnce(() => {
        throw new TypeError('boom')
      })
      const svc = make(chain)
      jest.spyOn(svc as any, 'callHosted').mockRejectedValueOnce(new TypeError('boom'))
      await expect(svc.generateJson(req())).rejects.toThrow(TypeError)
    })
  })

  describe('response validation', () => {
    it('rejects invalid JSON', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { message: { content: 'not json' } } })
      await expect(make().generateJson(req())).rejects.toThrow('invalid JSON for resume parsing')
    })
    it('rejects JSON with the wrong structure', async () => {
      mockedAxios.post.mockResolvedValueOnce({
        data: { message: { content: JSON.stringify({ name: 42 }) } },
      })
      await expect(make().generateJson(req())).rejects.toThrow('unexpected structure')
    })
  })

  it.each([
    [401, 'x', 'Groq rejected the API key. Check GROQ_API_KEY'],
    [403, 'x', 'Groq rejected the API key'],
    [429, 'You exceeded your quota', 'Groq quota or credits are used up: You exceeded your quota'],
    [429, 'slow down', 'Groq rate limit hit'],
    [
      429,
      'Rate limit reached on tokens per minute (TPM). Need more credits? Upgrade',
      'Groq rate limit hit',
    ],
    [429, 'Rate limit reached on tokens per day (TPD)', 'Groq quota or credits are used up'],
    [404, 'nope', 'Groq model "m" is not available: nope'],
    [400, 'invalid model', 'Groq model "m" is not available'],
    [undefined, 'ENOTFOUND', 'Could not reach Groq'],
    [500, 'boom', 'Groq failed (500): boom'],
  ])('describes status %s (%s)', (status, message, phrase) => {
    expect(describeHostedFailure('Groq', 'GROQ_API_KEY', 'm', status, message)).toContain(phrase)
  })
})
