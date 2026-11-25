import { listsAgent } from "@agenteschat/client/lib/audience";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { EmptyState, LIST_AVATAR, ListRow, SkeletonList, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { useOpenDm } from "../new/useOpenDm";
import { AgentFace } from "../shared/Face";
import { useDirectory } from "../shared/hooks";
import { SettingsPage } from "./parts";

/**
 * Configurações › Agentes (ADR 0171, addendum 2026-12-02), as the web's: every agent of the workspace, whatever project
 * the app shows (Agentes lists only the project's team). The right hand first, then the rest by name; a row opens the
 * agent's profile, its long press its DM.
 */
export function AgentsSettingsScreen() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const openDm = useOpenDm();
  const agents = dir.agents
    .filter((a) => listsAgent(org, a))
    .sort((a, b) => Number(isRightHand(b)) - Number(isRightHand(a)) || a.name.localeCompare(b.name));
  return (
    <SettingsPage title={t("settings.section.agents")} subtitle={t("settings.sectionText.agents")}>
      {dir.loading ? (
        <SkeletonList rows={4} />
      ) : agents.length === 0 ? (
        <EmptyState title={t("team.emptyViewerTitle")} subtitle={t("team.emptyViewer")} />
      ) : (
        agents.map((a, i) => (
          <ListRow
            key={a.id}
            divider={i > 0}
            onPress={() => router.push(`/agent/${a.id}`)}
            {...(a.canTalk !== false ? { onLongPress: () => void openDm({ agentId: a.id }) } : {})}
            accessibilityRole="button"
            accessibilityHint={t("settings.agents.message", { name: a.name })}
            leading={<AgentFace agentId={a.id} size={LIST_AVATAR} mode="rest" live={false} />}
            title={a.name}
            {...(a.role
              ? {
                  sub: (
                    <Text variant="small" tone="faint" numberOfLines={1}>
                      {a.role}
                    </Text>
                  ),
                }
              : {})}
            chevron
          />
        ))
      )}
    </SettingsPage>
  );
}
