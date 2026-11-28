import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

export const REMOTE_PREFERENCES = ['remote', 'hybrid', 'onsite', 'any'] as const

/** Manual corrections to the parsed profile. Every field is optional. */
export class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string
  @IsOptional() @IsString() @MaxLength(200) location?: string
  @IsOptional() @IsString() @MaxLength(2000) summary?: string

  @IsOptional() @IsNumber() @Min(0) @Max(60) totalYoe?: number

  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) skills?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) technologies?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) targetRoles?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) targetLocations?: string[]

  @IsOptional() @IsInt() @Min(0) salaryMin?: number
  @IsOptional() @IsInt() @Min(0) salaryMax?: number

  @IsOptional() @IsIn(REMOTE_PREFERENCES) remotePreference?: (typeof REMOTE_PREFERENCES)[number]
}
