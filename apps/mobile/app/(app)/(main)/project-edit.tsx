import { useLocalSearchParams } from "expo-router";
import { ProjectEditScreen } from "@/features/projects/ProjectEditScreen";

/** "Novo projeto", or "Editar projeto" with `?id=` (ADR 0171, the phone). */
export default function ProjectEditRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <ProjectEditScreen key={id ?? "new"} projectId={id} />;
}
