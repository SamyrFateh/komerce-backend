#!/bin/sh
# usage: tests/e2e/pixel-v42/run.sh <préfixe d'id>  — mesure un sous-ensemble (rapport.partiel.json)
cd "$(dirname "$0")/../../.." && NODE_PATH="${PIXEL_NODE_PATH:-/home/claude/pxdeps/node_modules}" PIXEL_V42=1 PIXEL_V42_ONLY="$1" npx playwright test hub-v42-pixel --reporter=dot >/dev/null 2>&1
PART=1 node tests/e2e/pixel-v42/show.js "$2" "${3:-40}"
