// A Codex request refused for a missing sign-in while every ChatGPT login is expired says the sign-in expired, over HTTP and a WebSocket handshake, instead of the backend's "Missing bearer" (electron/identity/accounts/relay.cjs explainExpired).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createRelayAccounts, admitAll } from './support/relay-accounts.ts';

const MISSING = '{"error":{"message":"Missing bearer or basic authentication in header"}}';
const upstream = http.createServer((_req, res) => {
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end(MISSING);
});
upstream.on('upgrade', (_req, socket) => {
  socket.end(`HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: ${MISSING.length}\r\n\r\n${MISSING}`);
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const UP = `http://127.0.0.1:${(upstream.address() as any).port}`;
process.env.SAGE_RELAY_UPSTREAM = `${UP}/codex`;
const { Relay, explainExpired } = createRequire(import.meta.url)('../electron/identity/accounts/relay.cjs');
const { accounts } = createRelayAccounts(`${UP}/v1`);

const relays: any[] = [];
async function relayWith(acc: any) {
  const r = new Relay(acc, admitAll);
  await r.start();
  relays.push(r);
  return r;
}
after(() => {
  for (const r of relays) r.stop();
  upstream.closeAllConnections();
  upstream.close();
});

function send(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'POST', headers }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve({ status: res.statusCode!, body: b }));
    });
    req.on('error', reject);
    req.end('{}');
  });
}

function upgrade(base: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(`${base}/responses`);
    const socket = net.connect(Number(u.port), u.hostname, () => {
      const lines = Object.entries({ host: u.host, connection: 'Upgrade', upgrade: 'websocket', ...headers }).map(([k, v]) => `${k}: ${v}`);
      socket.write(`GET ${u.pathname} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    });
    let data = '';
    socket.on('data', (d) => (data += d));
    socket.on('close', () => resolve(data));
    socket.on('error', reject);
  });
}

const EXPIRED = /Your ChatGPT sign-in for Codex expired\. Sign in again/;

test('the only ChatGPT login expired: a passed-through request and a handshake say the sign-in expired', async () => {
  // one login: the relay passes the request through unsigned, as Codex sent it
  const relay = await relayWith(accounts({ pick: null, subscriptions: [{ id: 'default', status: 'expired' }] }));
  const r = await send(`${relay.base}/responses`, { 'chatgpt-account-id': 'x', 'session-id': 's' });
  assert.equal(r.status, 401);
  assert.match(r.body, EXPIRED);
  assert.doesNotMatch(r.body, /Missing bearer/);
  const ws = await upgrade(relay.base, { 'chatgpt-account-id': 'x', 'session-id': 's' });
  assert.match(ws, /^HTTP\/1\.1 401 Unauthorized\r\n/);
  assert.match(ws, EXPIRED);
});

test('a login that still works keeps the backend refusal as it came', async () => {
  const relay = await relayWith(accounts({ pick: null, subscriptions: [{ id: 'default', status: 'ok' }] }));
  const r = await send(`${relay.base}/responses`, { 'chatgpt-account-id': 'x', 'session-id': 's' });
  assert.equal(r.status, 401);
  assert.equal(r.body, MISSING);
});

test('explainExpired changes only a 401 when there are ChatGPT logins and every one expired', () => {
  const refusal = { status: 401, headers: {}, body: Buffer.from('raw'), raw: null };
  const expired = { subscriptions: () => [{ status: 'expired' }, { status: 'expired' }] };
  assert.match(explainExpired(refusal, expired).body.toString(), EXPIRED);
  assert.equal(explainExpired({ ...refusal, status: 429 }, expired).status, 429);
  assert.equal(explainExpired(refusal, { subscriptions: () => [] }), refusal);
  assert.equal(explainExpired(refusal, { subscriptions: () => [{ status: 'expired' }, { status: 'ok' }] }), refusal);
});
