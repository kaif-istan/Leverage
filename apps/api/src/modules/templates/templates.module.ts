import { Module } from '@nestjs/common'
import { DatabaseModule } from '../../database/database.module'
import { LatexModule } from '../latex/latex.module'
import { TemplatesController } from './templates.controller'
import { TemplatesRepository } from './templates.repository'
import { TemplatesService } from './templates.service'

@Module({
  imports: [DatabaseModule, LatexModule],
  controllers: [TemplatesController],
  providers: [TemplatesService, TemplatesRepository],
  exports: [TemplatesService],
})
export class TemplatesModule {}
