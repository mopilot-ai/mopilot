// The Mobile Remote full stack in one Node process: the real relay (PGlite and the durable mailbox) on a local port, the real Mac side (electron/remote runtime, pairing, sealed channel, remote service) and the real phone runtime (mobile/src/runtime.ts) with only its platform seams faked (socket, vault storage, account sign-in, crypto binding, foreground).
import { after, mock } from 'node:test';
import { TEST_RELAY } from './phone/testRelay.ts';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';
// loaded whole before the Mac side requires it from CJS (the phone's own import of it, through the Host fold, must not be in flight then)
import '../../shared/acpStop.mjs';
import { createPhonePrimitives } from '../../shared/remote/phonePrimitives.mjs';
import { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import { loadConfig } from '../../relay/src/config.mjs';
import { createVerifier } from '../../relay/src/auth.mjs';
import { createRelay } from '../../relay/src/server.mjs';
import { DurableStore, migrateDurable } from '../../relay/src/durableStore.mjs';
import { makeDb, makeKeys } from './relayKit.ts';
import { fakeOps } from './remote-kit.ts';
import { fakeSafe, fs, tempDir } from './remoteKit.ts';
import { memoryStorage } from './mobileStackStorage.ts';
import { native, sodium } from './mobileStackSodium.ts';
import { lifecycleSeam, linkClockSeam, type NetType, type PhoneEnv } from './mobileStackEnv.ts';
import { faultySocket, linkHooks, newGate, newLink, passGate } from './phoneLinkFaults.ts';

const require = createRequire(import.meta.url);
const { openRemote } = require('../../electron/remote/runtime.cjs');
const { RemoteService } = require('../../electron/remote/service.cjs');
const { gateRemote } = require('../../electron/remote/gate.cjs');
const { dropSharedLedgers } = require('../../electron/remote/sendLedger.cjs');
const { openPhoneItems } = require('../../electron/app/chromePanelPhones.cjs');
const { rowsOf, olderRowsOf } = require('../../electron/capabilities/browser/chromePanelLive.cjs');

/** Waits (real sockets and disk) until the condition holds. */
export async function until(cond: () => unknown, what = 'condition', ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`timed out waiting for ${what}`);
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Everything a test starts is closed in the reverse order, phones first and the relay last, so no socket or timer outlives the test.
const closers: (() => unknown)[] = [];
after(async () => {
  for (const close of closers.splice(0).reverse()) await Promise.resolve(close()).catch(() => undefined);
});

// ---- the relay ----

export type Relay = Awaited<ReturnType<typeof startRelay>>;

/** The real relay on a local port with a durable mailbox, an in-process Postgres and a push provider that records. */
export async function startRelay() {
  const keys = await makeKeys();
  const { db } = await makeDb();
  await migrateDurable(db);
  const config = loadConfig({ AUTH_PUBLIC_KEY: keys.publicPem, DATABASE_URL: 'postgres://unused' });
  const pushed: any[] = [];
  const logs: [string, object][] = [];
  const durable = new DurableStore((fn: any) => db.transaction(fn));
  const faults = { ackDelayMs: 0 };
  const make = () => {
    const made = createRelay({
      config,
      db,
      verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
      send: async (m: any) => (pushed.push(m), { ok: true }),
      log: (event: string, data: object) => logs.push([event, data]),
      durable,
    });
    // the receipt for a stored frame is the relay's answer to its sender: a slow one is a loaded relay
    const send = made.hub.send.bind(made.hub);
    made.hub.send = async (conn: any, m: any) => {
      if (m?.t === 'ack' && faults.ackDelayMs) await sleep(faults.ackDelayMs);
      return send(conn, m);
    };
    return made;
  };
  let server = make();
  const port = await server.listen(0, '127.0.0.1');
  closers.push(() => server.close());
  const base = `127.0.0.1:${port}`;
  return {
    keys,
    db,
    get server() {
      return server;
    },
    /** The relay process restarting: every socket drops, the database (and the mailbox in it) stays. */
    async restart(downMs = 0) {
      await server.close();
      if (downMs) await sleep(downMs);
      server = make();
      await server.listen(port, '127.0.0.1');
    },
    /** A deploy: the relay finishes what it is handling, closes every socket with 1012 (restarting) and is back after `downMs`; the mailbox stays. */
    async deploy(downMs = 0) {
      await server.shutdown({ graceMs: 1000 });
      if (downMs) await sleep(downMs);
      server = make();
      await server.listen(port, '127.0.0.1');
    },
    /** From now on the relay answers each stored frame's sender this much later (0 clears it). */
    slowAck: (ms: number) => void (faults.ackDelayMs = ms),
    pushed,
    /** What the relay logged: errors and revocations. */
    logs,
    port,
    wsUrl: `ws://${base}/v1/ws`,
    http: `http://${base}`,
    /** The signed token the account service gives a device to ask the relay to cut it off. */
    revokeToken: (userId: string, deviceId: string) => keys.sign(userId, deviceId, { aud: 'relay-revoke' }),
    /** The code the relay closes a device's connection with (a device it refuses is closed at once, before any hello). */
    async closeCodeFor(token: string) {
      const ws = new WebSocket(`ws://${base}/v1/ws`, { headers: { authorization: `Bearer ${token}` } });
      return new Promise<number>((resolve, reject) => (ws.once('close', resolve), ws.once('error', reject)));
    },
    /** A device's socket connection, open and past the relay's hello. */
    async raw(token: string) {
      const ws = new WebSocket(`ws://${base}/v1/ws`, { headers: { authorization: `Bearer ${token}` } });
      const inbox: any[] = [];
      ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
      await new Promise((resolve, reject) => (ws.once('open', resolve), ws.once('error', reject)));
      await until(() => inbox.some((m) => m.t === 'hello'), 'relay hello');
      return { ws, inbox };
    },
  };
}

// ---- the Mac ----

export type Mac = Awaited<ReturnType<typeof startMac>>;

/**
 * The Mac's Mobile Remote as main builds it (openRemote → sealed channel → gate → RemoteService), over the panel's operations as fakes.
 * `service` options and `ops` stand in for the app's chats, which are out of scope; everything between the relay socket and those operations is real.
 */
export async function startMac(
  relay: Relay,
  o: {
    userId?: string;
    deviceId?: string;
    ops?: Record<string, any>;
    policy?: (remote: () => any) => any;
    momoAllowed?: () => boolean;
    momo?: () => any;
    pushSettings?: any;
    answer?: (req: any) => Promise<'allow' | 'deny' | null>;
    userData?: string;
    safe?: ReturnType<typeof fakeSafe>;
    machineName?: () => string;
    /** Each chat's saved history turns, as a harness keeps them: a snapshot carries their last rows and chat.read pages the rest (the app's own row code, chromePanelLive.cjs). */
    history?: Record<string, any[]>;
  } = {},
) {
  // a Mac started on the files of an earlier one is a new process: what the old one held in memory is gone
  if (o.userData) dropSharedLedgers();
  const userId = o.userId ?? 'u1';
  const deviceId = o.deviceId ?? 'mac-1';
  const userData = o.userData ?? tempDir();
  const safe = o.safe ?? fakeSafe();
  const confirms: any[] = [];
  const dials = { refuseUntil: 0, sockets: [] as WebSocket[], count: 0 };
  const fake = fakeOps(o.ops);
  const live: any = {
    mopilot: { relayToken: () => relay.keys.sign(userId, deviceId) },
    notifier: { onBanner: null, onSettled: null, idleMs: () => null, getKinds: () => ({ turn: true, goal: true }) },
  };
  const service = new RemoteService({
    ops: fake.ops,
    goneText: "That chat isn't in MoPilot.",
    policy: o.policy?.(() => remote) ?? {},
    momoAllowed: o.momoAllowed,
    momo: o.momo,
    pushSettings: o.pushSettings ?? null,
    version: '1.2.3',
    ...(o.machineName ? { machineName: o.machineName } : {}),
  });
  fake.holder.service = service;
  // the items a followed chat streams come from the real item feed, fed raw harness events as the controller would
  const history = o.history ?? {};
  const feed = openPhoneItems({
    service: () => service,
    chatOf: (id: string) => id,
    rows: async (id: string, n: number) => (history[id] ? rowsOf(history[id]).rows.slice(-n) : []),
  });
  if (!o.ops?.items) fake.ops.items = feed.items;
  if (o.history && !o.ops?.older)
    fake.ops.older = async (id: string, before: string, limit: number) => olderRowsOf(history[id] ?? [], before, limit);
  const remote = openRemote({
    userData,
    live,
    safeStorage: safe,
    fs,
    // the relay the phone is made with, so a pairing's relay is the one it expects; the socket goes to the local relay either way
    relayUrl: TEST_RELAY,
    createSocket: (_url: string, headers: Record<string, string>) => {
      dials.count++;
      // a Mac held off dials a port nothing listens on, so its client backs off the way it does when the relay is unreachable
      const ws = new WebSocket(Date.now() < dials.refuseUntil ? 'ws://127.0.0.1:1/v1/ws' : relay.wsUrl, { headers });
      dials.sockets.push(ws);
      return ws;
    },
    scope: () => JSON.stringify([userId, deviceId]),
    optedIn: () => true,
    flagOn: () => true,
    confirm: async (req: any) => {
      confirms.push(req);
      return o.answer ? o.answer(req) : 'allow';
    },
    onChannel: (channel: any) => {
      if (channel) gateRemote({ service, transport: channel, enabled: () => true });
      else service.detach();
    },
  });
  await remote.sync();
  closers.push(() => remote.close());
  assert.ok(remote.running, 'Mobile Remote started');
  await until(() => remote.channel && (remote as any).channel.o.relay.state === 'open', 'the Mac to reach the relay');
  return {
    userId,
    deviceId,
    userData,
    safe,
    remote,
    service,
    live,
    confirms,
    history,
    ...fake,
    /** One raw event of a harness family for a chat, as the controller emits it. */
    emit: (family: 'codex' | 'claude' | 'acp', event: unknown) => feed.live(family, event),
    relayState: () => remote.channel?.o.relay.state as string | undefined,
    /** A QR payload for a phone to scan. */
    async qr() {
      const begun = await remote.pairing.begin();
      return begun.qr as string;
    },
    stop: () => remote.close(),
    /** How many times the Mac dialed the relay. */
    dials: () => dials.count,
    /** The Mac cannot reach the relay for `ms` (its socket drops now and its dials fail, so its own backoff grows toward its 10 s cap). */
    holdOff(ms: number) {
      dials.refuseUntil = Date.now() + ms;
      for (const ws of dials.sockets.splice(0)) ws.terminate();
    },
    /** The Mac's line dies without a word: what it sends from now on is lost. The answer ends that connection. */
    deadLine() {
      const ws = dials.sockets.at(-1) as WebSocket;
      ws.send = () => undefined;
      return () => ws.terminate();
    },
    /** The app quits and starts again after `downMs`: the files and the keychain stay, everything in memory (chat cursors, send ledgers, the service) is new. */
    async restart(downMs = 0): Promise<any> {
      await remote.close();
      if (downMs) await sleep(downMs);
      return startMac(relay, { ...o, userData, safe });
    },
  };
}

// ---- the phone ----

let current: PhoneEnv | null = null;
const byDevice = new Map<string, PhoneEnv>();
/** The phones that run, by device: a new phone takes the place of an earlier test's phone of the same id, which must not go on dialling in its name. */
const running = new Map<string, { storage: unknown; end: () => void }>();
let signInLock: Promise<unknown> = Promise.resolve();

export { memoryStorage };

/** The phone's saved state read through a vault of its own on the same storage (a test waits for a save to land before it "kills" the app, or plants what an earlier version saved). */
export const vaultOf = (storage: ReturnType<typeof memoryStorage>, o: { txReserve?: number } = {}) =>
  createPhoneVault({ prim: createPhonePrimitives(sodium, { x25519, sha256, hmac }), ...storage, ...o });
export const savedOutbox = (storage: ReturnType<typeof memoryStorage>): Promise<{ user: string; items: any[] } | null> =>
  vaultOf(storage).getOutbox();

/** The device a signed token names (the platform seams are module-level, so the token tells which phone calls). */
const deviceOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).did as string;

mock.module('../../mobile/src/platform/crypto.ts', {
  namedExports: { phonePrimitives: () => createPhonePrimitives(sodium, { x25519, sha256, hmac }) },
});
mock.module('../../mobile/src/platform/lifecycle.ts', { namedExports: lifecycleSeam(() => current!) });
mock.module('../../mobile/src/linkClock.ts', { namedExports: linkClockSeam(() => current!) });
mock.module('../../mobile/src/platform/vault.ts', { namedExports: { openVaultStorage: async () => current!.storage } });
mock.module('../../mobile/src/platform/socket.ts', {
  namedExports: {
    openPhoneSocket: (url: string, token: string) => {
      const env = byDevice.get(deviceOf(token))!;
      env.opened++;
      // a phone without network fails to open the socket the way a React Native WebSocket does
      if (env.offline) throw new Error('relay connection failed');
      // the Host lane is the same relay at the same address with `?as=hostlink`, as the phone asks for it
      const lane = url.includes('as=hostlink')
        ? `${env.relay.wsUrl}${env.relay.wsUrl.includes('?') ? '&' : '?'}as=hostlink`
        : env.relay.wsUrl;
      return faultySocket(env, () => new WebSocket(lane, { headers: { authorization: `Bearer ${token}` } }));
    },
  },
});
mock.module('../../mobile/src/platform/randomId.ts', {
  namedExports: { randomId: () => `${native.randomBytes(8).reduce((a: string, b: number) => a + b.toString(16).padStart(2, '0'), '')}-id` },
});
let signedIn = 0;
mock.module('../../mobile/src/platform/auth.ts', {
  namedExports: {
    thisPhoneName: () => 'Test iPhone',
    // the account service: a signed-in phone is a device of the user, with a refresh token only this device presents
    authorize: async () => {
      const env = current!;
      const deviceId = env.id;
      byDevice.set(deviceId, env);
      return {
        user: { id: env.userId, name: 'Jo', email: 'jo@example.com' },
        deviceId,
        refreshToken: `refresh:${deviceId}:${++signedIn}`,
        accessToken: await env.relay.keys.sign(env.userId, deviceId, { kind: 'phone', aud: 'desktop' }),
        expiresAt: Date.now() + 15 * 60_000,
      };
    },
    // the account service turns a phone's access token into the relay's: a token of the relay's own audience, for the same device
    relayToken: async (accessToken: string) => {
      const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
      const env = byDevice.get(claims.did)!;
      await passGate(env.mint);
      return { token: await env.relay.keys.sign(env.userId, claims.did, { kind: 'phone', ttlS: env.tokenTtl }), expires_in: env.tokenTtl };
    },
    refresh: async (token: string) => {
      const deviceId = token.split(':')[1];
      const env = byDevice.get(deviceId)!;
      await passGate(env.refresh);
      env.refreshes++;
      return {
        access_token: await env.relay.keys.sign(env.userId, deviceId, { kind: 'phone', aud: 'desktop' }),
        refresh_token: `refresh:${deviceId}:${++signedIn}`,
        expires_in: 900,
      };
    },
  },
});
// the phone's modules load by variable path, after the seams above are mocked (a static import would be linked first, and a literal path would pull the phone's React Native types into the node typecheck)
const phoneModule = (name: string): Promise<any> => import(`../../mobile/src/${name}.ts`);
const { createMobileRuntime } = await phoneModule('runtime');
export const client = await phoneModule('remote/client');
export const phoneReview = await phoneModule('remote/review');
export const phoneMirror = await phoneModule('remote/mirror');
export const phoneEarlier = await phoneModule('remote/earlier');
export const phoneThread = await phoneModule('presentation/thread');
export const phoneMenu = await phoneModule('remote/composerMenu');

export type Phone = Awaited<ReturnType<typeof startPhone>>;

/**
 * A phone: the real runtime started on a vault, signed in. Pass `storage` of an earlier phone to start it again after the app was closed.
 * `events` collects every event the Mac pushed.
 */
export async function startPhone(
  relay: Relay,
  o: {
    id?: string;
    userId?: string;
    storage?: ReturnType<typeof memoryStorage>;
    signIn?: boolean;
    relayUrl?: string;
    /** The host-chat flag the app hands the runtime (mobile/src/remote/hostChatFlag.ts). */
    hostChat?: object;
    /** Lifetime in seconds of the relay tokens the account service mints for this phone (a short one makes the renewal timer fire at once). */
    tokenTtl?: number;
  } = {},
) {
  const env: PhoneEnv = {
    id: o.id ?? 'phone-1',
    userId: o.userId ?? 'u1',
    relay,
    storage: o.storage ?? memoryStorage(),
    foreground: new Set(),
    sockets: [],
    link: newLink(),
    mint: newGate(),
    refresh: newGate(),
    tokenTtl: o.tokenTtl ?? 600,
    closes: [],
    refreshes: 0,
    offline: false,
    silent: new WeakSet(),
    sent: [],
    network: new Set(),
    background: new Set(),
    net: 'wifi',
    slept: 0,
    dropAcks: false,
    acked: [],
    opened: 0,
    bytes: { in: 0, out: 0 },
  };
  const before = running.get(env.id);
  if (before && before.storage !== env.storage) before.end();
  byDevice.set(env.id, env);
  const previous = signInLock;
  let release!: () => void;
  signInLock = new Promise<void>((r) => (release = r));
  await previous;
  try {
    current = env;
    const runtime = o.relayUrl
      ? createMobileRuntime(o.relayUrl, o.relayUrl.startsWith('ws:'), o.hostChat)
      : createMobileRuntime(TEST_RELAY);
    running.set(env.id, { storage: env.storage, end: () => runtime.disconnect() });
    closers.push(
      runtime.subscribe(() => undefined),
      () => runtime.disconnect(),
    );
    const events: any[] = [];
    runtime.onEvent((e: any) => events.push(e));
    await runtime.start();
    if (o.signIn !== false && !runtime.snapshot().user) await runtime.signIn();
    const phone = {
      env,
      runtime,
      events,
      storage: env.storage,
      /** The phone's saved state through a vault of its own on the same storage. */
      vault: () => vaultOf(env.storage),
      snap: () => runtime.snapshot(),
      /** How many times the phone tried to open the relay socket, failed tries included (a reconnect storm shows here). */
      opened: () => env.opened,
      /** The type of every message the phone sent the relay so far. */
      sent: () => env.sent,
      /** Bytes over the phone's relay sockets so far, both ways. */
      bytes: () => ({ ...env.bytes }),
      ask: (method: string, params: Record<string, unknown> = {}) => runtime.request(method, params) as Promise<any>,
      eventsOf: (ev: string) => events.filter((e) => e.ev === ev),
      /** Scans the QR and waits until the pair is committed. */
      async pair(qr: string, name = 'Jo’s iPhone') {
        current = env;
        await runtime.pair(qr, name);
        return phone;
      },
      /** Brings the app back to the foreground (what the OS does when the user opens it). */
      foreground: (awayMs = 0) => env.foreground.forEach((fn) => fn(awayMs)),
      /** The user leaves the app, which goes on running for now. */
      background: () => env.background.forEach((fn) => fn()),
      /** The user leaves the app for `ms` and comes back: the OS suspended it, so none of its timers ran and its clock is that much further. */
      leaveFor(ms: number) {
        phone.background();
        env.slept += ms;
        phone.foreground(ms);
      },
      /** The phone loses the network: open sockets drop and new ones fail until it returns. */
      goOffline() {
        env.offline = true;
        for (const ws of env.sockets.splice(0)) ws.terminate();
      },
      comeBack() {
        env.offline = false;
      },
      /** The path dies without a close (a Wi-Fi switch, a NAT that forgot the socket): nothing gets through either way, and no side is told. */
      halfOpen() {
        for (const ws of env.sockets) env.silent.add(ws);
      },
      /** The OS reports the network the phone is on now: `net`, or the other one of Wi-Fi and cellular. */
      networkChanged(net: NetType = env.net === 'wifi' ? 'cellular' : 'wifi') {
        env.net = net;
        env.network.forEach((fn) => fn(net));
      },
      /** The path to the relay: `delay`, `bandwidth`, `stall`/`release`, `blackholeNew`, `clear` (phoneLinkFaults.ts). */
      link: linkHooks(env),
      /** The account service's relay-token call: `delayMs`, `failNext` and how many times it was `calls`ed. */
      mint: env.mint,
      /** The account service's refresh call, same shape. */
      refresh: env.refresh,
      /** The close code of each phone socket that closed so far (1012 is a relay deploy, 1006 a path that just ended). */
      closes: () => env.closes,
    };
    return phone;
  } finally {
    release();
  }
}

/** The fake Mac operations a chat scenario needs on top of remote-kit's: re-exported so tests need one import. */
export { fakeOps };
