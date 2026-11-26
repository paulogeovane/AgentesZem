ALTER TABLE "issue_projects" ADD COLUMN "folder_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_projects" ADD COLUMN "folder_path" text;--> statement-breakpoint
ALTER TABLE "issue_projects" ADD CONSTRAINT "issue_projects_folder_machine_id_machines_id_fk" FOREIGN KEY ("folder_machine_id") REFERENCES "public"."machines"("id") ON DELETE set null ON UPDATE no action;