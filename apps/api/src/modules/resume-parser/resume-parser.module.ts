import { Module } from '@nestjs/common'
import { JobDiscoveryModule } from '../job-discovery/job-discovery.module'
import { JobModule } from '../job/job.module'
import { ResumeParserController } from './resume-parser.controller'
import { ResumeParserService } from './services/resume-parser.service'
import { ResumeLlmService } from './services/resume-llm.service'
import { SkillsModule } from '../skills/skills.module'
import { ResumeRepository } from './repositories/resume.repository'

@Module({
  imports: [JobDiscoveryModule, JobModule, SkillsModule],
  controllers: [ResumeParserController],
  providers: [ResumeParserService, ResumeLlmService, ResumeRepository],
  exports: [ResumeParserService],
})
export class ResumeParserModule {}
