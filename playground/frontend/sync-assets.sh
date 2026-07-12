#!/bin/bash
#
# Regenerate the copied/generated frontend assets on a fresh machine.
#
# These files are NOT checked into git (see ../../.gitignore). They are copied
# from three sources:
#   1. the Flutter web SDK        (flutter.js, canvaskit/)
#   2. the dartpad_ui package      (require.js, frame/assets)
#   3. the dart_services artifacts (artifacts/dart_sdk.js, artifacts/flutter_web.js)
#
# PREREQUISITE: the backend artifacts must already be built, i.e. you have run
# the grind steps in playground/backend/pkgs/dart_services:
#   dart run tool/grind.dart update-pub-dependencies
#   dart run tool/grind.dart build-project-templates
#   dart run tool/grind.dart                       # build-storage-artifacts
#   # then restore the AMD dart_sdk.js (see README Step 6a)
#
set -euo pipefail

FRONTEND="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$FRONTEND/../backend/pkgs/dart_services"
ARTIFACTS="$BACKEND/artifacts"
DARTPAD_UI="$FRONTEND/../backend/pkgs/dartpad_ui/web"

# Resolve the Flutter web SDK path from whichever flutter is on PATH.
FLUTTER_ROOT="$(flutter --version --machine | python3 -c 'import sys,json;print(json.load(sys.stdin)["flutterRoot"])')"
FLUTTER_WEB_SDK="$FLUTTER_ROOT/bin/cache/flutter_web_sdk"

echo "Flutter web SDK: $FLUTTER_WEB_SDK"

# --- sanity checks -----------------------------------------------------------
[ -f "$ARTIFACTS/dart_sdk.js" ]    || { echo "ERROR: $ARTIFACTS/dart_sdk.js missing — build backend artifacts first"; exit 1; }
[ -f "$ARTIFACTS/flutter_web.js" ] || { echo "ERROR: $ARTIFACTS/flutter_web.js missing — build backend artifacts first"; exit 1; }
head -c 8 "$ARTIFACTS/dart_sdk.js" | grep -q "^define(" \
  || { echo "ERROR: artifacts/dart_sdk.js is not the AMD build — restore it (README Step 6a) before syncing"; exit 1; }

# --- 1. Flutter engine bootstrap + CanvasKit ---------------------------------
cp "$FLUTTER_WEB_SDK/flutter_js/flutter.js"   "$FRONTEND/flutter.js"
mkdir -p "$FRONTEND/canvaskit"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.js"   "$FRONTEND/canvaskit/"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.wasm" "$FRONTEND/canvaskit/"

# --- 2. AMD loader + Flutter asset manifest (from dartpad_ui) -----------------
cp "$DARTPAD_UI/require.js" "$FRONTEND/require.js"
rm -rf "$FRONTEND/frame/assets"
mkdir -p "$FRONTEND/frame"
cp -R "$DARTPAD_UI/frame/assets" "$FRONTEND/frame/assets"

# --- 3. Same-origin copies of the DDC artifacts ------------------------------
mkdir -p "$FRONTEND/artifacts"
cp "$ARTIFACTS/dart_sdk.js"        "$FRONTEND/artifacts/"
cp "$ARTIFACTS/dart_sdk.js.map"    "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/flutter_web.js"     "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web.js.map" "$FRONTEND/artifacts/" 2>/dev/null || true

echo "Frontend assets synced."
