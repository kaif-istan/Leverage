import { Body, Controller, Delete, Get, Param, Post, Request, UseGuards } from '@nestjs/common'
import { IsOptional, IsString, MaxLength } from 'class-validator'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { AdminGuard } from './admin.guard'
import { InviteService } from './invite.service'
import { UsageService } from './usage.service'

export class CreateInviteDto {
  /** Who the code is for, so the admin can tell codes apart */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  note?: string
}

@UseGuards(JwtAuthGuard)
@Controller()
export class AccessController {
  constructor(
    private readonly usage: UsageService,
    private readonly invites: InviteService,
  ) {}

  /** GET /usage: today's metered actions and what's left */
  @Get('usage')
  summary(@Request() req: any) {
    return this.usage.summary(req.user)
  }

  /** GET /invites (admin) */
  @UseGuards(AdminGuard)
  @Get('invites')
  list() {
    return this.invites.list()
  }

  /** POST /invites (admin): a new single-use code */
  @UseGuards(AdminGuard)
  @Post('invites')
  create(@Request() req: any, @Body() dto: CreateInviteDto) {
    return this.invites.create(req.user.id, dto.note)
  }

  /** DELETE /invites/:code (admin): revoke an unused code */
  @UseGuards(AdminGuard)
  @Delete('invites/:code')
  revoke(@Param('code') code: string) {
    return this.invites.revoke(code)
  }
}
