# rmcp client cache: a cached answer does not get old while the computer sleeps

The server allows reusing an answer for one minute (`ttlMs: 60000`). Close the lid for longer than that and open it: the client still returns the old answer and does not ask the server.

The cache measures `ttlMs` with `std::time::Instant`. On macOS and Linux that clock stands still while the system sleeps.

```
cargo run                    # reads, waits until the computer has slept for more than a minute, reads again
cargo run --bin simulated    # macOS, without a real sleep: replaces the clock of this program only
```

No network and no key are needed: client and server talk in one process.

`simulated` allows reusing the answer for ten minutes and sleeps for ten hours. Its output with rmcp 3.17.1, and the same on `main` at 3a97846 (macOS 27.0.1):

```
evening                            the app shows 100, in the billing system 100, ttlMs left 600000, requests so far 1
lid closed: the wall clock moved 36000 s, Instant moved 0 s
next morning, lid opened           the app shows 100, in the billing system 150, ttlMs left 599999, requests so far 1
599 s later                        the app shows 100, in the billing system 150, ttlMs left    999, requests so far 1
601 s later                        the app shows 150, in the billing system 150, ttlMs left 600000, requests so far 2
=> OLD BALANCE after ten hours
```

Expected: 150 the next morning. `peer.clear_response_cache().await` after wake-up is a way out.

To run against a checkout, add `--config 'patch.crates-io.rmcp.path="<clone>/crates/rmcp"' --config 'patch.crates-io.rmcp-macros.path="<clone>/crates/rmcp-macros"'`.
