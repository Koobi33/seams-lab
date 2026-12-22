// The published conformance table is generated from its JSON, and a rerun is compared cell by cell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { build, diff, docTable, load, table, withAdded, type Outcome, type Run } from '../bin/conformance-report.ts';

const run: Run = load('docs/conformance/2026-12-22.json');
const fresh = (r: Run, f: (k: string) => Omit<Outcome, 'runs'> | undefined) =>
  new Map(r.cells.flatMap((c) => { const k = `${c.client}|${c.protocolVersion}|${c.scenario}|${c.negotiation}`; const o = f(k); return o ? [[k, { ...o, runs: { count: 2, agreed: true } }]] : []; }));

test('the Markdown table matches the JSON', () => {
  assert.equal(table(run), docTable(readFileSync('docs/conformance/2026-12-22.md', 'utf8')));
});

test('a rerun with the same outcomes keeps every review and shows no diff', () => {
  const same = build(run, fresh(run, (k) => { const c = run.cells.find((x) => `${x.client}|${x.protocolVersion}|${x.scenario}|${x.negotiation}` === k)!; return { status: c.measured, failed: [], version: c.clientVersion }; }), {}, 'abc');
  assert.deepEqual(diff(run, same), []);
  assert.equal(table(same), table(run));
});

test('new failures, fixed cells and version changes are reported; a new failure is unreviewed', () => {
  const next = build(run, fresh(run, (k) => {
    const c = run.cells.find((x) => `${x.client}|${x.protocolVersion}|${x.scenario}|${x.negotiation}` === k)!;
    if (k === 'go-sdk|2025-11-25|tools_call|default') return { status: 'FAILURE', failed: ['ToolAddNumbers'], version: 'v1.10.0' };
    if (k === 'ai-sdk|2025-11-25|sse-retry|default') return { status: 'SUCCESS', failed: [], version: c.clientVersion };
    return { status: c.measured, failed: [], version: c.clientVersion };
  }), {}, 'abc');
  const d = diff(run, next);
  assert.ok(d.includes('new failure: go-sdk 2025-11-25 tools_call: FAIL'), d.join('\n'));
  assert.ok(d.includes('fixed: ai-sdk 2025-11-25 sse-retry: FAIL -> pass'), d.join('\n'));
  assert.ok(d.some((l) => l.startsWith('version: go-sdk')), d.join('\n'));
  assert.equal(next.cells.find((c) => c.client === 'go-sdk' && c.scenario === 'tools_call' && c.protocolVersion === '2025-11-25')!.cause, 'unreviewed');
});

test('schema 1 reads into the draft names and the 2026-12-22 table keeps its words', () => {
  const c = run.cells.find((x) => x.client === 'adk' && x.scenario === 'elicitation-sep1034-client-defaults')!;
  assert.equal(c.cause, 'adapter');
  assert.equal(c.status, 'FAILURE');
  assert.equal(run.cells.filter((x) => x.status === 'NOT_SUPPORTED').length, 77);
  assert.match(table(run), /bridge¹/);
  assert.match(table({ ...run, schema: 'seams-lab/conformance-run/2' }), /adapter¹/);
});

test('the second 2026-12-22 run: Markdown matches, every cell has checks.json from both runs', () => {
  const b = load('docs/conformance/2026-12-22b.json');
  assert.equal(table(b), docTable(readFileSync('docs/conformance/2026-12-22b.md', 'utf8')));
  for (const c of b.cells) assert.equal(c.evidence.filter((u) => u.endsWith('-checks.json') && existsSync(`docs/conformance/${u}`)).length, 2, `${c.client} ${c.scenario}`);
});

test('--add makes cells in the client\'s own negotiation mode; NOT_SUPPORTED carries to the new 2026-07-28 cells', () => {
  const b = withAdded(load('docs/conformance/2026-12-22b.json'), ['json-schema-2020-12-preservation@2026-07-28']);
  const added = b.cells.filter((c) => c.scenario === 'json-schema-2020-12-preservation');
  assert.equal(added.length, 31);
  assert.equal(added.find((c) => c.client === 'camel')!.status, 'NOT_SUPPORTED');
  assert.equal(added.find((c) => c.client === 'agno')!.negotiation, 'pinned');
  assert.equal(added.find((c) => c.client === 'ai-sdk')!.status, 'NEW');
});

test('the third 2026-12-22 run: Markdown matches the JSON, every cell has checks.json from both runs', () => {
  const c = load('docs/conformance/2026-12-22c.json');
  assert.equal(table(c), docTable(readFileSync('docs/conformance/2026-12-22c.md', 'utf8')));
  for (const x of c.cells) assert.equal(x.evidence.filter((u) => u.endsWith('-checks.json') && existsSync(`docs/conformance/${u}`)).length, 2, `${x.client} ${x.scenario}`);
  assert.ok(c.cells.every((x) => x.cause !== 'unreviewed'));
});

test('the fourth 2026-12-22 run: Markdown matches the JSON, evidence exists, invalid-tool-headers is reviewed', () => {
  const d = load('docs/conformance/2026-12-22d.json');
  assert.equal(table(d), docTable(readFileSync('docs/conformance/2026-12-22d.md', 'utf8')));
  for (const x of d.cells) assert.equal(x.evidence.filter((u) => u.endsWith('-checks.json') && existsSync(`docs/conformance/${u}`)).length, 2, `${x.client} ${x.scenario}`);
  assert.ok(d.cells.every((x) => x.cause !== 'unreviewed'));
  assert.ok(d.cells.filter((x) => x.scenario === 'json-schema-2020-12-preservation').every((x) => x.cause !== 'client'));
});
