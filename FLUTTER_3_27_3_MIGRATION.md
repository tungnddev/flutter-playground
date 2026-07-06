# Flutter 3.27.3 Migration Notes

## Overview

Migrated the dart-pad-demo playground from Flutter 3.38.10 (Dart 3.10.9) to
Flutter 3.27.3 (Dart 3.6.1). The backend `dart_services` was originally written
targeting Dart ≥3.10.0; several adjustments were required.

---

## Changes Made

### 1. SDK constraints lowered (`^3.10.0` → `^3.6.0`)

All three pubspec files had their `environment.sdk` field updated:

| File | Old | New |
|------|-----|-----|
| `playground/backend/pubspec.yaml` | `^3.10.0` | `^3.6.0` |
| `pkgs/dart_services/pubspec.yaml` | `^3.10.0` | `^3.6.0` |
| `pkgs/dartpad_shared/pubspec.yaml` | `^3.10.0` | `^3.6.0` |

---

### 2. `dependency_overrides` added (workspace root pubspec)

Several direct/transitive dependencies had SDK requirements beyond 3.6.1.
They were pinned via `dependency_overrides` in the workspace `pubspec.yaml`:

```yaml
dependency_overrides:
  analyzer: 7.7.1          # ^10.0.0 requires Dart ≥3.9
  bazel_worker: 1.1.3       # ^1.1.5 requires Dart ≥3.9
  build_runner: 2.4.15      # ^2.10.x requires Dart ≥3.7
  dart_flutter_team_lints: 3.2.1  # ^3.5.2 requires Dart ≥3.8
  json_serializable: 6.9.5  # ^6.11.x requires Dart ≥3.8
  synchronized: 3.3.0+3     # ^3.4.0 requires Dart ≥3.7
```

---

### 3. Gemini AI stub (`lib/src/generative_ai.dart`)

`google_cloud_rpc` and `google_cloud_ai_generativelanguage_v1beta` have **no
version** compatible with Dart 3.6.1 (all versions require `^3.9.0`).

Since Gemini is already disabled when `GEMINI_API_KEY` is unset, the file was
replaced with a no-op stub that preserves the same public interface
(`suggestFix`, `generateCode`, `updateCode`, `cleanCode`).

The two packages were removed from `dart_services/pubspec.yaml`.

---

### 4. Redis cache removed (`lib/src/caching.dart`)

`resp_client` (used for the Redis cache) only supports Dart `<3.0.0` — there
is no Dart 3.x release.

Since the playground runs locally without Redis, `RedisCache` was removed from
`caching.dart` and `server.dart` was updated to always use `NoopCache()`.

The `resp_client` dependency was removed from `dart_services/pubspec.yaml`.

---

### 5. Dependency JSON regenerated

```bash
dart run grinder update-pub-dependencies
```

This regenerates `tool/dependencies/pub_dependencies_stable.json` using the
current Flutter SDK. The old file pinned `timezone: 0.11.0` (requires
`^3.10.0`); the new resolution automatically selects `timezone: 0.10.1`.

---

### 6. Rebuild project templates & artifacts

```bash
dart run grinder build-project-templates
dart run grinder                          # builds dart_sdk.js, flutter_web.js
```

Flutter 3.27.3's grinder copies the **AMD-format** `dart_sdk.js` from
`amd-canvaskit-sound/` (not the new DDC bundle format), so no manual fix is
needed for this version.

---

### 7. Copy artifacts to frontend

```bash
cp artifacts/dart_sdk.js       ../../frontend/artifacts/
cp artifacts/dart_sdk.js.map   ../../frontend/artifacts/
cp artifacts/flutter_web.js    ../../frontend/artifacts/
cp artifacts/flutter_web.js.map ../../frontend/artifacts/
```

---

## Verification

```
$ curl http://localhost:8080/api/v3/version
→ dartVersion: 3.6.1 | flutterVersion: 3.27.3   ✓

$ curl -X POST http://localhost:8080/api/v3/compileDDC …
→ Compile OK — output size: 1,204,408 bytes        ✓

$ curl http://localhost:8081/
→ HTTP 200                                          ✓
```

---

## Compatibility Matrix

| Package | Required by | Old version | New version | Fix |
|---------|-------------|-------------|-------------|-----|
| `analyzer` | dart_services | 10.x (`^3.9`) | 7.7.1 (`^3.5`) | override |
| `bazel_worker` | dart_services | 1.1.5 (`^3.9`) | 1.1.3 (`^3.4`) | override |
| `build_runner` | dartpad_shared | 2.10.x (`^3.7`) | 2.4.15 (`^3.6`) | override |
| `dart_flutter_team_lints` | both | 3.5.2 (`^3.8`) | 3.2.1 (`^3.5`) | override |
| `json_serializable` | dartpad_shared | 6.11.x (`^3.8`) | 6.9.5 (`^3.6`) | override |
| `synchronized` | dart_services | 3.4.x (`^3.7`) | 3.3.0+3 (`^3.5`) | override |
| `google_cloud_rpc` | generative_ai | 0.4.0 (`^3.9`) | — | stubbed |
| `google_cloud_ai_*` | generative_ai | 0.4.0 (`^3.9`) | — | stubbed |
| `resp_client` | caching | 1.2.0 (`<3.0`) | — | removed |
| `timezone` | transitive | 0.11.0 (`^3.10`) | 0.10.1 (auto) | regen deps |
