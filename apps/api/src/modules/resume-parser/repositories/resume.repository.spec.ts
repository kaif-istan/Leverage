import { ResumeRepository } from './resume.repository'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('ResumeRepository', () => {
  let m: ReturnType<typeof createDbMock>
  let repo: ResumeRepository

  beforeEach(() => {
    m = createDbMock()
    repo = new ResumeRepository(m.db)
  })

  it('saves the resume and upserts the profile in one transaction', async () => {
    m.queue([], [{ id: 'r1', filename: 'cv.pdf' }], [{ id: 'p1', name: 'Kaif' }])
    const out = await repo.saveResumeAndProfile(
      'u1',
      { filename: 'cv.pdf', fileSize: 10, rawText: 'text', parsedData: {} },
      { name: 'Kaif' } as any,
    )
    expect(out).toEqual({
      resume: { id: 'r1', filename: 'cv.pdf' },
      profile: { id: 'p1', name: 'Kaif' },
    })
    expect(m.calls('transaction')).toHaveLength(1)
    expect(m.calls('set')[0]![0]).toMatchObject({ isActive: false })
    expect(m.calls('values')[0]![0]).toMatchObject({
      userId: 'u1',
      filePath: 'memory://cv.pdf',
      isActive: true,
    })
    expect(m.calls('values')[1]![0]).toEqual({ userId: 'u1', name: 'Kaif' })
    // the returned profile never includes the embedding
    const returning = m.calls('returning')[1]![0] as Record<string, unknown>
    expect(returning).not.toHaveProperty('embedding')
  })

  it('lists resumes', async () => {
    m.queue([{ id: 'r1' }])
    await expect(repo.listResumes('u1')).resolves.toEqual([{ id: 'r1' }])
  })

  it.each([
    ['findProfile', [{ id: 'p1' }], { id: 'p1' }],
    ['findProfile', [], null],
  ])('%s returns the row or null', async (method, rows, expected) => {
    m.queue(rows)
    await expect((repo as any)[method]('u1')).resolves.toEqual(expected)
  })

  it('updateProfile returns the row or null', async () => {
    m.queue([{ id: 'p1' }], [])
    await expect(repo.updateProfile('u1', { name: 'K' })).resolves.toEqual({ id: 'p1' })
    await expect(repo.updateProfile('u1', { name: 'K' })).resolves.toBeNull()
    expect(m.calls('set')[0]![0]).toMatchObject({ name: 'K', updatedAt: expect.any(Date) })
  })
})
