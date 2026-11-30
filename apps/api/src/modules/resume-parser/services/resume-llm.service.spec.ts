import { ResumeLlmService } from './resume-llm.service'
import { parsedResumeSchema } from '../schemas/parsed-resume.schema'

describe('ResumeLlmService', () => {
  it('asks the LLM client for a schema-constrained, validated resume', async () => {
    const llm = { generateJson: jest.fn().mockResolvedValue({ name: 'Kaif' }) }
    const svc = new ResumeLlmService(llm as any)

    await expect(svc.extract('x'.repeat(30000))).resolves.toEqual({ name: 'Kaif' })

    const call = llm.generateJson.mock.calls[0][0]
    expect(call.task).toBe('resume parsing')
    expect(call.schema).toBe(parsedResumeSchema)
    expect(call.jsonSchema.properties.workHistory).toBeDefined()
    expect(call.messages[0].role).toBe('system')
    expect(call.messages[1].content).toMatch(/^Today is \d{4}-\d{2}\./)
    // input is truncated to keep the prompt inside the context window
    expect(call.messages[1].content.length).toBeLessThan(20100)
  })
})
