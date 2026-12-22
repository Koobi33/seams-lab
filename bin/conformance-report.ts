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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Cell = {
  client: string; clientVersion: string; protocolVersion: string; scenario: string; mode: 'default' | 'pinned';
  status: string; rawStatus: string; cause: string | null; note: string | null; evidence: string[]; bridge: string;
  failedChecks?: string[];
};
export type Run = {
  schema: string; date: string; os: string; runs: number; runner: string; transport: string;
  harness: { repo: string; commit: string; version: string; localPatch?: string };
  bridgeRepo: string; scenarioSource: Record<string, string>;
  notes: Record<string, { cause: string; text: string }>;
  clients: { client: string; label: string; version: string; language: string }[];
  cells: Cell[];
};

export const CAUSES: Record<string, string> = {
  client: 'the cause is in the client',
  bridge: 'a limit of our bridge, not the client',
  scenario: 'an artifact of the scenario',
  'harness-mock': 'the harness mock server, not the client',
  'feature-not-present': 'the client has no such feature',
  'client-design': 'the client works this way by design',
  'not-supported-at-revision': 'the client cannot negotiate this protocol revision',
  unreviewed: 'changed since the last reviewed run; not yet classified',
};
const SUP = ['', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
const LABEL: Record<string, string> = { bridge: 'bridge', scenario: 'scenario', 'harness-mock': 'mock', 'feature-not-present': 'n/a', 'client-design': 'headless' };

const key = (c: Cell) => `${c.client}|${c.protocolVersion}|${c.scenario}|${c.mode}`;
const columns = (r: Run) => [...new Map(r.cells.map((c) => [`${c.protocolVersion} ${c.scenario}`, [c.protocolVersion, c.scenario]])).values()];

// Text of one cell as the Markdown table shows it.
export function label(c: Cell): string {
  if (c.status === 'pass') return 'pass';
  if (c.cause === 'client' || c.cause === 'unreviewed') return c.status;
  if (c.cause === 'not-supported-at-revision') return 'n/a';
  const sup = c.note ? SUP[Number(c.note)] : '';
  return (c.status === 'no-checks' ? 'no checks' : LABEL[c.cause ?? ''] ?? c.status) + sup;
}

function cellText(cells: Cell[]): string {
  if (cells.length === 1) return label(cells[0]);
  const byMode = Object.fromEntries(cells.map((c) => [c.mode, label(c)]));
  return byMode.default === byMode.pinned ? byMode.default : `${byMode.default} (default) / ${byMode.pinned} (pinned)`;
}

export function table(r: Run): string {
  const cols = columns(r);
  const head = ['client', 'version', ...cols.map(([v, s]) => (v === '2025-11-25' || s === 'tools_call' ? `${v} ${s}` : s))];
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  for (const cl of r.clients) {
    const row = cols.map(([v, s]) => cellText(r.cells.filter((c) => c.client === cl.client && c.protocolVersion === v && c.scenario === s)));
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
    const where = `${c.client} ${c.protocolVersion} ${c.scenario}${c.mode === 'default' ? '' : ' (pinned)'}`;
    if (!p) { out.push(`added: ${where}: ${label(c)}`); continue; }
    old.delete(key(c));
    if (p.clientVersion !== c.clientVersion) out.push(`version: ${c.client}: ${p.clientVersion} -> ${c.clientVersion}`);
    if (p.status === 'pass' && c.status !== 'pass') out.push(`new failure: ${where}: ${label(c)}`);
    else if (p.status !== 'pass' && c.status === 'pass') out.push(`fixed: ${where}: ${label(p)} -> pass`);
    else if (label(p) !== label(c)) out.push(`changed: ${where}: ${label(p)} -> ${label(c)}`);
  }
  for (const p of old.values()) out.push(`removed: ${p.client} ${p.protocolVersion} ${p.scenario} (${p.mode})`);
  return [...new Set(out)];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md2html = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '<a href="$2">$1</a>');
const short = (u: string) => u.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)$/, '$1#$2');

export function html(r: Run): string {
  const cols = columns(r);
  const src = (s: string) => `${r.harness.repo}/blob/${r.harness.commit}/${r.scenarioSource[s]}`;
  const td = (cells: Cell[]) => {
    const bad = cells.filter((c) => c.status !== 'pass');
    const cls = !bad.length ? 'ok' : bad.some((c) => c.cause === 'client' || c.cause === 'unreviewed') ? 'client' : bad.every((c) => c.cause === 'not-supported-at-revision') ? 'na' : 'other';
    const links = [...new Set(bad.flatMap((c) => c.evidence))].map((u) => `<a href="${esc(u)}">${esc(short(u))}</a>`);
    const notes = [...new Set(bad.map((c) => c.note).filter(Boolean))].filter((n) => n !== '7' || cls !== 'na').map((n) => `<a href="#note-${n}">note ${n}</a>`);
    const checks = [...new Set(bad.flatMap((c) => c.cause === 'client' || c.cause === 'unreviewed' ? c.failedChecks ?? [] : []))].map((n) => `<code>${esc(n)}</code>`);
    const extra = [...checks, ...links, ...notes].join(' ');
    return `<td class="${cls}"><span>${esc(cellText(cells))}</span>${extra ? `<small>${extra}</small>` : ''}</td>`;
  };
  const rows = r.clients.map((cl) => `<tr><th scope="row">${esc(cl.label)}<small>${esc(cl.version)}</small></th>${cols.map(([v, s]) => td(r.cells.filter((c) => c.client === cl.client && c.protocolVersion === v && c.scenario === s))).join('')}</tr>`).join('\n');
  const head = cols.map(([v, s]) => `<th scope="col"><a href="${esc(src(s))}">${esc(s)}</a><small>${v}</small></th>`).join('');
  const used = new Set(r.cells.map((c) => c.cause).filter(Boolean) as string[]);
  const legend = Object.entries(CAUSES).filter(([k]) => used.has(k)).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`).join('');
  const notes = Object.entries(r.notes).map(([n, x]) => `<li id="note-${n}">${md2html(x.text)}</li>`).join('\n');
  const n26 = r.clients.filter((cl) => r.cells.some((c) => c.client === cl.client && c.protocolVersion === '2026-07-28' && c.cause !== 'not-supported-at-revision')).length;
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
<p>${r.clients.length} MCP clients run through the client scenarios of the official harness (<a href="${esc(r.harness.repo)}">modelcontextprotocol/conformance</a> at <code>${r.harness.commit.slice(0, 7)}</code>). ${r.runs} runs; each cell had the same outcome in both. ${n26} of ${r.clients.length} clients negotiate <code>2026-07-28</code>.</p>
<p>Shaded cells did not pass. Yellow: the cause is in the client. Grey: the cause is elsewhere (bridge, scenario, harness mock, a feature the client does not have); the note says which. Clients are listed alphabetically.</p>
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
<p>Harness <code>${r.harness.version}</code> at <a href="${esc(r.harness.repo)}/tree/${r.harness.commit}"><code>${r.harness.commit.slice(0, 7)}</code></a>${r.harness.localPatch ? ` plus one local commit: ${md2html(r.harness.localPatch)}` : ''}. Bridge: <a href="${esc(r.bridgeRepo)}/blob/main/bin/conformance-bridge.ts"><code>bin/conformance-bridge.ts</code></a>; the commit for each cell is in the JSON. Transport ${esc(r.transport)}. ${esc(r.os)}. Pinned cells: the bridge set the client's protocol-version option to the revision the harness asked for.</p>
<p>Data: <a href="${esc(r.date)}.json">${esc(r.date)}.json</a> · report: <a href="${esc(r.bridgeRepo)}/blob/main/docs/conformance/${esc(r.date)}.md">${esc(r.date)}.md</a></p>
</main>
<footer><span>MCP fault-injection harness</span><a href="../">Home</a><a href="${esc(r.bridgeRepo)}">GitHub</a></footer>
</body>
</html>
`;
}

// Outcome of one harness run directory (the one with checks.json).
function rawOutcome(dir: string): { status: string; failed: string[] } {
  const f = findChecks(dir);
  if (!f) return { status: 'error', failed: [] };
  const checks: { name: string; status: string }[] = JSON.parse(readFileSync(f, 'utf8'));
  const failed = checks.filter((c) => c.status === 'FAILURE' || c.status === 'WARNING').map((c) => c.name).sort();
  const status = !checks.length ? 'no-checks' : checks.some((c) => c.status === 'FAILURE') ? 'FAIL' : failed.length ? 'WARN' : 'pass';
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
export function build(prev: Run, outcomes: Map<string, { status: string; failed: string[]; version: string }>, meta: Partial<Run>, bridge: string): Run {
  // Cells that were not rerun (a --clients subset) stay as they were.
  const cells = prev.cells.map((p): Cell => {
    const o = outcomes.get(key(p));
    if (!o) return p;
    const base = { ...p, clientVersion: o.version, rawStatus: o.status, failedChecks: o.failed, bridge };
    if (o.status === 'pass') return { ...base, status: 'pass', cause: null, note: null, evidence: [] };
    if (o.status === p.rawStatus) return base;
    return { ...base, status: o.status, cause: 'unreviewed', note: null, evidence: [] };
  });
  const clients = prev.clients.filter((cl) => cells.some((c) => c.client === cl.client)).map((cl) => ({ ...cl, version: cells.find((c) => c.client === cl.client)!.clientVersion }));
  return { ...prev, ...meta, clients, cells };
}

function run(prevPath: string, args: string[]) {
  const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const harness = process.env.CONFORMANCE_DIR;
  if (!harness) throw new Error('set CONFORMANCE_DIR to a checkout of modelcontextprotocol/conformance');
  const prev: Run = JSON.parse(readFileSync(prevPath, 'utf8'));
  const only = opt('--clients')?.split(',');
  const runs = Number(opt('--runs') ?? prev.runs);
  const date = new Date().toISOString().slice(0, 10);
  const out = resolve(opt('--out') ?? `conformance-runs/${date}`);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const tsx = join(root, 'node_modules/.bin/tsx');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
  const per = new Map<string, { status: string; failed: string[] }[]>();
  const cells = prev.cells.filter((c) => !only || only.includes(c.client));
  for (let n = 1; n <= runs; n++) for (const c of cells) {
    const dir = join(out, String(n), c.client, c.protocolVersion, c.scenario, c.mode);
    mkdirSync(dir, { recursive: true });
    // Default mode: the client negotiates on its own; pinned: the bridge passes the harness revision.
    const cmd = `${c.mode === 'default' ? 'env -u MCP_CONFORMANCE_PROTOCOL_VERSION ' : ''}${tsx} ${join(root, 'bin/conformance-bridge.ts')} ${c.client}`;
    const r = spawnSync('npx', ['tsx', 'src/index.ts', 'client', '--command', cmd, '--scenario', c.scenario, '--spec-version', c.protocolVersion, '-o', dir], { cwd: harness, encoding: 'utf8', timeout: 150_000 });
    writeFileSync(join(dir, 'run.log'), (r.stdout ?? '') + (r.stderr ?? ''));
    const o = rawOutcome(dir);
    per.set(key(c), [...(per.get(key(c)) ?? []), o]);
    console.error(`run ${n} ${c.client} ${c.protocolVersion} ${c.scenario} ${c.mode}: ${o.status}`);
  }
  // Versions: npm clients from node_modules, the rest from the bridge's stderr line; SEAMS_CLIENT_VERSIONS='{"<client>":"<v>"}' overrides.
  const versions: Record<string, string> = Object.fromEntries(prev.clients.flatMap((cl) => {
    const pj = join(root, 'node_modules', cl.label, 'package.json');
    return existsSync(pj) ? [[cl.client, JSON.parse(readFileSync(pj, 'utf8')).version]] : [];
  }));

  // The bridge prints the client version to stderr (stderr.txt next to checks.json).
  for (const c of cells) {
    if (versions[c.client]) continue;
    const f = findChecks(join(out, '1', c.client, c.protocolVersion, c.scenario, c.mode));
    const m = f && existsSync(join(dirname(f), 'stderr.txt')) ? readFileSync(join(dirname(f), 'stderr.txt'), 'utf8').match(/seams-lab client version: (\S+)/) : null;
    if (m && m[1] !== 'unknown') versions[c.client] = m[1];
  }
  Object.assign(versions, JSON.parse(process.env.SEAMS_CLIENT_VERSIONS ?? '{}'));
  const outcomes = new Map([...per].map(([k, os]) => {
    const agree = os.every((o) => o.status === os[0].status);
    const c = cells.find((x) => key(x) === k)!;
    return [k, { ...(agree ? os[0] : { status: 'flaky', failed: [...new Set(os.flatMap((o) => o.failed))] }), version: versions[c.client] ?? c.clientVersion }];
  }));
  const next = build(prev, outcomes, {
    date, runs, runner: 'community', os: `${process.platform} ${process.arch}, Node ${process.version}`,
    harness: { ...prev.harness, commit: git(harness, 'rev-parse', 'HEAD'), localPatch: git(harness, 'status', '--porcelain') ? 'uncommitted changes in the harness checkout' : undefined },
  }, git(root, 'log', '-1', '--format=%h', '--', 'bin/conformance-bridge.ts', 'bin/seams-lab.ts', 'adapters'));
  writeFileSync(join(out, 'run.json'), JSON.stringify(next, null, 1) + '\n');
  console.log(`wrote ${join(out, 'run.json')}`);
  console.log(diff(prev, next).join('\n') || 'no changes against the previous run');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, a, b, ...rest] = process.argv.slice(2);
  const load = (p: string): Run => JSON.parse(readFileSync(p, 'utf8'));
  if (cmd === 'table') console.log(table(load(a)));
  else if (cmd === 'check') {
    const want = table(load(a)), have = docTable(readFileSync(b, 'utf8'));
    if (want !== have) { console.error(`${b}: table differs from ${a}. Regenerate it with: tsx bin/conformance-report.ts table ${a}`); process.exit(1); }
    console.log(`${b}: table matches ${a}`);
  } else if (cmd === 'html') writeFileSync(b, html(load(a)));
  else if (cmd === 'diff') console.log(diff(load(a), load(b)).join('\n') || 'no changes');
  else if (cmd === 'run') run(a, [b, ...rest].filter(Boolean));
  else { console.error('usage: conformance-report.ts table|check|html|diff|run ...'); process.exit(2); }
}
