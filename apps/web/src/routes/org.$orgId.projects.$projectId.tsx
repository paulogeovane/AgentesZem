import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ProjectPage } from "@/pages/ProjectsPage";

/** One project (ADR 0171, addendum 2026-11-26): its channels, its team (who is in them) and its tasks. */
export const Route = createFileRoute("/org/$orgId/projects/$projectId")({
  component: function Page() {
    const { projectId } = Route.useParams();
    return (
      <Main>
        <ProjectPage key={projectId} projectId={projectId} />
      </Main>
    );
  },
});
