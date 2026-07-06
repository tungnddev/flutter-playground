// Intercept console output and errors, forwarding them to the parent.
(function () {
  const _log = console.log.bind(console);
  const _warn = console.warn.bind(console);
  const _error = console.error.bind(console);

  function send(type, args) {
    try {
      parent.postMessage({ sender: 'frame', type, message: args.join(' ') }, '*');
    } catch (_) {}
  }

  console.log = (...a) => { _log(...a); send('stdout', a); };
  console.warn = (...a) => { _warn(...a); send('stdout', a); };
  console.error = (...a) => { _error(...a); send('stderr', a); };

  window.onerror = (message, _src, line, col) => {
    send('stderr', [`Error at ${line}:${col}: ${message}`]);
    return false;
  };

  window.addEventListener('unhandledrejection', (e) => {
    send('stderr', [`Unhandled rejection: ${e.reason}`]);
  });
})();

// Called by the compiled bootstrap to forward Flutter framework errors.
function reportFlutterError(e) {
  parent.postMessage({ sender: 'frame', type: 'stderr', message: String(e) }, '*');
}

function runFlutterApp(compiledScript, canvasKitBaseUrl, _backendUrl) {
  // Serve AMD artifacts from the same origin to avoid cross-origin script errors.
  require.config({
    paths: {
      dart_sdk:    `${location.origin}/artifacts/dart_sdk`,
      flutter_web: `${location.origin}/artifacts/flutter_web`,
    },
  });

  const blob = new Blob([compiledScript], { type: 'text/javascript' });
  const blobUrl = URL.createObjectURL(blob);

  // Wire up the engine-initializer callback BEFORE bootstrap.main() is called.
  // bootstrap.main() → ui_web.bootstrapEngine() → _flutter.loader.didCreateEngineInitializer()
  window._flutter = window._flutter || {};
  window._flutter.loader = window._flutter.loader || {};
  window._flutter.loader.didCreateEngineInitializer = async (engineInitializer) => {
    try {
      const appRunner = await engineInitializer.initializeEngine({
        canvasKitBaseUrl,
        assetBase: 'frame/',
      });
      await appRunner.runApp();
      parent.postMessage({ sender: 'frame', type: 'app-ready' }, '*');
    } catch (e) {
      console.error('[frame] Engine init error:', String(e));
    }
  };

  // Inject the blob as a <script> tag. When it loads, it calls
  // define('dartpad_main', ['dart_sdk','flutter_web'], factory) via require.js.
  // Once require.js resolves those AMD deps, we call bootstrap.main() to boot Flutter.
  const script = document.createElement('script');
  script.type = 'application/javascript';
  script.src = blobUrl;
  script.onerror = (e) => console.error('[frame] Script load error:', String(e));
  script.onload = () => {
    require(['dartpad_main'], (m) => {
      try {
        // Flutter 3.27.x exports as `bootstrap`; 3.38.x exports as `dartpad_sample__bootstrap`.
        const bootstrap = m && (m.bootstrap || m.dartpad_sample__bootstrap);
        if (!bootstrap || typeof bootstrap.main !== 'function') {
          console.error('[frame] bootstrap.main not found. exports:', JSON.stringify(Object.keys(m || {})));
          return;
        }
        bootstrap.main(); // async; engine lifecycle handled via didCreateEngineInitializer
      } catch (e) {
        console.error('[frame] bootstrap.main() threw:', String(e));
      }
    }, (err) => {
      console.error('[frame] require(dartpad_main) failed:', String(err));
    });
  };
  document.head.appendChild(script);
}

window.addEventListener('load', function () {
  window.addEventListener('message', function (e) {
    const obj = e.data;
    if (obj.command === 'execute') {
      runFlutterApp(
        obj.js,
        obj.canvasKitBaseUrl,
        obj.backendUrl || 'http://localhost:8080',
      );
    }
  }, false);

  parent.postMessage({ sender: 'frame', type: 'ready' }, '*');
});
