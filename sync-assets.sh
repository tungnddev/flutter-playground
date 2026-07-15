#!/bin/bash
#
# Sync the generated/copied assets into the frontend directory.
#
# This script does NOT build anything. It only copies files. Build the DDC
# artifacts first with the grind tool:
#
#     cd backend/pkgs/dart_services
#     dart run tool/grind.dart          # build-storage-artifacts (default task)
#
# ...then run this script from the repo root to publish those artifacts (plus
# the Flutter engine / CanvasKit assets) into frontend/.
#
# What this script does:
#   1. Restores the AMD-format dart_sdk.js from flutter_web_sdk (the grind build
#      overwrites it with an incompatible format — see README "How it works").
#   2. Copies the required static assets into the frontend directory:
#      - flutter.js, canvaskit/  (Flutter engine bootstrap + CanvasKit renderer)
#      - require.js, frame/assets (AMD loader + Flutter asset manifest)
#      - artifacts/dart_sdk.js, artifacts/flutter_web.js (same-origin DDC bundles)
#      - new DDC: dart_sdk_new.js / flutter_web_new.js / ddc_module_loader.js
#        (hot-reload capable — what the runtime actually loads now)
#
# These files are NOT checked into git (see .gitignore).
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
FRONTEND="$ROOT/frontend"
BACKEND="$ROOT/backend/pkgs/dart_services"
ARTIFACTS="$BACKEND/artifacts"
DARTPAD_UI="$ROOT/backend/pkgs/dartpad_ui/web"

# Resolve the Flutter web SDK path from whichever flutter is on PATH.
FLUTTER_ROOT="$(flutter --version --machine | python3 -c 'import sys,json;print(json.load(sys.stdin)["flutterRoot"])')"
FLUTTER_WEB_SDK="$FLUTTER_ROOT/bin/cache/flutter_web_sdk"

echo "Flutter web SDK: $FLUTTER_WEB_SDK"

# Fail early with a helpful message if the grind build hasn't run yet.
if [ ! -d "$ARTIFACTS" ]; then
  echo "ERROR: $ARTIFACTS not found."
  echo "Build the DDC artifacts first:"
  echo "    cd backend/pkgs/dart_services && dart run tool/grind.dart"
  exit 1
fi

# =============================================================================
# Restore dart_sdk.js (AMD format)
# =============================================================================
echo ""
echo "=== Restoring AMD-format dart_sdk.js ==="
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js"       "$ARTIFACTS/dart_sdk.js"
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js.map"   "$ARTIFACTS/dart_sdk.js.map"
# Verify the format (the file may start with a DDC-generated comment before the AMD define)
grep -m 1 "^define(" "$ARTIFACTS/dart_sdk.js" | grep -q "load__dart_sdk" \
  || { echo "ERROR: dart_sdk.js is still not the AMD format after restore"; exit 1; }
echo "AMD dart_sdk.js restored and verified."

# =============================================================================
# Copy static assets to the frontend
# =============================================================================
echo ""
echo "=== Copying static assets to frontend ==="

# Flutter engine bootstrap + CanvasKit
cp "$FLUTTER_WEB_SDK/flutter_js/flutter.js"   "$FRONTEND/flutter.js"
mkdir -p "$FRONTEND/canvaskit"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.js"   "$FRONTEND/canvaskit/"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.wasm" "$FRONTEND/canvaskit/"

# AMD loader + Flutter asset manifest (from dartpad_ui)
cp "$DARTPAD_UI/require.js" "$FRONTEND/require.js"
rm -rf "$FRONTEND/frame/assets"
mkdir -p "$FRONTEND/frame"
cp -R "$DARTPAD_UI/frame/assets" "$FRONTEND/frame/assets"

# Same-origin copies of the DDC artifacts.
# Old AMD module system (used by the /compileDDC path — kept for reference).
mkdir -p "$FRONTEND/artifacts"
cp "$ARTIFACTS/dart_sdk.js"        "$FRONTEND/artifacts/"
cp "$ARTIFACTS/dart_sdk.js.map"    "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/flutter_web.js"     "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web.js.map" "$FRONTEND/artifacts/" 2>/dev/null || true

# New DDC module system (hot-reload capable — used by /compileNewDDC and
# /compileNewDDCReload via dartDevEmbedder). Produced by the same grind build.
[ -f "$ARTIFACTS/dart_sdk_new.js" ]      || { echo "ERROR: $ARTIFACTS/dart_sdk_new.js missing — run the grind build first"; exit 1; }
[ -f "$ARTIFACTS/flutter_web_new.js" ]   || { echo "ERROR: $ARTIFACTS/flutter_web_new.js missing — run the grind build first"; exit 1; }
[ -f "$ARTIFACTS/ddc_module_loader.js" ] || { echo "ERROR: $ARTIFACTS/ddc_module_loader.js missing — run the grind build first"; exit 1; }
cp "$ARTIFACTS/dart_sdk_new.js"        "$FRONTEND/artifacts/"
cp "$ARTIFACTS/dart_sdk_new.js.map"    "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/flutter_web_new.js"     "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web_new.js.map" "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/ddc_module_loader.js"   "$FRONTEND/artifacts/"

echo ""
echo "All done! Frontend assets synced."
echo "You can now start the playground: ./start.sh"
