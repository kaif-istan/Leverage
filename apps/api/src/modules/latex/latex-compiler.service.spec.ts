import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { execFile } from 'child_process'
import { writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import pdfParse from 'pdf-parse'
import { LatexCompilerService, firstError } from './latex-compiler.service'

jest.mock('child_process', () => ({ execFile: jest.fn() }))
jest.mock('pdf-parse', () => jest.fn())
const mockedExec = execFile as unknown as jest.Mock
const mockedParse = pdfParse as unknown as jest.Mock

const config = (overrides: Record<string, unknown> = {}) => ({
  get: (k: string, d: unknown) => (k in overrides ? overrides[k] : d),
})

describe('LatexCompilerService', () => {
  let dirs: string[]
  beforeEach(() => {
    jest.resetAllMocks()
    dirs = []
  })
  const make = (o?: Record<string, unknown>) => {
    const svc = new LatexCompilerService(config(o) as any)
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined)
    return svc
  }
  const execImpl =
    (fn: (cwd: string) => unknown) =>
    (_bin: string, _args: string[], opts: { cwd: string }, cb: (e: unknown) => void) => {
      dirs.push(opts.cwd)
      cb(fn(opts.cwd))
    }

  it('compiles in a temp dir, returns the PDF, page count and text, then cleans up', async () => {
    mockedExec.mockImplementation(
      execImpl((cwd) => {
        writeFileSync(join(cwd, 'main.pdf'), 'PDF')
        return null
      }),
    )
    mockedParse.mockResolvedValue({ numpages: 1, text: 'hello' })
    const r = await make({ LATEX_BIN: '/opt/pdflatex' }).compile('\\doc')
    expect(r).toEqual({ pdf: Buffer.from('PDF'), pages: 1, text: 'hello' })
    const [bin, args, opts] = mockedExec.mock.calls[0]
    expect(bin).toBe('/opt/pdflatex')
    expect(args).toContain('-no-shell-escape')
    expect(opts.timeout).toBe(60000)
    expect(existsSync(dirs[0]!)).toBe(false)
  })

  it('explains how to install pdflatex when it is missing', async () => {
    mockedExec.mockImplementation(
      execImpl(() => Object.assign(new Error('spawn'), { code: 'ENOENT' })),
    )
    await expect(make().compile('x')).rejects.toThrow(ServiceUnavailableException)
    await expect(make().compile('x')).rejects.toThrow('brew install --cask basictex')
  })

  it('reports timeouts', async () => {
    mockedExec.mockImplementation(execImpl(() => Object.assign(new Error('t'), { killed: true })))
    await expect(make({ LATEX_TIMEOUT_MS: 5000 }).compile('x')).rejects.toThrow('longer than 5s')
  })

  it('surfaces the first LaTeX error from the log', async () => {
    mockedExec.mockImplementation(
      execImpl((cwd) => {
        writeFileSync(join(cwd, 'main.log'), 'ok\n! Undefined control sequence.\nl.7 \\foo\n')
        return new Error('exit 1')
      }),
    )
    const err = await make()
      .compile('x')
      .catch((e) => e)
    expect(err).toBeInstanceOf(UnprocessableEntityException)
    expect(err.message).toBe('LaTeX failed to compile: Undefined control sequence. at l.7 \\foo')
  })

  it('falls back to the process error when there is no log', async () => {
    mockedExec.mockImplementation(execImpl(() => new Error('exit 1')))
    await expect(make().compile('x')).rejects.toThrow('LaTeX failed to compile: exit 1')
  })

  it('firstError handles logs without errors or context', () => {
    expect(firstError('all good')).toBeNull()
    expect(firstError('! Emergency stop.\n')).toBe('Emergency stop.')
  })
})
