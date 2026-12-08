import { FOLDER_PICK_PROTOCOL, type MachineReplies, type RunnerAccess } from "@zemagent/adapters";
import { and, type Database, eq, isNull, or, schema, sql } from "@zemagent/db";
import { recordAudit } from "./audit";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishOrgEvent } from "./events";
import { type AccessDeps, agentFolders, storeMachineAccess } from "./machine-access";
import type { MachineCaller } from "./machine-hub";
import { getMachine, MachineOfflineError } from "./machines";
import { can, requireActiveMembership, requirePermission } from "./organizations";

const { issueProjects, agents, users } = schema;

/**
 * A project's folder (ADR 0171, addendum 2026-12-08): where its code lives on one computer. The computer's owner picks it by
 * browsing that computer's folders from the apps (`browseMachineFolders`); picking it allows it there for the agents on
 * that computer (`access.allowFolder`), as the owner would on the computer itself. A turn in one of the project's
 * channels then starts in it (`projectFolderCwd`).
 */
export interface ProjectFolder {
  machineId: string;
  path: string;
}

type FolderDeps = AccessDeps & { hub: Pick<MachineCaller, "call" | "status"> };

/** The computer the person may browse and allow folders on: one they connected themselves, online, new enough. */
async function ownedMachine(deps: FolderDeps, userId: string, orgId: string, machineId: string) {
  await requirePermission(deps.db, userId, orgId, "read");
  const machine = await getMachine(deps.db, orgId, machineId);
  if (!machine) throw new NotFoundError("Computer not found", "machine.not_found");
  if (machine.kind === "managed") {
    throw new ForbiddenError(
      "This is the workspace's own computer: its folders stay as they are",
      "machine.managed_access",
    );
  }
  if (machine.pairedByUserId !== userId) {
    throw new ForbiddenError("Only the person who connected this computer can pick its folders", "machine.not_owner", {
      ownerId: machine.pairedByUserId ?? null,
    });
  }
  if (machine.protocol < FOLDER_PICK_PROTOCOL) {
    throw new ValidationError(
      "This computer's app is too old to pick its folders from here. Update the app on it.",
      "machine.access_outdated",
      { name: machine.name },
    );
  }
  const status = await deps.hub.status(machine.id);
  if (!status?.online) throw new MachineOfflineError(machine.name, machine.kind);
  return machine;
}

/** `POST …/machines/{machineId}/folders/browse`: the folders inside one folder of the person's own computer. */
export async function browseMachineFolders(
  deps: FolderDeps,
  userId: string,
  orgId: string,
  machineId: string,
  input: { path?: string; hidden?: boolean },
): Promise<MachineReplies["folders.browse"]> {
  const machine = await ownedMachine(deps, userId, orgId, machineId);
  const path = typeof input.path === "string" ? input.path.trim().slice(0, 1024) : "";
  return deps.hub.call(machine.id, {
    op: "folders.browse",
    ...(path ? { path } : {}),
    ...(input.hidden ? { hidden: true } : {}),
  });
}

/**
 * `PUT …/issue-projects/{projectId}/folder`: sets (or, with null, clears) a project's folder. Whoever may change the
 * project may clear it; setting it needs the computer's owner, since it allows the folder there for every agent on that
 * computer.
 */
export async function setProjectFolder(
  deps: FolderDeps,
  userId: string,
  orgId: string,
  projectId: string,
  folder: ProjectFolder | null,
): Promise<ProjectFolder | null> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  if (!can(membership, "post")) throw new ForbiddenError();
  const [project] = await deps.db
    .select({ id: issueProjects.id })
    .from(issueProjects)
    .where(and(eq(issueProjects.id, projectId), eq(issueProjects.orgId, orgId)));
  if (!project) throw new NotFoundError("Project not found");
  let saved: ProjectFolder | null = null;
  if (folder) {
    const machine = await ownedMachine(deps, userId, orgId, folder.machineId);
    const onIt = await deps.db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.machineId, machine.id), isNull(agents.deletedAt)));
    if (!onIt.length) {
      throw new ValidationError("No agent works on this computer yet", "project.folder_no_agents", {
        name: machine.name,
      });
    }
    const [me] = await deps.db.select({ name: users.name }).from(users).where(eq(users.id, userId));
    const reply = await deps.hub.call(machine.id, {
      op: "access.allowFolder",
      path: folder.path.slice(0, 1024),
      agents: onIt.map((a) => a.id),
      by: userId,
      byName: me?.name ?? "",
    });
    await storeMachineAccess(deps, machine.id, reply.access);
    saved = { machineId: machine.id, path: reply.path };
  }
  await deps.db
    .update(issueProjects)
    .set({ folderMachineId: saved?.machineId ?? null, folderPath: saved?.path ?? null })
    .where(eq(issueProjects.id, project.id));
  await recordAudit(deps.db, {
    orgId,
    actor: { type: "person", id: userId },
    action: "project.folder_set",
    target: { type: "project", id: project.id },
    details: saved ? { machineId: saved.machineId, path: saved.path } : { cleared: true },
  });
  await publishOrgEvent(deps.pubsub, { type: "org.broadcast", orgId, event: { type: "issue.projects" } });
  return saved;
}

const caseless = (p: string) => /^[A-Za-z]:[\\/]/.test(p);
const norm = (p: string) => {
  const s = p.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return caseless(p) ? s.toLowerCase() : s;
};
/** Whether `inner` is `outer` or inside it. */
const within = (outer: string, inner: string) => {
  const o = norm(outer);
  const i = norm(inner);
  return i === o || i.startsWith(o === "/" ? "/" : `${o}/`);
};

/**
 * Where a chat turn of `agentId` in `channelId` starts: the folder of the project that channel is one of (its sidebar
 * category's or its main channel, or a task's conversation: its task's project), when that folder is on the agent's computer and allowed there for the agent (else
 * the runner would refuse the turn). Null: the agent's own folder, as before.
 *
 * The owner allowed the folder for the agents on that computer when picking it; an agent that came to the computer
 * after (a new one, one moved there) is allowed it here, on its first turn in the project, when `hub` is given.
 */
export async function projectFolderCwd(
  db: Database,
  input: { orgId: string; channelId: string; agentId: string; machineId: string },
  hub?: Pick<MachineCaller, "call">,
): Promise<string | null> {
  const rows = await db
    .select({
      path: issueProjects.folderPath,
      access: schema.machines.access,
      ownerId: schema.machines.pairedByUserId,
      protocol: schema.machines.protocol,
    })
    .from(issueProjects)
    .innerJoin(schema.channels, eq(schema.channels.id, input.channelId))
    .innerJoin(schema.machines, eq(schema.machines.id, issueProjects.folderMachineId))
    .where(
      and(
        eq(issueProjects.orgId, input.orgId),
        eq(issueProjects.folderMachineId, input.machineId),
        isNull(issueProjects.archivedAt),
        sql`${issueProjects.folderPath} is not null`,
        or(
          eq(issueProjects.workChannelId, schema.channels.id),
          and(sql`${issueProjects.categoryId} is not null`, eq(issueProjects.categoryId, schema.channels.categoryId)),
          // A task's own conversation (no category): its task's project.
          sql`exists (select 1 from ${schema.issues} i where i.org_id = ${issueProjects.orgId}
            and i.conversation_channel_id = ${schema.channels.id} and i.project_id = ${issueProjects.id})`,
        ),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row?.path) return null;
  const path = row.path;
  const allowedIn = (access: RunnerAccess | null | undefined) =>
    agentFolders(access, input.agentId).some((f) => within(f, path));
  if (allowedIn(row.access)) return path;
  if (!hub || row.protocol < FOLDER_PICK_PROTOCOL) return null;
  const reply = await hub
    .call(input.machineId, {
      op: "access.allowFolder",
      path,
      agents: [input.agentId],
      by: row.ownerId ?? "",
      byName: "",
    })
    .catch(() => null);
  if (!reply) return null;
  await storeMachineAccess({ db }, input.machineId, reply.access).catch(() => undefined);
  return allowedIn(reply.access) ? path : null;
}
