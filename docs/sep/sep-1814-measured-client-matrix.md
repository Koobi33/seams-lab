# SEP-1814 (revision 2): Measured client compatibility matrix

> Draft for discussion, 2026-12-26. It has no sponsor and has not been submitted as a SEP.

- **Type**: Process
- **Author**: Dmitrii Suchkov (@Koobi33)
- **Original proposal**: Adam Jones (@domdomegg), [#1814](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1814)
- **Sponsor**: None

## Abstract

A public table, in the style of caniuse.com, of what MCP clients do when they are tested. Each cell comes from running a real client against the conformance suite and links to the log, so others can check it or run it again. A first run covers 31 clients: [results](https://koobi33.github.io/seams-lab/conformance/).

## Motivation

**Server authors can't tell what clients do.** The tables that exist today, the [Extension Support Matrix](https://modelcontextprotocol.io/extensions/client-matrix) and [canimcp.dev](https://canimcp.dev), record declared or reported support. That is useful for coverage, but clients that declare the same support can behave differently. I ran 32 clients (SDK clients, agent frameworks and coding agents) against scripted servers:

| What was tested | Result | Spec |
|---|---|---|
| The tool list has two pages | 7 of 32 never see the second page | SHOULD support pagination |
| A local (stdio) server exits | 25 of 32 can't use it again in the same session | SHOULD restart it |
| A tool runs for 70 seconds and reports progress | 15 of 32 abort the call | no rule, observation only |

All of these clients support tools, so a "supports tools" column would not show the difference. The counts are from a full run on 2026-12-19, and a rerun on 2026-12-26 gave the same numbers. Each client ran with its default timeout.

**Failures can happen above the SDK.** The conformance suite tests SDKs. A framework or a coding agent built on a passing SDK can still set its own timeout, drop a content block or never restart a server. For example, `openai-agents` and `llama-index-tools-mcp` both use the official Python SDK. The first loads every page of the tool list, and the second stops after page one.

**Deprecation decisions need this data.** [SEP-2596](https://modelcontextprotocol.io/seps/2596) lets a feature be deprecated for low adoption, and notes that the project has no shared telemetry. [SEP-2577](https://modelcontextprotocol.io/seps/2577) cited a client feature table that has since been removed from the site. A measured table would give such arguments a dated source that anyone can check.

## What exists today

The conformance harness at `42652fa`, with one extra scenario ([conformance#643](https://github.com/modelcontextprotocol/conformance/issues/643)), was run on 2026-12-22, twice per cell, against 31 of the same 32 clients (all except LiteLLM). That gave 404 cells across the 2025-11-25 and 2026-07-28 revisions:

| Outcome | Cells |
|---|---|
| Passed | 254 |
| Client doesn't speak that revision | 88 |
| Did not pass | 62 |

Only 3 of the 62 are attributed to client bugs, in two clients: `@ai-sdk/mcp` and `@langchain/mcp-adapters`. The other 59 come from my adapter (33), a deliberate client design choice (14), a feature the client doesn't have (7), the scenario itself (3) or the harness mock (2). A table that showed only pass and fail would have blamed clients for all 62, so every such cell needs a reviewed cause.

## How it fits with the hosted conformance server

[conformance#501](https://github.com/modelcontextprotocol/conformance/pull/501) (draft) adds a hosted server where one client can be tested on every scenario and spec revision. This proposal would use those results rather than build another test server:

- the hosted server answers "does my client pass?"
- the matrix answers "which clients handle this?"

The hosted server could also cover clients that can't be scripted, such as desktop apps. A person connects the app to a URL and the server records what it sees.

## Specification

These are the principles. The details should be settled with the sponsoring group. An [earlier revision](https://github.com/Koobi33/seams-lab/blob/a6f2ef2/docs/sep/sep-1814-measured-client-matrix.md) has a proposed version of each rule.

1. **Checks come from the conformance suite.** MUST gives a failure and SHOULD gives a warning. Behavior the spec doesn't cover is shown as an observation, never as a failure. New checks go through the conformance repository.
2. **Every cell can be reproduced.** It records the client version, the SDK underneath, the spec revision, the harness version and the date, and links to the log.
3. **Every cell that didn't pass has a cause.** Only failures caused by the client count against it.
4. **Results come from scheduled runs, vendors or volunteers.** The source is marked, and the same evidence is required from everyone. Old results are shown as stale.
5. **Vendors can dispute a cell.** The cell is marked as disputed and left out of the counts until the dispute is resolved. Disputes about a check follow [SEP-2484](https://modelcontextprotocol.io/seps/2484).
6. **A SEP may cite the matrix as evidence of client support.** It counts clients, not users, and it doesn't replace the judgment of SDK maintainers.

## Rationale

Self-reported tables are cheap and cover more clients, but they give no way to settle a disagreement about a cell. Both kinds are useful, and measured results could feed canimcp.dev.

Relying only on vendor runs would leave out every vendor that doesn't take part.

The matrix also needs maintenance. Each adapter needs an owner. An adapter that stops working and has no owner is retired, and its cells become stale.

## Backward Compatibility

No protocol changes.

## Security Implications

Automated runs use local scripted servers, no real credentials and no real model calls. Published logs must have credentials removed.

## Reference Implementation

- [seams-lab](https://github.com/Koobi33/seams-lab): client adapters in TypeScript, Python, Go and Rust, and the [bridge](../../bin/conformance-bridge.ts) that connects them to the conformance harness.
- [Results by client and scenario](https://koobi33.github.io/seams-lab/conformance/) and the [raw data](../conformance/2026-12-22d.json).

## Questions for the group

1. Do you want a table across many clients alongside the hosted server, or is one already planned?
2. Which group could sponsor this?
3. Where should it live: the conformance repository, a new repository or an existing site such as canimcp.dev?
4. Should checks that only matter for frameworks and apps, not SDKs, live in the conformance repository?
