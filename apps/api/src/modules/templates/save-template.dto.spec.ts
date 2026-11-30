import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { SaveTemplateDto } from './save-template.dto'

describe('SaveTemplateDto', () => {
  it('accepts a template with an optional filename', async () => {
    const dto = plainToInstance(SaveTemplateDto, { source: 'x'.repeat(30), filename: 'r.tex' })
    expect(await validate(dto)).toEqual([])
  })
  it('rejects tiny or missing sources', async () => {
    expect(await validate(plainToInstance(SaveTemplateDto, { source: 'x' }))).toHaveLength(1)
    expect(await validate(plainToInstance(SaveTemplateDto, {}))).toHaveLength(1)
  })
})
