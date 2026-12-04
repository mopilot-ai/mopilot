// The tombstone tests' world (hostRelayLinkTombstone.test.ts, codePairResetStates.test.ts): real relay links on a fake relay socket, a real Host socket that must never be reached, and the app's side of a session on a link.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRelayLinks, APP_ID } from '../../host/src/relayLink.mjs';
// @ts-ignore: plain ESM without declarations
import { SWEEP_MS } from '../../host/src/relayTombstone.mjs';
import { createNodePrimitives } from '../../shared/remote/nodePrimitives.mjs';
import { createCrypto } from '../../shared/remote/crypto.mjs';
import { fromBase64, toBase64 } from '../../shared/remote/envelope.mjs';
import { createRelaySession } from '../../shared/host/relaySession.mjs';
// @ts-ignore
import { createDecoder, encodeControl } from '../../shared/host/frames.mjs';

export const prim = createNodePrimitives();
const c = createCrypto(prim);
export const HOST = 'h_tomb000000000001';
export const PAIR = 'p_tombpair01';
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
export async function until(fn: () => boolean, what: string) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await wait();
  }
  throw new Error(`timed out: ${what}`);
}

/** A fake relay: one socket per dial, the Host's frames handed to `app`. */
function fakeRelay() {
  const sockets: any[] = [];
  let toApp: (f: any) => void = () => undefined;
  const createSocket = () => {
    const s: any = { sent: [], onopen: null, onmessage: null, onclose: null, onerror: null };
    s.send = (text: string) => {
      const m = JSON.parse(text);
      if (m.t === 'frame') toApp(m);
      if (m.t === 'presence') s.onmessage?.({ data: JSON.stringify({ t: 'ok', op: 'presence', rid: m.rid }) });
    };
    s.close = () => undefined;
    s.say = (m: object) => s.onmessage?.({ data: JSON.stringify(m) });
    sockets.push(s);
    setImmediate(() => {
      s.onopen?.();
      s.say({ t: 'hello', device: HOST, kind: 'host', pairs: [{ pair: PAIR, role: 'phone', joined: true, peerOnline: true }] });
    });
    return s;
  };
  return { sockets, createSocket, setApp: (fn: (f: any) => void) => (toApp = fn), last: () => sockets[sockets.length - 1] };
}

export async function rig(t: any) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rlt-')));
  const socketPath = path.join(dir, 'h.sock');
  // the Host's own socket: a tombstone must never reach it
  let reached = 0;
  const hostSocket = net.createServer((s) => (reached++, s.pipe(s)));
  await new Promise<void>((r) => hostSocket.listen(socketPath, r));
  const relay = fakeRelay();
  const clock = { now: 1_000_000 };
  const told: any[] = [];
  const sweeps: (() => void)[] = [];
  const stopped: number[] = [];
  const make = (extra: Partial<Parameters<typeof createRelayLinks>[0]> = {}) => {
    const links = createRelayLinks({
      configDir: path.join(dir, 'config'),
      socketPath,
      createSocket: relay.createSocket,
      now: () => clock.now,
      every: (fn, ms) => (assert.equal(ms, SWEEP_MS), sweeps.push(fn), () => void stopped.push(1)),
      ...extra,
    });
    links.onTombstone((e) => told.push(e));
    t.after(() => links.close());
    return links;
  };
  t.after(() => {
    hostSocket.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, relay, clock, told, sweeps, stopped, make, reached: () => reached, file: path.join(dir, 'config', 'relay.json') };
}

/** Enrolls the link as a pairing by code does (`createOnly`: a controller's link; false: the Mac app's own), and answers with the app's root for it. */
export function enrollApp(links: any, hostId = HOST, pairId = PAIR, createOnly = true, client?: string) {
  const sk = prim.randomBytes(32);
  const ephSk = prim.randomBytes(32);
  // made by pairing by code: a controller's link
  const answer = links.enroll(
    {
      relayUrl: 'wss://relay.example/v1/ws',
      hostId,
      secret: 'S'.repeat(43),
      pairId,
      appPub: toBase64(prim.x25519Base(sk)),
      appEphPub: toBase64(prim.x25519Base(ephSk)),
      ...(client && { client }),
    },
    { createOnly },
  );
  return c.deriveRoot(sk, fromBase64(answer.hostPub), ephSk, fromBase64(answer.hostEphPub), APP_ID, hostId, pairId);
}

/** The app's side: a session on the relay's latest socket, and one request per stream with the Host's answer. */
export async function appAsks(r: any, root: Uint8Array, lines: object[]) {
  const app = createRelaySession({ prim, root, pair: PAIR, role: 'app', send: (f) => (r.relay.last().say({ t: 'frame', ...f }), true) });
  r.relay.setApp((f: any) => app.handleFrame(f));
  await app.start();
  const answers: any[] = [];
  for (const line of lines) {
    const stream: any = app.openStream();
    const decoder = createDecoder();
    const got: any[] = [];
    stream.onData = (b: Uint8Array) => (stream.consumed(b.length), got.push(...decoder.push(b).map((f: any) => f.message)));
    stream.write(new Uint8Array(encodeControl(line)));
    await until(() => got.length > 0, `an answer to ${JSON.stringify(line)}`);
    answers.push(got[0]);
    stream.reset();
  }
  app.close('done');
  return answers;
}

export const ASKS = [
  { id: 1, method: 'ping' },
  { id: 2, method: 'host.challenge' },
  { id: 3, method: 'host.auth', params: { publicKey: 'k', nonce: 'n', signature: 's' } },
  { id: 4, method: 'host.pair', params: { code: '123456', publicKey: 'k', nonce: 'n', signature: 's' } },
  { id: 5, method: 'host.hello', params: {} },
  { id: 6, method: 'status' },
];
export const assertRefused = (answers: any[]) => {
  assert.deepEqual(answers[0], { id: 1, result: 'pong' });
  for (const a of answers.slice(1)) {
    assert.equal(a.code, 'unknown_client');
    assert.deepEqual(a.details, { linkRemoved: true });
    assert.equal('result' in a, false);
  }
};
