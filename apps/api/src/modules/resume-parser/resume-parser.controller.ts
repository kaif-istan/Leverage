import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ResumeParserService } from './services/resume-parser.service'
import { UsageService } from '../access/usage.service'
import { UpdateProfileDto } from './dto/update-profile.dto'

const MAX_RESUME_BYTES = 5 * 1024 * 1024

/** Multer file filter: accept PDFs only. */
export function pdfOnlyFileFilter(
  _req: unknown,
  file: { mimetype: string },
  cb: (error: Error | null, accept: boolean) => void,
) {
  if (file.mimetype !== 'application/pdf') {
    cb(new BadRequestException('Only PDF resumes are supported'), false)
    return
  }
  cb(null, true)
}

@UseGuards(JwtAuthGuard)
@Controller()
export class ResumeParserController {
  constructor(
    private readonly resumeParser: ResumeParserService,
    private readonly usage: UsageService,
  ) {}

  /**
   * POST /resumes/upload (multipart, field "file")
   * Parses the PDF into the candidate profile and triggers background re-scoring.
   */
  @Post('resumes/upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_RESUME_BYTES, files: 1 },
      fileFilter: pdfOnlyFileFilter,
    }),
  )
  async upload(@Request() req: any, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file uploaded (expected multipart field "file")')
    return this.usage.meter(req.user, 'resume_upload', () =>
      this.resumeParser.uploadResume(req.user.id, file),
    )
  }

  /** GET /resumes — upload history, newest first */
  @Get('resumes')
  async list(@Request() req: any) {
    return this.resumeParser.listResumes(req.user.id)
  }

  /** GET /profile — the active parsed profile */
  @Get('profile')
  async getProfile(@Request() req: any) {
    return this.resumeParser.getProfile(req.user.id)
  }

  /** PATCH /profile — manual corrections; re-embeds and re-scores as needed */
  @Patch('profile')
  async updateProfile(@Request() req: any, @Body() dto: UpdateProfileDto) {
    return this.resumeParser.updateProfile(req.user.id, dto)
  }
}
