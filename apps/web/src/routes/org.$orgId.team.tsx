import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { projectSearch } from "@/components/ProjectFilter";
import { TeamPage } from "@/pages/TeamPage";

/**
 * Equipe: the agents grouped by their person, and who consulted whom. `?project=` shows one project's team (ADR 0171,
 * addendum 2026-11-28), as the sidebar's link opens it.
 */
export const Route = createFileRoute("/org/$orgId/team")({
  validateSearch: projectSearch,
  component: function Team() {
    const { project } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <Main>
        <TeamPage project={project} onProject={(next) => void navigate({ search: { project: next } })} />
      </Main>
    );
  },
});
