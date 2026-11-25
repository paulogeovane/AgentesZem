ALTER TABLE "wiki_pages" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD CONSTRAINT "wiki_pages_project_id_issue_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."issue_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wiki_pages_org_id_project_id_index" ON "wiki_pages" USING btree ("org_id","project_id");