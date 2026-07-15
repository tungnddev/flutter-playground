#!/usr/bin/env python3
"""Minimal static file server with correct MIME types and CORS headers."""
import http.server
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8081

class Handler(http.server.SimpleHTTPRequestHandler):
    # HTTP/1.1 enables keep-alive so the browser can reuse connections instead
    # of reopening one per asset (needs the Content-Length that the base handler
    # already sends for files).
    protocol_version = 'HTTP/1.1'

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'application/javascript',
        '.wasm': 'application/wasm',
        '.dart': 'application/dart',
    }

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # silent


# ThreadingHTTPServer serves each request on its own thread. The default
# single-threaded server serializes requests, so a large asset (canvaskit.wasm
# ~6MB, dart_sdk_new.js, flutter_web_new.js) blocks every other request and the
# page appears to hang while loading.
class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True       # don't block shutdown on in-flight requests
    allow_reuse_address = True  # avoid "Address already in use" on quick restart

print(f'Frontend → http://localhost:{PORT}')
with Server(('', PORT), Handler) as httpd:
    httpd.serve_forever()
