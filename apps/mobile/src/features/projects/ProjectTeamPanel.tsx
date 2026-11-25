import {
  type Channel,
  type IssueProject,
  type ProjectTeamChange,
  useMembers,
  useProjectTeamAction,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import type { teamOf } from "@agenteschat/client/lib/projects";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, LIST_AVATAR, ListRow, SCREEN_X, SectionHeader, Text, useToast } from "@/ui";
import { useOpenDm } from "../new/useOpenDm";
import { chooseAction, confirmAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { successHaptic } from "../shared/parts";

export type Team = ReturnType<typeof teamOf<Channel>>;

/** A row of the team: who, in how many of its channels; `hand` for the right hand, which is on every project's team. */
interface TeamRow {
  type: "person" | "agent";
  id: string;
  n: number;
  name: string;
  hand?: boolean;
}

/** What a team change says: how many channels changed, then the ones that refused, by name. */
function useChangeToast() {
  const { t } = useTranslation();
  const toast = useToast();
  return (name: string, added: boolean, change: ProjectTeamChange) => {
    const refused = change.failed.map((f) => `#${f.name}`).join(", ");
    toast({
      title:
        change.changed.length === 0
          ? t("projects.team.unchanged", { name })
          : t(added ? "projects.team.added" : "projects.team.removed", { name, count: change.changed.length }),
      ...(refused ? { subtitle: t("projects.team.refused", { channels: refused }) } : {}),
      icon: change.failed.length > 0 ? "x" : "check",
    });
  };
}

/**
 * A project's team (ADR 0171, addenda 2026-11-26 and 2026-11-28), as the web's panel: the people and the agents in
 * its channels I read, each with how many of them they're in; the right hand first among the agents, marked as on every
 * project's team and never offered for removal. "Adicionar à equipe" picks one person or agent (the app's picker, with
 * its search) and puts them in every channel of the project, each by its own rule; a row's menu opens their DM or takes
 * them out of all, after asking. The project's page (Equipe) and Equipe with "Este projeto" draw it.
 */
export function ProjectTeamPanel({ project, team }: { project: IssueProject; team: Team }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const orgId = useOrgId();
  const meId = useMeId();
  const dir = useDirectory();
  const members = useMembers(orgId).data ?? [];
  const action = useProjectTeamAction(orgId);
  const said = useChangeToast();
  const toast = useToast();
  const openDm = useOpenDm();
  const total = team.channels.length;
  const reads = team.channels.filter((c) => c.reads).length;
  // Who may change the team somewhere: a channel of it they manage, or (agents) one they place.
  const changes = team.channels.some((c) => c.channel.can?.manage) || can(org, "manage_channels");
  const people: TeamRow[] = [...team.people.entries()]
    .map(([id, n]) => ({
      type: "person" as const,
      id,
      n,
      name: dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rightHand = rightHandOf(dir.agents);
  const hand = rightHand && rightHand.canTalk !== false ? rightHand : undefined;
  const agents: TeamRow[] = [
    ...(hand ? [{ type: "agent" as const, id: hand.id, n: 0, name: hand.name, hand: true }] : []),
    ...[...team.agents.entries()]
      .filter(([id]) => id !== hand?.id)
      .map(([id, n]) => ({ type: "agent" as const, id, n, name: dir.anyAgent(id)?.name ?? t("channel.unknownAgent") }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const member = (r: Pick<TeamRow, "type" | "id">) => (r.type === "agent" ? { agentId: r.id } : { userId: r.id });
  const add = async () => {
    const inTeam = new Set([...team.people.keys(), ...team.agents.keys()]);
    const key = await pickOne({
      title: t("projects.team.add"),
      note: t("projects.team.addHint", { project: project.name }),
      search: true,
      options: [
        ...members
          .filter((m) => !inTeam.has(m.userId))
          .map((m) => ({
            key: `person:${m.userId}`,
            label: m.userId === meId ? `${m.name} (${t("mobile.issues.you")})` : m.name,
            leading: { kind: "person" as const, userId: m.userId },
            section: t("projects.team.people"),
          })),
        ...dir.agents
          .filter((a) => a.id !== hand?.id && !inTeam.has(a.id))
          .map((a) => ({
            key: `agent:${a.id}`,
            label: a.name,
            ...(a.role ? { sub: a.role } : {}),
            leading: { kind: "agent" as const, agentId: a.id },
            section: t("projects.team.agents"),
          })),
      ],
    });
    if (!key) return;
    const [type, id = ""] = key.split(":") as ["person" | "agent", string];
    const name = dir.nameOf({ type, id });
    action.mutate(
      { type: "add", projectId: project.id, member: member({ type, id }) },
      {
        onSuccess: (change) => {
          successHaptic();
          said(name, true, change);
        },
        onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
      },
    );
  };
  const remove = (r: TeamRow) =>
    confirmAction({
      title: t("projects.team.removeTitle", { name: r.name }),
      text: t("projects.team.removeBody", { project: project.name }),
      action: t("projects.team.remove"),
      cancel: t("common.cancel"),
      onConfirm: () =>
        action.mutate(
          { type: "remove", projectId: project.id, member: member(r) },
          {
            onSuccess: (change) => said(r.name, false, change),
            onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
          },
        ),
    });
  const open = (r: TeamRow) => {
    const dm = () => void openDm(r.type === "agent" ? { agentId: r.id } : { userId: r.id });
    if (r.hand || !(changes || r.type === "agent")) return dm();
    chooseAction(
      r.name,
      [
        { icon: "chat", label: t("mobile.projects.message"), onPress: dm },
        { icon: "x", label: t("projects.team.remove"), destructive: true, onPress: () => remove(r) },
      ],
      t("common.cancel"),
    );
  };
  const group = (title: string, rows: TeamRow[]) =>
    rows.length > 0 ? (
      <View>
        <SectionHeader title={title} count={rows.length} />
        {rows.map((r, i) => (
          <ListRow
            key={r.id}
            divider={i > 0}
            onPress={() => open(r)}
            accessibilityRole="button"
            leading={<Face who={{ type: r.type, id: r.id }} size={LIST_AVATAR} live={false} />}
            title={r.name}
            sub={r.hand ? t("projects.team.rightHand") : t("projects.team.inChannels", { count: r.n, total: reads })}
            subLines={1}
          />
        ))}
      </View>
    ) : null;
  return (
    <View>
      {total > 0 ? (
        <View style={styles.bar}>
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            label={t("projects.team.add")}
            loading={action.isPending}
            onPress={() => void add()}
          />
        </View>
      ) : null}
      {total === 0 ? (
        <EmptyState title={t("projects.channels.empty")} />
      ) : people.length + agents.filter((a) => !a.hand).length === 0 ? (
        <>
          <EmptyState title={t("projects.team.empty")} />
          {group(t("projects.team.agents"), agents)}
        </>
      ) : (
        <>
          {group(t("projects.team.people"), people)}
          {group(t("projects.team.agents"), agents)}
        </>
      )}
      {reads < total ? (
        <Text variant="footnote" tone="faint" style={styles.note}>
          {t("projects.team.unread", { count: total - reads })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", paddingHorizontal: SCREEN_X, paddingTop: 4, paddingBottom: 8 },
  note: { paddingHorizontal: SCREEN_X, paddingTop: 12 },
});
