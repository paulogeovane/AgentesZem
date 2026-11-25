ALTER TABLE "issue_projects" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "work_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "issue_projects" ADD CONSTRAINT "issue_projects_category_id_channel_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."channel_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_work_channel_id_channels_id_fk" FOREIGN KEY ("work_channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_projects_category_id_index" ON "issue_projects" USING btree ("category_id");--> statement-breakpoint
-- A project already named like one category of its workspace (whatever the capitals, and only one) owns it. No
-- category is created here: "Editar projeto" offers that to whoever manages channels.
UPDATE "issue_projects" p SET "category_id" = c."id"
FROM "channel_categories" c
WHERE p."category_id" IS NULL
  AND c."org_id" = p."org_id"
  AND lower(c."name") = lower(p."name")
  AND (SELECT count(*) FROM "channel_categories" c2 WHERE c2."org_id" = p."org_id" AND lower(c2."name") = lower(p."name")) = 1;
