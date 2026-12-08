# 0171. Projects in Tarefas

- Status: Accepted
- Date: 2026-11-11
- Extends: the board's columns (`issue_columns`), who sees a task (ADR 0151), a person's view of Tarefas
  (`organization_members.issues_view`)

## Context

A workspace has one board. People who run several clients or products on it had no way to tell their tasks apart: some
typed a prefix into every title ("[Client] …") and searched for it on each visit, which works only because the search
reads titles and is never kept. Others asked for one board per client, as they have in other trackers.

Tasks already carry free labels (`issues.labels`, a `text[]`), which agents can set. No screen lets a person set,
filter or search them, they have no colour and no registry, and a typo makes a new one.

## Decision

### 1. One optional project per task

`issue_projects` holds a workspace's projects: `org_id`, `name`, `color` (one of the roles' seven colours,
`ROLE_COLORS`), `archived_at`. `issues.project_id` points at one, or is null. Names are unique in a workspace whatever
their capitals (a unique index on `org_id, lower(name)`), cut at 80 characters, and a workspace holds at most 200.

Deleting a project clears it from its tasks (`on delete set null`) and deletes none. Archiving one keeps its tasks and
its board, and takes it out of every picker: an archived project takes no new task (`issue_project.archived`), while a
task already in it can be edited and still names it.

### 2. A project's board is the same board, filtered

There is still one set of columns per workspace. A project's board is Tarefas with only its tasks: its own address
(`/org/{org}/issues?project={id}`, `none` for the tasks with no project), its name as the page's title, its own
counts. Picking a project is a history entry, so Back returns to every task.

The filter runs on the server (`GET …/issues?projectId=`): the list is capped (200 tasks, 500 at most), so filtering
in the browser would leave a busy workspace's project half empty. The search and the other filters work inside a
project as they do outside.

The projects list is the toolbar's "Projeto" chip: each project with its colour and the open tasks in it that the
reader sees, the tasks with none, the archived ones under their own heading, and "Novo projeto". Projects don't appear
in the sidebar. On every other board a card says its project as a dot in its colour and its name, under a toggle of
its own in Exibição. On the project's own board the cards leave it out, and a new task starts in that project.

### 3. Who manages projects

Whoever may create tasks (`post`) creates, renames, recolours, archives and deletes projects, as with the board's
columns, and sets a task's project when they can edit the task. Projects never widen who sees a task: a project's
counts and board follow each task's own audience (ADR 0151), so a project never tells of work its reader can't open.

`issue.projects` goes to the whole workspace when a project changes. It carries nothing: the apps read the projects
and the tasks again, so each reader gets their own counts.

### 4. Agents name a project, they don't invent one

`create_issue`, `update_issue` and `list_issues` take `project`, the project's name in any capitals (`"none"` clears
it, or lists the tasks with none). A name no project has is refused with the names that exist, so a typo or a guess
never starts a second project. `new_project: true` creates the named project on first use, for when the person asked
for a new one. A list line and the "Your open tasks" brief say each task's project.

A project an agent set is a field of the task like any other: it is on the change's receipt and Desfazer puts back
the one it had.

## Why one project and not free tags

- The ask was a board per client. A project gives a title, an address and a preset on new tasks. A tag gives a filter
  that has to be applied again.
- One project per task keeps counts and boards unambiguous: a task is on exactly one project's board, and the counts
  add up to the workspace's.
- A registry with a unique name stops drift ("clinica", "clínica", "cli") before it starts, for people and for
  agents.
- Labels stay as they are, for what cuts across projects ("bug"). They can become filterable later at low cost: the
  column and the agents' parameters exist.

## Not in this change

- A project's own columns. Every board shares the workspace's.
- Turning existing "[X] " title prefixes into projects. An agent can do it with `update_issue`.
- Creating, renaming or deleting a project on the phone. The phone filters by project, shows it on cards and sets it
  on a task.
- A saved project filter: the address holds it, the person's saved view doesn't.

## Addendum (2026-11-24): a project's channel, the delivery board

A project may name a work channel (`issue_projects.work_channel_id`, migration 0337, on delete set null): a channel of the workspace (never a DM, a task's or a file's conversation) that whoever sets it reads and may post in (`issue_project.work_channel` otherwise). It is set in "Novo projeto"/"Editar projeto" (the "Canal" field).

The agent still works on a task in the task's conversation (ADR 0145). What's new there: a person moving a task into a stage "in progress" from another stage (on the board or by its status) starts its first agent as "Pedir ao <agente>" does (`askAgentToImplement`), unless the person may not talk to it (`canTalkTo`) or a live run of that agent is already linked to the task. Moves the system makes (status following runs and pull requests), moves inside the stage and moves by agents start nothing.

The project's channel is where finished work is delivered. The first time a task reaches `done` (by a person, an agent or on its own, `updateIssue` and `setWorkIssueState`), when its project has a channel and the task has an agent, `reportCompletion` opens a topic there: a root written as the task's first agent ("Task #N is done.", `bodyCode: issue_completed`) carrying the task (`meta.issueCompletion`), and a run of that agent on it that answers in the thread (`replyInThread`). The run's context reads the task now and the latest of its conversation, unless that conversation is confidential (ADR 0190), and asks for the report: what was done, files and pull requests, how to test, what is left (`issueCompletionBrief`). The root routes to nobody. An agent not in the channel joins it with auto-reply off, placed as `addChannelMember` allows, by whoever marked the task done or else its owner; when nobody may, the task's history says the report was skipped (`completion_report_skipped`). A task some of the channel's readers may not see (limited to people, or tied to another conversation) gets no report. It happens once per task (`completion_reported` in its history): reopened and done again, nothing. Neither the start nor the report ever undoes the change that caused it.

## Addendum (2026-11-25): a project owns a sidebar category; a task has a channel

The first step towards projects as the workspace's unit (channels, team and tasks under one name). Migration 0338.

- **A project's category.** `issue_projects.category_id` (unique, on delete set null) points at the channel category (ADR 0080) of the same name, cut to a category's 40 characters. Who manages channels (`manage_channels`) gets it when they create a project, unless they untick "Mostrar na barra lateral" (`category: false`); an existing category of that name, whatever its capitals, that no other project owns is taken instead of a new one. Anyone else's project has none: categories are the workspace's layout (ADR 0080 §2), so "Editar projeto" offers the switch to who manages channels and tells the others why it is off. The migration links an existing project to the one category of its name, if there is exactly one, and creates none.
- **With the project.** Renaming the project renames its category (`issue_project.category_taken` when another category has that name, and nothing changes); deleting it deletes the category as `deleteChannelCategory` does, its channels going to the ones with none. Because both change everyone's sidebar, a project that has a category is renamed or deleted only by who manages channels (`issue_project.category_forbidden`); its colour and archiving stay with whoever may create tasks, and archiving leaves the category. Every change sends `channels.layout` as the category functions always do, and `issue.projects`.
- **Its main channel.** The project's channel (`work_channel_id`, addendum 2026-11-24) is called "Canal principal". In a project with a category, the field offers that category's channels I'm in, then the other channels I may move; one from elsewhere moves into the category as `placeChannel` places it (its creator or who manages channels, `issue_project.channel_move` otherwise, before anything is saved).
- **A task's channel.** `issues.work_channel_id` (on delete set null), "Canal" on Nova tarefa and on the task's strip, `workChannelId` in the API. It is apart from `issues.channel_id`, which says who sees the task (ADR 0151) and is not touched. Set by a person, it is a channel of the workspace they read and may post in; by an agent, a channel it is in (`issue.work_channel`). Left out on create: the channel the task was made from when that is a channel of the workspace (an agent's run there, "Transformar em tarefa" on a message there), else its project's main channel. The pickers offer the channels I'm in of the project's category, or all of mine when it has none. `reportCompletion` posts in the task's channel, else its project's main one. It still reports only a project's tasks: agents make tasks of their own in channels (consultations, hand-offs), which would otherwise post there. The rest of the rules (once, visibility, the agent joining) are unchanged.
- **Agents.** `create_channel` puts the new channel in the category of the conversation it was asked in (a channel's, or a task conversation's project's), unless the call names one (`category`, any capitals, or `none`). Moving the talk there stays `post_message` with `move_here`.

Not yet (done in the addendum of 2026-11-26): the sidebar listing projects, a project's own team, a project's page with its channels, agents and tasks; agents creating a project with its category.

## Addendum (2026-11-26): projects as the workspace's unit — the sidebar, a project's page and its team

A project is its channels, its team and its tasks. No migration: everything is read from what 0338 added.

- **Its channels.** The channels of its sidebar category and its main channel (named channels, not archived). A project
  with no category has only its main channel.
- **Its team is who is in its channels.** There is no team table: the people and agents of its channels are the team,
  so a channel's members dialog, an agent's page ("Onde trabalha") and the project's page change the same thing.
  `GET …/issue-projects/teams` (`listProjectTeams`) gives, per project, its channels the reader sees by `listChannels`'
  rule (public, theirs, their roles', every one for an administrator) and never a private channel they may not see;
  who is in one only where they read it (a member, or an administrator, as `listChannelMembers`), else only how many.
- **Adicionar à equipe / Remover da equipe** (`POST|DELETE …/issue-projects/{id}/team`, one `userId` or `agentId`):
  every channel of the project the actor sees, each by its own rule (`addChannelMember` / `removeChannelMember`: who
  manages the channel adds and removes people; an agent, its owner or who manages agents, as on its page). A channel
  that refuses is listed in `failed` with its name and code, and the others still change; a person stays in #general
  (`channel.general_stays`). `issue_project.no_channels` when the project has none.
- **A new channel in a project starts with its team.** `createChannel` in a project's category, for a public channel:
  the people and agents of the category's other channels its creator reads (a member, or an administrator), so nobody's
  place in a private channel they aren't in is copied. Each joins as `addChannelMember` lets the creator add them:
  people always (they manage their new channel), an agent only when it is theirs or one they manage, answering on its
  own (`autoReply` on, as when added by hand); the others are left out quietly. A private channel starts with its
  creator alone, as always: whom it is for is chosen. The agents' `create_channel` goes through the same path.
- **Renaming the category renames the project** (`renameChannelCategory`, from the sidebar's "Renomear"): the project
  takes the category's name, `issue_project.name_taken` when another project has it, and `issue.projects` is sent.
  `updateIssueProject` renames the category with `project: false`, so the project keeps its full name (a category holds
  40 characters). Deleting the category from the sidebar unlinks it, as before.
- **Agents' new projects.** `new_project` gives the new project its sidebar category when the person behind the run
  (`personBehindCall`) manages channels, as "Novo projeto" does for them.
- **The sidebar.** A project's category is drawn as the project: its colour dot and name, its channels as before (closed
  state per person, dragging, unread ones in sight when closed, + making a channel in it), then a row of the agents of
  its channels whose DM opens for me (as in Agentes), with the way to its page; its menu starts with "Abrir projeto".
  Other categories and the channels with none are drawn as before. Canais' + adds "Novo projeto" (whoever may create
  tasks) and "Todos os projetos"; ⌘K's Ir para… lists Projetos and each project (archived ones only when searched).
- **The pages.** `/org/:orgId/projects` lists them (channels, people, agents and open tasks of each, archived ones last).
  `/org/:orgId/projects/:projectId`: name and colour with Editar (the same "Editar projeto") and Arquivar, then Canais
  (topic, members, unread, "Principal" and "Tornar principal", "Novo canal" in its category, "Adicionar canal
  existente" through `placeChannel`, and "Mostrar na barra lateral" for a project with none), Equipe (people and agents
  with how many of its channels they're in, Adicionar à equipe and Remover da equipe after asking) and Tarefas (its open
  tasks, and "Abrir quadro do projeto": Tarefas with `?project=`).

## Addendum (2026-11-27): a project's wiki

Each project has its wiki: the wiki pages filed under it. Migration 0339.

- **A page's project.** `wiki_pages.project_id` (nullable, on delete set null, indexed with `org_id`). It is not an
  audience: who sees and edits a page is decided as before (ADR 0023), and the whole wiki still lists every page. The
  wiki is folders, not a page tree, so there is nothing to inherit: a page's folder and its project are apart.
- **Filed when made.** A person's page goes where they choose (`projectId`; the web's wiki files a new page under the
  project it shows). An agent's goes to the project of the conversation it writes from (`projectOfChannel`: the project
  owning the channel's sidebar category, else the one it is the main channel of, or a task conversation's task's
  project; archived projects take none), unless `create_wiki_page` names one (`project`, any capitals) or `none`.
  "Salvar na wiki" on a new page takes the message's channel's project. An unknown or archived project is refused
  (`wiki.project_not_found`, `wiki.project_archived`; the agents' tool lists the names there are).
- **Moved by who edits it.** `POST …/wiki/pages/{slug}/project` (`{ projectId | null }`, `setWikiPageProject`): the
  checks of an edit (`edit_wiki`, the lock, the editors' list); no new version. Agents: `update_wiki_page`'s `project`.
- **Read by project.** `GET …/wiki/pages` and `…/wiki/tree` take `?project=<id>` or `none` (`listWikiPages`/`wikiTree`
  `project`: an id, or null for none); `searchWiki` the same. An agent's `search_wiki` may name a project to search only
  its pages; otherwise it searches everything and lists the pages of its conversation's project first (only the order
  changes).
- **The web.** `/org/:orgId/wiki?project=<id>` (and on a page) shows that project's wiki: the side column's picker
  (Todas as páginas, Sem projeto, each project not archived with its colour) and the home's title follow it; the
  pages' links keep it. A page's bar shows its project's chip; who edits the page changes it there ("Sem projeto" to
  take it out). "Sem projeto" lists the pages to file by hand.

## Addendum (2026-11-27): the sidebar shows one project

The workspace is seen one project at a time. No migration: the stage-2 sidebar sections are replaced, nothing else.

- **The project select.** Under the workspace's name (`ProjectSwitcher`): the current project's colour and name, and a
  mark when another project has something new (the red count of mentions of me in its channels, else a dot for an
  unread one). Its menu lists the projects not archived, in their categories' order (the ones with none after), each
  with the same mark, then Todos os projetos and Novo projeto (whoever may create tasks, as Canais' +). Picking one
  opens its board or wiki from Tarefas or the wiki, its main channel from a channel (its page when it has none), its
  page from another project's page; elsewhere only the sidebar changes.
- **Which project.** Per person per workspace, kept in this browser (`agentes.sidebar.project.<user>.<org>`). Opening a
  channel of a project (its category's, else the one it is the main channel of) or a project's page makes it the
  current one. With nothing kept: the project of the last channel shown here (ADR 0108's last place), else the first.
- **What the sidebar shows.** The tools as before, but Tarefas and Wiki open the project's board and wiki
  (`?project=`; their own filters reach every task and page). Canais: only the project's channels, with no category
  sections (unread, pins, right click and dragging inside its category as before; its + makes a channel in its
  category). Agentes: the right hand, then the agents of the project's channels as `GET …/issue-projects/teams` gives
  them, with the same groups, pins and order. Mensagens diretas: unchanged. The project sections of 2026-11-26 (a
  category drawn as the project, its row of agents) are gone; ⌘K and the projects' pages reach any project.
- **Channels of no project** are not listed. They are reached from ⌘K, links and a project's "Adicionar canal
  existente"; who manages channels sees "N canais sem projeto" at the end of Canais, a link to Projetos.
- **No project yet** (a new workspace before its first, or a personal workspace): no select, and the sidebar is as
  before, every channel and category.

## Addendum (2026-11-28): everything in the sidebar follows the selected project

The sidebar's project now scopes every place in its tools, not only Tarefas and Wiki. Migration 0340 (the Drive).

- **The links.** Início, Threads, Drive and Equipe open with `?project=<id>` of the sidebar's project, as Tarefas and
  Wiki do (`PROJECT_TOOLS` in the sidebar; the ones under Mais too). Each page has the same picker
  (`ProjectFilterPicker`): Todo o workspace (no `?project=`, the page as before), each project not archived with its
  colour, and Sem projeto where the page has things of none (the Drive). Picking another project in the sidebar's
  select while on one of them opens that project's own (the page follows, as the board and the wiki do). No project
  (a personal workspace, or none made yet): no picker and no `?project=`; every page is as before.
- **What "of a project" means.** Its channels (`inProjectSql` on the server, `inProject` on the web): its sidebar
  category's and its main channel. DMs are no project's. Every filter is a narrowing of what the reader already sees:
  the server applies it inside its own visibility rule, so a private channel of the project stays out for whoever
  isn't in it, and a project id they can't see finds nothing.
- **Threads.** `GET …/threads?project=<id>` (`listThreads` `projectId`) and `GET …/missions?project=<id>`
  (`listMissions`, its counts too): the threads and missions of the project's channels; DM threads only under Todo o
  workspace. Server-side, so "Carregar mais" pages the project's own. Its Canal filter offers only the project's
  channels (a channel of another project is dropped when the project changes).
- **Equipe.** With a project: its team, the same panel as the project's page Equipe tab (`ProjectTeamPanel`, moved to
  `components/ProjectTeam.tsx`): people and agents with how many of its channels they're in, Adicionar à equipe and
  Remover da equipe. The right hand is listed first among the agents, marked as such ("Na equipe de todos os
  projetos"), and never offered for removal: it is above projects. Todo o workspace brings back the five views.
- **Início.** With a project: a header with its colour and name (to its page) and its places (its main channel when I
  see it, Quadro, Wiki, Drive, Equipe, each with `?project=`); Menções, Trabalhando agora, Feito and Próximas rotinas
  only from its channels (a routine by the conversation it reports to); Peça a um agente offers the right hand and the
  agents of its channels. "Esperando você" stays whole: an approval, a question or a mission waiting on me blocks
  someone wherever it comes from, and most have no project of their own; hiding one behind the picker would cost more
  than the noise. The widgets of My Home are personal and stay too. The page says so under the header.
- **The Drive: a project per item, kept in step with its folder.** `artifacts.project_id` and
  `drive_folders.project_id` (nullable, on delete set null, indexed with `org_id`). Every item stores its project, and
  what is inside a folder always has its folder's ("children inherit by living in it"), so a project's Drive is just
  `project_id = X` (Sem projeto: `is null`) at every level and in searches, and the folders' tree (read whole by the
  web) filters its top level by the same field. Chosen over "folders only" (a loose file could not be in a project, and
  uploads at the top would need a made-up folder) and over computing it from the folder chain on every read.
  - Made: in a folder, the folder's; else the `projectId` asked (the web's Drive passes the project it shows; unknown
    or archived: `drive.project_not_found`, `drive.project_archived`); else the project of the file's conversation
    (`projectOfChannel`), for an agent its run's conversation even when the file goes to the shared Drive (as the
    wiki). A file attached in a channel is therefore in that channel's project. A new top-level folder: the asked
    project (an agent's: its conversation's).
  - Moved into a folder: the folder's project (a folder moved into another takes its subtree and their files along);
    moved to the top: keeps its own. A duplicate in the Drive keeps the original's.
  - Changed by who arranges it (`POST …/drive/project` `{ files?, folders?, projectId | null }`, `setDriveProject`):
    only top-level items (`drive.project_in_folder` inside a folder: it follows its folder); a folder takes everything
    in it along. Its "Projeto…" menu entry and the selection bar's. Who sees a file never changes.
  - `GET …/artifacts?project=<id>|none` (list and counts); agents' `list_artifacts` may name a `project` (or `none`).
  - The migration files what the Drive already had: a top-level file of a channel under that channel's project (its
    category's owner, else the one it is the main channel of, else a task conversation's task's), archived ones none;
    folders start with none. A file's project is then its own: a channel moved to another project later leaves its
    files where they were (the menu moves them).

## Addendum (2026-11-29): the project rail replaces the select; the sidebar's marks follow the project

People missed the select under the workspace's name: the project is the workspace's first level, so it gets a column of
its own. No migration.

- **The rail** (`ProjectRail`). Where there is a project to pick (not in a personal workspace nor before the first
  project), a 64px column at the sidebar's left edge, full height, Discord's servers' way: one tile per project not
  archived, in the sidebar's order (its categories', the ones with none after), its colour with its initials in white
  and its name in a tooltip. The chosen one has a tall pill at the edge, a ring and `aria-current`; one with something
  unread in its channels a short pill (an unread channel's own), the mentions of me there a red count on its corner (the
  aggregation the select had). At its foot, Novo projeto (whoever may create tasks) and Todos os projetos. A tile picks
  the project exactly as the select did (kept per person and workspace in this browser, the page I'm on follows);
  `useSidebarProject` (`components/sidebar-project.ts`) holds the choice, the order, the follow and the aggregation, and
  ⌘K reads it too. Keys: the tiles are one tab stop, the arrows (Home, End) move among them, Enter and Space pick;
  ⌥⌘1…9 (Ctrl+Alt+1…9 elsewhere, by the physical key) picks the Nth from anywhere but a field (Ctrl+Alt is AltGr on
  Windows, which types there). Who manages channels drags a tile to move its project's category among the categories
  (`placeCategory`; a project with no category doesn't drag).
- **Where it sits.** Inside the sidebar, in its left padding, so the sidebar's own layout, its icon rail and the phone's
  drawer are unchanged: collapsed, the rail stays beside the icon rail; in a phone's drawer it comes along (56px, the
  drawer never wider than the screen leaves). The desktop app's title bar is above the shell, so the window's buttons
  never meet it; its sky spans the rail too, and in a narrow Mac window's drawer the rail starts under the buttons.
- **The heading.** Under the workspace's name, the project shown (its colour and name) and its ⋯ menu: Abrir projeto,
  and for whoever may create tasks (as on its page) Editar projeto and Arquivar projeto. Hidden on the icon rail.
- **The marks follow it.** Threads' bold (`GET …/unread-threads?project=`, `countUnreadThreads` with `inProjectSql`:
  its channels' threads, no DM's) and its count of missions waiting for me (`…/missions?project=`, already there; the
  device's snapshot keeps the project's count too), and Tarefas' bold and mentions (`…/unread-tasks` now says each
  task's `projectId`; the sidebar counts its project's). The inbox and Propostas stay whole, as Início's "Esperando
  você": what waits on me blocks someone wherever it comes from. Wiki and Drive have no mark.
- **⌘K** ranks the project's own first in Ir para…: its channels, its team's agents, its page and its wiki's pages,
  then the rest in the list's order. Nothing is hidden; a search finds every project's.
- **Threads of a project with none** say so ("Nenhuma thread neste projeto"), with its main channel and Ver todo o
  workspace, instead of the first run's empty state.

## Addendum (2026-11-30): the project column, with names; the heading goes

Initials alone don't say which project is which once there are many, and the heading under the workspace's name
repeated what the column shows. This replaces the rail's look and the heading of the 2026-11-29 addendum; picking,
keeping, following, the keys, the drag and the marks stay as they were. No migration.

- **The column** (`ProjectRail`). Wide by default (216px): one row per project, as the sidebar's rows, its colour
  square with its initials and its whole name (cut with an ellipsis, said whole by its `title`), at its end the mentions
  of me (a red count) or a dot for something unread; the chosen one lit, with a bar at its edge and `aria-current`. Its
  ⋯ on hover, and a right click (or Shift+F10) on the row, open the project's menu: Abrir projeto, and for whoever may
  create tasks Editar projeto (that project's, not only the chosen one's) and Arquivar projeto. From nine projects a
  "Buscar projeto" field filters the rows (case and accents ignored; ↓ to the rows, Enter picks the first, Esc
  clears); the list scrolls on its own. At its foot, Novo projeto and Todos os projetos as labelled rows.
- **Compact.** The chevron in the column's header ("Mostrar só os ícones" / "Mostrar os nomes dos projetos") switches to
  the 64px squares of the old rail, their names in a tip on their right (`Tip side="right"`, `placeTip`'s new side) so it
  never covers the square above. The choice is kept per person in this browser (`agentes.sidebar.projectColumn.<user>`:
  `wide` or `compact`); with none, a window narrower than 1100px starts compact. The icon rail and a phone's drawer are
  always compact, with no chevron. The sidebar's `data-projects` says `wide` or `compact`, and the desktop app's sky
  spans the column at either width.
- **The heading is gone**: the column's lit row says which project the sidebar shows, and its menu is the row's.
- **The tools.** Nothing in the project work hides a tool: Início, the inbox, Threads, Tarefas, Drive and Equipe show
  by default, with the project's links (`?project=`), and Wiki in Mais as before. A tool missing from the list is the
  person's own choice in "Personalizar a barra lateral" (kept on the server per person and workspace), which the
  sidebar follows; a test pins the default list with a project chosen.

## Addendum (2026-12-01): the workspace tops the column; the title bar follows the columns; every agent one step away

With the column in use, the workspace's header sat beside it (a workspace named "Projetos" read twice with the
column's title), the rows were larger than the sidebar's, and the desktop app's title bar kept the ⌘K field centred on
the window, so it no longer lined up with the sidebar under it. This adjusts the 2026-11-30 addendum; picking, keeping,
following, the keys, the drag, the search and the marks stay. No migration.

- **The workspace on top of the column.** The workspace's header (its logo, name, place and counts, its menu) moves to
  the column's top, its sky with it; compact, its logo alone with the same menu and its name in a tip on its right.
  Under it "Projetos" as the sidebar's parts are titled (13px, the chevron at its end), then the rows. With no project
  (a new or personal workspace) nothing moves: the header stays on top of the sidebar.
- **Rows with a channel row's metrics**: 32px, 14px words, 8px in, r10, a 20px colour square. Read rows are muted, an
  unread one bold with a channel's pill at the column's edge, the chosen one on the sidebar's chosen plate; mentions of
  me stay a red count. No dot at the row's end. Novo projeto and Todos os projetos with the same metrics.
- **The sidebar's head is the project** (`ProjectHeader`): where the workspace's header was, as tall, its colour square
  and its name in the workspace name's type, and a ⋯ ("Opções do projeto …": Abrir projeto, Editar, Arquivar). Not a
  picker. On the icon rail, the square alone opens that menu.
- **The desktop title bar follows the columns.** With the column (not on the icon rail, not in a drawer), the
  window's buttons and toggle/back/forward sit over the column, the ⌘K field spans the sidebar's own part (12px in from
  each side, as its rows), Agora at the bar's end; compact, the nav starts after the window's buttons and the field takes
  the rest of the sidebar's width, its keys hidden under 150px. The icon rail, a drawer and a workspace without projects
  keep the field centred, as before. Mac, Windows and Linux alike (`--titlebar-lights`).
- **Every agent, whatever the project.** The sidebar's Agentes lists the project's team; with a project chosen a quiet
  row "Todos os agentes" under it, an item in the section's ⋯, and "Todos os agentes" in ⌘K open Equipe › Lista with no
  project (the whole workspace). Equipe shows "Este projeto | Todo o workspace" on top whenever there is a project to
  speak of (the one shown, else the sidebar's), instead of the picker.

## Addendum (2026-12-02): the title bar's controls in one cluster; every agent in Configurações

Deployed on Windows, the title bar read as scattered: the toggle, back and forward spread over the column and a ⌘K field
narrower than the sidebar under it. The sidebar's "Todos os agentes" row sat oddly under a project's team. This
replaces those two points of the 2026-12-01 addendum; the rest stands. No migration.

- **One cluster at the bar's start.** Toggle, back and forward (28px tiles, 4px apart), then the ⌘K field 8px after
  them, from the bar's start (after the Mac's window buttons; 12px in on Windows and Linux). The field is 360 wide (560
  at most); beside the expanded column it runs on to the sidebar's rows' right edge (12px in from the sidebar's own), so
  it ends where the panel's rows end under it (down to 280 under the Mac's buttons rather than end a few pixels past
  the panel). A compact column, the icon rail and no projects keep its 360, past the sidebar; a narrow window shrinks it
  and hides its keys under 200px. Agora stays at the bar's end. On the web (no title bar) the sidebar's own row is the
  same idea: the collapse first, then ⌘K, then Agora (on the icon rail: the toggle on top).
- **Every agent in Configurações › Agentes.** A new settings section (`agents`, an entry beside Pessoas; a team's
  workspace only) lists every agent of the workspace, whatever project the sidebar shows, in Equipe › Lista's table,
  each row ending in its DM and its settings. The sidebar's row and the Agentes ⋯ entry go; ⌘K's "Todos os agentes"
  opens the section. Equipe keeps "Este projeto | Todo o workspace".

## Addendum (2026-12-03): ⌘K centred in the title bar; a project's icon is drawn like an agent's

The 2026-12-02 cluster left ⌘K hugging the buttons, and a project's square (a smooth gradient with typed initials)
read as foreign beside the agents' pixel tiles. This replaces the field's placement of that addendum; the rest stands.
No migration.

- **⌘K in the middle of the window.** The bar is three columns: the toggle, back and forward at the start (after the
  Mac's window buttons; 12px in on Windows and Linux), the field in the middle, Agora at the end. The two sides are as
  wide as each other and never narrower than the start's cluster, so the field is centred on the window, not on what
  the buttons leave: 560 wide at most, narrower in a narrow window rather than moving over the cluster, its keys hidden
  under 220. The web has no title bar; its sidebar row is unchanged.
- **A project's icon (`ProjectIcon`, packages/ui).** An agent's tile: radius 30% of the side, the framed avatar's
  hairline and top highlight, the avatar's own pixel sky in the project's colour (light and dark tones per theme). Where
  the agent would stand, the project's initials (two words' first letters, else a word's first two; uppercase, accents
  folded) in a 3×5 pixel font on a 10×10 grid, in the agent body's tones of that colour, Bayer-dithered like a body. So
  an agent and a project of one colour, preset or custom `#hex`, share their tones. A name with no letter the font has
  draws a mirrored pattern of its own. Crisp SVG cells, at 20 (the column's rows), 30 (the sidebar's head), 40 (the
  compact column, a card on Projetos and a project's page title): whole pixels per cell. Inline marks (chips, menus,
  filters, a task's project) keep the colour dot.

## Addendum (2026-12-04): the phone

The mobile app (apps/mobile) had none of the above: every list showed the whole workspace and a task had no channel.
It now follows the same model. Nothing changes on the server and there is no migration. A workspace with no projects
(and a personal one) looks exactly as before.

- **The project shown.** Conversas, Threads and Agentes carry a control under the large title: the project's pixel
  icon, its name, a chevron, and the other projects' mentions (a count) or unread (a dot). It opens a sheet with each
  project that isn't archived, in the sidebar's order: its icon, name, mark, and a check on the current one. The sheet
  has a search once there are 9 projects or more, then "Todos os projetos" and "Novo projeto" (for whoever may create
  tasks). The choice is kept per person per workspace in one stored value (`STORED.projects`), so a sign-out clears
  it. It falls back the way the web's does (`shownProject`: followed, saved, last). Opening a channel of another
  project shows that project. Opening a project's page makes it current. Archived projects are never current.
- **What follows it.** Conversas: the project's channels and their threads, every DM, and the right hand. Threads and
  missions use `?project=`; "Ver todo o workspace" on an empty list reads every one until another project is picked.
  Agentes: the right hand, then the project's team, with a row to every agent. Tarefas opens filtered by the project,
  or by the one a project's page asks for. The wiki and the Drive open on the project, with a chip for Todas / Sem
  projeto / each project; a new page, folder or upload goes into the filtered project. Equipe: "Este projeto | Todo o
  workspace". The unread badges count what the lists show. Approvals, Buscar, Novo and share stay global. Scoping is
  done once, in `useConversations({ scoped })`, so pinned conversations, search and push deep links keep working.
- **A project's screens.** Todos os projetos (archived ones in their own section). A project's page has Canais (the
  main channel marked; a long press makes another the main one), Equipe (the web's panel: add a person or agent to
  every channel, remove after asking, the right hand marked and never removable) and Tarefas (open tasks and "Abrir
  quadro do projeto"). Its "…" menu has Editar and Arquivar. Editar projeto is the web's dialog as a settings form:
  Nome, Cor, Canal principal, Mostrar na barra lateral. It builds the same change and shows the same errors.
- **A task's Canal.** Nova tarefa and a task's strip have a Canal chip. By default it is the project's main channel;
  the choices are the project category's channels I'm in, my channels with no category, and the current channel.
- **Configurações › Agentes.** Every agent of the workspace, the right hand first. A tap opens its profile; a long
  press opens its DM.
- **Shared code.** The pure rules the web kept in its components moved to `@zemagent/client/lib/projects` (order,
  the project of a channel, the shown project, unread per project, a team, items of a project, a free colour, the main
  channel's and a task channel's choices, and the create/update change). The web now imports them. A project's icon on
  the phone is the same grid (`projectIconRuns`) in the same tones (`projectIconTones`, now exported by
  packages/ui/sky/project-icon), drawn on Skia like an agent's.

## Addendum (2026-12-05): the project column is chrome

- **Visual.** On a window wider than a phone, the project column takes the desktop title bar's paper (one tint of the
  sidebar's, no hairline between them), so bar and column read as one L-shaped frame. The rest of the sidebar is a
  panel set into it: the sidebar's paper with a hairline on its left and top and the work sheet's radius on its top-left
  corner, beside the work sheet as before. Without projects there is no column and nothing changes; the plain web has
  no bar, so only the column and the panel's corner.

## Addendum (2026-12-06): the header's sky with the project column

The title bar's sky spans the project column and the sidebar beside it (488px), as much of the bar as it took before
projects. Under the workspace's header, in the project column, the sky is a little taller (96px) and fades out downward
as well as to the right, so it no longer ends on a straight line. The sky still holds still while the window is away
(unfocused, hidden or idle), as it always has (`holdSkiesWhileAway`).

## Addendum (2026-12-08): a project's folder, and agents that know their project

Agents worked in a project's channels without being told so. Asked "which project is this?", one guessed from the
channel's name; asked about "the project X" in a DM, it searched the disk; a task's conversation started in the agent's
own folder; the right hand thought projects were "only channels".

- **A project's folder.** `issue_projects.folder_machine_id` and `folder_path` (migration 0341): where its code lives on
  one computer. Only the person who connected that computer picks it, by browsing its folders from the apps
  (`browseMachineFolders`, `POST …/machines/{machineId}/folders/browse`, runner protocol 78); picking it allows it there
  for every agent on that computer (`access.allowFolder`), as the owner would on the computer itself. Clearing it is
  for whoever may change the project. Managed computers, offline ones and runners too old are refused with their
  reason. Audited as `project.folder_set`.
- **Where a turn starts (`projectFolderCwd`).** In every channel of the project (its sidebar category's, and its main
  channel even outside it) and in the conversation of a task of the project, a turn of an agent on that computer
  starts in the folder. An agent that came to the computer after the pick is allowed the folder on its first turn
  there. Elsewhere (another computer, no folder, a channel of no project) the agent keeps its own folder, as before.
- **"# Projects" in every turn (`projectsBlock`).** A turn block after "# Where you are": the project of this
  conversation (the same `projectOfChannel` the rest uses: its category, its main channel, or a task's project) with
  its folder, its main channel, its channels and the agents in them; then the workspace's other projects, each with its
  folder and main channel. A folder on another computer says the agent can't open it; a project with no folder says it
  has none, and the agent asks where its code is instead of searching the disk. The agent names a conversation's
  project only when the block states it. Archived projects are left out.
- **Its cost.** No block without projects, so workspaces without them pay nothing. At most `PROJECTS_LISTED` (25) other
  projects are listed, the rest named by count: about 3,200 characters (800 tokens) at most, pinned by a test.
