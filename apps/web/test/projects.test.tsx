import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@zemagent/ui/testing/dom";

setupDom();

import { act, cleanup, createEvent, fireEvent, within } from "@testing-library/react";
import { isApple } from "@zemagent/ui";
import { ADA_ID, ATLAS_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * Projects as the workspace's unit (ADR 0171, addenda 2026-11-26, 2026-11-27, 2026-11-29 and 2026-11-30): the project
 * column at the sidebar's edge and a project's page.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const click = (el: Element) => act(async () => fireEvent.click(el));
const nav = () => screen().getByRole("navigation", { name: "Navegação do workspace" });

/** Acme with a project "Obra Sul" owning the sidebar category "Obra", #eng in it and its main channel. */
async function withProject() {
  const state = seedState();
  state.channelCategories = [{ id: "cat-obra", name: "Obra", position: 0 }];
  for (const c of state.channels) if (c.id === ENG_ID) c.categoryId = "cat-obra";
  const api = createFakeApi(state);
  const project = await api.issues.createProject(ORG_ID, { name: "Obra Sul", color: "teal", workChannelId: ENG_ID });
  // The fake's update takes the fields as given: the category the server would have linked.
  await api.issues.updateProject(ORG_ID, project.id, { categoryId: "cat-obra" } as never);
  // Chosen in this browser: with none, the sidebar shows Geral (addendum 2026-11-26).
  localStorage.setItem(`agentes.sidebar.project.u-walter.${ORG_ID}`, project.id);
  return { state, api, project };
}

/**
 * The sidebar's project (ADR 0171, addendum 2026-11-27): Acme with "Obra Sul" (category Obra: #eng, Ada in it) and
 * "Site" (category Site: #site, Atlas in it, a mention of me waiting); #general belongs to none.
 */
const SITE_ID = "00000000-0000-4000-8000-0000000000c7";
async function twoProjects() {
  const { state, api, project: obra } = await withProject();
  state.channelCategories?.push({ id: "cat-site", name: "Site", position: 1 });
  const eng = state.channels.find((c) => c.id === ENG_ID);
  if (!eng) throw new Error("no #eng");
  state.channels.push({ ...eng, id: SITE_ID, name: "site", categoryId: "cat-site", unreadCount: 3, mentionCount: 1 });
  const site = await api.issues.createProject(ORG_ID, { name: "Site", color: "rose", workChannelId: SITE_ID });
  await api.issues.updateProject(ORG_ID, site.id, { categoryId: "cat-site" } as never);
  // The fake keeps no channel members for the teams: each project's agents as the server would read them.
  api.issues.projectTeams = async () => [
    { projectId: obra.id, channels: [{ channelId: ENG_ID, count: 1, reads: true, people: [], agents: [ADA_ID] }] },
    { projectId: site.id, channels: [{ channelId: SITE_ID, count: 1, reads: true, people: [], agents: [ATLAS_ID] }] },
  ];
  return { state, api, obra, site };
}

const rail = () => within(nav()).getByRole("list", { name: "Projetos" });
const tiles = () =>
  Array.from(rail().querySelectorAll<HTMLButtonElement>(".project-rail__item:not([data-general]) [data-project-tile]"));
const general = () =>
  rail().querySelector<HTMLButtonElement>("[data-general] [data-project-tile]") as HTMLButtonElement;
const tile = (name: string) => within(rail()).getByRole("button", { name: new RegExp(`^${name}`) });
/** The names the column shows (wide). */
const names = () =>
  Array.from(rail().querySelectorAll(".project-rail__item:not([data-general]) .project-rail__name")).map(
    (n) => n.textContent,
  );
/** The column, and the sidebar's own head beside it. */
const column = () => nav().querySelector(".project-rail") as HTMLElement;
const top = () => nav().querySelector(".sidebar__top") as HTMLElement;
const channelLink = (name: string) => within(nav()).queryByRole("link", { name: new RegExp(`^${name}`) });

describe("the project column", () => {
  test("a row per project with its name; the first chosen: its channels and agents only, its board, the others' mentions", async () => {
    const { api, obra } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    // Wide by default: each project's pixel icon (its initials) and whole name.
    expect(nav().getAttribute("data-projects")).toBe("wide");
    expect(names()).toEqual(["Obra Sul", "Site"]);
    expect(tiles().map((b) => b.querySelector(".project-rail__mark")?.getAttribute("data-letters"))).toEqual([
      "OS",
      "SI",
    ]);
    expect(tile("Obra Sul").getAttribute("aria-current")).toBe("true");
    expect(tile("Site").getAttribute("aria-current")).toBeNull();
    // Site's mention of me in #site, on its tile.
    expect(tile("Site").getAttribute("aria-label")).toBe("Site, 1 menção a você");
    expect(tile("Site").closest("li")?.querySelector(".ac-count")?.textContent).toBe("1");
    // The workspace's header tops the column; the sidebar beside it starts with the chosen project's name and its ⋯.
    expect(within(column()).getByRole("button", { name: "Menu do workspace Acme" })).toBeDefined();
    expect(top().querySelector(".sidebar__org")).toBeNull();
    expect(top().querySelector(".sidebar__project-name")?.textContent).toBe("Obra Sul");
    expect(within(top()).getByRole("button", { name: "Opções do projeto Obra Sul" })).toBeDefined();
    expect(within(top()).queryByRole("button", { name: /^Projeto: / })).toBeNull();
    expect(channelLink("eng")).not.toBeNull();
    expect(channelLink("site")).toBeNull();
    expect(channelLink("general")).toBeNull();
    expect(within(nav()).getByRole("link", { name: /^Ada/ })).toBeDefined();
    expect(within(nav()).queryByRole("link", { name: /^Atlas/ })).toBeNull();
    // No project sections any more: the category is not a header.
    expect(within(nav()).queryByRole("button", { name: "Obra" })).toBeNull();
    // Tarefas opens the project's board; the owner manages channels, so #general's row says it has none.
    const tasks = within(nav()).getByRole("link", { name: /^Tarefas/ });
    expect(tasks.getAttribute("href")).toBe(`/org/${ORG_ID}/issues?project=${obra.id}`);
    expect(within(nav()).getByRole("link", { name: "1 canal sem projeto" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/projects`,
    );
    // The column's end: Novo projeto and Todos os projetos, as labelled rows.
    expect(within(nav()).getByRole("button", { name: "Novo projeto" })).toBeDefined();
    expect(within(nav()).getByRole("button", { name: "Todos os projetos" })).toBeDefined();
  });

  test("a row picks its project, kept in this browser; the old select is gone", async () => {
    const { api, site } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(within(nav()).queryByRole("button", { name: /^Projeto: / })).toBeNull();
    await click(tile("Site"));
    await settle(4);
    expect(tile("Site").getAttribute("aria-current")).toBe("true");
    expect(top().querySelector(".sidebar__project-name")?.textContent).toBe("Site");
    expect(channelLink("site")).not.toBeNull();
    expect(channelLink("eng")).toBeNull();
    expect(within(nav()).getByRole("link", { name: /^Atlas/ })).toBeDefined();
    expect(within(nav()).queryByRole("link", { name: /^Ada/ })).toBeNull();
    // Again, a new page load: still Site.
    cleanup();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(tile("Site").getAttribute("aria-current")).toBe("true");
    expect(localStorage.getItem(`agentes.sidebar.project.u-walter.${ORG_ID}`)).toBe(site.id);
  });

  test("the page follows: from a channel, the project's main channel; from Tarefas, its board", async () => {
    const { api, obra, site } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
    await settle(8);
    await click(tile("Site"));
    await settle(6);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${SITE_ID}`);
    await act(async () => {
      await router.navigate({ to: "/org/$orgId/issues", params: { orgId: ORG_ID }, search: { project: site.id } });
    });
    await settle(6);
    await click(tile("Obra Sul"));
    await settle(6);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/issues`);
    expect(router.state.location.search).toMatchObject({ project: obra.id });
  });

  test("opening a channel of another project makes it the column's", async () => {
    const { api } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/c/${SITE_ID}`, { api });
    await settle(8);
    expect(tile("Site").getAttribute("aria-current")).toBe("true");
    expect(channelLink("site")).not.toBeNull();
    expect(channelLink("eng")).toBeNull();
  });

  test("the arrows move between the rows (one tab stop); ⌥⌘2 / Ctrl+Alt+2 picks the second", async () => {
    const { api } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(tile("Obra Sul").tabIndex).toBe(0);
    expect(tile("Site").tabIndex).toBe(-1);
    await act(async () => tile("Obra Sul").focus());
    await act(async () => fireEvent.keyDown(tile("Obra Sul"), { key: "ArrowDown" }));
    expect(document.activeElement).toBe(tile("Site"));
    expect(tile("Site").tabIndex).toBe(0);
    // Past the last, back to the top: Geral, then the first project.
    await act(async () => fireEvent.keyDown(tile("Site"), { key: "ArrowDown" }));
    expect(document.activeElement).toBe(general());
    await act(async () => fireEvent.keyDown(general(), { key: "ArrowDown" }));
    expect(document.activeElement).toBe(tile("Obra Sul"));
    const apple = isApple();
    const jump = (to: Element) =>
      act(async () => {
        fireEvent.keyDown(to, { key: "2", code: "Digit2", altKey: true, metaKey: apple, ctrlKey: !apple });
      });
    // Not while typing in a field (on Windows Ctrl+Alt is AltGr there, which types characters).
    const field = document.createElement("input");
    document.body.append(field);
    await act(async () => field.focus());
    await jump(field);
    await settle(2);
    expect(tile("Obra Sul").getAttribute("aria-current")).toBe("true");
    field.remove();
    await jump(document.body);
    await settle(4);
    expect(tile("Site").getAttribute("aria-current")).toBe("true");
  });

  test("who manages channels drags a row to move its project's category", async () => {
    const { api, state } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const dataTransfer = { setData: () => {}, getData: () => "" };
    const to = tile("Obra Sul").closest("li") as HTMLElement;
    await act(async () => fireEvent.dragStart(tile("Site"), { dataTransfer }));
    // happy-dom's DragEvent is a plain Event (no clientY from the init), and its boxes are 0 tall: above the middle.
    const over = createEvent.dragOver(to, { dataTransfer });
    Object.defineProperty(over, "clientY", { value: -1 });
    await act(async () => fireEvent(to, over));
    expect(to.getAttribute("data-drop")).toBe("before");
    await act(async () => fireEvent.drop(to, { dataTransfer }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "chat.placeCategory").map((c) => c.args.slice(1))).toEqual([
      ["cat-site", "cat-obra"],
    ]);
  });

  test("a row's ⋯: Abrir projeto, Editar projeto, Arquivar projeto; archived, it leaves the column", async () => {
    const { api } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const more = within(nav()).getByRole("button", { name: "Opções de Obra Sul" });
    await act(async () => more.focus());
    await act(async () => {
      fireEvent.keyDown(more, { key: "Enter" });
      fireEvent.keyUp(more, { key: "Enter" });
    });
    await settle(2);
    const menu = screen().getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Abrir projeto", "Editar projeto", "Arquivar projeto"]);
    await click(within(menu).getByRole("menuitem", { name: "Arquivar projeto" }));
    await settle(6);
    // Archived, it leaves the column: the sidebar shows Geral, the whole workspace.
    expect(names()).toEqual(["Site"]);
    expect(general().getAttribute("aria-current")).toBe("true");
    expect(tile("Site").getAttribute("aria-current")).toBeNull();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/home`);
  });

  test("a right click on a row opens the same menu: Editar projeto edits that project, not the chosen one", async () => {
    const { api, site } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const row = tile("Site").closest("li") as HTMLElement;
    await act(async () => fireEvent.contextMenu(tile("Site"), { clientX: 40, clientY: 60 }));
    await settle(2);
    let menu = screen().getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Abrir projeto", "Editar projeto", "Arquivar projeto"]);
    await click(within(menu).getByRole("menuitem", { name: "Editar projeto" }));
    await settle(4);
    const dialog = screen().getByRole("dialog");
    expect((within(dialog).getByRole("textbox", { name: /Nome/ }) as HTMLInputElement).value).toBe("Site");
    await act(async () => fireEvent.keyDown(dialog, { key: "Escape" }));
    await settle(2);
    // Abrir projeto: its page.
    await act(async () => fireEvent.contextMenu(row, { clientX: 40, clientY: 60 }));
    await settle(2);
    menu = screen().getByRole("menu");
    await click(within(menu).getByRole("menuitem", { name: "Abrir projeto" }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/projects/${site.id}`);
  });

  test("the chevron makes the column compact (squares, names in tips) and back, kept in this browser", async () => {
    const { api } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    await click(within(nav()).getByRole("button", { name: "Mostrar só os ícones" }));
    await settle(2);
    expect(nav().getAttribute("data-projects")).toBe("compact");
    expect(names()).toEqual([]);
    // The workspace's logo alone on top, the same menu.
    expect(within(column()).getByRole("button", { name: "Menu do workspace Acme" })).toBeDefined();
    expect(column().querySelector(".sidebar__org-name")).toBeNull();
    expect(tile("Obra Sul").getAttribute("aria-current")).toBe("true");
    expect(within(nav()).queryByRole("button", { name: "Opções de Obra Sul" })).toBeNull();
    // Novo projeto and Todos os projetos keep their names for screen readers.
    expect(within(nav()).getByRole("button", { name: "Novo projeto" })).toBeDefined();
    expect(within(nav()).getByRole("button", { name: "Todos os projetos" })).toBeDefined();
    expect(localStorage.getItem("agentes.sidebar.projectColumn.u-walter")).toBe("compact");
    cleanup();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(nav().getAttribute("data-projects")).toBe("compact");
    await click(within(nav()).getByRole("button", { name: "Mostrar os nomes dos projetos" }));
    await settle(2);
    expect(names()).toEqual(["Obra Sul", "Site"]);
    expect(localStorage.getItem("agentes.sidebar.projectColumn.u-walter")).toBe("wide");
  });

  test("with many projects a field filters the column; Enter picks the first found", async () => {
    const { api } = await twoProjects();
    for (const name of ["Alfa", "Beta", "Gama", "Delta", "Épsilon", "Zeta", "Eta"])
      await api.issues.createProject(ORG_ID, { name, color: "amber" });
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(names()).toHaveLength(9);
    const field = within(nav()).getByRole("searchbox", { name: "Buscar projeto" });
    await act(async () => fireEvent.change(field, { target: { value: "eps" } }));
    expect(names()).toEqual(["Épsilon"]);
    await act(async () => fireEvent.change(field, { target: { value: "nada" } }));
    expect(names()).toEqual([]);
    expect(within(nav()).getByText("Nenhum projeto encontrado")).toBeDefined();
    await act(async () => fireEvent.change(field, { target: { value: "sit" } }));
    await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
    await settle(4);
    expect((field as HTMLInputElement).value).toBe("");
    expect(tile("Site").getAttribute("aria-current")).toBe("true");
  });

  test("a narrow window starts compact, until the person widens it", async () => {
    const was = window.matchMedia;
    window.matchMedia = ((query: string) =>
      query === "(max-width: 1099px)"
        ? ({
            matches: true,
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
          } as unknown as MediaQueryList)
        : was.call(window, query)) as typeof window.matchMedia;
    try {
      const { api } = await twoProjects();
      await renderApp(`/org/${ORG_ID}/home`, { api });
      await settle(8);
      expect(nav().getAttribute("data-projects")).toBe("compact");
      await click(within(nav()).getByRole("button", { name: "Mostrar os nomes dos projetos" }));
      await settle(2);
      expect(nav().getAttribute("data-projects")).toBe("wide");
    } finally {
      window.matchMedia = was;
    }
  });

  test("the tools stay in the nav with a project: Início, the inbox, Threads, Tarefas, Drive, Equipe and Mais", async () => {
    const { api, state, obra } = await twoProjects();
    // A tool the person put in sight (Wiki, in Mais by default) shows too, with the project's link.
    state.sidebarItems = { wiki: "always" };
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const tools = Array.from(nav().querySelectorAll(".sidebar__tools > .sidebar__item")).map(
      (a) => a.querySelector(".sidebar__item-label")?.textContent,
    );
    expect(tools).toEqual(["Início", "Caixa de entrada", "Threads", "Tarefas", "Wiki", "Drive", "Equipe", "Mais"]);
    for (const [name, path] of [
      ["Threads", "threads"],
      ["Tarefas", "issues"],
      ["Wiki", "wiki"],
      ["Drive", "drive"],
      ["Equipe", "team"],
    ])
      expect(
        within(nav())
          .getByRole("link", { name: new RegExp(`^${name}`) })
          .getAttribute("href"),
      ).toBe(`/org/${ORG_ID}/${path}?project=${obra.id}`);
  });

  test("the tools' marks follow the project: Threads' unread and missions waiting, Tarefas' mentions", async () => {
    const { api, state, obra, site } = await twoProjects();
    const asked: (string | undefined)[] = [];
    const reads = api.reads;
    if (!reads) throw new Error("the fake reads");
    reads.unreadThreads = async (_orgId, projectId) => {
      asked.push(projectId);
      return projectId === site.id ? 2 : 0;
    };
    const missions = api.missions.list;
    api.missions.list = async (orgId, query) => {
      const list = await missions(orgId, query);
      return { ...list, counts: { ...list.counts, waitingYou: query?.projectId === site.id ? 3 : 0 } };
    };
    state.unreadTasks = [
      { issueId: "i-obra", projectId: obra.id, unread: 1, mentions: 4 },
      { issueId: "i-site", projectId: site.id, unread: 1, mentions: 5 },
    ];
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const tasks = () => within(nav()).getByRole("link", { name: /^Tarefas/ });
    const threads = () => within(nav()).getByRole("link", { name: /^Threads/ });
    expect(asked).toContain(obra.id);
    expect(tasks().textContent).toContain("4");
    expect(tasks().textContent).not.toContain("5");
    expect(threads().getAttribute("data-unread")).toBe("false");
    await click(tile("Site"));
    await settle(8);
    expect(asked).toContain(site.id);
    expect(tasks().textContent).toContain("5");
    expect(threads().getAttribute("data-unread")).toBe("true");
    expect(within(threads()).getByRole("img", { name: /3/ })).toBeDefined();
  });

  test("⌘K ranks the column's project first and still finds everything", async () => {
    const { api } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    await click(tile("Site"));
    await settle(4);
    const options = async (query: string) => {
      await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
      const input = screen().getByRole("combobox", { name: "Ir para, ou pedir a um agente" });
      await act(async () => fireEvent.change(input, { target: { value: query } }));
      await settle(2);
      const found = within(screen().getByRole("listbox", { name: "Resultados" }))
        .getAllByRole("option")
        .map((o) => o.textContent ?? "");
      await act(async () => fireEvent.keyDown(input, { key: "Escape" }));
      await settle(2);
      return found;
    };
    const all = await options("");
    // Site's channel, its team's agent and its page lead "Ir para…", in the list's own order.
    expect(all.slice(0, 3).map((o) => o.split(/(?=canal|agente|Projeto)/)[0])).toEqual(["#site", "Atlas", "Site"]);
    expect(all.findIndex((o) => o.startsWith("#eng"))).toBeGreaterThan(2);
    // A search reaches the other projects' and the channels of none.
    expect((await options("general")).some((o) => o.startsWith("#general"))).toBe(true);
    expect((await options("eng")).some((o) => o.startsWith("#eng"))).toBe(true);
  });

  test("the sidebar's head: the project's ⋯ opens it, edits it, archives it", async () => {
    const { api, obra } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    const more = within(top()).getByRole("button", { name: "Opções do projeto Obra Sul" });
    await act(async () => more.focus());
    await act(async () => {
      fireEvent.keyDown(more, { key: "Enter" });
      fireEvent.keyUp(more, { key: "Enter" });
    });
    await settle(2);
    const menu = screen().getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["Abrir projeto", "Editar projeto", "Arquivar projeto"]);
    await click(within(menu).getByRole("menuitem", { name: "Abrir projeto" }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/projects/${obra.id}`);
  });

  test("every agent of the workspace, whatever the project: Configurações › Agentes, by ⌘K; no row in the sidebar", async () => {
    const { api } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    // Only Obra Sul's team in the list, and no "Todos os agentes" row nor entry in the section's ⋯.
    expect(within(nav()).queryByRole("link", { name: /^Atlas/ })).toBeNull();
    expect(within(nav()).queryByRole("link", { name: "Todos os agentes" })).toBeNull();
    const options = within(nav()).getByRole("button", { name: "Opções de Agentes" });
    await act(async () => options.focus());
    await act(async () => {
      fireEvent.keyDown(options, { key: "Enter" });
      fireEvent.keyUp(options, { key: "Enter" });
    });
    await settle(2);
    expect(within(screen().getByRole("menu")).queryByRole("menuitem", { name: "Todos os agentes" })).toBeNull();
    await act(async () => fireEvent.keyDown(screen().getByRole("menu"), { key: "Escape" }));
    await settle(2);
    // ⌘K's "Todos os agentes" opens the settings' section: every agent, the project's or not, each with its DM.
    await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const input = screen().getByRole("combobox", { name: "Ir para, ou pedir a um agente" });
    await act(async () => fireEvent.change(input, { target: { value: "todos os agentes" } }));
    await settle(2);
    const option = within(screen().getByRole("listbox", { name: "Resultados" }))
      .getAllByRole("option")
      .find((o) => o.textContent?.startsWith("Todos os agentes"));
    expect(option).toBeDefined();
    await click(option as HTMLElement);
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/agents`);
    const table = screen().getByRole("table");
    expect(within(table).getByRole("link", { name: /^Atlas/ })).toBeDefined();
    expect(within(table).getByRole("link", { name: "Mensagem para Atlas" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/dm/agent/${ATLAS_ID}`,
    );
    expect(within(table).getByRole("link", { name: "Configurações de Atlas" })).toBeDefined();
  });

  test("a workspace with no project: no column, every channel", async () => {
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(8);
    expect(within(nav()).queryByRole("list", { name: "Projetos" })).toBeNull();
    expect(nav().getAttribute("data-projects")).toBeNull();
    // The workspace's header where it always was, no project head, no "Todos os agentes" row.
    expect(top().querySelector(".sidebar__org")).not.toBeNull();
    expect(top().querySelector(".sidebar__project")).toBeNull();
    expect(within(nav()).queryByRole("link", { name: "Todos os agentes" })).toBeNull();
    expect(channelLink("eng")).not.toBeNull();
    expect(channelLink("general")).not.toBeNull();
  });
});

describe("a project's page", () => {
  test("its channels with the main one marked, its tabs, and Adicionar à equipe asks the server once per pick", async () => {
    const { state, api, project } = await withProject();
    await renderApp(`/org/${ORG_ID}/projects/${project.id}`, { api });
    await settle(8);
    expect(screen().getByRole("heading", { level: 1 }).textContent).toContain("Obra Sul");
    for (const tab of ["Canais", "Equipe", "Tarefas"])
      expect(screen().getByRole("tab", { name: new RegExp(tab) })).toBeDefined();
    const page = document.querySelector(".project-page") as HTMLElement;
    const eng = within(page).getByRole("link", { name: /eng/ });
    expect(eng.textContent).toContain("Principal");

    await act(async () => {
      const tab = screen().getByRole("tab", { name: /Equipe/ });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    });
    await settle(3);
    await click(screen().getByRole("button", { name: "Adicionar à equipe" }));
    const dialog = screen().getByRole("dialog", { name: "Adicionar à equipe" });
    await click(within(dialog).getAllByRole("checkbox", { name: /João/ })[0] as HTMLElement);
    await click(within(dialog).getByRole("button", { name: "Adicionar" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "issues.addToProjectTeam").map((c) => c.args)).toEqual([
      [project.id, { userId: "u-joao" }],
    ]);
  });

  test("Projetos lists every project; a gone one says so", async () => {
    const { api } = await withProject();
    await renderApp(`/org/${ORG_ID}/projects`, { api });
    await settle(8);
    expect(screen().getByRole("link", { name: /Obra Sul/ }).textContent).toContain("1 canal");
    cleanup();
    await renderApp(`/org/${ORG_ID}/projects/00000000-0000-4000-8000-0000000000ff`, { api });
    await settle(8);
    expect(screen().getByText("Este projeto não existe mais.")).toBeDefined();
  });
});
