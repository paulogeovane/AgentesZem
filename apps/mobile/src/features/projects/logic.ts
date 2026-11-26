import type { Channel, IssueProject } from "@zemagent/client";
import { inProject, projectChoiceKey } from "@zemagent/client/lib/projects";
import type { ConversationRow } from "../chats/logic";

/*
 * The project the phone shows (ADR 0171, addendum of 2026-12-04: the phone): the choice kept per person per workspace,
 * and what a project scopes in the app's lists. Pure but for the store, so the tests run it.
 */

/** The switcher's sheet shows a search field from this many projects (the web's column, from nine). */
export const PROJECT_SEARCH_FROM = 9;

/** The choices as one stored JSON value (`{ "<user>.<org>": "<project>" }`), so signing out clears them with the rest. */
export type ProjectChoices = Record<string, string>;

export function parseChoices(raw: string | null): ProjectChoices {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
  } catch {
    return {};
  }
}

/** The person's choice in each workspace: read once from the phone's storage, told to every screen as it changes. */
export interface ProjectChoiceStore {
  get(userId: string, orgId: string): string | null;
  set(userId: string, orgId: string, projectId: string): void;
  subscribe(listener: () => void): () => void;
  /** Changes with every choice (for `useSyncExternalStore`). */
  version(): number;
}

export function createProjectChoiceStore(
  read: () => string | null,
  write: (value: string) => void,
): ProjectChoiceStore {
  let choices: ProjectChoices | null = null;
  let version = 0;
  const listeners = new Set<() => void>();
  const all = () => {
    choices ??= parseChoices(read());
    return choices;
  };
  return {
    get: (userId, orgId) => all()[projectChoiceKey(userId, orgId)] ?? null,
    set: (userId, orgId, projectId) => {
      const key = projectChoiceKey(userId, orgId);
      if (all()[key] === projectId) return;
      choices = { ...all(), [key]: projectId };
      version++;
      write(JSON.stringify(choices));
      for (const l of listeners) l();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => version,
  };
}

/** Whether a channel id is one of the project's channels (by `channels`, as `listChannels` gives them to me). */
export function projectChannelIds(
  project: Pick<IssueProject, "categoryId" | "workChannelId">,
  channels: readonly Pick<Channel, "id" | "categoryId">[],
): Set<string> {
  return new Set(channels.filter((c) => inProject(project, c)).map((c) => c.id));
}

/**
 * Conversas with a project shown: its channels, every DM (DMs are no project's, ADR 0171 addendum 2026-11-28) and the
 * threads of its channels. With none shown (a personal workspace, no project yet), every row as before.
 */
export function scopeRows<R extends Pick<ConversationRow, "kind" | "channelId">>(
  rows: readonly R[],
  channelIds: ReadonlySet<string> | null,
): R[] {
  if (!channelIds) return [...rows];
  return rows.filter((r) => r.kind === "dm" || channelIds.has(r.channelId));
}

/** The agents a project's lists show: its team's (the right hand only in Geral, addendum 2026-11-26). */
export function scopeAgents<A extends { id: string }>(
  agents: readonly A[],
  team: ReadonlySet<string> | null,
  rightHandId: string | null | undefined,
): A[] {
  if (!team) return [...agents];
  // The right hand is in Geral only (addendum 2026-11-26): a project lists its team alone.
  return agents.filter((a) => a.id !== rightHandId && team.has(a.id));
}

/** A project's name as the switcher's search finds it: case and accents ignored. */
const folded = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase();

export const projectsMatching = <P extends Pick<IssueProject, "name">>(projects: readonly P[], query: string): P[] => {
  const q = folded(query.trim());
  return q ? projects.filter((p) => folded(p.name).includes(q)) : [...projects];
};
