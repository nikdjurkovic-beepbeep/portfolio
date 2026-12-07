#!/bin/bash
# Fresh local environment: mock GitHub/Pages/checker + wrangler dev with an empty local D1.
pkill -f mock-github.mjs; pkill -f "wrangler dev"; pkill -f workerd; sleep 1
cd "$(dirname "$0")/.."
# The mock site is a fixed snapshot of the repository, so tests do not depend on live content
# (pages moved into /seo-studies/ and /seo-tools/ on 2026-12-07; the suites rehearse that move).
FIXTURE_REF="${FIXTURE_REF:-daa78c9}"
FIXTURE_DIR="${CMS_FIXTURE:-/tmp/cms-fixture}"
rm -rf "$FIXTURE_DIR" && mkdir -p "$FIXTURE_DIR" && git -C .. archive "$FIXTURE_REF" | tar -x -C "$FIXTURE_DIR"
node test/mock-github.mjs "$FIXTURE_DIR" > /tmp/mock.log 2>&1 &
cd worker && rm -rf .wrangler/state && npx wrangler d1 migrations apply nikolaseo-cms --local > /tmp/migrate.log 2>&1
# The legacy suites sign in with passwords only; test/api3.test.mjs turns 2FA enforcement back on and tests it.
npx wrangler d1 execute nikolaseo-cms --local --command "UPDATE settings SET value = 'none' WHERE key = 'require_2fa'" > /dev/null 2>&1
npx wrangler dev --local --port 8787 --test-scheduled > /tmp/wrangler.log 2>&1 &
for i in $(seq 1 30); do curl -s localhost:8787/cms-api/setup >/dev/null 2>&1 && break; sleep 1; done
echo ready
