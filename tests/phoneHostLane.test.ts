// The phone's Host lane on the real stack (rows 32 to 34 of the connection plan): a real relay, a real Host process over the fake agent, and the phone's own direct-Host modules on a path with faults. A dead socket is found in seconds, a changed network or a return replaces it at once, a failed card read never closes the session a chat streams on, and the lane is one socket that is let go of when nothing uses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { createDirectHosts } from '../mobile/src/remote/directHosts.ts';
import { startFakeHost, startRelayRig, CHAT } from './support/hostPhoneKit.ts';
import { faultySocket, linkHooks, newLink, type WireEnv } from './support/phoneLinkFaults.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createPhoneEnroll } = require('../electron/host/phoneEnroll.cjs');

const MACHINE = 'ssh:box';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** What the Host streams: long enough that a turn is still running when a fault comes. */
const LONG = `STREAM ${'abcdefg '.repeat(700)}`;

/** A real relay and Host, and a phone's direct paths enrolled with that Host over a path the test can break. */
async function startRig(t: { after: (fn: () => unknown) => void }, o: { requestMs?: number; checkMs?: number; idleMs?: number } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hl-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const relay = await startRelayRig();
  const host = await startFakeHost(base);
  const app = await host.connect();
  const courier = createPhoneEnroll({
    file: path.join(base, 'direct.json'),
    paired: async () => ({ call: (m: string, p?: object) => app.request(m, p), close: () => undefined }),
    allowed: () => true,
  });
  const prim = createNodePrimitives();
  const identity = { ed: prim.edKeypair() };
  let stored: Record<string, any> = {};
  const env: WireEnv = {
    link: newLink(),
    sockets: [],
    silent: new WeakSet(),
    sent: [],
    dropAcks: false,
    acked: [],
    bytes: { in: 0, out: 0 },
    closes: [],
  };
  let slept = 0;
  const now = () => Math.round(performance.now() + slept);
  const direct = createDirectHosts({
    prim,
    vault: {
      getHosts: async () => stored,
      putHost: async (id: string, r: object) => void (stored = { ...stored, [id]: r }),
      removeHost: async (id: string) => {
        const { [id]: _gone, ...rest } = stored;
        stored = rest;
        return true;
      },
      getIdentity: async () => identity,
    } as never,
    relayUrl: relay.url,
    auth: { relayToken: () => relay.keys.sign('u1', 'ph1', { kind: 'phone' }), relayExpiresAt: () => 0 },
    open: (url: string, token: string) => faultySocket(env, () => new WebSocket(url, { headers: { authorization: `Bearer ${token}` } })),
    request: async (method: string, params: any) => {
      const { hostId, ...rest } = params;
      return method === 'machines.enroll' ? courier.enroll(hostId, 'pair1', rest, 'build-box') : courier.forget(hostId, 'pair1');
    },
    deviceName: () => 'Test phone',
    now,
    requestMs: o.requestMs,
    checkMs: o.checkMs,
    idleMs: o.idleMs,
  });
  // the most lane sockets that were ever open at once
  let most = 0;
  const sampler = setInterval(() => void (most = Math.max(most, env.sockets.filter((ws) => ws.readyState === 1).length)), 5);
  t.after(async () => {
    clearInterval(sampler);
    direct.phones.background();
    host.killApp();
    await host.stop();
    await relay.close();
  });
  // a path with the round trip of a real connection: on a loopback a session's hello can overtake the relay's `peer` event, which makes the Host drop the session it just made
  env.link.delayMs = 60;
  await direct.phones.setUp(MACHINE);
  assert.equal(direct.phones.setupState(MACHINE), 'idle');
  await waitFor(() => direct.phones.refresh(MACHINE), 'the phone to reach the Host', { timeoutMs: 45_000 });
  return {
    direct,
    env,
    app,
    host,
    path: linkHooks(env),
    /** The path dies without a close: nothing gets through either way, and no side is told. */
    halfOpen: () => env.sockets.forEach((ws) => env.silent.add(ws)),
    sleeps: (ms: number) => void (slept += ms),
    most: () => most,
    opened: () => env.sockets.length,
    base,
  };
}

type Rig = Awaited<ReturnType<typeof startRig>>;

/** A turn the Host streams, and the chat's text as the phone has folded it so far. */
async function streaming(rig: Rig) {
  const sent: any = await rig.app.request('send', { key: CHAT, text: LONG, cwd: path.dirname(rig.host.dir) });
  const session = await rig.direct.phones.session(MACHINE);
  const listed: any = await session.chats({ limit: 5 });
  const chatId = String(listed.chats[0].chatId ?? listed.chats[0].id);
  const heard = { text: '', events: [] as string[], stale: 0 };
  rig.direct.chat.onFeed((event: any) => {
    if (event.chatId !== chatId) return;
    heard.events.push(event.ev);
    if (event.ev === 'items.append') for (const i of event.items) heard.text += i.text ?? '';
    if (event.ev === 'items.delta') heard.text += event.text;
    if (event.ev === 'turn.state' && event.live === false) heard.stale++;
  });
  await rig.direct.chat.chats.follow(MACHINE, chatId);
  return { sent, chatId, heard };
}

test('row 32: a half-open lane with a request waiting is found in seconds, the sessions open again and the stream goes on', {
  timeout: 120_000,
}, async (t) => {
  const rig = await startRig(t);
  const { chatId, heard } = await streaming(rig);
  const session = await rig.direct.phones.session(MACHINE);
  await waitFor(() => heard.text.length > 100, 'the stream to start', { timeoutMs: 15_000 });
  const cutAt = Date.now();
  const sockets = rig.opened();
  rig.halfOpen();
  const answer = session.status().then(
    () => ({ ok: true, ms: Date.now() - cutAt }),
    (error: any) => ({ ok: false, ms: Date.now() - cutAt, code: error.code }),
  );
  const ended = await answer;
  assert.equal(ended.ok, false, 'the request on the dead lane ends instead of waiting out its 30 s');
  assert.equal((ended as { code: string }).code, 'unreachable');
  console.log(`BASELINE 32 request ended after ${ended.ms} ms`);
  assert.ok(ended.ms <= 4500, `found after ${ended.ms} ms`);
  assert.equal(session.state, 'closed');
  assert.ok(heard.stale >= 1, 'the chat is told, and reads again');
  // what the Thread does on that word: it follows again, on a new session over a new socket
  const again = await waitFor(
    async () => {
      try {
        return await rig.direct.chat.chats.follow(MACHINE, chatId);
      } catch {
        return null;
      }
    },
    'the chat to follow again',
    { timeoutMs: 15_000 },
  );
  const backMs = Date.now() - cutAt;
  console.log(`BASELINE 32 chat followed again after ${backMs} ms`);
  assert.ok(rig.opened() > sockets, 'a new socket');
  assert.ok(backMs <= 9000, `back after ${backMs} ms`);
  assert.ok(again);
  const before = heard.text.length;
  await waitFor(() => heard.text.length > before, 'the stream to go on', { timeoutMs: 20_000 });
  assert.equal(rig.most(), 1, 'never two lane sockets open at once');
  // every row once and in order: a snapshot read now holds the rows of the earlier one first, with no id twice
  const later: any = await rig.direct.chat.chats.follow(MACHINE, chatId);
  const idsOf = (r: any) => r.items.map((i: any) => i.id);
  const first = idsOf(again);
  const last = idsOf(later);
  assert.equal(new Set(last).size, last.length, 'no row twice');
  assert.deepEqual(last.slice(0, first.length), first, 'the earlier rows keep their places');
});

test('row 33: a network change replaces the lane’s socket at once, and a return after a long absence dials at once', {
  timeout: 120_000,
}, async (t) => {
  const rig = await startRig(t);
  await rig.direct.phones.session(MACHINE);
  // the first word of the system names the network the socket is on; the next is a change
  rig.direct.network('wifi');
  await sleep(1200);
  const sockets = rig.opened();
  const changedAt = Date.now();
  rig.halfOpen();
  rig.direct.network('cellular');
  await waitFor(() => rig.opened() > sockets, 'a new socket', { timeoutMs: 5000 });
  const session = await rig.direct.phones.session(MACHINE);
  const status = await session.pending();
  assert.ok(status);
  const upMs = Date.now() - changedAt;
  console.log(`BASELINE 33 network change: new lane carrying an answer after ${upMs} ms`);
  assert.ok(upMs <= 3000, `${upMs} ms`);
  // the app leaves, sleeps and comes back; its socket is dead
  await sleep(1200);
  const second = rig.opened();
  rig.direct.left();
  rig.halfOpen();
  rig.sleeps(60_000);
  const backAt = Date.now();
  rig.direct.returned(60_000);
  await waitFor(() => rig.opened() > second, 'a socket dialled on return', { timeoutMs: 5000 });
  const dialMs = Date.now() - backAt;
  console.log(`BASELINE 33 foreground after 60 s: dialled after ${dialMs} ms`);
  assert.ok(dialMs <= 1500, `${dialMs} ms`);
  const reopened = await rig.direct.phones.session(MACHINE);
  assert.ok(await reopened.pending(), 'sessions reopen on demand');
  assert.equal(rig.most(), 1);
});

test('row 34: a card read that fails while a chat streams leaves the session and the stream alone', { timeout: 120_000 }, async (t) => {
  const rig = await startRig(t, { requestMs: 1000, checkMs: 8000 });
  const { heard } = await streaming(rig);
  const session = await rig.direct.phones.session(MACHINE);
  await waitFor(() => heard.text.length > 100, 'the stream to start', { timeoutMs: 15_000 });
  const socket = rig.opened();
  // the path stalls for longer than a request is waited for, shorter than the lane is given up on
  rig.path.stall();
  const reading = rig.direct.phones.refresh(MACHINE);
  await sleep(1200);
  rig.path.release();
  assert.equal(await reading, false, 'the read failed');
  assert.equal(rig.direct.phones.link(MACHINE), 'down', 'the machine is marked down and read again later');
  assert.equal(session.state, 'open', 'the session a chat streams on stays');
  assert.equal(heard.stale, 0, 'the chat is not told anything ended');
  assert.equal(rig.opened(), socket, 'and no new socket');
  const before = heard.text.length;
  await waitFor(() => heard.text.length > before + 50, 'the stream to go on', { timeoutMs: 20_000 });
  assert.equal(await rig.direct.phones.session(MACHINE), session);
});

test('a Host that is not running is known in a moment, not after ten seconds of silence', { timeout: 120_000 }, async (t) => {
  const rig = await startRig(t);
  await rig.host.stop();
  await waitFor(async () => (await rig.direct.phones.session(MACHINE).catch(() => null)) === null, 'the relay to see the Host go');
  const at = Date.now();
  assert.equal(await rig.direct.phones.refresh(MACHINE), false);
  const ms = Date.now() - at;
  console.log(`BASELINE 34b absent Host read as down after ${ms} ms`);
  assert.ok(ms < 2000, `known after ${ms} ms`);
  assert.equal(rig.direct.phones.link(MACHINE), 'down');
});

test('a message typed while its machine is away waits without being sent over and over, and goes by itself when the machine is back', {
  timeout: 120_000,
}, async (t) => {
  const TYPED = 'written while you were away';
  const rig = await startRig(t);
  await rig.app.request('send', { key: CHAT, text: 'hello', cwd: path.dirname(rig.host.dir) });
  const listed: any = await (await rig.direct.phones.session(MACHINE)).chats({ limit: 5 });
  const chatId = String(listed.chats[0].chatId ?? listed.chats[0].id);
  await rig.host.stop();
  const kit = rig.direct.chat;
  kit.outbox.add({ pairId: MACHINE, chatId, text: TYPED, attachments: [] });
  await waitFor(() => rig.direct.phones.link(MACHINE) === 'down' && kit.items()[0]?.status === 'queued', 'the message to wait', {
    timeoutMs: 20_000,
  });
  const frames = rig.env.sent.length;
  await sleep(3000);
  assert.equal(kit.items()[0].status, 'queued');
  const spent = rig.env.sent.length - frames;
  assert.ok(spent < 10, `${spent} frames in three seconds`);
  rig.host.restart();
  const at = Date.now();
  await waitFor(() => kit.items().length === 0, 'the message to go', { timeoutMs: 30_000 });
  console.log(`BASELINE 34c message taken ${Date.now() - at} ms after the Host started again`);
  const texts = (row: any) => (row.role === 'user' ? [row.text] : []);
  const saved: any = await kit.chats.follow(MACHINE, chatId);
  assert.deepEqual(saved.history.flatMap(texts), ['hello', TYPED], 'the machine has it, once');
});

test('the lane is one socket, wanted while a Host is used and let go of a while after nothing is', { timeout: 120_000 }, async (t) => {
  const rig = await startRig(t, { idleMs: 1500 });
  // an app that shows only Mac chats never opens it
  assert.ok(rig.opened() >= 1, 'enrolling used it');
  await waitFor(() => rig.env.sockets.every((ws) => ws.readyState !== 1), 'the lane to be let go of after its last use', {
    timeoutMs: 20_000,
  });
  const closed = rig.opened();
  await sleep(1500);
  assert.equal(rig.opened(), closed, 'and not dialled again');
  // used again, it opens one socket
  await rig.direct.phones.refresh(MACHINE);
  assert.equal(rig.opened(), closed + 1);
  assert.equal(rig.most(), 1);
});

test('the relay takes a fresh account token on an open Host lane and keeps the socket; another device’s token ends it', async (t) => {
  const relay = await startRelayRig();
  t.after(() => relay.close());
  const ws = new WebSocket(`${relay.url}?as=hostlink`, {
    headers: { authorization: `Bearer ${await relay.keys.sign('u1', 'ph1', { kind: 'phone' })}` },
  });
  const heard: any[] = [];
  const closed = new Promise<number>((resolve) => ws.on('close', resolve));
  ws.on('message', (data) => void heard.push(JSON.parse(String(data))));
  t.after(() => ws.close());
  await waitFor(() => heard.some((m) => m.t === 'hello'), 'the relay’s hello');
  ws.send(JSON.stringify({ t: 'auth', token: await relay.keys.sign('u1', 'ph1', { kind: 'phone' }), rid: 'r1' }));
  await waitFor(() => heard.some((m) => m.t === 'ok' && m.rid === 'r1'), 'the renewal to be accepted');
  assert.equal(ws.readyState, WebSocket.OPEN);
  ws.send(JSON.stringify({ t: 'auth', token: await relay.keys.sign('u1', 'ph2', { kind: 'phone' }), rid: 'r2' }));
  assert.equal(await closed, 4401);
});
