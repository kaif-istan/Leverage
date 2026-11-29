ALTER TABLE "job_matches" ADD COLUMN IF NOT EXISTS "experience_factor" real;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN IF NOT EXISTS "required_years" real;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN IF NOT EXISTS "eligibility_kind" text;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN IF NOT EXISTS "eligibility_factor" real;
