import { useLocalSearchParams } from "expo-router";
import { ProjectFolderScreen } from "@/features/projects/ProjectFolderScreen";

/** "Pasta do projeto" with `?id=` (addendum 2026-11-26). */
export default function ProjectFolderRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProjectFolderScreen key={id} projectId={id} />;
}
