import { BadRequestException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common'
import { HttpExceptionFilter } from './http-exception.filter'

function makeHost() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'GET', url: '/api/v1/x' }),
    }),
  }
  return { host: host as any, status, json }
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter()
  beforeEach(() => {
    jest.spyOn((filter as any).logger, 'warn').mockImplementation(() => undefined)
    jest.spyOn((filter as any).logger, 'error').mockImplementation(() => undefined)
  })

  it('uses the status and message of an HttpException with an object body', () => {
    const { host, status, json } = makeHost()
    filter.catch(new BadRequestException('Only PDF resumes are supported'), host)
    expect(status).toHaveBeenCalledWith(400)
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        path: '/api/v1/x',
        message: 'Only PDF resumes are supported',
        errors: 'Bad Request',
      }),
    )
    expect((filter as any).logger.warn).toHaveBeenCalled()
  })

  it('passes through an "errors" field', () => {
    const { host, json } = makeHost()
    filter.catch(new HttpException({ message: 'Invalid', errors: ['a'] }, 422), host)
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 422, message: 'Invalid', errors: ['a'] }),
    )
  })

  it('falls back to the exception message when the body has none', () => {
    const { host, json } = makeHost()
    filter.catch(new HttpException({ other: true }, 409), host)
    const body = json.mock.calls[0][0]
    expect(body.message).toBe('Http Exception')
    expect(body).not.toHaveProperty('errors')
  })

  it('handles a string body', () => {
    const { host, json } = makeHost()
    filter.catch(new NotFoundException(), host)
    filter.catch(new HttpException('plain text', 418), host)
    expect(json.mock.calls[1][0]).toMatchObject({ statusCode: 418, message: 'plain text' })
  })

  it('maps plain errors to 500 and logs the stack', () => {
    const { host, status, json } = makeHost()
    filter.catch(new Error('db down'), host)
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR)
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'db down' }))
    expect((filter as any).logger.error).toHaveBeenCalledWith(expect.stringContaining('db down'))
  })

  it('maps non-Error throws to a generic 500', () => {
    const { host, json } = makeHost()
    filter.catch({ weird: true }, host)
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 500, message: 'Internal server error' }),
    )
    expect((filter as any).logger.error).toHaveBeenCalledWith(
      expect.stringContaining('{"weird":true}'),
    )
  })
})
