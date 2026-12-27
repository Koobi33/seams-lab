// Conformance results: the JSON in docs/conformance/<date>.json is the source; the Markdown table and the
// site page are generated from it.
//
//   tsx bin/conformance-report.ts table <run.json>            print the Markdown table
//   tsx bin/conformance-report.ts check <run.json> <doc.md>   exit 1 if the doc's table differs from the JSON
//   tsx bin/conformance-report.ts html  <run.json> <out.html> write the site page
//   tsx bin/conformance-report.ts diff  <old.json> <new.json> new failures, fixed cells, version changes
//   tsx bin/conformance-report.ts run   <previous.json> [--clients a,b] [--runs 2] [--out <dir>]
//       rerun every cell of the previous run (needs CONFORMANCE_DIR: a checkout of modelcontextprotocol/conformance),
//       write <out>/run.json and print the diff against the previous run.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Field names and status words follow the cell record of the SEP-1814 draft (docs/sep/sep-1814-measured-client-matrix.md at a6f2ef2).
// status is what the table shows; measured is what the harness recorded (they differ only for NOT_SUPPORTED).
export type Cell = {
  client: string; clientVersion: string; protocolVersion: string; scenario: string; negotiation: 'default' | 'pinned';
  status: string; measured: string; cause: string | null; note: string | null; evidence: string[]; adapter: string;
  runs: { count: number; agreed: boolean }; failedChecks?: string[];
};
export type Run = {
  schema: string; date: string; environment: { os: string; runtime: string }; runs: number; runner: string; transport: string;
  harness: { repo: string; commit: string; version: string; localPatch?: string };
  adapterRepo: string; sdk?: string; scenarioSource: Record<string, string>;
  notes: Record<string, { cause: string; text: string }>; corrections?: string[];
  clients: { client: string; label: string; version: string; language: string }[];
  cells: Cell[];
};
export const SCHEMA = 'seams-lab/conformance-run/2';

// Schema 1 (docs/conformance/2026-12-22.json) used our own names; read it for diffs against older runs.
const V1_STATUS: Record<string, string> = { pass: 'SUCCESS', FAIL: 'FAILURE', WARN: 'WARNING', 'no-checks': 'NO_CHECKS', flaky: 'FLAKY', error: 'ERROR' };
const V1_CAUSE: Record<string, string> = { bridge: 'adapter', 'harness-mock': 'harness' };
export function load(path: string): Run {
  const r = JSON.parse(readFileSync(path, 'utf8'));
  if (r.schema === SCHEMA) return r;
  // schema stays 1 in memory, so its table keeps the words it was published with.
  const cause = (c: string | null) => (c ? V1_CAUSE[c] ?? c : null);
  const { os, bridgeRepo, ...rest } = r;
  const [osName, runtime] = String(os).split(', ');
  return {
    ...rest, environment: { os: osName, runtime: runtime ?? '' }, adapterRepo: bridgeRepo,
    notes: Object.fromEntries(Object.entries(r.notes as Run['notes']).map(([k, n]) => [k, { ...n, cause: n.cause === 'not-supported-at-revision' ? 'NOT_SUPPORTED' : cause(n.cause)! }])),
    cells: r.cells.map(({ mode, bridge, rawStatus, ...c }: any): Cell => {
      const na = c.cause === 'not-supported-at-revision';
      return { ...c, negotiation: mode, adapter: bridge, measured: V1_STATUS[rawStatus] ?? rawStatus, status: na ? 'NOT_SUPPORTED' : V1_STATUS[c.status] ?? c.status, cause: na ? null : cause(c.cause), runs: { count: r.runs, agreed: true } };
    }),
  };
}

export const CAUSES: Record<string, string> = {
  client: 'the cause is in the client',
  adapter: 'a limit of our adapter (the bridge that drives the client), not the client',
  scenario: 'an artifact of the scenario',
  harness: 'the harness mock server, not the client',
  'feature-not-present': 'the client has no such feature',
  'client-design': 'the client works this way by design',
  unreviewed: 'changed since the last reviewed run; not yet classified',
};
const LABEL: Record<string, string> = { adapter: 'adapter', scenario: 'scenario', harness: 'mock', 'feature-not-present': 'n/a', 'client-design': 'design' };
// The 2026-12-22 report called the adapter "bridge"; its table keeps that word.
const words = (r: Run) => (r.schema === SCHEMA ? LABEL : { ...LABEL, adapter: 'bridge', 'client-design': 'headless' });
const SHOWN: Record<string, string> = { SUCCESS: 'pass', FAILURE: 'FAIL', WARNING: 'WARN', NO_CHECKS: 'no checks', NOT_SUPPORTED: 'n/a', FLAKY: 'flaky', ERROR: 'error' };

const key = (c: Cell) => `${c.client}|${c.protocolVersion}|${c.scenario}|${c.negotiation}`;
const columns = (r: Run) => [...new Map(r.cells.map((c) => [`${c.protocolVersion} ${c.scenario}`, [c.protocolVersion, c.scenario]])).values()];

// Text of one cell as the Markdown table shows it.
export function label(c: Cell, L = LABEL): string {
  const shown = SHOWN[c.status] ?? c.status;
  if (c.status === 'SUCCESS' || c.status === 'NOT_SUPPORTED') return shown;
  if (c.cause === 'client' || c.cause === 'unreviewed' || !c.cause) return shown;
  const sup = c.note ? [...c.note].map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]).join('') : '';
  return (c.status === 'NO_CHECKS' ? shown : L[c.cause] ?? shown) + sup;
}

function cellText(cells: Cell[], L = LABEL): string {
  if (cells.length === 1) return label(cells[0], L);
  const byMode = Object.fromEntries(cells.map((c) => [c.negotiation, label(c, L)]));
  return byMode.default === byMode.pinned ? byMode.default : `${byMode.default} (default) / ${byMode.pinned} (pinned)`;
}

export function table(r: Run): string {
  const cols = columns(r);
  const head = ['client', 'version', ...cols.map(([v, s]) => (v === '2025-11-25' || s === 'tools_call' ? `${v} ${s}` : s))];
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  for (const cl of r.clients) {
    const row = cols.map(([v, s]) => cellText(r.cells.filter((c) => c.client === cl.client && c.protocolVersion === v && c.scenario === s), words(r)));
    lines.push(`| ${[cl.label, cl.version, ...row].join(' | ')} |`);
  }
  return lines.join('\n');
}

export function docTable(md: string): string {
  const m = md.match(/<!-- table:start -->\n([\s\S]*?)\n<!-- table:end -->/);
  if (!m) throw new Error('no <!-- table:start --> ... <!-- table:end --> block in the doc');
  return m[1];
}

export function diff(a: Run, b: Run): string[] {
  const old = new Map(a.cells.map((c) => [key(c), c]));
  const out: string[] = [];
  for (const c of b.cells) {
    const p = old.get(key(c));
    const where = `${c.client} ${c.protocolVersion} ${c.scenario}${c.negotiation === 'default' ? '' : ' (pinned)'}`;
    if (!p || p.status === 'NEW') { out.push(`added: ${where}: ${label(c)}`); old.delete(key(c)); continue; }
    old.delete(key(c));
    if (p.clientVersion !== c.clientVersion) out.push(`version: ${c.client}: ${p.clientVersion} -> ${c.clientVersion}`);
    if (p.status === 'SUCCESS' && c.status !== 'SUCCESS') out.push(`new failure: ${where}: ${label(c)}`);
    else if (p.status !== 'SUCCESS' && c.status === 'SUCCESS') out.push(`fixed: ${where}: ${label(p)} -> pass`);
    else if (label(p) !== label(c)) out.push(`changed: ${where}: ${label(p)} -> ${label(c)}`);
  }
  for (const p of old.values()) out.push(`removed: ${p.client} ${p.protocolVersion} ${p.scenario} (${p.negotiation})`);
  return [...new Set(out)];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md2html = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '<a href="$2">$1</a>');
const short = (u: string) => u.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)$/, '$1#$2');

export function html(r: Run, name = r.date): string {
  const cols = columns(r);
  const src = (s: string) => `${r.harness.repo}/blob/${r.harness.commit}/${r.scenarioSource[s]}`;
  const td = (cells: Cell[]) => {
    const bad = cells.filter((c) => c.status !== 'SUCCESS');
    const cls = !bad.length ? 'ok' : bad.some((c) => c.cause === 'client' || c.cause === 'unreviewed') ? 'client' : bad.every((c) => c.status === 'NOT_SUPPORTED') ? 'na' : 'other';
    const links = [...new Set(bad.flatMap((c) => c.evidence.filter((u) => /^https:/.test(u))))].map((u) => `<a href="${esc(u)}">${esc(short(u))}</a>`);
    const files = bad.flatMap((c) => c.evidence.filter((u) => !/^https:/.test(u)).slice(0, 1)).map((u) => `<a href="${esc(u)}">checks</a>`);
    const notes = [...new Set(bad.map((c) => c.note).filter(Boolean))].filter((n) => n !== '7' || cls !== 'na').map((n) => `<a href="#note-${n}">note ${n}</a>`);
    const checks = [...new Set(bad.flatMap((c) => c.cause === 'client' || c.cause === 'unreviewed' ? c.failedChecks ?? [] : []))].map((n) => `<code>${esc(n)}</code>`);
    const extra = [...checks, ...links, ...notes, ...files].join(' ');
    return `<td class="${cls}"><span>${esc(cellText(cells))}</span>${extra ? `<small>${extra}</small>` : ''}</td>`;
  };
  const rows = r.clients.map((cl) => `<tr><th scope="row">${esc(cl.label)}<small>${esc(cl.version)}</small></th>${cols.map(([v, s]) => td(r.cells.filter((c) => c.client === cl.client && c.protocolVersion === v && c.scenario === s))).join('')}</tr>`).join('\n');
  const head = cols.map(([v, s]) => `<th scope="col"><a href="${esc(src(s))}">${esc(s)}</a><small>${v}</small></th>`).join('');
  const used = new Set(r.cells.map((c) => c.cause).filter(Boolean) as string[]);
  const legend = Object.entries(CAUSES).filter(([k]) => used.has(k)).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`).join('');
  const notes = Object.entries(r.notes).map(([n, x]) => `<li id="note-${n}">${md2html(x.text)}</li>`).join('\n');
  const n26 = r.clients.filter((cl) => r.cells.some((c) => c.client === cl.client && c.protocolVersion === '2026-07-28' && c.status !== 'NOT_SUPPORTED')).length;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCP client conformance, ${r.date} · seams-lab</title>
<meta name="description" content="${r.clients.length} MCP clients run through the client scenarios of the official MCP conformance harness, with the cause of every failing cell.">
<style>
:root { --bg: #e8e8e3; --surface: #dcdcd6; --ink: #181715; --muted: #57564f; --accent: #bfb21a; --dark: #181715; --dark-ink: #e8e8e3; --m: clamp(20px, 3vw, 40px); }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 400 17px/1.5 "Bricolage Grotesque", system-ui, sans-serif; }
a { color: inherit; text-underline-offset: .18em; }
code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: .92em; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
header { background: var(--dark); color: var(--dark-ink); padding: var(--m); }
header .mark { font-weight: 600; font-size: 22px; letter-spacing: -0.03em; text-decoration: none; }
h1 { font-size: clamp(30px, 4vw, 52px); font-weight: 600; letter-spacing: -0.04em; line-height: 1; margin: 48px 0 16px; }
header p { max-width: 66ch; margin: 0 0 8px; color: #b6b5ad; }
header p.correction { color: var(--dark-ink); border-left: 3px solid var(--accent); padding-left: 12px; }
main { padding: var(--m); }
h2 { font-size: 26px; letter-spacing: -0.02em; margin: 48px 0 12px; }
p, li { max-width: 72ch; }
.wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--surface); }
table { border-collapse: collapse; font-size: 14px; min-width: 1100px; }
th, td { padding: 8px 10px; border-bottom: 1px solid var(--surface); text-align: left; vertical-align: top; }
thead th { position: sticky; top: 0; background: var(--bg); font-weight: 500; }
th small, td small { display: block; color: var(--muted); font-size: 12px; font-weight: 400; }
tbody th { position: sticky; left: 0; background: var(--bg); font-weight: 500; min-width: 9em; max-width: 12em; overflow-wrap: break-word; z-index: 1; box-shadow: 1px 0 0 var(--surface); }
thead th:first-child { left: 0; z-index: 2; }
thead small { white-space: nowrap; }
td.ok span { color: var(--muted); }
td.na span { color: var(--muted); font-style: italic; }
td.client { background: #f3e9a3; }
td.other { background: var(--surface); }
td small a { margin-right: 6px; }
td small code { overflow-wrap: anywhere; }
.legend { padding-left: 20px; }
footer { padding: 60px var(--m) 30px; color: var(--muted); font-size: 15px; display: flex; gap: 24px; flex-wrap: wrap; }
footer a { color: var(--ink); }
@media (max-width: 760px) { body { font-size: 16px; } h1 { margin-top: 32px; } table { font-size: 13px; } th, td { padding: 6px 8px; } tbody th { min-width: 7.5em; max-width: 8.5em; } }
</style>
</head>
<body>
<header>
<a class="mark" href="../">seams-lab</a>
<h1>MCP client conformance, ${esc(r.date)}</h1>
<p>${r.clients.length} MCP clients run through the client scenarios of the official harness (<a href="${esc(r.harness.repo)}">modelcontextprotocol/conformance</a> at <code>${r.harness.commit.slice(0, 7)}</code>). ${r.runs} runs; ${r.cells.every((c) => c.runs.agreed) ? 'each cell had the same outcome in every run' : `${r.cells.filter((c) => !c.runs.agreed).length} cells differed between runs (FLAKY)`}. ${n26} of ${r.clients.length} clients negotiate <code>2026-07-28</code>.</p>
${(r.corrections ?? []).map((t) => `<p class="correction">${md2html(t)}</p>`).join('\n')}
<p>Shaded cells did not pass. Yellow: the cause is in the client. Grey: not a client failure (our adapter, the scenario, harness mock, a feature the client does not have, a deliberate client design); the note says which. Clients are listed alphabetically.</p>
</header>
<main>
<div class="wrap" role="region" aria-label="Results table" tabindex="0">
<table>
<thead><tr><th scope="col">client</th>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>
<h2>Causes</h2>
<ul class="legend">${legend}</ul>
<h2>Notes</h2>
<ol>
${notes}
</ol>
<h2>Setup</h2>
<p>Harness <code>${r.harness.version}</code> at <a href="${esc(r.harness.repo)}/tree/${r.harness.commit}"><code>${r.harness.commit.slice(0, 7)}</code></a>${r.harness.localPatch ? ` plus one local commit: ${md2html(r.harness.localPatch)}` : ''}. Adapter: <a href="${esc(r.adapterRepo)}/blob/main/bin/conformance-bridge.ts"><code>bin/conformance-bridge.ts</code></a>; the commit for each cell is in the JSON. Transport ${esc(r.transport)}. ${esc(r.environment.os)}, ${esc(r.environment.runtime)}. Pinned cells: the adapter set the client's protocol-version option to the revision the harness asked for.</p>
<p>Data: <a href="${esc(name)}.json">${esc(name)}.json</a> (the harness's <code>checks.json</code> for every cell and run is linked from it) · report: <a href="${esc(r.adapterRepo)}/blob/main/docs/conformance/${esc(name)}.md">${esc(name)}.md</a></p>
</main>
<footer><span>MCP fault-injection harness</span><a href="../">Home</a><a href="${esc(r.adapterRepo)}">GitHub</a></footer>
</body>
</html>
`;
}

// Outcome of one harness run directory (the one with checks.json).
function rawOutcome(dir: string): { status: string; failed: string[] } {
  const f = findChecks(dir);
  if (!f) return { status: 'ERROR', failed: [] };
  const checks: { name: string; status: string }[] = JSON.parse(readFileSync(f, 'utf8'));
  const failed = checks.filter((c) => c.status === 'FAILURE' || c.status === 'WARNING').map((c) => c.name).sort();
  const status = !checks.length ? 'NO_CHECKS' : checks.some((c) => c.status === 'FAILURE') ? 'FAILURE' : failed.length ? 'WARNING' : 'SUCCESS';
  return { status, failed };
}
function findChecks(dir: string): string | undefined {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === 'checks.json') return p;
    if (statSync(p).isDirectory()) { const f = findChecks(p); if (f) return f; }
  }
}

// Turn fresh outcomes into a Run: a cell whose raw outcome matches the previous run keeps its review
// (cause, note, evidence); any other non-passing cell is marked unreviewed.
export type Outcome = { status: string; failed: string[]; version: string; runs: Cell['runs']; evidence?: string[] };
export function build(prev: Run, outcomes: Map<string, Outcome>, meta: Partial<Run>, adapter: string): Run {
  // Cells that were not rerun (a --clients subset) stay as they were.
  const cells = prev.cells.map((p): Cell => {
    const o = outcomes.get(key(p));
    if (!o) return p;
    const files = o.evidence ?? [];
    const base = { ...p, clientVersion: o.version, measured: o.status, failedChecks: o.failed, adapter, runs: o.runs };
    // A client that did not speak the revision still does not while its release is the same: version-independent checks may pass.
    if (p.status === 'NOT_SUPPORTED' && o.version === p.clientVersion) return { ...base, evidence: [...files, ...p.evidence.filter((u) => /^https:/.test(u))] };
    if (o.status === 'SUCCESS') return { ...base, status: 'SUCCESS', cause: null, note: null, evidence: files };
    // Same measured outcome as the reviewed run: keep its review, with this run's files in front.
    if (o.status === p.measured) return { ...base, evidence: [...files, ...p.evidence.filter((u) => /^https:/.test(u))] };
    return { ...base, status: o.status, cause: 'unreviewed', note: null, evidence: files };
  });
  const clients = prev.clients.filter((cl) => cells.some((c) => c.client === cl.client)).map((cl) => ({ ...cl, version: cells.find((c) => c.client === cl.client)!.clientVersion }));
  return { ...prev, ...meta, clients, cells };
}

// --add <scenario>@<revision>,...: new cells for every client, in the negotiation mode the client's tools_call cell at
// the nearest revision uses; a client that does not speak 2026-07-28 gets NOT_SUPPORTED there, as its other cells.
export function withAdded(r: Run, add: string[]): Run {
  const cells = [...r.cells];
  for (const spec of add) {
    const [scenario, protocolVersion] = spec.split('@');
    for (const cl of r.clients) {
      const sib = r.cells.find((c) => c.client === cl.client && c.scenario === 'tools_call' && c.protocolVersion === (protocolVersion === '2026-07-28' ? '2026-07-28' : '2025-11-25'));
      if (!sib || cells.some((c) => c.client === cl.client && c.scenario === scenario && c.protocolVersion === protocolVersion)) continue;
      cells.push({ ...sib, scenario, protocolVersion, status: sib.status === 'NOT_SUPPORTED' ? 'NOT_SUPPORTED' : 'NEW', measured: '', cause: null, note: sib.status === 'NOT_SUPPORTED' ? sib.note : null, evidence: [], failedChecks: [] });
    }
  }
  const scenarioSource = { ...r.scenarioSource };
  for (const spec of add) scenarioSource[spec.split('@')[0]] ??= `src/scenarios/client/${spec.split('@')[0]}.ts`;
  return { ...r, cells, scenarioSource };
}

function run(prevPath: string, args: string[]) {
  const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const harness = process.env.CONFORMANCE_DIR;
  if (!harness) throw new Error('set CONFORMANCE_DIR to a checkout of modelcontextprotocol/conformance');
  const prev = withAdded(load(prevPath), args.flatMap((a, i) => (args[i - 1] === '--add' ? a.split(',') : [])));
  const only = opt('--clients')?.split(',');
  const runs = Number(opt('--runs') ?? prev.runs);
  const date = new Date().toISOString().slice(0, 10);
  const out = resolve(opt('--out') ?? `conformance-runs/${date}`);
  // Name of the published run (docs/conformance/<tag>.json); evidence paths are relative to docs/conformance/.
  const tag = opt('--tag') ?? date;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const tsx = join(root, 'node_modules/.bin/tsx');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
  const scen = opt('--scenarios')?.split(',');
  // --scenarios: rerun only these scenarios, and only where the client speaks the revision; other cells stay as they were.
  const cells = prev.cells.filter((c) => (!only || only.includes(c.client)) && (!scen || (scen.includes(c.scenario) && c.status !== 'NOT_SUPPORTED')));
  const cellDir = (n: number, c: Cell) => join(out, String(n), c.client, c.protocolVersion, c.scenario, c.negotiation);
  // --collect-only rereads an existing --out directory without running the harness again.
  if (!args.includes('--collect-only')) for (let n = 1; n <= runs; n++) for (const c of cells) {
    const dir = cellDir(n, c);
    mkdirSync(dir, { recursive: true });
    // Default: the client negotiates on its own; pinned: the adapter passes the harness revision.
    const cmd = `${c.negotiation === 'default' ? 'env -u MCP_CONFORMANCE_PROTOCOL_VERSION ' : ''}${tsx} ${join(root, 'bin/conformance-bridge.ts')} ${c.client}`;
    const r = spawnSync('npx', ['tsx', 'src/index.ts', 'client', '--command', cmd, '--scenario', c.scenario, '--spec-version', c.protocolVersion, '-o', dir], { cwd: harness, encoding: 'utf8', timeout: 150_000 });
    writeFileSync(join(dir, 'run.log'), (r.stdout ?? '') + (r.stderr ?? ''));
    console.error(`run ${n} ${c.client} ${c.protocolVersion} ${c.scenario} ${c.negotiation}: ${rawOutcome(dir).status}`);
  }
  // Versions: npm clients from node_modules, the rest from the adapter's stderr line; SEAMS_CLIENT_VERSIONS='{"<client>":"<v>"}' overrides.
  const versions: Record<string, string> = Object.fromEntries(prev.clients.flatMap((cl) => {
    const pj = join(root, 'node_modules', cl.label, 'package.json');
    return existsSync(pj) ? [[cl.client, JSON.parse(readFileSync(pj, 'utf8')).version]] : [];
  }));
  for (const c of cells) {
    const f = findChecks(cellDir(1, c));
    const m = !versions[c.client] && f && existsSync(join(dirname(f), 'stderr.txt')) ? readFileSync(join(dirname(f), 'stderr.txt'), 'utf8').match(/seams-lab client version: (\S+)/) : null;
    if (m && m[1] !== 'unknown') versions[c.client] = m[1];
  }
  Object.assign(versions, JSON.parse(process.env.SEAMS_CLIENT_VERSIONS ?? '{}'));
  // Each run's checks.json is copied to <out>/publish/<tag>/... and listed as evidence.
  const outcomes = new Map(cells.map((c): [string, Outcome] => {
    const os = Array.from({ length: runs }, (_, i) => rawOutcome(cellDir(i + 1, c)));
    const evidence = os.flatMap((_, i) => {
      const f = findChecks(cellDir(i + 1, c));
      if (!f) return [];
      const rel = `${tag}/${c.client}/${c.protocolVersion}/${c.scenario}/${c.negotiation}/run${i + 1}-checks.json`;
      mkdirSync(dirname(join(out, 'publish', rel)), { recursive: true });
      // Some clients send their working directory in _meta (goose: agent-working-dir); keep the home path out.
      writeFileSync(join(out, 'publish', rel), readFileSync(f, 'utf8').split(resolve(harness)).join('<conformance checkout>').split(homedir()).join('~'));
      return [rel];
    });
    const agreed = os.every((o) => o.status === os[0].status);
    const o = agreed ? os[0] : { status: 'FLAKY', failed: [...new Set(os.flatMap((x) => x.failed))].sort() };
    return [key(c), { ...o, version: versions[c.client] ?? c.clientVersion, runs: { count: runs, agreed }, evidence }];
  }));
  // The harness commit stays the upstream one; commits on top of it are recorded as the local patch.
  const base = prev.harness.commit;
  const ahead = git(harness, 'log', '--format=%h %s', `${base}..HEAD`);
  const localPatch = [ahead && (prev.harness.localPatch && !ahead.includes('\n') ? prev.harness.localPatch : `local commits: ${ahead.replace(/\n/g, '; ')}`), git(harness, 'status', '--porcelain') && 'uncommitted changes in the harness checkout'].filter(Boolean).join('; ');
  const next = build(prev, outcomes, {
    schema: SCHEMA, date, runs, runner: 'community',
    environment: { os: `${process.platform === 'darwin' ? `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}` : `${process.platform} ${execFileSync('uname', ['-r'], { encoding: 'utf8' }).trim()}`} ${process.arch}`, runtime: `Node ${process.version}` },
    harness: { ...prev.harness, commit: base, localPatch: localPatch || undefined },
  }, git(root, 'log', '-1', '--format=%h', '--', 'bin/conformance-bridge.ts', 'bin/seams-lab.ts', 'adapters'));
  writeFileSync(join(out, 'run.json'), JSON.stringify(next, null, 1) + '\n');
  console.log(`wrote ${join(out, 'run.json')} and ${join(out, 'publish', tag)}/`);
  console.log(diff(prev, next).join('\n') || 'no changes against the previous run');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, a, b, ...rest] = process.argv.slice(2);
  if (cmd === 'table') console.log(table(load(a)));
  else if (cmd === 'check') {
    const want = table(load(a)), have = docTable(readFileSync(b, 'utf8'));
    if (want !== have) { console.error(`${b}: table differs from ${a}. Regenerate it with: tsx bin/conformance-report.ts table ${a}`); process.exit(1); }
    console.log(`${b}: table matches ${a}`);
  } else if (cmd === 'html') writeFileSync(b, html(load(a), basename(a, '.json')));
  else if (cmd === 'diff') console.log(diff(load(a), load(b)).join('\n') || 'no changes');
  else if (cmd === 'run') run(a, [b, ...rest].filter(Boolean));
  else { console.error('usage: conformance-report.ts table|check|html|diff|run ...'); process.exit(2); }
}
