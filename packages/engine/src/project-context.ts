import { and, asc, type Database, eq, inArray, isNull, or, schema } from "@zemagent/db";
import { projectOfChannel } from "./issue-projects";

const { issueProjects, channels, channelMembers, agents, machines } = schema;

/** At most this many projects are listed: the rest are named by count. */
export const PROJECTS_LISTED = 25;

interface ProjectLine {
  id: string;
  name: string;
  folderPath: string | null;
  folderMachineId: string | null;
  workChannelId: string | null;
  categoryId: string | null;
}

/**
 * "# Projects" (ADR 0171, addendum 2026-12-08): the workspace's projects as the agent works in them. Turns in a
 * project's channels start in its folder, but nothing told the agent so: asked "which project is this?", it guessed
 * from the channel's name, and asked about "the project X" in a DM, it searched the disk. Now each turn says the
 * project of this conversation (its main channel, its channels, the agents in them, its folder) and every other
 * project with its folder and main channel. A folder on another computer is named as such: the agent can't open it.
 */
export async function projectsBlock(
  db: Database,
  orgId: string,
  channelId: string,
  agentMachineId: string | null,
): Promise<string | null> {
  const all: ProjectLine[] = await db
    .select({
      id: issueProjects.id,
      name: issueProjects.name,
      folderPath: issueProjects.folderPath,
      folderMachineId: issueProjects.folderMachineId,
      workChannelId: issueProjects.workChannelId,
      categoryId: issueProjects.categoryId,
    })
    .from(issueProjects)
    .where(and(eq(issueProjects.orgId, orgId), isNull(issueProjects.archivedAt)))
    .orderBy(asc(issueProjects.name));
  if (all.length === 0) return null;
  const here = await projectOfChannel(db, orgId, channelId);
  const categoryIds = all.flatMap((p) => (p.categoryId ? [p.categoryId] : []));
  const workIds = all.flatMap((p) => (p.workChannelId ? [p.workChannelId] : []));
  const chans = await db
    .select({ id: channels.id, name: channels.name, categoryId: channels.categoryId })
    .from(channels)
    .where(
      and(
        eq(channels.orgId, orgId),
        eq(channels.kind, "channel"),
        isNull(channels.archivedAt),
        isNull(channels.deletedAt),
        or(
          categoryIds.length ? inArray(channels.categoryId, categoryIds) : undefined,
          workIds.length ? inArray(channels.id, workIds) : undefined,
        ),
      ),
    );
  const nameOf = new Map(chans.map((c) => [c.id, c.name]));
  const channelsOf = (p: ProjectLine) =>
    chans.filter((c) => (p.categoryId && c.categoryId === p.categoryId) || c.id === p.workChannelId);
  const machineIds = [...new Set(all.flatMap((p) => (p.folderMachineId ? [p.folderMachineId] : [])))];
  const machineNames = new Map(
    machineIds.length
      ? (
          await db
            .select({ id: machines.id, name: machines.name })
            .from(machines)
            .where(and(eq(machines.orgId, orgId), inArray(machines.id, machineIds)))
        ).map((m) => [m.id, m.name])
      : [],
  );
  const folderOf = (p: ProjectLine) => {
    if (!p.folderPath || !p.folderMachineId) return "no folder";
    const computer = machineNames.get(p.folderMachineId) ?? "a computer";
    return p.folderMachineId === agentMachineId
      ? `\`${p.folderPath}\` (on ${computer}, your computer)`
      : `\`${p.folderPath}\` on ${computer} (not your computer: you can't open it)`;
  };
  const lines = ["# Projects"];
  const current = here ? all.find((p) => p.id === here.id) : undefined;
  if (current) {
    const own = channelsOf(current);
    const team = own.length
      ? await db
          .selectDistinct({ name: agents.name })
          .from(channelMembers)
          .innerJoin(agents, eq(agents.id, channelMembers.agentId))
          .where(
            and(
              inArray(
                channelMembers.channelId,
                own.map((c) => c.id),
              ),
              isNull(agents.archivedAt),
              isNull(agents.deletedAt),
            ),
          )
          .orderBy(asc(agents.name))
      : [];
    const main = current.workChannelId ? nameOf.get(current.workChannelId) : undefined;
    lines.push(
      `This conversation belongs to the project "${current.name}". ${
        current.folderPath && current.folderMachineId === agentMachineId
          ? `Your turns here start in its folder, ${folderOf(current)}: its code is there.`
          : `Its folder: ${folderOf(current)}.`
      }${main ? ` Main channel: #${main}.` : ""}${
        own.length ? ` Its channels: ${own.map((c) => `#${c.name}`).join(", ")}.` : ""
      }${team.length ? ` Agents in them: ${team.map((t) => t.name).join(", ")}.` : ""}`,
    );
  }
  const others = all.filter((p) => p.id !== current?.id);
  if (others.length) {
    lines.push(current ? "The workspace's other projects:" : "The workspace's projects:");
    for (const p of others.slice(0, PROJECTS_LISTED)) {
      const main = p.workChannelId ? nameOf.get(p.workChannelId) : undefined;
      lines.push(`- ${p.name}: ${folderOf(p)}${main ? `; main channel #${main}` : ""}`);
    }
    if (others.length > PROJECTS_LISTED) lines.push(`- and ${others.length - PROJECTS_LISTED} more`);
  }
  lines.push(
    "When someone names a project, work in its folder above (absolute paths). A project with no folder has none set: ask where its code is instead of searching the disk. Don't say which project a conversation is in unless it is stated here.",
  );
  return lines.join("\n");
}
