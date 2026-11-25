import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

/*
 * The phone app's updates over the air, from this installation itself (the Expo Updates protocol, version 1): the app
 * asks `GET /api/app-updates/manifest` at each start with its platform and runtime version, and gets the newest update
 * published for them, or "nothing new". Its files come from `GET /api/app-updates/assets`. Public, as the app asks
 * before anyone signs in; it holds only the app's own code and pictures.
 *
 * Published by `deploy/publish-app.sh` (an `expo export` of apps/mobile) into `APP_UPDATES_DIR`:
 *   <dir>/<platform>/<runtimeVersion>/<update>/  metadata.json, expo-config.json, update.json and the exported files
 * The newest `<update>` (by name: a UTC time stamp) is the one served.
 */

const PLATFORMS = new Set(["android", "ios"]);
/** A runtime version or an update's folder: letters, digits, dots, dashes, underscores and plus. */
const SAFE = /^[\w.+-]{1,100}$/;

const CONTENT_TYPES: Record<string, string> = {
  bundle: "application/javascript",
  js: "application/javascript",
  hbc: "application/javascript",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  lottie: "application/json",
};

const contentType = (ext: string) => CONTENT_TYPES[ext.toLowerCase()] ?? "application/octet-stream";

interface ExportMetadata {
  fileMetadata: Record<string, { bundle: string; assets: { path: string; ext: string }[] }>;
}

interface Asset {
  hash: string;
  key: string;
  contentType: string;
  fileExtension?: string;
  url: string;
}

interface Manifest {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: Asset;
  assets: Asset[];
  metadata: Record<string, string>;
  extra: { expoClient?: unknown };
}

/** The newest update's folder for a platform and runtime version, or null. */
async function newestUpdate(root: string, platform: string, runtime: string): Promise<string | null> {
  try {
    const names = (await readdir(join(root, platform, runtime), { withFileTypes: true }))
      .filter((d) => d.isDirectory() && SAFE.test(d.name))
      .map((d) => d.name)
      .sort();
    return names.at(-1) ?? null;
  } catch {
    return null;
  }
}

/** A UUID from a hash (the protocol's ids are UUIDs): the hash's first 32 hex digits. */
const uuidOf = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

/** Manifests by update folder: an update never changes once published. */
const manifests = new Map<string, Manifest>();

async function manifestOf(
  root: string,
  platform: string,
  runtime: string,
  update: string,
  base: string,
): Promise<Manifest> {
  const dir = join(root, platform, runtime, update);
  const cached = manifests.get(`${dir}|${base}`);
  if (cached) return cached;
  const metadataRaw = await readFile(join(dir, "metadata.json"));
  const metadata = JSON.parse(metadataRaw.toString("utf8")) as ExportMetadata;
  const files = metadata.fileMetadata[platform];
  if (!files) throw new Error(`no ${platform} files in ${dir}`);
  const expoClient = JSON.parse(await readFile(join(dir, "expo-config.json"), "utf8")) as unknown;
  const info = JSON.parse(await readFile(join(dir, "update.json"), "utf8")) as { createdAt?: string };
  const asset = async (path: string, ext: string, launch = false): Promise<Asset> => {
    const body = await readFile(join(dir, path));
    const query = new URLSearchParams({ platform, runtime, update, file: path });
    return {
      hash: createHash("sha256").update(body).digest("base64url"),
      key: createHash("md5").update(body).digest("hex"),
      contentType: launch ? "application/javascript" : contentType(ext),
      ...(launch ? {} : { fileExtension: `.${ext}` }),
      url: `${base}/api/app-updates/assets?${query}`,
    };
  };
  const manifest: Manifest = {
    id: uuidOf(createHash("sha256").update(metadataRaw).update(update).digest("hex")),
    createdAt: info.createdAt ?? new Date((await stat(dir)).mtimeMs).toISOString(),
    runtimeVersion: runtime,
    launchAsset: await asset(files.bundle, "bundle", true),
    assets: await Promise.all(files.assets.map((a) => asset(a.path, a.ext))),
    metadata: {},
    extra: { expoClient },
  };
  manifests.set(`${dir}|${base}`, manifest);
  return manifest;
}

/** One multipart/mixed answer, as the protocol's clients read it: a manifest or a directive. */
function multipart(c: Context, name: "manifest" | "directive", body: unknown) {
  const boundary = `agentes-${crypto.randomUUID()}`;
  const text = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="${name}"`,
    "Content-Type: application/json; charset=utf-8",
    "",
    JSON.stringify(body),
    `--${boundary}`,
    'Content-Disposition: form-data; name="extensions"',
    "Content-Type: application/json",
    "",
    JSON.stringify({ assetRequestHeaders: {} }),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return c.body(text, 200, {
    "content-type": `multipart/mixed; boundary=${boundary}`,
    "expo-protocol-version": "1",
    "expo-sfv-version": "0",
    "cache-control": "private, max-age=0",
  });
}

export function registerAppUpdates(api: OpenAPIHono, options: { dir: string; publicUrl: string }) {
  const base = options.publicUrl.replace(/\/+$/, "");
  api.get("/app-updates/manifest", async (c) => {
    const platform = c.req.header("expo-platform") ?? c.req.query("platform") ?? "";
    const runtime = c.req.header("expo-runtime-version") ?? c.req.query("runtime-version") ?? "";
    if (!PLATFORMS.has(platform) || !SAFE.test(runtime)) return c.json({ error: "bad_request" }, 400);
    const update = await newestUpdate(options.dir, platform, runtime);
    if (!update) return multipart(c, "directive", { type: "noUpdateAvailable" });
    try {
      const manifest = await manifestOf(options.dir, platform, runtime, update, base);
      if (c.req.header("expo-current-update-id") === manifest.id) {
        return multipart(c, "directive", { type: "noUpdateAvailable" });
      }
      return multipart(c, "manifest", manifest);
    } catch {
      return c.json({ error: "update_unreadable" }, 500);
    }
  });
  api.get("/app-updates/assets", async (c) => {
    const { platform = "", runtime = "", update = "", file = "" } = c.req.query();
    if (!PLATFORMS.has(platform) || !SAFE.test(runtime) || !SAFE.test(update)) return c.text("Not found", 404);
    const dir = join(options.dir, platform, runtime, update);
    const path = normalize(join(dir, file));
    if (!file || !path.startsWith(dir + sep)) return c.text("Not found", 404);
    try {
      const body = await readFile(path);
      const ext = path.split(".").at(-1) ?? "";
      return c.body(body, 200, {
        "content-type": path.includes("/_expo/static/js/") ? "application/javascript" : contentType(ext),
        // An update's files never change: a new one is a new folder.
        "cache-control": "public, max-age=31536000, immutable",
      });
    } catch {
      return c.text("Not found", 404);
    }
  });
}
