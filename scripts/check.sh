#!/usr/bin/env bash
# Everything a change has to pass: types, lint, unit + integration tests, end-to-end tests.
# Needs the local services: scripts/services.sh start
set -euo pipefail
cd "$(dirname "$0")/.."
echo "── 型チェック (tsc)"; npm run -s check
echo "── リント (ESLint)"; npm run -s lint
echo "── 単体・結合テスト (Vitest)"; npm test --silent
echo "── E2E テスト (Playwright)"; bash scripts/e2e.sh
echo "すべて合格しました"
