import { useIssueProjects, useMachineFolders, useMachines, useSetProjectFolder } from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SkeletonList, useToast } from "@/ui";
import { SettingsPage } from "../settings/parts";
import { useMeId, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";
import { TextArea } from "../shared/TextArea";

/** The folder inside `path` named `name`, on Windows or elsewhere. */
const joinPath = (path: string, name: string) => {
  const sep = /^[A-Za-z]:\\/.test(path) || path.includes("\\") ? "\\" : "/";
  return path.endsWith(sep) ? `${path}${name}` : `${path}${sep}${name}`;
};

/**
 * "Pasta do projeto" on the phone (addendum 2026-11-26), as the web's: the person browses the folders of a computer
 * they connected and picks the one where the project's code lives. "Usar esta pasta" allows it there for the agents on
 * that computer; turns in the project's channels then start in it.
 */
export function ProjectFolderScreen({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const meId = useMeId();
  const toast = useToast();
  const project = useIssueProjects(orgId).data?.projects.find((p) => p.id === projectId);
  const machines = useMachines(orgId).data ?? [];
  const mine = machines.filter((m) => m.kind !== "managed" && m.pairedBy?.id === meId);
  const current = project?.folder ?? null;
  const [machineId, setMachineId] = useState<string | null>(current?.machineId ?? null);
  const chosen = mine.find((m) => m.id === machineId) ?? (mine.length === 1 ? mine[0] : undefined);
  const [path, setPath] = useState<string | null>(current?.path ?? null);
  const [typed, setTyped] = useState("");
  const [hidden, setHidden] = useState(false);
  const folders = useMachineFolders(orgId, chosen?.online ? chosen.id : null, path, hidden);
  const save = useSetProjectFolder(orgId);
  const here = folders.data?.path ?? null;
  const fail = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  const go = (to: string | null) => {
    setPath(to);
    setTyped("");
  };
  const pick = () => {
    if (!chosen || !here || save.isPending) return;
    save.mutate(
      { projectId, folder: { machineId: chosen.id, path: here } },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("projects.folder.saved", { path: here }) });
          goBack();
        },
        onError: fail,
      },
    );
  };
  const clear = () =>
    save.mutate(
      { projectId, folder: null },
      {
        onSuccess: () => {
          successHaptic();
          goBack();
        },
        onError: fail,
      },
    );
  const pickComputer = () =>
    void pickOne({
      title: t("projects.folder.computer"),
      value: chosen?.id ?? "",
      options: mine.map((m) => ({
        key: m.id,
        label: m.online ? m.name : t("projects.folder.offlineMark", { name: m.name }),
        leading: { kind: "icon" as const, name: "laptop" as const },
      })),
    }).then((key) => {
      if (key !== null && key !== chosen?.id) {
        setMachineId(key);
        go(null);
      }
    });
  return (
    <SettingsPage
      title={t("projects.folder.title")}
      action={{
        label: t("projects.folder.use"),
        disabled: !here || !chosen?.online || save.isPending,
        onPress: pick,
      }}
      locked={save.isPending}
    >
      <View style={styles.fields}>
        <GroupedFooter>{t("projects.folder.lead")}</GroupedFooter>
        {mine.length === 0 ? (
          <EmptyState title={t("projects.folder.noComputer")} />
        ) : (
          <>
            <GroupedList>
              <GroupedRow
                icon="laptop"
                label={t("projects.folder.computer")}
                value={chosen?.name ?? t("projects.folder.pickComputer")}
                chevron={mine.length > 1}
                {...(mine.length > 1 ? { onPress: pickComputer } : {})}
              />
              {current ? (
                <GroupedRow
                  icon="trash"
                  label={t("projects.folder.clear")}
                  sub={current.path}
                  disabled={save.isPending}
                  onPress={clear}
                />
              ) : null}
            </GroupedList>
            {chosen && !chosen.online ? <GroupedFooter>{t("projects.folder.offline")}</GroupedFooter> : null}
            {chosen?.online ? (
              <>
                <View>
                  <GroupedHeader>{here ?? "…"}</GroupedHeader>
                  <GroupedList>
                    <GroupedRow
                      icon="up"
                      label={t("projects.folder.up")}
                      disabled={!folders.data?.parent}
                      onPress={() => go(folders.data?.parent ?? null)}
                    />
                    <GroupedRow
                      icon="home"
                      label={t("projects.folder.home")}
                      onPress={() => go(folders.data?.home ?? null)}
                    />
                    <GroupedRow
                      icon="eye"
                      label={t("projects.folder.hidden")}
                      toggle={hidden}
                      onPress={() => setHidden((on) => !on)}
                    />
                  </GroupedList>
                </View>
                <View>
                  <GroupedHeader>{t("projects.folder.typePath")}</GroupedHeader>
                  <TextArea
                    value={typed}
                    onChangeText={setTyped}
                    placeholder={here ?? t("projects.folder.typePath")}
                    accessibilityLabel={t("projects.folder.typePath")}
                    multiline={false}
                    minHeight={50}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    onSubmitEditing={() => typed.trim() && go(typed.trim())}
                  />
                </View>
                {folders.isError ? (
                  <GroupedFooter>{errorText(t, folders.error)}</GroupedFooter>
                ) : folders.isLoading ? (
                  <SkeletonList rows={5} />
                ) : (folders.data?.dirs.length ?? 0) === 0 ? (
                  <GroupedFooter>{t("projects.folder.empty")}</GroupedFooter>
                ) : (
                  <GroupedList>
                    {folders.data?.dirs.map((name) => (
                      <GroupedRow
                        key={name}
                        icon="drive"
                        label={name}
                        chevron
                        onPress={() => here && go(joinPath(here, name))}
                      />
                    ))}
                  </GroupedList>
                )}
              </>
            ) : null}
          </>
        )}
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  fields: { paddingTop: 4, gap: 12 },
});
