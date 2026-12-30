#!/bin/sh
# Opens the setup page of Connector Studio in your browser.
# Nothing is installed or changed until you press a button there.
cd "$(dirname "$0")/studio" || exit 1

if ! node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24||(a===24&&b>=15)?0:1)" 2>/dev/null; then
  echo
  echo "  Connector Studio needs Node.js 24.15 or later."
  echo "  Get it from https://nodejs.org, then run this again."
  echo
  exit 1
fi

exec node apps/setup/src/main.ts "$@"
