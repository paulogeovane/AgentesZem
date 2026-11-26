import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useChannelCategories, useChannels, useIssueProjects } from "@zemagent/client";
import {
  GENERAL_VIEW,
  inProject,
  orderedProjects,
  type ProjectUnread,
  projectOfChannel,
  projectUnreads,
  shownProject,
} from "@zemagent/client/lib/projects";
import { isPersonal } from "@zemagent/client/lib/workspace-mode";
import { useEffect, useMemo, useState } from "react";
import { channelOfPath, lastPlace } from "@/lib/start";
import { STORAGE_KEYS, storage } from "@/lib/storage";
import { useOrg } from "./org-context";

/*
 * The sidebar's project (ADR 0171, addenda 2026-11-27, 2026-11-29 and 2026-11-30): the workspace is seen one project at
 * a time. The project column at the sidebar's left edge picks it (`ProjectRail`); the sidebar then lists its channels
 * and its team's agents, and its tools open its own board, wiki, threads, Drive and team. Each person's choice in each
 * workspace is kept in this browser, and follows them: opening a channel of another project (or its page) makes that
 * one the sidebar's.
 */

// The shared part (which channels are a project's, the order, what waits in each) is `@zemagent/client/lib/projects`,
// which the phone's project switcher reads too.
export { inProject, type ProjectUnread };

/** The pages that show the sidebar's project's own, and follow it when it changes. */
const PROJECT_PAGES = {
  home: "/org/$orgId/home",
  threads: "/org/$orgId/threads",
  drive: "/org/$orgId/drive",
  team: "/org/$orgId/team",
} as const;

/** Said when one reader of the sidebar's project changes it, so the others (⌘K's ranking) read it again. */
const CHOSEN_EVENT = "agentes:sidebar-project";

const projectOfPath = (path: string) => /^\/org\/[^/]+\/projects\/([^/?#]+)/.exec(path)?.[1] ?? null;

/**
 * The sidebar's project for me in this workspace. `current` is null where the sidebar shows every channel as before:
 * a personal workspace (ADR 0159), or a workspace with no project yet (before the onboarding makes the first).
 */
export function useSidebarProject() {
  const { org, me } = useOrg();
  const orgId = org.id;
  const personal = isPersonal(org);
  const projectsData = useIssueProjects(orgId).data?.projects;
  const categories = useChannelCategories(orgId).data;
  const channelsData = useChannels(orgId).data;
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();

  // The live projects in the sidebar's order: as their categories sit, then the ones with none by name.
  const projects = useMemo(
    () => (personal ? [] : orderedProjects(projectsData, categories)),
    [personal, projectsData, categories],
  );

  // A channel's project: the one owning its category first, then the one it is the main channel of.
  const projectOf = useMemo(() => projectOfChannel(projects), [projects]);

  const key = `${STORAGE_KEYS.sidebarProject}.${me.user.id}.${orgId}`;
  const [saved, setSaved] = useState(() => ({ key, id: storage.get(key) }));
  // The sidebar stays mounted when the workspace changes: that one's own choice.
  if (saved.key !== key) setSaved({ key, id: storage.get(key) });
  const choose = (id: string) => {
    storage.set(key, id);
    setSaved({ key, id });
    window.dispatchEvent(new CustomEvent(CHOSEN_EVENT, { detail: { key, id } }));
  };
  useEffect(() => {
    const onChosen = (e: Event) => {
      const said = (e as CustomEvent<{ key: string; id: string }>).detail;
      if (said.key === key) setSaved((now) => (now.id === said.id ? now : said));
    };
    window.addEventListener(CHOSEN_EVENT, onChosen);
    return () => window.removeEventListener(CHOSEN_EVENT, onChosen);
  }, [key]);

  // Where I am decides first: a channel of a project, or a project's page.
  const channelId = channelOfPath(path);
  const pageProject = projectOfPath(path);
  const channel = channelId ? channelsData?.find((c) => c.id === channelId) : undefined;
  const followed =
    (pageProject && projects.find((p) => p.id === pageProject)?.id) || (channel && projectOf(channel)?.id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a move to another project's place switches it
  useEffect(() => {
    if (followed && followed !== saved.id) choose(followed);
  }, [followed]);

  // Else what I chose, else the project of the last channel this browser showed here, else the first.
  const lastChannelId = channelOfPath(lastPlace(orgId) ?? "");
  const lastChannel = lastChannelId ? channelsData?.find((c) => c.id === lastChannelId) : undefined;
  const current = shownProject(projects, {
    followed,
    saved: saved.id,
    last: lastChannel ? projectOf(lastChannel) : undefined,
  });

  const unreadOf = useMemo(() => projectUnreads(channelsData ?? [], projectOf), [channelsData, projectOf]);

  /**
   * Makes `id` the sidebar's project, and the page I'm on follows: Tarefas and the wiki open its board and wiki,
   * Início, Threads, Drive and Equipe its own, a channel its main channel (its page when it has none), another
   * project's page its page; elsewhere only the sidebar changes.
   */
  const pick = (id: string) => {
    if (id === GENERAL_VIEW) return pickGeneral();
    if (id === current?.id) return;
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    choose(id);
    const search = { project: id };
    const page = /^\/org\/[^/]+\/(home|threads|drive|team)\/?$/.exec(path)?.[1];
    if (/\/org\/[^/]+\/issues\/?$/.test(path)) {
      void navigate({ to: "/org/$orgId/issues", params: { orgId }, search });
    } else if (/\/org\/[^/]+\/wiki(\/|$)/.test(path)) {
      void navigate({ to: "/org/$orgId/wiki", params: { orgId }, search });
    } else if (page) {
      // Início, Threads, Drive and Equipe follow it (ADR 0171, addendum 2026-11-28): its own, from the top.
      void navigate({ to: PROJECT_PAGES[page as keyof typeof PROJECT_PAGES], params: { orgId }, search });
    } else if (channelOfPath(path) && p.workChannelId) {
      void navigate({ to: "/org/$orgId/c/$channelId", params: { orgId, channelId: p.workChannelId } });
    } else if (projectOfPath(path) || channelOfPath(path)) {
      // From another project's page, or a channel when this one has no main channel: its page, whose channels it lists
      // (staying would keep the other project, which the page I'm on decides).
      void navigate({ to: "/org/$orgId/projects/$projectId", params: { orgId, projectId: id } });
    }
  };

  /**
   * Geral (addendum 2026-11-26): the whole workspace. The page I'm on shows everything: Tarefas and the wiki the whole
   * board and wiki, Início, Threads, Drive and Equipe the workspace's, a project's page Início; a channel stays.
   */
  const pickGeneral = () => {
    if (!current) return;
    choose(GENERAL_VIEW);
    const page = /^\/org\/[^/]+\/(home|threads|drive|team)\/?$/.exec(path)?.[1];
    if (/\/org\/[^/]+\/issues\/?$/.test(path)) void navigate({ to: "/org/$orgId/issues", params: { orgId } });
    else if (/\/org\/[^/]+\/wiki(\/|$)/.test(path)) void navigate({ to: "/org/$orgId/wiki", params: { orgId } });
    else if (page) void navigate({ to: PROJECT_PAGES[page as keyof typeof PROJECT_PAGES], params: { orgId } });
    else if (projectOfPath(path)) void navigate({ to: "/org/$orgId/home", params: { orgId } });
  };

  /** Geral is shown: the workspace has projects and none is chosen. */
  const general = !current && projects.length > 0;

  return { projects, current, general, choose, pick, projectOf, unreadOf };
}

export type SidebarProject = ReturnType<typeof useSidebarProject>;
