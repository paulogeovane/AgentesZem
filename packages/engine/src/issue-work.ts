import { and, desc, type Executor, eq, inArray, isNull, schema } from "@agenteschat/db";

const { issues, artifacts, messages, users, agents, confidentialThreads } = schema;

/**
 * "Ask Ada to implement" works in the task's own conversation (ADR 0145). Work asked before that lives in the
 * requester's DM with the agent, as a thread whose root is a compact card (`meta.issueWork`). The agent's
 * instructions never show in the chat: they are built from the issue at run time (`issueWorkBrief`). Where the
 * issue came from a channel message, that conversation gets one discreet line (`meta.issueTaken`).
 */
export interface IssueWorkMeta {
  issueId: string;
  number: number;
  title: string;
  agentId: string;
}

/** `meta.issueWork` (the root card of an issue's work thread) or `meta.issueTaken` (the line where it came from). */
export function issueWorkOf(
  meta: Record<string, unknown> | null | undefined,
  key: "issueWork" | "issueTaken" = "issueWork",
) {
  const v = meta?.[key] as Partial<IssueWorkMeta> | undefined;
  if (!v || typeof v !== "object") return null;
  if (typeof v.issueId !== "string" || typeof v.number !== "number" || typeof v.title !== "string") return null;
  return {
    issueId: v.issueId,
    number: v.number,
    title: v.title,
    agentId: typeof v.agentId === "string" ? v.agentId : "",
  };
}

/**
 * The task block of a run in a task's conversation (ADR 0145), or in an older work thread of a DM, read from the
 * issue now (description, criteria and their state, PRs, files), so each turn sees what the team changed since
 * the last one. The conversation itself is the thread the run reads. `asked`: the agent was asked to implement it
 * (an assignee working on it); else it was called into the task's conversation.
 */
export async function issueWorkBrief(
  db: Executor,
  orgId: string,
  issueId: string,
  /** `personal`: a personal workspace's words (ADR 0159). */
  options: { asked?: boolean; inConversation?: boolean; personal?: boolean } = {},
): Promise<string | null> {
  const asked = options.asked ?? true;
  const [issue] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, issueId), eq(issues.orgId, orgId)));
  if (!issue) return null;
  // Files attached when it was created, on comments or linked later: the agent opens them with `read_artifact`.
  const files = issue.artifactIds.length
    ? await db
        .select({ id: artifacts.id, title: artifacts.title })
        .from(artifacts)
        .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, issue.artifactIds), isNull(artifacts.deletedAt)))
    : [];
  const criteria = issue.criteria.map((c, i) => `${i + 1}. [${c.done ? "x" : " "}] ${c.text}`).join("\n");
  const prs = issue.pullRequests.map((p) => `- #${p.number} ${p.url}`).join("\n");
  const here = options.inConversation ?? true;
  return [
    asked ? `# Your task: issue #${issue.number}` : `# This conversation: task #${issue.number}`,
    asked
      ? `You were asked to implement issue #${issue.number} "${issue.title}" (status: ${issue.status}).`
      : `This is the conversation of task #${issue.number} "${issue.title}" (status: ${issue.status}). Someone called you into it: answer what they ask about the task.`,
    issue.description.trim() ? `## Description\n${issue.description.trim()}` : "",
    criteria ? `## Acceptance criteria\n${criteria}` : "",
    prs ? `## Pull requests linked\n${prs}` : "",
    files.length
      ? `## Files attached to the issue\n${files.map((f) => `- ${f.title} (artifact ${f.id})`).join("\n")}\nOpen each with \`read_artifact\` before you work on it: pictures and PDFs are shown to you, documents, sheets and audio come as text.`
      : "",
    [
      "## How to work on it",
      here
        ? "- This is the task's own conversation: everyone who sees the task reads it and writes here, and your replies land here. Say when you start, at each real step and when you finish, in your replies."
        : `- This conversation is private between you and the person who asked. ${options.personal ? "Everyone else who sees the task follows" : "The rest of the team follows"} the task's own conversation: post progress there with \`comment_issue\` when you start, at each real step and when you finish.`,
      asked
        ? `- Refer to the issue as #${issue.number} in your tools. Check each criterion you meet with \`update_issue\` (\`done_criteria\`), and link the pull request with \`update_issue\`. The issue's status follows your work on its own: don't set it yourself.`
        : `- Refer to the task as #${issue.number} in your tools. Change it only when someone asks you to.`,
      "- Merge, deploy and rollback follow your approvals here as anywhere else.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** `meta.issueCompletion`: the root of a task's completion report in its project's channel (`reportCompletion`). */
export function issueCompletionOf(meta: Record<string, unknown> | null | undefined) {
  const v = meta?.issueCompletion as Partial<IssueWorkMeta> | undefined;
  if (!v || typeof v !== "object" || typeof v.issueId !== "string" || typeof v.agentId !== "string") return null;
  return { issueId: v.issueId, agentId: v.agentId };
}

/** How much of the task's conversation the report's run reads: its latest messages, each cut. */
const COMPLETION_MESSAGES = 40;
const COMPLETION_MESSAGE_CHARS = 1_500;

/**
 * The block of the run that writes a done task's completion report in its project's channel (ADR 0171, addendum
 * 2026-11-24): the task now (description, criteria, PRs, files) and the latest of its conversation, where the work was
 * done and talked about, and what the report says. Nothing of a confidential conversation (ADR 0190).
 */
export async function issueCompletionBrief(db: Executor, orgId: string, issueId: string): Promise<string | null> {
  const [issue] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, issueId), eq(issues.orgId, orgId)));
  if (!issue) return null;
  const files = issue.artifactIds.length
    ? await db
        .select({ id: artifacts.id, title: artifacts.title })
        .from(artifacts)
        .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, issue.artifactIds), isNull(artifacts.deletedAt)))
    : [];
  const criteria = issue.criteria.map((c, i) => `${i + 1}. [${c.done ? "x" : " "}] ${c.text}`).join("\n");
  const prs = issue.pullRequests.map((p) => `- #${p.number} ${p.url}`).join("\n");
  const sealed =
    issue.conversationRootId &&
    (
      await db
        .select({ id: confidentialThreads.rootMessageId })
        .from(confidentialThreads)
        .where(
          and(eq(confidentialThreads.orgId, orgId), eq(confidentialThreads.rootMessageId, issue.conversationRootId)),
        )
    ).length > 0;
  const talk =
    issue.conversationChannelId && issue.conversationRootId && !sealed
      ? await db
          .select({
            body: messages.body,
            meta: messages.meta,
            type: messages.authorType,
            person: users.name,
            agent: agents.name,
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.authorUserId))
          .leftJoin(agents, eq(agents.id, messages.authorAgentId))
          .where(
            and(
              eq(messages.orgId, orgId),
              eq(messages.channelId, issue.conversationChannelId),
              eq(messages.threadId, issue.conversationRootId),
              isNull(messages.deletedAt),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(COMPLETION_MESSAGES)
      : [];
  const lines = talk
    .filter((m) => m.meta?.confidential !== true && m.body.trim())
    .reverse()
    .map((m) => {
      const who = (m.type === "agent" ? m.agent : m.person) ?? m.type;
      const body = m.body.trim();
      return `[${who}]: ${body.length > COMPLETION_MESSAGE_CHARS ? `${body.slice(0, COMPLETION_MESSAGE_CHARS)}…` : body}`;
    });
  return [
    `# Your task: report task #${issue.number} done`,
    `Task #${issue.number} "${issue.title}" was just marked done. This thread, in its project's channel, is its delivery report: everyone in the channel reads it.`,
    issue.description.trim() ? `## Description\n${issue.description.trim()}` : "",
    criteria ? `## Acceptance criteria\n${criteria}` : "",
    prs ? `## Pull requests linked\n${prs}` : "",
    files.length
      ? `## Files attached to the task\n${files.map((f) => `- ${f.title} (artifact ${f.id})`).join("\n")}`
      : "",
    lines.length
      ? `## The task's conversation (latest ${lines.length} messages, oldest first)\n${lines.join("\n")}`
      : "",
    [
      "## What to write",
      "- Reply here with the completion report, in a few short paragraphs: what was done, the files and pull requests it touched (with links), how to test it, and anything left pending or worth a follow-up.",
      "- Look things up with your tools when the above isn't enough (the pull request, the repository, the task with `list_issues`), and say only what you found.",
      `- Don't change task #${issue.number} or reopen it: this is a report, not more work.`,
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
