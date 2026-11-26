import { createRoute, z } from "@hono/zod-openapi";
import {
  addToProjectTeam,
  askAgentToImplement,
  commentIssue,
  createIssue,
  createIssueColumn,
  createIssueProject,
  deleteIssue,
  deleteIssueColumn,
  deleteIssueProject,
  getIssueDetail,
  type IssueDeps,
  issueFromMessage,
  listIssueActivity,
  listIssueColumns,
  listIssueProjects,
  listIssues,
  listProjectTeams,
  openTaskConversation,
  PROJECT_NAME_MAX,
  ROLE_COLORS,
  removeFromProjectTeam,
  setCriterion,
  setIssueAudience,
  updateIssue,
  updateIssueColumn,
  updateIssueProject,
} from "@zemagent/engine";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";
import { AudienceChoice, WorkView } from "./schemas";

const tags = ["Issues"];
const Actor = z.object({ type: z.enum(["person", "agent"]), id: z.string() });
/** Who has a task (ADR 0188): the whole list, in order. */
const Assignees = z.array(Actor).max(20);
const Status = z.enum(["todo", "in_progress", "in_review", "done", "canceled"]);
const Priority = z.enum(["low", "normal", "high"]);
const GithubUrl = z
  .string()
  .max(500)
  .nullable()
  .openapi({ description: "The GitHub issue or pull request this task is about (`null` removes it)." });
const DueDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();

const ProjectColor = z.enum(ROLE_COLORS);
const ProjectRef = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: z.string().openapi({ description: "One of the roles' colors." }),
    archived: z.boolean().openapi({ description: "Offered to no new task. Its tasks keep it." }),
  })
  .openapi("IssueProjectRef");
const WorkChannelId = z.uuid().nullable().openapi({
  description:
    "A channel of the workspace you read and may post in (never a DM or a task's or a file's conversation; `null` clears it). Refused: `issue_project.work_channel`.",
});
const ProjectChannels = {
  workChannelId: z.uuid().nullable().openapi({
    description:
      "Its main channel: a task done for the first time with no channel of its own gets its agent's completion report in a new topic here. None: no report.",
  }),
  categoryId: z.uuid().nullable().openapi({
    description: "Its section in the sidebar: the channel category it owns, renamed and deleted with it. None yet.",
  }),
  folder: z
    .object({ machineId: z.uuid(), path: z.string() })
    .nullable()
    .openapi({ description: "Its folder on a computer: turns in its channels start there. Set with `PUT …/folder`." }),
};
const ProjectSaved = ProjectRef.extend(ProjectChannels).openapi("IssueProjectSaved");
const Project = ProjectRef.extend({
  open: z.number().int().openapi({ description: "Open tasks in it that you see." }),
  ...ProjectChannels,
}).openapi("IssueProject");
const TaskChannelId = z.uuid().nullable().openapi({
  description:
    "The task's channel: its completion report goes there (else to its project's main channel). A channel of the workspace you read and may post in; `null` clears it. Left out on create: its project's main channel. Refused: `issue.work_channel`.",
});
const ProjectId = z
  .uuid()
  .nullable()
  .openapi({ description: "The task's one project (`null`: none). An archived project takes no new task." });
const ProjectParams = OrgParams.extend({ projectId: z.uuid() });
const ProjectTeam = z
  .object({
    projectId: z.uuid(),
    channels: z.array(
      z.object({
        channelId: z.uuid(),
        count: z.number().int().openapi({ description: "People and agents in it." }),
        reads: z.boolean().openapi({ description: "You read it: `people` and `agents` are its members." }),
        people: z.array(z.string()),
        agents: z.array(z.uuid()),
      }),
    ),
  })
  .openapi("ProjectTeam");
const TeamMemberBody = z
  .object({ userId: z.string().min(1).optional(), agentId: z.uuid().optional() })
  .refine((m) => (m.userId === undefined) !== (m.agentId === undefined), { message: "userId or agentId, one of them" })
  .openapi({ description: "A person (`userId`) or an agent (`agentId`)." });
const memberOf = (m: { userId?: string; agentId?: string }) =>
  m.userId !== undefined ? { userId: m.userId } : { agentId: m.agentId as string };
const TeamChange = z
  .object({
    changed: z.array(z.uuid()).openapi({ description: "The channels they were added to (or taken out of)." }),
    failed: z.array(
      z.object({ channelId: z.uuid(), name: z.string(), code: z.string().nullable(), message: z.string() }),
    ),
  })
  .openapi("ProjectTeamChange");

const ConversationRef = z.object({
  channelId: z.uuid().openapi({ description: "The conversation's own channel (kind `task`): the chat's routes." }),
  rootId: z.uuid().openapi({ description: "The thread's root: replies go to it (`threadId`)." }),
});
const Conversation = ConversationRef.extend({
  count: z.number().int().openapi({ description: "Messages in it." }),
  lastAt: z.string().nullable(),
  participants: z.array(Actor).openapi({ description: "The first ones to write, oldest first (at most 5)." }),
  working: z.boolean().openapi({ description: "An agent's turn is live in it." }),
});

const Issue = z
  .object({
    id: z.uuid(),
    number: z.number(),
    title: z.string(),
    description: z.string(),
    status: Status,
    columnId: z.uuid().nullable().openapi({ description: "Its board column, always one of its stage." }),
    boardRank: z.number().openapi({ description: "Order inside the column, lowest first." }),
    priority: Priority,
    project: ProjectRef.nullable(),
    assignees: z.array(Actor).openapi({
      description:
        "Who has it, in order: people and agents; empty: nobody. The first agent answers what names nobody in its conversation.",
    }),
    labels: z.array(z.string()),
    dueDate: z.string().nullable(),
    criteria: z.array(
      z.object({ id: z.string(), text: z.string(), done: z.boolean(), doneBy: Actor.nullable().optional() }),
    ),
    createdBy: Actor,
    source: z.record(z.string(), z.unknown()),
    channelId: z.uuid().nullable(),
    workChannelId: z.uuid().nullable().openapi({
      description: "The channel it belongs to, apart from who sees it: its completion report goes there.",
    }),
    audience: z
      .object({
        mode: z.enum(["everyone", "people"]),
        userIds: z.array(z.string()),
        channelId: z.uuid().nullable().openapi({
          description: "Those people are whoever is in this conversation now, a DM or a private channel.",
        }),
      })
      .openapi({ description: "Who sees it besides administrators (ADR 0151)." }),
    parentIssueId: z.uuid().nullable().openapi({ description: "The issue this one is a sub-issue of." }),
    pullRequests: z.array(z.object({ number: z.number(), url: z.string(), openedBy: Actor.nullable() })),
    githubUrl: z.string().nullable(),
    artifacts: z.array(z.object({ id: z.uuid(), title: z.string(), createdBy: Actor })),
    work: z
      .object({
        agentId: z.uuid(),
        runId: z.uuid().nullable(),
        state: z.enum(["running", "waiting_approval", "waiting_input", "stalled"]),
        since: z.string(),
        steps: z.array(
          z.object({
            tool: z.string(),
            detail: z.string().optional(),
            at: z.string(),
            outcome: z
              .enum(["refused", "waiting"])
              .optional()
              .openapi({ description: "A computer command's check: refused, or still waiting on a person." }),
          }),
        ),
        reason: z.enum(["failed", "canceled", "budget"]).optional(),
      })
      .nullable()
      .openapi({
        description:
          "The assigned agent's work, from its runs: live (running, waiting) or stalled (in progress, no run alive).",
      }),
    blocked: z.object({ reason: z.string(), since: z.string(), text: z.string().optional() }).nullable().openapi({
      description: "Background work stopped on something (ADR 0121): a badge, the card stays in its stage.",
    }),
    backgroundWork: WorkView.nullable().openapi({
      description: "The agent's background work this card tracks: its plan, last update and line (ADR 0121).",
    }),
    conversation: Conversation.nullable().openapi({
      description: "Its conversation (ADR 0145), once opened or written: a thread the chat's routes read and post to.",
    }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("Issue");

const IssueDetail = Issue.extend({
  subIssues: z.array(
    z.object({ id: z.uuid(), number: z.number(), title: z.string(), status: Status, assignees: z.array(Actor) }),
  ),
}).openapi("IssueDetail");

const Activity = z
  .object({
    id: z.uuid(),
    kind: z.enum(["comment", "event"]),
    author: Actor,
    text: z.string(),
    event: z.string().optional(),
    textCode: z.string().optional(),
    textParams: z.record(z.string(), z.string()).optional(),
    assignee: Actor.optional().openapi({
      description: "An `assigned` event: who was put on the task, or taken off it (`textCode` `unassigned`).",
    }),
    auto: z.boolean().optional().openapi({ description: "The system moved it on its own (runs and PRs)." }),
    attachments: z.array(z.object({ id: z.uuid(), title: z.string() })).optional(),
    createdAt: z.string(),
  })
  .openapi("IssueActivity");

const IssueParams = OrgParams.extend({ issueId: z.uuid() });

const Column = z
  .object({
    id: z.uuid(),
    stage: Status,
    name: z.string().nullable().openapi({ description: "Null: the stage's own name, in the reader's language." }),
    position: z.number(),
  })
  .openapi("IssueColumn");
const Columns = z.object({
  columns: z.array(Column).openapi({ description: "Board order: by stage, then position." }),
});
const ColumnParams = OrgParams.extend({ columnId: z.uuid() });

/** Native issues: numbers per org, acceptance criteria, activity, "ask an agent to implement". */
export function issueRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const issues: IssueDeps = { db, pubsub: adapters.pubsub };
  const person = (userId: string) => ({ type: "person" as const, userId });

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues",
      tags,
      security,
      summary: "Issues you can see, open ones first",
      request: {
        params: OrgParams,
        query: z.object({
          q: z.string().max(200).optional(),
          status: Status.optional(),
          parentIssueId: z.uuid().optional(),
          projectId: z
            .union([z.uuid(), z.literal("none")])
            .optional()
            .openapi({ description: "Only that project's tasks. `none`: the ones with no project." }),
        }),
      },
      responses: { 200: json(z.object({ issues: z.array(Issue) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const query = c.req.valid("query");
      const list = await listIssues(db, person(c.get("user").id), orgId, {
        q: query.q,
        status: query.status,
        parentIssueId: query.parentIssueId,
        projectId: query.projectId,
      });
      return c.json({ issues: list }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/by-number/{number}",
      tags,
      security,
      summary: "An issue by its number (#131)",
      request: { params: OrgParams.extend({ number: z.coerce.number().int().min(1) }) },
      responses: { 200: json(IssueDetail), ...errors },
    }),
    async (c) => {
      const { orgId, number } = c.req.valid("param");
      return c.json(await getIssueDetail(db, person(c.get("user").id), orgId, { number }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "An issue, with its sub-issues",
      request: { params: IssueParams },
      responses: { 200: json(IssueDetail), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await getIssueDetail(db, person(c.get("user").id), orgId, { id: issueId }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues",
      tags,
      security,
      summary: "Create an issue",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            title: z.string().min(1).max(300),
            description: z.string().max(50_000).optional(),
            criteria: z.array(z.string().max(500)).max(50).optional(),
            assignees: Assignees.optional(),
            priority: Priority.optional(),
            dueDate: DueDate.optional(),
            labels: z.array(z.string().max(40)).max(20).optional(),
            projectId: ProjectId.optional(),
            workChannelId: TaskChannelId.optional(),
            githubUrl: GithubUrl.optional(),
            parentIssueId: z.uuid().nullable().optional(),
            attachmentIds: z
              .array(z.uuid())
              .max(10)
              .optional()
              .openapi({ description: "Drive files uploaded from the new-issue box (linked to the issue)." }),
            audience: AudienceChoice.optional().openapi({
              description: "Who sees it. A sub-issue follows its parent. Left out: the whole workspace.",
            }),
          }),
        ),
      },
      responses: { 201: json(Issue, "Created"), ...errors },
    }),
    async (c) => {
      const created = await createIssue(
        issues,
        person(c.get("user").id),
        c.req.valid("param").orgId,
        c.req.valid("json"),
      );
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "Change an issue (each change goes to its activity)",
      request: {
        params: IssueParams,
        body: body(
          z.object({
            title: z.string().min(1).max(300).optional(),
            description: z.string().max(50_000).optional(),
            status: Status.optional(),
            columnId: z
              .uuid()
              .optional()
              .openapi({ description: "Move to a board column; the issue takes that column's stage." }),
            boardRank: z.number().optional().openapi({ description: "Its order inside the column (lowest first)." }),
            priority: Priority.optional(),
            assignees: Assignees.optional().openapi({
              description: "The whole new list, in order: whoever is left out leaves the task.",
            }),
            dueDate: DueDate.optional(),
            labels: z.array(z.string().max(40)).max(20).optional(),
            projectId: ProjectId.optional(),
            workChannelId: TaskChannelId.optional(),
            githubUrl: GithubUrl.optional(),
            criteria: z
              .array(z.object({ id: z.string().optional(), text: z.string().max(500) }))
              .max(50)
              .optional()
              .openapi({
                description:
                  "The whole list of acceptance criteria, in order: an `id` keeps that criterion (and its check), one without is new, one left out is removed.",
              }),
            removeFiles: z
              .array(z.uuid())
              .max(50)
              .optional()
              .openapi({ description: "Files to take off the issue's attachments; they stay in the Drive." }),
          }),
        ),
      },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await updateIssue(issues, person(c.get("user").id), orgId, issueId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "Delete a task for good (who created it, an administrator; on an agent's task, whoever may assign work)",
      description:
        "Its steps and its conversation go with it, and what an agent is doing on it stops. The audit log keeps who deleted it and its title; its number isn't given again.",
      request: { params: IssueParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      await deleteIssue(
        { db, pubsub: adapters.pubsub, hub: deps.extras?.sandbox?.machines?.hub ?? null, mail: adapters.mail },
        c.get("user").id,
        orgId,
        issueId,
      );
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-columns",
      tags,
      security,
      summary: "The board's columns, each in a fixed stage",
      request: { params: OrgParams },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ columns: await listIssueColumns(db, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-columns",
      tags,
      security,
      summary: "Add a column to a stage (after `afterId` when it is in the same stage, else at the stage's end)",
      request: {
        params: OrgParams,
        body: body(
          z.object({ name: z.string().min(1).max(40), stage: Status, afterId: z.uuid().nullable().optional() }),
        ),
      },
      responses: { 201: json(Columns, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ columns: await createIssueColumn(issues, c.get("user").id, orgId, c.req.valid("json")) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-columns/{columnId}",
      tags,
      security,
      summary: "Rename a column, or move it inside its stage (`index`)",
      request: {
        params: ColumnParams,
        body: body(z.object({ name: z.string().min(1).max(40).optional(), index: z.number().int().min(0).optional() })),
      },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId, columnId } = c.req.valid("param");
      const columns = await updateIssueColumn(issues, c.get("user").id, orgId, columnId, c.req.valid("json"));
      return c.json({ columns }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-columns/{columnId}",
      tags,
      security,
      summary: "Delete a column; its issues go to `moveTo` (a stage keeps at least one column)",
      request: { params: ColumnParams, query: z.object({ moveTo: z.uuid() }) },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId, columnId } = c.req.valid("param");
      const { moveTo } = c.req.valid("query");
      return c.json({ columns: await deleteIssueColumn(issues, c.get("user").id, orgId, columnId, moveTo) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-projects",
      tags,
      security,
      summary: "The tasks' projects by name, archived ones last, with your open tasks in each",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            projects: z.array(Project),
            unfiled: z.number().int().openapi({ description: "Open tasks you see that have no project." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await listIssueProjects(db, c.get("user").id, orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-projects",
      tags,
      security,
      summary: "Create a project (whoever may create tasks)",
      description:
        "`issue_project.name_taken`: another project has that name, whatever its capitals. Who manages channels also gets its sidebar category (same name; an existing one no project owns is taken), unless `category: false`; its main channel moves into it.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: z.string().min(1).max(PROJECT_NAME_MAX),
            color: ProjectColor.optional(),
            workChannelId: WorkChannelId.optional(),
            category: z.boolean().optional().openapi({ description: "`false`: no sidebar category." }),
          }),
        ),
      },
      responses: { 201: json(Project, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createIssueProject(issues, c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-projects/{projectId}",
      tags,
      security,
      summary: "Rename, recolour, archive or bring back a project, set its main channel, or add it to the sidebar",
      description:
        "A project in the sidebar renames its category too: who manages channels only (`issue_project.category_forbidden`; a category name taken: `issue_project.category_taken`). A main channel elsewhere in the sidebar moves into its category, if you may move it (`issue_project.channel_move`).",
      request: {
        params: ProjectParams,
        body: body(
          z.object({
            name: z.string().min(1).max(PROJECT_NAME_MAX).optional(),
            color: ProjectColor.optional(),
            archived: z.boolean().optional(),
            workChannelId: WorkChannelId.optional(),
            category: z.literal(true).optional().openapi({
              description: "Give it its sidebar category (who manages channels): one of its name, or a new one.",
            }),
          }),
        ),
      },
      responses: { 200: json(ProjectSaved), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      const project = await updateIssueProject(issues, c.get("user").id, orgId, projectId, c.req.valid("json"));
      return c.json(project, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-projects/{projectId}",
      tags,
      security,
      summary: "Delete a project. Its tasks stay, with no project",
      description:
        "Its sidebar category goes too, its channels to the ones with none: who manages channels only (`issue_project.category_forbidden`).",
      request: { params: ProjectParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      await deleteIssueProject(issues, c.get("user").id, orgId, projectId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-projects/teams",
      tags,
      security,
      summary: "Each project's team: its channels you see, with who is in the ones you read",
      description:
        "A project's channels are its sidebar category's and its main channel. Only the ones you see (public, yours, your roles', or every one for an administrator); who is in one only where you read it (a member, or an administrator), else just how many.",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ teams: z.array(ProjectTeam) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ teams: await listProjectTeams(db, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-projects/{projectId}/team",
      tags,
      security,
      summary: "Add a person or an agent to every channel of the project you see",
      description:
        "Each channel by its own rule (who manages it adds people; an agent, its owner or who manages agents). A channel that refuses is listed in `failed`; the others still take them. `issue_project.no_channels`: the project has none.",
      request: { params: ProjectParams, body: body(TeamMemberBody) },
      responses: { 200: json(TeamChange), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      return c.json(
        await addToProjectTeam(issues, c.get("user").id, orgId, projectId, memberOf(c.req.valid("json"))),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-projects/{projectId}/team",
      tags,
      security,
      summary: "Take a person or an agent out of every channel of the project you see",
      description: "Each channel by its own rule; a person stays in #general. Refusals are listed in `failed`.",
      request: { params: ProjectParams, query: TeamMemberBody },
      responses: { 200: json(TeamChange), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      const member = memberOf(c.req.valid("query"));
      return c.json(await removeFromProjectTeam(issues, c.get("user").id, orgId, projectId, member), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issues/{issueId}/criteria/{criterionId}",
      tags,
      security,
      summary: "Check or uncheck an acceptance criterion",
      request: {
        params: IssueParams.extend({ criterionId: z.string() }),
        body: body(z.object({ done: z.boolean() })),
      },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId, criterionId } = c.req.valid("param");
      const issue = await setCriterion(
        issues,
        person(c.get("user").id),
        orgId,
        issueId,
        criterionId,
        c.req.valid("json").done,
      );
      return c.json(issue, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/share",
      tags,
      security,
      summary: "Show a card to the whole workspace (Mostrar para todos)",
      description: "`PUT …/audience` with `everyone`, for apps from before it.",
      request: { params: IssueParams },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const everyone = { mode: "everyone" as const };
      return c.json(await setIssueAudience(issues, person(c.get("user").id), orgId, issueId, everyone), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issues/{issueId}/audience",
      tags,
      security,
      summary: "Change who sees a task",
      description:
        "Anyone who sees the task. Limited, its sub-issues go with it; to everyone, they stay as they are. Whoever changes it stays in the list unless they're an administrator, and so does a person assigned to it. `issue.audience_empty`: nobody chosen.",
      request: { params: IssueParams, body: body(AudienceChoice) },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const audience = c.req.valid("json");
      return c.json(await setIssueAudience(issues, person(c.get("user").id), orgId, issueId, audience), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/{issueId}/activity",
      tags,
      security,
      summary: "Comments and events, oldest first",
      request: { params: IssueParams },
      responses: { 200: json(z.object({ activity: z.array(Activity) })), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json({ activity: await listIssueActivity(db, person(c.get("user").id), orgId, issueId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/conversation",
      tags,
      security,
      summary: "Open the task's conversation (made on first use): its channel and thread root, for the chat's routes",
      request: { params: IssueParams },
      responses: { 200: json(ConversationRef), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await openTaskConversation(db, person(c.get("user").id), orgId, issueId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/comments",
      tags,
      security,
      summary: "Comment on an issue: a reply in its conversation, as the chat's send",
      request: {
        params: IssueParams,
        body: body(
          z.object({
            text: z.string().max(20_000),
            attachmentIds: z
              .array(z.uuid())
              .max(10)
              .optional()
              .openapi({ description: "Drive files uploaded from the comment box (also linked to the issue)." }),
          }),
        ),
      },
      responses: { 201: json(Activity, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const { text, attachmentIds } = c.req.valid("json");
      const comment = await commentIssue(issues, person(c.get("user").id), orgId, issueId, text, { attachmentIds });
      return c.json(comment, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/ask-agent",
      tags,
      security,
      summary:
        '"Ask Ada to implement": puts the agent first among the assignees and starts its work in the task\'s conversation',
      request: { params: IssueParams, body: body(z.object({ agentId: z.uuid() })) },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const issue = await askAgentToImplement(issues, c.get("user").id, orgId, issueId, c.req.valid("json").agentId);
      deps.wakeWorkers?.();
      return c.json(issue, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/messages/{messageId}/issue",
      tags,
      security,
      summary: '"Transformar em issue": a message becomes an issue',
      request: {
        params: OrgParams.extend({ messageId: z.uuid() }),
        body: body(z.object({ title: z.string().max(300).optional() })),
      },
      responses: { 201: json(Issue, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await issueFromMessage(issues, c.get("user").id, orgId, messageId, c.req.valid("json")), 201);
    },
  );

  return app;
}
