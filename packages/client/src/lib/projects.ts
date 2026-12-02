import type { ApiClient } from "../api/client";
import type {
  Channel,
  ChannelCategory,
  IssueProject,
  IssueProjectRef,
  OrgSummary,
  ProjectFolder,
  ProjectTeam,
  WikiPageSummary,
} from "../api/types";
import { NO_PROJECT, PROJECT_COLORS } from "./issue-projects";
import { managesChannel } from "./permissions";
import { looksUnread } from "./unread";

/*
 * Projects as the workspace's unit (ADR 0171, addenda 2026-11-26 → 2026-12-03), the part the web's sidebar and the
 * phone share: which channels are a project's, the projects in the sidebar's order, a channel's project, what waits in
 * each project, which project is shown, a project's team, the pages and Drive items of a filter, and the channel
 * pickers of "Editar projeto" and a task. Pure: each app keeps the choice where it keeps its preferences.
 */

/** Its channels: its sidebar category's and its main channel, as `listChannels` gives them to me. */
export const inProject = (
  p: Pick<IssueProject, "categoryId" | "workChannelId">,
  c: Pick<Channel, "id" | "categoryId">,
) => (p.categoryId != null && c.categoryId === p.categoryId) || c.id === p.workChannelId;

/** The live projects in the sidebar's order: as their categories sit, then the ones with none in the list's order. */
export function orderedProjects<P extends Pick<IssueProject, "archived" | "categoryId">>(
  projects: readonly P[] | undefined,
  categories: readonly Pick<ChannelCategory, "id">[] | undefined,
): P[] {
  const place = new Map((categories ?? []).map((c, i) => [c.id, i]));
  const at = (p: P) => (p.categoryId != null ? (place.get(p.categoryId) ?? Infinity) : Infinity);
  return (projects ?? [])
    .filter((p) => !p.archived)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => at(a.p) - at(b.p) || a.i - b.i)
    .map((x) => x.p);
}

/** A channel's project: the one owning its category first, then the one it is the main channel of. */
export function projectOfChannel<P extends Pick<IssueProject, "id" | "categoryId" | "workChannelId">>(
  projects: readonly P[],
): (c: Pick<Channel, "id" | "categoryId">) => P | undefined {
  const byCategory = new Map(projects.flatMap((p) => (p.categoryId ? [[p.categoryId, p] as const] : [])));
  const byMain = new Map(projects.flatMap((p) => (p.workChannelId ? [[p.workChannelId, p] as const] : [])));
  return (c) => (c.categoryId ? byCategory.get(c.categoryId) : undefined) ?? byMain.get(c.id);
}

/** What waits in a project's channels I'm in: anything unread, and how many mentions of me. */
export interface ProjectUnread {
  unread: boolean;
  mentions: number;
}

const NOTHING: ProjectUnread = { unread: false, mentions: 0 };

/** Per project, what waits in its channels I'm in (the column's marks; the phone's switcher). */
export function projectUnreads(
  channels: readonly Pick<Channel, "id" | "categoryId" | "isMember" | "unreadCount" | "muted" | "mentionCount">[],
  projectOf: (c: Pick<Channel, "id" | "categoryId">) => Pick<IssueProject, "id"> | undefined,
): (projectId: string) => ProjectUnread {
  const out = new Map<string, ProjectUnread>();
  for (const c of channels) {
    if (!c.isMember) continue;
    const p = projectOf(c);
    if (!p) continue;
    const now = out.get(p.id) ?? NOTHING;
    out.set(p.id, { unread: now.unread || looksUnread(c), mentions: now.mentions + (c.mentionCount ?? 0) });
  }
  return (id) => out.get(id) ?? NOTHING;
}

/**
 * Geral (addendum 2026-11-26): the whole workspace, above the projects. Not a project: the choice kept for it, and
 * what `shownProject` answers with null for while projects exist. Its lists show everything, and only there the right
 * hand is offered.
 */
export const GENERAL_VIEW = "general";

/**
 * The project shown: where I am first (a channel of a project, a project's page), then what I chose (Geral: none), then
 * the project of the last channel shown here. Null: Geral, the whole workspace (also with no project at all).
 */
export function shownProject<P extends Pick<IssueProject, "id">>(
  projects: readonly P[],
  input: { followed?: string | null | undefined; saved?: string | null | undefined; last?: P | undefined },
): P | null {
  const byId = (id: string | null | undefined) => (id ? projects.find((p) => p.id === id) : undefined);
  const followed = byId(input.followed);
  if (followed) return followed;
  if (input.saved === GENERAL_VIEW) return null;
  return byId(input.saved) ?? input.last ?? null;
}

/** Where each app keeps the choice: one per person per workspace. */
export const projectChoiceKey = (userId: string, orgId: string) => `${userId}.${orgId}`;

/** A project's team as I see it: its channels in my list's order, its people and agents with the channels they're in. */
export function teamOf<C extends Pick<Channel, "id">>(team: ProjectTeam | undefined, channels: readonly C[]) {
  const byId = new Map(channels.map((c) => [c.id, c]));
  const rows = (team?.channels ?? []).flatMap((t) => {
    const channel = byId.get(t.channelId);
    return channel ? [{ ...t, channel }] : [];
  });
  const count = (pick: (r: (typeof rows)[number]) => string[]) => {
    const seen = new Map<string, number>();
    for (const r of rows) for (const id of pick(r)) seen.set(id, (seen.get(id) ?? 0) + 1);
    return seen;
  };
  return { channels: rows, people: count((r) => r.people), agents: count((r) => r.agents) };
}

/** The pages (or Drive items) a project filter shows: all (undefined or ""), none (`none`), or one project's. */
export function itemsOfProject<T extends Pick<WikiPageSummary, "projectId">>(
  items: readonly T[],
  filter: string | null | undefined,
): T[] {
  if (!filter) return [...items];
  if (filter === NO_PROJECT) return items.filter((p) => !p.projectId);
  return items.filter((p) => p.projectId === filter);
}

/** The project a new page or file goes in under a filter: null for every one and for "Sem projeto". */
export const projectOfNew = (filter: string | null | undefined) => (filter && filter !== NO_PROJECT ? filter : null);

/** The first colour no project wears yet, so a new one stands apart without a choice. */
export const freeProjectColor = (projects: readonly Pick<IssueProjectRef, "color">[]) =>
  PROJECT_COLORS.find((c) => !projects.some((p) => p.color === c)) ?? PROJECT_COLORS[0] ?? "graphite";

/**
 * "Canal principal"'s choices: the channels I'm in (and the one it has now even when I left it, so it isn't cleared by
 * mistake). In a project in the sidebar, its category's first (`here`), then the others I may move (`elsewhere`), which
 * move into it.
 */
export function mainChannelChoices<C extends Channel>(
  channels: readonly C[],
  project: Pick<IssueProject, "categoryId" | "workChannelId"> | undefined,
  meId: string | undefined,
  org: OrgSummary | null | undefined,
): { here: C[]; elsewhere: C[] } {
  const categoryId = project?.categoryId ?? null;
  const mine = channels.filter((c) => c.isMember || c.id === project?.workChannelId);
  const here = categoryId ? mine.filter((c) => c.categoryId === categoryId || c.id === project?.workChannelId) : mine;
  const elsewhere = categoryId
    ? mine.filter((c) => !here.includes(c) && c.isMember && managesChannel(c, meId, org))
    : [];
  return { here, elsewhere };
}

/**
 * A task's "Canal" choices (ADR 0171, addendum 2026-11-25): the channels I'm in of its project's sidebar category, or
 * all of them when its project has none (or it has no project), and the one it has now even when I left it.
 */
export function taskChannelChoices<C extends Pick<Channel, "id" | "categoryId" | "isMember">>(
  channels: readonly C[],
  project: Pick<IssueProject, "categoryId"> | undefined | null,
  current: string | null | undefined,
): C[] {
  const categoryId = project?.categoryId ?? null;
  return channels.filter((c) => (c.isMember && (!categoryId || c.categoryId === categoryId)) || c.id === current);
}

/** The project change "Salvar" sends, or null when nothing changed (an edit) or there is no name. */
export function projectChange(
  project: (IssueProjectRef & Pick<IssueProject, "workChannelId" | "categoryId">) | undefined,
  form: { name: string; color: string; workChannelId: string | null; inSidebar: boolean; manages: boolean },
):
  | { type: "create"; name: string; color: string; workChannelId?: string | null; category?: boolean }
  | {
      type: "update";
      projectId: string;
      name: string;
      color: string;
      workChannelId?: string | null;
      category?: true;
    }
  | null {
  const name = form.name.trim();
  if (!name) return null;
  if (!project)
    return {
      type: "create",
      name,
      color: form.color,
      ...(form.workChannelId ? { workChannelId: form.workChannelId } : {}),
      ...(form.manages && !form.inSidebar ? { category: false } : {}),
    };
  const channelChanged = form.workChannelId !== (project.workChannelId ?? null);
  const addToSidebar = !project.categoryId && form.inSidebar;
  if (name === project.name && form.color === project.color && !channelChanged && !addToSidebar) return null;
  return {
    type: "update",
    projectId: project.id,
    name,
    color: form.color,
    ...(channelChanged ? { workChannelId: form.workChannelId } : {}),
    ...(addToSidebar ? { category: true as const } : {}),
  };
}

/** What people type → a channel name ("Mercado Ana" → "mercado-ana"), as the server's rule wants it. */
export const toChannelName = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 80);

/** A new project's channel name until the person edits it: its name's, with no dash at either end. */
export const projectChannelName = (projectName: string) =>
  toChannelName(projectName.trim()).replace(/^[-_]+|[-_]+$/g, "");

/**
 * "Novo projeto" (addendum 2026-11-26), on the web and the phone: the project, then its channel (a new one, named in
 * the form, in its sidebar category when it got one) as its main channel, then its folder when one was picked.
 */
export async function createProjectWithChannel(
  api: Pick<ApiClient, "issues" | "chat">,
  orgId: string,
  input: { name: string; color: string; category?: false; channelName?: string; folder?: ProjectFolder | null },
): Promise<IssueProject> {
  const made = await api.issues.createProject(orgId, {
    name: input.name.trim(),
    color: input.color,
    ...(input.category === false ? { category: false } : {}),
  });
  let project = made;
  if (input.channelName) {
    // A channel that can't be made (its name taken) takes the new project back with it: no project left without it.
    const channel = await api.chat
      .createChannel(orgId, {
        name: input.channelName,
        ...(made.categoryId ? { categoryId: made.categoryId } : {}),
      })
      .catch(async (error: unknown) => {
        await api.issues.deleteProject(orgId, made.id).catch(() => undefined);
        throw error;
      });
    await api.issues.updateProject(orgId, made.id, { workChannelId: channel.id });
    project = { ...made, workChannelId: channel.id };
  }
  if (input.folder) await api.issues.setProjectFolder(orgId, made.id, input.folder);
  return project;
}
