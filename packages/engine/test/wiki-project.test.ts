import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  addChannelMember,
  createChannel,
  createIssueProject,
  createPageFromSource,
  createWikiPage,
  createWikiToolSource,
  insertMessage,
  listWikiPages,
  postPersonMessage,
  projectOfChannel,
  searchWikiForRun,
  setWikiPageProject,
  type ToolContext,
  updateIssueProject,
  type WikiActor,
  wikiTree,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string): WikiActor => ({ type: "person", userId });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error & { code?: string },
  );

/** A project with its sidebar category and a channel in it (its main one) where `@dev` works. */
async function projectWithChannel(name = "Clínica") {
  const deps = { db: f.db, pubsub: f.pubsub };
  const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
  const project = await createIssueProject(deps, f.owner.id, f.org.id, { name });
  await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { workChannelId: site.id });
  await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { agentId: f.agent.id });
  return { project, site };
}

/** A run of `@dev` on the owner's message in `channelId`: the tools act for the owner (ADR 0053). */
async function runIn(channelId: string): Promise<ToolContext> {
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId: f.owner.id },
    body: "salve isso na wiki",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId,
    threadRootId: trigger.id,
    triggerMessageId: trigger.id,
  };
}

describe("a project's wiki (ADR 0171, addendum 2026-11-27)", () => {
  test("an agent's page goes to the project of the channel it writes from, unless it names one or none", async () => {
    f = await setup({ wikiTools: true });
    const { project, site } = await projectWithChannel();
    expect((await projectOfChannel(f.db, f.org.id, site.id))?.id).toBe(project.id);
    expect(await projectOfChannel(f.db, f.org.id, f.general.id)).toBeNull();

    const tools = await createWikiToolSource({ pubsub: f.pubsub }).tools({} as ToolContext);
    const create = tools.find((t) => t.name === "create_wiki_page");
    if (!create) throw new Error("create_wiki_page missing");
    const projectOf = async (title: string) =>
      (await listWikiPages(f.db, person(f.owner.id), f.org.id)).find((p) => p.title === title)?.projectId;

    const here = await create.execute({ title: "Agenda", body: "Segunda a sexta." }, await runIn(site.id));
    expect(here.isError).toBeFalsy();
    expect(await projectOf("Agenda")).toBe(project.id);

    // From #general (no project) the page has none; naming the project (any capitals) files it there.
    await create.execute({ title: "Geral", body: "x" }, await runIn(f.general.id));
    expect(await projectOf("Geral")).toBeNull();
    await create.execute({ title: "Preços", body: "x", project: "clínica" }, await runIn(f.general.id));
    expect(await projectOf("Preços")).toBe(project.id);
    await create.execute({ title: "Solta", body: "x", project: "none" }, await runIn(site.id));
    expect(await projectOf("Solta")).toBeNull();

    // An unknown name is refused with the names there are, and nothing is written.
    const typo = await create.execute({ title: "Erro", body: "x", project: "Clinika" }, await runIn(site.id));
    expect(typo.isError).toBe(true);
    expect(String(typo.content)).toContain('"Clínica"');
    expect(await projectOf("Erro")).toBeUndefined();

    // A person's page has none unless they choose it; "Salvar na wiki" takes the message's channel's.
    const mine = await createWikiPage({ db: f.db }, person(f.owner.id), f.org.id, { title: "Minha" });
    expect(mine.projectId).toBeNull();
    const msg = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, site.id, {
      body: "Decidimos abrir aos sábados.",
    });
    const saved = await createPageFromSource({ db: f.db }, f.owner.id, f.org.id, {
      source: { kind: "message", channelId: site.id, messageId: msg.id },
      title: "Sábados",
    });
    expect(saved.projectId).toBe(project.id);
  });

  test("the list and the tree filter by project or none; editors move a page; an archived project takes none", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const { project } = await projectWithChannel();
    const a = await createWikiPage(deps, person(f.owner.id), f.org.id, { title: "Do projeto", projectId: project.id });
    await createWikiPage(deps, person(f.owner.id), f.org.id, { title: "Sem dono" });
    const titles = async (project?: string | null) =>
      (await listWikiPages(f.db, person(f.owner.id), f.org.id, project === undefined ? {} : { project }))
        .map((p) => p.title)
        .sort();
    expect(await titles()).toEqual(["Do projeto", "Sem dono"]);
    expect(await titles(project.id)).toEqual(["Do projeto"]);
    expect(await titles(null)).toEqual(["Sem dono"]);
    expect((await wikiTree(f.db, person(f.owner.id), f.org.id, { project: project.id })).pages).toHaveLength(1);

    // Moving it out of the project and back; no new version (who sees and edits it is unchanged).
    const out = await setWikiPageProject(deps, person(f.owner.id), f.org.id, a.slug, null);
    expect(out.projectId).toBeNull();
    expect(out.version).toBe(1);
    expect(await titles(null)).toEqual(["Do projeto", "Sem dono"]);
    expect((await setWikiPageProject(deps, person(f.owner.id), f.org.id, a.id, project.id)).projectId).toBe(project.id);

    // A project of another workspace, or none at all, is refused; so is an archived one.
    expect(
      (await failure(setWikiPageProject(deps, person(f.owner.id), f.org.id, a.slug, crypto.randomUUID())))?.code,
    ).toBe("wiki.project_not_found");
    await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { archived: true });
    expect(
      (await failure(createWikiPage(deps, person(f.owner.id), f.org.id, { title: "Nova", projectId: project.id })))
        ?.code,
    ).toBe("wiki.project_archived");
  });

  test("an agent's search lists the pages of its conversation's project first, the others still after", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const { project, site } = await projectWithChannel();
    await createWikiPage(deps, person(f.owner.id), f.org.id, { title: "Horário do projeto", projectId: project.id });
    await createWikiPage(deps, person(f.owner.id), f.org.id, { title: "Horário geral" });
    const agent = (channelId: string): WikiActor => ({
      type: "agent",
      agentId: f.agent.id,
      requestedByUserId: f.owner.id,
      channelId,
    });
    const fromSite = await searchWikiForRun(deps, agent(site.id), f.org.id, "horário");
    expect(fromSite.pages.map((p) => p.title)).toEqual(["Horário do projeto", "Horário geral"]);
    const fromGeneral = await searchWikiForRun(deps, agent(f.general.id), f.org.id, "horário");
    expect(fromGeneral.pages.map((p) => p.title)).toEqual(["Horário geral", "Horário do projeto"]);
    const only = await searchWikiForRun(deps, agent(f.general.id), f.org.id, "horário", 8, { project: project.id });
    expect(only.pages.map((p) => p.title)).toEqual(["Horário do projeto"]);
  });
});
