import { afterEach, describe, expect, test } from "bun:test";
import { orgTopic } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  addToProjectTeam,
  createChannel,
  createIssueProject,
  listIssueProjects,
  listProjectTeams,
  projectByName,
  removeFromProjectTeam,
  renameChannelCategory,
  useTeamTemplate,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/* A project's team is who is in its channels (ADR 0171, addendum 2026-11-26). */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error & { code?: string },
  );
const deps = () => ({ db: f.db, pubsub: f.pubsub });
const membersOf = async (channelId: string) => {
  const rows = await f.db
    .select({ userId: schema.channelMembers.userId, agentId: schema.channelMembers.agentId })
    .from(schema.channelMembers)
    .where(eq(schema.channelMembers.channelId, channelId));
  return {
    people: rows.flatMap((r) => (r.userId ? [r.userId] : [])).sort(),
    agents: rows.flatMap((r) => (r.agentId ? [r.agentId] : [])),
  };
};
const projectNamed = async (name: string) =>
  (await listIssueProjects(f.db, f.owner.id, f.org.id)).projects.find((p) => p.name === name);

describe("a project's team", () => {
  test("lists the project's channels each reader sees, and who is in the ones they read", async () => {
    f = await setup();
    const project = await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Obra" });
    const categoryId = project.categoryId as string;
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site", categoryId });
    const secret = await createChannel(f.db, f.owner.id, f.org.id, {
      name: "contratos",
      visibility: "private",
      categoryId,
    });
    await addChannelMember(f.db, f.owner.id, f.org.id, secret.id, { agentId: f.agent.id });
    // Outside the project: not in its team.
    await createChannel(f.db, f.owner.id, f.org.id, { name: "solto" });

    const mine = (await listProjectTeams(f.db, f.owner.id, f.org.id)).find((t) => t.projectId === project.id);
    expect(mine?.channels.map((c) => c.channelId).sort()).toEqual([secret.id, site.id].sort());
    expect(mine?.channels.find((c) => c.channelId === secret.id)?.agents).toEqual([f.agent.id]);

    // Bia sees the public channel (its count, not who is in it: she hasn't joined) and never the private one.
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const hers = await listProjectTeams(f.db, bia.id, f.org.id, project.id);
    expect(hers).toHaveLength(1);
    expect(hers[0]?.channels).toEqual([{ channelId: site.id, count: 1, reads: false, people: [], agents: [] }]);
  });

  test("Adicionar à equipe puts a person in every channel the actor sees; a channel that refuses is reported", async () => {
    f = await setup();
    const project = await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Obra" });
    const categoryId = project.categoryId as string;
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site", categoryId });
    const secret = await createChannel(f.db, f.owner.id, f.org.id, {
      name: "contratos",
      visibility: "private",
      categoryId,
    });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const caio = await addMember(f.db, f.org.id, "member", "Caio");

    const added = await addToProjectTeam(deps(), f.owner.id, f.org.id, project.id, { userId: bia.id });
    expect(added).toEqual({ changed: expect.arrayContaining([site.id, secret.id]), failed: [] });
    expect((await membersOf(secret.id)).people).toContain(bia.id);
    // Already in all of them: nothing to do.
    expect(await addToProjectTeam(deps(), f.owner.id, f.org.id, project.id, { userId: bia.id })).toEqual({
      changed: [],
      failed: [],
    });

    // Bia manages neither channel: each refuses, by name, and nothing changes. The private one Caio can't see is not
    // even named to him.
    const refused = await addToProjectTeam(deps(), bia.id, f.org.id, project.id, { userId: caio.id });
    expect(refused.changed).toEqual([]);
    expect(refused.failed.map((x) => [x.name, x.code]).sort()).toEqual([
      ["contratos", "channel.members_forbidden"],
      ["site", "channel.members_forbidden"],
    ]);
    const blind = await addToProjectTeam(deps(), caio.id, f.org.id, project.id, { userId: caio.id });
    expect(blind.failed.map((x) => x.name)).toEqual(["site"]);

    // A project with no channels says so.
    const empty = await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Vazio", category: false });
    expect((await failure(addToProjectTeam(deps(), f.owner.id, f.org.id, empty.id, { userId: bia.id })))?.code).toBe(
      "issue_project.no_channels",
    );
  });

  test("Remover da equipe takes them out of every channel; a person stays in #general", async () => {
    f = await setup();
    const project = await createIssueProject(deps(), f.owner.id, f.org.id, {
      name: "Obra",
      workChannelId: f.general.id,
    });
    const site = await createChannel(f.db, f.owner.id, f.org.id, {
      name: "site",
      categoryId: project.categoryId,
    });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await addToProjectTeam(deps(), f.owner.id, f.org.id, project.id, { userId: bia.id });
    await addToProjectTeam(deps(), f.owner.id, f.org.id, project.id, { agentId: f.agent.id });
    expect((await membersOf(site.id)).agents).toEqual([f.agent.id]);

    const gone = await removeFromProjectTeam(deps(), f.owner.id, f.org.id, project.id, { userId: bia.id });
    expect(gone.changed).toEqual([site.id]);
    expect(gone.failed.map((x) => [x.name, x.code])).toEqual([["general", "channel.general_stays"]]);
    expect((await membersOf(site.id)).people).not.toContain(bia.id);
    expect((await membersOf(f.general.id)).people).toContain(bia.id);

    const agent = await removeFromProjectTeam(deps(), f.owner.id, f.org.id, project.id, { agentId: f.agent.id });
    expect(agent.changed.sort()).toEqual([f.general.id, site.id].sort());
    expect((await membersOf(site.id)).agents).toEqual([]);
  });

  test("a new public channel in the project starts with its team; a private one, with its creator alone", async () => {
    f = await setup();
    const project = await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Obra" });
    const categoryId = project.categoryId as string;
    const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site", categoryId });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const caio = await addMember(f.db, f.org.id, "member", "Caio");
    await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { userId: bia.id });
    await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { agentId: f.agent.id });
    // Caio is only in a private channel of the project that Bia isn't in: she doesn't copy him.
    const secret = await createChannel(f.db, f.owner.id, f.org.id, {
      name: "contratos",
      visibility: "private",
      categoryId,
    });
    await addChannelMember(f.db, f.owner.id, f.org.id, secret.id, { userId: caio.id });

    // Bia's channel: the people of the channels she reads, not the owner's agent (only its owner or an admin places
    // it), and not Caio.
    const hers = await createChannel(f.db, bia.id, f.org.id, { name: "agenda", categoryId });
    expect(await membersOf(hers.id)).toEqual({ people: [f.owner.id, bia.id].sort(), agents: [] });

    // The owner reads them all (an administrator): everyone, and the agent answering on its own.
    const obra = await createChannel(f.db, f.owner.id, f.org.id, { name: "obra", categoryId });
    expect((await membersOf(obra.id)).people).toEqual([f.owner.id, bia.id, caio.id].sort());
    const [seat] = await f.db
      .select({ autoReply: schema.channelMembers.autoReply })
      .from(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, obra.id), eq(schema.channelMembers.agentId, f.agent.id)));
    expect(seat?.autoReply).toBe(true);

    const closed = await createChannel(f.db, f.owner.id, f.org.id, {
      name: "diretoria",
      visibility: "private",
      categoryId,
    });
    expect(await membersOf(closed.id)).toEqual({ people: [f.owner.id], agents: [] });
    // Outside a project's category nothing is added.
    const loose = await createChannel(f.db, f.owner.id, f.org.id, { name: "solto" });
    expect(await membersOf(loose.id)).toEqual({ people: [f.owner.id], agents: [] });
  });
});

describe("a project's category and its name", () => {
  test("renaming the category from the sidebar renames its project; a name another project has is refused", async () => {
    f = await setup();
    const project = await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Obra" });
    await createIssueProject(deps(), f.owner.id, f.org.id, { name: "Vendas", category: false });
    const seen: unknown[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (e) => seen.push(e));
    await renameChannelCategory(f.db, f.owner.id, f.org.id, project.categoryId as string, { name: "Obra Sul" }, deps());
    expect(await projectNamed("Obra Sul")).toBeDefined();
    expect(seen.some((e) => (e as { event?: { type?: string } }).event?.type === "issue.projects")).toBe(true);

    const taken = await failure(
      renameChannelCategory(f.db, f.owner.id, f.org.id, project.categoryId as string, { name: "vendas" }, deps()),
    );
    expect(taken?.code).toBe("issue_project.name_taken");
    expect(await projectNamed("Obra Sul")).toBeDefined();
  });

  test("an agent's new project gets its category when the person behind the run manages channels", async () => {
    f = await setup();
    const made = await projectByName(deps(), f.org.id, "Clínica", "new", f.owner.id);
    expect(made.categoryId).not.toBeNull();
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const hers = await projectByName(deps(), f.org.id, "Obra", "new", bia.id);
    expect(hers.categoryId).toBeNull();
    const nobody = await projectByName(deps(), f.org.id, "Loja", "new");
    expect(nobody.categoryId).toBeNull();
  });
});

describe("the onboarding's first project (ADR 0162, addendum 2026-11-26)", () => {
  test("a template team starts the workspace's first project: #general its main channel, the team's channels in it", async () => {
    f = await setup({ rightHand: true });
    await useTeamTemplate(deps(), f.owner.id, f.org.id, "store", "pt-BR");
    const { projects } = await listIssueProjects(f.db, f.owner.id, f.org.id);
    expect(projects).toHaveLength(1);
    const [first] = projects;
    expect(first?.name).toBe(f.org.name);
    expect(first?.workChannelId).toBe(f.general.id);
    const inside = await f.db
      .select({ name: schema.channels.name })
      .from(schema.channels)
      .where(eq(schema.channels.categoryId, first?.categoryId as string));
    expect(inside.map((c) => c.name)).toContain("general");
    expect(inside.length).toBeGreaterThan(1);
    // Its team: the template's agents and the person.
    const team = (await listProjectTeams(f.db, f.owner.id, f.org.id, first?.id))[0];
    const agents = new Set(team?.channels.flatMap((c) => c.agents));
    const made = await f.db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.handle, "iara")));
    expect(agents.has(made[0]?.id as string)).toBe(true);
    expect(team?.channels.flatMap((c) => c.people)).toContain(f.owner.id);

    // A second template team adds no project.
    await useTeamTemplate(deps(), f.owner.id, f.org.id, "support", "pt-BR");
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects).toHaveLength(1);
  });
});
