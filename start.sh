#!/usr/bin/env bash
# GroomRoom — start the app on http://localhost:3000
#
# No dependencies to install: the server runs on Node's standard library only.
# (Express was replaced by micro-http.js, so a wiped node_modules can't stop it.)
set -u
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required (v18 or newer). Get it at https://nodejs.org"
  exit 1
fi

echo ""
echo "  GroomRoom is starting on http://localhost:3000"
echo "  Salon:    http://localhost:3000/"
echo "  Bookings: http://localhost:3000/portal.html  (or sign in with your email)"
echo "  Owner:    http://localhost:3000/dashboard.html  (PIN 1234)"
echo ""
exec ./run.sh
