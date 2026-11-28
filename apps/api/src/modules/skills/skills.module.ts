import { Module } from '@nestjs/common'
import { TaxonomyNormalizerService } from './taxonomy-normalizer.service'
import { SkillExtractorService } from './skill-extractor.service'

/** Shared skill taxonomy: normalizing resume skills and extracting job skills. */
@Module({
  providers: [TaxonomyNormalizerService, SkillExtractorService],
  exports: [TaxonomyNormalizerService, SkillExtractorService],
})
export class SkillsModule {}
