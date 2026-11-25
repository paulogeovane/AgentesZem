import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import {
  askAgentToImplement,
  boardColumns,
  commentIssue,
  createChannel,
  createIssue,
  createIssueProject,
  drainOutbox,
  getIssue,
  joinChannel,
  listIssueActivity,
  listIssueProjects,
  openPersonAgentDm,
  updateIssue,
  updateIssueProject,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });
const rejection = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as ValidationError,
  );

/** A project, with a new public channel #entregas as its work channel unless `channel: false`, and a task of it. */
async function projectTask(options: { channel?: boolean; agent?: boolean } = {}) {
  const deps = { db: f.db, pubsub: f.pubsub };
  const entregas = await createChannel(f.db, f.owner.id, f.org.id, { name: "entregas" });
  const project = await createIssueProject(deps, f.owner.id, f.org.id, {
    name: "Clínica",
    ...(options.channel === false ? {} : { workChannelId: entregas.id }),
  });
  const issue = await createIssue(deps, person(f.owner.id), f.org.id, {
    title: "Agenda online",
    description: "Marcar consultas pelo site.",
    projectId: project.id,
    ...(options.agent === false ? {} : { assignees: [{ type: "agent" as const, id: f.agent.id }] }),
  });
  return { deps, entregas, project, issue };
}

const runs = () => f.db.select().from(schema.agentRuns);
const messagesIn = async (channelId: string) =>
  (await f.db.select().from(schema.messages)).filter((m) => m.channelId === channelId);
const events = async (issueId: string) =>
  (await listIssueActivity(f.db, person(f.owner.id), f.org.id, issueId)).map((a) => a.event);

describe("a task moved into a stage in progress starts its agent in the task's conversation", () => {
  test("a person's drag starts it there, as Pedir ao does", async () => {
    f = await setup();
    const { deps, entregas, issue } = await projectTask();
    const column = (await boardColumns(f.db, f.org.id)).find((c) => c.stage === "in_progress");
    if (!column) throw new Error("no column in progress");
    const moved = await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { columnId: column.id });
    expect(moved.work).toMatchObject({ agentId: f.agent.id, state: "running" });
    const at = (await getIssue(f.db, person(f.owner.id), f.org.id, { id: issue.id })).conversation;
    if (!at) throw new Error("no conversation");
    const [run] = await runs();
    expect(run).toMatchObject({ channelId: at.channelId, threadRootId: at.rootId, issueId: issue.id });
    const start = (await messagesIn(at.channelId)).find((m) => m.meta.issueWorkStart);
    expect(start).toMatchObject({ threadId: at.rootId, authorUserId: f.owner.id, body: "Please implement issue #1." });
    // Nothing in the project's channel or a DM: that channel is for delivery reports.
    expect(await messagesIn(entregas.id)).toEqual([]);
    expect(await messagesIn((await openPersonAgentDm(f.db, f.org.id, f.owner.id, f.agent.id)).id)).toEqual([]);
  });

  test("no start for an agent's move, the system's, a move inside the stage, or while the agent works on it", async () => {
    f = await setup();
    const { deps, issue } = await projectTask({ channel: false });
    const agentActor = { type: "agent" as const, agentId: f.agent.id, channelId: f.general.id };
    await updateIssue(deps, agentActor, f.org.id, issue.id, { status: "in_progress" });
    expect(await runs()).toEqual([]);
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "todo" });

    // Pedir ao Dev: one run; the status following it (automatic) starts no second.
    await askAgentToImplement(deps, f.owner.id, f.org.id, issue.id, f.agent.id);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id: issue.id })).status).toBe("in_progress");
    expect(await runs()).toHaveLength(1);
    const column = (await boardColumns(f.db, f.org.id)).find((c) => c.stage === "in_progress");
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { columnId: column?.id ?? "" });
    expect(await runs()).toHaveLength(1);
    // Out and in again while its run lives: it works on it already.
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "todo" });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "in_progress" });
    expect(await runs()).toHaveLength(1);
    // Its run over, the same move starts it again.
    await f.db.update(schema.agentRuns).set({ status: "done" });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "todo" });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "in_progress" });
    expect(await runs()).toHaveLength(2);
  });

  test("a mover who can't talk to the agent just moves it", async () => {
    f = await setup();
    const { deps, issue } = await projectTask({ channel: false });
    await f.db
      .update(schema.agents)
      .set({ audienceMode: "owner", ownerUserId: f.owner.id })
      .where(eq(schema.agents.id, f.agent.id));
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const moved = await updateIssue(deps, person(bia.id), f.org.id, issue.id, { status: "in_progress" });
    expect(moved.status).toBe("in_progress");
    expect(await runs()).toEqual([]);
  });
});

describe("a task done for the first time: its agent's delivery report in the project's channel", () => {
  test("a new topic written by the agent, its report in the thread from the task and its conversation; only once", async () => {
    let system = "";
    f = await setup({
      reply: (req: ModelRequest) => {
        system = JSON.stringify(req.system);
        return { chunks: ["Feito: agenda online no site. PR #12. Teste marcando uma consulta."] };
      },
    });
    const { deps, entregas, issue } = await projectTask();
    await commentIssue(deps, person(f.owner.id), f.org.id, issue.id, "Ficou faltando o lembrete por e-mail.");
    await drainOutbox(f.db, f.handlers);
    const before = (await runs()).length;

    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "done" });
    const [root, ...rest] = await messagesIn(entregas.id);
    expect(rest).toEqual([]);
    expect(root).toMatchObject({ threadId: null, authorType: "agent", authorAgentId: f.agent.id });
    expect(root?.body).toBe("Task #1 is done.");
    expect(root?.meta).toMatchObject({
      issueCompletion: { issueId: issue.id, number: 1, agentId: f.agent.id },
      bodyCode: "issue_completed",
    });
    // The agent joined #entregas, answering there only when called.
    const [member] = await f.db
      .select()
      .from(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, entregas.id), eq(schema.channelMembers.agentId, f.agent.id)));
    expect(member?.autoReply).toBe(false);
    const report = (await runs()).slice(before);
    expect(report).toMatchObject([{ channelId: entregas.id, threadRootId: root?.id, replyInThread: true }]);
    expect(await events(issue.id)).toContain("completion_reported");

    await drainOutbox(f.db, f.handlers);
    expect(system).toContain("# Your task: report task #1 done");
    expect(system).toContain("Marcar consultas pelo site.");
    expect(system).toContain("Ficou faltando o lembrete por e-mail.");
    const replies = (await messagesIn(entregas.id)).filter((m) => m.id !== root?.id);
    expect(replies.map((m) => [m.authorAgentId, m.threadId])).toEqual([[f.agent.id, root?.id ?? null]]);

    // Reopened and done again: no second report.
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "in_review" });
    await f.db.update(schema.agentRuns).set({ status: "done" });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "done" });
    expect((await messagesIn(entregas.id)).filter((m) => m.threadId === null)).toHaveLength(1);
    expect((await events(issue.id)).filter((e) => e === "completion_reported")).toHaveLength(1);
  });

  test("by an agent too", async () => {
    f = await setup();
    const { deps, entregas, issue } = await projectTask();
    const agentActor = { type: "agent" as const, agentId: f.agent.id, channelId: f.general.id };
    const done = await updateIssue(deps, agentActor, f.org.id, issue.id, { status: "done" });
    expect(done.status).toBe("done");
    expect((await messagesIn(entregas.id)).map((m) => m.meta.bodyCode)).toEqual(["issue_completed"]);
  });

  test("nothing without a channel on its project, without an agent on the task, or for a task limited to some people", async () => {
    f = await setup();
    const noChannel = await projectTask({ channel: false });
    await updateIssue(noChannel.deps, person(f.owner.id), f.org.id, noChannel.issue.id, { status: "done" });
    expect(await f.db.select().from(schema.messages)).toEqual([]);
    expect(await events(noChannel.issue.id)).not.toContain("completion_reported");

    const deps = noChannel.deps;
    const entregas = await createChannel(f.db, f.owner.id, f.org.id, { name: "obra" });
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Obra", workChannelId: entregas.id });
    const nobody = await createIssue(deps, person(f.owner.id), f.org.id, {
      title: "Sem agente",
      projectId: project.id,
    });
    await updateIssue(deps, person(f.owner.id), f.org.id, nobody.id, { status: "done" });
    const limited = await createIssue(deps, person(f.owner.id), f.org.id, {
      title: "Salários",
      projectId: project.id,
      assignees: [{ type: "agent", id: f.agent.id }],
      audience: { mode: "people", userIds: [f.owner.id] },
    });
    await updateIssue(deps, person(f.owner.id), f.org.id, limited.id, { status: "done" });
    expect(await messagesIn(entregas.id)).toEqual([]);
  });

  test("an agent nobody here may place in the channel: the history says it was skipped, once, and the task is done", async () => {
    f = await setup();
    const { deps, entregas, issue } = await projectTask();
    await f.db.update(schema.agents).set({ ownerUserId: null }).where(eq(schema.agents.id, f.agent.id));
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await joinChannel(f.db, bia.id, f.org.id, entregas.id);
    const done = await updateIssue(deps, person(bia.id), f.org.id, issue.id, { status: "done" });
    expect(done.status).toBe("done");
    expect(await messagesIn(entregas.id)).toEqual([]);
    await updateIssue(deps, person(bia.id), f.org.id, issue.id, { status: "in_review" });
    await updateIssue(deps, person(bia.id), f.org.id, issue.id, { status: "done" });
    expect((await events(issue.id)).filter((e) => e === "completion_report_skipped")).toHaveLength(1);
  });
});

describe("a task's own channel takes the report (ADR 0171, addendum 2026-11-25)", () => {
  test("the task's channel over its project's main one; a task with no project gets none, even with a channel", async () => {
    f = await setup();
    const { deps, entregas, issue } = await projectTask();
    const obra = await createChannel(f.db, f.owner.id, f.org.id, { name: "obra" });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { workChannelId: obra.id });
    await updateIssue(deps, person(f.owner.id), f.org.id, issue.id, { status: "done" });
    expect(await messagesIn(entregas.id)).toEqual([]);
    expect((await messagesIn(obra.id)).map((m) => m.meta.bodyCode)).toEqual(["issue_completed"]);

    // Made by an agent in #obra, with no project: it has #obra, and no report (agents' own tasks stay quiet).
    const agentActor = { type: "agent" as const, agentId: f.agent.id, channelId: obra.id };
    const loose = await createIssue(deps, agentActor, f.org.id, {
      title: "Sem projeto",
      assignees: [{ type: "agent", id: f.agent.id }],
    });
    expect(loose.workChannelId).toBe(obra.id);
    await updateIssue(deps, person(f.owner.id), f.org.id, loose.id, { status: "done" });
    expect((await messagesIn(obra.id)).filter((m) => m.meta.bodyCode === "issue_completed")).toHaveLength(1);
  });
});

describe("a project's work channel", () => {
  test("a channel of the workspace the person is in; never a DM, nor a private channel they aren't in; null clears it", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await joinChannel(f.db, bia.id, f.org.id, f.general.id);
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secreto", visibility: "private" });
    const dm = await openPersonAgentDm(f.db, f.org.id, bia.id, f.agent.id);
    for (const workChannelId of [secret.id, dm.id, crypto.randomUUID(), "not-an-id"]) {
      const error = await rejection(
        createIssueProject(deps, bia.id, f.org.id, { name: `P ${workChannelId}`, workChannelId }),
      );
      expect(error).toBeInstanceOf(ValidationError);
      expect(error?.code).toBe("issue_project.work_channel");
    }
    const project = await createIssueProject(deps, bia.id, f.org.id, { name: "Clínica", workChannelId: f.general.id });
    expect(project.workChannelId).toBe(f.general.id);
    const error = await rejection(updateIssueProject(deps, bia.id, f.org.id, project.id, { workChannelId: secret.id }));
    expect(error?.code).toBe("issue_project.work_channel");
    await updateIssueProject(deps, f.owner.id, f.org.id, project.id, { workChannelId: secret.id });
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects[0]?.workChannelId).toBe(secret.id);
    await updateIssueProject(deps, bia.id, f.org.id, project.id, { workChannelId: null });
    expect((await listIssueProjects(f.db, f.owner.id, f.org.id)).projects[0]?.workChannelId).toBeNull();
  });
});
