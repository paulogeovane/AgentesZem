import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type IssueProjectRef,
  keys,
  useApi,
  useChannelCategories,
  useChannels,
  useIssueProjectAction,
  useIssueProjects,
} from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { PROJECT_COLORS, PROJECT_NAME_MAX } from "@zemagent/client/lib/issue-projects";
import { can } from "@zemagent/client/lib/permissions";
import {
  createProjectWithChannel,
  freeProjectColor,
  mainChannelChoices,
  projectChange,
  projectChannelName,
  toChannelName,
} from "@zemagent/client/lib/projects";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SCREEN_X, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { NEXT_FIELD, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useColors, useMeId, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import { ProjectIcon } from "./ProjectIcon";
import { useShownProject } from "./useProject";

/** "Sem canal" in the main channel's picker. */
const NO_CHANNEL = "none";
/** A colour's swatch: the project's own icon in it. */
const SWATCH = 40;

/**
 * "Novo projeto" and "Editar projeto" (ADR 0171, addendum 2026-11-25), as the web's dialog, on the settings' form page:
 * Nome, Cor (the project's own pixel icon in each of the roles' colours), Canal principal (its category's channels I'm
 * in, then the others I may move, which move into it; "Sem canal") and Mostrar na barra lateral (who manages channels;
 * a project already in the sidebar stays there). The same change as the web's (`projectChange`) and the server's
 * errors in its words (`errorText`: a name taken, a category taken, a channel that can't move). A new project becomes
 * the one shown and opens its page.
 */
export function ProjectEditScreen({ projectId }: { projectId?: string | undefined }) {
  const { t } = useTranslation();
  const c = useColors();
  const toast = useToast();
  const orgId = useOrgId();
  const meId = useMeId();
  const { org } = useOrg();
  const { choose } = useShownProject();
  const action = useIssueProjectAction(orgId);
  const projects = useIssueProjects(orgId).data?.projects ?? [];
  const project = projectId ? projects.find((p) => p.id === projectId) : undefined;
  const manages = can(org, "manage_channels");
  const categoryId = project?.categoryId ?? null;
  const category = (useChannelCategories(orgId).data ?? []).find((x) => x.id === categoryId);
  const channels = useChannels(orgId).data ?? [];
  const [name, setName] = useState(project?.name ?? "");
  const [picked, setPicked] = useState<string | null>(project?.color ?? null);
  const color = picked ?? freeProjectColor(projects);
  const [workChannelId, setWorkChannelId] = useState<string | null>(project?.workChannelId ?? null);
  // A new project goes to the sidebar by default for who may put it there; an existing one, once asked.
  const [inSidebar, setInSidebar] = useState(project ? categoryId !== null : manages);
  const { here, elsewhere } = mainChannelChoices(channels, project, meId ?? undefined, org);
  const channel = channels.find((x) => x.id === workChannelId);
  const change = projectChange(project, { name, color, workChannelId, inSidebar, manages });
  // "Novo projeto" (addendum 2026-11-26): its channel is a new one, named here (from the project's name until edited).
  const api = useApi();
  const qc = useQueryClient();
  const [channelName, setChannelName] = useState<string | null>(null);
  const newChannel = channelName ?? projectChannelName(name);
  const create = useMutation({
    mutationFn: () =>
      createProjectWithChannel(api, orgId, {
        name,
        color,
        ...(manages && !inSidebar ? { category: false as const } : {}),
        channelName: newChannel,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.issueProjects(orgId) });
      void qc.invalidateQueries({ queryKey: keys.channels(orgId) });
      void qc.invalidateQueries({ queryKey: keys.channelCategories(orgId) });
    },
  });
  const pending = action.isPending || create.isPending;
  const leave = useUnsavedGuard(change !== null && !pending);
  const pickChannel = () =>
    void pickOne({
      title: t("issues.projects.channel"),
      note: t("issues.projects.channelHint"),
      value: workChannelId ?? NO_CHANNEL,
      search: true,
      options: [
        { key: NO_CHANNEL, label: t("issues.projects.noChannel"), leading: { kind: "icon", name: "circle" } },
        ...here.map((x) => ({
          key: x.id,
          label: `#${x.name}`,
          leading: { kind: "icon" as const, name: "hash" as const },
          ...(elsewhere.length > 0 ? { section: t("issues.projects.channelsHere") } : {}),
        })),
        ...elsewhere.map((x) => ({
          key: x.id,
          label: `#${x.name}`,
          leading: { kind: "icon" as const, name: "hash" as const },
          section: t("issues.projects.channelsElsewhere"),
        })),
      ],
    }).then((key) => {
      if (key !== null) setWorkChannelId(key === NO_CHANNEL ? null : key);
    });
  const save = () => {
    if (!name.trim() || pending) return;
    if (!project) {
      create.mutate(undefined, {
        onSuccess: (made) => {
          successHaptic();
          leave();
          choose(made.id);
          router.replace(`/projects/${made.id}`);
        },
        onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
      });
      return;
    }
    if (!change) {
      goBack();
      return;
    }
    action.mutate(change, {
      onSuccess: (saved) => {
        successHaptic();
        leave();
        const made = saved as IssueProjectRef | undefined;
        if (!project && made?.id) {
          choose(made.id);
          router.replace(`/projects/${made.id}`);
        } else goBack();
      },
      onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
    });
  };
  return (
    <SettingsPage
      title={t(project ? "issues.projects.edit" : "issues.projects.new")}
      action={{
        label: project ? t("common.save") : t("issues.projects.create"),
        disabled: !name.trim() || pending,
        onPress: save,
      }}
      locked={pending}
    >
      <View style={styles.fields}>
        <View>
          <GroupedHeader>{t("rolesPage.name")}</GroupedHeader>
          <TextArea
            value={name}
            onChangeText={setName}
            placeholder={t("rolesPage.name")}
            accessibilityLabel={t("rolesPage.name")}
            multiline={false}
            minHeight={50}
            maxLength={PROJECT_NAME_MAX}
            {...NEXT_FIELD}
          />
        </View>
        <View>
          <GroupedHeader>{t("rolesPage.color")}</GroupedHeader>
          <View style={styles.colors} accessibilityRole="radiogroup" accessibilityLabel={t("rolesPage.color")}>
            {PROJECT_COLORS.map((x) => (
              <Pressable
                key={x}
                onPress={() => setPicked(x)}
                accessibilityRole="radio"
                accessibilityState={{ checked: color === x }}
                accessibilityLabel={t("rolesPage.colorOf", { color: x })}
                hitSlop={4}
                style={[styles.swatch, { borderColor: color === x ? c.ink : "transparent" }]}
              >
                <ProjectIcon name={name.trim() || "?"} color={x} size={SWATCH} />
              </Pressable>
            ))}
          </View>
        </View>
        {project ? (
          <View>
            <GroupedList>
              <GroupedRow
                icon="hash"
                label={t("issues.projects.channel")}
                value={channel ? `#${channel.name}` : t("issues.projects.noChannel")}
                chevron
                onPress={pickChannel}
              />
            </GroupedList>
            <GroupedFooter>{t("issues.projects.channelHint")}</GroupedFooter>
          </View>
        ) : (
          <View>
            <GroupedHeader>{t("issues.projects.channel")}</GroupedHeader>
            <TextArea
              value={newChannel}
              onChangeText={(v) => setChannelName(toChannelName(v))}
              placeholder={t("newChannel.namePlaceholder")}
              accessibilityLabel={t("issues.projects.channel")}
              multiline={false}
              minHeight={50}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <GroupedFooter>{t("issues.projects.channelHint")}</GroupedFooter>
          </View>
        )}
        <View>
          <GroupedList>
            <GroupedRow
              icon="list"
              label={t("issues.projects.sidebar")}
              toggle={inSidebar}
              disabled={!manages || categoryId !== null}
              onPress={() => setInSidebar((on) => !on)}
            />
          </GroupedList>
          <GroupedFooter>
            {categoryId
              ? t("issues.projects.inSidebar", { name: category?.name ?? project?.name ?? "" })
              : manages
                ? t("issues.projects.sidebarHint")
                : t("issues.projects.sidebarManagers")}
          </GroupedFooter>
        </View>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  fields: { paddingTop: 4, gap: 12 },
  colors: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: SCREEN_X },
  swatch: { borderWidth: 2, borderRadius: SWATCH * 0.3 + 3, padding: 1 },
});
