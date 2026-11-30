import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { SaveTemplateDto } from './save-template.dto'
import { TEMPLATE_KINDS, TemplatesService } from './templates.service'
import type { TemplateKind } from './templates.repository'

const kindPipe = new ParseEnumPipe(Object.fromEntries(TEMPLATE_KINDS.map((k) => [k, k])), {
  exceptionFactory: () =>
    new BadRequestException(`kind must be one of: ${TEMPLATE_KINDS.join(', ')}`),
})

/** Your LaTeX resume and cover letter: the base every tailored version is built from. */
@UseGuards(JwtAuthGuard)
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(@Request() req: any) {
    return this.templates.list(req.user.id)
  }

  @Get(':kind')
  get(@Request() req: any, @Param('kind', kindPipe) kind: TemplateKind) {
    return this.templates.get(req.user.id, kind)
  }

  @Put(':kind')
  save(
    @Request() req: any,
    @Param('kind', kindPipe) kind: TemplateKind,
    @Body() body: SaveTemplateDto,
  ) {
    return this.templates.save(req.user.id, kind, body.source, body.filename)
  }

  @Delete(':kind')
  remove(@Request() req: any, @Param('kind', kindPipe) kind: TemplateKind) {
    return this.templates.remove(req.user.id, kind)
  }
}
