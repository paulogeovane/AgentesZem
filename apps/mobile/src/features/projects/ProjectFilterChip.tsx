import { NO_PROJECT } from "@agenteschat/client/lib/issue-projects";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SCREEN_X } from "@/ui";
import { ProjectDot, PropChip } from "../issues/parts";
import { pickOne } from "../shared/PickerSheet";
import { ProjectIcon } from "./ProjectIcon";
import { useShownProject } from "./useProject";

/** The picker's key for every item (no filter). */
const ALL = "*";

/**
 * A page's project filter (the wiki, the Drive: ADR 0171, addenda 2026-11-27 and 2026-11-28): "" for every item, a
 * project's id, or `none` for the items of no project. It opens on the project the app shows; with no project in the
 * workspace, every item and no chip.
 */
export function useProjectFilter() {
  const { current, loaded } = useShownProject();
  const [value, setValue] = useState<string>(() => current?.id ?? "");
  // Opened before the projects loaded (a link, a push at a cold start): the shown project once they are, unless the
  // person chose already.
  const touched = useRef(value !== "");
  useEffect(() => {
    if (!touched.current && loaded && current) {
      touched.current = true;
      setValue(current.id);
    }
  }, [loaded, current]);
  const choose = (next: string) => {
    touched.current = true;
    setValue(next);
  };
  return [value, choose] as const;
}

/**
 * The filter's chip and its picker (the app's, with a search past a handful): `allLabel` (Todas as páginas, Todo o
 * workspace), Sem projeto, then each project not archived with its icon. Nothing in a workspace with no project.
 */
export function ProjectFilterChip({
  value,
  onChange,
  allLabel,
  noneLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  allLabel: string;
  noneLabel: string;
}) {
  const { t } = useTranslation();
  const { projects, all } = useShownProject();
  if (projects.length === 0 && !value) return null;
  const project = all.find((p) => p.id === value);
  const label = !value ? allLabel : value === NO_PROJECT ? noneLabel : (project?.name ?? t("projects.filter.gone"));
  const pick = () =>
    void pickOne({
      title: t("projects.filter.label"),
      value: value || ALL,
      options: [
        { key: ALL, label: allLabel, leading: { kind: "icon", name: "list" } },
        { key: NO_PROJECT, label: noneLabel, leading: { kind: "node", node: <ProjectDot /> } },
        ...projects.map((p) => ({
          key: p.id,
          label: p.name,
          leading: { kind: "node" as const, node: <ProjectIcon name={p.name} color={p.color} size={28} /> },
        })),
      ],
    }).then((key) => {
      if (key !== null) onChange(key === ALL ? "" : key);
    });
  return (
    <View style={styles.row}>
      <PropChip
        label={t("projects.filter.label")}
        value={label}
        {...(value && value !== NO_PROJECT && project
          ? { leading: <ProjectIcon name={project.name} color={project.color} size={20} /> }
          : value
            ? { leading: <ProjectDot /> }
            : { icon: "list" as const })}
        onPress={pick}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingHorizontal: SCREEN_X, paddingBottom: 8 },
});
