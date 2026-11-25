import { useAgentGroups, useChannels, useTeam } from "@agenteschat/client";
import { makesAgents } from "@agenteschat/client/lib/permissions";
import { EmptyState } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingCards } from "@/components/Loading";
import { CreateAgentButton } from "@/components/new-agent/new-agent-context";
import { useOrg } from "@/components/org-context";
import { useTeamLookups } from "./shared";
import { AgentsTable } from "./TeamList";

/**
 * Configurações › Agentes (ADR 0171, addendum 2026-12-02): every agent of the workspace, whatever project the sidebar
 * shows, in Equipe › Lista's table with each one's DM and settings at the row's end. The sidebar's Agentes lists only
 * the project's team; this is where the rest are.
 */
export function WorkspaceAgentsSection() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const team = useTeam(org.id);
  const sectors = useAgentGroups(org.id);
  const channels = useChannels(org.id);
  const groups = sectors.data ?? [];
  const look = useTeamLookups(groups);
  if (team.isError && !team.data) return <ErrorState error={team.error} onRetry={() => void team.refetch()} />;
  // The setores and the channels name the rows' columns: wait for them, as Equipe does.
  if (!team.data || !sectors.data || !channels.data) return <LoadingCards count={2} />;
  const agents = team.data.agents.filter((a) => !look.isLodi(a));
  if (agents.length === 0)
    return (
      <EmptyState size="inline" actions={makesAgents(org) && <CreateAgentButton />}>
        {t(makesAgents(org) ? "team.empty" : "team.emptyViewer")}
      </EmptyState>
    );
  return <AgentsTable agents={agents} groups={groups} actions />;
}
