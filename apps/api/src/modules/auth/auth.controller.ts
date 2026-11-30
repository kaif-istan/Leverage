import {
  Controller,
  Post,
  Body,
  UseGuards,
  Request,
  Get,
  HttpCode,
  HttpStatus,
} from '@nestjs/common'
import { ThrottlerGuard } from '@nestjs/throttler'
import { AuthService } from './auth.service'
import { LocalAuthGuard } from './guards/local-auth.guard'
import { JwtAuthGuard } from './guards/jwt-auth.guard'
import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'

class LoginDto {
  @IsEmail()
  email!: string

  @IsString()
  @MinLength(8)
  password!: string
}

export class RegisterDto extends LoginDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string

  /** Required while REGISTRATION_MODE=invite */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  inviteCode?: string
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @UseGuards(ThrottlerGuard, LocalAuthGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Request() req: { user: { id: string; email: string; name: string } }) {
    return this.authService.login(req.user.id, req.user.email, req.user.name)
  }

  @UseGuards(ThrottlerGuard)
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto) {
    const user = await this.authService.register(dto)
    return this.authService.login(user.id, user.email, user.name)
  }

  /** GET /auth/signup: whether the sign-up form should ask for an invite code */
  @Get('signup')
  signup() {
    return { mode: this.authService.registrationMode }
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@Request() req: { user: { id: string; email: string; name: string } }) {
    return { ...req.user, isAdmin: this.authService.isAdmin(req.user.email) }
  }
}
