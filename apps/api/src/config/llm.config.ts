import { registerAs } from '@nestjs/config'

/**
 * Which LLMs parse resumes and tailor applications.
 *
 * LLM_PROVIDERS is an ordered fallback chain of kind:model entries, e.g.
 *   groq:openai/gpt-oss-120b,gemini:gemini-3.1-flash-lite,ollama:qwen2.5:7b
 * Kinds: ollama (local), openai, groq, gemini, openrouter, xai. Hosted kinds
 * read their key from OPENAI_API_KEY, GROQ_API_KEY, GEMINI_API_KEY,
 * OPENROUTER_API_KEY or XAI_API_KEY. Unset: LLM_PROVIDER picks ollama or openai.
 */
export default registerAs('llm', () => ({
  chain: process.env['LLM_PROVIDERS'] ?? '',
  provider: (process.env['LLM_PROVIDER'] ?? 'ollama') as 'ollama' | 'openai',
  ollamaModel: process.env['OLLAMA_LLM_MODEL'] ?? 'qwen2.5:7b',
  /** Local models on CPU can be slow; generous default */
  ollamaTimeoutMs: parseInt(process.env['OLLAMA_LLM_TIMEOUT_MS'] ?? '300000', 10),
  /** Context window: resume (~5k tokens max) + prompt + JSON output */
  ollamaNumCtx: parseInt(process.env['OLLAMA_LLM_NUM_CTX'] ?? '12288', 10),
}))
