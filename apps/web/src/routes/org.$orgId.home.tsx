import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { projectSearch } from "@/components/ProjectFilter";
import { HomePage } from "@/pages/HomePage";

/** A widget of My Home opened in its side panel, from a notification or a link (ADR 0135). */
function widgetSearch(search: Record<string, unknown>): { widget?: string; project?: string } {
  const v = search.widget;
  return { ...(typeof v === "string" && v ? { widget: v } : {}), ...projectSearch(search) };
}

/**
 * Home: what waits on me, what my agents are doing, my widgets (ADR 0108, ADR 0135). `?widget=<id>` opens one;
 * `?project=` shows one project's (ADR 0171, addendum 2026-11-28), as the sidebar's link opens it.
 */
export const Route = createFileRoute("/org/$orgId/home")({
  validateSearch: widgetSearch,
  component: function Home() {
    const { project } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <Main>
        <HomePage project={project} onProject={(next) => void navigate({ search: (s) => ({ ...s, project: next }) })} />
      </Main>
    );
  },
});
