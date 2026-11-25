import type { Channel, IssueProject, ProjectTeamChange } from "@agenteschat/client";
import { useProjectTeamAction } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { teamOf } from "@agenteschat/client/lib/projects";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { Button, Chip, Dialog, DialogBody, DialogFooter, GroupHeading, Locked } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { ActorAvatar } from "./AgentAvatar";
import { memberOf, PeoplePicker, type PickKey } from "./MemberPicker";
import { useOrg } from "./org-context";
import "@/pages/projects.css";

/*
 * A project's team (ADR 0171, addenda 2026-11-26 and 2026-11-28): whoever is in its channels, read from their members
 * as the server lets me see them (`GET …/issue-projects/teams`). The project's page (its Equipe tab) and Equipe with a
 * project shown draw the same panel.
 */

/** A project's team as I see it (shared with the phone: `@agenteschat/client/lib/projects`). */
export { teamOf };

export type Team = ReturnType<typeof teamOf<Channel>>;

/** What a team change says: how many channels changed, then the ones that refused, by name and why. */
function useChangeToast() {
  const { t } = useTranslation();
  const toast = useToast();
  return (name: string, added: boolean, change: ProjectTeamChange) => {
    const refused = change.failed.map((f) => `#${f.name}`).join(", ");
    toast.show(
      change.changed.length === 0
        ? t("projects.team.unchanged", { name })
        : t(added ? "projects.team.added" : "projects.team.removed", { name, count: change.changed.length }),
      change.failed.length > 0 ? "error" : "success",
      undefined,
      refused ? t("projects.team.refused", { channels: refused }) : undefined,
    );
  };
}

/**
 * Equipe: the people and the agents in the project's channels I read, each with how many of them they're in. "Adicionar
 * à equipe" puts who I pick in every one of them; "Remover da equipe" takes one out of all, after asking. Each channel
 * keeps its own rule (the server reports the ones that refused).
 */
/** A row of the team: who, in how many of its channels; `hand` for the right hand, which is in every project. */
interface TeamRow {
  id: string;
  n: number;
  name: string;
  hand?: boolean;
}

export function ProjectTeamPanel({ project, team }: { project: IssueProject; team: Team }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const teamAction = useProjectTeamAction(org.id);
  const said = useChangeToast();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ type: "person" | "agent"; id: string; name: string } | null>(null);
  const total = team.channels.length;
  const reads = team.channels.filter((c) => c.reads).length;
  // Who may change the team somewhere: a channel of it they manage, or (agents) one they place.
  const changes = team.channels.some((c) => c.channel.can?.manage) || can(org, "manage_channels");
  const people: TeamRow[] = [...team.people.entries()]
    .map(([id, n]) => ({ id, n, name: dir.memberById.get(id)?.name ?? t("channel.unknownPerson") }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // The right hand (ADR 0137) is above the projects: on every team, first among the agents, never taken out of one.
  const rightHand = dir.agents.find((a) => isRightHand(a) && a.canTalk !== false);
  const agents: TeamRow[] = [
    ...(rightHand ? [{ id: rightHand.id, n: 0, name: rightHand.name, hand: true }] : []),
    ...[...team.agents.entries()]
      .filter(([id]) => id !== rightHand?.id)
      .map(([id, n]) => ({ id, n, name: dir.anyAgent(id)?.name ?? t("channel.unknownAgent") }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const group = (title: string, type: "person" | "agent", rows: TeamRow[]) =>
    rows.length > 0 && (
      <section className="project-group" aria-label={title}>
        <GroupHeading title={title} count={rows.length} />
        <ul className="project-rows">
          {rows.map((r) => (
            <li key={r.id} className="project-row">
              <Link
                to={type === "agent" ? "/org/$orgId/dm/agent/$agentId" : "/org/$orgId/dm/person/$userId"}
                params={type === "agent" ? { orgId: org.id, agentId: r.id } : { orgId: org.id, userId: r.id }}
                className="project-row__main"
              >
                <ActorAvatar actor={{ type, id: r.id }} size="sm" name={r.name} />
                <span className="project-row__text">
                  <span className="project-row__name">
                    {r.name}
                    {r.hand && <Chip tone="info">{t("rightHand.labelCapitalized")}</Chip>}
                  </span>
                  <span className="small muted project-row__sub">
                    {r.hand
                      ? t("projects.team.rightHand")
                      : t("projects.team.inChannels", { count: r.n, total: reads })}
                  </span>
                </span>
              </Link>
              {!r.hand && (changes || type === "agent") && (
                <Button size="sm" variant="ghost" onClick={() => setRemoving({ type, id: r.id, name: r.name })}>
                  {t("projects.team.remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <section className="project-section">
      <div className="project-section__bar">
        {total > 0 && (
          <Button icon="personAdd" variant="primary" onClick={() => setAdding(true)}>
            {t("projects.team.add")}
          </Button>
        )}
      </div>
      {total === 0 ? (
        <p className="muted">{t("projects.channels.empty")}</p>
      ) : people.length + agents.filter((a) => !a.hand).length === 0 ? (
        <p className="muted">{t("projects.team.empty")}</p>
      ) : (
        <>
          {group(t("projects.team.people"), "person", people)}
          {group(t("projects.team.agents"), "agent", agents)}
        </>
      )}
      {reads < total && <p className="small muted">{t("projects.team.unread", { count: total - reads })}</p>}
      {adding && <AddToTeamDialog project={project} onClose={() => setAdding(false)} />}
      {removing && (
        <Dialog
          open
          onOpenChange={(open) => !open && !teamAction.isPending && setRemoving(null)}
          title={t("projects.team.removeTitle", { name: removing.name })}
          description={t("projects.team.removeBody", { project: project.name })}
          closeLabel={t("common.close")}
          width={440}
        >
          <DialogFooter>
            <Button onClick={() => setRemoving(null)} disabled={teamAction.isPending}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={teamAction.isPending}
              disabled={teamAction.isPending}
              onClick={() =>
                teamAction.mutate(
                  {
                    type: "remove",
                    projectId: project.id,
                    member: removing.type === "agent" ? { agentId: removing.id } : { userId: removing.id },
                  },
                  {
                    onSuccess: (change) => {
                      said(removing.name, false, change);
                      setRemoving(null);
                    },
                    onError: (e) => toast.show(errorText(t, e), "error"),
                  },
                )
              }
            >
              {t("projects.team.remove")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </section>
  );
}

/** "Adicionar à equipe": people and agents picked as for a new channel, each put in every channel of the project. */
function AddToTeamDialog({ project, onClose }: { project: IssueProject; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const teamAction = useProjectTeamAction(org.id);
  const said = useChangeToast();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<PickKey>>(new Set());
  const [busy, setBusy] = useState(false);
  const nameOf = (key: PickKey) => {
    const { agentId, userId } = memberOf(key);
    return agentId
      ? (dir.anyAgent(agentId)?.name ?? t("channel.unknownAgent"))
      : (dir.memberById.get(userId ?? "")?.name ?? t("channel.unknownPerson"));
  };
  const add = async () => {
    setBusy(true);
    try {
      for (const key of selected) {
        const change = await teamAction.mutateAsync({ type: "add", projectId: project.id, member: memberOf(key) });
        said(nameOf(key), true, change);
      }
      onClose();
    } catch (e) {
      toast.show(errorText(t, e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t("projects.team.add")}
      description={t("projects.team.addHint", { project: project.name })}
      closeLabel={t("common.close")}
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (selected.size > 0) void add();
        }}
      >
        <Locked when={busy}>
          <DialogBody>
            <PeoplePicker
              label={t("projects.team.pick")}
              searchLabel={t("newChannel.membersSearch")}
              emptyText={(q) => t("newChannel.membersEmpty", { q })}
              selected={selected}
              onChange={setSelected}
              channel
            />
          </DialogBody>
        </Locked>
        <DialogFooter bar note={t("newChannel.selected", { count: selected.size })}>
          <Button onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || selected.size === 0} loading={busy}>
            {t("projects.team.addButton")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
