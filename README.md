# Flutter Playground — Build Guide

A web-based interactive playground for a custom Flutter UI library. Developers write Dart/Flutter code in the browser and see the rendered result immediately — no local setup required.

---

## Architecture Overview

```
Browser (localhost:8081)
┌─────────────────────────────────────────────────────────┐
│  index.html                                             │
│  ┌────────────────────┐   ┌─────────────────────────┐  │
│  │  Monaco Editor     │   │  Preview iframe         │  │
│  │  (main.js)         │   │  (frame.html + frame.js) │  │
│  └────────┬───────────┘   └─────────────────────────┘  │
└───────────┼─────────────────────────────────────────────┘
            │ POST /api/v3/compileDDC
            ▼
dart_services backend (localhost:8080)
┌──────────────────────────────────────┐
│  Compiles Dart → DDC AMD JavaScript  │
│  Pre-loaded packages:                │
│  • flutter SDK                       │
│  • flutter_animate 4.5.2             │
│  • (swap in your custom UI lib here) │
└──────────────────────────────────────┘
```

---

## Prerequisites

| Tool | Version used | Install |
|---|---|---|
| Flutter SDK | 3.38.10 (stable) | [flutter.dev](https://flutter.dev) |
| Dart SDK | 3.10.9 (bundled with Flutter) | — |
| grinder | any | `dart pub global activate grinder` |
| Python 3 | any | built-in on macOS |

---

## Step-by-Step Build from Zero

### Step 1 — Clone the dart-pad backend

```bash
git clone --depth=1 https://github.com/dart-lang/dart-pad.git playground/backend
```

The dart-pad repo is a Dart monorepo. You only need two packages:
- `pkgs/dart_services/` — the compilation/analysis server
- `pkgs/dartpad_shared/` — shared model types (referenced by dart_services)

Edit `playground/backend/pubspec.yaml` to remove unused workspace members that may require a newer Dart SDK:

```yaml
# playground/backend/pubspec.yaml
workspace:
  - pkgs/dart_services
  - pkgs/dartpad_shared
  # remove: pkgs/dartpad_ui, pkgs/samples
```

> **Why remove them?** `pkgs/samples` and `pkgs/dartpad_ui` may depend on packages requiring Dart 3.11+. Since we only need the compilation server, they're not needed.

---

### Step 2 — Install grinder and get dependencies

```bash
dart pub global activate grinder

cd playground/backend
dart pub get
```

`grinder` is a Dart build task runner used to build the project templates and DDC artifacts. `dart pub get` resolves the workspace dependencies.

---

### Step 3 — Add your custom UI library

Open `playground/backend/pkgs/dart_services/lib/src/project_templates.dart` and add your package to `supportedFlutterPackages`:

```dart
const Set<String> supportedFlutterPackages = {
  'animated_to',
  'animations',
  'flutter_animate',   // ← placeholder; replace with your package name
  // ... rest of packages
};
```

---

### Step 4 — Regenerate the dependency versions file

The file `tool/dependencies/pub_dependencies_stable.json` pins exact versions of every supported package. Re-generate it so all packages resolve correctly against your installed Flutter/Dart SDK:

```bash
cd playground/backend/pkgs/dart_services
dart run tool/grind.dart update-pub-dependencies
```

> **Why this step?** The checked-in JSON may pin versions incompatible with your SDK. This task runs `flutter pub get` in a scratch project with all packages at `any`, then reads the resolved `pubspec.lock` to produce a fresh, compatible version list. Your custom package version is also added here.

---

### Step 5 — Build project templates

```bash
dart run tool/grind.dart build-project-templates
```

This creates two template projects under `project_templates/`:

| Template | Purpose |
|---|---|
| `dart_project/` | Plain Dart snippets (no Flutter) |
| `flutter_project/` | Flutter snippets — includes all supported packages |

Each template has a pre-resolved `.dart_tool/package_config.json`. On every compile request, the backend copies this template into a temp directory and compiles the user's code against it. This is why compilation is fast (~2–3s) — `pub get` runs once at build time, not per request.

---

### Step 6 — Build the DDC compilation artifacts

```bash
dart run tool/grind.dart
# (no args = default task = build-storage-artifacts)
```

This runs `dartdevc` to compile the Flutter SDK and its plugins into AMD JavaScript bundles. The output goes to `artifacts/`:

| File | Purpose |
|---|---|
| `flutter_web.dill` | Pre-compiled kernel used as a summary (`-s` flag) during DDC compilation, dramatically speeds up each compile |
| `flutter_web.js` | AMD bundle of `flutter`, `flutter_test`, `url_launcher_web`, etc. |
| `dart_sdk.js` | *(overwritten by build — see Step 6a)* |

#### Step 6a — Fix `dart_sdk.js` (important)

The build task copies `dart_sdk.js` **twice** — first the AMD version, then the new DDC bundle format which overwrites it. The new format (`dartDevEmbedder.defineLibrary`) is incompatible with AMD compilation. Restore the correct AMD version manually:

```bash
FLUTTER_WEB_SDK=$(flutter --version --machine 2>/dev/null | python3 -c \
  "import sys,json; print(json.load(sys.stdin)['flutterRoot'])")/bin/cache/flutter_web_sdk

# Overwrite with the AMD version
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js" \
   playground/backend/pkgs/dart_services/artifacts/dart_sdk.js
cp "$FLUTTER_WEB_SDK/kernel/amd-canvaskit/dart_sdk.js.map" \
   playground/backend/pkgs/dart_services/artifacts/dart_sdk.js.map
```

Verify the format is correct — the file should start with `define(`:
```bash
head -5 playground/backend/pkgs/dart_services/artifacts/dart_sdk.js
# Expected: define([], (function load__dart_sdk() {
```

---

### Step 7 — Copy static assets to the frontend

The preview iframe (frame.html) needs several engine files served from the **same origin** as the main page. Cross-origin script loading with require.js causes opaque "Script error" messages that hide the real failure.

```bash
FLUTTER_WEB_SDK=<path-to-flutter>/bin/cache/flutter_web_sdk
FRONTEND=playground/frontend
ARTIFACTS=playground/backend/pkgs/dart_services/artifacts

# Flutter engine bootstrap
cp "$FLUTTER_WEB_SDK/flutter_js/flutter.js"        "$FRONTEND/flutter.js"

# AMD module loader
cp playground/backend/pkgs/dartpad_ui/web/require.js "$FRONTEND/require.js"

# CanvasKit renderer (WASM-based Flutter renderer)
mkdir -p "$FRONTEND/canvaskit"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.js"        "$FRONTEND/canvaskit/"
cp "$FLUTTER_WEB_SDK/canvaskit/canvaskit.wasm"      "$FRONTEND/canvaskit/"

# AMD artifacts (dart_sdk + flutter_web as AMD modules)
mkdir -p "$FRONTEND/artifacts"
cp "$ARTIFACTS/dart_sdk.js"                         "$FRONTEND/artifacts/"
cp "$ARTIFACTS/flutter_web.js"                      "$FRONTEND/artifacts/"

# Flutter asset manifest (fonts, icons used inside the iframe)
cp -r playground/backend/pkgs/dartpad_ui/web/frame  "$FRONTEND/frame"
```

---

### Step 8 — Create the frontend files

The frontend is vanilla HTML + JavaScript with Monaco Editor loaded from CDN.

#### `frontend/index.html`
The main playground page. Provides:
- Top toolbar with Run and Format buttons
- Left panel: Monaco editor container + console output panel
- Right panel: preview `<iframe src="frame.html">` + loading overlay

Key points:
- Monaco is loaded via CDN: `https://cdn.jsdelivr.net/npm/monaco-editor@0.46.0/min/vs/loader.js`
- The iframe has **no `sandbox` attribute** — same-origin frames don't need sandboxing, and sandboxing can silently block WASM/WebWorker features required by CanvasKit

#### `frontend/main.js`
All editor logic and API communication:

| Responsibility | How |
|---|---|
| Initialize Monaco | `require(['vs/editor/editor.main'], ...)` after CDN load |
| Compile on Run | `POST http://localhost:8080/api/v3/compileDDC` |
| Show errors inline | `monaco.editor.setModelMarkers(model, 'dart-analyze', markers)` |
| Format code | `POST http://localhost:8080/api/v3/format` |
| Debounced analysis | `POST http://localhost:8080/api/v3/analyze` 600ms after keyup |
| Send compiled JS to iframe | `iframe.contentWindow.postMessage({command:'execute', js, canvasKitBaseUrl, backendUrl})` |
| Receive console output | `window.addEventListener('message', ...)` listening for `stdout`/`stderr`/`app-ready` |

#### `frontend/frame.html`
A minimal HTML shell that runs inside the preview iframe. Loads:
1. `require.js` — AMD module loader (needed before any AMD scripts)
2. `flutter.js` (deferred) — Flutter engine bootstrap, provides `window._flutter`
3. `frame.js` — message handler

#### `frontend/frame.js`
Handles the execution lifecycle inside the iframe:

```
Parent sends: { command: 'execute', js, canvasKitBaseUrl, backendUrl }
        │
        ▼
1. require.config({ paths: { dart_sdk: '/artifacts/dart_sdk', flutter_web: '/artifacts/flutter_web' } })
        │
        ▼
2. Set window._flutter.loader.didCreateEngineInitializer = callback
   (bootstrapEngine will call this when the Flutter engine is ready)
        │
        ▼
3. Inject <script src=blobUrl> — the DDC AMD module
        │
        ▼ (script.onload)
4. require(['dartpad_main'], m => m.dartpad_sample__bootstrap.main())
   — explicitly calls main() because AMD modules don't auto-execute
        │
        ▼ (async, inside main())
5. ui_web.bootstrapEngine() → _flutter.loader.didCreateEngineInitializer(engineInitializer)
        │
        ▼ (our callback)
6. engineInitializer.initializeEngine({ canvasKitBaseUrl, assetBase: 'frame/' })
7. appRunner.runApp()
8. postMessage({ type: 'app-ready' }) → parent hides spinner, sets status "Ready"
```

> **Why not `_flutter.loader.loadEntrypoint`?**
> That API injects the blob as a `<script>` tag but never calls `main()`. The DDC AMD module only *registers* itself via `define('dartpad_main', deps, factory)` — nobody calls `bootstrap.main()` automatically. You must `require(['dartpad_main'])` explicitly and call `main()` yourself.

#### `frontend/serve.py`
A minimal Python HTTP server with correct MIME types (`application/wasm` for `.wasm`) and CORS/COEP headers required for CanvasKit's SharedArrayBuffer usage:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

---

### Step 9 — Start the playground

```bash
./start.sh
```

Or manually:

```bash
# Terminal 1 — backend
cd playground/backend/pkgs/dart_services
dart run bin/server.dart --port 8080

# Terminal 2 — frontend
cd playground/frontend
python3 serve.py 8081
```

Open `http://localhost:8081`.

---

## Compile Request / Response Flow

```
[User presses Run]
        │
        ▼
POST http://localhost:8080/api/v3/compileDDC
Body: { "source": "<full dart source>" }
        │
        ▼  Backend (dart_services)
1. Copy flutter_project template → /tmp/dartpadXXXXXX/
2. Write user code → /tmp/dartpadXXXXXX/lib/main.dart
3. Write bootstrap → /tmp/dartpadXXXXXX/lib/bootstrap.dart
   (imports main.dart, calls ui_web.bootstrapEngine)
4. Run: dartdevc -s flutter_web.dill --modules=amd -o main.dart.js bootstrap.dart
5. Return: { "result": "define('dartpad_main', ['dart_sdk','flutter_web'], ...)" }
        │
        ▼  Frontend
6. Reload iframe (clean slate for new Flutter engine)
7. Wait for frame 'ready' message
8. Send execute message with compiled JS + canvasKitBaseUrl
        │
        ▼  frame.js
9. require.config sets AMD paths
10. Blob URL script injected → define('dartpad_main', ...) registered
11. require(['dartpad_main']) → load dart_sdk.js + flutter_web.js
12. bootstrap.main() called → ui_web.bootstrapEngine() → engine initializes
13. Flutter renders widget to <canvas> inside iframe body
14. frame sends 'app-ready' → playground shows "Ready"
```

---

## File Reference

```
dart-pad-demo/
├── start.sh                          # Starts backend (8080) + frontend (8081)
├── plan.md                           # Original architecture spec
│
└── playground/
    ├── backend/                      # Forked from github.com/dart-lang/dart-pad
    │   ├── pubspec.yaml              # Workspace root — only dart_services + dartpad_shared
    │   └── pkgs/
    │       ├── dartpad_shared/       # Shared API models (unchanged from upstream)
    │       └── dart_services/
    │           ├── bin/server.dart   # Server entrypoint
    │           ├── lib/src/
    │           │   ├── common.dart              # Bootstrap code template injected around user code
    │           │   ├── compiling.dart           # dartdevc invocation (DDC compilation)
    │           │   ├── analysis.dart            # Dart analysis server wrapper
    │           │   ├── common_server.dart       # HTTP route handlers + CORS middleware
    │           │   ├── project_creator.dart     # Builds template dirs; runs flutter pub get
    │           │   └── project_templates.dart   # ★ EDIT THIS to add your custom package
    │           ├── tool/
    │           │   ├── grind.dart               # Build tasks (build-project-templates, build-storage-artifacts)
    │           │   └── dependencies/
    │           │       └── pub_dependencies_stable.json  # ★ Pinned package versions — regenerate after SDK change
    │           ├── project_templates/           # Generated by grind build-project-templates
    │           │   ├── dart_project/            # Pre-resolved plain Dart template
    │           │   └── flutter_project/         # Pre-resolved Flutter template (includes your lib)
    │           └── artifacts/                   # Generated by grind (default task)
    │               ├── dart_sdk.js              # ★ AMD format — must restore from amd-canvaskit/ after build
    │               ├── flutter_web.js           # AMD bundle of Flutter + plugins
    │               └── flutter_web.dill         # Pre-compiled kernel for fast DDC compilation
    │
    └── frontend/                     # Vanilla HTML + JS playground UI
        ├── index.html                # Main page: editor layout, toolbar, console panel
        ├── main.js                   # Monaco setup, API calls, iframe messaging
        ├── frame.html                # Minimal shell loaded inside preview iframe
        ├── frame.js                  # AMD loader + Flutter engine bootstrap inside iframe
        ├── serve.py                  # Static server with WASM MIME type + COEP/COOP headers
        ├── flutter.js                # Flutter engine loader (from flutter_web_sdk/flutter_js/)
        ├── require.js                # AMD module loader (from dartpad_ui/web/)
        ├── canvaskit/
        │   ├── canvaskit.js          # CanvasKit JS wrapper
        │   └── canvaskit.wasm        # Flutter's WASM renderer (~6MB)
        ├── artifacts/
        │   ├── dart_sdk.js           # AMD Dart SDK (same-origin copy from backend artifacts)
        │   └── flutter_web.js        # AMD Flutter web bundle (same-origin copy)
        └── frame/
            └── assets/               # Flutter asset manifest, fonts (from dartpad_ui/web/frame/)
```

---

## Adding Your Custom UI Library

When you're ready to replace `flutter_animate` with your own package:

**1. Register the package name** in `project_templates.dart`:
```dart
const Set<String> supportedFlutterPackages = {
  'your_ui_lib',   // ← add here
  // ...
};
```

**2. Add the package version** to `pub_dependencies_stable.json`:
```bash
# Either regenerate the whole file (resolves everything fresh):
dart run tool/grind.dart update-pub-dependencies

# Or manually add to the JSON:
# "your_ui_lib": "1.0.0"
```

**3. If the package is not on pub.dev** (private), add a path/git dependency override. Edit `project_creator.dart` → `createPubspec()` to inject it:
```dart
// After the flutter SDK dependencies:
content += '  your_ui_lib:\n    path: /path/to/your_ui_lib\n';
```

**4. Rebuild everything**:
```bash
cd playground/backend/pkgs/dart_services
dart run tool/grind.dart update-pub-dependencies
dart run tool/grind.dart build-project-templates
dart run tool/grind.dart   # rebuild storage artifacts

# Restore AMD dart_sdk.js
cp <flutter_web_sdk>/kernel/amd-canvaskit/dart_sdk.js artifacts/dart_sdk.js
cp <flutter_web_sdk>/kernel/amd-canvaskit/dart_sdk.js.map artifacts/dart_sdk.js.map

# Update same-origin copies in frontend
cp artifacts/dart_sdk.js ../../../frontend/artifacts/dart_sdk.js
cp artifacts/flutter_web.js ../../../frontend/artifacts/flutter_web.js
```

---

## Known Issues & Gotchas

| Issue | Root cause | Fix |
|---|---|---|
| `dart_sdk.js` wrong format after build | `build-storage-artifacts` overwrites AMD version with new DDC bundle | Always restore from `flutter_web_sdk/kernel/amd-canvaskit/dart_sdk.js` after running the default grind task |
| `Script error for "dart_sdk"` in console | Cross-origin `<script>` errors are opaque; wrong format also causes this | Serve `dart_sdk.js` and `flutter_web.js` same-origin from frontend/artifacts/ |
| Blank iframe, status shows "Ready" | `_flutter.loader.loadEntrypoint` doesn't call `bootstrap.main()` | Must explicitly `require(['dartpad_main'])` and call `m.dartpad_sample__bootstrap.main()` |
| `mix >=2.0.0` / `flame_tiled >=3.1.0` SDK conflict | These packages require Dart 3.11+ but Flutter 3.38.10 ships Dart 3.10.9 | Run `update-pub-dependencies` to resolve compatible older versions |
| Workspace resolution fails (samples, dartpad_ui) | Same SDK version constraint issue | Remove from `workspace:` in root `pubspec.yaml` |

---

## API Endpoints (dart_services)

All routes are versioned under `/api/v3/`.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/v3/version` | GET | SDK versions + supported package list |
| `/api/v3/compileDDC` | POST | Compile Dart → DDC AMD JavaScript |
| `/api/v3/analyze` | POST | Static analysis, returns error/warning list |
| `/api/v3/format` | POST | `dart format` the source |
| `/api/v3/complete` | POST | Autocomplete suggestions |
| `/api/v3/document` | POST | Hover documentation |

Request body for all POST endpoints: `{ "source": "<dart source string>" }`
