import { TailorRepository } from './tailor.repository'
import { createDbMock } from '../../../test-utils/drizzle-mock'

describe('TailorRepository', () => {
  let m: ReturnType<typeof createDbMock>
  let repo: TailorRepository

  beforeEach(() => {
    m = createDbMock()
    repo = new TailorRepository(m.db)
  })

  it('finds the active resume id', async () => {
    m.queue([{ id: 'r1' }], [])
    await expect(repo.findActiveResumeId('u1')).resolves.toBe('r1')
    await expect(repo.findActiveResumeId('u1')).resolves.toBeNull()
  })

  it('saves the cover letter and tailored resume in one transaction', async () => {
    const createdAt = new Date()
    m.queue([{ id: 'cl1' }], [{ id: 'tv1', createdAt }])
    const pdf = Buffer.from('pdf')
    const out = await repo.saveTailoring({
      userId: 'u1',
      jobId: 'j1',
      baseResumeId: 'r1',
      coverLetter: { text: 'Dear team', latex: '\\letter', pdf },
      resume: { latex: '\\resume', pdf },
      content: { bullets: [] },
      keywords: ['React'],
    })
    expect(out).toEqual({ id: 'tv1', createdAt })
    expect(m.calls('transaction')).toHaveLength(1)
    expect(m.calls('values')[0]![0]).toEqual({
      userId: 'u1',
      jobId: 'j1',
      type: 'cover_letter',
      contentText: 'Dear team',
      contentLatex: '\\letter',
      contentPdf: pdf,
    })
    expect(m.calls('values')[1]![0]).toEqual({
      userId: 'u1',
      baseResumeId: 'r1',
      jobId: 'j1',
      contentJson: { bullets: [], coverLetterId: 'cl1' },
      contentLatex: '\\resume',
      contentPdf: pdf,
      addedKeywords: ['React'],
    })
  })

  it('finds the latest tailoring and its files, or null', async () => {
    m.queue([{ id: 'tv1' }], [], [{ resumeLatex: 'x' }], [])
    await expect(repo.findLatest('u1', 'j1')).resolves.toEqual({ id: 'tv1' })
    await expect(repo.findLatest('u1', 'j1')).resolves.toBeNull()
    await expect(repo.findFiles('u1', 'j1')).resolves.toEqual({ resumeLatex: 'x' })
    await expect(repo.findFiles('u1', 'j1')).resolves.toBeNull()
    expect(m.calls('leftJoin')).toHaveLength(4)
    // the listing query never loads the PDF bytes
    expect(m.calls('select')[0]![0]).not.toHaveProperty('resumePdf')
  })
})
