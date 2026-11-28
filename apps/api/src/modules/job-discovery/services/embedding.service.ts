import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios from 'axios'

/** 'document' = things being searched (jobs); 'query' = what we search with (profile) */
export type EmbeddingKind = 'document' | 'query'

const NOMIC_PREFIX: Record<EmbeddingKind, string> = {
  document: 'search_document: ',
  query: 'search_query: ',
}

/** Covers a cold model load right after the parsing LLM ran */
const EMBED_TIMEOUT_MS = 60_000

function assertEmbedding(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Ollama returned an empty embedding')
  }
  return value as number[]
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name)
  private readonly baseUrl: string
  private readonly modelName: string

  constructor(private readonly config: ConfigService) {
    this.baseUrl = this.config.get<string>('ollama.baseUrl', 'http://localhost:11434')
    this.modelName = this.config.get<string>('ollama.embeddingModel', 'nomic-embed-text')
  }

  /**
   * Generates a single vector embedding for a given text.
   *
   * Uses Ollama's current /api/embed endpoint first (truncates to the model's
   * context window instead of erroring) and falls back to the legacy
   * /api/embeddings. The timeout is generous because the first call after
   * another model (e.g. the resume-parsing LLM) has to load the embedding
   * model into memory, which can take well over 10s.
   */
  async getEmbedding(text: string, kind: EmbeddingKind = 'document'): Promise<number[]> {
    // nomic-embed-text is trained with task prefixes; without them every
    // job/profile pair scores ~0.6–0.85 and semantic matching can't discriminate.
    const prefix = /nomic/i.test(this.modelName) ? NOMIC_PREFIX[kind] : ''
    const input = prefix + text.slice(0, 8000)
    try {
      const response = await axios.post(
        `${this.baseUrl}/api/embed`,
        { model: this.modelName, input: [input], truncate: true, keep_alive: '30m' },
        { timeout: EMBED_TIMEOUT_MS },
      )
      return assertEmbedding(response.data?.embeddings?.[0])
    } catch (err: any) {
      this.logger.warn(`Ollama /api/embed failed, trying legacy /api/embeddings: ${err.message}`)
      try {
        const response = await axios.post(
          `${this.baseUrl}/api/embeddings`,
          { model: this.modelName, prompt: input, keep_alive: '30m' },
          { timeout: EMBED_TIMEOUT_MS },
        )
        return assertEmbedding(response.data?.embedding)
      } catch (fallbackErr: any) {
        this.logger.error(`Ollama embedding generation failed completely: ${fallbackErr.message}`)
        // Never return a zero vector: cosine similarity against it is NaN, which silently
        // sinks the job/profile in rankings. Callers decide whether to skip or retry.
        throw new Error(`Embedding failed: ${fallbackErr.message}`)
      }
    }
  }

  /**
   * Generates multiple vector embeddings for an array of texts.
   */
  async getEmbeddingsBatch(texts: string[]): Promise<number[][]> {
    this.logger.log(`Generating batch embeddings for ${texts.length} items using local Ollama...`)

    try {
      const response = await axios.post(
        `${this.baseUrl}/api/embed`,
        {
          model: this.modelName,
          input: texts.map((t) => t.slice(0, 8000)),
        },
        { timeout: 30000 },
      )
      return response.data.embeddings
    } catch (err: any) {
      this.logger.warn(`Batch embed failed, falling back to sequential: ${err.message}`)
      const embeddings: number[][] = []
      for (const text of texts) {
        embeddings.push(await this.getEmbedding(text))
      }
      return embeddings
    }
  }
}
