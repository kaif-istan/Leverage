import { Global, Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DatabaseModule } from '../../database/database.module'
import { AccessController } from './access.controller'
import { ACCESS_POLICY, readAccessPolicy, type AccessPolicy } from './access-policy'
import { AdminGuard } from './admin.guard'
import { InviteService } from './invite.service'
import { UsageService } from './usage.service'

@Global()
@Module({
  imports: [DatabaseModule],
  controllers: [AccessController],
  providers: [
    {
      provide: ACCESS_POLICY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<AccessPolicy>('access') ?? readAccessPolicy(process.env),
    },
    UsageService,
    InviteService,
    AdminGuard,
  ],
  exports: [ACCESS_POLICY, UsageService, InviteService, AdminGuard],
})
export class AccessModule {}
