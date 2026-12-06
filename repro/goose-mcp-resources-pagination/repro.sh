#!/bin/sh
# goose: prompts and resources on page 2 of prompts/list and resources/list are never listed.
# npm install && GOOSE=/path/to/goose ./repro.sh
# mcp-probe is goose's hidden "MCP session without an LLM" command; it uses the same lease calls
# as the agent's list_resources tool and the /prompts slash commands.
cd "$(dirname "$0")"
root=$(mktemp -d)
echo '{"steps":[{"action":"listPrompts"},{"action":"listResources"}]}' |
  GOOSE_PATH_ROOT=$root GOOSE_DISABLE_KEYRING=1 GOOSE_TELEMETRY_ENABLED=false \
  "${GOOSE:-goose}" mcp-probe "node $PWD/server.mjs" --script - 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const r of JSON.parse(s).results){
    const items=r.action==="listPrompts"?r.result:r.result.resources;
    console.log(r.action.padEnd(14), items.map(x=>x.name).join(", "));}})'
rm -rf "$root"
