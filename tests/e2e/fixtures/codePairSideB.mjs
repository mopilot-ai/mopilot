// Mac B's side of tests/e2e/host-code-pair-real.spec.ts, in a Node process of its own (the relay and the Host's modules are ES modules Playwright's transform does not load): the test relay with RENDEZVOUS on (scripts/host-accept/codePair/relay.mjs), a stand-in account service that gives the app a relay token signed by that relay's keys, and B's own CLI connection to its Host (the token beside its socket) with the test's own weak approval key. Commands come as JSON lines on stdin ({id, cmd, ...}), answers go out as JSON lines ({id, result} or {id, error, code}); it ends when stdin ends.
//   node tests/e2e/fixtures/codePairSideB.mjs <relay port> <account service port> <B's socket> <account> <device>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { createServer } from 'node:http';
import readline from 'node:readline';
import { startTestRelay } from '../../../scripts/host-accept/codePair/relay.mjs';
import { approvalKey } from '../../../scripts/host-accept/codePair/hostSide.mjs';
import { helloParams } from '../../../shared/host/schema.mjs';

const [relayPort, apiPort, socketPath, account, device] = process.argv.slice(2);
const relay = await startTestRelay({ port: Number(relayPort) });
const api = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/desktop/token')
    return void res.end(JSON.stringify({ access_token: 'access', refresh_token: 'refresh', expires_in: 900 }));
  if (req.url === '/api/desktop/relay-token')
    return void relay.sign(account, device).then((token) => res.end(JSON.stringify({ token, expires_in: 900 })));
  res.statusCode = 404;
  res.end('{}');
});
await new Promise((r) => api.listen(Number(apiPort), '127.0.0.1', () => r(undefined)));

/** B's CLI connection: requests by id with the token, and the Host's events. */
const token = fs.readFileSync(`${socketPath}.token`, 'utf8');
const socket = net.connect(socketPath);
/** @type {any[]} */
const events = [];
/** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void }>} */
const waiting = new Map();
let buffer = '';
let n = 0;
socket.setEncoding('utf8');
socket.on('data', (chunk) => {
  buffer += chunk;
  for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
    const message = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    const w = waiting.get(message.id);
    if (!w) {
      events.push(message);
      continue;
    }
    waiting.delete(message.id);
    if (message.error) w.reject({ error: message.error, code: message.code });
    else w.resolve(message.result);
  }
});
/** @param {string} method @param {object} [params] */
const request = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    socket.write(`${JSON.stringify({ id, method, params, token })}\n`);
  });

let key = approvalKey();
let hostId = '';
/** @param {string} offerId @param {string} phase @param {number} ms */
async function phase(offerId, phase, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const found = events.find((e) => e.event === 'codePair' && e.offerId === offerId && e.phase === phase);
    if (found) return found;
    if (Date.now() > end) throw { error: `B's offer did not reach ${phase}`, code: 'timeout' };
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** @type {Record<string, (c: any) => Promise<unknown>>} */
const commands = {
  // the hello, the test's own weak key enrolled, and "Allow connections" on (a Host its app never told keeps every client out)
  async setup() {
    const hello = /** @type {any} */ (await request('host.hello', helloParams()));
    hostId = /** @type {any} */ (await request('host.challenge')).hostId;
    const enrolled = await request('host.codePair.enrol', key.enrolment(hostId));
    const on = await request('host.codePair.connections', { open: true });
    return { features: hello.features, enrolled, on };
  },
  offer: async () => request('host.codePair.offer', { relayUrl: relay.httpUrl, token: await relay.sign(`${account}-b`, `${device}-b`) }),
  // B is asked, and allows with the test's own weak key over the text it made
  async allow({ offerId }) {
    const asked = await phase(offerId, 'confirm', 60_000);
    const text = /** @type {any} */ (await request('host.codePair.approvalText', { offerId }));
    const answered = await request('host.codePair.answer', { offerId, accept: true, approval: key.approve(text.text, hostId) });
    return { safety: asked.safety, name: asked.name, answered };
  },
  connections: ({ open }) => request('host.codePair.connections', { open }),
  // a fresh weak key enrolled again: what the person does after a reset, which removes the approval key with the controllers
  async enrol() {
    key = approvalKey();
    return request('host.codePair.enrol', key.enrolment(hostId));
  },
  // B's client table (fingerprint and kind), for a run that failed
  clients: async () =>
    /** @type {any} */ (await request('host.clients')).clients.map(
      (/** @type {any} */ c) => `${c.kind}:${String(c.fingerprint).slice(0, 12)}`,
    ),
  // why B does not believe a controller record it keeps: each part the Host checks (host/src/codePairApproval.mjs verifyRecord), for a run that failed
  async records({ configDir }) {
    const sha = (/** @type {string} */ t) => crypto.createHash('sha256').update(t).digest('hex');
    const all = JSON.parse(fs.readFileSync(path.join(configDir, 'controllers.json'), 'utf8')).controllers ?? {};
    return Object.entries(all).map(([fp, r]) => {
      const parts = String(r.approval?.text ?? '').split('|');
      const raw = Buffer.from(String(r.key), 'base64').subarray(-32).toString('hex');
      return {
        fp: fp.slice(0, 12),
        parts: parts.length,
        host: parts[1] === hostId,
        peer: parts[4] === raw,
        name: parts[5] === sha(String(r.name)),
        nameIs: r.name,
        link: parts[7] === (r.link ?? ''),
        accepted: parts[9] === '1',
        sig: typeof r.approval?.sig === 'string' && r.approval.sig.length,
      };
    });
  },
  // the phases B's offer went through, for a run that failed
  phases: async ({ offerId }) => events.filter((e) => e.event === 'codePair' && e.offerId === offerId).map((e) => e.phase),
  revoke: ({ fingerprint }) => request('host.clientRemove', { fingerprint }),
  // the person resets this Mac's approval (the CLI's host.codePair.resetApproval): every controller it allowed is gone
  resetApproval: () => request('host.codePair.resetApproval'),
};

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const c = JSON.parse(line);
  const run = commands[c.cmd] ?? (() => Promise.reject({ error: `no command ${c.cmd}`, code: 'invalid' }));
  run(c).then(
    (result) => process.stdout.write(`${JSON.stringify({ id: c.id, result })}\n`),
    (e) => process.stdout.write(`${JSON.stringify({ id: c.id, error: e?.error ?? String(e), code: e?.code })}\n`),
  );
});
lines.on('close', async () => {
  socket.destroy();
  api.close();
  await relay.close();
  process.exit(0);
});
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
