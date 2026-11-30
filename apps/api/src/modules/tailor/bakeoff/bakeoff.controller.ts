import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common'
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard'
import { AdminGuard } from '../../access/admin.guard'
import { LlmClientService } from '../../llm/llm-client.service'
import { BakeoffService } from './bakeoff.service'

export class StartBakeoffDto {
  /** Comma-separated kind:model list; defaults to the free candidates */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  providers?: string

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  jobs?: number
}

@UseGuards(JwtAuthGuard)
@Controller('llm')
export class BakeoffController {
  constructor(
    private readonly bakeoff: BakeoffService,
    private readonly llm: LlmClientService,
  ) {}

  /** GET /llm/providers: the configured chain and whether each has its API key */
  @Get('providers')
  providers() {
    return { active: this.llm.model, chain: this.llm.providers() }
  }

  /** POST /llm/bakeoff: compares providers on your top jobs, in the background */
  @UseGuards(AdminGuard)
  @Post('bakeoff')
  @HttpCode(HttpStatus.ACCEPTED)
  start(@Request() req: any, @Body() body: StartBakeoffDto) {
    return this.bakeoff.start(req.user.id, body)
  }

  /** GET /llm/bakeoff: progress, then the summary and a markdown report */
  @UseGuards(AdminGuard)
  @Get('bakeoff')
  status() {
    return this.bakeoff.status()
  }
}
