import {
  type Channel,
  type IssueProject,
  useChannelCategories,
  useChannels,
  useIssueProjects,
  useProjectTeams,
} from "@zemagent/client";
import { orderedProjects, projectOfChannel, projectUnreads, shownProject, teamOf } from "@zemagent/client/lib/projects";
import { isPersonal } from "@zemagent/client/lib/workspace-mode";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import { useMeId, useOrgId } from "../shared/hooks";
import { createProjectChoiceStore, projectChannelIds } from "./logic";

/*
 * The project the phone shows (ADR 0171, addendum of 2026-12-04): Conversas, Threads, Agentes, Tarefas, the wiki, the
 * Drive and Equipe follow it, as the web's sidebar does. Each person's choice in each workspace is kept on this phone
 * (`STORED.projects`), and opening a channel of another project makes that one shown.
 */

/** The choices, read from the phone's storage once and told to every screen. */
export const projectChoices = createProjectChoiceStore(
  () => readValueSync(STORED.projects),
  (value) => void writeValue(STORED.projects, value),
);

const NO_PROJECTS: IssueProject[] = [];

/** The ids of a project's channels, made once per project and channel list for every screen that asks. */
const channelSets = new WeakMap<object, WeakMap<object, Set<string>>>();
function channelIdsOf(project: IssueProject, channels: Channel[]): Set<string> {
  let byChannels = channelSets.get(project);
  if (!byChannels) {
    byChannels = new WeakMap();
    channelSets.set(project, byChannels);
  }
  let ids = byChannels.get(channels);
  if (!ids) {
    ids = projectChannelIds(project, channels);
    byChannels.set(channels, ids);
  }
  return ids;
}

const NO_CHANNELS: Channel[] = [];

/**
 * The projects to pick from and the one shown. `current` is null where the app shows everything as before: a personal
 * workspace (ADR 0159), or a workspace with no project yet. `channelIds`: the shown project's channels (null: no
 * scope).
 */
export function useShownProject() {
  const { org } = useOrg();
  const orgId = useOrgId();
  const meId = useMeId();
  const personal = isPersonal(org);
  const all = useIssueProjects(orgId).data?.projects;
  const categories = useChannelCategories(orgId).data;
  const channels = useChannels(orgId).data ?? NO_CHANNELS;
  const projects = useMemo(
    () => (personal ? NO_PROJECTS : orderedProjects(all, categories)),
    [personal, all, categories],
  );
  useSyncExternalStore(projectChoices.subscribe, projectChoices.version);
  const saved = meId ? projectChoices.get(meId, orgId) : null;
  const current = shownProject(projects, { saved });
  const projectOf = useMemo(() => projectOfChannel(projects), [projects]);
  const unreadOf = useMemo(() => projectUnreads(channels, projectOf), [channels, projectOf]);
  const choose = useCallback(
    (projectId: string) => {
      if (meId) projectChoices.set(meId, orgId, projectId);
    },
    [meId, orgId],
  );
  const channelIds = current ? channelIdsOf(current, channels) : null;
  // Geral (addendum 2026-11-26): the whole workspace, while it has projects and none is chosen.
  const general = !current && projects.length > 0;
  return {
    projects,
    all: all ?? NO_PROJECTS,
    current,
    general,
    choose,
    projectOf,
    unreadOf,
    channelIds,
    loaded: !!all,
  };
}

export type ShownProject = ReturnType<typeof useShownProject>;

/** The shown project's team (who is in its channels), its agents and people; null with no project shown. */
export function useShownTeam() {
  const orgId = useOrgId();
  const { current } = useShownProject();
  const teams = useProjectTeams(orgId, current !== null);
  const channels = useChannels(orgId).data ?? NO_CHANNELS;
  return useMemo(() => {
    if (!current) return null;
    const team = teamOf(
      teams.data?.find((t) => t.projectId === current.id),
      channels,
    );
    return {
      project: current,
      team,
      agents: new Set(team.agents.keys()),
      people: new Set(team.people.keys()),
      loading: teams.isLoading,
    };
  }, [current, teams.data, teams.isLoading, channels]);
}

/**
 * Opening a channel of another project makes that one shown (the web's rule): a conversation calls it with its channel.
 * DMs, threads of DMs and channels of no project change nothing.
 */
export function useFollowProject(channelId: string | null | undefined) {
  const { projects, projectOf, current, choose } = useShownProject();
  const channels = useChannels(useOrgId()).data;
  const channel = channelId ? channels?.find((c) => c.id === channelId) : undefined;
  const followed = channel ? projectOf(channel)?.id : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a move to another project's channel switches it
  useEffect(() => {
    if (followed && followed !== current?.id && projects.some((p) => p.id === followed)) choose(followed);
  }, [followed]);
}
