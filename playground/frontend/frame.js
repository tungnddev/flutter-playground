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

  window.addEventListener('unhandledrejection', (e) => {
    send('stderr', [`Unhandled rejection: ${e.reason}`]);
  });
})();

// Called by the compiled bootstrap to forward Flutter framework errors.
function reportFlutterError(e) {
  parent.postMessage({ sender: 'frame', type: 'stderr', message: String(e) }, '*');
}

// The template project package name — the compiled DDC bundle registers its
// libraries under these URIs (see kBootstrapFlutterCode in the backend).
const BOOTSTRAP_LIBRARY = 'package:dartpad_sample/bootstrap.dart';
const MAIN_LIBRARY = 'package:dartpad_sample/main.dart';

// Wrap the compiled JS (new DDC "canary"/library-bundle format) so it loads the
// SDK modules via require.js, runs the bundle, then boots via dartDevEmbedder.
// Mirrors dartpad_ui's ExecutionServiceImpl._decorateJavaScript (isNewDDC path).
function decorateForExecute(compiledScript) {
  const artifactsUrl = `${location.origin}/artifacts/`;
  return `
function dartPrint(message) {
  parent.postMessage({ 'sender': 'frame', 'type': 'stdout', 'message': message.toString() }, '*');
}
window.onerror = function(message, url, line, column, error) {
  var errorMessage = error == null ? '' : ', error: ' + error;
  parent.postMessage({ 'sender': 'frame', 'type': 'stderr', 'message': message + errorMessage }, '*');
};
require.config({
  "baseUrl": ${JSON.stringify(artifactsUrl)},
  "waitSeconds": 60,
  "onNodeCreated": function(node, config, id, url) { node.setAttribute('crossorigin', 'anonymous'); }
});
{
  let __ddcInitCode = function() { ${compiledScript} }
  function contextLoaded() {
    __ddcInitCode();
    dartDevEmbedder.runMain(${JSON.stringify(BOOTSTRAP_LIBRARY)}, {});
  }
  function moduleLoaderLoaded() {
    require(["dart_sdk_new", "flutter_web_new"], contextLoaded);
  }
  require(["ddc_module_loader"], moduleLoaderLoaded);
}
`;
}

// Wire up the Flutter engine-initializer callback. bootstrap.main() (invoked via
// dartDevEmbedder.runMain) eventually calls ui_web.bootstrapEngine() which fires
// _flutter.loader.didCreateEngineInitializer.
function installEngineInitializer(canvasKitBaseUrl) {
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
}

// Full (re)start: inject the decorated bundle and boot a fresh Flutter engine.
function runFlutterApp(compiledScript, canvasKitBaseUrl) {
  installEngineInitializer(canvasKitBaseUrl);

  // Remove any previously injected bundle so a restart is a clean slate.
  const old = document.getElementById('compiled-script');
  if (old && old.parentNode) old.parentNode.removeChild(old);

  const script = document.createElement('script');
  script.setAttribute('id', 'compiled-script');
  script.async = false;
  script.type = 'application/javascript';
  script.text = decorateForExecute(compiledScript);
  document.head.appendChild(script);
}

// Hot reload: the delta JS is applied via the DDC hot-reload runtime, then the
// Flutter tree is reassembled — no engine reboot, state is preserved.
function reloadFlutterApp(deltaScript) {
  const blob = new Blob([deltaScript], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  dartDevEmbedder.hotReload([url], [MAIN_LIBRARY]).then(() => {
    if (dartDevEmbedder.debugger.extensionNames.includes('ext.flutter.reassemble')) {
      dartDevEmbedder.debugger.invokeExtension('ext.flutter.reassemble', '{}');
    }
  }).catch((e) => {
    console.error('[frame] Hot reload failed:', String(e));
  });
}

window.addEventListener('load', function () {
  window.addEventListener('message', function (e) {
    const obj = e.data;
    if (obj.command === 'execute') {
      runFlutterApp(obj.js, obj.canvasKitBaseUrl);
    } else if (obj.command === 'executeReload') {
      reloadFlutterApp(obj.js);
    }
  }, false);

  parent.postMessage({ sender: 'frame', type: 'ready' }, '*');
});
