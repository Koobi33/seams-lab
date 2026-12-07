# goose: the agent's `read_resource` tool drops blob contents

`read_resource` (extensionmanager, `crates/goose/src/agents/tool_snapshot.rs:355-362` on main a4a4edd and in v1.62.0)
keeps only `TextResourceContents`. A `BlobResourceContents` item maps to `_ => None`, so the model gets
`(empty result)` for an image, and the blob half of a text + blob read disappears with no marker.

```
SEAMS_GOOSE=<goose binary> SEAMS_GOOSE_BUILTIN=extensionmanager SEAMS_RESBLOB=1 \
  npx tsx bin/seams-lab.ts matrix --scenarios resblob --clients goose --out goose.jsonl
```

The server (`server/server.ts` with `SEAMS_RESBLOB=1`) serves `lab://png` (49 KB PNG, image/png), `lab://nomime`
(4 KB blob, no mimeType), `lab://multi` (one read: a text item and a blob item) and `lab://large` (5 MB blob).

## Result: goose 1.62.0, stdio, two runs (same on 1.61.0 over stdio and Streamable HTTP)

```
lab://png     -> (empty result)
lab://nomime  -> (empty result)
lab://multi   -> "lab://multi\n\nmulti text part"   (blob item gone)
lab://large   -> (empty result)
```

Templated reads (`lab://items/{id}`) work, and the URI reaches the server unchanged.
