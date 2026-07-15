const BACKEND = 'http://localhost:8080';
const API = `${BACKEND}/api/v3`;
const CANVASKIT_BASE = `${location.origin}/canvaskit/`;

const HELLO_WORLD = `import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';

void main() => runApp(const MyApp());

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Scaffold(
        backgroundColor: const Color(0xFF1e1e2e),
        body: const Center(child: HelloWidget()),
      ),
    );
  }
}

class HelloWidget extends StatelessWidget {
  const HelloWidget({super.key});

  @override
  Widget build(BuildContext context) {
    return Text(
      'Hello, Flutter!',
      style: const TextStyle(
        fontSize: 40,
        fontWeight: FontWeight.bold,
        color: Color(0xFFcba6f7),
      ),
    )
        .animate()
        .fadeIn(duration: 600.ms)
        .slideY(begin: 0.3, curve: Curves.easeOut);
  }
}
`;

let editor = null;
let analyzeTimeout = null;
let frameReady = false;
let pendingExecute = null;

// Hot-reload state. `lastDeltaDill` is the base64 kernel returned by the last
// compile; it must be sent back on the next reload. `hasRun` gates hot reload
// (DartPad only allows reload after the app has run at least once).
let lastDeltaDill = null;
let hasRun = false;

// ── Monaco setup ──────────────────────────────────────────────────────────────
require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.46.0/min/vs' } });
require(['vs/editor/editor.main'], () => {
  monaco.languages.register({ id: 'dart' });

  editor = monaco.editor.create(document.getElementById('editor-container'), {
    value: HELLO_WORLD,
    language: 'dart',
    theme: 'vs-dark',
    fontSize: 13,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: 2,
    fontFamily: "'Fira Mono', 'Cascadia Code', 'JetBrains Mono', monospace",
  });

  // Ctrl/Cmd+Enter → reload if possible, else full restart (DartPad behaviour).
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => reloadOrRun());
  // Ctrl/Cmd+S → hot reload (and swallow the browser's save dialog).
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => hotReload());
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => format());

  editor.getModel().onDidChangeContent(() => {
    clearTimeout(analyzeTimeout);
    analyzeTimeout = setTimeout(analyze, 600);
  });

  // Autocomplete via the backend analysis server (/api/v3/complete).
  monaco.languages.registerCompletionItemProvider('dart', {
    triggerCharacters: ['.', '('],
    async provideCompletionItems(model, position) {
      const offset = model.getOffsetAt(position);
      try {
        const res = await fetch(`${API}/complete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: model.getValue(), offset }),
        });
        if (!res.ok) return { suggestions: [] };

        const data = await res.json();
        const start = model.getPositionAt(data.replacementOffset ?? offset);
        const end = model.getPositionAt(
          (data.replacementOffset ?? offset) + (data.replacementLength ?? 0),
        );
        const range = new monaco.Range(
          start.lineNumber, start.column, end.lineNumber, end.column,
        );

        const suggestions = (data.suggestions ?? []).map((s) => ({
          label: s.displayText ?? s.completion,
          insertText: s.completion,
          kind: mapCompletionKind(s.elementKind ?? s.kind),
          detail: s.returnType ?? s.elementParameters ?? '',
          range,
          // Higher relevance should sort first; Monaco sorts sortText ascending.
          sortText: String(1_000_000 - (s.relevance ?? 0)).padStart(9, '0'),
          tags: s.deprecated ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
        }));
        return { suggestions };
      } catch (_) {
        return { suggestions: [] };
      }
    },
  });

  // Initial analysis after a short delay
  setTimeout(analyze, 800);
});

// Map Dart analysis-server element kinds to Monaco completion item kinds.
function mapCompletionKind(kind) {
  const K = monaco.languages.CompletionItemKind;
  switch (kind) {
    case 'CLASS':
    case 'MIXIN': return K.Class;
    case 'CONSTRUCTOR': return K.Constructor;
    case 'METHOD':
    case 'FUNCTION':
    case 'FUNCTION_TYPE_ALIAS': return K.Method;
    case 'GETTER':
    case 'SETTER':
    case 'FIELD': return K.Field;
    case 'ENUM': return K.Enum;
    case 'ENUM_CONSTANT': return K.EnumMember;
    case 'TOP_LEVEL_VARIABLE':
    case 'LOCAL_VARIABLE':
    case 'PARAMETER': return K.Variable;
    case 'LIBRARY':
    case 'PREFIX':
    case 'IMPORT': return K.Module;
    case 'KEYWORD': return K.Keyword;
    default: return K.Text;
  }
}

// ── iframe communication ──────────────────────────────────────────────────────
const iframe = document.getElementById('preview-frame');

window.addEventListener('message', (e) => {
  if (e.source !== iframe.contentWindow) return;
  const { type, message } = e.data;

  if (type === 'ready') {
    frameReady = true;
    if (pendingExecute) {
      iframe.contentWindow.postMessage(pendingExecute, '*');
      pendingExecute = null;
    }
    return;
  }

  if (type === 'app-ready') {
    setStatus('Ready');
    document.getElementById('run-btn').disabled = false;
    updateReloadButton();
    return;
  }
  if (type === 'stdout') logConsole(message, 'out');
  if (type === 'stderr') logConsole(message, 'err');
});

// ── Compile & run ─────────────────────────────────────────────────────────────
document.getElementById('run-btn').addEventListener('click', runRestart);
document.getElementById('reload-btn').addEventListener('click', hotReload);
document.getElementById('format-btn').addEventListener('click', format);
document.getElementById('clear-console').addEventListener('click', clearConsole);

function updateReloadButton() {
  document.getElementById('reload-btn').disabled = !(hasRun && lastDeltaDill);
}

// Ctrl/Cmd+Enter: hot reload if the app is already running, else full restart.
function reloadOrRun() {
  if (hasRun && lastDeltaDill) hotReload();
  else runRestart();
}

// Full restart: fresh engine in a clean iframe (new DDC module system).
async function runRestart() {
  if (!editor) return;

  const source = editor.getValue();
  document.getElementById('run-btn').disabled = true;
  document.getElementById('reload-btn').disabled = true;
  setStatus('Compiling…');
  showLoading(true);
  clearError();

  try {
    const res = await fetch(`${API}/compileNewDDC`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });

    if (!res.ok) {
      showError(await res.text());
      setStatus('Compile error');
      return;
    }

    const data = await res.json();
    if (!data.result) {
      showError('Compilation returned no output.');
      setStatus('Compile error');
      return;
    }

    lastDeltaDill = data.deltaDill ?? null;
    hasRun = true;

    clearConsole();
    setStatus('Running…');

    // Reload the iframe for a clean slate, then execute once ready.
    frameReady = false;
    pendingExecute = {
      command: 'execute',
      js: data.result,
      canvasKitBaseUrl: CANVASKIT_BASE,
    };
    iframe.src = 'frame.html';

  } catch (err) {
    showError(`Network error: ${err.message}`);
    setStatus('Error');
  } finally {
    showLoading(false);
    document.getElementById('run-btn').disabled = false;
    updateReloadButton();
  }
}

// Hot reload: recompile only main.dart against the last-accepted kernel and
// apply the delta without rebooting the engine (state preserved).
async function hotReload() {
  if (!editor) return;
  if (!hasRun || !lastDeltaDill) return; // nothing to reload into yet

  const source = editor.getValue();
  document.getElementById('reload-btn').disabled = true;
  setStatus('Reloading…');
  clearError();

  try {
    const res = await fetch(`${API}/compileNewDDCReload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, deltaDill: lastDeltaDill }),
    });

    if (!res.ok) {
      // Keep the running app; just surface the error.
      showError(await res.text());
      setStatus('Reload error');
      return;
    }

    const data = await res.json();
    if (!data.result) {
      showError('Reload returned no output.');
      setStatus('Reload error');
      return;
    }

    lastDeltaDill = data.deltaDill ?? lastDeltaDill;
    setStatus('Reloaded');
    iframe.contentWindow.postMessage(
      { command: 'executeReload', js: data.result },
      '*',
    );

  } catch (err) {
    showError(`Network error: ${err.message}`);
    setStatus('Error');
  } finally {
    updateReloadButton();
  }
}

// ── Format ───────────────────────────────────────────────────────────────────
async function format() {
  if (!editor) return;

  const source = editor.getValue();
  const pos = editor.getPosition();

  try {
    const res = await fetch(`${API}/format`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, offset: editor.getModel().getOffsetAt(pos) }),
    });

    if (!res.ok) return;

    const data = await res.json();
    if (data.source && data.source !== source) {
      editor.setValue(data.source);
      if (data.offset != null) {
        const newPos = editor.getModel().getPositionAt(data.offset);
        editor.setPosition(newPos);
      }
    }
  } catch (_) {}
}

// ── Analyze ───────────────────────────────────────────────────────────────────
async function analyze() {
  if (!editor) return;

  const source = editor.getValue();
  try {
    const res = await fetch(`${API}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
    });

    if (!res.ok) return;

    const data = await res.json();
    const markers = (data.issues ?? []).map((issue) => {
      const loc = issue.location || {};
      return {
        severity:
          issue.kind === "error"
            ? monaco.MarkerSeverity.Error
            : issue.kind === "warning"
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Info,
        message: issue.message,
        startLineNumber: loc.line,
        startColumn: loc.column,
        endLineNumber: loc.line,
        endColumn: (loc.column ?? 0) + (loc.charLength ?? 1),
      };
    });

    monaco.editor.setModelMarkers(editor.getModel(), "dart-analyze", markers);
  } catch (_) {}
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(text) {
  document.getElementById('status-text').textContent = text;
}

function showLoading(on) {
  document.getElementById('loading-overlay').classList.toggle('active', on);
}

function showError(msg) {
  const el = document.getElementById('error-banner');
  el.textContent = msg;
  el.classList.add('active');
}

function clearError() {
  document.getElementById('error-banner').classList.remove('active');
}

function logConsole(msg, cls = 'info') {
  const out = document.getElementById('console-output');
  const line = document.createElement('div');
  line.className = `line ${cls}`;
  line.textContent = msg;
  out.appendChild(line);
  out.scrollTop = out.scrollHeight;
}

function clearConsole() {
  document.getElementById('console-output').innerHTML = '';
}
