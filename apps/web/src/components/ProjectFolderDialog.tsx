import type { IssueProject, ProjectFolder } from "@zemagent/client";
import { useMachineFolders, useMachines, useSetProjectFolder } from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, EmptyState, Field, Icon, Select } from "@zemagent/ui";
import { useEffect, useState } from "react";
import "./project-folder.css";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/** The folder above `path` and the folder inside it named `name`, on Windows or elsewhere. */
const joinPath = (path: string, name: string) => {
  const sep = /^[A-Za-z]:\\/.test(path) || path.includes("\\") ? "\\" : "/";
  return path.endsWith(sep) ? `${path}${name}` : `${path}${sep}${name}`;
};

/** Each folder from the top down to `path`, to go back to one in a click. */
function crumbsOf(path: string): { name: string; path: string }[] {
  const win = /^[A-Za-z]:\\/.test(path);
  const sep = win ? "\\" : "/";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const out: { name: string; path: string }[] = [];
  let at = win ? "" : "/";
  if (!win) out.push({ name: "/", path: "/" });
  parts.forEach((p, i) => {
    at = win ? (i === 0 ? `${p}${sep}` : joinPath(at, p)) : joinPath(at, p);
    out.push({ name: p, path: at });
  });
  return out;
}

/**
 * "Pasta do projeto" (addendum 2026-11-26): the person browses the folders of a computer they connected and picks the
 * one where the project's code lives. Picking it allows it there for the agents on that computer; turns in the
 * project's channels then start in it. Mounted while open.
 */
export function ProjectFolderDialog({
  project,
  onPick,
  onClose,
}: {
  /** The project whose folder this saves; with `onPick` (a project not created yet) only the folder it starts at. */
  project: Pick<IssueProject, "id" | "folder"> | { id?: undefined; folder: ProjectFolder | null };
  /** "Novo projeto": the folder picked goes back to the form, saved once the project is created. */
  onPick?: (folder: ProjectFolder | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const machines = useMachines(org.id).data ?? [];
  const mine = machines.filter((m) => m.kind !== "managed" && m.pairedBy?.id === me.user.id);
  const current = project.folder ?? null;
  const [machineId, setMachineId] = useState<string | null>(
    current && mine.some((m) => m.id === current.machineId) ? current.machineId : null,
  );
  const chosen = mine.find((m) => m.id === machineId) ?? (mine.length === 1 ? mine[0] : undefined);
  const [path, setPath] = useState<string | null>(current?.path ?? null);
  const [address, setAddress] = useState(current?.path ?? "");
  const [history, setHistory] = useState<string[]>([]);
  const [hidden, setHidden] = useState(false);
  const folders = useMachineFolders(org.id, chosen?.online ? chosen.id : null, path, hidden);
  const save = useSetProjectFolder(org.id);
  const here = folders.data?.path ?? null;
  const failed = (e: unknown) => toast.show(errorText(t, e), "error");
  const pick = () => {
    if (!chosen || !here) return;
    if (onPick || !project.id) {
      onPick?.({ machineId: chosen.id, path: here });
      return onClose();
    }
    save.mutate(
      { projectId: project.id, folder: { machineId: chosen.id, path: here } },
      {
        onSuccess: () => {
          toast.show(t("projects.folder.saved", { path: here }), "success");
          onClose();
        },
        onError: failed,
      },
    );
  };
  const clear = () => {
    if (onPick || !project.id) {
      onPick?.(null);
      return onClose();
    }
    save.mutate(
      { projectId: project.id, folder: null },
      {
        onSuccess: () => onClose(),
        onError: failed,
      },
    );
  };
  const go = (to: string | null) => {
    if (here && to !== here) setHistory((h) => [...h.slice(-49), here]);
    setPath(to);
  };
  const back = () => {
    const prev = history.at(-1);
    if (prev === undefined) return;
    setHistory((h) => h.slice(0, -1));
    setPath(prev);
  };
  // The address shows where the list is, once it answered; a typed one that failed stays to be fixed.
  useEffect(() => {
    if (folders.data?.path) setAddress(folders.data.path);
  }, [folders.data?.path]);
  const crumbs = here ? crumbsOf(here) : [];
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("projects.folder.title")}
      closeLabel={t("common.close")}
      width={640}
    >
      <DialogBody>
        <p className="small muted">{t("projects.folder.lead")}</p>
        {current && (
          <p className="small">
            {t("projects.folder.current")} <code>{current.path}</code>
          </p>
        )}
        {mine.length === 0 ? (
          <EmptyState title={t("projects.folder.noComputer")} />
        ) : (
          <>
            {mine.length > 1 && (
              <Field label={t("projects.folder.computer")} id="project-folder-machine">
                <Select
                  value={chosen?.id ?? ""}
                  onValueChange={(v) => {
                    setMachineId(v);
                    go(null);
                  }}
                  options={[
                    ...(chosen ? [] : [{ value: "", label: t("projects.folder.pickComputer") }]),
                    ...mine.map((m) => ({
                      value: m.id,
                      label: m.online ? m.name : t("projects.folder.offlineMark", { name: m.name }),
                    })),
                  ]}
                />
              </Field>
            )}
            {chosen && !chosen.online && <p className="small muted">{t("projects.folder.offline")}</p>}
            {chosen?.online && (
              <div className="pfolder">
                <form
                  className="pfolder__bar"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const to = address.trim();
                    if (to) go(to);
                  }}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="chevronLeft"
                    iconOnly
                    aria-label={t("projects.folder.back")}
                    disabled={history.length === 0}
                    onClick={back}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="arrowUp"
                    iconOnly
                    aria-label={t("projects.folder.up")}
                    disabled={!folders.data?.parent}
                    onClick={() => go(folders.data?.parent ?? null)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="home"
                    iconOnly
                    aria-label={t("projects.folder.home")}
                    onClick={() => go(folders.data?.home ?? null)}
                  />
                  <input
                    className="pfolder__address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder={t("projects.folder.typePath")}
                    aria-label={t("projects.folder.typePath")}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="ghost"
                    icon="arrowRight"
                    iconOnly
                    aria-label={t("projects.folder.go")}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="refresh"
                    iconOnly
                    aria-label={t("projects.folder.refresh")}
                    onClick={() => void folders.refetch()}
                  />
                </form>
                {crumbs.length > 0 && (
                  <nav className="pfolder__crumbs" aria-label={t("projects.folder.title")}>
                    {crumbs.map((c, i) => (
                      <span key={c.path} className="pfolder__crumb">
                        {i > 0 && <Icon name="chevronRight" size={14} />}
                        <button type="button" onClick={() => go(c.path)} disabled={c.path === here}>
                          {c.name}
                        </button>
                      </span>
                    ))}
                  </nav>
                )}
                <div className="pfolder__list" role="listbox" aria-label={here ?? ""}>
                  {folders.isError ? (
                    <p className="pfolder__note pfolder__note--error">{errorText(t, folders.error)}</p>
                  ) : folders.isLoading ? (
                    <p className="pfolder__note">{t("projects.folder.loading")}</p>
                  ) : (folders.data?.dirs.length ?? 0) === 0 ? (
                    <p className="pfolder__note">{t("projects.folder.empty")}</p>
                  ) : (
                    folders.data?.dirs.map((name) => (
                      <button
                        key={name}
                        type="button"
                        role="option"
                        aria-selected={false}
                        className="pfolder__row"
                        onClick={() => here && go(joinPath(here, name))}
                      >
                        <Icon name="drive" size={16} />
                        <span className="pfolder__name">{name}</span>
                        <Icon name="chevronRight" size={14} />
                      </button>
                    ))
                  )}
                </div>
                <div className="pfolder__foot">
                  <label className="pfolder__hidden">
                    <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
                    {t("projects.folder.hidden")}
                  </label>
                  {folders.data && <span>{t("projects.folder.count", { count: folders.data.dirs.length })}</span>}
                </div>
                {here && (
                  <div className="pfolder__picked">
                    <span>{t("projects.folder.picked")}</span>
                    <code>{here}</code>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        {current && (
          <Button type="button" icon="trash" onClick={clear} disabled={save.isPending}>
            {t("projects.folder.clear")}
          </Button>
        )}
        <Button type="button" onClick={onClose} disabled={save.isPending}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          onClick={pick}
          disabled={!here || !chosen?.online || save.isPending}
          loading={save.isPending}
        >
          {t("projects.folder.use")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
