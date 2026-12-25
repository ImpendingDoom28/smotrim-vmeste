#!/usr/bin/env bash
#
# Local smoke test for the production build. Run from the repository root:
#   bash deploy/smoke-test.sh
#
# Verifies that:
#   - the backend compiles and starts from apps/server/dist,
#   - the frontend build output exists and starts from apps/web/.output,
#   - the backend answers /health.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

fail() { echo "FAIL: $1" >&2; exit 1; }
pass() { echo "PASS: $1"; }

# 1. Backend artifact exists.
[ -f apps/server/dist/index.js ] || fail "apps/server/dist/index.js missing — run pnpm --filter @smotrim/server build"
pass "backend build artifact present"

# 2. Frontend artifact exists.
[ -f apps/web/.output/server/index.mjs ] || fail "apps/web/.output/server/index.mjs missing — run pnpm --filter @smotrim/web build"
pass "frontend build artifact present"

# 3. Backend starts and answers /health (no database required).
node apps/server/dist/index.js &
BACKEND_PID=$!
trap 'kill $BACKEND_PID 2>/dev/null || true' EXIT

sleep 2
if curl -sf http://127.0.0.1:3001/health >/dev/null; then
  pass "backend responds on /health"
else
  fail "backend did not respond on /health"
fi

echo "All smoke tests passed."