# goose on macOS: a stdio extension that ignores stdin EOF outlives `goose run`

When `goose run` exits normally, the stdio extension gets stdin EOF and nothing else: no SIGTERM, no SIGKILL. An
extension that doesn't exit on EOF keeps running, reparented to launchd (PPID 1). The MCP spec (2025-11-25,
Lifecycle, Shutdown, stdio) has the client follow EOF with SIGTERM and then SIGKILL.

On Linux goose arms `PR_SET_PDEATHSIG` (SIGTERM) for extensions, but only under `#[cfg(target_os = "linux")]`
(`crates/oi-kit-agent/src/subprocess.rs:11-28` and `76-81` on main 0b4066a83b; added in PR #8242 for #8229).

```
node repro.mjs <path to goose binary>
```

No npm dependencies. `repro.mjs` starts a fake OpenAI-compatible model on 127.0.0.1 that answers every chat request
with "done", then runs `goose run --no-session --no-profile --with-extension "lab:node server.mjs <log>" -t hi`
with `GOOSE_PROVIDER=openai` pointed at it. goose starts the extension, gets one answer and exits. `server.mjs` is a
hand-written stdio MCP server (no SDK) that logs `stdin eof` and `SIGTERM`, keeps running after EOF and exits on
SIGTERM. Five seconds after goose exits the script checks the server's PPID, then kills it.

Expected: the server gets stdin EOF, then SIGTERM, and is gone.

Actual, 2 of 2 runs each on goose 1.62.0 (built from tag v1.62.0) and on a build of main 0b4066a83b (2026-12-07,
still reports 1.62.0), macOS 27 arm64, Node 26.13.1:

```
1.62.0 on darwin: goose run exited with code 0 after 339 ms
extension pid 42909 saw (relative to goose exit): stdin eof -3 ms
5 s after goose exited: extension still running, ppid 1
```

Not tested on Linux, where the parent-death SIGTERM should end this server.

Found by the `stdiotransport` scenario (cases `f`/`f2`: `stdin closed +2 ms, SIGTERM never, gone RUNNING (PPID 1,
ORPHAN)` for goose 1.61.0 in the matrix).
