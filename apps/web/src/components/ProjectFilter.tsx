import type { IssueProject } from "@agenteschat/client";
import { useIssueProjects } from "@agenteschat/client";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { Button, ColorDot, cx, Icon, Menu, MenuRadioGroup } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "./org-context";

/*
 * A page's project (ADR 0171, addendum 2026-11-28: everything in the sidebar follows the selected project). Início,
 * Threads, Drive and Equipe read `?project=` as the wiki and the board do: a project's id, `none` (where a page has
 * things of no project) for those, absent for the whole workspace. The sidebar's links carry the selected project, and
 * each page's picker reaches the rest.
 */

/** `?project=` as a page's route reads it. */
export type ProjectFilterValue = string | undefined;

/** The value of "of no project". */
export const NO_PROJECT = "none";
/** The radio group's value for the whole workspace. */
const ALL = "*";

/** A route's `validateSearch` part: `?project=` kept when it is a word. */
export const projectSearch = (search: Record<string, unknown>): { project?: string } =>
  typeof search.project === "string" && search.project ? { project: search.project } : {};

/** A link's search that keeps the chosen project. */
export const keepProjectSearch = (project: ProjectFilterValue) => (project ? { project } : {});

/**
 * The workspace's projects for a page's picker: none in a personal workspace (ADR 0159), so its pages are as before.
 * `project`: the one `value` names (archived ones too, while one is shown), undefined for all or none.
 */
export function useProjectFilter(value: ProjectFilterValue) {
  const { org } = useOrg();
  const all = useIssueProjects(org.id).data?.projects;
  const projects = isPersonal(org) ? [] : (all ?? []);
  const project = value && value !== NO_PROJECT ? projects.find((p) => p.id === value) : undefined;
  return { projects, open: projects.filter((p) => !p.archived), project, loaded: all !== undefined };
}

/** What a filter's value says: the project's name, "Sem projeto", or the whole workspace. */
export function useProjectFilterLabel(value: ProjectFilterValue, allLabel?: string) {
  const { t } = useTranslation();
  const { project } = useProjectFilter(value);
  if (value === undefined) return allLabel ?? t("projects.filter.all");
  if (value === NO_PROJECT) return t("projects.filter.none");
  return project?.name ?? t("projects.filter.gone");
}

/**
 * A page's project picker: the whole workspace (`allLabel`, "Todo o workspace" by default), "Sem projeto" where the page
 * has things of none (`withNone`), then each project not archived with its colour. Nothing in a workspace with no project
 * (or a personal one), unless a project is still in the address.
 */
export function ProjectFilterPicker({
  value,
  onChange,
  withNone = false,
  allLabel,
  className,
}: {
  value: ProjectFilterValue;
  onChange: (next: ProjectFilterValue) => void;
  withNone?: boolean;
  allLabel?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { projects, open, project } = useProjectFilter(value);
  const label = useProjectFilterLabel(value, allLabel);
  if (projects.length === 0 && value === undefined) return null;
  // An archived project stays in the list while it is the one shown.
  const listed: IssueProject[] = project?.archived ? [...open, project] : open;
  const options = [
    { value: ALL, label: allLabel ?? t("projects.filter.all"), leading: <Icon name="layers" size={14} /> },
    ...(withNone ? [{ value: NO_PROJECT, label: t("projects.filter.none"), leading: <ColorDot /> }] : []),
    ...listed.map((p) => ({ value: p.id, label: p.name, leading: <ColorDot color={p.color} /> })),
  ];
  return (
    <Menu
      label={t("projects.filter.menu")}
      trigger={
        <Button
          size="sm"
          variant="ghost"
          className={cx("project-filter", className)}
          aria-label={`${t("projects.filter.label")}: ${label}`}
        >
          {value === undefined ? <Icon name="layers" size={14} /> : <ColorDot color={project?.color} />}
          <span className="project-filter__name">{label}</span>
          <Icon name="chevronDown" size={14} />
        </Button>
      }
    >
      <MenuRadioGroup
        label={t("projects.filter.menu")}
        value={value ?? ALL}
        onValueChange={(v) => onChange(v === ALL ? undefined : v)}
        options={options}
      />
    </Menu>
  );
}
