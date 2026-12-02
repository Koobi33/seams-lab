// The runner returns one JSON result per client and scenario, with the outcomes the lab has measured.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runScenario } from '../bin/seams-lab.ts';

for (const client of ['ai-sdk', 'langchain', 'mcp-sdk']) {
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
