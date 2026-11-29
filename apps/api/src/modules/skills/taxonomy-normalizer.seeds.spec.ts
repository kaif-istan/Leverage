import * as fs from 'fs'
import { TaxonomyNormalizerService } from './taxonomy-normalizer.service'

jest.mock('fs', () => {
  const actual = jest.requireActual('fs')
  return {
    ...actual,
    existsSync: jest.fn(actual.existsSync),
    readFileSync: jest.fn(actual.readFileSync),
  }
})
const mockedFs = fs as jest.Mocked<typeof fs>
const actualFs = jest.requireActual('fs') as typeof fs

const make = () => {
  const n = new TaxonomyNormalizerService()
  jest.spyOn((n as any).logger, 'warn').mockImplementation(() => undefined)
  jest.spyOn((n as any).logger, 'log').mockImplementation(() => undefined)
  return n
}

describe('TaxonomyNormalizerService seed loading', () => {
  afterEach(() => {
    mockedFs.existsSync.mockImplementation(actualFs.existsSync)
    mockedFs.readFileSync.mockImplementation(actualFs.readFileSync as any)
  })

  it('loads the real seed files on init, once', () => {
    const n = make()
    n.onModuleInit()
    expect(n.entries().length).toBeGreaterThan(200)
    expect(n.normalizeOne('nodejs')).toBe('Node.js')
    const calls = mockedFs.readFileSync.mock.calls.length
    n.onModuleInit()
    expect(mockedFs.readFileSync.mock.calls.length).toBe(calls)
  })

  it('falls back to built-in aliases when no seed directory exists', () => {
    mockedFs.existsSync.mockReturnValue(false)
    const n = make()
    n.load()
    expect(n.entries()).toEqual([])
    expect(n.normalizeOne('reactjs')).toBe('React')
    expect((n as any).logger.warn).toHaveBeenCalledWith(expect.stringContaining('not found'))
  })

  it('skips unreadable or non-array seed files', () => {
    mockedFs.existsSync.mockReturnValue(true)
    mockedFs.readFileSync
      .mockImplementationOnce(() => '{"not":"an array"}')
      .mockImplementationOnce(() => {
        throw new Error('EACCES')
      })
    const n = make()
    n.load()
    expect(n.entries()).toEqual([])
    expect((n as any).logger.warn).toHaveBeenCalledWith('Could not read tech-taxonomy.json: EACCES')
  })
})
