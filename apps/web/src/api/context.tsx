import { type ApiClient, ApiProvider as SharedApiProvider } from "@zemagent/client";
import { playAgentReaction } from "@zemagent/ui";
import type { ReactNode } from "react";

export { useApi } from "@zemagent/client";

/** The shared provider with the web's effects (an agent's face on 👍/👎). */
export function ApiProvider({ client, children }: { client: ApiClient; children: ReactNode }) {
  return (
    <SharedApiProvider client={client} onAgentReaction={playAgentReaction}>
      {children}
    </SharedApiProvider>
  );
}
