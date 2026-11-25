#!/usr/bin/env bash
# Publishes the phone app's code as an update over the air (apps/server/src/routes/app-updates.ts): phones with a
# build of the same native side (`runtimeVersion` in apps/mobile/app.config.ts) open it at their next start. No new
# install, no store. A change to the native side (a native package, a config plugin) needs a new build instead, and
# NATIVE raised in app.config.ts.
#
#   deploy/publish-app.sh                 # Android, the preview build
#   PLATFORM=ios deploy/publish-app.sh
#
# Settings (environment): UPDATES_DIR (the folder the server serves, mounted at /data/app-updates), API_URL (the
# server the app opens), VARIANT (the build's variant), KEEP (how many updates to keep per runtime version).
set -euo pipefail
cd "$(dirname "$0")/../apps/mobile"
PLATFORM=${PLATFORM:-android}
VARIANT=${VARIANT:-preview}
API_URL=${API_URL:-https://chat.pg.dev.br}
UPDATES_DIR=${UPDATES_DIR:-$HOME/agentes-server/app-updates}
KEEP=${KEEP:-5}
export PATH="$HOME/.bun/bin:$PATH" APP_PLATFORM="$PLATFORM" APP_VARIANT="$VARIANT" EXPO_PUBLIC_API_URL="$API_URL"

# The app's config as the build has it: its runtime version names the folder, and the update carries it.
config=$(mktemp)
out=$(mktemp -d)
trap 'rm -rf "$config" "$out"' EXIT
bun x expo config --type public --json > "$config"
runtime=$(bun -e "console.log(JSON.parse(require('fs').readFileSync('$config','utf8')).runtimeVersion ?? '')")
[ -n "$runtime" ] || { echo "no runtimeVersion in app.config.ts" >&2; exit 1; }

echo "== exporting $PLATFORM ($VARIANT, runtime $runtime, $(git log --oneline -1))"
bun x expo export --platform "$PLATFORM" --output-dir "$out" > /dev/null
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dest="$UPDATES_DIR/$PLATFORM/$runtime/$stamp"
mkdir -p "$dest"
cp -r "$out"/. "$dest"/
cp "$config" "$dest/expo-config.json"
printf '{"createdAt":"%s","commit":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$(git rev-parse HEAD)" > "$dest/update.json"
chmod -R a+rX "$dest"

# The newest KEEP updates stay (a phone that downloaded one keeps its files; the server only serves the newest).
ls -1d "$UPDATES_DIR/$PLATFORM/$runtime"/*/ 2>/dev/null | sort | head -n -"$KEEP" | xargs -r rm -rf

echo "== published: $dest"
curl -fsS -o /dev/null -w "manifest: %{http_code}\n" \
  -H "expo-platform: $PLATFORM" -H "expo-runtime-version: $runtime" -H "expo-protocol-version: 1" \
  "$API_URL/api/app-updates/manifest" || echo "the server doesn't answer the manifest yet (deployed?)"
