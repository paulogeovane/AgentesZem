import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerAppUpdates } from "../src/routes/app-updates";

function published() {
  const root = mkdtempSync(join(tmpdir(), "app-updates-"));
  const dir = join(root, "android", "1.0.0-native.1", "20261125T150000Z");
  mkdirSync(join(dir, "_expo/static/js/android"), { recursive: true });
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "_expo/static/js/android/entry-1.hbc"), "bundle");
  writeFileSync(join(dir, "assets/abc"), "png");
  writeFileSync(
    join(dir, "metadata.json"),
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        android: { bundle: "_expo/static/js/android/entry-1.hbc", assets: [{ path: "assets/abc", ext: "png" }] },
      },
    }),
  );
  writeFileSync(join(dir, "expo-config.json"), JSON.stringify({ name: "agentes" }));
  writeFileSync(join(dir, "update.json"), JSON.stringify({ createdAt: "2026-11-25T15:00:00.000Z" }));
  const api = new OpenAPIHono();
  registerAppUpdates(api, { dir: root, publicUrl: "https://chat.example/" });
  return api;
}

const ask = (api: OpenAPIHono, headers: Record<string, string>) =>
  api.request("/app-updates/manifest", { headers: { "expo-protocol-version": "1", ...headers } });

test("the newest update for the app's platform and runtime, its files served from here", async () => {
  const api = published();
  const res = await ask(api, { "expo-platform": "android", "expo-runtime-version": "1.0.0-native.1" });
  expect(res.status).toBe(200);
  expect(res.headers.get("expo-protocol-version")).toBe("1");
  const body = await res.text();
  expect(body).toContain('name="manifest"');
  const manifest = JSON.parse(body.split("\r\n")[4] ?? "{}");
  expect(manifest.runtimeVersion).toBe("1.0.0-native.1");
  expect(manifest.extra.expoClient).toEqual({ name: "agentes" });
  expect(manifest.launchAsset.url).toStartWith("https://chat.example/api/app-updates/assets?");
  expect(manifest.assets[0].fileExtension).toBe(".png");
  const file = await api.request(
    new URL(manifest.assets[0].url).pathname.replace("/api", "") + new URL(manifest.assets[0].url).search,
  );
  expect(await file.text()).toBe("png");
  // The same update again: nothing new.
  const again = await ask(api, {
    "expo-platform": "android",
    "expo-runtime-version": "1.0.0-native.1",
    "expo-current-update-id": manifest.id,
  });
  expect(await again.text()).toContain("noUpdateAvailable");
});

test("another native side gets nothing, and no file outside an update is served", async () => {
  const api = published();
  const other = await ask(api, { "expo-platform": "android", "expo-runtime-version": "2.0.0-native.1" });
  expect(await other.text()).toContain("noUpdateAvailable");
  const bad = await ask(api, { "expo-platform": "android", "expo-runtime-version": "../x" });
  expect(bad.status).toBe(400);
  const outside = await api.request(
    "/app-updates/assets?platform=android&runtime=1.0.0-native.1&update=20261125T150000Z&file=../../../../etc/passwd",
  );
  expect(outside.status).toBe(404);
});
