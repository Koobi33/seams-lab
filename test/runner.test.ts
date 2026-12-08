// The runner returns one JSON result per client and scenario, with the outcomes the lab has measured.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { CLIENTS, runMatrix, runScenario, sameOutcome } from '../bin/seams-lab.ts';

for (const client of ['ai-sdk', 'langchain', 'mcp-sdk', 'mastra']) {
    test(`${client}: errors reports the tool error`, async () => {
        const r = await runScenario(client, 'errors', 15_000);
        assert.equal(r.client, client);
        assert.equal(r.scenario, 'errors');
        assert.match(r.clientVersion, /^\d+\.\d+\.\d+/);
        assert.ok(['isError result', 'error status', 'thrown error'].includes(r.outcome), r.outcome);
    });
}

test('mcp-sdk: exit rejects the pending call', async () => {
    const r = await runScenario('mcp-sdk', 'exit', 15_000);
    assert.equal(r.outcome, 'rejected');
});

test('unknown client and scenario are rejected', async () => {
    await assert.rejects(runScenario('nope', 'errors'), /unknown client/);
    await assert.rejects(runScenario('mcp-sdk', 'nope', 5_000), /unknown scenario/);
});

test('a stuck cell ends at its hard cap and its child processes are killed', async () => {
    let child: ReturnType<typeof spawn> | undefined;
    CLIENTS.stuck = async () => ((child = spawn('sleep', ['60'])), { version: '0', call: () => new Promise(() => {}), close: () => new Promise(() => {}) });
    try {
        const r = await runScenario('stuck', 'hang', 500);
        assert.equal(r.outcome, 'cell timeout after 2000 ms');
        await new Promise(r => setTimeout(r, 100));
        assert.equal(child!.signalCode, 'SIGKILL');
    } finally {
        delete CLIENTS.stuck;
    }
});

test('mcp-sdk: parallel answers are not mixed up', async () => {
    const r = await runScenario('mcp-sdk', 'parallel', 15_000);
    assert.equal(r.outcome, 'correct');
});

test('mcp-sdk: restart reports a dead client (the raw SDK does not reconnect)', async () => {
    const r = await runScenario('mcp-sdk', 'restart', 15_000);
    assert.match(r.outcome, /^stays dead/);
});

test('matrix reports changed, added and failed cells against a previous run', async () => {
    const prev = [{ client: 'mcp-sdk', scenario: 'errors', outcome: 'success', clientVersion: '0', transport: 'stdio' as const, durationMs: 0, detail: null }];
    const m = await runMatrix(['mcp-sdk', 'nope'], ['errors'], prev, 15_000);
    assert.equal(m.changed.length, 1);
    assert.equal(m.changed[0].cell, 'mcp-sdk|errors');
    assert.deepEqual(m.added.map(a => a.cell), ['nope|errors']);
    assert.equal(m.failed[0].cell, 'nope|errors');
});

test('pydantic-ai (Python driver): errors reach the model as a retry', async () => {
    const r = await runScenario('pydantic-ai', 'errors', 30_000);
    assert.match(r.clientVersion, /^\d+\.\d+\.\d+/);
    assert.equal(r.outcome, 'thrown error');
});

test('openai-agents (Python driver): parallel answers are not mixed up', async () => {
    const r = await runScenario('openai-agents', 'parallel', 30_000);
    assert.equal(r.outcome, 'correct');
});

const smolVenv = new URL('../.venv-smol/bin/python', import.meta.url).pathname;
test('smolagents (Python driver, mcpadapt): parallel answers are not mixed up', { skip: !existsSync(smolVenv) && 'no .venv-smol' }, async () => {
    const r = await runScenario('smolagents', 'parallel', 30_000);
    assert.match(r.clientVersion, /^\d+\.\d+\.\d+/);
    assert.equal(r.outcome, 'correct');
});

test('rmcp (Rust driver): errors arrive as an isError result', async () => {
    const r = await runScenario('rmcp', 'errors', 30_000);
    assert.match(r.clientVersion, /^\d+\.\d+\.\d+/);
    assert.equal(r.outcome, 'isError result');
});

const gooseBin = process.env.SEAMS_GOOSE ?? new URL('../../aaif-goose__goose/target/release/goose', import.meta.url).pathname;
test('goose (fake model): a stdio server exit leaves the extension dead', { skip: !existsSync(gooseBin) && 'goose binary not built' }, async () => {
    const r = await runScenario('goose', 'restart', 40_000);
    assert.match(r.outcome, /^stays dead/);
});

test('session: the raw MCP TS SDK client stays dead after the server drops the session', async () => {
    const r = await runScenario('mcp-sdk', 'session', 20_000);
    assert.equal(r.transport, 'http');
    assert.match(r.outcome, /^stays dead/);
});

test('session: Mastra starts a new session', async () => {
    const r = await runScenario('mastra', 'session', 20_000);
    assert.equal(r.outcome, 'new session');
});

test('httptransport: the raw MCP TS SDK client resumes dropped streams and sends the header MUSTs', async () => {
    const r = await runScenario('mcp-sdk', 'httptransport', 20_000);
    assert.equal(r.transport, 'http');
    assert.match(r.outcome, /b: works after \d+ GET->405; c: ok .*d: end: resumed via GET Last-Event-ID after \d+ ms; cut: resumed .*e: ok; f: ok on \d+ \(2025-11-25\); other MUSTs: ok$/);
});

test('stdiotransport: the raw MCP TS SDK client survives a misbehaving stdio server, but hangs when stdout closes', async () => {
    const r = await runScenario('mcp-sdk', 'stdiotransport', 20_000);
    assert.equal(r.transport, 'stdio');
    assert.match(r.outcome, /^a: one ok, two ok; b: one ok, two ok; c: 2 MiB in \d+ ms; next ok; d: ok in \d+ ms; next ok; e: HANGS \(15000 ms\); f: stdin closed \+\d+ ms, SIGTERM \+2\d{3} ms, gone \+2\d{3} ms; .*f2: stdin closed \+\d+ ms, SIGTERM \+2\d{3} ms, gone \+4\d{3} ms; .*g: fails in \d+ ms: Connection closed$/);
});

test('sameOutcome ignores timing jitter but not real changes', () => {
    assert.ok(sameOutcome('40 MB in 6534 ms', '40 MB in 6331 ms'));
    assert.ok(!sameOutcome('40 MB in 6534 ms', '40 MB in 12000 ms'));
    assert.ok(!sameOutcome('stays dead: error status', 'recovers'));
    assert.ok(sameOutcome('recovers', 'recovers'));
});
