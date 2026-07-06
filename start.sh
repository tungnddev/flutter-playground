#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/playground/backend/pkgs/dart_services"
FRONTEND_DIR="$SCRIPT_DIR/playground/frontend"

echo "Starting backend (dart_services) on port 8080…"
(cd "$BACKEND_DIR" && dart run bin/server.dart --port 8080) &
BACKEND_PID=$!

echo "Starting frontend on port 8081…"
(cd "$FRONTEND_DIR" && python3 serve.py 8081) &
FRONTEND_PID=$!

echo ""
echo "  Backend  → http://localhost:8080"
echo "  Frontend → http://localhost:8081"
echo ""
echo "Press Ctrl+C to stop both servers."

trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; echo 'Stopped.'" INT TERM
wait
