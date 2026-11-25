import * as Updates from "expo-updates";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";

/**
 * Verificar atualização (apps/server/src/routes/app-updates.ts): asks the installation's own server for a newer update
 * of the app's code now, instead of waiting for the next start; when there is one it downloads it and restarts the app
 * on it. Only where updates are on (a release build, not the development one).
 */
export function useAppUpdate() {
  const { t } = useTranslation();
  const toast = useToast();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const found = await Updates.checkForUpdateAsync();
      if (!found.isAvailable) {
        toast({ title: t("mobile.me.updateLatest"), icon: "check" });
        return;
      }
      await Updates.fetchUpdateAsync();
      toast({ title: t("mobile.me.updateRestarting") });
      await Updates.reloadAsync();
    } catch {
      toast({ title: t("mobile.me.updateFailed"), icon: "x" });
    } finally {
      setChecking(false);
    }
  };
  return { enabled: Updates.isEnabled, checking, check };
}
