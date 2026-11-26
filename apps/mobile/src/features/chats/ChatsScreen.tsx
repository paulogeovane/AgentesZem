import { useQueryClient } from "@tanstack/react-query";
import { keys, useChannels, useMuteChannel } from "@zemagent/client";
import { canTalk, listsAgent } from "@zemagent/client/lib/audience";
import { waitingComputerByAgent } from "@zemagent/client/lib/machine-outages";
import { isRightHand, rightHandOf } from "@zemagent/client/lib/right-hand";
import { WORKING_POLL_MS } from "@zemagent/client/lib/working";
import { isPersonal, modeKey } from "@zemagent/client/lib/workspace-mode";
import { Stack, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import { markFirstRows } from "@/lib/perf";
import { readValueSync, STORED, writeValue } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import { useRealtime } from "@/providers/realtime";
import {
  type HeaderAction,
  LargeTitleScreen,
  LIST_AVATAR,
  ListRow,
  SkeletonList,
  SkeletonOver,
  useFirstLoad,
  useWide,
} from "@/ui";
import { router } from "@/ui/navigation";
import { workByAgent } from "../agents/logic";
import { useRowMenus } from "../categories/menus";
import { SetupNotice } from "../computer/SetupWait";
import { chatHref } from "../links/logic";
import { useOpenStart } from "../me/useStart";
import { useOpenDm } from "../new/useOpenDm";
import { OutageNotices } from "../outages/OutageNotice";
import { useMachineOutages } from "../outages/queries";
import { scopeAgents } from "../projects/logic";
import { ProjectSwitcher } from "../projects/ProjectSwitcher";
import { useShownProject, useShownTeam } from "../projects/useProject";
import { RightHandAsk } from "../right-hand/Pin";
import { FirstUse } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId, usePullRefresh } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { Tile } from "../shared/parts";
import { useActiveWork, useHiddenAgents, useWorkingNow } from "../shared/queries";
import { SheetHostProvider } from "../shared/SheetHost";
import { useTabHeader } from "../shared/tabHeader";
import { alongInAccessory } from "../work-along/logic";
import { useHasWorkAlong } from "../work-along/WorkAlong";
import { ChatsSplit, OpenFirstChat, SplitHandoff } from "./ChatsSplit";
import { ConfirmEmailNotice } from "./ConfirmEmailNotice";
import { DeletingNotice } from "./DeletingNotice";
import { FirstAgentEmpty, Greeting, GreetingSky } from "./Greeting";
import { useHomeEntrance, useWake } from "./HomeEntrance";
import { HomeRow } from "./HomeRow";
import { CollapsibleSection, LandRow, SeeAllRow, useCollapsedSections } from "./HomeSection";
import { HomeServerError, HomeServerNotice } from "./HomeServerError";
import { HomeWidgets } from "./HomeWidgets";
import {
  agentStarters,
  type ConversationRow,
  dmInTeam,
  type HomeView,
  homeViewOf,
  type ListKind,
  type ProjectTeamIds,
  pinnedRows,
  projectSections,
  RECENT_MAX,
  recentRows,
  rightHandPin,
  withoutQuietGeneral,
} from "./logic";
import { type PinnedItem, PinnedStrip } from "./PinnedStrip";
import { usePins } from "./pins";
import { firstChatOf, useChatOpener } from "./split";
import { TeamPeek } from "./TeamPeek";
import { teamPeekers } from "./team-peek";
import { useAgentRowStates, useFinished } from "./useHomeNow";
import { useConversationRows, useRowFacts } from "./useRows";
import { useWaitingItems } from "./useWaitingItems";

/** Faces of the home that move, the pinned ones at work first, then the first rows (a long list stays light). */
const LIVE_ROWS = 6;
/**
 * A section of Canais e equipe up to this long glides its rows to their new places as they reorder; a longer one (a workspace
 * with hundreds of channels) jumps, or each new message would start a native transition on every row.
 */
const MOVING_ROWS = 30;
/**
 * The team peeking past the list's end (`TeamPeek`) where the list reports a pull there: iOS bounces past its end;
 * Android's list stops at it (as in a conversation, `ChatPeek`).
 */
const PEEK = Platform.OS === "ios";
/** iOS 26 holds the work-along line in the tab bar's accessory, over the bar: the faces would rise behind it. */
const ACCESSORY = alongInAccessory(Platform.OS, Platform.Version);

/**
 * How Conversas lists a team's conversations (`HomeView`), remembered on this phone: Recentes, or Canais e equipe, the
 * shown project's channels and then its team, as the web's sidebar. A personal workspace has no projects: always
 * Recentes.
 */
function useHomeView(personal: boolean): [HomeView, (next: HomeView) => void] {
  const [view, setView] = useState<HomeView>(() => homeViewOf(readValueSync(STORED.homeView)));
  const choose = useCallback((next: HomeView) => {
    setView(next);
    void writeValue(STORED.homeView, next === "recent" ? null : next);
  }, []);
  return [personal ? "recent" : view, choose];
}

/** A section's "See all", pushed: Recentes in full. */
export const openKindList = (kind: ListKind) => router.push(`/conversations/${kind}`);

/**
 * Whether the lists leave a quiet #general out (ADR 0159): in a personal workspace while its person is the only member
 * (or while the members load), as the web's sidebar. With family in it, #general shows.
 */
export function useHidesQuietGeneral(): boolean {
  const { org } = useOrg();
  const meId = useMeId();
  const { memberById } = useDirectory();
  return isPersonal(org) && ![...memberById.keys()].some((id) => id !== meId);
}

/**
 * Conversas, the home: the large title with Você and "+" (Novo) in the bar, over a light sky, the greeting under it
 * with what changed (what an agent finished, how many work) and the right hand's own field. Under the greeting, the
 * workspace's own computer while it is being prepared, and a notice per computer that went offline with agents waiting
 * for it. Then Início's widgets (the way to Dashboards, ADR 0135 §15), what is pinned on a strip that scrolls sideways
 * (`PinnedStrip`), and Recentes: every conversation by its latest activity with no grouping, the first ones and "See
 * all". Each part is collapsible (remembered). An agent's row and face say it waits on your ok, waits for its computer,
 * or what it is doing. A row swiped left pins it (or takes it off), the long press's menu has the rest. While the list
 * loads, rows of its own shape stand in (no spinner); when it lands they fade away over the rows, which come in one
 * after the other, and from then on a row that changes place travels there. Search and Threads have their own tabs. Empty, it invites the
 * first agent. Nothing opens over it on its own: the offer to turn on notifications comes as a line in the right
 * hand's conversation. When the server doesn't answer it says so (`HomeServerError`), over the kept rows as a card,
 * and tries again on its own. A personal workspace (ADR 0159), while its person is alone in it, leaves a quiet #general
 * out. Pulled past its last row, the team peeks up from behind the tab bar (iOS, `TeamPeek`); archived channels are in
 * You › Work.
 */
export function ChatsScreen() {
  // On a large screen (ADR 0212: the iPhone Duo's inner display) the list and the open conversation side by side, each
  // pane with its own bar: the tab's bar would stand over both.
  const wide = useWide();
  return (
    <>
      <Stack.Screen options={wide ? SPLIT_OPTIONS : LIST_OPTIONS} />
      <SplitHandoff wide={wide} />
      {wide ? (
        <ChatsSplit
          list={
            <SheetHostProvider>
              <Home />
            </SheetHostProvider>
          }
        />
      ) : (
        <SheetHostProvider>
          <Home />
        </SheetHostProvider>
      )}
    </>
  );
}

/** Said either way: a screen's options merge, so the bar the split hid stays hidden until it is shown again. */
const SPLIT_OPTIONS = { headerShown: false };
const LIST_OPTIONS = { headerShown: true };

function Home() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const hideGeneral = useHidesQuietGeneral();
  const qc = useQueryClient();
  const focused = useIsFocused();
  // What the person chose to open when the app starts goes over Conversas, once (ADR 0108).
  useOpenStart(focused);
  const tabHeader = useTabHeader();
  const dir = useDirectory();
  // A team's Conversas lists its conversations by latest activity or as channels and team: the choice is a glass button beside
  // "+" that opens the system's menu (Android: the app's picker). Its icon stays the same whichever view is on (one
  // that changed with the choice read as a different button each time); the menu's check says which.
  const personal = isPersonal(org);
  const [view, setView] = useHomeView(personal);
  const viewTitle = t("mobile.chats.view.title");
  const recentLabel = t("mobile.chats.recent");
  const projectLabel = t("mobile.chats.view.project");
  const header = useMemo(() => {
    if (personal) return tabHeader;
    const viewAction: HeaderAction = {
      icon: "list",
      sf: "line.3.horizontal.decrease",
      label: viewTitle,
      menuTitle: viewTitle,
      onPress: () => {
        void pickOne({
          title: viewTitle,
          value: view,
          options: [
            { key: "recent", label: recentLabel },
            { key: "project", label: projectLabel },
          ],
        }).then((key) => {
          if (key === "recent" || key === "project") setView(key);
        });
      },
      menu: [
        {
          label: recentLabel,
          icon: "clock",
          sf: "clock",
          checked: view === "recent",
          onPress: () => setView("recent"),
        },
        {
          label: projectLabel,
          icon: "members",
          sf: "person.2",
          checked: view === "project",
          onPress: () => setView("project"),
        },
      ],
    };
    return { ...tabHeader, actions: [viewAction, ...tabHeader.actions] };
  }, [personal, tabHeader, view, viewTitle, recentLabel, projectLabel, setView]);
  // Each row kept while nothing in it changes, and what it says worked out here once for all of them: a row redraws
  // only when its own changed.
  const list = useConversationRows({ scoped: true });
  const factsOf = useRowFacts();
  const work = useWorkingNow();
  // A run that stops on your ok hasn't finished: "terminou" is told from all the work, waiting included.
  const active = useActiveWork();
  const waiting = useWaitingItems();
  const { collapsed, toggle } = useCollapsedSections();
  // Canais e equipe's sections collapse on their own, remembered apart from the home's.
  const sectionsFold = useCollapsedSections<string>(STORED.homeSectorsCollapsed, null);
  // The widgets' section is memoized: its toggle stays one function.
  const toggleWidgets = useCallback(() => toggle("widgets"), [toggle]);
  // The project shown (ADR 0171, the phone): its channels, every DM and the right hand; its team's agents to start.
  const shown = useShownProject();
  const shownTeam = useShownTeam();
  // Who the project's lists show (its channels' agents and people); null with no project shown: everyone. While the
  // team loads, nobody is left out.
  const team = useMemo<ProjectTeamIds | null>(
    () => (shownTeam && !shownTeam.loading ? { agents: shownTeam.agents, people: shownTeam.people } : null),
    [shownTeam],
  );
  // An administrator reads every channel (ADR 0151): the ones they aren't in wait at the end of the home (the project's
  // own, with one shown).
  const others = (useChannels(orgId).data ?? []).filter(
    (c) => c.seenAsAdmin && (!shown.channelIds || shown.channelIds.has(c.id)),
  );
  // Beside the open conversation (ADR 0212) a conversation opens in the split's pane rather than pushed.
  const opener = useChatOpener();
  const menus = useRowMenus();
  const { mutate: muteChannel } = useMuteChannel(orgId);
  const muteRow = useCallback(
    (r: ConversationRow) => {
      if (r.kind === "channel") muteChannel({ channelId: r.channelId, muted: !r.muted });
    },
    [muteChannel],
  );

  // Who is working: with the socket open, every run's start and end comes as `agent.status` and reads it again; the
  // poll is for a socket that isn't there.
  const socketOpen = useRealtime().status === "open";
  useEffect(() => {
    if (!focused || socketOpen) return;
    const timer = setInterval(() => void qc.invalidateQueries({ queryKey: keys.working(orgId) }), WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [focused, socketOpen, qc, orgId]);

  const outages = useMachineOutages();
  const offline = useMemo(() => waitingComputerByAgent(outages.outages), [outages.outages]);
  const { hidden } = useHiddenAgents();
  // An agent waiting for its offline computer isn't working (its run only waits), and the count matches Agentes,
  // which it opens: my lists can leave some agents out (`listsAgent`; one I only edit is in them, its DM isn't).
  const working = workByAgent(work)
    .map((w) => w.agentId)
    .filter((id) => {
      const a = dir.agentById.get(id);
      return (
        a !== undefined && listsAgent(org, a) && !offline.has(id) && (!team || (!isRightHand(a) && team.agents.has(id)))
      );
    });
  const finished = useFinished(active, list.rows);
  const pull = usePullRefresh(() => Promise.allSettled([list.refetch(), waiting.refetch(), outages.refetch()]));
  const openDm = useOpenDm();
  const startDm = useCallback((agentId: string) => void openDm({ agentId }), [openDm]);
  // The right hand (ADR 0137): its own field under the greeting, never a row of Recentes nor a face on the strip;
  // outside its audience, none.
  // In Geral only (addendum 2026-11-26): with a project shown, its team alone.
  const rightHand = shownTeam ? undefined : rightHandOf(dir.agents);
  const pinned = rightHandPin(list.rows, rightHand && canTalk(rightHand) ? rightHand : undefined);
  // The team's agents never talked to, as ones to start (a pinned one stands on the strip): only those whose DM the
  // server opens for me (`agentStarters`), never one I only edit.
  const teamAgents = shownTeam?.agents ?? null;
  const starters = useMemo(
    () =>
      agentStarters(
        scopeAgents(
          dir.agents.filter((a) => !isRightHand(a)),
          teamAgents,
          null,
        ),
        hidden,
      ),
    [dir.agents, hidden, teamAgents],
  );
  // What an agent's row or face says instead of its last message, for the agents never talked to as well (a pinned
  // one stands on the strip).
  const withStarters = useMemo(() => [...list.rows, ...starters], [list.rows, starters]);
  const agentStates = useAgentRowStates(withStarters, work, waiting.items, offline);
  const pins = usePins();
  // The project's conversations (ADR 0171): its channels (the list is already scoped to them) and the direct messages
  // with its team; one with an agent or person of another project is in Settings › Agentes and Busca.
  const shownRows = useMemo(
    () => withoutQuietGeneral(pinned.rows, hideGeneral).filter((r) => dmInTeam(r, team)),
    [pinned.rows, hideGeneral, team],
  );
  // Recentes: every conversation by its latest activity, the pinned ones in their place (the strip holds the pins).
  const recent = recentRows(shownRows);
  // Canais e equipe: the project's channels, then its team with the right hand first (as the web's sidebar), its agents
  // never talked to as well, each once.
  const sections = useMemo(
    () => (view === "project" ? projectSections([...shownRows, ...starters], team, pinned.pin ?? null) : []),
    [view, shownRows, starters, team, pinned.pin],
  );
  // In the split with nothing open yet, the most recent conversation opens beside the list (the right hand's after
  // every row of Recentes: it is never one of them).
  const first = opener ? firstChatOf(pinned.pin ? [...recent, pinned.pin] : recent) : null;
  // A list that failed to load isn't an empty workspace: it says the server didn't answer. A #general left out of
  // sight still counts: the home keeps its greeting and the right hand's field.
  const failed = list.failed && list.rows.length === 0;
  // Who peeks past the end: the right hand in the middle, then the agents of the latest conversations (none hidden);
  // nobody while the line of work along stands over the bar, or while the list isn't there.
  const along = useHasWorkAlong();
  const peekers =
    PEEK && !(ACCESSORY && along) && !list.loading && !failed
      ? teamPeekers(rightHand && canTalk(rightHand) ? rightHand.id : null, recent, hidden).join(" ")
      : "";
  // Agents already in the team (in Agentes, a pinned one on the strip) leave out the invitation to make the first one:
  // every one the Agents tab lists (`listsAgent`), those I only edit included, though none of them is one to start.
  const teamListed = dir.agents.some((a) => !isRightHand(a) && listsAgent(org, a));
  const empty = !list.loading && !failed && pinned.rows.length === 0 && !teamListed;
  // The first load: the rows arrive over the stand-ins (a refetch plays nothing).
  const load = useFirstLoad(list.loading);
  const hasRows = list.rows.length > 0;
  useEffect(() => {
    if (hasRows) markFirstRows();
  }, [hasRows]);

  // The first Conversas after the splash is already in place under it (the splash's ring opens on it): only the right
  // hand's face wakes, once it is in view.
  const entrance = useHomeEntrance();
  const wake = useWake(entrance.armed, entrance.play);

  const ask =
    pinned.pin && !failed && !list.loading ? (
      <RightHandAsk row={pinned.pin} onStart={startDm} faceMode={wake.mode} />
    ) : null;

  const holdLabel = t("sidebarPins.pin");
  // A section of Canais e equipe: Canais, then Equipe.
  const sectionTitle = (key: "channels" | "team") =>
    key === "channels" ? t("mobile.chats.view.channels") : t("mobile.chats.view.team");
  // The faces that move: the pinned ones at work first (the strip leads the list), then the first rows; none of a
  // closed section.
  let live = 0;
  // The strip holds the pins of the project shown: its channels and its team (an agent of another project waits there).
  const strip = pinnedRows(shownRows, starters, pins.pins).map((r): PinnedItem => {
    const facts = factsOf(r, agentStates.get(r.key));
    const moves = !collapsed.includes("pinned") && facts.face === "run" && live < LIVE_ROWS;
    if (moves) live++;
    return { row: r, facts, live: moves };
  });
  // The project shown, under the large title (ADR 0171, the phone): none in a workspace with no project.
  const switcher = shown.current ? <ProjectSwitcher /> : null;
  const greeting =
    empty || failed ? null : (
      <Greeting
        working={working}
        finished={finished.finished}
        onFinishedPress={(f) => finished.dismiss(f.key)}
        after={ask}
      />
    );
  return (
    <LargeTitleScreen
      title={t("mobile.chats.title")}
      {...header}
      // The sky stands behind the bar and the large title and scrolls with them: the title is drawn with it.
      drawnTitle
      backdrop={empty || failed ? undefined : <GreetingSky />}
      below={
        switcher || greeting ? (
          <>
            {switcher}
            {greeting}
          </>
        ) : undefined
      }
      pull={pull}
      {...(peekers ? { pastEnd: (scroll) => <TeamPeek scroll={scroll} agents={peekers} /> } : {})}
    >
      {opener ? <OpenFirstChat channelId={first?.channelId ?? null} threadId={first?.threadId ?? null} /> : null}
      {/* Being deleted, its line comes first and alone: its work stopped, nothing else is news (ADR 0088 §7). */}
      {org?.deletion ? (
        <DeletingNotice />
      ) : (
        <>
          <ConfirmEmailNotice />
          <SetupNotice />
          <OutageNotices />
        </>
      )}
      {list.stale && !failed ? <HomeServerNotice retry={list.refetch} /> : null}
      {failed ? (
        <HomeServerError retry={list.refetch} />
      ) : empty ? (
        <FirstAgentEmpty />
      ) : (
        // One box for the stand-ins and the rows that take their place: the stand-ins fade over the rows as they land.
        <View collapsable={false}>
          {load.skeleton ? (
            <SkeletonOver leaving={load.landing}>
              {/* Recentes as it will stand (closed if the person closed it, no count until it is known): a header
                  tapped meanwhile still opens or closes it. */}
              <CollapsibleSection
                title={t("mobile.chats.recent")}
                collapsed={collapsed.includes("recent")}
                onToggle={() => toggle("recent")}
              >
                <SkeletonList rows={6} />
              </CollapsibleSection>
            </SkeletonOver>
          ) : null}
          {list.loading ? null : (
            <>
              {/* Início's widgets, and the way to Dashboards ("See all"), not a tab (ADR 0135 §15). */}
              <LandRow land={load.landing}>
                <HomeWidgets collapsed={collapsed.includes("widgets")} onToggle={toggleWidgets} />
              </LandRow>
              <LandRow land={load.landing} index={1} moves>
                <PinnedStrip
                  items={strip}
                  collapsed={collapsed.includes("pinned")}
                  onToggle={() => toggle("pinned")}
                  onStart={startDm}
                  onHold={menus.openRowMenu}
                  holdActions={menus.rowActionsOf}
                  holdLabel={t("sidebarPins.unpin")}
                />
              </LandRow>
              {view === "project"
                ? sections.map((section) => (
                    <CollapsibleSection
                      key={section.key}
                      title={sectionTitle(section.key)}
                      count={section.rows.length}
                      collapsed={sectionsFold.collapsed.includes(section.key)}
                      onToggle={() => sectionsFold.toggle(section.key)}
                    >
                      {section.rows.map((r, i) => (
                        <LandRow
                          key={r.key}
                          land={load.landing}
                          index={2 + i}
                          moves={section.rows.length <= MOVING_ROWS}
                        >
                          <HomeRow
                            row={r}
                            facts={factsOf(r, agentStates.get(r.key))}
                            divider={i > 0}
                            live={!sectionsFold.collapsed.includes(section.key) && live++ < LIVE_ROWS}
                            pinLabel={menus.pinLabelOf(r)}
                            onHold={menus.openRowMenu}
                            holdLabel={holdLabel}
                            holdActions={menus.rowActionsOf}
                            onMute={muteRow}
                          />
                        </LandRow>
                      ))}
                    </CollapsibleSection>
                  ))
                : null}
              {view === "project" ? null : (
                <CollapsibleSection
                  title={t("mobile.chats.recent")}
                  count={recent.length}
                  collapsed={collapsed.includes("recent")}
                  onToggle={() => toggle("recent")}
                >
                  {recent.length === 0 ? (
                    // The team's agents are in Agentes and on the strip, never talked to yet: the first conversation.
                    <FirstUse
                      place="chats"
                      size="panel"
                      acts
                      label={t("mobile.empty.chats.action")}
                      icon="chat"
                      onPress={() => router.push("/new-chat")}
                    />
                  ) : (
                    recent.slice(0, RECENT_MAX).map((r, i) => (
                      // Swiped left: Fixar no topo (or Tirar do topo) and a channel's Silenciar; held: the menu
                      // (`HomeRow`). The row's key is on the box that travels: a conversation that goes to the top with
                      // a new message moves there, and the ones it passes move down.
                      <LandRow key={r.key} land={load.landing} index={2 + i} moves>
                        <HomeRow
                          row={r}
                          facts={factsOf(r, agentStates.get(r.key))}
                          divider={i > 0}
                          live={!collapsed.includes("recent") && live++ < LIVE_ROWS}
                          pinLabel={menus.pinLabelOf(r)}
                          onHold={menus.openRowMenu}
                          holdLabel={holdLabel}
                          holdActions={menus.rowActionsOf}
                          onMute={muteRow}
                        />
                      </LandRow>
                    ))
                  )}
                  {recent.length > RECENT_MAX ? (
                    <SeeAllRow label={t("mobile.chats.seeAll")} onPress={() => openKindList("recent")} />
                  ) : null}
                </CollapsibleSection>
              )}
            </>
          )}
        </View>
      )}
      {others.length > 0 ? (
        <CollapsibleSection
          title={t(modeKey(org, "shell.otherChannels"))}
          count={others.length}
          collapsed={collapsed.includes("otherChannels")}
          onToggle={() => toggle("otherChannels")}
        >
          {/* In the list's own rows, as every channel of the home: the tile, the name, the chevron to open it. */}
          {others.map((o, i) => (
            <ListRow
              key={o.id}
              divider={i > 0}
              leading={<Tile icon="lock" size={LIST_AVATAR} />}
              title={`#${o.name}`}
              {...(o.topic ? { sub: o.topic, subLines: 1 } : {})}
              chevron
              accessibilityRole="button"
              opens={!opener}
              onPress={() => (opener ? opener.open({ channelId: o.id, threadId: null }) : router.push(chatHref(o.id)))}
            />
          ))}
        </CollapsibleSection>
      ) : null}
    </LargeTitleScreen>
  );
}
