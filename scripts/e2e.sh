#!/usr/bin/env bash
# End-to-end tests: builds the web app, seeds its own database (fumibako_e2e) and search index,
# writes the upload files and runs Playwright against the server on 127.0.0.1:8021
# (Playwright starts and stops it).
set -euo pipefail
cd "$(dirname "$0")/.."
export DATABASE_URL=${E2E_DATABASE_URL:-postgres://fumibako@localhost:5439/fumibako_e2e}
export MEILI_INDEX=fumibako_e2e FUMIBAKO_VAR_DIR=var/e2e FUMIBAKO_TODAY=2026-12-30 MAIL_MODE=off
npx vite build --logLevel warn
npx tsx scripts/seed.ts
npx tsx scripts/demo-files.ts > /dev/null
npx playwright test "$@"
