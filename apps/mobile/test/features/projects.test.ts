import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Channel, IssueProject } from "@zemagent/client";
import { NO_PROJECT } from "@zemagent/client/lib/issue-projects";
import { itemsOfProject, projectOfChannel, taskChannelChoices } from "@zemagent/client/lib/projects";
import { projectIconTones } from "@zemagent/ui/sky/project-icon";
import {
  createProjectChoiceStore,
  PROJECT_SEARCH_FROM,
  parseChoices,
  projectChannelIds,
  projectsMatching,
  scopeAgents,
  scopeRows,
} from "../../src/features/projects/logic";

const ROOT = join(import.meta.dir, "../..");
const src = (path: string) => readFileSync(join(ROOT, "src", path), "utf8");
const app = (path: string) => readFileSync(join(ROOT, "app", path), "utf8");

const project = (id: string, name: string, extra: Partial<IssueProject> = {}): IssueProject => ({
  id,
  name,
  color: "indigo",
  archived: false,
  open: 0,
  ...extra,
});
const channel = (id: string, extra: Partial<Channel> = {}) =>
  ({ id, name: id, categoryId: null, isMember: true, ...extra }) as Channel;

const obra = project("p1", "Obra Sul", { categoryId: "cat-obra", workChannelId: "main-obra" });
const site = project("p2", "Site", { categoryId: null, workChannelId: "site" });
const channels = [
  channel("main-obra"),
  channel("obra-compras", { categoryId: "cat-obra" }),
  channel("site"),
  channel("geral"),
];

describe("the project the phone shows (ADR 0171, the phone)", () => {
  test("kept per person per workspace in one stored value, told to every screen, written once per change", () => {
    let stored: string | null = JSON.stringify({ "u1.o1": "p2", junk: 3 });
    const writes: string[] = [];
    const store = createProjectChoiceStore(
      () => stored,
      (v) => {
        stored = v;
        writes.push(v);
      },
    );
    expect(store.get("u1", "o1")).toBe("p2");
    // Another workspace, or another person on this phone, has its own (none yet).
    expect(store.get("u1", "o2")).toBeNull();
    expect(store.get("u2", "o1")).toBeNull();
    let told = 0;
    const off = store.subscribe(() => told++);
    const before = store.version();
    store.set("u1", "o2", "p9");
    expect(store.get("u1", "o2")).toBe("p9");
    expect(store.get("u1", "o1")).toBe("p2");
    expect(told).toBe(1);
    expect(store.version()).toBe(before + 1);
    // The same choice again changes nothing.
    store.set("u1", "o2", "p9");
    expect(told).toBe(1);
    expect(writes).toHaveLength(1);
    expect(parseChoices(stored)).toEqual({ "u1.o1": "p2", "u1.o2": "p9" });
    off();
    store.set("u1", "o1", "p1");
    expect(told).toBe(1);
    // A value the phone can't read is no choice.
    expect(parseChoices("{")).toEqual({});
    expect(parseChoices("[1]")).toEqual({});
    expect(parseChoices(null)).toEqual({});
    // Kept with the app's other values: a sign-out clears it.
    expect(src("lib/storage.ts")).toContain('projects: "projects",');
    expect(src("features/projects/useProject.ts")).toContain("() => readValueSync(STORED.projects),");
  });

  test("Conversas with a project: its channels and their threads, every DM; with none, every row", () => {
    const ids = projectChannelIds(obra, channels);
    expect([...ids].sort()).toEqual(["main-obra", "obra-compras"]);
    const rows = [
      { kind: "channel", channelId: "main-obra" },
      { kind: "channel", channelId: "geral" },
      { kind: "dm", channelId: "dm-1" },
      { kind: "thread", channelId: "obra-compras" },
      { kind: "thread", channelId: "dm-1" },
      { kind: "mission", channelId: "site" },
    ] as const;
    expect(scopeRows(rows, ids).map((r) => `${r.kind}:${r.channelId}`)).toEqual([
      "channel:main-obra",
      "dm:dm-1",
      "thread:obra-compras",
    ]);
    expect(scopeRows(rows, null)).toHaveLength(rows.length);
    // The lists that follow it ask for it; Buscar and Novo reach every conversation.
    const queries = src("features/shared/queries.ts");
    expect(queries).toContain("export function useConversations({ scoped = false }: { scoped?: boolean } = {})");
    expect(queries).toContain("projectId ? { ...THREAD_LIST, projectId } : THREAD_LIST");
    for (const file of ["ChatsScreen.tsx", "ConversationListScreen.tsx"])
      expect(src(`features/chats/${file}`)).toContain("useConversationRows({ scoped: true })");
    expect(src("features/chats/ThreadsScreen.tsx")).toContain("useConversationRows({ scoped: !whole })");
    expect(src("features/search/SearchScreen.tsx")).toContain("useConversations()");
    // The badges count what the lists show.
    expect(queries).toContain("const { channelIds } = useListScope(true);");
    expect(queries).toContain("useThreadList(orgId, useListScope(true).threadFilters)");
  });

  test("the agents a project shows: its team's only; the right hand only in Geral (every agent)", () => {
    const agents = [{ id: "lodi" }, { id: "a1" }, { id: "a2" }];
    expect(scopeAgents(agents, new Set(["a2", "lodi"]), "lodi").map((a) => a.id)).toEqual(["a2"]);
    expect(scopeAgents(agents, null, "lodi")).toHaveLength(3);
    const screen = src("features/agents/AgentsScreen.tsx");
    expect(screen).toContain("scopeAgents(");
    // Every agent of the workspace stays one tap away.
    expect(screen).toContain('router.push("/settings/agents")');
  });

  test("the switcher: the shown project's icon and name under the tab's title, its sheet with a search from nine", () => {
    const projects = Array.from({ length: 10 }, (_, i) => project(`p${i}`, i === 3 ? "Ação Social" : `Cliente ${i}`));
    expect(projectsMatching(projects, "acao").map((p) => p.name)).toEqual(["Ação Social"]);
    expect(projectsMatching(projects, "  ")).toHaveLength(10);
    expect(PROJECT_SEARCH_FROM).toBe(9);
    const switcher = src("features/projects/ProjectSwitcher.tsx");
    expect(switcher).toContain("if (!current && !general) return null;");
    expect(switcher).toContain('router.push("/projects-sheet")');
    const sheet = src("features/projects/ProjectsSheet.tsx");
    expect(sheet).toContain("projects.length >= PROJECT_SEARCH_FROM ?");
    expect(sheet).toContain('away("/projects")');
    expect(sheet).toContain('mayCreate(org, "task") ?');
    expect(app("(app)/_layout.tsx")).toContain('<Sheet.Screen name="projects-sheet" options={o.projects} />');
    expect(existsSync(join(ROOT, "app/(app)/projects-sheet.tsx"))).toBe(true);
    // On Conversas (above the greeting), Threads and Agentes; nothing in a workspace with no project.
    expect(src("features/chats/ChatsScreen.tsx")).toContain(
      "const switcher = shown.current ? <ProjectSwitcher /> : null;",
    );
    expect(src("features/chats/ThreadsScreen.tsx")).toContain("below={current ? <ProjectSwitcher /> : undefined}");
    expect(src("features/agents/AgentsScreen.tsx")).toContain("below={shownTeam ? <ProjectSwitcher /> : undefined}");
  });

  test("opening a channel of another project shows that project, as on the web", () => {
    const of = projectOfChannel([obra, site]);
    expect(of(channel("obra-compras", { categoryId: "cat-obra" }))?.id).toBe("p1");
    expect(of(channel("site"))?.id).toBe("p2");
    expect(of(channel("geral"))).toBeUndefined();
    expect(app("(app)/(main)/chat/[channelId].tsx")).toContain("useFollowProject(channelId);");
  });

  test("a project's icon on the phone: the web's grid on the agents' canvas, in the same tones", () => {
    const icon = src("features/projects/ProjectIcon.tsx");
    expect(icon).toContain("projectIconRuns(name)");
    expect(icon).toContain("projectIconTones(color, dark)");
    expect(icon).toContain('from "@shopify/react-native-skia"');
    const light = projectIconTones("indigo", false);
    const dark = projectIconTones("indigo", true);
    expect(light.s0).not.toBe(dark.s0);
    expect(Object.keys(light).sort()).toEqual(["i0", "i1", "i2", "s0", "s1"]);
  });
});

describe("a task's channel, the wiki and the Drive by project", () => {
  test("Canal on Nova tarefa and on the task's strip: its project's main channel by default", () => {
    const form = src("features/issues/NewIssueForm.tsx");
    expect(form).toContain("...(workChannelId !== undefined ? { workChannelId } : {}),");
    expect(form).toContain("value={workChannelId === undefined ? (project?.workChannelId ?? null) : workChannelId}");
    const task = src("features/issues/IssueScreen.tsx");
    expect(task).toContain("onPress={pickers.pickChannel}");
    expect(task).toContain('update({ type: "update", id: i.id, patch: { workChannelId } });');
    // The choices: the channels I'm in of the project's category, all of mine without one, and the current one.
    const mine = [
      channel("a", { categoryId: "cat" }),
      channel("b"),
      channel("c", { categoryId: "cat", isMember: false }),
      channel("d", { isMember: false }),
    ];
    expect(taskChannelChoices(mine, { categoryId: "cat" }, "d").map((c) => c.id)).toEqual(["a", "d"]);
    expect(taskChannelChoices(mine, null, null).map((c) => c.id)).toEqual(["a", "b"]);
  });

  test("Tarefas opens on the project shown, or the one a project's page asks for", () => {
    const screen = src("features/issues/IssuesScreen.tsx");
    expect(screen).toContain('useState(() => projectFilterOf(asked) ?? shownProject?.id ?? "")');
  });

  test("the wiki and the Drive: the project shown, a chip for every item, none, or another project", () => {
    const pages = [{ projectId: "p1" }, { projectId: null }, {}];
    expect(itemsOfProject(pages, "p1")).toHaveLength(1);
    expect(itemsOfProject(pages, NO_PROJECT)).toHaveLength(2);
    expect(itemsOfProject(pages, "")).toHaveLength(3);
    const wiki = src("features/wiki/WikiScreen.tsx");
    expect(wiki).toContain("itemsOfProject(allPages, project)");
    expect(wiki).toContain("<ProjectFilterChip");
    // A new page goes in the project shown.
    expect(src("features/wiki/WikiWrite.tsx")).toContain("...(projectId ? { projectId } : {})");
    const drive = src("features/drive/DriveScreen.tsx");
    expect(drive).toContain("...(scoped ? { projectId: filed } : {}),");
    expect(drive).toContain("<ProjectFilterChip");
  });
});

describe("a project's screens", () => {
  test("Todos os projetos, a project's page with Canais, Equipe and Tarefas, and Editar projeto", () => {
    for (const route of ["projects/index.tsx", "projects/[id].tsx", "project-edit.tsx"])
      expect(existsSync(join(ROOT, "app/(app)/(main)", route))).toBe(true);
    const page = src("features/projects/ProjectScreen.tsx");
    expect(page).toContain('{ key: "channels", label: t("projects.tabs.channels") }');
    expect(page).toContain('{ key: "team", label: t("projects.tabs.team") }');
    expect(page).toContain('{ key: "tasks", label: t("projects.tabs.tasks") }');
    expect(page).toContain('titleAside: <Tag label={t("projects.channels.main")} />');
    expect(page).toContain('router.push({ pathname: "/issues", params: { project: project.id } })');
    expect(page).toContain("archived: !project.archived");
    const team = src("features/projects/ProjectTeamPanel.tsx");
    expect(team).toContain('t("projects.team.rightHand")');
    expect(team).toContain('{ type: "add", projectId: project.id, member: member({ type, id }) }');
    expect(team).toContain('{ type: "remove", projectId: project.id, member: member(r) }');
    // The same change as the web's dialog and the server's errors in its words.
    const edit = src("features/projects/ProjectEditScreen.tsx");
    expect(edit).toContain("projectChange(project, { name, color, workChannelId, inSidebar, manages })");
    expect(edit).toContain("errorText(t, e)");
    expect(edit).toContain("disabled={!manages || categoryId !== null}");
    expect(readFileSync(join(ROOT, "../web/src/pages/IssueProjects.tsx"), "utf8")).toContain(
      "projectChange(project, { name, color, workChannelId, inSidebar, manages })",
    );
  });

  test("Equipe: Este projeto | Todo o workspace with a project shown", () => {
    const team = src("features/team/TeamScreen.tsx");
    expect(team).toContain('{ key: "project", label: t("team.scope.project") }');
    expect(team).toContain("<ProjectTeamPanel project={shownTeam.project} team={shownTeam.team} />");
  });
});
