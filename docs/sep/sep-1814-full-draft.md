# SEP-1814 (revision 2): Measured client compatibility matrix

> Full working draft, 2026-12-22. Start with the [short version](sep-1814-measured-client-matrix.md). This file keeps the detailed rules, the pilot notes and the client lists.

> Draft for discussion in [modelcontextprotocol#1814](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1814). Not submitted as a SEP yet.

- **Status**: not set (no sponsor yet; see the SEP guidelines)
- **Type**: Process
- **Created**: 2025-11-14 (revised 2026-12-20)
- **Author(s)**: Dmitrii Suchkov (@Koobi33); Adam Jones (@domdomegg), original proposal in [#1814](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1814) (co-authorship to be confirmed with him)
- **Sponsor**: None
- **PR**: TBD (the guidelines ask a working group lead or the sponsor to open it for authors outside the organization)

## Abstract

SEP-1814 proposed a caniuse-style table of which MCP features each client supports, filled primarily from conformance results. This revision makes that plan concrete. Cells come from running real clients against the official conformance harness, not from what vendors declare. Each check keeps the conformance rules: its severity comes from the spec keyword it tests (MUST as a failure, SHOULD as a warning), it cites the spec text, and behavior the spec does not cover is shown as an observation, never as a failure. Disputes use the process from SEP-2484. Every cell records the client version, the SDK underneath it, the protocol revision, the transport and the harness release, and links to the wire log, so anyone can rerun it. Clients with a programmatic API or a headless mode run every day. Clients that only have a UI are run by a person against the same harness, and only what the harness sees on the wire is graded automatically. The revision also gives the data a use: SEP-2596 allows a feature to be deprecated for low adoption and notes that the project has no shared source for adoption data. Measured client support is offered as that source for the client side. A prototype runs 32 clients today, and a pilot drove five of them through the unmodified conformance harness with one shared bridge and no per-client code.

## Motivation

### 1. Adoption arguments have no reproducible source

[SEP-2577](https://modelcontextprotocol.io/seps/2577) (Final) deprecated Roots, Sampling and Logging. Its low-adoption arguments for Roots and Sampling cite `modelcontextprotocol.io/clients#feature-support-matrix`, and [SEP-1577](https://modelcontextprotocol.io/seps/1577) cites the same table. That table was filled in by hand from vendor and community reports. The page was removed on 2026-05-27 ([#2804](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2804)), and `/clients` now redirects to the docs introduction, so the evidence behind a Final SEP can no longer be checked.

[SEP-2596](https://modelcontextprotocol.io/seps/2596) lets a feature be deprecated when "ecosystem telemetry or SDK maintainer consensus indicates negligible adoption relative to its maintenance cost". Its open questions say: "the project has no shared telemetry today. Until one exists, this criterion relies on SDK maintainer attestation." An SDK maintainer can say what the SDK supports. They cannot say what the hosts, agent frameworks and coding agents built on that SDK do with it.

### 2. Self-reported tables record claims

The current self-reported table is the [Extension Support Matrix](https://modelcontextprotocol.io/extensions/client-matrix), updated by pull request and described on the page as "maintained by the community". It is useful and widely edited. A self-reported cell records a claim. It does not say which version was checked or what happened on the wire, so two readers cannot settle a disagreement about it.

### 3. Declared support does not predict behavior

Runs of 32 clients (SDK example clients, agent frameworks and coding agents) against scripted servers:

- Every client that lists tools supports tools. Yet 7 of 32 never see a tool on page 2 of `tools/list` (2026-12-19). The pagination page says clients SHOULD "support both paginated and non-paginated flows".
- After a stdio server exits, 25 of 32 stay broken for the rest of the session (2026-12-19). The 2026-07-28 revision says the client SHOULD restart it.
- 23 of 32 never send a `progressToken` on `tools/call`, and 15 of 32 abort a 70-second job that reports progress (2026-12-19).
- When a tool result holds a text block next to a block of a type from a newer revision, 30 of 32 clients lose the text ([#3624](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3624)).

None of this shows in the capabilities a client declares.

### 4. Conformance stops at the SDK

The conformance suite tests SDKs through their example clients, and the SDK tiers are built on it. Most of the failures above happen one layer up: an agent framework drops a block, a host sets its own timeout, a coding agent never restarts a crashed stdio server. No current process looks at that layer, and it is the layer server authors meet.

### 5. What a measured adoption count looks like

The same 32 clients, against a server at revision 2025-11-25, for the features SEP-2577 discussed and for elicitation:

| Feature | Clients that handle it | Run |
|---|---|---|
| Roots (`roots/list` answered) | 11 of 32 (20 have no API for it, 1 adapter error) | 2026-12-14 |
| Sampling (`sampling/createMessage` answered) | 11 of 32 (20 have no API for it, 1 adapter error) | 2026-12-14 |
| Logging (messages reach an application callback) | 9 of 32 | 2026-12-20 |
| Logging (`logging/setLevel` sent) | 7 of 32 | 2026-12-20 |
| Elicitation (request answered) | 11 of 32, or 13 when each client runs at the revision it negotiates by default | 2026-12-14 |

All 32 keep working while the server sends log messages at all eight levels. The client lists behind each number are in Appendix B. The 32 are SDK clients, agent frameworks and coding agents, not desktop hosts, so the numbers say nothing about Claude, ChatGPT or Cursor. They do not argue for or against SEP-2577. They show what a measured count is: it names the clients, the date and the revision, and anyone can repeat it.

## Specification

This SEP defines a process with three parts: where the checks come from, how clients are run, and how the results are published and used.

### 1. Checks come from the conformance suite

1. A matrix check is a conformance check. Its id, severity, `specReferences` and the not-testable policy follow the conformance repository's AGENTS.md.
2. Severity follows the spec keyword: MUST and MUST NOT give `FAILURE`, SHOULD and SHOULD NOT give `WARNING`.
3. Behavior with no normative text behind it is recorded as `INFO` and shown as "observed" in a neutral color. It is never counted as a failure. If people think such a behavior should be required, the route is a change to the specification, not to the matrix.
4. New scenarios go to the conformance repository through its usual process, starting with an issue. Until a scenario is merged there, its results appear only as observations.
5. There are two kinds of checks:
   - **Wire checks**, graded by the harness from the traffic it sees: a `progressToken` is present, a cursor is followed, a cancellation is sent, the server process is started again.
   - **Delivery checks**, about what the client hands to its model or user: the text next to an unknown block survives, an `isError` result arrives as an error. The adapter reports what the client produced by calling a reporting tool on the harness, so grading stays in the harness. The specification rarely says what a client does with a result after receiving it, so most delivery checks are observations today. The matrix shows where that is the case.
6. Each client is run at the revision it negotiates by default, and the cell records that revision and the client's negotiation mode. Where the client lets the runner set its protocol version, the adapter passes the revision the harness asks for (`MCP_CONFORMANCE_PROTOCOL_VERSION`). A revision the client does not speak is shown as "not supported at this revision", not as a failure of every check in it. The draft versioning page already lists a legacy client against a modern-only server as a combination that fails by design.
7. A check that depends on a client capability the client did not declare (elicitation, sampling, roots) is shown as not applicable. This mirrors the conformance rule that keeps `SKIPPED` for "an optional capability" that was never declared.

Point 6 is handled by the matrix runner. Point 7 needs a harness change, because today the harness sends `elicitation/create` to a client that never declared the capability and grades the refusal as `FAILURE`. That is already reported in [conformance#584](https://github.com/modelcontextprotocol/conformance/issues/584), with a fix proposed in [conformance#593](https://github.com/modelcontextprotocol/conformance/pull/593).

### 2. Cell record

| Field | Meaning |
|---|---|
| `client`, `clientVersion` | client name and exact release, or a commit for main |
| `sdk`, `sdkVersion` | the MCP SDK the client is built on, when it uses one |
| `protocolVersion` | revision negotiated in the run |
| `negotiation` | `default`, or `pinned` when the adapter set the revision |
| `transport` | `stdio` or `streamable-http` |
| `scenario`, `check` | conformance scenario and check id. A record may cover a whole scenario; it then lists the ids of the checks that failed |
| `status` | `SUCCESS`, `FAILURE`, `WARNING`, `INFO` or `SKIPPED`; `NOT_SUPPORTED` when the client does not speak the revision; `NO_CHECKS` when the scenario ended without recording a check; plus `disputed` when a dispute is open |
| `cause` | for every record that failed, warned or recorded no checks: `client`, `client-design`, `adapter`, `scenario`, `harness`, `feature-not-present`, or `unreviewed` until a person has looked at it |
| `evidence` | the run's `checks.json` and wire log, and the upstream issue or pull request when there is one |
| `harness` | conformance release or commit used for the run, and any local patch |
| `adapter` | commit of the adapter that drove the client |
| `runs` | number of consecutive runs, and whether they agreed |
| `environment` | operating system and language runtime |
| `runner` | `scheduled`, `vendor`, `community` or `manual` |
| `date` | run date |

Recording the SDK next to the client shows which layer a failure belongs to: if every client on one SDK version fails the same check, the fix belongs in the SDK.

Only a record whose `cause` is `client` counts as a client failure. The wider run in the Reference Implementation shows why the field is needed: of 404 cells, 62 did not pass, but only 3 of those reflect the client (two failures and one warning). Of the rest, 33 are a limit of our own adapter, 14 a deliberate client design choice, 7 a feature the client does not have, 3 the scenario, and 2 the harness mock. Without `cause`, all 62 would read as client bugs.

### 3. Runs

1. **Automated runs.** A client with a programmatic API or a headless mode is driven by an adapter that is a conformance client `--command`. Runs happen daily against the latest release. A cell is published after two consecutive runs agree. A cell that changes between releases is flagged with both versions.
2. **Vendor runs.** A vendor may run the suite in its own CI, as SDKs already do, and publish `checks.json`. These cells are marked `vendor` and need the same evidence.
3. **Manual runs.** For a client that only has a UI, a person connects it to a harness URL and follows the scenario script, for example "ask the assistant to call `slow_job`". The harness grades wire checks on its own. Delivery checks need a screenshot or a short recording, as the original proposal suggested, and are marked `manual`. Each manual cell names who ran it, the date and the client version.

   With one person-run chat per scenario, the harness can grade on its own: the revision and `protocolVersion`, declared capabilities and `clientInfo`, the `MCP-Protocol-Version` header and `_meta` keys, a `progressToken` on `tools/call`, whether a cursor is followed and whether a repeated cursor stops the loop, `notifications/cancelled` after the user presses Stop, the timeout and cancellation on a hung tool, how many times a `tools/call` is re-sent, reconnection after a closed stream, a 404 or a restart, answers to `roots/list`, sampling, elicitation and ping, `logging/setLevel`, and a fresh list after `list_changed`. It cannot see what the model received (error text, structured-only results, unknown content, large results); those stay manual.
4. **Freshness.** A cell older than 90 days is shown as stale.
5. **Adapter faults.** A run where the adapter crashed or could not start the client is not published. When the adapter drives the client but cannot complete one scenario, the record is published with `cause: adapter` and is not counted against the client.

### 4. Adapters and ownership

1. Each adapter has an owner listed in the matrix repository.
2. Client vendors are invited to own their adapter or to publish vendor runs.
3. If an adapter cannot run for 4 consecutive weeks and its owner does not respond, it is removed and its cells are marked stale. This mirrors the four-week window in SDK tier relegation.

### 5. Disputes

1. If a check contradicts the specification, the dispute goes to the conformance repository with the spec text cited, as SEP-2484 describes. A cell whose check carries the `disputed` label is shown as disputed and left out of counts until the dispute is resolved.
2. If the adapter drove the client wrongly, the dispute goes to the matrix repository with the log. The cell is shown as disputed until the adapter is fixed or the dispute is closed.
3. A vendor cannot remove a cell. It can dispute it, fix the adapter, or publish a vendor run.

### 6. Which clients are included

Any publicly released client can be added by a pull request that brings an adapter (or a manual run script) and an owner. Clients that server authors ask about come first. There is no market-share threshold, because the project has no shared usage data. That is the same gap SEP-2596 notes.

### 7. Publication

1. A static page with two views: by client, and by feature ("which clients handle X?"). Filters for feature group, severity and runner type. Every cell links to its evidence.
2. Where a measured cell exists for a row of the Extension Support Matrix, that page may link to it as evidence. Self-reported cells stay as they are.
3. The feature lifecycle page names the matrix as an evidence source for the adoption criterion (see 8).

### 8. Use in feature lifecycle decisions

1. A SEP that argues low or high adoption of a feature MAY cite matrix data: the number of measured clients that handle the feature, the run date and the harness release.
2. Matrix data counts clients that handle a feature, not how many people use them. It sits next to SDK maintainer attestation and does not replace it.
3. One sentence is added to the Deprecating a Feature section of `docs/community/feature-lifecycle.mdx`: measured client support from the matrix may be cited as evidence for the adoption criterion, with its run date.

### 9. Milestones

1. Propose to the conformance repository the client scenarios from Appendix A that have no scenario yet, starting with request timeouts over HTTP ([conformance#643](https://github.com/modelcontextprotocol/conformance/issues/643)). Pagination overlaps [conformance#577](https://github.com/modelcontextprotocol/conformance/issues/577), and the stdio scenarios wait until the harness can drive clients over stdio (today it runs client scenarios over HTTP).
2. Stand up the matrix repository with at least 10 automated clients on the conformance harness, running daily.
3. First manual runs of UI clients and the first vendor-published runs.
4. Link the matrix from the Extension Support Matrix and the feature lifecycle page.

## Rationale

### Alternatives considered

- **Self-reported tables** (the removed clients page, the Extension Support Matrix). Cheap and broad, and they will stay useful for coverage. Cells cannot be reproduced, so they cannot carry a deprecation argument.
- **canimcp.dev** ([blues/canimcp](https://github.com/blues/canimcp)), a community site built on the first revision of this proposal. It records declared or reported support per client (hand-curated, imported from apify/mcp-client-capabilities, or submitted), covers desktop apps this proposal cannot run, and can ingest conformance reports. Its cells are support claims with a source and date. Measured cells from this process could be one more source for it.
- **A declared client capability schema** ([registry#718](https://github.com/modelcontextprotocol/registry/issues/718)). It makes declarations structured. Declarations are what section 3 of Motivation shows to be unreliable.
- **A separate set of statuses** (the first revision of this proposal had `pass`, `fail`, `not-applicable`, `adapter-error`). It duplicated what conformance already defines and left the matrix to decide what counts as a failure. Reusing conformance severity removes both problems.
- **Usage telemetry.** Not available, and collecting it raises privacy questions this proposal does not need to answer.
- **Vendor runs only.** Leaves out every vendor that does not opt in.

### Objections and answers

- **"The matrix decides what counts as a failure."** It does not. Only spec text produces a failure or a warning, the conformance maintainers review the checks, and anything without normative text is an observation.
- **"This shames vendors."** Every cell carries a version, a date and a log, and can be disputed. Recording the SDK version points at the layer at fault, which is often not the vendor's own code. The original proposal made the same bet as caniuse.com: a public, dated table gives implementations a reason to improve.
- **"Maintaining 32 adapters is a burden on one person."** Each adapter has an owner, vendors are invited to own theirs, stale adapters are retired on a fixed rule, and the scenarios themselves live in the conformance repository with its maintainers.
- **"UI clients cannot be tested."** The wire half of most checks is visible to the harness whoever drives the client. Manual runs cover those clients, with the evidence marked as manual.

## Backward Compatibility

None. The proposal adds a process and a data source and changes no protocol behavior.

## Security Implications

- Automated runs execute third-party clients against local scripted servers, with no credentials and no real model calls. Where a client needs a model, the endpoint is faked.
- For manual runs, the harness exposes only test tools and never asks for credentials. Published logs are scrubbed of `Authorization` headers and any other credentials a client sends.
- Scenarios that send unusual content (unknown block types, oversized results) are run only against clients on the runner's own machine.

## Reference Implementation

- seams-lab: 32 client adapters (TypeScript, Python, Go and Rust), 14 scenarios run daily plus more than 40 targeted ones, raw logs per cell, and a published client by scenario table.
- Conformance pilot. The conformance harness at commit `42652fa` (package 0.2.0), unmodified, drove five TypeScript clients through one shared bridge ([`bin/conformance-bridge.ts`](../../bin/conformance-bridge.ts)), with no per-client code. The bridge builds each client through the same factory the matrix uses and makes the one call each scenario expects. Command: `npx tsx src/index.ts client --command "tsx bin/conformance-bridge.ts CLIENT" --scenario S [--spec-version 2025-11-25]`. Scenarios: `initialize`, `tools_call`, `request-metadata`, `sse-retry`, `elicitation-sep1034-client-defaults`, at the default revision and at 2025-11-25, two runs each, with identical results.

  | Client | Version | SDK underneath | Result |
  |---|---|---|---|
  | Mastra | `@mastra/mcp` 2.13.2 | TS SDK 2.4.0 | no failures or warnings |
  | OpenAI Agents JS | `@openai/agents` 0.24.0 | TS SDK 2.6.0 | no failures or warnings |
  | mcp-use | `mcp-use` 2.6.0 | TS SDK 2.5.0 | no failures or warnings |
  | LangChain MCP adapters | `@langchain/mcp-adapters` 2.0.3 | TS SDK 2.6.0 | in its default negotiation mode: `client-sse-retry-timing` FAILURE (MUST, SEP-1699), `client-sse-last-event-id` WARNING (SHOULD) |
  | Bare TS SDK client | `@modelcontextprotocol/client` 2.6.0 | itself | passes at both revisions once told which one to use; its default negotiation mode is legacy |

  The pilot shows the layer split from Motivation: LangChain and the bare client use the same SDK release, and only LangChain fails the retry check. LangChain and Mastra send `server/discover` first, while the bare client keeps the legacy default.

  It also showed what the runner must handle. In the first pass the bare client failed the 2026-07-28 checks because the bridge did not pass it the revision the harness asked for. Once the bridge passed it, all five clients passed `tools_call` and `request-metadata` at 2026-07-28 (point 6 of section 1). Four of the five let the runner set the revision; OpenAI Agents JS fixes its negotiation mode internally. LangChain fails the SSE retry check in its default negotiation mode and passes in legacy mode. Clients that never declared elicitation failed every check of the elicitation scenario, so a framework matrix would fill with failures that only mean the feature is absent ([conformance#584](https://github.com/modelcontextprotocol/conformance/issues/584)). The elicitation cells of this pilot are left out for that reason.
- Wider run, 2026-12-22. The same bridge drove 31 clients (TypeScript, Python, Go and Rust) through five scenarios at 2025-11-25 and, for the 20 clients that speak it (three of them only with an opt-in setting), eight at 2026-07-28, two runs each: [results per client and scenario](https://koobi33.github.io/seams-lab/conformance/). This run used the harness at `42652fa` plus one local commit with the scenario from [conformance#643](https://github.com/modelcontextprotocol/conformance/issues/643). Two clients failed a check, both on resuming a closed response stream (`sse-retry`): `@ai-sdk/mcp` and, in its default mode, `@langchain/mcp-adapters`. The other failures came from the bridge, the scenario or the harness mock, or from a feature the client does not have. The goose cell for multi-round tool calls is a client design choice: headless `goose run` stops when a tool asks for user input. The table keeps those apart from client results, and the matrix has to do the same. Each run is published as one JSON file and as a [page](https://koobi33.github.io/seams-lab/conformance/) generated from it. The first file predates some of the field names in section 2 (it calls the adapter `bridge` and uses its own status words); the later runs (`2026-12-22b`–`d`) use the section 2 names and attach each cell's `checks.json`. Two cells were corrected after first publication, dated in the run notes: `http-invalid-tool-headers` first measured only one valid tool, and the `json-schema-2020-12-preservation` schema changes are shown as client design, not failures.

  The run also found a gap in the harness: the `initialize` scenario passes a client that never sends `initialize` ([conformance#648](https://github.com/modelcontextprotocol/conformance/issues/648)).
- Scenario map: Appendix A.

## Open Questions

1. Where should the matrix live: a new repository in the organization, a directory in the conformance repository, or an existing community site such as canimcp.dev?
2. Which group sponsors it: the SDK Working Group, whose scope includes conformance integration, or the Core Maintainers, who own the feature lifecycle policy?
3. Who hosts the harness URL for manual runs?
4. Should scenarios that only matter for hosts and frameworks, not SDKs, live in the conformance repository? If not, they live in the matrix repository in the same check format.

## Appendix A: seams-lab scenarios against the specification

53 scenarios: 14 run daily, 16 weekly and 23 on demand.

| Normative text behind the scenario | Scenarios |
|---|---|
| A client MUST or SHOULD in the current draft or in 2025-11-25 | 37 (6 of them only in 2025-11-25 text that the draft removed) |
| MAY only | 2 |
| No normative text: shown as observations | 14 |
| An equivalent conformance client scenario already exists | 6 (1 full, 5 partial) |

The six proposed to the conformance repository first:

| Scenario | Rule | Where | Clients that fail it |
|---|---|---|---|
| Cancel on stdio | client MUST send `notifications/cancelled` to cancel | draft `basic/transports/stdio.mdx` lines 78-79 | 11 of 28 leave the tool running |
| HTTP session lost (404) | client MUST start a new session | 2025-11-25 `basic/transports.mdx` lines 213-214 (removed in the stateless draft) | 25 of 32 stay dead |
| Hung tool | implementations SHOULD establish timeouts for all sent requests | draft `basic/patterns/cancellation.mdx` line 47 | 17 of 32 still waiting at the test cap |
| Cancel after timeout | the sender SHOULD cancel the request | draft `basic/patterns/cancellation.mdx` lines 48-49 | 6 of 29 stop waiting without sending a cancellation |
| stdio restart | the client SHOULD restart the server | draft `basic/transports/stdio.mdx` line 111 | 25 of 32 stay dead |
| Pagination | clients SHOULD support paginated flows | draft `server/utilities/pagination.mdx` lines 98-100 | 7 of 32 never see page 2 |

## Appendix B: clients behind the adoption counts

Client names are seams-lab adapter ids.

- **Roots** (2026-12-14): claude-agent-sdk, gemini, genkit, go-sdk, goose, langchain-py, mcp-sdk, mcp-use, mcp-use-ts, pydantic-ai, rmcp. Nine of them also send `notifications/roots/list_changed`; claude-agent-sdk and goose have no API to change roots.
- **Sampling** (2026-12-14): adk, agent-framework, go-sdk, langchain-py, llamaindex, mcp-sdk, mcp-use, mcp-use-ts, pydantic-ai, rmcp, semantic-kernel.
- **Elicitation at 2025-11-25** (2026-12-14): adk, ai-sdk, claude-agent-sdk, go-sdk, mastra, mcp-sdk, mcp-use, mcp-use-ts, pydantic-ai, rmcp, strands. langchain and langchain-py also answer when they run at 2026-07-28, where elicitation arrives inside the tool result. langchain-py declares form and URL modes at 2025-11-25 but rejects the request there.
- **Logging, messages reach a callback** (2026-12-20): go-sdk, langchain, langchain-py, mastra, mcp-sdk, mcp-use, pydantic-ai, rmcp, semantic-kernel. litellm has a callback, but none of the eight levels reach it.
- **Logging, `logging/setLevel` sent** (2026-12-20): go-sdk, langchain, langchain-py, mcp-sdk, pydantic-ai, rmcp, semantic-kernel. litellm returns a -32601 error instead.
