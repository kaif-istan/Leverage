import { Module } from '@nestjs/common'
import { DatabaseModule } from '../../database/database.module'
import { JobModule } from '../job/job.module'
import { LlmModule } from '../llm/llm.module'
import { LatexModule } from '../latex/latex.module'
import { SkillsModule } from '../skills/skills.module'
import { TemplatesModule } from '../templates/templates.module'
import { TailorController } from './tailor.controller'
import { TailorService } from './services/tailor.service'
import { TailorRepository } from './repositories/tailor.repository'
import { BakeoffController } from './bakeoff/bakeoff.controller'
import { BakeoffService } from './bakeoff/bakeoff.service'

@Module({
  imports: [DatabaseModule, JobModule, LlmModule, LatexModule, SkillsModule, TemplatesModule],
  controllers: [TailorController, BakeoffController],
  providers: [TailorService, TailorRepository, BakeoffService],
})
export class TailorModule {}
