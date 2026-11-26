import type { ScreenKind } from "@zemagent/client";
import type { IconName } from "@zemagent/ui";

// The cards' words by screen, shared with the phone (`@zemagent/client/lib/browser-card`).
export { screenT } from "@zemagent/client/lib/browser-card";

export const screenIcon = (screen: ScreenKind): IconName => (screen === "desktop" ? "computer" : "globe");
