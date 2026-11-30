import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator'

export class SaveTemplateDto {
  @IsString()
  @MinLength(20)
  @MaxLength(200_000)
  source!: string

  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string
}
