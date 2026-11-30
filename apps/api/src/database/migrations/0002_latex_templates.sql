DO $$ BEGIN
 CREATE TYPE "public"."latex_template_kind" AS ENUM('resume', 'cover_letter');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "latex_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "latex_template_kind" NOT NULL,
	"source" text NOT NULL,
	"filename" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "latex_templates" ADD CONSTRAINT "latex_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "latex_templates_user_kind_idx" ON "latex_templates" USING btree ("user_id","kind");--> statement-breakpoint
ALTER TABLE "resume_tailored_versions" ADD COLUMN IF NOT EXISTS "content_pdf" "bytea";--> statement-breakpoint
ALTER TABLE "cover_letters" ADD COLUMN IF NOT EXISTS "content_pdf" "bytea";
