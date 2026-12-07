# AI SDK MCP stdio transport: a call hangs forever when the server closes stdout; close() skips stdin EOF and SIGKILL

Two problems in `packages/mcp/src/tool/mcp-stdio/mcp-stdio-transport.ts` (main 8f381816e3):

1. `onclose` fires only from the child process `close` event (lines 62-65), which Node emits after the process
   has exited and all its stdio streams are closed. Nothing listens for stdout `end`. A server that closes stdout
   and keeps running leaves every pending request waiting, and `callTool` has no default timeout, so it waits
   forever.
2. `close()` (lines 102-106) only aborts the spawn signal, which sends SIGTERM at once. It never closes stdin
   first and never follows up with SIGKILL, so a server that ignores SIGTERM outlives `close()`. The MCP spec
   (2025-11-25, Lifecycle, Shutdown, stdio) says the client SHOULD close the server's input stream first, wait,
   then send SIGTERM, then SIGKILL.

```
npm install
node repro.mjs                                            # @ai-sdk/mcp 2.0.110
AI_SDK_MCP=/path/to/ai/packages/mcp node repro.mjs        # local build: pnpm exec turbo build --filter=@ai-sdk/mcp
WAIT_MS=120000 node repro.mjs                             # wait longer in part 1
```

`server.mjs` is a hand-written stdio MCP server (no SDK) that logs `stdin eof` and `SIGTERM` with timestamps.
Tool `closeout` closes fd 1 without answering and keeps running. With `stubborn` it ignores stdin EOF and SIGTERM.

Part 1 calls `closeout` and waits `WAIT_MS` (10 s). Part 2 connects to a `stubborn` server, calls `close()`,
waits 5 s and checks the server process.

Expected: part 1 rejects with "Connection closed" right after stdout EOF. Part 2: the server sees stdin EOF first,
then SIGTERM after a grace period, and is gone after SIGKILL.

Actual, 2 of 2 runs each on @ai-sdk/mcp 2.0.110 and on main 8f381816e3 (2026-12-07), Node 26.13.1, macOS:

```
1. callTool(closeout) after the server closed stdout: still pending after 10 s (10002 ms); server alive: true
2. close() returned in 0 ms
   server saw: SIGTERM +0 ms; 5 s after close(): server alive: true
```

With `WAIT_MS=120000` (2.0.110): `still pending after 120 s (120006 ms)`.

## Failing tests for `packages/mcp/src/tool/mcp-stdio/mcp-stdio-transport.test.ts`

They use the file's mocked child process. On main 8f381816e3
(`pnpm exec vitest run --config vitest.node.config.js src/tool/mcp-stdio/mcp-stdio-transport.test.ts`):

```
× should call onclose when stdout ends while the process keeps running
× should close stdin before terminating the server
AssertionError: expected "vi.fn()" to be called at least once
Tests  2 failed | 11 passed (13)
```

```ts
  describe('server closes stdout', () => {
    it('should call onclose when stdout ends while the process keeps running', async () => {
      mockChildProcess.on.mockImplementation(
        (event: string, callback: () => void) => {
          if (event === 'spawn') {
            callback();
          }
        },
      );
      const onCloseSpy = vi.fn();
      transport.onclose = onCloseSpy;
      await transport.start();

      mockStdout.emit('end');

      expect(onCloseSpy).toHaveBeenCalled();
    });
  });
```

The second one goes in `describe('close')`:

```ts
    it('should close stdin before terminating the server', async () => {
      const end = vi.fn();
      (mockStdin as unknown as { end: typeof end }).end = end;

      await transport.close();

      expect(end).toHaveBeenCalled();
    });
```

Found by the `stdiotransport` scenario (case `e`: `HANGS (15000 ms)`; cases `f`/`f2`: `stdin closed never,
SIGTERM +0 ms`, f2 server still running after close for ai-sdk 2.0.110 in the matrix).
