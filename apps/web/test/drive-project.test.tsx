import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);
beforeEach(() => localStorage.removeItem("agentes.drive.view"));

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const names = () => Array.from(document.querySelectorAll(".drive-card .drive-hit")).map((b) => b.textContent);

/** A Drive menu opened from its trigger (Radix menus open on Enter). */
async function openMenu(trigger: HTMLElement) {
  trigger.focus();
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.keyUp(trigger, { key: "Enter" });
  });
  await settle(2);
  return screen().getByRole("menu");
}

describe("a task project's Drive (ADR 0171, addendum 2026-11-28)", () => {
  test("?project= lists its files, a new folder goes in it, and the picker reaches the whole Drive", async () => {
    const state = seedState();
    const api = createFakeApi(state, { seed: true });
    const project = await api.issues.createProject(ORG_ID, { name: "Obra Sul", color: "teal" });
    const all = await api.artifacts.list(ORG_ID, { folderId: null });
    const [first] = all;
    if (!first) throw new Error("no seeded file");
    await api.artifacts.setProject(ORG_ID, { files: [first.id] }, project.id);

    const { router } = await renderApp(`/org/${ORG_ID}/drive?project=${project.id}`, { api });
    await settle(8);
    expect(screen().getByRole("heading", { level: 1, name: "Obra Sul · Drive" })).toBeTruthy();
    expect(names()).toEqual([first.title]);
    expect(screen().getByRole("button", { name: "Projeto: Obra Sul" })).toBeTruthy();

    // A new folder made while the project is shown is made in it.
    await click(
      within(await openMenu(screen().getByRole("button", { name: "Novo" }))).getByRole("menuitem", {
        name: "Nova pasta",
      }),
    );
    const dialog = screen().getByRole("dialog");
    await type(within(dialog).getByRole("textbox", { name: "Nome" }), "Plantas");
    await click(within(dialog).getByRole("button", { name: "Criar" }));
    await settle(6);
    expect(state.calls.find((c) => c.method === "artifacts.createFolder")?.args[0]).toMatchObject({
      name: "Plantas",
      projectId: project.id,
    });

    // "Todo o workspace" shows every file again, and leaves the address.
    const picker = await openMenu(screen().getByRole("button", { name: "Projeto: Obra Sul" }));
    await click(within(picker).getByRole("menuitemradio", { name: "Todo o workspace" }));
    await settle(6);
    expect(router.state.location.search).not.toHaveProperty("project");
    expect(names().length).toBe(all.length);
  });

  test("a workspace with no project has no picker", async () => {
    const api = createFakeApi(seedState(), { seed: true });
    await renderApp(`/org/${ORG_ID}/drive`, { api });
    await settle(8);
    expect(screen().queryByRole("button", { name: /^Projeto:/ })).toBeNull();
  });
});
