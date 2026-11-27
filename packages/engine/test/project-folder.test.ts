import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION, type MachineRequest, type RunnerAccess } from "@zemagent/adapters";
import { eq, schema } from "@zemagent/db";
import {
  browseMachineFolders,
  createChannel,
  createIssueProject,
  listIssueProjects,
  MachineOfflineError,
  projectFolderCwd,
  setProjectFolder,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/*
 * A project's folder (addendum 2026-11-26): its computer's owner browses that computer's folders and picks one, which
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
