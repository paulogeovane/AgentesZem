import { describe, expect, test } from "bun:test";
import { createProjectWithChannel, projectChannelName } from "../src/lib/projects";

function fakeApi(channelFails: boolean) {
  const deleted: string[] = [];
  const api = {
    issues: {
      createProject: async () => ({
        id: "p1",
        name: "Obra",
        color: "indigo",
        archived: false,
        open: 0,
        categoryId: "cat1",
      }),
      updateProject: async () => ({}),
      deleteProject: async (_org: string, id: string) => void deleted.push(id),
      setProjectFolder: async () => null,
    },
    chat: {
      createChannel: async () => {
        if (channelFails) throw Object.assign(new Error("taken"), { status: 409 });
        return { id: "c1" };
      },
    },
  };
  return { api: api as never, deleted };
}

describe("createProjectWithChannel", () => {
  test("a channel name that is taken takes the new project back", async () => {
    const { api, deleted } = fakeApi(true);
    await expect(
      createProjectWithChannel(api, "o", { name: "Obra", color: "indigo", channelName: "obra" }),
    ).rejects.toThrow("taken");
    expect(deleted).toEqual(["p1"]);
  });
  test("its channel becomes its main channel", async () => {
    const { api, deleted } = fakeApi(false);
    const p = await createProjectWithChannel(api, "o", { name: "Obra", color: "indigo", channelName: "obra" });
    expect(p.workChannelId).toBe("c1");
    expect(deleted).toEqual([]);
  });
  test("the channel name comes from the project's", () => {
    expect(projectChannelName(" Mercado Ana ")).toBe("mercado-ana");
  });
});
