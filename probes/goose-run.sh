#!/usr/bin/env bash
# Run goose (built from work/aaif-goose__goose) headless against the seams-lab MCP server.
# Usage: bash probes/goose-run.sh "<prompt>" [extra goose args...]   (default: stdio extension "lab")
set -uo pipefail
cd "$(dirname "$0")/.."
export GOOSE_PATH_ROOT=$PWD/.goose-root GOOSE_PROVIDER=openai GOOSE_MODEL=${SEAMS_MODEL:-grok-4.20-0309-non-reasoning}
export OPENAI_BASE_URL=https://api.x.ai/v1 OPENAI_API_KEY=$XAI_API_KEY GOOSE_DISABLE_KEYRING=1 GOOSE_TELEMETRY_ENABLED=false
prompt=$1; shift
ext=(--with-extension "lab:npx tsx server/server.ts")
[ "${SEAMS_HTTP:-}" ] && ext=(--with-streamable-http-extension "$SEAMS_HTTP")
exec ../aaif-goose__goose/target/release/goose run --no-session --no-profile --max-turns ${SEAMS_TURNS:-6} --output-format json "${ext[@]}" "$@" -t "$prompt"
