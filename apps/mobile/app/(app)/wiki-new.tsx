import { NO_PROJECT } from "@agenteschat/client/lib/issue-projects";
import { useLocalSearchParams } from "expo-router";
import { useShownProject } from "@/features/projects/useProject";
import { isSafeId } from "@/features/shared/logic";
import { WikiNewSheet } from "@/features/wiki/WikiWrite";

/**
 * "Nova página" (a form sheet, presentation set in `_layout`): `?title=` from a link, `?folder=` from a folder,
 * `?project=` its project (`none`: no project). Opened with none named, the page goes in the project the app shows
 * (ADR 0171): from Novo, a link to a page that doesn't exist yet, the wiki's first page.
 */
export default function WikiNewRoute() {
  const { title, folder, project } = useLocalSearchParams<{ title?: string; folder?: string; project?: string }>();
  const shown = useShownProject().current?.id;
  const chosen = project === NO_PROJECT ? undefined : isSafeId(project) ? project : project ? undefined : shown;
  return <WikiNewSheet title={title ?? ""} folder={folder ?? ""} project={chosen} />;
}
