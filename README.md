# Flutter Playground

A web-based interactive playground for a custom Flutter UI library. Developers
write Dart/Flutter code in the browser and see the rendered result immediately —
no local setup required.

The repo has three parts:

```
dart-pad-demo/
├── backend/          # dart_services compile/analysis server (git submodule)
├── frontend/         # vanilla HTML + JS playground UI (Monaco editor)
├── sync-assets.sh    # copies built artifacts + engine assets into frontend/
├── start.sh          # runs backend (8080) + frontend (8081)
└── README.md
```

---

## Run the Project

### Prerequisites

| Tool | Version used | Install |
|---|---|---|
| Flutter SDK | 3.38.10 (stable) | [flutter.dev](https://flutter.dev) |
| Dart SDK | 3.10.9 (bundled with Flutter) | — |
| grinder | any | `dart pub global activate grinder` |
| Python 3 | any | built-in on macOS |

The `flutter_web_sdk` is required for DDC compilation but is **not** downloaded
by default. Download it once:

```bash
flutter precache --web
```

This populates `$FLUTTER_ROOT/bin/cache/flutter_web_sdk/`. Verify it exists
before proceeding.

### 1. Get the code (with the backend submodule)

The backend is a git submodule, so clone recursively:

```bash
git clone --recurse-submodules <repo-url> dart-pad-demo
cd dart-pad-demo
```

Already cloned without submodules? Initialize it:

```bash
git submodule update --init
```

### 2. Install backend dependencies

```bash
cd backend
dart pub get
```

### 3. Build the project templates

```bash
cd backend/pkgs/dart_services
dart run tool/grind.dart build-project-templates
```

This creates two pre-resolved template projects under `project_templates/`:

| Template | Purpose |
|---|---|
| `dart_project/` | Plain Dart snippets (no Flutter) |
| `flutter_project/` | Flutter snippets — includes all supported packages |

On every compile request the backend copies the matching template into a temp
dir and compiles the user's code against it. Because `pub get` ran once here at
build time (not per request), compilation stays fast.

### 4. Build the DDC artifacts

```bash
# still in backend/pkgs/dart_services
dart run tool/grind.dart          # default task = build-storage-artifacts
```

This compiles the Flutter SDK + supported plugins into the AMD/DDC JavaScript
bundles under `artifacts/` (`flutter_web.js`, `flutter_web_new.js`,
`dart_sdk*.js`, `ddc_module_loader.js`, `flutter_web.dill`).

### 5. Sync assets into the frontend

From the repo root:

```bash
bash sync-assets.sh
```

This does **not** build anything — it only copies the artifacts from step 4
(plus `flutter.js`, `canvaskit/`, `require.js`, and the Flutter asset manifest)
into `frontend/`, and restores the AMD-format `dart_sdk.js` (the grind build
overwrites it with an incompatible format). These copied files are gitignored;
rerun `sync-assets.sh` whenever you rebuild the artifacts.

### 6. Start the playground

```bash
./start.sh
```

Then open **http://localhost:8081**.

Or run the two servers manually:

```bash
# Terminal 1 — backend
cd backend/pkgs/dart_services
dart run bin/server.dart --port 8080

# Terminal 2 — frontend
cd frontend
python3 serve.py 8081
```

> **After you change a supported package or the SDK**, rerun steps 3 → 4 → 5
> (build templates, build artifacts, sync assets) and restart.

---

## How It Works

```
Browser (localhost:8081)
┌─────────────────────────────────────────────────────────┐
│  index.html                                             │
│  ┌────────────────────┐   ┌─────────────────────────┐  │
│  │  Monaco Editor     │   │  Preview iframe         │  │
│  │  (main.js)         │   │  (frame.html + frame.js) │  │
│  └────────┬───────────┘   └─────────────────────────┘  │
└───────────┼─────────────────────────────────────────────┘
            │ POST /api/v3/compileNewDDC
            ▼
dart_services backend (localhost:8080)
┌──────────────────────────────────────┐
│  Compiles Dart → DDC JavaScript      │
│  against the pre-built flutter_web    │
│  summary (fast — no per-request pub)  │
└──────────────────────────────────────┘
```

### Compile / run flow

```
[User presses Run]
        │
        ▼
POST http://localhost:8080/api/v3/compileNewDDC   Body: { "source": "<dart source>" }
        │
        ▼  Backend (dart_services)
1. Copy flutter_project template → /tmp/dartpadXXXXXX/
2. Write user code       → /tmp/dartpadXXXXXX/lib/main.dart
3. Write bootstrap       → /tmp/dartpadXXXXXX/lib/bootstrap.dart
4. Run dartdevc -s flutter_web.dill  → compiled module
5. Return { "result": "<compiled JS>", "deltaDill": "<base64 kernel>" }
        │
        ▼  Frontend (main.js → frame.js)
6. Reload iframe (clean slate), wait for 'ready'
7. postMessage execute → frame loads dart_sdk_new / flutter_web_new via require.js
8. dartDevEmbedder.runMain(bootstrap) → engine initializes → widget renders
9. frame posts 'app-ready' → playground shows "Ready"
```

**Hot reload** (Ctrl/Cmd+S) posts to `/api/v3/compileNewDDCReload` with the last
`deltaDill`; only `main.dart` is recompiled and applied via
`dartDevEmbedder.hotReload`, preserving app state (no engine reboot).

### Why some files get regenerated

The grind build writes a `dart_sdk.js` twice — first the AMD version, then the
new DDC bundle format, which overwrites it. The new format
(`dartDevEmbedder.defineLibrary`) is incompatible with the AMD `/compileDDC`
path, so `sync-assets.sh` restores the correct AMD `dart_sdk.js` from the
Flutter web SDK and verifies the format.

---

## Adding Your Own Package

Supported imports are gated by allowlists in
`backend/pkgs/dart_services/lib/src/project_templates.dart`. A package must be
listed there to be importable, resolvable in the template, and baked into the
`flutter_web.dill` summary.

**Published (pub.dev) package** — add its name to `supportedFlutterPackages`
(Flutter) or `supportedBasicDartPackages` (plain Dart):

```dart
const Set<String> supportedFlutterPackages = {
  'your_ui_lib',   // ← add here
  // ...
};
```

**Private git package** — add it to `supportedGitPackages` (single source of
truth; already wired into both the template build and the artifact build). Pin
`ref` to an immutable commit SHA or tag:

```dart
const Map<String, GitPackage> supportedGitPackages = {
  'your_ui_lib': GitPackage(
    url: 'https://github.com/you/your_lib.git',
    ref: '<pinned-commit-sha-or-tag>',
    // path: '<subdir/if/not/at/repo/root>',
  ),
};
```

> Do **not** add a git package to `update-pub-dependencies` — that task only
> records *hosted* version pins and silently drops any non-hosted source, so the
> edit would be a no-op.

After editing, rebuild:

```bash
cd backend/pkgs/dart_services
dart run tool/grind.dart build-project-templates
dart run tool/grind.dart                     # build-storage-artifacts
cd ../../..                                   # repo root
bash sync-assets.sh
```

---

## Project Setup Notes (already done)

These one-time steps are **already applied** in the committed backend submodule.
You don't need to redo them — they're documented here for context and in case
you re-fork the backend from upstream.

**Trimmed workspace.** The backend is forked from
[github.com/dart-lang/dart-pad](https://github.com/dart-lang/dart-pad), a Dart
monorepo. Only two packages are needed — `pkgs/dart_services` (the compile/
analysis server) and `pkgs/dartpad_shared` (shared model types). The root
`backend/pubspec.yaml` `workspace:` list has `pkgs/dartpad_ui` and `pkgs/samples`
removed, because they depend on packages requiring Dart 3.11+ while Flutter
3.38.10 ships Dart 3.10.9:

```yaml
# backend/pubspec.yaml
workspace:
  - pkgs/dart_services
  - pkgs/dartpad_shared
  # removed: pkgs/dartpad_ui, pkgs/samples
```

**Pinned dependency versions.** `tool/dependencies/pub_dependencies_stable.json`
pins exact versions of every supported package. If a fresh `pub get` fails with
version conflicts against your SDK, regenerate it:

```bash
cd backend/pkgs/dart_services
dart run tool/grind.dart update-pub-dependencies
```

This resolves all supported packages at `any` in a scratch project and records
the resolved `pubspec.lock` versions. (Git packages are intentionally excluded —
see the note above.)

---

## File Reference

```
dart-pad-demo/
├── start.sh                          # Starts backend (8080) + frontend (8081)
├── sync-assets.sh                    # Copies built artifacts + engine assets into frontend/
│
├── backend/                          # Submodule — fork of github.com/dart-lang/dart-pad
│   ├── pubspec.yaml                  # Workspace root — only dart_services + dartpad_shared
│   └── pkgs/
│       ├── dartpad_shared/           # Shared API models (unchanged from upstream)
│       └── dart_services/
│           ├── bin/server.dart       # Server entrypoint
│           ├── lib/src/
│           │   ├── common.dart               # Bootstrap code template around user code
│           │   ├── compiling.dart            # dartdevc invocation (DDC compilation)
│           │   ├── analysis.dart             # Dart analysis server wrapper
│           │   ├── common_server.dart        # HTTP route handlers + CORS middleware
│           │   ├── project_creator.dart      # Builds template dirs; runs flutter pub get
│           │   └── project_templates.dart    # ★ EDIT to add supported packages
│           ├── tool/
│           │   ├── grind.dart                # Build tasks (build-project-templates, build-storage-artifacts)
│           │   └── dependencies/
│           │       └── pub_dependencies_stable.json  # Pinned package versions
│           ├── project_templates/            # Generated by build-project-templates
│           │   ├── dart_project/             # Pre-resolved plain Dart template
│           │   └── flutter_project/          # Pre-resolved Flutter template (includes your lib)
│           └── artifacts/                    # Generated by build-storage-artifacts
│               ├── dart_sdk.js               # AMD format — restored by sync-assets.sh
│               ├── flutter_web.js            # AMD bundle of Flutter + plugins
│               ├── flutter_web_new.js        # New DDC bundle (hot-reload capable)
│               └── flutter_web.dill          # Pre-compiled kernel for fast DDC compilation
│
└── frontend/                         # Vanilla HTML + JS playground UI
    ├── index.html                    # Main page: editor layout, toolbar, console panel
    ├── main.js                       # Monaco setup, API calls, iframe messaging, hot reload
    ├── frame.html                    # Minimal shell loaded inside preview iframe
    ├── frame.js                      # require.js loader + Flutter engine bootstrap inside iframe
    ├── serve.py                      # Static server with WASM MIME + COEP/COOP headers
    │                                 # ── below are copied by sync-assets.sh (gitignored) ──
    ├── flutter.js                    # Flutter engine loader (from flutter_web_sdk)
    ├── require.js                    # AMD module loader (from dartpad_ui/web)
    ├── canvaskit/                    # CanvasKit JS + WASM renderer
    ├── artifacts/                    # Same-origin copies of the backend artifacts
    └── frame/assets/                 # Flutter asset manifest + fonts
```

---

## Known Issues & Gotchas

| Issue | Root cause | Fix |
|---|---|---|
| `sync-assets.sh` errors "artifacts not found" | The grind build hasn't run | Run `dart run tool/grind.dart` in `backend/pkgs/dart_services` first |
| `dart_sdk.js` wrong format after build | `build-storage-artifacts` overwrites the AMD version with the new DDC bundle | `sync-assets.sh` restores the AMD version automatically |
| `Script error for "dart_sdk"` in console | Cross-origin `<script>` errors are opaque; wrong format also causes this | `sync-assets.sh` copies same-origin copies into `frontend/artifacts/` |
| `mix` / `flame_tiled` SDK conflict | These require Dart 3.11+ but Flutter 3.38.10 ships Dart 3.10.9 | Run `update-pub-dependencies` to resolve compatible versions |
| Workspace resolution fails (samples, dartpad_ui) | Same SDK constraint issue | Already removed from `workspace:` in the backend root `pubspec.yaml` |

---

## API Endpoints (dart_services)

All routes are versioned under `/api/v3/`.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/v3/version` | GET | SDK versions + supported package list |
| `/api/v3/compileNewDDC` | POST | Compile Dart → DDC JS (new module system) |
| `/api/v3/compileNewDDCReload` | POST | Recompile `main.dart` for hot reload |
| `/api/v3/analyze` | POST | Static analysis, returns error/warning list |
| `/api/v3/format` | POST | `dart format` the source |
| `/api/v3/complete` | POST | Autocomplete suggestions |
| `/api/v3/document` | POST | Hover documentation |

Request body for the compile/analyze/format POST endpoints: `{ "source": "<dart source>" }`.
