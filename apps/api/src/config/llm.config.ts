import { registerAs } from '@nestjs/config'

/**
 * Which LLM parses resumes.
 * - "ollama" (default): free, local, runs on the same Ollama server as embeddings
 * - "openai": hosted; needs OPENAI_API_KEY with billing
 */
export default registerAs('llm', () => ({
  provider: (process.env['LLM_PROVIDER'] ?? 'ollama') as 'ollama' | 'openai',
  ollamaModel: process.env['OLLAMA_LLM_MODEL'] ?? 'qwen2.5:7b',
  /** Local models on CPU can be slow; generous default */
  ollamaTimeoutMs: parseInt(process.env['OLLAMA_LLM_TIMEOUT_MS'] ?? '300000', 10),
  /** Context window: resume (~5k tokens max) + prompt + JSON output */
  ollamaNumCtx: parseInt(process.env['OLLAMA_LLM_NUM_CTX'] ?? '12288', 10),
}))
