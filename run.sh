#!/usr/bin/env bash
# Keeps GroomRoom alive: restarts if node exits for any reason.
set -u
cd "$(dirname "$0")"
PORT="${PORT:-3000}"
export PORT
while true; do
  node serve.js
  code=$?
  echo "[run] server exited with $code — restarting in 2s"
  sleep 2
done
