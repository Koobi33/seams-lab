// goose with a Streamable HTTP extension on a stateful (session id) server: the server restarts, the old
// session id gets 404. Spec: on 404 for a session id the client MUST start a new session.
// Usage: npx tsx probes/goose-http-session.ts
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { gooseClient } from '../adapters/goose.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3390;
const log: string[] = [];
const start = (): Promise<ChildProcess> =>
    new Promise(resolve => {
        const p = spawn(`${ROOT}/node_modules/.bin/tsx`, ['server/server-v1.ts', '--port', String(PORT)], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
        p.stderr!.on('data', d => {
            for (const l of String(d).trim().split('\n')) log.push(l);
            if (String(d).includes('listening')) resolve(p);
        });
    });
const stop = (p: ChildProcess) => new Promise(r => { p.once('exit', r); process.kill(-p.pid!, 'SIGKILL'); });

const goose = process.env.SEAMS_GOOSE ?? path.resolve(ROOT, '../aaif-goose__goose/target/release/goose');
let server = await start();
const client = await gooseClient(goose, [], {}, ['--with-streamable-http-extension', `http://127.0.0.1:${PORT}/mcp`]);
console.log('goose', client.version);
const call = async (label: string) => {
    const r = await Promise.race([client.call('echo', { text: label }), new Promise(res => setTimeout(() => res('still pending after 30s'), 30_000))]);
    console.log(`${label}: ${JSON.stringify(r).slice(0, 160)}`);
};
await call('before restart');
await stop(server);
server = await start();
await call('after restart #1');
await call('after restart #2');
console.log('--- server log:\n' + log.filter(l => !l.includes('listening')).join('\n'));
await client.close();
await stop(server);
process.exit(0);
