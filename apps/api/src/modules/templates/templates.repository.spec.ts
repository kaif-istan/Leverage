import { TemplatesRepository } from './templates.repository'
import { createDbMock } from '../../test-utils/drizzle-mock'

describe('TemplatesRepository', () => {
  let m: ReturnType<typeof createDbMock>
  let repo: TemplatesRepository
  beforeEach(() => {
    m = createDbMock()
    repo = new TemplatesRepository(m.db)
  })

  it('finds a template or returns null', async () => {
    m.queue([{ kind: 'resume', source: 'x' }], [])
    await expect(repo.find('u1', 'resume')).resolves.toEqual({ kind: 'resume', source: 'x' })
    await expect(repo.find('u1', 'resume')).resolves.toBeNull()
  })

  it('lists templates without their source', async () => {
    m.queue([{ kind: 'resume' }])
    await expect(repo.list('u1')).resolves.toEqual([{ kind: 'resume' }])
    expect(m.calls('select')[0]![0]).not.toHaveProperty('source')
  })

  it('upserts by user and kind', async () => {
    m.queue([{ kind: 'cover_letter', filename: 'c.tex' }])
    await expect(repo.upsert('u1', 'cover_letter', 'src', 'c.tex')).resolves.toEqual({
      kind: 'cover_letter',
      filename: 'c.tex',
    })
    expect(m.calls('values')[0]![0]).toEqual({
      userId: 'u1',
      kind: 'cover_letter',
      source: 'src',
      filename: 'c.tex',
    })
    expect(m.calls('onConflictDoUpdate')[0]![0]).toMatchObject({ set: { source: 'src' } })
  })

  it('reports whether something was deleted', async () => {
    m.queue([{ kind: 'resume' }], [])
    await expect(repo.remove('u1', 'resume')).resolves.toBe(true)
    await expect(repo.remove('u1', 'resume')).resolves.toBe(false)
  })
})
