import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import axios from 'axios'
import { z } from 'zod'
import { LlmClientService, describeOpenAiFailure, type JsonRequest } from './llm-client.service'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

const VALID = JSON.stringify({ name: 'Kaif' })
const schema = z.object({ name: z.string() })
const req = (overrides: Partial<JsonRequest<{ name: string }>> = {}) => ({
  task: 'resume parsing',
  messages: [{ role: 'user' as const, content: 'hi' }],
  jsonSchema: { type: 'object' },
  schema,
  ...overrides,
})
const config = (overrides: Record<string, unknown> = {}) => ({
  get: jest.fn((key: string, fallback: unknown) => (key in overrides ? overrides[key] : fallback)),
})
const axiosError = (opts: { status?: number; message?: string; code?: string; data?: unknown }) =>
  Object.assign(new Error(opts.message ?? 'request failed'), {
    code: opts.code,
    response: opts.status !== undefined ? { status: opts.status, data: opts.data } : undefined,
  })

describe('LlmClientService', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void) => {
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

  it('reports the model that serves requests', () => {
    expect(make().model).toBe('qwen2.5:7b')
    expect(make({ 'llm.provider': 'openai' }).model).toBe('gpt-4o-mini')
  })

  describe('with Ollama (default)', () => {
    it('sends a schema-constrained chat request and validates the result', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { message: { content: VALID } } })
      await expect(make().generateJson(req())).resolves.toEqual({ name: 'Kaif' })
      const [url, body, opts] = mockedAxios.post.mock.calls[0]!
      expect(url).toBe('http://localhost:11434/api/chat')
      expect(body).toEqual({
        model: 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'hi' }],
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
      [
        { status: 404, data: { error: 'model "qwen2.5:7b" not found, try pulling it first' } },
        'ollama pull qwen2.5:7b',
      ],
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

  describe('with OpenAI', () => {
    const openai = { 'llm.provider': 'openai', 'openai.apiKey': 'sk-test' }

    it('requires an API key', async () => {
      await expect(make({ 'llm.provider': 'openai' }).generateJson(req())).rejects.toThrow(
        'OPENAI_API_KEY is not configured',
      )
    })

    it('uses JSON mode and the configured model', async () => {
      mockedAxios.post.mockResolvedValueOnce({
        data: { choices: [{ message: { content: VALID } }] },
      })
      await make(openai).generateJson(req({ temperature: 0.3 }))
      const [url, body, opts] = mockedAxios.post.mock.calls[0]!
      expect(url).toBe('https://api.openai.com/v1/chat/completions')
      expect(body).toMatchObject({
        model: 'gpt-4o-mini',
        temperature: 0.3,
        response_format: { type: 'json_object' },
      })
      expect(opts).toMatchObject({ headers: { Authorization: 'Bearer sk-test' } })
    })

    it('retries retryable errors once', async () => {
      mockedAxios.post
        .mockRejectedValueOnce(axiosError({ status: 503 }))
        .mockResolvedValueOnce({ data: { choices: [{ message: { content: VALID } }] } })
      await expect(make(openai).generateJson(req())).resolves.toEqual({ name: 'Kaif' })
      expect(mockedAxios.post).toHaveBeenCalledTimes(2)
    })

    it('rejects empty completions without retrying', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { choices: [] } })
      await expect(make(openai).generateJson(req())).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      )
      expect(mockedAxios.post).toHaveBeenCalledTimes(1)
    })

    it.each([
      [401, 'Incorrect API key', 'rejected the API key'],
      [429, 'You exceeded your current quota, check billing', 'no credits left'],
      [429, 'Rate limit reached', 'rate limit hit'],
      [404, 'The model does not exist', 'model not available'],
      [400, 'invalid model id', 'model not available'],
      [400, 'bad request body', 'Resume parsing failed (OpenAI 400): bad request body'],
      [undefined, 'ENOTFOUND', 'Could not reach OpenAI'],
    ])('status %s (%s) → %s', async (status, message, phrase) => {
      const err =
        status === undefined
          ? axiosError({ message })
          : axiosError({ status, data: { error: { message } } })
      mockedAxios.post.mockRejectedValue(err)
      await expect(make(openai).generateJson(req())).rejects.toThrow(phrase)
    })

    it('falls back to the error message when the body has none', async () => {
      mockedAxios.post.mockRejectedValueOnce(
        axiosError({ status: 401, message: 'plain', data: {} }),
      )
      await expect(make(openai).generateJson(req())).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      )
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

  it('names the task in generic OpenAI failures', () => {
    expect(describeOpenAiFailure('job tailoring', 500, 'boom')).toBe(
      'Job tailoring failed (OpenAI 500): boom',
    )
  })
})
