import { useChannels, useIssueProjectAction, useIssueProjects, useIssues, useProjectTeams } from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { inProject, teamOf } from "@zemagent/client/lib/projects";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  type HeaderMenuItem,
  LIST_AVATAR,
  ListRow,
  SCREEN_X,
  Segmented,
  SkeletonList,
  Tag,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { taskTitleText } from "../issues/logic";
import { chatHref } from "../links/logic";
import { mayCreate } from "../new/logic";
import { chooseAction, confirmAction } from "../settings/parts";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { goBack, successHaptic, Tile } from "../shared/parts";
import { ProjectIcon } from "./ProjectIcon";
import { editProject } from "./ProjectsScreen";
import { ProjectTeamPanel } from "./ProjectTeamPanel";
import { useShownProject } from "./useProject";

type Tab = "channels" | "team" | "tasks";

/** A task still to be done: neither done nor canceled. */
const OPEN = new Set(["todo", "in_progress", "in_review"]);

/**
 * A project's page (ADR 0171, the phone), as the web's: its pixel icon and name, "…" with Editar projeto and Arquivar
 * (or Desarquivar) for whoever may create tasks; then Canais (its channels, the main one marked; a tap opens one, a
 * long press makes it the main one), Equipe (`ProjectTeamPanel`) and Tarefas (its open tasks and "Abrir quadro do
 * projeto": Tarefas filtered by it). Opening a project's page makes it the one the app shows (the web's rule).
 */
export function ProjectScreen({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const toast = useToast();
  const projects = useIssueProjects(orgId);
  const project = projects.data?.projects.find((p) => p.id === projectId);
  const channels = useChannels(orgId);
  const teams = useProjectTeams(orgId);
  const issues = useIssues(orgId, "", projectId);
  const action = useIssueProjectAction(orgId);
  const { choose, current } = useShownProject();
  const [tab, setTab] = useState<Tab>("channels");
  const pull = usePullRefresh(() =>
    Promise.allSettled([projects.refetch(), channels.refetch(), teams.refetch(), issues.refetch()]),
  );
  // A project's page makes it the one shown (archived ones are shown by none).
  const live = project && !project.archived;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the page knows the project
  useEffect(() => {
    if (live && current?.id !== projectId) choose(projectId);
  }, [live, projectId]);
  if (!project)
    return (
      <PushedLargeTitle title={t("projects.title")}>
        {projects.isLoading ? <SkeletonList rows={4} /> : <EmptyState title={t("projects.notFound")} />}
      </PushedLargeTitle>
    );
  const creates = mayCreate(org, "task");
  const fail = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  const archive = () =>
    action.mutate(
      { type: "update", projectId: project.id, archived: !project.archived },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: project.archived ? t("issues.projects.unarchive") : t("issues.projects.archive") });
          if (!project.archived) goBack("/projects");
        },
        onError: fail,
      },
    );
  const menu: HeaderMenuItem[] = creates
    ? [
        { icon: "pen", sf: "pencil", label: t("issues.projects.edit"), onPress: () => editProject(project.id) },
        {
          icon: "drive",
          sf: "folder",
          label: t("projects.folder.title"),
          onPress: () => router.push({ pathname: "/project-folder", params: { id: project.id } }),
        },
        {
          icon: "archive",
          sf: "archivebox",
          label: project.archived ? t("issues.projects.unarchive") : t("issues.projects.archive"),
          destructive: !project.archived,
          onPress: () =>
            project.archived
              ? archive()
              : confirmAction({
                  title: t("issues.projects.archive"),
                  text: project.name,
                  action: t("issues.projects.archive"),
                  cancel: t("common.cancel"),
                  onConfirm: archive,
                }),
        },
      ]
    : [];
  const all = channels.data ?? [];
  const mine = all.filter((c) => inProject(project, c));
  const team = teamOf(
    teams.data?.find((x) => x.projectId === project.id),
    all,
  );
  const open = (issues.data ?? []).filter((i) => OPEN.has(i.status));
  const makeMain = (channelId: string) =>
    action.mutate(
      { type: "update", projectId: project.id, workChannelId: channelId },
      { onSuccess: () => toast({ title: t("issues.projects.channel") }), onError: fail },
    );
  return (
    <PushedLargeTitle
      title={project.name}
      {...(menu.length > 0
        ? {
            actions: [
              {
                icon: "more",
                sf: "ellipsis",
                label: t("projects.rail.headMenu", { name: project.name }),
                menu,
                onPress: () => chooseAction(project.name, menu, t("common.cancel")),
              },
            ],
          }
        : {})}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <View style={styles.head}>
        <ProjectIcon name={project.name} color={project.color} size={40} />
        <Text variant="small" tone="muted" style={styles.grow}>
          {[
            t("projects.count.channels", { count: team.channels.length }),
            t("projects.count.people", { count: team.people.size }),
            t("projects.count.agents", { count: team.agents.size }),
            ...(project.folder ? [t("projects.folder.meta", { path: project.folder.path })] : []),
          ].join(" · ")}
        </Text>
        {project.archived ? <Tag label={t("issues.projects.archivedMark")} /> : null}
      </View>
      <View style={styles.tabs}>
        <Segmented
          wide
          items={[
            { key: "channels", label: t("projects.tabs.channels") },
            { key: "team", label: t("projects.tabs.team") },
            { key: "tasks", label: t("projects.tabs.tasks") },
          ]}
          value={tab}
          onChange={(k) => setTab(k as Tab)}
        />
      </View>
      {tab === "channels" ? (
        mine.length === 0 ? (
          <EmptyState
            title={t("projects.channels.empty")}
            {...(project.categoryId ? {} : { subtitle: t("projects.channels.noCategory") })}
          />
        ) : (
          mine.map((c, i) => {
            const main = c.id === project.workChannelId;
            return (
              <ListRow
                key={c.id}
                divider={i > 0}
                onPress={() => router.push(chatHref(c.id))}
                {...(creates && !main
                  ? {
                      onLongPress: () =>
                        chooseAction(
                          `#${c.name}`,
                          [{ icon: "flag", label: t("projects.channels.makeMain"), onPress: () => makeMain(c.id) }],
                          t("common.cancel"),
                        ),
                    }
                  : {})}
                accessibilityRole="button"
                leading={<Tile icon={c.visibility === "private" ? "lock" : "hash"} size={LIST_AVATAR} />}
                title={`#${c.name}`}
                {...(main ? { titleAside: <Tag label={t("projects.channels.main")} /> } : {})}
                {...(c.topic ? { sub: c.topic, subLines: 1 } : {})}
                unread={(c.unreadCount ?? 0) > 0 && c.isMember && !c.muted}
                chevron
              />
            );
          })
        )
      ) : tab === "team" ? (
        <ProjectTeamPanel project={project} team={team} />
      ) : (
        <>
          <View style={styles.bar}>
            <Button
              variant="secondary"
              size="sm"
              icon="issue"
              label={t("projects.tasks.board")}
              onPress={() => router.push({ pathname: "/issues", params: { project: project.id } })}
            />
          </View>
          {issues.isLoading ? (
            <SkeletonList rows={3} />
          ) : open.length === 0 ? (
            <EmptyState title={t("projects.tasks.empty")} />
          ) : (
            open.map((i, n) => (
              <ListRow
                key={i.id}
                divider={n > 0}
                onPress={() => router.push(`/issues/${i.number}`)}
                accessibilityRole="button"
                leading={<Tile icon="issue" size={LIST_AVATAR} />}
                title={taskTitleText(i.title)}
                titleLines={2}
                sub={`#${i.number} · ${t(`issues.status.${i.status}`)}`}
                subLines={1}
                chevron
              />
            ))
          )}
        </>
      )}
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: SCREEN_X, paddingBottom: 12 },
  grow: { flex: 1 },
  tabs: { paddingHorizontal: SCREEN_X, paddingBottom: 8 },
  bar: { flexDirection: "row", paddingHorizontal: SCREEN_X, paddingTop: 4, paddingBottom: 8 },
});
