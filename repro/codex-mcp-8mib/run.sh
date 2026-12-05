#!/bin/bash
# Usage: ./run.sh [bytes] [extra codex -c overrides...]
# CODEX=/path/to/codex to use another build (default: the pinned npm release).
# Runs `codex exec` against a scripted model and a stdio MCP server whose first result is <bytes> long.
cd "$(dirname "$0")"
BYTES=${1:-9000000}; shift
node model.mjs "$BYTES" & MODEL=$!
sleep 1
HOME_DIR=$(mktemp -d)
cat > "$HOME_DIR/config.toml" <<TOML
model = "scripted"
model_provider = "scripted"
approval_policy = "never"
sandbox_mode = "read-only"

[model_providers.scripted]
name = "scripted"
base_url = "http://127.0.0.1:4731/v1"
wire_api = "responses"

[mcp_servers.lab]
command = "node"
args = ["$PWD/server.mjs"]
default_tools_approval_mode = "approve"
TOML
CODEX_HOME="$HOME_DIR" ${CODEX:-npx codex} exec --skip-git-repo-check "$@" go > codex.log 2>&1 < /dev/null
kill $MODEL; wait $MODEL 2>/dev/null; rm -rf "$HOME_DIR"
