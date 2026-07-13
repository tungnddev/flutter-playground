#!/bin/bash
#
# Build backend DDC artifacts and sync all generated/copied assets to the
# frontend directory.
#
# Run this script AFTER Step 5 (build-project-templates) to complete the
# remaining build steps (Steps 6, 6a, 7) in a single command.
#
# What this script does:
#   1. Runs `dart run tool/grind.dart` (build-storage-artifacts) to compile
#      Flutter SDK + plugins into AMD JavaScript bundles under artifacts/.
#   2. Restores the AMD-format dart_sdk.js from flutter_web_sdk (the build
#      overwrites it with an incompatible format — see README Step 6a).
#   3. Copies all required static assets to the frontend directory:
#      - flutter.js, canvaskit/  (Flutter engine bootstrap + CanvasKit renderer)
#      - require.js, frame/assets (AMD loader + Flutter asset manifest)
#      - artifacts/dart_sdk.js, artifacts/flutter_web.js (same-origin DDC bundles)
#      - new DDC: dart_sdk_new.js/flutter_web_new.js/ddc_module_loader.js — hot-reload capable)
#
# These files are NOT checked into git (see .gitignore).
#
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
FRONTEND="$ROOT/playground/frontend"
BACKEND="$ROOT/playground/backend/pkgs/dart_services"
ARTIFACTS="$BACKEND/artifacts"
DARTPAD_UI="$ROOT/playground/backend/pkgs/dartpad_ui/web"

# Resolve the Flutter web SDK path from whichever flutter is on PATH.
FLUTTER_ROOT="$(flutter --version --machine | python3 -c 'import sys,json;print(json.load(sys.stdin)["flutterRoot"])')"
FLUTTER_WEB_SDK="$FLUTTER_ROOT/bin/cache/flutter_web_sdk"

echo "Flutter web SDK: $FLUTTER_WEB_SDK"

# =============================================================================
# Step 6 — Build the DDC compilation artifacts
# =============================================================================
echo ""
echo "=== Step 6: Building DDC storage artifacts ==="
cd "$BACKEND"
dart run tool/grind.dart
echo "DDC artifacts built."

# =============================================================================
# Step 6a — Fix dart_sdk.js (restore AMD format)
# =============================================================================
echo ""
echo "=== Step 6a: Restoring AMD-format dart_sdk.js ==="
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js"       "$ARTIFACTS/dart_sdk.js"
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js.map"   "$ARTIFACTS/dart_sdk.js.map"
# Verify the format (the file may start with a DDC-generated comment before the AMD define)
grep -m 1 "^define(" "$ARTIFACTS/dart_sdk.js" | grep -q "load__dart_sdk" \
  || { echo "ERROR: dart_sdk.js is still not the AMD format after restore"; exit 1; }
echo "AMD dart_sdk.js restored and verified."

# =============================================================================
# Step 7 — Copy static assets to the frontend
# =============================================================================
echo ""
echo "=== Step 7: Copying static assets to frontend ==="

# 7a. Flutter engine bootstrap + CanvasKit
cp "$FLUTTER_WEB_SDK/flutter_js/flutter.js"   "$FRONTEND/flutter.js"
mkdir -p "$FRONTEND/canvaskit"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.js"   "$FRONTEND/canvaskit/"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.wasm" "$FRONTEND/canvaskit/"

# 7b. AMD loader + Flutter asset manifest (from dartpad_ui)
cp "$DARTPAD_UI/require.js" "$FRONTEND/require.js"
rm -rf "$FRONTEND/frame/assets"
mkdir -p "$FRONTEND/frame"
cp -R "$DARTPAD_UI/frame/assets" "$FRONTEND/frame/assets"

# 7c. Same-origin copies of the DDC artifacts
# Old AMD module system (used by the /compileDDC path — kept for reference).
mkdir -p "$FRONTEND/artifacts"
cp "$ARTIFACTS/dart_sdk.js"        "$FRONTEND/artifacts/"
cp "$ARTIFACTS/dart_sdk.js.map"    "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/flutter_web.js"     "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web.js.map" "$FRONTEND/artifacts/" 2>/dev/null || true

# 7b. New DDC module system (hot-reload capable — used by /compileNewDDC and
#     /compileNewDDCReload via dartDevEmbedder). These are produced by the same
#     grind build and are what the runtime actually loads now.
[ -f "$ARTIFACTS/dart_sdk_new.js" ]      || { echo "ERROR: $ARTIFACTS/dart_sdk_new.js missing — build backend artifacts first"; exit 1; }
[ -f "$ARTIFACTS/flutter_web_new.js" ]   || { echo "ERROR: $ARTIFACTS/flutter_web_new.js missing — build backend artifacts first"; exit 1; }
[ -f "$ARTIFACTS/ddc_module_loader.js" ] || { echo "ERROR: $ARTIFACTS/ddc_module_loader.js missing — build backend artifacts first"; exit 1; }
cp "$ARTIFACTS/dart_sdk_new.js"        "$FRONTEND/artifacts/"
cp "$ARTIFACTS/dart_sdk_new.js.map"    "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/flutter_web_new.js"     "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web_new.js.map" "$FRONTEND/artifacts/" 2>/dev/null || true
cp "$ARTIFACTS/ddc_module_loader.js"   "$FRONTEND/artifacts/"

echo ""
echo "All done! Frontend assets synced."
echo "You can now start the playground: ./start.sh"