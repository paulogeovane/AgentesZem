import { GENERAL_VIEW } from "@zemagent/client/lib/projects";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Count, GroupedFooter, GroupedList, GroupedRow, SearchField, SheetScreen } from "@/ui";
import { router } from "@/ui/navigation";
import { mayCreate } from "../new/logic";
import { SheetHeader } from "../new/parts";
import { useColors } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { PROJECT_SEARCH_FROM, projectsMatching } from "./logic";
import { ProjectIcon } from "./ProjectIcon";
import { useShownProject } from "./useProject";

/** The rows' icons, as the list rows' faces in a sheet. */
const ICON = 30;

/**
 * The projects as a sheet, from the tab's project control (ADR 0171, addendum of 2026-12-04): each project not
 * archived in the sidebar's order, its pixel icon and name, the check on the one shown and what waits in each (the red
 * count of mentions of me, else a dot); a search field from nine projects (case and accents ignored); then Todos os
 * projetos and, for whoever may create tasks, Novo projeto. Picking one closes the sheet first, so the switch is seen on
 * the screen under it.
 */
export function ProjectsSheet() {
  const { t } = useTranslation();
  const c = useColors();
  const { org } = useOrg();
  const { projects, current, general, choose, unreadOf } = useShownProject();
  const [q, setQ] = useState("");
  const shown = projectsMatching(projects, q);
  const pick = (id: string) => {
    choose(id);
    goBack();
  };
  const away = (href: string) => {
    goBack();
    router.push(href);
  };
  return (
    <SheetScreen>
      <SheetHeader title={t("projects.title")} />
      {projects.length >= PROJECT_SEARCH_FROM ? (
        <View style={styles.search}>
          <SearchField
            value={q}
            onChangeText={setQ}
            placeholder={t("projects.rail.search")}
            accessibilityLabel={t("projects.rail.search")}
          />
        </View>
      ) : null}
      <GroupedList>
        <GroupedRow
          icon="home"
          label={t("projects.general.label")}
          sub={t("projects.general.hint")}
          checked={general}
          onPress={() => pick(GENERAL_VIEW)}
        />
      </GroupedList>
      <View style={styles.gap} />
      {shown.length > 0 ? (
        <GroupedList>
          {shown.map((p) => {
            const u = unreadOf(p.id);
            return (
              <GroupedRow
                key={p.id}
                leading={<ProjectIcon name={p.name} color={p.color} size={ICON} />}
                label={p.name}
                checked={p.id === current?.id}
                {...(u.mentions > 0
                  ? { valueLeading: <Count value={u.mentions} size={12} inverted fill={c.danger} max={99} /> }
                  : u.unread
                    ? { valueLeading: <View style={[styles.dot, { backgroundColor: c.ink }]} /> }
                    : {})}
                {...(u.unread || u.mentions > 0 ? { leadingSaid: t("projects.switcher.unread") } : {})}
                onPress={() => pick(p.id)}
              />
            );
          })}
        </GroupedList>
      ) : (
        <GroupedFooter>{t("projects.rail.noMatch")}</GroupedFooter>
      )}
      <View style={styles.gap} />
      <GroupedList>
        <GroupedRow icon="list" label={t("projects.all")} chevron onPress={() => away("/projects")} />
        {mayCreate(org, "task") ? (
          <GroupedRow icon="plus" label={t("issues.projects.new")} chevron onPress={() => away("/project-edit")} />
        ) : null}
      </GroupedList>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  search: { paddingBottom: 12 },
  gap: { height: 16 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
