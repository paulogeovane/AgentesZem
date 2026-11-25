import { createFileRoute } from "@tanstack/react-router";
import { WikiPage, wikiProjectSearch } from "@/pages/WikiPage";

/**
 * The wiki's home; `?new=Título` opens "Nova página" (a missing `[[link]]`). `?project=<id>` shows that project's wiki
 * (`none`: the pages of no project; ADR 0171, addendum 2026-11-27).
 */
export const Route = createFileRoute("/org/$orgId/wiki")({
  validateSearch: (search: Record<string, unknown>): { new?: string; project?: string } => ({
    ...(typeof search.new === "string" ? { new: search.new } : {}),
    ...wikiProjectSearch(search),
  }),
  component: function Page() {
    const { new: newTitle, project } = Route.useSearch();
    return (
      <main className="shell__main shell__main--wiki">
        <WikiPage newTitle={newTitle} project={project} />
      </main>
    );
  },
});
