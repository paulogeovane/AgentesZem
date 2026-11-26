import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Count, Icon, PressScale, SCREEN_X, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { useColors } from "../shared/hooks";
import { ProjectIcon } from "./ProjectIcon";
import { useShownProject } from "./useProject";

/** The control's icon: the web's column rows' 20, a step up for a finger. */
const ICON = 24;

/** Opens the projects' sheet (`app/(app)/projects-sheet.tsx`). */
export const openProjectsSheet = () => router.push("/projects-sheet");

/**
 * The project the tab shows (ADR 0171, addendum of 2026-12-04: the phone), under the tab's large title: its pixel icon,
 * its name and a chevron, and at its end what waits in the other projects (the red count of mentions of me, else a dot).
 * A tap opens the projects' sheet. Nothing in a workspace with no project (a personal one, or before the first): the
 * tab is as before.
 */
export function ProjectSwitcher() {
  const { t } = useTranslation();
  const c = useColors();
  const { current, general, projects, unreadOf } = useShownProject();
  if (!current && !general) return null;
  const name = current?.name ?? t("projects.general.label");
  // What waits in the other projects: who is in this one sees its own in the list under the control.
  const others = projects.filter((p) => p.id !== current?.id).map((p) => unreadOf(p.id));
  const mentions = others.reduce((n, u) => n + u.mentions, 0);
  const unread = others.some((u) => u.unread);
  return (
    <View style={styles.box}>
      <PressScale
        fill={false}
        onPress={openProjectsSheet}
        accessibilityRole="button"
        accessibilityLabel={`${t("projects.filter.label")}: ${name}`}
        accessibilityHint={t("mobile.projects.switchHint")}
        contentStyle={[styles.control, { backgroundColor: c.sunken, borderColor: c.line2 }]}
      >
        {current ? (
          <ProjectIcon name={current.name} color={current.color} size={ICON} />
        ) : (
          <Icon name="home" size={20} color={c.ink} />
        )}
        <Text variant="callout" numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        <Icon name="down" size={16} color={c.muted} />
        {mentions > 0 ? (
          <Count value={mentions} size={12} inverted fill={c.danger} max={99} />
        ) : unread ? (
          <View style={[styles.dot, { backgroundColor: c.ink }]} />
        ) : null}
      </PressScale>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: "row", paddingHorizontal: SCREEN_X, paddingTop: 2, paddingBottom: 10 },
  control: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: "100%",
  },
  name: { flexShrink: 1, fontWeight: "600" },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
