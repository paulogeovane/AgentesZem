import type { IssueProject } from "@zemagent/client";
import { useMachineFolders, useMachines, useSetProjectFolder } from "@zemagent/client";
import { errorText } from "@zemagent/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, EmptyState, Field, Icon, Input, Select } from "@zemagent/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/** The folder above `path` and the folder inside it named `name`, on Windows or elsewhere. */
const joinPath = (path: string, name: string) => {
  const sep = /^[A-Za-z]:\\/.test(path) || path.includes("\\") ? "\\" : "/";
  return path.endsWith(sep) ? `${path}${name}` : `${path}${sep}${name}`;
};

/**
 * "Pasta do projeto" (addendum 2026-11-26): the person browses the folders of a computer they connected and picks the
 * one where the project's code lives. Picking it allows it there for the agents on that computer; turns in the
 * project's channels then start in it. Mounted while open.
 */
export function ProjectFolderDialog({ project, onClose }: { project: IssueProject; onClose: () => void }) {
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
  const [typed, setTyped] = useState("");
  const [hidden, setHidden] = useState(false);
  const folders = useMachineFolders(org.id, chosen?.online ? chosen.id : null, path, hidden);
  const save = useSetProjectFolder(org.id);
  const here = folders.data?.path ?? null;
  const failed = (e: unknown) => toast.show(errorText(t, e), "error");
  const pick = () => {
    if (!chosen || !here) return;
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
  const clear = () =>
    save.mutate(
      { projectId: project.id, folder: null },
      {
        onSuccess: () => onClose(),
        onError: failed,
      },
    );
  const go = (to: string | null) => {
    setPath(to);
    setTyped("");
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("projects.folder.title")}
      closeLabel={t("common.close")}
      width={560}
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
              <div className="project-folder">
                <div className="project-folder__bar">
                  <Button
                    icon="arrowUp"
                    variant="ghost"
                    disabled={!folders.data?.parent}
                    onClick={() => go(folders.data?.parent ?? null)}
                  >
                    {t("projects.folder.up")}
                  </Button>
                  <Button icon="home" variant="ghost" onClick={() => go(folders.data?.home ?? null)}>
                    {t("projects.folder.home")}
                  </Button>
                  <Button icon="refresh" variant="ghost" onClick={() => void folders.refetch()}>
                    {t("projects.folder.refresh")}
                  </Button>
                  <label className="project-folder__hidden small">
                    <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{" "}
                    {t("projects.folder.hidden")}
                  </label>
                </div>
                <form
                  className="project-folder__go"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (typed.trim()) go(typed.trim());
                  }}
                >
                  <Input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder={here ?? t("projects.folder.typePath")}
                    aria-label={t("projects.folder.typePath")}
                    autoComplete="off"
                  />
                  <Button type="submit" disabled={!typed.trim()}>
                    {t("projects.folder.go")}
                  </Button>
                </form>
                <p className="project-folder__here">
                  <Icon name="drive" size={16} /> <code>{here ?? "…"}</code>
                </p>
                {folders.isError ? (
                  <p className="small muted">{errorText(t, folders.error)}</p>
                ) : folders.isLoading ? (
                  <p className="small muted">{t("projects.folder.loading")}</p>
                ) : (folders.data?.dirs.length ?? 0) === 0 ? (
                  <p className="small muted">{t("projects.folder.empty")}</p>
                ) : (
                  <ul className="project-folder__list">
                    {folders.data?.dirs.map((name) => (
                      <li key={name}>
                        <button
                          type="button"
                          className="project-folder__dir"
                          onClick={() => here && go(joinPath(here, name))}
                        >
                          <Icon name="drive" size={16} />
                          <span>{name}</span>
                          <Icon name="chevronRight" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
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
