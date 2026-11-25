import { afterEach, expect, test } from "bun:test";
import {
  addChannelMember,
  countUnreadThreads,
  createChannel,
  createIssueProject,
  listThreads,
  openDm,
  postPersonMessage,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/*
 * Everything in the sidebar follows the selected project (ADR 0171, addendum 2026-11-28): Threads lists one project's,
 * those of its channels (its category's and its main one). DMs are no project's, and the filter only narrows what each
 * person reads: a private channel of the project stays out for whoever isn't in it.
 */

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

test("Threads by project: its category's channels and its main one; not DMs nor other channels; no widening", async () => {
  f = await setup();
  const deps = { db: f.db, pubsub: f.pubsub };
  const post = (userId: string, channelId: string, body: string, threadId?: string) =>
    postPersonMessage(deps, userId, f.org.id, channelId, { body, threadId });
  const thread = async (userId: string, channelId: string, body: string) => {
    const root = await post(userId, channelId, body);
    await post(userId, channelId, "re", root.id);
    return root;
  };
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });

  const clinica = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica" });
  const outro = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Outro" });
  // #site is in its category, #general its main channel (outside the category), #core private in its category.
  const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site", categoryId: clinica.categoryId });
  await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { userId: bia.id });
  const core = await createChannel(f.db, f.owner.id, f.org.id, {
    name: "core",
    visibility: "private",
    categoryId: clinica.categoryId,
  });
  await updateIssueProject(deps, f.owner.id, f.org.id, clinica.id, { workChannelId: f.general.id });
  const other = await createChannel(f.db, f.owner.id, f.org.id, { name: "other", categoryId: outro.categoryId });

  const inSite = await thread(f.owner.id, site.id, "no site");
  const inGeneral = await thread(f.owner.id, f.general.id, "no geral");
  const inCore = await thread(f.owner.id, core.id, "segredo");
  const inOther = await thread(f.owner.id, other.id, "outro projeto");
  const dm = await openDm(f.db, f.owner.id, f.org.id, { userId: bia.id });
  const inDm = await thread(f.owner.id, dm.id, "só nós");

  const listed = async (userId: string, projectId?: string) =>
    ids((await listThreads(f.db, userId, { orgId: f.org.id, ...(projectId ? { projectId } : {}) })).threads);

  // Whole workspace: everything I read, DMs too.
  expect(await listed(f.owner.id)).toEqual(ids([inSite, inGeneral, inCore, inOther, inDm]));
  // The project: its channels', no DM, no other project's.
  expect(await listed(f.owner.id, clinica.id)).toEqual(ids([inSite, inGeneral, inCore]));
  expect(await listed(f.owner.id, outro.id)).toEqual(ids([inOther]));
  // Bia isn't in #core: the project never shows her its threads.
  expect(await listed(bia.id, clinica.id)).toEqual(ids([inSite, inGeneral]));
  // An unknown project finds nothing.
  expect(await listed(f.owner.id, crypto.randomUUID())).toEqual([]);
});

test("the sidebar's Threads mark by project (addendum 2026-11-29): its channels' unread threads only, no DM's", async () => {
  f = await setup();
  const deps = { db: f.db, pubsub: f.pubsub };
  const post = (userId: string, channelId: string, body: string, threadId?: string) =>
    postPersonMessage(deps, userId, f.org.id, channelId, { body, threadId });
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
  const clinica = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica" });
  const outro = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Outro" });
  const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site", categoryId: clinica.categoryId });
  await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { userId: bia.id });
  await updateIssueProject(deps, f.owner.id, f.org.id, clinica.id, { workChannelId: f.general.id });
  const dm = await openDm(f.db, f.owner.id, f.org.id, { userId: bia.id });
  // Bia starts a thread in #site, one in #general and one in her DM with Ana; Ana replies to each.
  for (const channelId of [site.id, f.general.id, dm.id]) {
    const root = await post(bia.id, channelId, "pergunta");
    await Bun.sleep(2);
    await post(f.owner.id, channelId, "resposta", root.id);
  }
  expect(await countUnreadThreads(f.db, bia.id, f.org.id)).toBe(3);
  expect(await countUnreadThreads(f.db, bia.id, f.org.id, clinica.id)).toBe(2);
  expect(await countUnreadThreads(f.db, bia.id, f.org.id, outro.id)).toBe(0);
  expect(await countUnreadThreads(f.db, bia.id, f.org.id, crypto.randomUUID())).toBe(0);
});
