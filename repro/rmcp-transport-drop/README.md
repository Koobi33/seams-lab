# rmcp: what is left of a stdio server when the transport is dropped

`TokioChildProcess` kills its child from `Drop`. This program drops it in five runtime states and prints
the `ps` state of the child after 0.1, 1.1 and 4.1 seconds: `S` still running, `Z` killed but not reaped,
`gone` no process entry. The server is `sleep 20`, which ignores stdin EOF.

```
cargo run -q -- live            # dropped inside a running runtime
cargo run -q -- shutdown        # the runtime shuts down while a task owns the transport
cargo run -q -- outside         # dropped with no runtime in the process
cargo run -q -- other-runtime   # dropped on a plain thread, an idle runtime runs elsewhere
cargo run -q -- launcher        # like shutdown, the server is started through `sh`
```

`Cargo.toml` points at main. For [rust-sdk#1661](https://github.com/modelcontextprotocol/rust-sdk/pull/1661)
change `rev` to `refs/pull/1661/merge`.

## Linux x86_64, rust 1.97.1, 2026-12-22, three runs each

| Case | main db4df69 | main + #1661 (1f13a8e) | main + #1661 + `reaper.diff` |
|---|---|---|---|
| live | gone | gone | gone |
| shutdown, current-thread and multi-thread | S, server keeps running | Z; gone once a new tokio runtime has run for 0.5 s | gone |
| outside | panic: "there is no reactor running" | Z | gone |
| other-runtime | panic, same message | Z | gone |
| launcher | S, `sh` and the server keep running | server gone in all runs; `sh` gone in two, Z in one | gone |

`reaper.diff` applies on top of #1661. It polls `try_wait()` for up to 2 s on a plain thread instead of
spawning `wait()` on the runtime. The 13 `child_process` tests of rmcp pass with it.
