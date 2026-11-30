import { parseChain, parseSpec, ProviderSpecError, specLabel, PRESETS } from './providers'

describe('providers', () => {
  it('parses kind:model, keeping colons in the model id', () => {
    expect(parseSpec(' ollama:qwen2.5:7b ')).toEqual({ kind: 'ollama', model: 'qwen2.5:7b' })
    expect(parseSpec('OpenRouter:google/gemma-4-31b-it:free')).toEqual({
      kind: 'openrouter',
      model: 'google/gemma-4-31b-it:free',
    })
  })

  it('rejects unknown kinds and missing models', () => {
    for (const bad of ['qwen2.5', 'claude:x', 'groq:', ':model']) {
      expect(() => parseSpec(bad)).toThrow(ProviderSpecError)
    }
  })

  it('parses a comma-separated chain, ignoring blanks', () => {
    expect(parseChain('groq:openai/gpt-oss-120b, ,gemini:gemini-flash-latest,')).toEqual([
      { kind: 'groq', model: 'openai/gpt-oss-120b' },
      { kind: 'gemini', model: 'gemini-flash-latest' },
    ])
    expect(parseChain('')).toEqual([])
  })

  it('labels specs and knows every hosted preset', () => {
    expect(specLabel({ kind: 'xai', model: 'grok-4.3' })).toBe('xai:grok-4.3')
    expect(Object.keys(PRESETS).sort()).toEqual(['gemini', 'groq', 'openai', 'openrouter', 'xai'])
  })
})
