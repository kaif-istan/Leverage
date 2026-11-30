/**
 * LLM providers. Everything except Ollama speaks the OpenAI chat-completions
 * API, so one client covers OpenAI, Groq, Gemini, OpenRouter and xAI.
 *
 * A provider chain is written "kind:model" and comma-separated, tried in order:
 *   LLM_PROVIDERS=groq:openai/gpt-oss-120b,gemini:gemini-3.1-flash-lite,ollama:qwen2.5:7b
 */

export type HostedKind = 'openai' | 'groq' | 'gemini' | 'openrouter' | 'xai'
export type ProviderKind = HostedKind | 'ollama'

export interface ProviderSpec {
  kind: ProviderKind
  model: string
}

export interface HostedPreset {
  baseUrl: string
  /** Environment variable holding the API key */
  keyEnv: string
  label: string
}

export const PRESETS: Record<HostedKind, HostedPreset> = {
  openai: { baseUrl: 'https://api.openai.com/v1', keyEnv: 'OPENAI_API_KEY', label: 'OpenAI' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', keyEnv: 'GROQ_API_KEY', label: 'Groq' },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    label: 'Gemini',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    label: 'OpenRouter',
  },
  xai: { baseUrl: 'https://api.x.ai/v1', keyEnv: 'XAI_API_KEY', label: 'xAI' },
}

const KINDS = new Set<string>(['ollama', ...Object.keys(PRESETS)])

export class ProviderSpecError extends Error {}

/** Parses one "kind:model" entry. Model ids may contain colons ("qwen2.5:7b", ":free"). */
export function parseSpec(raw: string): ProviderSpec {
  const text = raw.trim()
  const i = text.indexOf(':')
  const kind = (i < 0 ? '' : text.slice(0, i)).trim().toLowerCase()
  const model = (i < 0 ? '' : text.slice(i + 1)).trim()
  if (!KINDS.has(kind) || !model) {
    throw new ProviderSpecError(
      `Invalid LLM provider "${text}". Use kind:model with kind one of ${[...KINDS].join(', ')}`,
    )
  }
  return { kind: kind as ProviderKind, model }
}

export function parseChain(raw: string): ProviderSpec[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseSpec)
}

export function specLabel(spec: ProviderSpec): string {
  return `${spec.kind}:${spec.model}`
}
