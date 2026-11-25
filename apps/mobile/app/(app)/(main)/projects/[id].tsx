import { useLocalSearchParams } from "expo-router";
import { ProjectScreen } from "@/features/projects/ProjectScreen";

/** A project's page (ADR 0171, the phone): Canais, Equipe, Tarefas. */
export default function ProjectRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProjectScreen key={id} projectId={id} />;
}
