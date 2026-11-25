ALTER TABLE "artifacts" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_project_id_issue_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."issue_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD CONSTRAINT "drive_folders_project_id_issue_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."issue_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifacts_org_id_project_id_index" ON "artifacts" USING btree ("org_id","project_id");--> statement-breakpoint
CREATE INDEX "drive_folders_org_id_project_id_index" ON "drive_folders" USING btree ("org_id","project_id");--> statement-breakpoint
-- What the Drive already had, filed under its conversation's project (ADR 0171, addendum 2026-11-28): a top-level file
-- of a channel goes to the project owning the channel's sidebar category, else the one it is the main channel of; a
-- task conversation's file to its task's project. Archived projects take nothing; folders start with none.
UPDATE "artifacts" a SET "project_id" = coalesce(
  (SELECT p."id" FROM "channels" c JOIN "issue_projects" p ON p."org_id" = c."org_id" AND p."category_id" = c."category_id"
    WHERE c."id" = a."channel_id" AND c."kind" = 'channel' AND p."archived_at" IS NULL ORDER BY p."id" LIMIT 1),
  (SELECT p."id" FROM "channels" c JOIN "issue_projects" p ON p."org_id" = c."org_id" AND p."work_channel_id" = c."id"
    WHERE c."id" = a."channel_id" AND c."kind" = 'channel' AND p."archived_at" IS NULL ORDER BY p."id" LIMIT 1),
  (SELECT p."id" FROM "issues" i JOIN "issue_projects" p ON p."id" = i."project_id"
    WHERE i."org_id" = a."org_id" AND i."conversation_channel_id" = a."channel_id" AND p."archived_at" IS NULL LIMIT 1)
) WHERE a."channel_id" IS NOT NULL AND a."folder_id" IS NULL AND a."project_id" IS NULL;
