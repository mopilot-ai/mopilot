// Mac A's side of tests/e2e/host-code-pair-app-b.spec.ts (#5758), where the RUNNING app is Mac B, in a Node process of its own (the relay and the Host's modules are ES modules Playwright's transform does not load): the test relay with RENDEZVOUS on (scripts/host-accept/codePair/relay.mjs), a stand-in account service that gives the app (B) a relay token signed by that relay's keys, the app's controller side without a window (scripts/host-accept/codePair/controller.mjs for its key, relay paths and tunnels; electron/host/codePairClient.cjs for typing the code, with its progress so the safety number A shows before B answers can be read), and a CLI connection to B's own Host (the token beside its socket) holding the test's own weak approval key, the stand-in for B's approval helper that no automation may prompt. Commands come as JSON lines on stdin ({id, cmd, ...}), answers go out as JSON lines ({id, result} or {id, error, code}); it ends when stdin ends, and takes its folder with it.
//   node tests/e2e/fixtures/codePairSideA.mjs <relay port> <account service port> <account> <device> <A's folder>
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import readline from 'node:readline';
import { startTestRelay } from '../../../scripts/host-accept/codePair/relay.mjs';
import { createController } from '../../../scripts/host-accept/codePair/controller.mjs';
import { approvalKey } from '../../../scripts/host-accept/codePair/hostSide.mjs';
import { lineClient } from '../../../scripts/host-accept/wire.mjs';
import { helloParams } from '../../../shared/host/schema.mjs';
import { createCrypto } from '../../../shared/remote/crypto.mjs';

const require = createRequire(import.meta.url);
const { createCodePairClient, fileStore } = require('../../../electron/host/codePairClient.cjs');
const { createSodiumPrimitives } = require('../../../electron/platform/sodiumPrimitives.cjs');

const [relayPort, apiPort, account, device, dir] = process.argv.slice(2);
/** Each command and each step of A's turn, timed, beside the run's rows (~/cp-journey-b, copied off the machine): where a command stops is on the record. @param {string} what */
const note = (what) => {
  try {
    fs.mkdirSync(path.join(os.homedir(), 'cp-journey-b'), { recursive: true });
    fs.appendFileSync(path.join(os.homedir(), 'cp-journey-b', 'sideA.log'), `${new Date().toISOString()} ${what}\n`);
  } catch {
    // the record is evidence only
  }
};
/** The name A introduces itself with: the one B's Allow sheet quotes (the spec's NAME). */
const NAME = 'Mac A (cp-b journey)';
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

/** A's key is a throwaway in its own folder: sealed only because loadIdentity never keeps one unsealed. */
const keySafe = {
  isEncryptionAvailable: () => true,
  encryptString: (/** @type {string} */ s) => Buffer.from(s),
  decryptString: (/** @type {Buffer} */ b) => b.toString(),
};
const a = createController({ dir, relay, keySafe, name: NAME });
/** What A's dialog would show while a run is open (the safety number, then waiting). @type {any[]} */
let progress = [];
const pairing = createCodePairClient({
  crypto: createCrypto(createSodiumPrimitives()),
  enabled: () => true,
  relayUrl: () => relay.wsUrl,
  device: () => ({
    pub: new Uint8Array(Buffer.from(a.identity.publicKey, 'base64').subarray(-32)),
    name: NAME,
    sign: (/** @type {Uint8Array} */ m) => new Uint8Array(a.identity.signCodePair(m)),
  }),
  lane: a.paths.lane,
  // relayPaths as the app passes it (codePairWiring.cjs takes it untyped)
  paths: /** @type {any} */ (a.paths),
  addMachine: (/** @type {any} */ m) => void a.machines.push(m),
  store: fileStore(path.join(dir, 'host-code-pair.json')),
  // A waits longer than B's two minutes, so a question nobody answers ends as B's no, not as A giving up
  timing: { answerMs: 3 * 60_000 },
  onProgress: (/** @type {any} */ e) => void progress.push(e),
});
/** @type {Promise<any> | null} */
let running = null;

/** B's CLI connection and the test's own weak key enrolled through it. @type {ReturnType<typeof lineClient> | null} */
let cli = null;
let hostId = '';
let key = approvalKey();
const onCli = () => {
  if (!cli) throw { error: 'no CLI connection to B', code: 'invalid' };
  return cli;
};

/** Waits until `find` answers something, or fails with `what`. @param {() => any} find @param {string} what @param {number} ms */
async function until(find, what, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > end) throw { error: `timed out waiting for ${what}`, code: 'timeout' };
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** @type {Record<string, (c: any) => Promise<unknown>>} */
const commands = {
  // B's Host as its CLI (the token beside the socket): the hello, and the Host's id the approvals name
  async cli({ socket }) {
    const token = fs.readFileSync(`${socket}.token`, 'utf8').trim();
    const s = net.connect(socket);
    s.setEncoding('utf8');
    s.on('error', () => undefined);
    const closed = new Promise((r) => s.on('close', () => r(undefined)));
    cli = lineClient(
      { write: (t) => s.write(t), onData: (fn) => s.on('data', (c) => fn(String(c))), kill: () => s.destroy(), closed },
      { fields: { token }, timeoutMs: 30_000 },
    );
    const hello = await cli.request('host.hello', helloParams());
    hostId = (await cli.request('host.challenge')).hostId;
    return { features: hello.features, hostId };
  },
  // the stand-in for B's one-time Set up: the test's own weak key enrolled (the helper would prompt the person)
  async enrol() {
    key = approvalKey();
    return onCli().request('host.codePair.enrol', key.enrolment(hostId));
  },
  status: async () => onCli().request('host.codePair.status'),
  clients: async () =>
    (await onCli().request('host.clients')).clients.map((/** @type {any} */ c) => `${c.kind}:${String(c.fingerprint).slice(0, 12)}`),
  // an offer of B's made on the CLI connection (so this process may answer it), not on the app's
  offer: async () =>
    onCli().request('host.codePair.offer', { relayUrl: relay.httpUrl, token: await relay.sign(`${account}-cli`, `${device}-cli`) }),
  // the CLI's own offer allowed with the test's weak key, as the person's helper would after the prompt
  async allowOwn({ offerId }) {
    const c = onCli();
    const asked = await c.waitFor((e) => e.event === 'codePair' && e.offerId === offerId && e.phase === 'confirm', 60_000);
    const text = await c.request('host.codePair.approvalText', { offerId });
    const answered = await c.request('host.codePair.answer', { offerId, accept: true, approval: key.approve(text.text, hostId) });
    return { safety: asked.safety, name: asked.name, answered };
  },
  // A types the code: the run goes on in the background (`safety` and `result` read it)
  async add({ code }) {
    progress = [];
    running = pairing.addByCode(code);
    return { started: true };
  },
  safety: async () => (await until(() => progress.find((e) => e.state === 'safety'), 'A to show a safety number', 60_000)).safety,
  async result() {
    if (!running) throw { error: 'A typed no code', code: 'invalid' };
    return running;
  },
  // what A gets when it reaches B by the machine's id: a connection (closed again), no tunnel, or B's refusal
  attempt: async ({ machine }) =>
    a.connect(machine, { ms: 20_000 }).then(
      (/** @type {any} */ c) => (c ? (c.close(), 'connected') : 'no tunnel'),
      (/** @type {any} */ e) => `refused (${e.code ?? e.message}${e.details?.linkRemoved ? ', link removed' : ''})`,
    ),
  // a chat turn of A on B's fake agent, through the relay tunnel (A has no SSH path to B)
  // each step has its own limit (150 s in all, under the spec's 180 s per command), and a failure names the step it stopped at
  async turn({ machine, text, cwd }) {
    let step = 'connect (the tunnel, then the proof and hello)';
    /** @type {any} */
    let c = null;
    try {
      note(`turn: connect ${machine}`);
      c = await a.connect(machine, { ms: 30_000 });
      if (!c) throw { error: 'no tunnel to B through the relay', code: 'unreachable' };
      const chatId = `acp:fake:cpb-${Date.now()}`;
      note(`turn: connected`);
      step = 'chat.subscribe';
      await c.request('chat.subscribe', { chatId, epoch: 1, fromRev: 0 });
      note('turn: subscribed');
      step = 'chat.start';
      await c.request('chat.start', { chatId, epoch: 1, key: `cpb-${chatId}`, harness: 'acp:fake', text, cwd });
      note('turn: started');
      step = 'the reply';
      const reply = await c.waitFor((e) => e.chatId === chatId && e.frame?.item?.t === 'assistant', 60_000);
      return { text: reply.frame.item.text, stopReason: reply.frame.item.stopReason };
    } catch (/** @type {any} */ e) {
      throw { error: `A's turn on B stopped at ${step}: ${e?.message ?? e?.error ?? e}`, code: e?.code ?? 'failed' };
    } finally {
      c?.close();
    }
  },
};

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const c = JSON.parse(line);
  const run = commands[c.cmd] ?? (() => Promise.reject({ error: `no command ${c.cmd}`, code: 'invalid' }));
  note(`${c.id} ${c.cmd} asked`);
  run(c).then(
    (result) => (note(`${c.id} ${c.cmd} answered`), process.stdout.write(`${JSON.stringify({ id: c.id, result })}\n`)),
    (e) => (
      note(`${c.id} ${c.cmd} failed: ${e?.error ?? e?.message ?? String(e)}`),
      process.stdout.write(`${JSON.stringify({ id: c.id, error: e?.error ?? e?.message ?? String(e), code: e?.code })}\n`)
    ),
  );
});
lines.on('close', async () => {
  cli?.close();
  a.close();
  api.close();
  await relay.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  process.exit(0);
});
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
