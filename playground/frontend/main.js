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

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => compile());
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => format());

  editor.getModel().onDidChangeContent(() => {
    clearTimeout(analyzeTimeout);
    analyzeTimeout = setTimeout(analyze, 600);
  });

  // Initial analysis after a short delay
  setTimeout(analyze, 800);
});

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
    return;
  }
  if (type === 'stdout') logConsole(message, 'out');
  if (type === 'stderr') logConsole(message, 'err');
});

// ── Compile & run ─────────────────────────────────────────────────────────────
document.getElementById('run-btn').addEventListener('click', compile);
document.getElementById('format-btn').addEventListener('click', format);
document.getElementById('clear-console').addEventListener('click', clearConsole);

async function compile() {
  if (!editor) return;

  const source = editor.getValue();
  document.getElementById('run-btn').disabled = true;
  setStatus('Compiling…');
  showLoading(true);
  clearError();

  try {
    const res = await fetch(`${API}/compileDDC`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });

    if (!res.ok) {
      const text = await res.text();
      showError(text);
      setStatus('Compile error');
      document.getElementById('run-btn').disabled = false;
      return;
    }

    const data = await res.json();

    if (!data.result) {
      showError('Compilation returned no output.');
      setStatus('Compile error');
      document.getElementById('run-btn').disabled = false;
      return;
    }

    clearConsole();
    setStatus('Running…');

    // Reload the iframe for a clean slate, then execute once ready.
    frameReady = false;
    pendingExecute = {
      command: 'execute',
      js: data.result,
      canvasKitBaseUrl: CANVASKIT_BASE,
      backendUrl: BACKEND,
    };
    iframe.src = 'frame.html';

  } catch (err) {
    showError(`Network error: ${err.message}`);
    setStatus('Error');
    document.getElementById('run-btn').disabled = false;
  } finally {
    showLoading(false);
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
