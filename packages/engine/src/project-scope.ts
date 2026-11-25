import { type SQL, schema, sql } from "@agenteschat/db";
import { UUID } from "./authority";

const { issueProjects } = schema;

/**
 * A channel is one of a project's (ADR 0171, addenda 2026-11-26 and 2026-11-28): its sidebar category's or its main
 * channel, as the sidebar's `inProject` reads it. `channelId` and `categoryId` are the channel's columns in the caller's
 * query. A DM has neither, so it is no project's. Only ever a narrowing: the caller's own rule says what the reader sees.
 * An id that isn't one matches nothing.
 */
export function inProjectSql(orgId: string, projectId: string, channelId: SQL, categoryId: SQL): SQL {
  if (!UUID.test(projectId)) return sql`false`;
  return sql`exists (select 1 from ${issueProjects} ip where ip.org_id = ${orgId}::uuid and ip.id = ${projectId}::uuid
    and ((ip.category_id is not null and ip.category_id = ${categoryId}) or ip.work_channel_id = ${channelId}))`;
}
