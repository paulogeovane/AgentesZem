import type { IssueProject, WikiPageSummary } from "@agenteschat/client";
import { useIssueProjects, useWikiAction } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { itemsOfProject, projectOfNew } from "@agenteschat/client/lib/projects";
import { Button, ColorDot, Icon, Menu, MenuRadioGroup } from "@agenteschat/ui";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/**
 * The wiki's project filter (ADR 0171, addendum 2026-11-27), as `?project=` writes it: a project's id, `none` for the
 * pages of no project, absent for every page.
 */
export type WikiProjectFilter = string | undefined;

/** The value of the radio group for no filter: every page. */
const ALL = "*";
const NONE = "none";

/** The projects a page may go in: the ones not archived, by name as the server sends them. */
export function useWikiProjects() {
  const { org } = useOrg();
  const projects = useIssueProjects(org.id).data?.projects ?? [];
  return { projects, open: projects.filter((p) => !p.archived) };
}

/** The pages a filter shows (shared with the phone's wiki). */
export const pagesOfProject = <P extends Pick<WikiPageSummary, "projectId">>(pages: P[], filter: WikiProjectFilter) =>
  filter === undefined ? pages : itemsOfProject(pages, filter);

/** The project a new page goes in under this filter (none for "Todas" and "Sem projeto"). */
export const projectOfFilter = (filter: WikiProjectFilter) => projectOfNew(filter);

const options = (t: TFunction, projects: IssueProject[], withAll: boolean) => [
  ...(withAll ? [{ value: ALL, label: t("wiki.project.all"), leading: <Icon name="book" size={14} /> }] : []),
  { value: NONE, label: t("wiki.project.none"), leading: <ColorDot /> },
  ...projects.map((p) => ({ value: p.id, label: p.name, leading: <ColorDot color={p.color} /> })),
];

/** The wiki's side column: which pages it shows, every one, the ones of no project or a project's. */
export function WikiProjectPicker({
  value,
  onChange,
}: {
  value: WikiProjectFilter;
  onChange: (next: WikiProjectFilter) => void;
}) {
  const { t } = useTranslation();
  const { projects, open } = useWikiProjects();
  const chosen = value && value !== NONE ? projects.find((p) => p.id === value) : undefined;
  // A workspace with no project has nothing to choose: no picker.
  if (projects.length === 0 && value === undefined) return null;
  const label = value === undefined ? t("wiki.project.all") : value === NONE ? t("wiki.project.none") : chosen?.name;
  // An archived project stays in the list while it is the one shown.
  const listed = chosen?.archived ? [...open, chosen] : open;
  return (
    <Menu
      label={t("wiki.project.filter")}
      trigger={
        <Button
          size="sm"
          variant="ghost"
          className="wiki-nav__project"
          aria-label={`${t("wiki.project.label")}: ${label ?? ""}`}
        >
          {value === undefined ? <Icon name="book" size={14} /> : <ColorDot color={chosen?.color} />}
          <span className="wiki-nav__project-name">{label ?? t("wiki.project.none")}</span>
          <Icon name="chevronDown" size={14} />
        </Button>
      }
    >
      <MenuRadioGroup
        label={t("wiki.project.filter")}
        value={value ?? ALL}
        onValueChange={(v) => onChange(v === ALL ? undefined : v)}
        options={options(t, listed, true)}
      />
    </Menu>
  );
}

/**
 * A page's project, on its bar: its colour and name. Who edits the page moves it to another project's wiki or out of
 * any; for the others it only says where it is (nothing for a page of no project).
 */
export function WikiPageProject({ page, edits }: { page: WikiPageSummary; edits: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useWikiAction(org.id);
  const { projects, open } = useWikiProjects();
  const current = page.projectId ? projects.find((p) => p.id === page.projectId) : undefined;
  if (!edits) {
    if (!current) return null;
    return (
      <span className="wiki-project-chip" title={t("wiki.project.label")}>
        <ColorDot color={current.color} />
        {current.name}
      </span>
    );
  }
  if (projects.length === 0 && !current) return null;
  const listed = current?.archived ? [...open, current] : open;
  return (
    <Menu
      label={t("wiki.project.moveTitle")}
      trigger={
        <button
          type="button"
          className="wiki-project-chip wiki-project-chip--edit"
          title={t("wiki.project.moveTitle")}
          aria-label={`${t("wiki.project.move")}: ${current?.name ?? t("wiki.project.none")}`}
        >
          <ColorDot color={current?.color} />
          {current?.name ?? t("wiki.project.none")}
          <Icon name="chevronDown" size={14} />
        </button>
      }
    >
      <MenuRadioGroup
        label={t("wiki.project.move")}
        value={page.projectId ?? NONE}
        onValueChange={(v) => {
          const projectId = v === NONE ? null : v;
          if (projectId === (page.projectId ?? null)) return;
          action.mutate(
            { type: "project", slug: page.slug, projectId },
            {
              onSuccess: () => {
                const name = projects.find((p) => p.id === projectId)?.name;
                toast.show(name ? t("wiki.project.moved", { name }) : t("wiki.project.unfiled"));
              },
              onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
            },
          );
        }}
        options={options(t, listed, false)}
      />
    </Menu>
  );
}

/** A new page's project, on its bar while it is written: where it will be saved (nothing for none). */
export function WikiNewPageProject({ projectId }: { projectId: string | null }) {
  const { t } = useTranslation();
  const { projects } = useWikiProjects();
  const project = projectId ? projects.find((p) => p.id === projectId) : undefined;
  if (!project) return null;
  return (
    <span className="wiki-project-chip" title={t("wiki.project.newHere", { name: project.name })}>
      <ColorDot color={project.color} />
      {project.name}
    </span>
  );
}
