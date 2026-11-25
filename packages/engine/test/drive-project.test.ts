import { afterEach, describe, expect, test } from "bun:test";
import {
  type ArtifactActor,
  addChannelMember,
  createArtifact,
  createChannel,
  createFolder,
  createIssueProject,
  getArtifact,
  listArtifacts,
  listFolders,
  moveArtifacts,
  setDriveProject,
  updateFolder,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/*
 * A task project's Drive (ADR 0171, addendum 2026-11-28): top-level files and folders carry a project, what is inside a
 * folder follows it, and listing by project only narrows what each one sees.
 */

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const me = (): ArtifactActor => ({ type: "person", userId: f.owner.id });
const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as Error & { code?: string },
  );
const doc = (
  actor: ArtifactActor,
  title: string,
  place: { channelId?: string | null; folderId?: string | null; projectId?: string | null } = {},
) =>
  createArtifact(f.artifactDeps, actor, f.org.id, { title, ...place, content: { kind: "document", markdown: title } });
const titles = (list: { title: string }[]) => list.map((a) => a.title).sort();

/** A project whose main channel is #site, where `@dev` works. */
async function project(name = "Clínica") {
  const deps = { db: f.db, pubsub: f.pubsub };
  const site = await createChannel(f.db, f.owner.id, f.org.id, { name: "site" });
  const p = await createIssueProject(deps, f.owner.id, f.org.id, { name });
  await updateIssueProject(deps, f.owner.id, f.org.id, p.id, { workChannelId: site.id });
  await addChannelMember(f.db, f.owner.id, f.org.id, site.id, { agentId: f.agent.id });
  return { project: p, site };
}

describe("a project's Drive", () => {
  test("an agent's file goes in its conversation's project; a person's Drive file in the one asked for, else none", async () => {
    f = await setup();
    const { project: clinica, site } = await project();
    const agent: ArtifactActor = { type: "agent", agentId: f.agent.id, channelId: site.id };
    expect((await doc(agent, "Relatório")).projectId).toBe(clinica.id);
    // A person's file in the project's channel takes it too; in the Drive, only when asked.
    expect((await doc(me(), "Ata", { channelId: site.id })).projectId).toBe(clinica.id);
    expect((await doc(me(), "Solto")).projectId).toBeNull();
    expect((await doc(me(), "Do projeto", { projectId: clinica.id })).projectId).toBe(clinica.id);
    expect((await doc(me(), "Fora", { channelId: site.id, projectId: null })).projectId).toBeNull();
    // In #general (no project): none.
    expect((await doc({ ...agent, channelId: f.general.id }, "Geral")).projectId).toBeNull();
  });

  test("an archived or unknown project is refused", async () => {
    f = await setup();
    const { project: clinica } = await project();
    await updateIssueProject({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, clinica.id, { archived: true });
    expect((await failure(doc(me(), "X", { projectId: clinica.id })))?.code).toBe("drive.project_archived");
    expect((await failure(doc(me(), "Y", { projectId: crypto.randomUUID() })))?.code).toBe("drive.project_not_found");
  });

  test("what is in a folder follows it: made there, moved in, and the folder moved into another", async () => {
    f = await setup();
    const { project: clinica } = await project();
    const top = await createFolder(f.artifactDeps, me(), f.org.id, { name: "Clínica", projectId: clinica.id });
    expect(top.projectId).toBe(clinica.id);
    const sub = await createFolder(f.artifactDeps, me(), f.org.id, { name: "Atas", parentId: top.id });
    expect(sub.projectId).toBe(clinica.id);
    // Asked for none, but inside a project's folder: the folder's.
    expect((await doc(me(), "Dentro", { folderId: sub.id, projectId: null })).projectId).toBe(clinica.id);
    const loose = await doc(me(), "Solto");
    await moveArtifacts(f.artifactDeps, me(), f.org.id, [loose.id], sub.id);
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, loose.id)).projectId).toBe(clinica.id);
    // Out to the top level, it keeps its project.
    await moveArtifacts(f.artifactDeps, me(), f.org.id, [loose.id], null);
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, loose.id)).projectId).toBe(clinica.id);

    // A folder of none moved into the project's: it and what is in it take the project.
    const other = await createFolder(f.artifactDeps, me(), f.org.id, { name: "Outra" });
    const deep = await createFolder(f.artifactDeps, me(), f.org.id, { name: "Funda", parentId: other.id });
    const inDeep = await doc(me(), "Fundo", { folderId: deep.id });
    expect(inDeep.projectId).toBeNull();
    await updateFolder(f.artifactDeps, f.owner.id, f.org.id, other.id, { parentId: top.id });
    const folders = await listFolders(f.db, me(), f.org.id);
    expect(folders.find((x) => x.id === deep.id)?.projectId).toBe(clinica.id);
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, inDeep.id)).projectId).toBe(clinica.id);
  });

  test("setDriveProject files top-level items (a folder with what is in it) and refuses one inside a folder", async () => {
    f = await setup();
    const { project: clinica } = await project();
    const folder = await createFolder(f.artifactDeps, me(), f.org.id, { name: "Pasta" });
    const inside = await doc(me(), "Dentro", { folderId: folder.id });
    const file = await doc(me(), "Solto");
    const changed = await setDriveProject(
      f.artifactDeps,
      me(),
      f.org.id,
      { files: [file.id], folders: [folder.id] },
      clinica.id,
    );
    expect(changed).toEqual({ files: 1, folders: 1 });
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, inside.id)).projectId).toBe(clinica.id);
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, file.id)).projectId).toBe(clinica.id);
    const refused = await failure(setDriveProject(f.artifactDeps, me(), f.org.id, { files: [inside.id] }, null));
    expect(refused?.code).toBe("drive.project_in_folder");
    await setDriveProject(f.artifactDeps, me(), f.org.id, { folders: [folder.id] }, null);
    expect((await getArtifact(f.artifactDeps, me(), f.org.id, inside.id)).projectId).toBeNull();
  });

  test("listing by project only narrows: a private channel's file stays out for who isn't in it", async () => {
    f = await setup();
    const { project: clinica, site } = await project();
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secreto", visibility: "private" });
    await doc(me(), "Público", { channelId: site.id });
    await doc(me(), "Secreto", { channelId: secret.id, projectId: clinica.id });
    await doc(me(), "Nenhum");
    const member = await addMember(f.db, f.org.id, "member", "bia");
    const bia: ArtifactActor = { type: "person", userId: member.id };
    const list = (actor: ArtifactActor, projectId: string | null) =>
      listArtifacts(f.db, actor, f.org.id, { projectId }).then(titles);
    expect(await list(me(), clinica.id)).toEqual(["Público", "Secreto"]);
    expect(await list(bia, clinica.id)).toEqual(["Público"]);
    expect(await list(me(), null)).toEqual(["Nenhum"]);
  });
});
