import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ProjectsPage } from "@/pages/ProjectsPage";

/** Projetos (ADR 0171, addendum 2026-11-26): every project with its channels, team and open tasks. */
export const Route = createFileRoute("/org/$orgId/projects/")({
  component: () => (
    <Main>
      <ProjectsPage />
    </Main>
  ),
});
