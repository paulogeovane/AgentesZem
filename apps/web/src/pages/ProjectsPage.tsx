import { Link, useNavigate } from "@tanstack/react-router";
import type { Channel, IssueProject } from "@zemagent/client";
import {
  useChannels,
  useIssueProjectAction,
  useIssueProjects,
  useIssues,
  usePlaceChannel,
  useProjectTeams,
} from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { can, managesChannel } from "@zemagent/client/lib/permissions";
import {
  Button,
  Chip,
  CountChip,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Field,
  GroupHeading,
  Icon,
  Locked,
  PageHeader,
  ProjectIcon,
  Select,
  TabPanel,
  Tabs,
} from "@zemagent/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingCards } from "@/components/Loading";
import { NewChannelDialog } from "@/components/NewChannelDialog";
import { useOrg } from "@/components/org-context";
import { ProjectFolderDialog } from "@/components/ProjectFolderDialog";
import { ProjectTeamPanel, type Team, teamOf } from "@/components/ProjectTeam";
import { useRightHandLook } from "@/hooks/useRightHandLook";
import { isOpen } from "@/lib/issues";
import { useToast } from "@/lib/toast";
import { ProjectDialog } from "./IssueProjects";
import { StatusChip } from "./IssuesPage";
import "./projects.css";

/*
 * Projects as the workspace's unit (ADR 0171, addendum 2026-11-26): a project is its channels (its sidebar category's
 * and its main channel), its team (whoever is in those channels) and its tasks. The team is read from the channels'
 * members as the server lets me see them (`GET …/issue-projects/teams`), so nothing here keeps a list of its own.
 */

/** Projetos: every project, the archived ones last, each with its channels, people, agents and open tasks. */
export function ProjectsPage() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const projects = useIssueProjects(org.id);
  const teams = useProjectTeams(org.id);
  const channels = useChannels(org.id).data ?? [];
  const look = useRightHandLook();
  const [creating, setCreating] = useState(false);
  const mayCreate = can(org, "post");
  const list = projects.data?.projects ?? [];
  const open = list.filter((p) => !p.archived);
  const archived = list.filter((p) => p.archived);
  const card = (p: IssueProject) => {
    const team = teamOf(
      teams.data?.find((x) => x.projectId === p.id),
      channels,
    );
    return (
      <Link
        key={p.id}
        to="/org/$orgId/projects/$projectId"
        params={{ orgId: org.id, projectId: p.id }}
        className="ac-card ac-card--interactive project-card"
      >
        <ProjectIcon name={p.name} color={p.color} className="project-card__icon" />
        <span className="project-card__title">
          <span className="project-card__name">{p.name}</span>
        </span>
        <span className="project-card__meta">
          {[
            t("projects.count.channels", { count: team.channels.length }),
            t("projects.count.people", { count: team.people.size }),
            t("projects.count.agents", { count: team.agents.size }),
            t("projects.count.open", { count: p.open }),
          ].join(" · ")}
        </span>
      </Link>
    );
  };
  return (
    <div className="page page--list projects">
      <PageHeader
        title={t("projects.title")}
        meta={t("projects.subtitle")}
        actions={
          mayCreate &&
          list.length > 0 && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              {t("issues.projects.new")}
            </Button>
          )
        }
      />
      {projects.isLoading && <LoadingCards count={3} />}
      {projects.isError && !projects.data && (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      )}
      {projects.data && list.length === 0 && (
        <EmptyState
          size="page"
          agent={look}
          title={t("projects.empty.title")}
          actions={
            mayCreate && (
              <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                {t("issues.projects.new")}
              </Button>
            )
          }
        >
          {t("projects.empty.text")}
        </EmptyState>
      )}
      {open.length > 0 && <div className="project-list">{open.map(card)}</div>}
      {archived.length > 0 && (
        <section className="project-group" aria-label={t("issues.projects.archived")}>
          <GroupHeading title={t("issues.projects.archived")} count={archived.length} />
          <div className="project-list">{archived.map(card)}</div>
        </section>
      )}
      {creating && (
        <ProjectDialog
          onClose={() => setCreating(false)}
          onDone={(p) =>
            void navigate({ to: "/org/$orgId/projects/$projectId", params: { orgId: org.id, projectId: p.id } })
          }
        />
      )}
    </div>
  );
}

type ProjectTab = "channels" | "team" | "tasks";

/**
 * One project: its name and colour with Edit and Archive, then Canais (its channels, the main one marked, a new one or
 * one from elsewhere brought in), Equipe (who is in them, added to or taken out of all of them at once) and Tarefas
 * (its open tasks, and its board).
 */
export function ProjectPage({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const projects = useIssueProjects(org.id);
  const teams = useProjectTeams(org.id);
  const channels = useChannels(org.id).data ?? [];
  const action = useIssueProjectAction(org.id);
  const toast = useToast();
  const [tab, setTab] = useState<ProjectTab>("channels");
  const [editing, setEditing] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const project = projects.data?.projects.find((p) => p.id === projectId);
  const team = teamOf(
    teams.data?.find((x) => x.projectId === projectId),
    channels,
  );
  if (projects.isLoading) return <LoadingCards count={2} />;
  if (projects.isError && !projects.data)
    return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  if (!project)
    return (
      <div className="page projects">
        <EmptyState size="page" title={t("projects.notFound")}>
          <Link to="/org/$orgId/projects" params={{ orgId: org.id }}>
            {t("projects.all")}
          </Link>
        </EmptyState>
      </div>
    );
  const posts = can(org, "post");
  const archive = () =>
    action.mutate(
      { type: "update", projectId: project.id, archived: !project.archived },
      { onError: (e) => toast.show(errorText(t, e), "error") },
    );
  return (
    <div className="page projects project-page">
      <PageHeader
        title={
          <>
            <ProjectIcon name={project.name} color={project.color} className="project-page__icon" />
            {project.name}
          </>
        }
        lead={
          <Link to="/org/$orgId/projects" params={{ orgId: org.id }} className="project-page__back">
            <Icon name="chevronLeft" size={16} />
            <span>{t("projects.title")}</span>
          </Link>
        }
        meta={[
          project.archived ? t("issues.projects.archivedMark") : null,
          t("projects.count.channels", { count: team.channels.length }),
          t("projects.count.people", { count: team.people.size }),
          t("projects.count.agents", { count: team.agents.size }),
          project.folder ? t("projects.folder.meta", { path: project.folder.path }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          posts && (
            <>
              <Button icon="archive" onClick={archive} loading={action.isPending}>
                {project.archived ? t("issues.projects.unarchive") : t("issues.projects.archive")}
              </Button>
              <Button icon="drive" onClick={() => setFolderOpen(true)}>
                {t("projects.folder.button")}
              </Button>
              <Button icon="edit" onClick={() => setEditing(true)}>
                {t("issues.projects.edit")}
              </Button>
            </>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        label={project.name}
        items={[
          { value: "channels", label: t("projects.tabs.channels"), count: team.channels.length },
          { value: "team", label: t("projects.tabs.team"), count: team.people.size + team.agents.size },
          { value: "tasks", label: t("projects.tabs.tasks"), count: project.open },
        ]}
      >
        <TabPanel value="channels">
          <ProjectChannels project={project} team={team} />
        </TabPanel>
        <TabPanel value="team">
          <ProjectTeamPanel project={project} team={team} />
        </TabPanel>
        <TabPanel value="tasks">
          <ProjectTasks project={project} />
        </TabPanel>
      </Tabs>
      {editing && <ProjectDialog project={project} onClose={() => setEditing(false)} />}
      {folderOpen && <ProjectFolderDialog project={project} onClose={() => setFolderOpen(false)} />}
    </div>
  );
}

/**
 * Canais: the project's channels I see, its main one first-marked, each with its topic, how many are in it and what is
 * unread. "Novo canal" makes one in its category (it starts with the team); "Adicionar canal existente" moves one in
 * as the sidebar does (its creator or who manages channels). A project not in the sidebar has only its main channel,
 * and who manages channels gives it its section here.
 */
function ProjectChannels({ project, team }: { project: IssueProject; team: Team }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const action = useIssueProjectAction(org.id);
  const place = usePlaceChannel(org.id);
  const all = useChannels(org.id).data ?? [];
  const [creating, setCreating] = useState(false);
  const [bringing, setBringing] = useState(false);
  const categoryId = project.categoryId ?? null;
  const failed = (e: unknown) => toast.show(errorText(t, e), "error");
  const movable = categoryId
    ? all.filter((c) => c.categoryId !== categoryId && c.isMember && managesChannel(c, me.user.id, org))
    : [];
  const makeMain = (c: Channel) =>
    action.mutate({ type: "update", projectId: project.id, workChannelId: c.id }, { onError: failed });
  return (
    <section className="project-section">
      <div className="project-section__bar">
        {categoryId && can(org, "create_channels") && (
          <Button icon="plus" variant="primary" onClick={() => setCreating(true)}>
            {t("projects.channels.new")}
          </Button>
        )}
        {movable.length > 0 && (
          <Button icon="move" onClick={() => setBringing(true)}>
            {t("projects.channels.addExisting")}
          </Button>
        )}
        {!categoryId && can(org, "manage_channels") && (
          <Button
            icon="layers"
            onClick={() =>
              action.mutate({ type: "update", projectId: project.id, category: true }, { onError: failed })
            }
          >
            {t("issues.projects.sidebar")}
          </Button>
        )}
      </div>
      {!categoryId && <p className="small muted">{t("projects.channels.noCategory")}</p>}
      {team.channels.length === 0 ? (
        <p className="muted">{t("projects.channels.empty")}</p>
      ) : (
        <ul className="project-rows">
          {team.channels.map(({ channel: c, count }) => {
            const main = c.id === project.workChannelId;
            const unread = c.isMember ? (c.unreadCount ?? 0) : 0;
            return (
              <li key={c.id} className="project-row">
                <Link
                  to="/org/$orgId/c/$channelId"
                  params={{ orgId: org.id, channelId: c.id }}
                  className="project-row__main"
                >
                  <Icon name={c.visibility === "private" ? "lock" : "channel"} size={16} />
                  <span className="project-row__text">
                    <span className="project-row__name">
                      {c.name}
                      {main && <Chip tone="info">{t("projects.channels.main")}</Chip>}
                    </span>
                    {c.topic && <span className="small muted project-row__sub">{c.topic}</span>}
                  </span>
                </Link>
                <span className="small muted">{t("projects.count.members", { count })}</span>
                {unread > 0 && <CountChip>{unread}</CountChip>}
                {!main && posts(c) && (
                  <Button size="sm" variant="ghost" onClick={() => makeMain(c)} disabled={action.isPending}>
                    {t("projects.channels.makeMain")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <NewChannelDialog open={creating} onOpenChange={setCreating} category={categoryId} />
      {bringing && categoryId && (
        <BringChannelDialog
          channels={movable}
          onClose={() => setBringing(false)}
          onPick={(channelId) =>
            place.mutate({ channelId, categoryId }, { onError: failed, onSuccess: () => setBringing(false) })
          }
          pending={place.isPending}
        />
      )}
    </section>
  );
}

/** The main channel is one I'm in and may post in (`postableChannel` on the server). */
const posts = (c: Channel) => c.isMember && c.can?.post !== false;

/** "Adicionar canal existente": one of the channels I may move, into the project's category. */
function BringChannelDialog({
  channels,
  onClose,
  onPick,
  pending,
}: {
  channels: Channel[];
  onClose: () => void;
  onPick: (channelId: string) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState(channels[0]?.id ?? "");
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("projects.channels.addExisting")}
      description={t("projects.channels.addExistingHint")}
      closeLabel={t("common.close")}
      width={440}
    >
      <Locked when={pending}>
        <DialogBody>
          <Field label={t("projects.channels.pick")} id="project-bring-channel">
            <Select
              value={picked}
              onValueChange={setPicked}
              options={channels.map((c) => ({ value: c.id, label: `#${c.name}` }))}
            />
          </Field>
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={onClose} disabled={pending}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" disabled={!picked || pending} loading={pending} onClick={() => onPick(picked)}>
          {t("projects.channels.bring")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Tarefas: the project's open tasks, and its board (Tarefas filtered by it) for the rest. */
function ProjectTasks({ project }: { project: IssueProject }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const issues = useIssues(org.id, "", project.id, { poll: false });
  const open = (issues.data ?? []).filter(isOpen);
  return (
    <section className="project-section">
      <div className="project-section__bar">
        <Button
          variant="primary"
          icon="issues"
          onClick={() =>
            void navigate({ to: "/org/$orgId/issues", params: { orgId: org.id }, search: { project: project.id } })
          }
        >
          {t("projects.tasks.board")}
        </Button>
      </div>
      {issues.isLoading && <LoadingCards count={2} />}
      {issues.isSuccess && open.length === 0 && <p className="muted">{t("projects.tasks.empty")}</p>}
      {open.length > 0 && (
        <ul className="project-rows">
          {open.map((i) => (
            <li key={i.id} className="project-row">
              <Link
                to="/org/$orgId/issues/$number"
                params={{ orgId: org.id, number: String(i.number) }}
                className="project-row__main"
              >
                <span className="small muted">#{i.number}</span>
                <span className="project-row__text">
                  <span className="project-row__name">{i.title}</span>
                </span>
              </Link>
              <StatusChip status={i.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
