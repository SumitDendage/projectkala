#!/usr/bin/env bash
# Starts everything the tests need, as it runs live but on this machine:
#   the backend (Supabase function "hg") in Deno on :8790, the site on :8787,
#   stand-ins for Claude (:9911), Wikipedia (:9912), and NASA, OpenTopoData, OpenStreetMap, Wikivoyage and
#   Google sign-in (:9913). Needs a local Postgres with supabase/schema.sql
#   applied (DATABASE_URL below) and Deno (via npx). Emails are written to $MAIL_LOG.
set -e
cd "$(dirname "$0")"
OUT=${OUT:-/tmp/hg-tests}; mkdir -p "$OUT"
export MAIL_LOG=${MAIL_LOG:-$OUT/mail.log}
nohup node mock-anthropic.js > "$OUT/mock-anthropic.log" 2>&1 &
nohup node mock-wiki.js > "$OUT/mock-wiki.log" 2>&1 &
nohup node mock-sources.js > "$OUT/mock-sources.log" 2>&1 &
nohup python3 static-site.py > "$OUT/site.log" 2>&1 &
cd ../supabase/functions/hg
DATABASE_URL=${DATABASE_URL:-postgres://hg_app:local-test-only@127.0.0.1:54329/postgres} DATABASE_SSL=off \
ADMIN_EMAILS=admin@example.com SITE_URL=http://127.0.0.1:8787 ALLOW_TEST_CLOCK=1 \
WIKI_BASE=http://127.0.0.1:9912 NASA_BASE=http://127.0.0.1:9913/nasa ELEVATION_URL=http://127.0.0.1:9913/topo/v1/srtm90m \
OVERPASS_URLS=http://127.0.0.1:9913/overpass-busy,http://127.0.0.1:9913/overpass WIKIVOYAGE_BASE=http://127.0.0.1:9913/wv \
GOOGLE_CLIENT_ID=test-client.apps.googleusercontent.com GOOGLE_CERTS_URL=http://127.0.0.1:9913/google/certs \
ANTHROPIC_API_KEY=sk-test ANTHROPIC_BASE_URL=http://127.0.0.1:9911 PORT=8790 \
nohup npx -y deno@2 run -A index.ts > "$OUT/api.log" 2>&1 &
for i in $(seq 1 90); do curl -s -m 2 http://127.0.0.1:8790/hg/v1/health >/dev/null && break; sleep 2; done
curl -sS 'http://127.0.0.1:8790/hg/v1/health?check=db'; echo
