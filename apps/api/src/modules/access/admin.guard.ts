import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common'
import { ACCESS_POLICY, isAdminEmail, type AccessPolicy } from './access-policy'

/** Use after JwtAuthGuard: only ADMIN_EMAILS accounts get through */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(ACCESS_POLICY) private readonly policy: AccessPolicy) {}

  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: { email?: string } }>().user
    if (user?.email && isAdminEmail(this.policy, user.email)) return true
    throw new ForbiddenException('Only the admin can do this.')
  }
}
