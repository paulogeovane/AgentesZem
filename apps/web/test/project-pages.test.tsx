import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@zemagent/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import {
  ADA_ID,
  ATLAS_ID,
  createFakeApi,
  ENG_ID,
  GENERAL_ID,
  LODI_ID,
  ORG_ID,
  seedState,
  withRightHand,
} from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * Everything in the sidebar follows the selected project (ADR 0171, addendum 2026-11-28): Início, Threads and Equipe
 * show the project's own from the sidebar's links, each with a picker back to the whole workspace, and follow the
 * sidebar's project column. (The Drive's has its own test: drive-project.test.tsx.)
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const click = (el: Element) => act(async () => fireEvent.click(el));
const nav = () => screen().getByRole("navigation", { name: "Navegação do workspace" });

/** A menu opened from its trigger (Radix menus open on Enter). */
async function openMenu(trigger: HTMLElement) {
  trigger.focus();
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyUp(trigger, { key: "Enter" });
  });
  await settle(2);
  return screen().getByRole("menu");
}

/** Acme with "Obra Sul" (category Obra: #eng, its main channel; Ada) and "Site" (category Site: #site; Atlas). */
const SITE_ID = "00000000-0000-4000-8000-0000000000c7";
async function twoProjects() {
  const state = withRightHand(seedState());
  state.channelCategories = [
    { id: "cat-obra", name: "Obra", position: 0 },
    { id: "cat-site", name: "Site", position: 1 },
  ];
  for (const c of state.channels) if (c.id === ENG_ID) c.categoryId = "cat-obra";
  const eng = state.channels.find((c) => c.id === ENG_ID);
  if (!eng) throw new Error("no #eng");
  state.channels.push({ ...eng, id: SITE_ID, name: "site", categoryId: "cat-site" });
  const api = createFakeApi(state);
  const obra = await api.issues.createProject(ORG_ID, { name: "Obra Sul", color: "teal", workChannelId: ENG_ID });
  await api.issues.updateProject(ORG_ID, obra.id, { categoryId: "cat-obra" } as never);
  const site = await api.issues.createProject(ORG_ID, { name: "Site", color: "rose", workChannelId: SITE_ID });
  await api.issues.updateProject(ORG_ID, site.id, { categoryId: "cat-site" } as never);
  // Chosen in this browser: with none, the sidebar shows Geral (addendum 2026-11-26).
  localStorage.setItem(`agentes.sidebar.project.u-walter.${ORG_ID}`, obra.id);
  api.issues.projectTeams = async () => [
    { projectId: obra.id, channels: [{ channelId: ENG_ID, count: 1, reads: true, people: [], agents: [ADA_ID] }] },
    { projectId: site.id, channels: [{ channelId: SITE_ID, count: 1, reads: true, people: [], agents: [ATLAS_ID] }] },
  ];
  const thread = (id: string, channelId: string, title: string) =>
    api.threads.create(ORG_ID, {
      id,
      channelId,
      firstMessageId: id,
      lastMessageId: id,
      title,
    } as Parameters<typeof api.threads.create>[1]);
  await thread("t-eng", ENG_ID, "Fundação da obra");
  await thread("t-general", GENERAL_ID, "Almoço de sexta");
  await thread("t-site", SITE_ID, "Página inicial");
  return { state, api, obra, site };
}

const rows = () =>
  Array.from(document.querySelectorAll(".threads-groups .threads-group")).map((g) => g.getAttribute("aria-label"));

describe("the pages follow the sidebar's project", () => {
  test("Início and Threads open the project's own from the sidebar", async () => {
    const { api, obra } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(8);
    expect(
      within(nav())
        .getByRole("link", { name: /^Início/ })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/home?project=${obra.id}`);
    expect(
      within(nav())
        .getByRole("link", { name: /^Threads/ })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/threads?project=${obra.id}`);
  });

  test("Threads with a project: its channels' only; the picker reaches the workspace; the project column's pick follows", async () => {
    const { api, obra, site } = await twoProjects();
    const { router } = await renderApp(`/org/${ORG_ID}/threads?project=${obra.id}`, { api });
    await settle(8);
    expect(rows()).toEqual(["#eng"]);
    const picker = screen().getByRole("button", { name: "Projeto: Obra Sul" });
    await click(within(await openMenu(picker)).getByRole("menuitemradio", { name: "Todo o workspace" }));
    await settle(6);
    expect(router.state.location.search).not.toHaveProperty("project");
    expect(rows().sort()).toEqual(["#eng", "#general", "#site"]);

    // Picking Site in the sidebar's project column shows Site's threads.
    await click(within(within(nav()).getByRole("list", { name: "Projetos" })).getByRole("button", { name: /^Site/ }));
    await settle(6);
    expect(router.state.location.search).toMatchObject({ project: site.id });
    expect(rows()).toEqual(["#site"]);
  });

  test("Threads of a project with none: its own empty state, and the way to the whole workspace", async () => {
    const { api } = await twoProjects();
    const empty = await api.issues.createProject(ORG_ID, { name: "Vazio", color: "amber" });
    const { router } = await renderApp(`/org/${ORG_ID}/threads?project=${empty.id}`, { api });
    await settle(8);
    expect(screen().getByText("Nenhuma thread neste projeto")).toBeDefined();
    expect(screen().queryByText("Cada assunto na sua própria conversa")).toBeNull();
    await click(screen().getByRole("button", { name: "Ver todo o workspace" }));
    await settle(6);
    expect(router.state.location.search).not.toHaveProperty("project");
    expect(rows().sort()).toEqual(["#eng", "#general", "#site"]);
  });

  test("Equipe with a project: its team, the right hand marked and not removable; the workspace's views a pick away", async () => {
    const { api, obra } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/team?project=${obra.id}`, { api });
    await settle(8);
    expect(screen().getByRole("button", { name: "Adicionar à equipe" })).toBeDefined();
    const agents = screen().getByRole("region", { name: "Agentes" });
    expect(within(agents).getByRole("link", { name: /^Ada/ })).toBeDefined();
    expect(within(agents).queryByRole("link", { name: /^Atlas/ })).toBeNull();
    const hand = within(agents)
      .getAllByRole("listitem")
      .find((li) => li.querySelector(`a[href$="/dm/agent/${LODI_ID}"]`));
    expect(hand?.textContent).toContain("Seu braço direito");
    expect(hand && within(hand).queryByRole("button", { name: "Remover da equipe" })).toBeNull();
    // On top, "Este projeto | Todo o workspace": the whole workspace, the five views again, and back.
    const scope = screen().getByRole("radiogroup", { name: "Equipe mostrada" });
    expect(within(scope).getByRole("radio", { name: "Este projeto" }).getAttribute("aria-checked")).toBe("true");
    await click(within(scope).getByRole("radio", { name: "Todo o workspace" }));
    await settle(6);
    expect(screen().queryByRole("button", { name: "Adicionar à equipe" })).toBeNull();
    expect(screen().getByRole("radiogroup", { name: "Visão da equipe" })).toBeDefined();
    const again = screen().getByRole("radiogroup", { name: "Equipe mostrada" });
    await click(within(again).getByRole("radio", { name: "Este projeto" }));
    await settle(6);
    expect(screen().getByRole("button", { name: "Adicionar à equipe" })).toBeDefined();
  });

  test("Início with a project: its name and the way to its places", async () => {
    const { api, obra } = await twoProjects();
    await renderApp(`/org/${ORG_ID}/home?project=${obra.id}`, { api });
    await settle(8);
    const places = screen().getByRole("navigation", { name: "Lugares de Obra Sul" });
    expect(within(places).getByRole("link", { name: /eng/ }).getAttribute("href")).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    expect(
      within(places)
        .getByRole("link", { name: /Quadro/ })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/issues?project=${obra.id}`);
    expect(within(places).getByRole("link", { name: /Drive/ }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/drive?project=${obra.id}`,
    );
    expect(
      within(places)
        .getByRole("link", { name: /Equipe/ })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/team?project=${obra.id}`);
  });

  test("a workspace with no project: no picker, the pages as before", async () => {
    await renderApp(`/org/${ORG_ID}/threads`, { api: createFakeApi(seedState()) });
    await settle(8);
    expect(screen().queryByRole("button", { name: /^Projeto:/ })).toBeNull();
  });
});
