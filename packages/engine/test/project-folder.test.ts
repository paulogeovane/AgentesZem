import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION, type MachineRequest, type RunnerAccess } from "@zemagent/adapters";
import { eq, schema } from "@zemagent/db";
import {
  browseMachineFolders,
  createChannel,
  createIssueProject,
  listIssueProjects,
  MachineOfflineError,
  PROJECTS_LISTED,
  projectFolderCwd,
  projectsBlock,
  setProjectFolder,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/*
 * A project's folder (ADR 0171, addendum 2026-12-08): its computer's owner browses that computer's folders and picks one, which
 * the computer then allows for the agents working there; turns in the project's channels start in it.
 */

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error & { code?: string },
  );

/** A hub whose runner allows what it is asked to and lists two folders anywhere. */
function fakeHub(online = true) {
  const calls: MachineRequest[] = [];
  let access: RunnerAccess = { folders: [], tools: { claude: true, codex: false, commands: true } };
  return {
    calls,
    hub: {
      status: async () => ({ online }) as never,
      call: (async (_id: string, req: MachineRequest) => {
        calls.push(req);
        if (req.op === "folders.browse")
          return { path: req.path ?? "/home/u", parent: "/", home: "/home/u", dirs: ["app", "docs"], truncated: false };
        if (req.op === "access.allowFolder") {
          access = { ...access, folders: [...access.folders, { path: req.path, agents: req.agents }] };
          return { access, path: req.path };
        }
        throw new Error(`unexpected ${req.op}`);
      }) as never,
    },
  };
}

async function world() {
  f = await setup();
  const { machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, {
    name: "nasdev",
    protocol: MACHINE_PROTOCOL_VERSION,
  });
  await f.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, f.agent.id));
  const deps = { db: f.db, pubsub: f.pubsub };
  const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
  const other = await createChannel(f.db, f.owner.id, f.org.id, { name: "random" });
  const p = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Clínica" });
  await updateIssueProject(deps, f.owner.id, f.org.id, p.id, { workChannelId: site.id });
  return { machineId, project: p, site, other };
}

test("the owner browses and picks a folder: allowed for the computer's agents, and turns in the project start there", async () => {
  const { machineId, project, site, other } = await world();
  const { hub, calls } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  const listed = await browseMachineFolders(deps, f.owner.id, f.org.id, machineId, { path: "/srv/code" });
  expect(listed.dirs).toEqual(["app", "docs"]);
  const saved = await setProjectFolder(deps, f.owner.id, f.org.id, project.id, { machineId, path: "/srv/code/app" });
  expect(saved).toEqual({ machineId, path: "/srv/code/app" });
  expect(calls.at(-1)).toMatchObject({ op: "access.allowFolder", path: "/srv/code/app", agents: [f.agent.id] });
  const view = (await listIssueProjects(f.db, f.owner.id, f.org.id)).projects.find((p) => p.id === project.id);
  expect(view?.folder).toEqual({ machineId, path: "/srv/code/app" });
  const at = (channelId: string) =>
    projectFolderCwd(f.db, { orgId: f.org.id, channelId, agentId: f.agent.id, machineId });
  expect(await at(site.id)).toBe("/srv/code/app");
  // A channel of no project, and another computer, keep the agent's own folder.
  expect(await at(other.id)).toBeNull();
  expect(
    await projectFolderCwd(f.db, {
      orgId: f.org.id,
      channelId: site.id,
      agentId: f.agent.id,
      machineId: crypto.randomUUID(),
    }),
  ).toBeNull();
  // An agent the folder isn't allowed for keeps its own folder (the runner would refuse the turn).
  expect(
    await projectFolderCwd(f.db, { orgId: f.org.id, channelId: site.id, agentId: crypto.randomUUID(), machineId }),
  ).toBeNull();
  // Cleared: back to the agent's own folder.
  expect(await setProjectFolder(deps, f.owner.id, f.org.id, project.id, null)).toBeNull();
  expect(await at(site.id)).toBeNull();
});

test("an agent that came to the computer after the folder was picked is allowed it on its first turn in the project", async () => {
  const { machineId, project, site, other } = await world();
  const { hub, calls } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  await setProjectFolder(deps, f.owner.id, f.org.id, project.id, { machineId, path: "/srv/code/app" });
  const late = crypto.randomUUID();
  const turn = (channelId: string) =>
    projectFolderCwd(f.db, { orgId: f.org.id, channelId, agentId: late, machineId }, hub);
  // Elsewhere nothing is asked.
  expect(await turn(other.id)).toBeNull();
  expect(calls.filter((c) => c.op === "access.allowFolder")).toHaveLength(1);
  expect(await turn(site.id)).toBe("/srv/code/app");
  expect(calls.at(-1)).toMatchObject({
    op: "access.allowFolder",
    path: "/srv/code/app",
    agents: [late],
    by: f.owner.id,
  });
  // Kept: the stored access has it now.
  const [m] = await f.db
    .select({ access: schema.machines.access })
    .from(schema.machines)
    .where(eq(schema.machines.id, machineId));
  expect(m?.access?.folders.some((g) => g.agents.includes(late))).toBe(true);
});

test("only the person who connected the computer browses it or picks its folders; offline says so", async () => {
  const { machineId, project } = await world();
  const ana = await addMember(f.db, f.org.id, "member", "Ana");
  const { hub } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  expect((await failure(browseMachineFolders(deps, ana.id, f.org.id, machineId, {})))?.code).toBe("machine.not_owner");
  expect((await failure(setProjectFolder(deps, ana.id, f.org.id, project.id, { machineId, path: "/srv" })))?.code).toBe(
    "machine.not_owner",
  );
  const off = { db: f.db, pubsub: f.pubsub, hub: fakeHub(false).hub };
  expect(
    (await failure(browseMachineFolders(off, f.owner.id, f.org.id, machineId, {}))) instanceof MachineOfflineError,
  ).toBe(true);
});

test("a task's own conversation starts in its project's folder, and every turn says the projects and their folders", async () => {
  const { machineId, project, site, other } = await world();
  const { hub } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  await setProjectFolder(deps, f.owner.id, f.org.id, project.id, { machineId, path: "/srv/code/app" });
  const conversation = await createChannel(f.db, f.owner.id, f.org.id, { name: "task-1-abc" });
  await f.db.update(schema.channels).set({ kind: "task" }).where(eq(schema.channels.id, conversation.id));
  const [task] = await f.db
    .insert(schema.issues)
    .values({
      orgId: f.org.id,
      number: 1,
      title: "Rodapé",
      projectId: project.id,
      conversationChannelId: conversation.id,
      createdByType: "person",
      createdById: f.owner.id,
    } as never)
    .returning({ id: schema.issues.id });
  expect(task).toBeDefined();
  expect(
    await projectFolderCwd(f.db, { orgId: f.org.id, channelId: conversation.id, agentId: f.agent.id, machineId }),
  ).toBe("/srv/code/app");
  const here = await projectsBlock(f.db, f.org.id, site.id, machineId);
  expect(here).toContain('This conversation belongs to the project "Clínica"');
  expect(here).toContain("Your turns here start in its folder, `/srv/code/app` (on nasdev, your computer)");
  expect(here).toContain("Main channel: #site.");
  const elsewhere = await projectsBlock(f.db, f.org.id, other.id, crypto.randomUUID());
  expect(elsewhere).not.toContain("This conversation belongs");
  expect(elsewhere).toContain(
    "- Clínica: `/srv/code/app` on nasdev (not your computer: you can't open it); main channel #site",
  );
});

test("every channel of a project starts in its folder and names the project, not only its main channel", async () => {
  const { machineId, project } = await world();
  const { hub } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  await setProjectFolder(deps, f.owner.id, f.org.id, project.id, { machineId, path: "/srv/code/app" });
  const [row] = await f.db
    .select({ categoryId: schema.issueProjects.categoryId })
    .from(schema.issueProjects)
    .where(eq(schema.issueProjects.id, project.id));
  expect(row?.categoryId).toBeTruthy();
  const api = await createChannel(f.db, f.owner.id, f.org.id, {
    name: "site-api",
    categoryId: row?.categoryId ?? null,
  });
  expect(await projectFolderCwd(f.db, { orgId: f.org.id, channelId: api.id, agentId: f.agent.id, machineId })).toBe(
    "/srv/code/app",
  );
  const block = await projectsBlock(f.db, f.org.id, api.id, machineId);
  expect(block).toContain('This conversation belongs to the project "Clínica"');
  expect(block).toContain("Main channel: #site.");
  expect(block).toContain("#site-api");
});

test("the projects block stays small: a long list is cut at PROJECTS_LISTED and named by count", async () => {
  const { machineId, project } = await world();
  const { hub } = fakeHub();
  const deps = { db: f.db, pubsub: f.pubsub, hub };
  const path = "/PoolRaid/data/Desenvolvimento/Paulo Geovane/a-long-client-name/codigo";
  await setProjectFolder(deps, f.owner.id, f.org.id, project.id, { machineId, path });
  for (let i = 0; i < PROJECTS_LISTED + 5; i++) {
    const p = await createIssueProject(deps, f.owner.id, f.org.id, { name: `Cliente ${i}`, category: false });
    await f.db
      .update(schema.issueProjects)
      .set({ folderMachineId: machineId, folderPath: `${path}-${i}` })
      .where(eq(schema.issueProjects.id, p.id));
  }
  const block = (await projectsBlock(f.db, f.org.id, crypto.randomUUID(), machineId)) ?? "";
  expect(block).toContain("- and 6 more");
  // 3,200 characters here (about 800 tokens), paid on every turn only by a workspace with that many projects.
  expect(block.length).toBeLessThan(4_000);
});
