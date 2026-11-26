import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { IssueProject } from "@zemagent/client";
import { useChannelCategories, useIssueProjectAction, usePlaceChannelCategory } from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { can } from "@zemagent/client/lib/permissions";
import { GENERAL_VIEW } from "@zemagent/client/lib/projects";
import { badgeCount } from "@zemagent/client/lib/unread";
import {
  type AgentColor,
  Button,
  CountBadge,
  ditherTones,
  Icon,
  isApple,
  Menu,
  MenuItem,
  matchesWords,
  ProjectIcon,
  Tip,
  typingInField,
} from "@zemagent/ui";
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { MenuEntry } from "@/lib/context-menu";
import { entityMenu } from "@/lib/entity-menu";
import { STORAGE_KEYS, storage } from "@/lib/storage";
import { useToast } from "@/lib/toast";
import { useMediaQuery } from "./NavDrawer";
import { useOrg } from "./org-context";
import type { ProjectUnread, SidebarProject } from "./sidebar-project";

/*
 * The project column (ADR 0171, addenda 2026-11-30 and 2026-12-01): the top of the navigation at the sidebar's left
 * edge. The workspace's header on top (`workspace`), then one row per project not archived, in the sidebar's order (its
 * categories'). Wide, each row is a channel row's size: the project's icon (its initials in pixels on its colour, `ProjectIcon`) and its whole
 * name (the name cut with an ellipsis says itself on hover), the mentions of me as a red count at its end, something
 * unread a bold name with a channel's pill at the edge; the chosen one on the sidebar's chosen plate. Compact, only the icons, their names in a tip on their right. A chevron switches between the two, kept per
 * person in this browser; a narrow window starts compact, a phone's drawer and the icon rail always are. From
 * `SEARCH_FROM` projects on, a field filters the wide list. Then Novo projeto and Todos os projetos. The arrows move
 * between the rows (one tab stop), ⌥⌘1…9 (Ctrl+Alt elsewhere) picks the Nth from anywhere but a field, a right click
 * or the ⋯ opens a project's menu (Abrir, Editar, Arquivar), and who manages channels drags a row to move its category.
 */

/** From how many projects the wide column has its search field. */
export const SEARCH_FROM = 9;

/** Below this width the column starts compact, until the person widens it (the sidebar beside it is 272px). */
const NARROW_QUERY = "(max-width: 1099px)";

/**
 * The column's mode for me: `compact` when forced (a phone's drawer, the icon rail), else my choice in this browser,
 * else compact in a narrow window. `toggle` is null where it is forced.
 */
export function useProjectColumn(forced: boolean) {
  const { me } = useOrg();
  const key = `${STORAGE_KEYS.projectColumn}.${me.user.id}`;
  const narrow = useMediaQuery(NARROW_QUERY);
  const [saved, setSaved] = useState(() => ({ key, mode: storage.get(key) }));
  if (saved.key !== key) setSaved({ key, mode: storage.get(key) });
  const chosen = saved.mode === "wide" || saved.mode === "compact" ? saved.mode : null;
  const compact = forced || (chosen ?? (narrow ? "compact" : "wide")) === "compact";
  const toggle = () => {
    const mode = compact ? "wide" : "compact";
    storage.set(key, mode);
    setSaved({ key, mode });
  };
  return { compact, toggle: forced ? null : toggle };
}

/** The Nth project's key, as this platform writes it: "⌥⌘1", "Ctrl+Alt+1". */
const jumpKey = (n: number) => (isApple() ? `⌥⌘${n}` : `Ctrl+Alt+${n}`);

/** ⌥⌘N (Ctrl+Alt+N elsewhere), by the physical key: with ⌥ held a Mac types another character. */
const jumpOf = (e: globalThis.KeyboardEvent) => {
  const mod = isApple() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || !e.altKey || e.shiftKey) return null;
  const n = /^Digit([1-9])$/.exec(e.code)?.[1];
  return n ? Number(n) : null;
};

/** What a row says to a screen reader after the project's name: its mentions of me, else that something is new. */
function useUnreadWords() {
  const { t } = useTranslation();
  return (u: ProjectUnread) =>
    u.mentions > 0 ? t("shell.unreadMentions", { count: u.mentions }) : u.unread ? t("projects.switcher.unread") : null;
}

/** A project's menu, from its ⋯ and a right click: its page, and for whoever may create tasks Editar and Arquivar. */
function useProjectActions(onEdit: (p: IssueProject) => void) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const toast = useToast();
  const action = useIssueProjectAction(org.id);
  const posts = can(org, "post");
  const open = (p: IssueProject) =>
    void navigate({ to: "/org/$orgId/projects/$projectId", params: { orgId: org.id, projectId: p.id } });
  const archive = (p: IssueProject) =>
    action.mutate(
      { type: "update", projectId: p.id, archived: true },
      { onError: (e) => toast.show(errorText(t, e), "error") },
    );
  return { posts, open, edit: onEdit, archive };
}

type DropMark = { id: string; where: "before" | "after" } | null;

export function ProjectRail({
  scope,
  compact,
  onToggle,
  onNewProject,
  onEditProject,
  workspace,
}: {
  scope: SidebarProject;
  /** The workspace's header on top of the column (its logo alone when compact): the level above the projects. */
  workspace: ReactNode;
  /** Only the project icons, their names in tips (`useProjectColumn`). */
  compact: boolean;
  /** Switches wide and compact; null where compact is forced. */
  onToggle: (() => void) | null;
  onNewProject: () => void;
  onEditProject: (p: IssueProject) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const orgId = org.id;
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const toast = useToast();
  const unreadWords = useUnreadWords();
  const actions = useProjectActions(onEditProject);
  const { projects, current, pick, unreadOf } = scope;
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const searches = !compact && projects.length >= SEARCH_FROM;
  const shown = searches && query.trim() ? projects.filter((p) => matchesWords(p.name, query)) : projects;
  // The one tab stop among the rows: the last one the arrows reached, else the chosen one, else the first shown.
  const [focusId, setFocusId] = useState<string | null>(null);
  const stop = shown.some((p) => p.id === focusId)
    ? focusId
    : shown.some((p) => p.id === current?.id)
      ? (current?.id ?? null)
      : (shown[0]?.id ?? null);

  // ⌥⌘1…9 from anywhere but a field: on Windows Ctrl+Alt is AltGr, which types characters (¹, ², @) there.
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const n = jumpOf(e);
      if (!n || e.defaultPrevented || typingInField(document.activeElement)) return;
      const p = projectsRef.current[n - 1];
      if (!p) return;
      e.preventDefault();
      pickRef.current(p.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Dragging a row moves its project's category among the categories (who manages channels; one with a category).
  const categories = useChannelCategories(orgId).data ?? [];
  const placeCategory = usePlaceChannelCategory(orgId);
  const arranges = can(org, "manage_channels");
  const dragged = useRef<string | null>(null);
  const [mark, setMark] = useState<DropMark>(null);
  const categoryOf = (id: string) => projects.find((p) => p.id === id)?.categoryId ?? null;
  const over = (e: DragEvent<HTMLElement>, id: string) => {
    const from = dragged.current;
    if (!from || from === id || !categoryOf(id)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const box = e.currentTarget.getBoundingClientRect();
    const where = e.clientY < box.top + box.height / 2 ? "before" : "after";
    if (mark?.id !== id || mark.where !== where) setMark({ id, where });
  };
  const drop = (e: DragEvent<HTMLElement>) => {
    const from = dragged.current;
    const m = mark;
    dragged.current = null;
    setMark(null);
    const moving = from && categoryOf(from);
    const target = m && categoryOf(m.id);
    if (!moving || !target) return;
    e.preventDefault();
    const i = categories.findIndex((c) => c.id === target);
    const before = m.where === "before" ? target : (categories[i + 1]?.id ?? null);
    if (before === moving) return;
    placeCategory.mutate(
      { categoryId: moving, beforeCategoryId: before },
      { onError: (err) => toast.show(errorText(t, err), "error") },
    );
  };

  if (!current && !scope.general) return null;

  const rows = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("[data-project-tile]") ?? []);
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? all.length - 1
          : (at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
    all[next]?.focus();
  };
  const onAll = /^\/org\/[^/]+\/projects\/?$/.test(path);
  const menuEntries = (p: IssueProject) =>
    entityMenu((): MenuEntry[] => [
      { kind: "header", label: p.name },
      { kind: "item", id: "open", label: t("projects.rail.open"), icon: "layers", run: () => actions.open(p) },
      ...(actions.posts
        ? ([
            { kind: "item", id: "edit", label: t("issues.projects.edit"), icon: "edit", run: () => actions.edit(p) },
            {
              kind: "item",
              id: "archive",
              label: t("issues.projects.archive"),
              icon: "archive",
              run: () => actions.archive(p),
            },
          ] satisfies MenuEntry[])
        : []),
    ]);
  // Compact, a control's name is in a tip on its right (over it, it would cover the one above).
  const tipped = (tip: ReactElement | string, control: ReactElement) =>
    compact ? (
      <Tip button side="right" look="ac-msg__tip project-rail__tip" tip={tip}>
        {control}
      </Tip>
    ) : (
      control
    );

  return (
    <div className="project-rail" data-compact={compact || undefined}>
      <div className="project-rail__top">{workspace}</div>
      {(onToggle || !compact) && (
        <div className="project-rail__head">
          {!compact && <span className="project-rail__title">{t("projects.rail.label")}</span>}
          {onToggle &&
            tipped(
              t(compact ? "projects.rail.expand" : "projects.rail.collapse"),
              <button
                type="button"
                className="project-rail__toggle"
                aria-label={t(compact ? "projects.rail.expand" : "projects.rail.collapse")}
                aria-expanded={!compact}
                title={compact ? undefined : t("projects.rail.collapse")}
                onClick={onToggle}
              >
                <Icon name={compact ? "chevronRight" : "chevronLeft"} size={16} />
              </button>,
            )}
        </div>
      )}
      {searches && (
        <div className="project-rail__search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={query}
            placeholder={t("projects.rail.search")}
            aria-label={t("projects.rail.search")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                rows()[0]?.focus();
              } else if (e.key === "Enter" && shown[0]) {
                e.preventDefault();
                pick(shown[0].id);
                setQuery("");
              }
            }}
          />
        </div>
      )}
      <ul ref={list} className="project-rail__list" aria-label={t("projects.rail.label")} onKeyDown={onKeyDown}>
        {/* Geral (addendum 2026-11-26): the whole workspace, above the projects; never edited, archived or deleted. */}
        <li className="project-rail__item" data-general="" data-active={scope.general || undefined}>
          {tipped(
            <span>{t("projects.general.label")}</span>,
            <button
              type="button"
              className="project-rail__tile"
              data-project-tile=""
              aria-label={t("projects.general.label")}
              aria-current={scope.general ? "true" : undefined}
              title={compact ? undefined : t("projects.general.hint")}
              tabIndex={stop === null || scope.general ? 0 : -1}
              onClick={() => pick(GENERAL_VIEW)}
            >
              <span className="project-rail__mark project-rail__mark--general" aria-hidden="true">
                <Icon name="home" size={compact ? 16 : 14} />
              </span>
              {!compact && (
                <span className="project-rail__name" aria-hidden="true">
                  {t("projects.general.label")}
                </span>
              )}
            </button>,
          )}
        </li>
        {shown.map((p) => {
          const n = projects.indexOf(p) + 1;
          const active = p.id === current?.id;
          const unread = unreadOf(p.id);
          const words = unreadWords(unread);
          const tones = ditherTones(p.color as AgentColor);
          const draggable = arranges && !!p.categoryId;
          const menu = menuEntries(p);
          return (
            <li
              key={p.id}
              className="project-rail__item"
              data-active={active || undefined}
              data-unread={(!active && unread.unread) || undefined}
              data-drop={mark?.id === p.id ? mark.where : undefined}
              onDragOver={(e) => over(e, p.id)}
              onDragLeave={() => mark?.id === p.id && setMark(null)}
              onDrop={drop}
              onDragEnd={() => {
                dragged.current = null;
                setMark(null);
              }}
              onContextMenu={menu.onContextMenu}
              onKeyDown={menu.onKeyDown}
            >
              {tipped(
                <span>
                  {p.name}
                  {n <= 9 && <span className="project-rail__key">{jumpKey(n)}</span>}
                </span>,
                <button
                  type="button"
                  className="project-rail__tile"
                  data-project-tile=""
                  aria-label={words ? `${p.name}, ${words}` : p.name}
                  aria-current={active ? "true" : undefined}
                  aria-keyshortcuts={n <= 9 ? (isApple() ? `Alt+Meta+${n}` : `Control+Alt+${n}`) : undefined}
                  // Wide, the name says itself where the row cuts it.
                  title={compact ? undefined : n <= 9 ? `${p.name} (${jumpKey(n)})` : p.name}
                  tabIndex={p.id === stop ? 0 : -1}
                  style={{ "--prj": tones[1] } as CSSProperties}
                  onFocus={() => setFocusId(p.id)}
                  onClick={() => pick(p.id)}
                  // The row drags, not its item: the desktop app keeps buttons that don't say so from dragging.
                  draggable={draggable || undefined}
                  onDragStart={
                    draggable
                      ? (e) => {
                          dragged.current = p.id;
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", p.name);
                        }
                      : undefined
                  }
                >
                  <ProjectIcon name={p.name} color={p.color} className="project-rail__mark" />
                  {!compact && (
                    <span className="project-rail__name" aria-hidden="true">
                      {p.name}
                    </span>
                  )}
                </button>,
              )}
              {unread.mentions > 0 && (
                <CountBadge className="project-rail__count" aria-hidden="true">
                  {badgeCount(unread.mentions)}
                </CountBadge>
              )}
              {!compact && (
                <Menu
                  label={t("projects.rail.menu", { name: p.name })}
                  align="start"
                  trigger={
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      icon="more"
                      tabIndex={-1}
                      className="project-rail__more"
                      aria-label={t("projects.rail.menu", { name: p.name })}
                    />
                  }
                >
                  <MenuItem icon="layers" onSelect={() => actions.open(p)}>
                    {t("projects.rail.open")}
                  </MenuItem>
                  {actions.posts && (
                    <MenuItem icon="edit" onSelect={() => actions.edit(p)}>
                      {t("issues.projects.edit")}
                    </MenuItem>
                  )}
                  {actions.posts && (
                    <MenuItem icon="archive" onSelect={() => actions.archive(p)}>
                      {t("issues.projects.archive")}
                    </MenuItem>
                  )}
                </Menu>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p className="project-rail__none">{t("projects.rail.noMatch")}</p>}
      <div className="project-rail__end">
        {can(org, "post") &&
          tipped(
            t("issues.projects.new"),
            <button
              type="button"
              className="project-rail__tile project-rail__tile--tool"
              aria-label={compact ? t("issues.projects.new") : undefined}
              onClick={onNewProject}
            >
              <span className="project-rail__mark" aria-hidden="true">
                <Icon name="plus" size={compact ? 16 : 14} />
              </span>
              {!compact && <span className="project-rail__name">{t("issues.projects.new")}</span>}
            </button>,
          )}
        {tipped(
          t("projects.all"),
          <button
            type="button"
            className="project-rail__tile project-rail__tile--tool"
            aria-label={compact ? t("projects.all") : undefined}
            aria-current={onAll ? "page" : undefined}
            onClick={() => void navigate({ to: "/org/$orgId/projects", params: { orgId } })}
          >
            <span className="project-rail__mark" aria-hidden="true">
              <Icon name="grid" size={compact ? 16 : 14} />
            </span>
            {!compact && <span className="project-rail__name">{t("projects.all")}</span>}
          </button>,
        )}
      </div>
    </div>
  );
}

/**
 * The sidebar's head with a project chosen (ADR 0171, addendum 2026-12-01): the project the sidebar below shows, its
 * icon and its name, and its ⋯ (Abrir projeto, Editar, Arquivar). Not a picker: the column picks. On the icon
 * rail, the icon alone opens the same menu.
 */
export function ProjectHeader({
  project,
  rail,
  onEditProject,
}: {
  project: IssueProject;
  rail: boolean;
  onEditProject: (p: IssueProject) => void;
}) {
  const { t } = useTranslation();
  const actions = useProjectActions(onEditProject);
  const menuLabel = t("projects.rail.headMenu", { name: project.name });
  const mark = <ProjectIcon name={project.name} color={project.color} className="sidebar__project-mark" />;
  return (
    <div className="sidebar__project">
      {!rail && mark}
      {!rail && (
        <span className="sidebar__project-name" title={project.name}>
          {project.name}
        </span>
      )}
      <Menu
        label={menuLabel}
        align={rail ? "start" : "end"}
        trigger={
          rail ? (
            <button type="button" className="sidebar__project-rail" aria-label={menuLabel} title={project.name}>
              {mark}
            </button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="more"
              className="sidebar__project-more"
              aria-label={menuLabel}
              title={menuLabel}
            />
          )
        }
      >
        <MenuItem icon="layers" onSelect={() => actions.open(project)}>
          {t("projects.rail.open")}
        </MenuItem>
        {actions.posts && (
          <MenuItem icon="edit" onSelect={() => actions.edit(project)}>
            {t("issues.projects.edit")}
          </MenuItem>
        )}
        {actions.posts && (
          <MenuItem icon="archive" onSelect={() => actions.archive(project)}>
            {t("issues.projects.archive")}
          </MenuItem>
        )}
      </Menu>
    </div>
  );
}
