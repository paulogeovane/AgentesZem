import { useDriveArrange } from "@agenteschat/client";
import { Button, Dialog, DialogBody, DialogFooter, Field, Locked, Select } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { NO_PROJECT, useProjectFilter } from "@/components/ProjectFilter";
import { useToast } from "@/lib/toast";

/*
 * A task project's Drive (ADR 0171, addendum 2026-11-28): the files and folders at the Drive's top level are filed
 * under a project, or none; what is inside a folder follows that folder. Who may arrange an item changes its project
 * here; nobody sees anything more for it.
 */

/** Top-level items to file, with the project they are in now (null for none, or when they differ). */
export interface DriveProjectTarget {
  files: string[];
  folders: string[];
  current: string | null;
}

/** "Projeto…": the project the items go in, "Sem projeto" first, then each project not archived. */
export function DriveProjectDialog({ target, onClose }: { target: DriveProjectTarget | null; onClose: () => void }) {
  if (!target) return null;
  return <ProjectChoice target={target} onClose={onClose} />;
}

function ProjectChoice({ target, onClose }: { target: DriveProjectTarget; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const arrange = useDriveArrange(org.id);
  const { open, projects } = useProjectFilter(undefined);
  const [picked, setPicked] = useState(target.current ?? NO_PROJECT);
  const current = target.current ? projects.find((p) => p.id === target.current) : undefined;
  // An archived project stays in the list while the items are in it.
  const listed = current?.archived ? [...open, current] : open;
  const count = target.files.length + target.folders.length;
  const save = () => {
    const projectId = picked === NO_PROJECT ? null : picked;
    arrange.setProject.mutate(
      { files: target.files, folders: target.folders, projectId },
      {
        onSuccess: () => {
          const name = projects.find((p) => p.id === projectId)?.name;
          toast.show(name ? t("drive.project.moved", { count, name }) : t("drive.project.unfiled", { count }));
          onClose();
        },
      },
    );
  };
  const pending = arrange.setProject.isPending;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !pending && onClose()}
      title={t("drive.project.title")}
      description={t("drive.project.hint")}
      closeLabel={t("common.close")}
      width={440}
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Locked when={pending}>
          <DialogBody>
            <Field label={t("drive.project.field")} id="drive-project">
              <Select
                value={picked}
                onValueChange={setPicked}
                options={[
                  { value: NO_PROJECT, label: t("projects.filter.none") },
                  ...listed.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </Field>
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button onClick={onClose} disabled={pending}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={pending}
            disabled={pending || picked === (target.current ?? NO_PROJECT)}
          >
            {t("drive.project.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
