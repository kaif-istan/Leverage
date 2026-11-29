import axios from 'axios'
import { EmbeddingService } from './embedding.service'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

const config = (model?: string) => ({
  get: jest.fn((key: string, fallback: string) =>
    key === 'ollama.embeddingModel' && model ? model : fallback,
  ),
})

describe('EmbeddingService', () => {
  beforeEach(() => jest.clearAllMocks())

  describe('getEmbedding', () => {
    it('uses /api/embed with the nomic document prefix by default', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { embeddings: [[0.1, 0.2]] } })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbedding('hello')).resolves.toEqual([0.1, 0.2])
      const [url, body] = mockedAxios.post.mock.calls[0]!
      expect(url).toBe('http://localhost:11434/api/embed')
      expect(body).toMatchObject({
        model: 'nomic-embed-text',
        input: ['search_document: hello'],
        truncate: true,
        keep_alive: '30m',
      })
    })

    it('uses the query prefix for profiles and truncates long input', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { embeddings: [[1]] } })
      const svc = new EmbeddingService(config() as any)
      await svc.getEmbedding('x'.repeat(9000), 'query')
      const input = (mockedAxios.post.mock.calls[0]![1] as any).input[0] as string
      expect(input.startsWith('search_query: ')).toBe(true)
      expect(input.length).toBe('search_query: '.length + 8000)
    })

    it('adds no prefix for non-nomic models', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { embeddings: [[1]] } })
      const svc = new EmbeddingService(config('bge-small') as any)
      await svc.getEmbedding('hello')
      expect((mockedAxios.post.mock.calls[0]![1] as any).input).toEqual(['hello'])
    })

    it('falls back to the legacy endpoint', async () => {
      mockedAxios.post
        .mockRejectedValueOnce(new Error('404'))
        .mockResolvedValueOnce({ data: { embedding: [0.5] } })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbedding('hello')).resolves.toEqual([0.5])
      expect(mockedAxios.post.mock.calls[1]![0]).toBe('http://localhost:11434/api/embeddings')
      expect(mockedAxios.post.mock.calls[1]![1]).toMatchObject({ prompt: 'search_document: hello' })
    })

    it('treats an empty embedding as a failure and falls back', async () => {
      mockedAxios.post
        .mockResolvedValueOnce({ data: { embeddings: [[]] } })
        .mockResolvedValueOnce({ data: { embedding: [0.9] } })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbedding('hello')).resolves.toEqual([0.9])
    })

    it('throws (never returns a zero vector) when both endpoints fail', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({ data: {} })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbedding('hello')).rejects.toThrow(
        'Embedding failed: Ollama returned an empty embedding',
      )
    })
  })

  describe('getEmbeddingsBatch', () => {
    it('embeds all texts in one call', async () => {
      mockedAxios.post.mockResolvedValueOnce({ data: { embeddings: [[1], [2]] } })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbeddingsBatch(['a', 'b'])).resolves.toEqual([[1], [2]])
    })

    it('falls back to one call per text', async () => {
      mockedAxios.post
        .mockRejectedValueOnce(new Error('batch failed'))
        .mockResolvedValueOnce({ data: { embeddings: [[1]] } })
        .mockResolvedValueOnce({ data: { embeddings: [[2]] } })
      const svc = new EmbeddingService(config() as any)
      await expect(svc.getEmbeddingsBatch(['a', 'b'])).resolves.toEqual([[1], [2]])
    })
  })
})
