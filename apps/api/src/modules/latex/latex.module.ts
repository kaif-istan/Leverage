import { Module } from '@nestjs/common'
import { LatexCompilerService } from './latex-compiler.service'

@Module({
  providers: [LatexCompilerService],
  exports: [LatexCompilerService],
})
export class LatexModule {}
