// The published conformance table is generated from its JSON, and a rerun is compared cell by cell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { build, diff, docTable, table, type Run } from '../bin/conformance-report.ts';

const run: Run = JSON.parse(readFileSync('docs/conformance/2026-12-22.json', 'utf8'));
const fresh = (r: Run, f: (k: string) => { status: string; failed: string[]; version: string } | undefined) =>
  new Map(r.cells.flatMap((c) => { const k = `${c.client}|${c.protocolVersion}|${c.scenario}|${c.mode}`; const o = f(k); return o ? [[k, o]] : []; }));

test('the Markdown table matches the JSON', () => {
  assert.equal(table(run), docTable(readFileSync('docs/conformance/2026-12-22.md', 'utf8')));
});

test('a rerun with the same outcomes keeps every review and shows no diff', () => {
  const same = build(run, fresh(run, (k) => { const c = run.cells.find((x) => `${x.client}|${x.protocolVersion}|${x.scenario}|${x.mode}` === k)!; return { status: c.rawStatus, failed: [], version: c.clientVersion }; }), {}, 'abc');
  assert.deepEqual(diff(run, same), []);
  assert.equal(table(same), table(run));
});

test('new failures, fixed cells and version changes are reported; a new failure is unreviewed', () => {
  const next = build(run, fresh(run, (k) => {
    const c = run.cells.find((x) => `${x.client}|${x.protocolVersion}|${x.scenario}|${x.mode}` === k)!;
    if (k === 'go-sdk|2025-11-25|tools_call|default') return { status: 'FAIL', failed: ['ToolAddNumbers'], version: 'v1.10.0' };
    if (k === 'ai-sdk|2025-11-25|sse-retry|default') return { status: 'pass', failed: [], version: c.clientVersion };
    return { status: c.rawStatus, failed: [], version: c.clientVersion };
  }), {}, 'abc');
  const d = diff(run, next);
  assert.ok(d.includes('new failure: go-sdk 2025-11-25 tools_call: FAIL'), d.join('\n'));
  assert.ok(d.includes('fixed: ai-sdk 2025-11-25 sse-retry: FAIL -> pass'), d.join('\n'));
  assert.ok(d.some((l) => l.startsWith('version: go-sdk')), d.join('\n'));
  assert.equal(next.cells.find((c) => c.client === 'go-sdk' && c.scenario === 'tools_call' && c.protocolVersion === '2025-11-25')!.cause, 'unreviewed');
});
