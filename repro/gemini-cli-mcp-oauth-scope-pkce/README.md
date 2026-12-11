# Gemini CLI: MCP OAuth ignores the challenge scope and does not check PKCE support

A fake MCP server answers `401` with `WWW-Authenticate: Bearer resource_metadata="…", scope="mcp:read"`.
Its protected resource metadata lists `scopes_supported: ["mcp:read","mcp:write"]`; the authorization
server metadata lists `scopes_supported: ["openid","profile","email","admin"]`. With `MODE=pkce` the
authorization server metadata has no `code_challenge_methods_supported`.

The script drives the same path as `mcp-client.ts` on a 401: `OAuthUtils.discoverOAuthFromWWWAuthenticate`,
then `MCPOAuthProvider.authenticate`. The `open` script here stands in for macOS `open` and follows the
authorization URL, so no browser opens.

```
npm i @google/gemini-cli-core@0.73.0
export CORE=$PWD/node_modules/@google/gemini-cli-core/dist/index.js
chmod +x open
printf 'Y\n' | MODE=scope OPEN_LOG=/dev/null HOME=$(mktemp -d) GEMINI_FORCE_ENCRYPTED_FILE_STORAGE=true PATH=$PWD:$PATH node repro.mjs
printf 'Y\n' | MODE=pkce  OPEN_LOG=/dev/null HOME=$(mktemp -d) GEMINI_FORCE_ENCRYPTED_FILE_STORAGE=true PATH=$PWD:$PATH node repro.mjs
```

Output on 0.73.0 and main 3b93d2ada (same on both):

```
{"mode":"scope","result":"authenticated","authorizeRequested":true,"scope":"openid profile email admin","code_challenge_method":"S256","resource":"http://127.0.0.1:53912/mcp"}
{"mode":"pkce","result":"authenticated","authorizeRequested":true,"scope":"openid profile email admin","code_challenge_method":"S256","resource":"http://127.0.0.1:53924/mcp"}
```

Expected (MCP authorization spec 2025-11-25): `scope` is `mcp:read`, and with `MODE=pkce` no authorization
request at all.
