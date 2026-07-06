# Flutter UI Library Playground — Implementation Spec
 
## Project Overview
 
Build a **web-based interactive playground** for a custom Flutter UI library (similar to DartPad), allowing developers to write Dart/Flutter code using the custom UI lib and see the rendered result immediately in the browser — without any local setup.
 
**Reference**: DartPad (dartpad.dev) — open source at `github.com/dart-lang/dart-pad`
 
---
 
## Current Environment
 
- Flutter SDK: installed (latest stable)
- Dart SDK: installed (bundled with Flutter)
- Custom UI library: exists as a Flutter package (like Material/Cupertino)
- Target: Flutter Web output rendered in an iframe
---
 
## Architecture
 
### Two-Part System
 
```
┌─────────────────────────────────────────────────┐
│               Developer Browser                 │
│  ┌──────────────────┐   ┌──────────────────────┐│
│  │   Editor Panel   │   │    Preview iframe    ││
│  │  (Monaco/CM)     │   │  (compiled Flutter   ││
│  │                  │   │   Web app runs here) ││
│  └────────┬─────────┘   └──────────────────────┘│
└───────────┼─────────────────────────────────────┘
            │ HTTP POST
┌───────────▼──────────────────────┐
│     dart_services backend        │
│  Pre-loaded pubspec includes:    │
│  - flutter SDK                   │
│  - your_ui_lib (custom package)  │
└──────────────────────────────────┘
```
 
### Component Breakdown
 
| Component | Technology | Role |
|---|---|---|
| `dart_services` | Dart (fork of dart-lang/dart-pad) | Backend: compile, analyze, format |
| Playground UI | Flutter Web OR any web framework | Frontend: editor + preview |
| Execution frame | `frame.html` + `frame.js` | Sandboxed iframe that runs compiled JS |
| Custom UI lib | Your Flutter package | Pre-baked into backend template project |
 
---
 
## Backend: `dart_services`
 
### Source
Fork from: `github.com/dart-lang/dart-pad` — the `pkgs/dart_services/` package.
 
### Key API Endpoints
 
| Endpoint | Method | Purpose |
|---|---|---|
| `/api/compile` | POST | Dart → JavaScript (dart2js, production) |
| `/api/compileDDC` | POST | Dart → JS via DDC (supports hot reload) |
| `/api/analyze` | POST | Static analysis, lint errors |
| `/api/complete` | POST | Code autocompletion suggestions |
| `/api/format` | POST | `dart format` the code |
| `/api/document` | POST | Hover documentation |
 
### Request/Response Format
 
```json
// POST /api/compile
// Request:
{ "source": "<full dart source code string>" }
 
// Response (success):
{ "result": "<compiled JS, 1-3MB>", "sourceMap": "...", "issues": [] }
 
// Response (compile error):
{ "result": "", "issues": [{ "kind": "error", "message": "...", "line": 5, "col": 3 }] }
```
 
### How to Add Your Custom UI Lib
 
**Step 1**: In `pkgs/dart_services/lib/src/project_templates.dart`, add your package to the Flutter package list.
 
**Step 2**: In the template project's `pubspec.yaml` (inside `pkgs/dart_services/`), add your lib:
```yaml
dependencies:
  flutter:
    sdk: flutter
  your_ui_lib: ^1.0.0   # add this
```
 
**Step 3**: If your lib is private (not on pub.dev), use one of:
- Host a private pub server (using `unpub` package)
- Use a `path:` or `git:` dependency in the template pubspec
### Backend Setup Steps (one-time)
 
```bash
# 1. Install grinder (build task runner for dart_services)
dart pub global activate grinder
 
# 2. Get workspace dependencies
dart pub get
 
# 3. Download and wire the Flutter SDK inside the project
dart run tool/update_sdk.dart stable
 
# 4. Build project templates (runs flutter pub get with your packages pre-loaded)
grind build-project-templates
 
# 5. Run the backend server on port 8082
grind serve
# → API available at http://localhost:8082
```
 
### Additional Tools Required
 
| Tool | Required? | Install |
|---|---|---|
| `grinder` (Dart build runner) | ✅ Yes | `dart pub global activate grinder` |
| Redis | ⚠️ Tests/prod only | `brew install redis` or `apt install redis-server` |
| Node.js / npm | ❌ No | Skip |
| Protobuf `protoc` | ❌ No (old repo only) | Skip |
 
---
 
## Compilation Pipeline (Full Detail)
 
### Stage 1 — Backend Receives Code
User's Dart source is POSTed as plain string to `/api/compile`.
 
### Stage 2 — Code Wrapping (Bootstrap Injection)
The backend wraps user code in a Flutter bootstrap entry point before compilation:
 
```
/tmp/dartpadXXXXXX/
  lib/
    main.dart        ← user code written here
  bootstrap.dart     ← generated Flutter entry point
  pubspec.yaml       ← pre-baked with your_ui_lib
  .dart_tool/        ← already resolved at server startup
```
 
Generated `bootstrap.dart`:
```dart
import 'dart:ui' as ui;
import 'package:dartpad_sample/main.dart' as user_main;
 
void main() {
  ui.webOnlyWarmupEngine(runApp: user_main.main);
}
```
 
### Stage 3 — Compilation
 
**dart2js (stable, production):**
```bash
dart compile js \
  --out=/tmp/dartpadXXXXXX/out.js \
  --no-source-maps \
  -O2 \
  bootstrap.dart
```
 
**DDC (development, hot reload):**
```bash
dartdevc \
  --modules=amd \
  -s artifacts/flutter_web.dill \
  -s flutter_web_sdk/kernel/flutter_dcc_sdk.dill \
  -o /tmp/dartpadXXXXXX/main.dart.js \
  --module-name dartpad_main \
  bootstrap.dart
```
 
| | dart2js | DDC |
|---|---|---|
| Output | Single self-contained `.js` file | AMD module |
| Hot reload | ❌ | ✅ |
| Compile time | ~5–10s | ~2–3s |
| Output size | ~1–3MB | Smaller |
| Debug quality | Poor | Good |
 
Backend returns:
```json
{ "result": "/* compiled JS string */", "issues": [] }
```
 
### Stage 4 — Frontend Gets JS, Targets iframe
The playground UI holds an `<iframe>` pointing to `frame.html` (a static empty Flutter Web shell). The compiled JS string is sent into the iframe via `postMessage`:
 
```javascript
const iframe = document.getElementById('execution-frame');
iframe.contentWindow.postMessage({
  command: 'execute',
  js: compiledJavaScript,
}, '*');
```
 
### Stage 5 — `frame.js` Inside iframe Receives and Executes
 
```javascript
window.addEventListener('message', async (event) => {
  const { command, js } = event.data;
  if (command === 'execute') await executeNewApp(js);
  else if (command === 'reload') await hotReload(event.data.deltaJs);
});
 
async function executeNewApp(jsCode) {
  // 1. Create a Blob URL from the JS string
  const blob = new Blob([jsCode], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
 
  // 2. Inject as a script tag (needed for AMD module semantics)
  const script = document.createElement('script');
  script.src = blobUrl;
  document.head.appendChild(script);
 
  // 3. On load, boot Flutter engine
  script.onload = () => {
    _flutter.loader.loadEntrypoint({
      entrypointUrl: blobUrl,
      onEntrypointLoaded: async (engineInitializer) => {
        const appRunner = await engineInitializer.initializeEngine({
          hostElement: document.body,
        });
        await appRunner.runApp();
      }
    });
  };
}
```
 
**Why Blob URL (not eval)?** The compiled Flutter app is an AMD module. It must register itself under a module name (`dartpad_main`) that the Flutter engine then `require()`s. A Blob URL gives the browser real module loading semantics.
 
### Stage 6 — Flutter Renders Inside iframe
```
blob.js loads
  → registers AMD module 'dartpad_main'
  → Flutter engine calls require('dartpad_main')
  → user's main() runs → runApp(MyWidget())
  → Flutter renders to <canvas> inside iframe body
  → Developer sees their widget
```
 
### Feedback Channel (iframe → Parent)
```javascript
// frame.js intercepts console output and errors, reports to parent
console.log = (...args) => {
  window.parent.postMessage({ type: 'console', message: args.join(' ') }, '*');
};
window.onerror = (message, source, line, col) => {
  window.parent.postMessage({ type: 'error', message, line, col }, '*');
};
window.parent.postMessage({ type: 'ready' }, '*');
```
 
### Hot Reload Flow (DDC only)
```
User edits → POST /api/compileDDCReload (sends original + new code)
  → Backend returns only changed module delta (much smaller)
  → postMessage({ command: 'reload', deltaJs: '...' })
  → frame.js calls dartDevelopmentEmbedder.hotReload(deltaJs)
  → Flutter engine calls widget.reassemble()
  → UI updates without losing state
```
 
---
 
## Frontend Playground UI
 
### Recommended Stack
- **Code Editor**: Monaco Editor (VS Code engine) — better DX than CodeMirror
- **Framework**: Any web framework (React/Vue/vanilla) OR Flutter Web
- **Preview panel**: `<iframe src="frame.html">`
### Key UI Behaviors
 
1. **Debounced analysis** — 500ms after user stops typing → `POST /api/analyze` → show errors inline in editor gutter
2. **Run button** → `POST /api/compile` → send JS to iframe
3. **On new run** — reload iframe (`iframe.src = iframe.src`) for a clean DOM, then re-execute. Do NOT try to hot-reload into a dirty iframe.
4. **Console panel** — listen to `postMessage` from iframe, display `type: 'console'` and `type: 'error'` messages
5. **Loading state** — compilation takes 3–10s, show a spinner
### Minimal HTML Shell for frame.html
```html
<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <!-- Flutter web engine — must be served from same origin -->
    <script src="flutter.js" defer></script>
  </head>
  <body style="margin:0; overflow:hidden;">
    <script src="frame.js"></script>
  </body>
</html>
```
 
---
 
## Complete Run Flow Summary
 
```
Editor keystroke (debounced 500ms)
  │
  ├─► POST /api/analyze ──► show errors inline (non-blocking)
  │
[User hits Run]
  │
  ▼
POST /api/compile { source: "..." }
  │
  ▼ Backend (dart_services)
  ├─ Write user code → /tmp/xyz/lib/main.dart
  ├─ Inject bootstrap.dart
  ├─ Run: dart compile js bootstrap.dart → out.js
  └─ Return: { result: "<JS blob>", issues: [] }
  │
  ▼ Frontend
  ├─ Parse response
  ├─ If issues[] → show errors in editor
  └─ If result → reload iframe, then:
        iframe.contentWindow.postMessage({ command:'execute', js: result })
        │
        ▼ frame.js (inside iframe)
        ├─ new Blob([js]) → blobUrl
        ├─ inject <script src=blobUrl>
        ├─ script.onload → _flutter.loader.loadEntrypoint(...)
        └─ Flutter renders widget into iframe <canvas>
              │
              ▼
        iframe postMessage('ready') → parent hides spinner
        iframe postMessage('console', msg) → parent shows logs
```
 
---
 
## File Structure to Build
 
```
playground/
├── backend/                     # forked from dart-lang/dart-pad pkgs/dart_services/
│   ├── lib/src/
│   │   ├── compiling.dart       # compilation logic — add your lib here
│   │   ├── project_templates.dart  # package list — add your lib here
│   │   ├── project_creator.dart # temp dir management
│   │   └── common.dart          # bootstrap templates
│   ├── tool/
│   │   └── dependencies/
│   │       └── pub_dependencies_stable.json  # pin your lib version here
│   └── pubspec.yaml
│
├── frontend/                    # your playground web app
│   ├── index.html               # editor + split layout
│   ├── frame.html               # empty Flutter Web shell (served same origin)
│   ├── frame.js                 # postMessage handler, boots Flutter engine
│   └── editor.js / main.dart    # Monaco editor setup + API calls
│
└── README.md
```
 
---
 
## Key Implementation Notes
 
### For the Backend
- The template project's `flutter pub get` runs **once at server startup**, not per request. This is what makes compilation fast.
- Add your custom UI lib to the template project's `pubspec.yaml` and the `project_templates.dart` allowed package list.
- If your lib is private, the simplest path is a `path:` dependency pointing to the lib source mounted in the container. For production, use a private pub server.
- Start with dart2js only (simpler). Add DDC hot reload later.
### For the iframe
- `frame.html` and the main app **must be served from the same origin** (or CORS-configured). The Flutter engine requires this.
- On each new "Run", **reload the iframe entirely** before injecting new JS. Trying to run a second Flutter app in the same iframe context causes engine conflicts.
- The iframe needs the Flutter engine JS pre-loaded in `frame.html` — these are the static files from `flutter build web` output (`flutter.js`, `flutter_service_worker.js`, etc.)
### For the Frontend Editor
- Use Monaco's `monaco.languages.registerCompletionItemProvider` to wire up `/api/complete` for autocomplete.
- Use Monaco's `monaco.editor.setModelMarkers` to display analysis errors from `/api/analyze`.
- Debounce analysis calls to 500ms; debounce compilation to only trigger on explicit Run button press.
---
 
## Deployment Checklist
 
- [ ] Fork `dart-lang/dart-pad`, keep only `pkgs/dart_services/`
- [ ] Add custom UI lib to template `pubspec.yaml` and `project_templates.dart`
- [ ] Run `grind build-project-templates` successfully locally
- [ ] `POST /api/compile` returns valid JS for a hello-world using your lib
- [ ] Build `frame.html` + `frame.js` — confirm Flutter boots in iframe from Blob URL
- [ ] Wire editor → compile API → iframe postMessage end to end
- [ ] Add `/api/analyze` → Monaco error markers
- [ ] Deploy `dart_services` as a container (needs Flutter SDK baked in, ~2GB image)
- [ ] Serve frontend + `frame.html` from same origin as the compiled output
---
 
## References
 
- DartPad source: https://github.com/dart-lang/dart-pad
- dart_services deep wiki: https://deepwiki.com/dart-lang/dart-pad
- Compilation details: https://deepwiki.com/dart-lang/dart-pad/3.2-code-compilation-and-execution
- Custom DartPad guide: https://medium.com/flutter-clan/how-to-create-a-custom-dartpad-b903939df94c
- Package support wiki: https://github.com/dart-lang/dart-pad/wiki/Package-and-plugin-support
 