import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { projectSearch } from "@/components/ProjectFilter";
import { openSearch } from "@/lib/open-param";
import { ThreadsPage } from "@/pages/ThreadsPage";
import { THREAD_TABS, type ThreadsTab } from "@/pages/thread-tabs";

/**
 * Threads: `?tab=`, `?channel=` (from a channel's "Threads (N)"), `?open=` (a thread's details) and `?project=` (one
 * project's threads, as the sidebar's link opens them; ADR 0171, addendum 2026-11-28).
 */
export const Route = createFileRoute("/org/$orgId/threads/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: ThreadsTab; channel?: string; open?: string | number; project?: string } => ({
    ...openSearch(search),
    ...projectSearch(search),
    ...(THREAD_TABS.includes(search.tab as ThreadsTab) ? { tab: search.tab as ThreadsTab } : {}),
    ...(typeof search.channel === "string" && search.channel ? { channel: search.channel } : {}),
  }),
  component: function Threads() {
    const { tab, channel, project } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <Main>
        <ThreadsPage
          key={`${tab ?? ""}:${channel ?? ""}`}
          initialTab={tab}
          initialChannel={channel}
          project={project}
          onProject={(next) => void navigate({ search: (s) => ({ ...s, project: next, open: undefined }) })}
        />
      </Main>
    );
  },
});
