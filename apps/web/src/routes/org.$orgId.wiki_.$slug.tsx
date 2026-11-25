import { createFileRoute } from "@tanstack/react-router";
import { WikiPage, wikiProjectSearch } from "@/pages/WikiPage";

/** One wiki page (`processos/onboarding`, the folder kept in the slug). */
export const Route = createFileRoute("/org/$orgId/wiki_/$slug")({
  // The project whose wiki the reader came from stays chosen (ADR 0171, addendum 2026-11-27).
  validateSearch: wikiProjectSearch,
  component: function Page() {
    const { slug } = Route.useParams();
    const { project } = Route.useSearch();
    return (
      <main className="shell__main shell__main--wiki">
        <WikiPage slug={slug} project={project} />
      </main>
    );
  },
});
