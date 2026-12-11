// Fake MCP server + authorization server; drives gemini-cli-core's automatic OAuth path (discoverOAuthFromWWWAuthenticate
// then MCPOAuthProvider.authenticate), as mcp-client.ts does on a 401. Logs what reaches /authorize.
import http from 'node:http';
const core = await import(process.env.CORE ?? '@google/gemini-cli-core');
// The `open` stand-in in this folder must be first on PATH: it follows the authorization URL like a browser would.
const MODE = process.env.MODE ?? 'scope'; // scope | pkce
const seen = [];
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, base);
  const json = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/mcp') { res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="mcp:read"` }); return res.end(); }
  if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['mcp:read', 'mcp:write'] });
  if (u.pathname.startsWith('/.well-known/oauth-authorization-server') || u.pathname.startsWith('/.well-known/openid-configuration')) {
    const md = { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], scopes_supported: ['openid', 'profile', 'email', 'admin'] };
    if (MODE === 'scope') md.code_challenge_methods_supported = ['S256'];
    return json(md);
  }
  if (u.pathname === '/register') { let b = ''; req.on('data', d => (b += d)); return req.on('end', () => json({ client_id: 'lab-client', redirect_uris: JSON.parse(b).redirect_uris }, 201)); }
  if (u.pathname === '/authorize') { seen.push(Object.fromEntries(u.searchParams)); res.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=lab-code&state=${u.searchParams.get('state')}` }); return res.end(); }
  if (u.pathname === '/token') { let b = ''; req.on('data', d => (b += d)); return req.on('end', () => { seen.push({ token: Object.fromEntries(new URLSearchParams(b)) }); json({ access_token: 'lab-token', token_type: 'Bearer', expires_in: 3600 }); }); }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const serverUrl = `${base}/mcp`;
const www = (await fetch(serverUrl, { method: 'POST' })).headers.get('www-authenticate');
let result;
try {
  const cfg = await core.OAuthUtils.discoverOAuthFromWWWAuthenticate(www, serverUrl, { allowPrivateNetwork: true });
  const provider = new core.MCPOAuthProvider(new core.MCPOAuthTokenStorage());
  await Promise.race([provider.authenticate('lab', { ...cfg, enabled: true, allowPrivateNetwork: true }, serverUrl), new Promise((_, j) => setTimeout(() => j(new Error('timeout 20s')), 20000))]);
  result = 'authenticated';
} catch (e) { result = `refused/failed: ${e.message}`; }
const auth = seen.find(s => s.client_id);
console.log(JSON.stringify({ mode: MODE, result, authorizeRequested: !!auth, scope: auth?.scope ?? null, code_challenge_method: auth?.code_challenge_method ?? null, resource: auth?.resource ?? null }));
srv.close(); process.exit(0);
