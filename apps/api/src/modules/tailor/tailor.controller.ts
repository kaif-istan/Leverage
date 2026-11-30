import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Request,
  StreamableFile,
  UseGuards,
} from '@nestjs/common'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { UsageService } from '../access/usage.service'
import { TAILOR_FILES, TailorService, type TailorFile } from './services/tailor.service'

const filePipe = new ParseEnumPipe(Object.fromEntries(TAILOR_FILES.map((f) => [f, f])), {
  exceptionFactory: () =>
    new BadRequestException(`file must be one of: ${TAILOR_FILES.join(', ')}`),
})

@UseGuards(JwtAuthGuard)
@Controller('jobs/:id/tailor')
export class TailorController {
  constructor(
    private readonly tailorService: TailorService,
    private readonly usage: UsageService,
  ) {}

  /** GET /jobs/:id/tailor — the latest tailored resume and cover letter, or null */
  @Get()
  async latest(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return { tailoring: await this.tailorService.getLatest(req.user.id, id) }
  }

  /** POST /jobs/:id/tailor — generates, compiles and judges a fresh tailored resume + cover letter */
  @Post()
  @HttpCode(HttpStatus.OK)
  async tailor(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    const tailoring = await this.usage.meter(req.user, 'tailor', () =>
      this.tailorService.tailor(req.user.id, id),
    )
    return { tailoring }
  }

  /** GET /jobs/:id/tailor/files/resume.pdf (also resume.tex, cover-letter.pdf, cover-letter.tex) */
  @Get('files/:file')
  async file(
    @Request() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('file', filePipe) file: TailorFile,
  ) {
    const f = await this.tailorService.file(req.user.id, id, file)
    return new StreamableFile(f.buffer, {
      type: f.type,
      disposition: `inline; filename="${f.filename}"`,
      length: f.buffer.length,
    })
  }
}
