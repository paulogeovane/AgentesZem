import { useLocalSearchParams } from "expo-router";
import { isSafeId } from "@/features/shared/logic";
import { WikiNewSheet } from "@/features/wiki/WikiWrite";

/** "Nova página" (a form sheet, presentation set in `_layout`): `?title=` from a link, `?folder=` from a folder. */
export default function WikiNewRoute() {
  const { title, folder, project } = useLocalSearchParams<{ title?: string; folder?: string; project?: string }>();
  return <WikiNewSheet title={title ?? ""} folder={folder ?? ""} project={isSafeId(project) ? project : undefined} />;
}
