// Proxy that changes only the SSE framing of a server's responses.
// Usage: node proxy.mjs <port> <server origin> <same|split|bare>
//   split: pretty-prints the JSON, one data line per line (valid SSE)
//   bare:  drops the "data:" prefix (not SSE)
import http from 'node:http';

const [port, origin, mode] = process.argv.slice(2);

const reframe = line => {
    if (mode === 'same' || !line.startsWith('data:')) return line;
    let json;
    try {
        json = JSON.parse(line.slice(5));
    } catch {
        return line;
    }
    if (mode === 'bare') return line.slice(5).trimStart();
    return JSON.stringify(json, null, 2).split('\n').map(l => `data: ${l}`).join('\n');
};

http.createServer((req, res) => {
    const upstream = http.request(new URL(req.url, origin), { method: req.method, headers: req.headers }, answer => {
        res.writeHead(answer.statusCode, answer.headers);
        if (!answer.headers['content-type']?.includes('text/event-stream')) return answer.pipe(res);
        let buffer = '';
        answer.setEncoding('utf8');
        answer.on('data', chunk => {
            buffer += chunk;
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) res.write(`${reframe(line)}\n`);
        });
        answer.on('end', () => res.end(buffer));
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
}).listen(Number(port), '127.0.0.1');
