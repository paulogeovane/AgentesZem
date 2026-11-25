import { afterEach, describe, expect, test } from "bun:test";
import { orgTopic } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  createChannel,
  createChannelCategory,
  createIssue,
  createIssueProject,
  deleteIssueProject,
  listChannelCategories,
  listIssueProjects,
  openTaskConversation,
  placeChannel,
  updateIssue,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error & { code?: string },
  );
const categories = async () => (await listChannelCategories(f.db, f.owner.id, f.org.id)).map((c) => c.name);
const categoryOf = async (channelId: string) =>
  (await f.db.select().from(schema.channels).where(eq(schema.channels.id, channelId)))[0]?.categoryId ?? null;
/** The org broadcasts so far, by type. */
const broadcasts = (events: unknown[]) =>
  events.flatMap((e) => {
    const ev = e as { type?: string; event?: { type?: string } };
    return ev.type === "org.broadcast" && ev.event?.type ? [ev.event.type] : [];
  });

describe("a project owns a sidebar category of its name (ADR 0171, addendum 2026-11-25)", () => {
  test("created, renamed and deleted with it by who manages channels; its channels go to none; archiving keeps it", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const seen: unknown[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (e) => seen.push(e));
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica" });
    expect(await categories()).toEqual(["Clínica"]);
    expect(project.categoryId).not.toBeNull();
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects[0]?.categoryId).toBe(project.categoryId);
    expect(broadcasts(seen)).toContain("channels.layout");

    // Its main channel moves into its category.
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
    await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { workChannelId: site.id });
    expect(await categoryOf(site.id)).toBe(project.categoryId);

    await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { name: "Clínica Sul" });
    expect(await categories()).toEqual(["Clínica Sul"]);
    await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { archived: true });
    expect(await categories()).toEqual(["Clínica Sul"]);

    seen.length = 0;
    await deleteIssueProject(deps, f.owner.id, f.org.id, project.id);
    expect(await categories()).toEqual([]);
    expect(await categoryOf(site.id)).toBeNull();
    expect(broadcasts(seen)).toEqual(expect.arrayContaining(["channels.layout", "issue.projects"]));
  });

  test("a category of that name no project owns is taken, whatever its capitals; one another project owns is not", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const existing = await createChannelCategory(f.db, f.owner.id, f.org.id, { name: "marketing" });
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Marketing" });
    expect(project.categoryId).toBe(existing.id);
    expect(await categories()).toEqual(["marketing"]);

    // A long name: the category takes its first 40 characters.
    const long = await createIssueProject(deps, f.owner.id, f.org.id, { name: `${"x".repeat(45)} final` });
    expect(await categories()).toContain("x".repeat(40));
    // Renaming to a name another category has is refused, and changes nothing.
    await createChannelCategory(f.db, f.owner.id, f.org.id, { name: "Vendas" });
    const taken = await failure(updateIssueProject(deps, f.owner.id, f.org.id, long.id, { name: "vendas" }));
    expect(taken?.code).toBe("issue_project.category_taken");
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects.map((p) => p.name)).toContain(
      `${"x".repeat(45)} final`,
    );
  });

  test("`category: false` and a maker who doesn't manage channels: no category; the latter can't add, rename or delete one", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const quiet = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Interno", category: false });
    expect(quiet.categoryId).toBeNull();
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const hers = await createIssueProject(deps, bia.id, f.org.id, { name: "Obra" });
    expect(hers.categoryId).toBeNull();
    expect(await categories()).toEqual([]);
    // Without a category she changes it as before.
    await updateIssueProject(deps, bia.id, f.org.id, hers.id, { name: "Obra 2" });
    expect((await failure(updateIssueProject(deps, bia.id, f.org.id, hers.id, { category: true })))?.code).toBe(
      "issue_project.category_forbidden",
    );
    // Who manages channels adds it later ("Editar projeto").
    const added = await updateIssueProject(deps, f.owner.id, f.org.id, hers.id, { category: true });
    expect(added.categoryId).not.toBeNull();
    expect(await categories()).toEqual(["Obra 2"]);
    for (const attempt of [
      updateIssueProject(deps, bia.id, f.org.id, hers.id, { name: "Obra 3" }),
      deleteIssueProject(deps, bia.id, f.org.id, hers.id),
    ])
      expect((await failure(attempt))?.code).toBe("issue_project.category_forbidden");
    // A colour or archiving is still hers to change.
    await updateIssueProject(deps, bia.id, f.org.id, hers.id, { color: "rose", archived: true });
    expect(await categories()).toEqual(["Obra 2"]);
  });

  test("a main channel she may not move into the category is refused and nothing changes; her own channel moves", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica" });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const ops = await createChannel(f.db, f.owner.id, f.org.id, { name: "ops" });
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: ops.id, userId: bia.id });
    const refused = await failure(updateIssueProject(deps, bia.id, f.org.id, project.id, { workChannelId: ops.id }));
    expect(refused?.code).toBe("issue_project.channel_move");
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects[0]?.workChannelId).toBeNull();
    expect(await categoryOf(ops.id)).toBeNull();

    const mine = await createChannel(f.db, bia.id, f.org.id, { name: "agenda" });
    await updateIssueProject(deps, bia.id, f.org.id, project.id, { workChannelId: mine.id });
    expect(await categoryOf(mine.id)).toBe(project.categoryId);
    // One already in the category needs no move.
    await placeChannel(f.db, f.owner.id, f.org.id, ops.id, { categoryId: project.categoryId });
    await updateIssueProject(deps, bia.id, f.org.id, project.id, { workChannelId: ops.id });
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects[0]?.workChannelId).toBe(ops.id);
  });
});

describe("a task's channel", () => {
  test("defaults to its project's main channel; a person picks one they read and post in; null clears it", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica", workChannelId: site.id });
    const task = await createIssue(deps, person(f.owner.id), f.org.id, { title: "Agenda", projectId: project.id });
    expect(task.workChannelId).toBe(site.id);
    const loose = await createIssue(deps, person(f.owner.id), f.org.id, { title: "Solta" });
    expect(loose.workChannelId).toBeNull();

    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secreto", visibility: "private" });
    for (const workChannelId of [secret.id, crypto.randomUUID()]) {
      const error = await failure(
        createIssue(deps, person(bia.id), f.org.id, { title: "Nope", projectId: project.id, workChannelId }),
      );
      expect(error?.code).toBe("issue.work_channel");
      expect((await failure(updateIssue(deps, person(bia.id), f.org.id, task.id, { workChannelId })))?.code).toBe(
        "issue.work_channel",
      );
    }
    const general = await updateIssue(deps, person(f.owner.id), f.org.id, task.id, { workChannelId: f.general.id });
    expect(general.workChannelId).toBe(f.general.id);
    const cleared = await updateIssue(deps, person(f.owner.id), f.org.id, task.id, { workChannelId: null });
    expect(cleared.workChannelId).toBeNull();
    // Picked as none on create: none, not the project's.
    const none = await createIssue(deps, person(f.owner.id), f.org.id, {
      title: "Sem canal",
      projectId: project.id,
      workChannelId: null,
    });
    expect(none.workChannelId).toBeNull();
  });

  test("an agent's task: the channel its run is in, not a DM or a task's conversation (then the project's)", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica", workChannelId: site.id });
    const inGeneral = { type: "agent" as const, agentId: f.agent.id, channelId: f.general.id };
    const made = await createIssue(deps, inGeneral, f.org.id, { title: "Do canal", projectId: project.id });
    expect(made.workChannelId).toBe(f.general.id);
    const conversation = await openTaskConversation(f.db, person(f.owner.id), f.org.id, made.id);
    const inTask = { type: "agent" as const, agentId: f.agent.id, channelId: conversation.channelId };
    const step = await createIssue(deps, inTask, f.org.id, { title: "Da tarefa", projectId: project.id });
    expect(step.workChannelId).toBe(site.id);
  });
});
