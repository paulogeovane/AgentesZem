import type { PubSub } from "@zemagent/adapters";
import { and, asc, type Database, eq, inArray, isNull, or, schema, sql } from "@zemagent/db";
import {
  CATEGORY_NAME_MAX,
  createChannelCategory,
  deleteChannelCategory,
  placeChannel,
  renameChannelCategory,
} from "./channel-categories";
import { requireChannelAccess } from "./channels";
import { ConflictError, ForbiddenError, isUniqueViolation, NotFoundError, ValidationError } from "./errors";
import { publishOrgEvent } from "./events";
import { can, requireActiveMembership } from "./organizations";
import { ROLE_COLORS } from "./permissions";
import { taskSeenSql } from "./task-access";

const { issueProjects, issues, channelCategories, channels } = schema;

/** A project's name holds at most this (the dialogs mirror it: packages/client/src/lib/issue-projects.ts). */
export const PROJECT_NAME_MAX = 80;
/** More than a workspace runs at once: the menu and the pickers stay a list someone can read. */
export const PROJECTS_MAX = 200;

/** A task's project as its card shows it. */
export interface IssueProjectRef {
  id: string;
  name: string;
  color: string;
  archived: boolean;
}

/** A project in the projects menu. `open`: the open tasks in it that the reader sees. */
export interface IssueProjectView extends IssueProjectRef {
  open: number;
  /**
   * Its main channel: where a done task's completion report goes when the task names no channel of its own
   * (`reportCompletion` in `issues.ts`), or none.
   */
  workChannelId: string | null;
  /** Its section in the sidebar: the channel category it owns (same name), or none yet. */
  categoryId: string | null;
  /** Its folder on a computer (`project-folder.ts`), or none. */
  folder: { machineId: string; path: string } | null;
}

type ProjectRow = typeof issueProjects.$inferSelect;

const projectView = (p: ProjectRow, open: number): IssueProjectView => ({
  ...projectRef(p),
  open,
  workChannelId: p.workChannelId,
  categoryId: p.categoryId,
  folder: folderOf(p),
});

const folderOf = (p: ProjectRow) =>
  p.folderMachineId && p.folderPath ? { machineId: p.folderMachineId, path: p.folderPath } : null;

export const projectRef = (p: ProjectRow): IssueProjectRef => ({
  id: p.id,
  name: p.name,
  color: p.color,
  archived: p.archivedAt !== null,
});

export interface ProjectDeps {
  db: Database;
  pubsub?: PubSub;
}

function cleanName(name: string) {
  const n = name.trim().replace(/\s+/g, " ").slice(0, PROJECT_NAME_MAX).trim();
  if (!n) throw new ValidationError("name is required");
  return n;
}

function checkColor(color: string | undefined) {
  if (color === undefined) return undefined;
  if (!(ROLE_COLORS as readonly string[]).includes(color)) throw new ValidationError("invalid color");
  return color;
}

const nameTaken = (name: string) =>
  new ValidationError(`A project named "${name}" already exists`, "issue_project.name_taken", { name });

const byName = (orgId: string, name: string) =>
  and(eq(issueProjects.orgId, orgId), sql`lower(${issueProjects.name}) = lower(${name})`);

/** The org's projects by name, archived ones last. */
async function projectRows(db: Database, orgId: string) {
  return db
    .select()
    .from(issueProjects)
    .where(eq(issueProjects.orgId, orgId))
    .orderBy(sql`${issueProjects.archivedAt} is not null`, asc(sql`lower(${issueProjects.name})`));
}

/** The projects of these tasks, by project id. */
export async function projectsById(db: Database, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  const rows = wanted.length ? await db.select().from(issueProjects).where(inArray(issueProjects.id, wanted)) : [];
  return new Map(rows.map((p) => [p.id, projectRef(p)]));
}

/**
 * The projects with how many open tasks the reader sees in each, and how many open tasks have none (`unfiled`).
 * The counts follow who sees each task, so a project never tells of work the reader can't open.
 */
export async function listIssueProjects(
  db: Database,
  userId: string,
  orgId: string,
): Promise<{ projects: IssueProjectView[]; unfiled: number }> {
  await requireActiveMembership(db, userId, orgId);
  const [rows, counts] = await Promise.all([
    projectRows(db, orgId),
    db
      .select({ projectId: issues.projectId, open: sql<number>`count(*)::int` })
      .from(issues)
      .where(
        and(
          eq(issues.orgId, orgId),
          sql`${issues.status} not in ('done', 'canceled')`,
          taskSeenSql("issues", sql`${userId}::text`),
        ),
      )
      .groupBy(issues.projectId),
  ]);
  const open = new Map(counts.map((c) => [c.projectId, c.open]));
  return {
    projects: rows.map((p) => projectView(p, open.get(p.id) ?? 0)),
    unfiled: open.get(null) ?? 0,
  };
}

async function announce(deps: ProjectDeps, orgId: string) {
  await publishOrgEvent(deps.pubsub, { type: "org.broadcast", orgId, event: { type: "issue.projects" } });
}

/**
 * A channel a person names for a project or a task: one of the workspace (never a DM, a task's or a file's
 * conversation) that they read and may post in. Null when it isn't one.
 */
export async function postableChannel(db: Database, userId: string, orgId: string, channelId: string) {
  const access = await requireChannelAccess(db, userId, orgId, channelId).catch(() => null);
  if (access?.channel.kind !== "channel" || !can(access.membership, "post")) return null;
  return access.channel;
}

/** A project's main channel as a person sets it (`postableChannel`). Null clears it. */
async function checkWorkChannel(db: Database, userId: string, orgId: string, channelId: string | null | undefined) {
  if (channelId === undefined || channelId === null) return channelId;
  const channel = await postableChannel(db, userId, orgId, channelId);
  if (!channel) throw new ValidationError("That channel can't be a project's channel", "issue_project.work_channel");
  return channel.id;
}

/** The sidebar category a project's name gives: the name, cut to a category's length. */
const categoryNameOf = (name: string) => name.slice(0, CATEGORY_NAME_MAX).trim();

const categoryTaken = (name: string) =>
  new ValidationError(`The sidebar already has a category named "${name}"`, "issue_project.category_taken", { name });

/** Changing a project that owns a sidebar section changes the workspace's layout: who manages channels (ADR 0080). */
const categoryForbidden = () =>
  new ForbiddenError(
    "Only people who manage channels can rename or delete a project that is in the sidebar",
    "issue_project.category_forbidden",
  );

async function managesChannels(db: Database, userId: string, orgId: string) {
  return can(await requireActiveMembership(db, userId, orgId), "manage_channels");
}

/**
 * Gives a project its section in the sidebar (ADR 0171, addendum 2026-11-25): the category named like it, linked
 * when one exists that no other project owns, else made at the sidebar's end. Who manages channels only (ADR 0080).
 * `issue_project.category_taken`: another project owns that name's category.
 */
async function linkCategory(deps: ProjectDeps, userId: string, orgId: string, project: ProjectRow) {
  if (project.categoryId) return project;
  const name = categoryNameOf(project.name);
  const [existing] = await deps.db
    .select({ id: channelCategories.id, owner: issueProjects.id })
    .from(channelCategories)
    .leftJoin(issueProjects, eq(issueProjects.categoryId, channelCategories.id))
    .where(and(eq(channelCategories.orgId, orgId), sql`lower(${channelCategories.name}) = lower(${name})`));
  if (existing?.owner) throw categoryTaken(name);
  const categoryId =
    existing?.id ??
    (
      await createChannelCategory(deps.db, userId, orgId, { name }, { pubsub: deps.pubsub }).catch((error: unknown) => {
        throw error instanceof ConflictError ? categoryTaken(name) : error;
      })
    ).id;
  const [row] = await deps.db
    .update(issueProjects)
    .set({ categoryId })
    .where(eq(issueProjects.id, project.id))
    .returning()
    .catch((error: unknown) => {
      throw isUniqueViolation(error) ? categoryTaken(name) : error;
    });
  return row ?? project;
}

/**
 * A project's main channel sits in its category: one from elsewhere moves there, as whoever may move it (its creator
 * or who manages channels, ADR 0080). `issue_project.channel_move` when they may not.
 */
async function bringChannel(deps: ProjectDeps, userId: string, orgId: string, project: ProjectRow) {
  if (!project.categoryId || !project.workChannelId) return;
  const [channel] = await deps.db
    .select({ categoryId: channels.categoryId })
    .from(channels)
    .where(and(eq(channels.id, project.workChannelId), eq(channels.orgId, orgId)));
  if (!channel || channel.categoryId === project.categoryId) return;
  await placeChannel(
    deps.db,
    userId,
    orgId,
    project.workChannelId,
    { categoryId: project.categoryId },
    { pubsub: deps.pubsub },
  ).catch((error: unknown) => {
    throw error instanceof ForbiddenError
      ? new ValidationError(
          "That channel is in another part of the sidebar and only its creator or who manages channels can move it into the project",
          "issue_project.channel_move",
        )
      : error;
  });
}

async function insertProject(
  db: Database,
  orgId: string,
  input: { name: string; color?: string; workChannelId?: string | null },
) {
  const name = cleanName(input.name);
  const color = checkColor(input.color) ?? "graphite";
  const existing = await db
    .select({ id: issueProjects.id, name: issueProjects.name })
    .from(issueProjects)
    .where(eq(issueProjects.orgId, orgId));
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw nameTaken(name);
  if (existing.length >= PROJECTS_MAX) {
    throw new ValidationError(`A workspace holds at most ${PROJECTS_MAX} projects`, "issue_project.too_many", {
      max: PROJECTS_MAX,
    });
  }
  // Two at once with one name: the unique index refuses the second.
  const [row] = await db
    .insert(issueProjects)
    .values({ orgId, name, color, workChannelId: input.workChannelId ?? null })
    .onConflictDoNothing()
    .returning();
  if (!row) throw nameTaken(name);
  return row;
}

async function requirePoster(db: Database, userId: string, orgId: string) {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!can(membership, "post")) throw new ForbiddenError();
}

/**
 * Whoever may create tasks may create, change and delete projects, as with the board's columns. A new project gets
 * its section in the sidebar (`linkCategory`) when its maker manages channels, unless `category: false`; for anyone
 * else it has none until such a person adds it ("Editar projeto"). A category another project owns leaves the new one
 * without. Its main channel then moves into it (`bringChannel`).
 */
export async function createIssueProject(
  deps: ProjectDeps,
  userId: string,
  orgId: string,
  input: { name: string; color?: string; workChannelId?: string | null; category?: boolean },
): Promise<IssueProjectView> {
  await requirePoster(deps.db, userId, orgId);
  const workChannelId = await checkWorkChannel(deps.db, userId, orgId, input.workChannelId);
  let row = await insertProject(deps.db, orgId, { ...input, workChannelId });
  if (input.category !== false && (await managesChannels(deps.db, userId, orgId))) {
    row = await linkCategory(deps, userId, orgId, row).catch((error: unknown) => {
      if (error instanceof ValidationError && error.code === "issue_project.category_taken") return row;
      throw error;
    });
    await bringChannel(deps, userId, orgId, row);
  }
  await announce(deps, orgId);
  return projectView(row, 0);
}

/**
 * Renames, recolours, archives or brings back a project, sets its main channel, or (`category: true`) gives it its
 * section in the sidebar. A project in the sidebar renames its category too, so only who manages channels renames it.
 * A main channel from elsewhere in the sidebar moves into its category (`bringChannel`). Archiving leaves the category.
 */
export async function updateIssueProject(
  deps: ProjectDeps,
  userId: string,
  orgId: string,
  projectId: string,
  patch: { name?: string; color?: string; archived?: boolean; workChannelId?: string | null; category?: boolean },
): Promise<IssueProjectRef & Pick<IssueProjectView, "workChannelId" | "categoryId" | "folder">> {
  await requirePoster(deps.db, userId, orgId);
  const [current] = await deps.db
    .select()
    .from(issueProjects)
    .where(and(eq(issueProjects.id, projectId), eq(issueProjects.orgId, orgId)));
  if (!current) throw new NotFoundError("Project not found");
  const set: Partial<typeof issueProjects.$inferInsert> = {};
  if (patch.name !== undefined) {
    const name = cleanName(patch.name);
    if (name !== current.name) {
      const [other] = await deps.db.select({ id: issueProjects.id }).from(issueProjects).where(byName(orgId, name));
      if (other && other.id !== current.id) throw nameTaken(name);
      set.name = name;
    }
  }
  const color = checkColor(patch.color);
  if (color !== undefined) set.color = color;
  if (patch.workChannelId !== undefined && patch.workChannelId !== current.workChannelId)
    set.workChannelId = await checkWorkChannel(deps.db, userId, orgId, patch.workChannelId);
  if (patch.archived !== undefined) set.archivedAt = patch.archived ? (current.archivedAt ?? new Date()) : null;
  const linking = patch.category === true && !current.categoryId;
  if (linking && !(await managesChannels(deps.db, userId, orgId))) throw categoryForbidden();
  const saved = (p: ProjectRow) => ({
    ...projectRef(p),
    workChannelId: p.workChannelId,
    categoryId: p.categoryId,
    folder: folderOf(p),
  });
  if (Object.keys(set).length === 0 && !linking) return saved(current);
  // A new main channel moves into its category before anything is written: one that may not move changes nothing.
  if (set.workChannelId && current.categoryId)
    await bringChannel(deps, userId, orgId, { ...current, workChannelId: set.workChannelId });
  // Its category takes the new name first: a name taken there changes nothing.
  if (set.name !== undefined && current.categoryId && categoryNameOf(set.name) !== categoryNameOf(current.name)) {
    if (!(await managesChannels(deps.db, userId, orgId))) throw categoryForbidden();
    const name = categoryNameOf(set.name);
    await renameChannelCategory(
      deps.db,
      userId,
      orgId,
      current.categoryId,
      { name },
      { pubsub: deps.pubsub, project: false },
    ).catch((error: unknown) => {
      throw error instanceof ConflictError ? categoryTaken(name) : error;
    });
  }
  let [row] = Object.keys(set).length
    ? await deps.db
        .update(issueProjects)
        .set(set)
        .where(eq(issueProjects.id, current.id))
        .returning()
        // Two renames to one name at once: the unique index refuses the second.
        .catch((error: unknown) => {
          throw isUniqueViolation(error) ? nameTaken(set.name ?? current.name) : error;
        })
    : [current];
  row ??= current;
  if (linking) {
    row = await linkCategory(deps, userId, orgId, row);
    await bringChannel(deps, userId, orgId, row);
  }
  await announce(deps, orgId);
  return saved(row);
}

/**
 * Deletes a project. Its tasks stay, with no project (the column's foreign key clears it). Its sidebar category goes
 * with it as deleting a category does (its channels to the ones with none), so only who manages channels deletes a
 * project that has one.
 */
export async function deleteIssueProject(deps: ProjectDeps, userId: string, orgId: string, projectId: string) {
  await requirePoster(deps.db, userId, orgId);
  const [project] = await deps.db
    .select({ id: issueProjects.id, categoryId: issueProjects.categoryId })
    .from(issueProjects)
    .where(and(eq(issueProjects.id, projectId), eq(issueProjects.orgId, orgId)));
  if (!project) throw new NotFoundError("Project not found");
  if (project.categoryId) {
    if (!(await managesChannels(deps.db, userId, orgId))) throw categoryForbidden();
    await deleteChannelCategory(deps.db, userId, orgId, project.categoryId, { pubsub: deps.pubsub });
  }
  const gone = await deps.db
    .delete(issueProjects)
    .where(and(eq(issueProjects.id, projectId), eq(issueProjects.orgId, orgId)))
    .returning({ id: issueProjects.id });
  if (gone.length === 0) throw new NotFoundError("Project not found");
  await announce(deps, orgId);
}

/** A project of the org a task may take: an archived one takes no new tasks. */
export async function projectForTask(db: Database, orgId: string, projectId: string) {
  const [project] = await db
    .select()
    .from(issueProjects)
    .where(and(eq(issueProjects.id, projectId), eq(issueProjects.orgId, orgId)));
  if (!project) throw new ValidationError("That project does not exist", "issue_project.not_found");
  if (project.archivedAt) throw new ValidationError("That project is archived", "issue_project.archived");
  return project;
}

/**
 * The project a conversation belongs to (ADR 0171, addendum 2026-11-27): for a channel, the project owning its sidebar
 * category, else the one it is the main channel of; for a task's conversation, the task's project. Archived projects
 * take nothing new, so they answer null. Files what an agent writes there (a wiki page) under that project.
 */
export async function projectOfChannel(db: Database, orgId: string, channelId: string): Promise<ProjectRow | null> {
  const [here] = await db
    .select({ kind: channels.kind, categoryId: channels.categoryId })
    .from(channels)
    .where(and(eq(channels.id, channelId), eq(channels.orgId, orgId)));
  if (here?.kind === "task") {
    const [task] = await db
      .select({ project: issueProjects })
      .from(issues)
      .innerJoin(issueProjects, eq(issueProjects.id, issues.projectId))
      .where(
        and(eq(issues.orgId, orgId), eq(issues.conversationChannelId, channelId), isNull(issueProjects.archivedAt)),
      )
      .limit(1);
    return task?.project ?? null;
  }
  if (here?.kind !== "channel") return null;
  const rows = await db
    .select()
    .from(issueProjects)
    .where(
      and(
        eq(issueProjects.orgId, orgId),
        isNull(issueProjects.archivedAt),
        here.categoryId
          ? or(eq(issueProjects.categoryId, here.categoryId), eq(issueProjects.workChannelId, channelId))
          : eq(issueProjects.workChannelId, channelId),
      ),
    );
  // The category's owner first: a channel can be one project's main channel while sitting in another's category.
  return rows.find((p) => here.categoryId && p.categoryId === here.categoryId) ?? rows[0] ?? null;
}

/**
 * The project an agent named, in any capitals. An unknown name is refused with the names that exist, so a typo never
 * starts a second project. `new`: the person asked for a new one, so an unknown name is made on the spot, with its
 * sidebar category when `requesterId` (the person behind the agent's run) manages channels, as in the app. `list`: only
 * read, so an archived one will do. Otherwise an archived project is refused: it takes no new task.
 */
export async function projectByName(
  deps: ProjectDeps,
  orgId: string,
  name: string,
  mode: "task" | "new" | "list" = "task",
  requesterId?: string | null,
) {
  const wanted = cleanName(name);
  const [found] = await deps.db.select().from(issueProjects).where(byName(orgId, wanted));
  if (found?.archivedAt && mode !== "list") {
    throw new ValidationError(
      `The project "${found.name}" is archived and takes no new task. A person brings it back from its board.`,
      "issue_project.archived",
    );
  }
  if (found) return found;
  if (mode === "new") {
    let row = await insertProject(deps.db, orgId, { name: wanted });
    if (requesterId && (await managesChannels(deps.db, requesterId, orgId).catch(() => false))) {
      row = await linkCategory(deps, requesterId, orgId, row).catch((error: unknown) => {
        if (error instanceof ValidationError && error.code === "issue_project.category_taken") return row;
        throw error;
      });
    }
    await announce(deps, orgId);
    return row;
  }
  const names = (await projectRows(deps.db, orgId)).filter((p) => !p.archivedAt).map((p) => `"${p.name}"`);
  const message = names.length
    ? `There is no project named "${wanted}". The projects are: ${names.join(", ")}. Use one of them, or set new_project only when the person asked for a new project.`
    : `There is no project named "${wanted}", and no projects yet. Set new_project only when the person asked for a new project.`;
  throw new ValidationError(message, "issue_project.unknown");
}
