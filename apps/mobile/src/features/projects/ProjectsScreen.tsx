import {
  type IssueProject,
  useChannelCategories,
  useChannels,
  useIssueProjects,
  useProjectTeams,
} from "@agenteschat/client";
import { orderedProjects, teamOf } from "@agenteschat/client/lib/projects";
import { useTranslation } from "react-i18next";
import { RefreshControl } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, ListRow, SectionHeader, SkeletonList, Tag } from "@/ui";
import { router } from "@/ui/navigation";
import { mayCreate } from "../new/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { ProjectIcon } from "./ProjectIcon";
import { useShownProject } from "./useProject";

/** A project's page. */
export const openProject = (projectId: string) => router.push(`/projects/${projectId}`);
/** "Novo projeto" (none) or "Editar projeto". */
export const editProject = (projectId?: string) =>
  router.push(projectId ? { pathname: "/project-edit", params: { id: projectId } } : "/project-edit");

/**
 * Todos os projetos (ADR 0171, the phone), as the web's Projetos: every project in the sidebar's order, the archived
 * ones last, each with its pixel icon, its name and how many channels, people, agents and open tasks it has; the one
 * shown marked. A row opens its page; "+" makes one, for whoever may create tasks.
 */
export function ProjectsScreen() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const projects = useIssueProjects(orgId);
  const categories = useChannelCategories(orgId).data;
  const teams = useProjectTeams(orgId);
  const channels = useChannels(orgId).data ?? [];
  const { current } = useShownProject();
  const pull = usePullRefresh(() => Promise.allSettled([projects.refetch(), teams.refetch()]));
  const creates = mayCreate(org, "task");
  const all = projects.data?.projects ?? [];
  const open = orderedProjects(all, categories);
  const archived = all.filter((p) => p.archived);
  const row = (p: IssueProject, i: number) => {
    const team = teamOf(
      teams.data?.find((x) => x.projectId === p.id),
      channels,
    );
    const line = [
      t("projects.count.channels", { count: team.channels.length }),
      t("projects.count.people", { count: team.people.size }),
      t("projects.count.agents", { count: team.agents.size }),
      t("projects.count.open", { count: p.open }),
    ].join(" · ");
    return (
      <ListRow
        key={p.id}
        divider={i > 0}
        onPress={() => openProject(p.id)}
        accessibilityRole="button"
        leading={<ProjectIcon name={p.name} color={p.color} size={40} />}
        title={p.name}
        {...(p.id === current?.id ? { titleAside: <Tag label={t("mobile.projects.shown")} /> } : {})}
        sub={line}
        subLines={2}
        chevron
      />
    );
  };
  return (
    <PushedLargeTitle
      title={t("projects.title")}
      {...(creates
        ? { actions: [{ icon: "plus", sf: "plus", label: t("issues.projects.new"), onPress: () => editProject() }] }
        : {})}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      {projects.isLoading ? (
        <SkeletonList rows={4} />
      ) : projects.isError && !projects.data ? (
        <LoadFailed onRetry={() => void projects.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          size="page"
          agent
          title={t("projects.empty.title")}
          subtitle={t("projects.empty.text")}
          {...(creates
            ? {
                action: (
                  <Button
                    variant="primary"
                    icon="plus"
                    label={t("issues.projects.new")}
                    onPress={() => editProject()}
                  />
                ),
              }
            : {})}
        />
      ) : (
        <>
          {open.map(row)}
          {archived.length > 0 ? (
            <>
              <SectionHeader title={t("issues.projects.archived")} count={archived.length} />
              {archived.map(row)}
            </>
          ) : null}
        </>
      )}
    </PushedLargeTitle>
  );
}
