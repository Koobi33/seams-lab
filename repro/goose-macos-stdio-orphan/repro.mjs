// goose: a stdio extension that does not exit on stdin EOF outlives `goose run` (no SIGTERM, no SIGKILL).
// Usage: node repro.mjs <path to goose binary>
// A fake OpenAI-compatible model answers every chat request with "done", so `goose run` starts the extension,
// gets one answer and exits normally.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const goose = process.argv[2];
if (!goose) throw new Error('usage: node repro.mjs <goose binary>');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const model = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'fake', object: 'model' }] }));
    const stream = JSON.parse(body || '{}').stream === true;
    const message = { role: 'assistant', content: 'done' };
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    if (!stream) return res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'fake', choices: [{ index: 0, message, finish_reason: 'stop' }], usage }));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'fake', choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'fake', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage })}\n\n`);
    res.end('data: [DONE]\n\n');
});
await new Promise(r => model.listen(0, '127.0.0.1', r));

const root = mkdtempSync(path.join(tmpdir(), 'goose-orphan-'));
const log = path.join(root, 'server.jsonl');
const server = new URL('server.mjs', import.meta.url).pathname;
const t0 = Date.now();
const proc = spawn(goose, ['run', '--no-session', '--no-profile', '--with-extension', `lab:${process.execPath} ${server} ${log}`, '-t', 'hi'], {
    env: {
        ...process.env,
        GOOSE_PATH_ROOT: root,
        GOOSE_PROVIDER: 'openai',
        GOOSE_MODEL: 'fake',
        OPENAI_HOST: `http://127.0.0.1:${model.address().port}`,
        OPENAI_API_KEY: 'fake',
        GOOSE_DISABLE_KEYRING: '1',
        GOOSE_TELEMETRY_ENABLED: 'false'
    },
    stdio: ['ignore', 'ignore', 'ignore']
});
const code = await new Promise(r => proc.on('exit', r));
const exitedAt = Date.now();
console.log(`${execFileSync(goose, ['--version']).toString().trim()} on ${process.platform}: goose run exited with code ${code} after ${exitedAt - t0} ms`);
await sleep(5000);

const events = readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const pid = events[0].pid;
const seen = events.filter(e => e.note !== 'start').map(e => `${e.note} ${e.t - exitedAt >= 0 ? '+' : ''}${e.t - exitedAt} ms`);
console.log(`extension pid ${pid} saw (relative to goose exit): ${seen.join(', ') || 'nothing'}`);
let ps = '';
try { ps = execFileSync('ps', ['-o', 'ppid=,stat=', '-p', String(pid)]).toString().trim(); } catch {}
console.log(ps ? `5 s after goose exited: extension still running, ppid ${ps.split(/\s+/)[0]}` : '5 s after goose exited: extension gone');
if (ps) process.kill(pid, 'SIGKILL');
model.close();
