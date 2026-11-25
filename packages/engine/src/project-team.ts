import type { PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { addChannelMember, channelAudienceSql, removeChannelMember } from "./channels";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { requireActiveMembership } from "./organizations";
import { maySql } from "./permissions";

const { issueProjects } = schema;

/*
 * A project's team (ADR 0171, addendum 2026-11-26): the people and agents of its channels, the ones of its sidebar
 * category and its main channel. There is no team table: who is in the project's channels is the team, so a channel's
 * own members dialog, an agent's page and these functions all change the same thing.
 */

/** One of a project's channels as the reader may see it, with who is in it when they may read that. */
export interface ProjectChannelTeam {
  channelId: string;
  /** People and agents in it (archived agents left out). */
  count: number;
  /**
   * Who is in it: only when the reader reads the channel (a member, or an administrator, as `listChannelMembers`);
   * empty for a public channel they haven't joined, whose count still shows.
   */
  people: string[];
  agents: string[];
  /** The reader reads it, so `people` and `agents` are its members. */
  reads: boolean;
}

export interface ProjectTeam {
  projectId: string;
  /** Its channels the reader sees (`listChannels`' rule), never a private one they may not see. */
  channels: ProjectChannelTeam[];
}

interface ProjectChannelRow {
  project_id: string;
  id: string;
  name: string;
  reads: boolean;
}

/**
 * The channels of the org's projects (or of one) that `userId` sees: those in the project's category and its main
 * channel, named channels only, not archived. `reads`: a member, or an administrator.
 */
async function projectChannels(db: Database, userId: string, orgId: string, projectId?: string) {
  const admin = maySql(sql`${orgId}::uuid`, sql`${userId}::text`, "administrator");
  return rowsOf<ProjectChannelRow>(
    await db.execute(sql`select p.id as project_id, c.id, c.name, (cm.id is not null or ${admin}) as reads
      from ${issueProjects} p
      join ${schema.channels} c on c.org_id = p.org_id
        and (c.category_id = p.category_id or c.id = p.work_channel_id)
      left join ${schema.channelMembers} cm on cm.channel_id = c.id and cm.user_id = ${userId}
      where p.org_id = ${orgId}::uuid ${projectId ? sql`and p.id = ${projectId}::uuid` : sql``}
        and c.kind = 'channel' and c.archived_at is null and c.deleted_at is null
        and (c.visibility = 'public' or cm.id is not null or ${channelAudienceSql("c", sql`${userId}`)} or ${admin})
      order by c.position asc, c.name asc`),
  ).map((r) => ({ ...r, reads: r.reads === true || String(r.reads) === "t" }));
}

/** Who is in these channels: people, and agents not archived. */
async function membersOf(db: Database, orgId: string, channelIds: string[]) {
  if (channelIds.length === 0) return [];
  return rowsOf<{ channel_id: string; user_id: string | null; agent_id: string | null }>(
    await db.execute(sql`select m.channel_id, m.user_id, m.agent_id from ${schema.channelMembers} m
      left join ${schema.agents} a on a.id = m.agent_id
      where m.org_id = ${orgId}::uuid and m.channel_id in (${sql.join(
        channelIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
        and (m.agent_id is null or a.archived_at is null)`),
  );
}

/**
 * The teams of the org's projects (or of one), as `userId` may see them: per project its channels they see, with how
 * many are in each and, where they read it, who. The sidebar shows a project's agents from it, the project's page its
 * people and agents.
 */
export async function listProjectTeams(
  db: Database,
  userId: string,
  orgId: string,
  projectId?: string,
): Promise<ProjectTeam[]> {
  await requireActiveMembership(db, userId, orgId);
  const rows = await projectChannels(db, userId, orgId, projectId);
  const members = await membersOf(db, orgId, [...new Set(rows.map((r) => r.id))]);
  const projects = await db
    .select({ id: issueProjects.id })
    .from(issueProjects)
    .where(
      projectId ? and(eq(issueProjects.orgId, orgId), eq(issueProjects.id, projectId)) : eq(issueProjects.orgId, orgId),
    );
  return projects.map((p) => ({
    projectId: p.id,
    channels: rows
      .filter((r) => r.project_id === p.id)
      .map((r) => {
        const here = members.filter((m) => m.channel_id === r.id);
        return {
          channelId: r.id,
          count: here.length,
          reads: r.reads,
          people: r.reads ? here.flatMap((m) => (m.user_id ? [m.user_id] : [])) : [],
          agents: r.reads ? here.flatMap((m) => (m.agent_id ? [m.agent_id] : [])) : [],
        };
      }),
  }));
}

/** A channel the team change didn't reach, and why (the error's code and English message). */
export interface TeamChangeFailure {
  channelId: string;
  name: string;
  code: string | null;
  message: string;
}

export interface TeamChange {
  /** The channels the person or agent was added to (or taken out of). */
  changed: string[];
  failed: TeamChangeFailure[];
}

type TeamMember = { userId: string } | { agentId: string };

async function requireProject(db: Database, orgId: string, projectId: string) {
  const [project] = await db
    .select({ id: issueProjects.id })
    .from(issueProjects)
    .where(and(eq(issueProjects.orgId, orgId), eq(issueProjects.id, projectId)));
  if (!project) throw new NotFoundError("Project not found");
}

/** The project's channels the actor sees, and which of them `member` is in. */
async function teamPlaces(db: Database, actorId: string, orgId: string, projectId: string, member: TeamMember) {
  await requireActiveMembership(db, actorId, orgId);
  await requireProject(db, orgId, projectId);
  const channels = await projectChannels(db, actorId, orgId, projectId);
  if (channels.length === 0) throw new ValidationError("This project has no channels yet", "issue_project.no_channels");
  const rows = await db
    .select({ channelId: schema.channelMembers.channelId })
    .from(schema.channelMembers)
    .where(
      and(
        eq(schema.channelMembers.orgId, orgId),
        "userId" in member
          ? eq(schema.channelMembers.userId, member.userId)
          : eq(schema.channelMembers.agentId, member.agentId),
      ),
    );
  const inside = new Set(rows.map((r) => r.channelId));
  return { channels, inside };
}

const failureOf = (channel: { id: string; name: string }, error: unknown): TeamChangeFailure => {
  // Only the refusals a person can act on; anything else is a fault and goes up.
  if (
    !(error instanceof ForbiddenError) &&
    !(error instanceof ValidationError) &&
    !(error instanceof NotFoundError) &&
    !(error instanceof ConflictError)
  )
    throw error;
  return { channelId: channel.id, name: channel.name, code: error.code, message: error.message };
};

/**
 * "Adicionar à equipe": puts a person or an agent in every channel of the project the actor sees, each with the
 * channel's own rule (`addChannelMember`: who manages it adds people; an agent, as on its page). A channel that
 * refuses is reported, the others still get them; one they're already in is left alone. An agent joins answering on
 * its own, as when added to a channel.
 */
export async function addToProjectTeam(
  deps: { db: Database; pubsub?: PubSub },
  actorId: string,
  orgId: string,
  projectId: string,
  member: TeamMember,
): Promise<TeamChange> {
  const { channels, inside } = await teamPlaces(deps.db, actorId, orgId, projectId, member);
  const out: TeamChange = { changed: [], failed: [] };
  for (const channel of channels) {
    if (inside.has(channel.id)) continue;
    try {
      await addChannelMember(deps.db, actorId, orgId, channel.id, member, { pubsub: deps.pubsub });
      out.changed.push(channel.id);
    } catch (error) {
      out.failed.push(failureOf(channel, error));
    }
  }
  return out;
}

/**
 * "Remover da equipe": takes a person or an agent out of every channel of the project the actor sees that they're in,
 * with each channel's rule (`removeChannelMember`). A person stays in #general, which everyone is in.
 */
export async function removeFromProjectTeam(
  deps: { db: Database; pubsub?: PubSub },
  actorId: string,
  orgId: string,
  projectId: string,
  member: TeamMember,
): Promise<TeamChange> {
  const { channels, inside } = await teamPlaces(deps.db, actorId, orgId, projectId, member);
  const out: TeamChange = { changed: [], failed: [] };
  for (const channel of channels) {
    if (!inside.has(channel.id)) continue;
    if ("userId" in member && channel.name === "general") {
      out.failed.push({
        channelId: channel.id,
        name: channel.name,
        code: "channel.general_stays",
        message: "Everyone stays in #general",
      });
      continue;
    }
    try {
      await removeChannelMember(deps.db, actorId, orgId, channel.id, member, { pubsub: deps.pubsub });
      out.changed.push(channel.id);
    } catch (error) {
      out.failed.push(failureOf(channel, error));
    }
  }
  return out;
}
