// Rig for the phone runtime unit tests: mocks the platform, vault, account, pairing, session and relay client, and hands a test the handles to drive them (dials, closes, presence, frames, replies, foreground, network, timers).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { RelayRefused, refusalOf } from '../../../shared/remote/relayRefusal.mjs';
import { TEST_RELAY } from './testRelay.ts';
import { withRelay } from '../phoneAuthFake.ts';

export { TEST_RELAY };
export const ID = '00000000-0000-4000-8000-000000000000';
type Any = any;
type DialMode = 'open' | 'refuse' | 'fail' | 'hang';
const PAIRS = [
  { pairId: 'p_first', macId: 'mac1', relay: TEST_RELAY },
  { pairId: 'p_second', macId: 'mac2', relay: TEST_RELAY },
];
const settle = async (turns = 3) => {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
};

const fresh = () => ({
  // what the vault holds
  pairs: PAIRS.map((p) => ({ ...p })) as Any[],
  lastPair: null as string | null,
  lastPairFails: false,
  savedLastPairs: [] as Array<string | null>,
  openStorage: (async () => ({})) as () => Promise<Any>,
  // the account
  signedIn: true,
  /** Every id the phone makes differs (the default makes the same one each time, which `ID` names). */
  distinctIds: false,
  idCounter: 0,
  failAuthorize: false,
  authorizeGate: null as Promise<void> | null,
  failRefresh: false,
  refreshError: new Error('refresh failed') as Error,
  refreshes: 0,
  tokenExpiresIn: 900000,
  // pairing
  failPair: false,
  finishError: null as Error | null,
  usePairTransport: false,
  // the encrypted session
  sessions: new Map<string, Any>(),
  sessionsAtDial: [] as number[],
  failSend: false,
  sendGate: null as Promise<void> | null,
  flushGate: null as Promise<void> | null,
  autoAnswer: false as false | ((message: Any) => unknown),
  // the relay client
  relayOptions: null as Any,
  dial: 'open' as DialMode,
  script: [] as DialMode[],
  hello: { acks: true, pairs: [{ pair: 'p_first', joined: true, peerOnline: true }] } as Any,
  ping: 'answer' as 'answer' | 'lose' | 'fail',
  pendingDial: null as null | { resolve(value: Any): void; reject(error: Error): void },
  socketOpen: false,
  sockets: 0,
  pings: 0,
  authenticated: 0,
  authFails: null as Error | null,
  joined: [] as string[],
  removed: [] as string[],
  drops: [] as Array<{ code: number; reason: string }>,
  closes: 0,
  dialTokens: [] as string[],
  /** The push and Live Activity registrations the relay was asked for, in order. */
  registrations: [] as string[],
  // the platform
  foregroundHook: null as null | { listener: Any; laterMs: number; onNetwork: Any; onBackground: Any },
  netType: 'wifi' as string,
  runtimes: [] as Any[],
  // what a test puts in place of one method of a mock (read at every call), and the moment before a hello is answered
  vaultOver: {} as Any,
  authOver: {} as Any,
  sessionOver: {} as Any,
  relayOver: {} as Any,
  pairingOver: null as null | ((options: Any) => Any),
  onHello: null as null | (() => void),
  accountApi: {} as Record<string, (...args: Any[]) => Any>,
  authOptions: null as Any,
});
const S = fresh();
/** The earlier runtimes end in `reset`, and the vault write they make a moment later must not reach the next test's vault. */
let muted = false;

/** The mock itself, except for the methods a test has put in `over()`. */
const through = (base: Any, over: () => Any) => new Proxy(base, { get: (target, key) => (key in over() ? over()[key] : target[key]) });
const sessionOf = (pair: string) => {
  const session = S.sessions.get(pair);
  assert.ok(session, `no session for ${pair}`);
  return session;
};

mock.module('../../../mobile/src/platform/crypto.ts', {
  namedExports: {
    phonePrimitives: () => ({
      randomBytes: (length = 16) => {
        const bytes = new Uint8Array(length);
        if (S.distinctIds) new DataView(bytes.buffer).setUint32(0, ++S.idCounter);
        return bytes;
      },
      sha256: (bytes: Uint8Array) => createHash('sha256').update(bytes).digest(),
    }),
  },
});
mock.module('../../../mobile/src/platform/lifecycle.ts', {
  namedExports: {
    onForeground: (listener: Any, laterMs = 0, onNetwork?: Any, onBackground?: Any) => {
      const hook = { listener, laterMs, onNetwork, onBackground };
      S.foregroundHook = hook;
      onNetwork?.(S.netType);
      return () => {
        if (S.foregroundHook === hook) S.foregroundHook = null;
      };
    },
  },
});
mock.module('../../../mobile/src/platform/auth.ts', {
  namedExports: {
    authorize: async () => {
      if (S.authorizeGate) await S.authorizeGate;
      if (S.failAuthorize) throw new Error('authorization failed');
      return { user: { id: 'new-user' } };
    },
    refresh: async () => ({}),
    revoke: async (...args: Any[]) => (S.accountApi.revoke ?? (async () => true))(...args),
    deleteAccount: async (...args: Any[]) => (S.accountApi.deleteAccount ?? (async () => undefined))(...args),
    accountFeatures: async (...args: Any[]) => (S.accountApi.accountFeatures ?? (async () => []))(...args),
    momoEntitlement: async (...args: Any[]) => (S.accountApi.momoEntitlement ?? (async () => null))(...args),
  },
});
mock.module('../../../mobile/src/platform/vault.ts', { namedExports: { openVaultStorage: () => S.openStorage() } });
mock.module('../../../shared/remote/phoneVault.mjs', {
  namedExports: {
    createPhoneVault: () =>
      through(
        {
          pairs: async () => S.pairs,
          getPending: async () => null,
          claimCleanup: async () => null,
          getPair: async (id: string) => S.pairs.find((p) => p.pairId === id) ?? null,
          removePair: async (id: string) => {
            const at = S.pairs.findIndex((p) => p.pairId === id);
            if (at >= 0) S.pairs.splice(at, 1);
            return at >= 0;
          },
          getInstallId: async () => 'install',
          getLastPair: async () => {
            if (S.lastPairFails) throw new Error('vault unreadable');
            return S.lastPair;
          },
          setLastPair: async (id: string | null) => {
            if (muted) return;
            S.savedLastPairs.push(id);
            S.lastPair = id;
          },
        },
        () => S.vaultOver,
      ),
  },
});
mock.module('../../../shared/remote/phoneAuth.mjs', {
  namedExports: {
    createPhoneAuth: (options: Any) => {
      S.authOptions = options;
      return through(
        withRelay(
          through(
            {
              restore: async () => (S.signedIn ? { user: { id: 'user' } } : null),
              token: async (force: boolean) => {
                if (force) {
                  S.refreshes++;
                  if (S.failRefresh) throw S.refreshError;
                }
                return 'token';
              },
              expiresAt: () => Date.now() + S.tokenExpiresIn,
              signOut: async () => {},
              install: async () => {},
            },
            () => S.authOver,
          ),
        ),
        () => S.authOver,
      );
    },
  },
});
mock.module('../../../shared/remote/phonePairing.mjs', {
  namedExports: {
    createPhonePairing: (options: Any) => {
      let custom: Any = null;
      return through(
        {
          status: () => 'waiting',
          cancel: () => {},
          begin: async () => {
            if (S.failPair) throw new Error('pairing failed');
            if (S.usePairTransport) {
              await options.transport.join(TEST_RELAY, 'p_new', async () => undefined);
              await options.transport.send({});
            }
            return { safetyNumber: '123456' };
          },
          finish: async () => {
            if (S.finishError) throw S.finishError;
            return { pairId: 'p_new' };
          },
        },
        () => (S.pairingOver ? (custom ??= S.pairingOver(options)) : {}),
      );
    },
  },
});
mock.module('../../../shared/remote/phoneSession.mjs', {
  namedExports: {
    createPhoneSession: (options: Any) => {
      const session = {
        options,
        received: [] as Any[],
        sent: [] as Any[],
        flushes: 0,
        closed: false,
        close() {
          session.closed = true;
        },
        send: async (message: Any) => {
          session.sent.push(message);
          if (S.sendGate) await S.sendGate;
          if (S.failSend) throw new Error('send failed');
          if (S.autoAnswer && message.kind === 'request')
            options.onMessage({ kind: 'reply', inReplyTo: message.id, ok: true, result: S.autoAnswer(message) });
        },
        receive: async (frame: Any) => {
          session.received.push(frame);
        },
        flush: async () => {
          session.flushes++;
          if (S.flushGate) await S.flushGate;
        },
      };
      S.sessions.set(options.pairId, session);
      return through(session, () => S.sessionOver);
    },
  },
});

/** Ends the socket the way the relay client does when the relay (or the network) closes it. */
function closeFromRelay(code?: number) {
  const refusal = refusalOf(code);
  if (S.pendingDial) {
    const { reject } = S.pendingDial;
    S.pendingDial = null;
    reject(new Error('relay connection closed'));
  }
  S.socketOpen = false;
  S.relayOptions.onClose(refusal, code);
}
/** Ends what the client holds the way its own `release` does: a dial in progress fails, the socket goes, nothing is told to `onClose`. */
function release() {
  if (S.pendingDial) {
    const { reject } = S.pendingDial;
    S.pendingDial = null;
    reject(new Error('relay disconnected'));
  }
  S.socketOpen = false;
}
const ok = async () => ({ t: 'ok' });
mock.module('../../../shared/remote/phoneRelay.mjs', {
  namedExports: {
    createPhoneRelay: (options: Any) => {
      // the lane to the Hosts is a client of its own, with its own tests
      if (options.receipts === false)
        return { connected: () => false, close() {}, drop() {}, connect: async () => assert.fail('no Host lane here') };
      S.relayOptions = options;
      return through(
        {
          acker: { enabled: () => S.socketOpen && S.hello.acks === true },
          close() {
            S.closes++;
            release();
          },
          drop(code: number, reason: string) {
            S.drops.push({ code, reason });
            release();
          },
          connected: () => S.socketOpen,
          connect: (_url: string, token: string) => {
            release();
            S.sockets++;
            S.dialTokens.push(token);
            S.sessionsAtDial.push(S.sessions.size);
            const mode = S.script.shift() ?? S.dial;
            return new Promise((resolve, reject) => {
              const finish = {
                open: () => (S.onHello?.(), (S.socketOpen = true), resolve(S.hello)),
                refuse: () => reject(new RelayRefused('capacity')),
                fail: () => reject(new Error('relay connection failed')),
              };
              if (mode === 'hang') S.pendingDial = { resolve: finish.open, reject };
              else finish[mode]();
            });
          },
          authenticate: async (_token: string) => {
            S.authenticated++;
            if (S.authFails) throw S.authFails;
          },
          request: async (m: { t: string }) => {
            if (m.t === 'ping') {
              S.pings++;
              if (S.ping === 'lose') return new Promise(() => undefined);
              if (S.ping === 'fail') throw new Error('relay disconnected');
            }
            return { t: 'ok' };
          },
          join: async (pair: string) => {
            S.joined.push(pair);
            return {};
          },
          remove: async (pair: string) => {
            S.removed.push(pair);
            return {};
          },
          send: async () => {},
          room: async () => {},
          unacked: () => ({ frames: 0, bytes: 0 }),
          registerPush: async (platform: string, token: string) => (S.registrations.push(`register:${platform}:${token}`), ok()),
          unregisterPush: async () => (S.registrations.push('unregister'), ok()),
          registerActivity: async (token: string) => (S.registrations.push(`activity:${token}`), ok()),
          unregisterActivity: async () => (S.registrations.push('activity.unregister'), ok()),
        },
        () => S.relayOver,
      );
    },
  },
});
// by variable path, so the node typecheck stays free of React Native types
const runtimeModulePath = '../../../mobile/src/runtime.ts';
const { createMobileRuntime } = await import(runtimeModulePath);

const offs = new Map<Any, () => void>();

export const rig = {
  /** The live state the mocks read: a test sets its fields (`rig.state.failSend = true`) and reads what was recorded. */
  state: S,
  /** Puts everything back as it was at the start, and ends the runtimes an earlier test left running so they dial no more. */
  reset() {
    for (const runtime of S.runtimes) {
      try {
        runtime.disconnect();
      } catch {
        // a runtime that is already gone has nothing to end
      }
    }
    Object.assign(S, fresh());
    muted = true;
    queueMicrotask(() => {
      muted = false;
    });
  },
  /** A runtime on the test relay that listens to the lifecycle like a screen does; call `start()` yourself or use `ready`. */
  create(relayUrl: string = TEST_RELAY): Any {
    const runtime = createMobileRuntime(relayUrl);
    offs.set(
      runtime,
      runtime.subscribe(() => {}),
    );
    S.runtimes.push(runtime);
    return runtime;
  },
  /** Ends the listening `create` did for the runtime, so the last listener's leaving can be seen at the lifecycle. */
  unsubscribe(runtime: Any) {
    offs.get(runtime)?.();
  },
  /** A started runtime. */
  async ready(): Promise<Any> {
    const runtime = rig.create();
    await runtime.start();
    return runtime;
  },
  /** A started runtime connected to a computer, and the dial's microtasks run out. */
  async online(pair = 'p_first'): Promise<Any> {
    const runtime = await rig.ready();
    await runtime.connect(pair);
    return runtime;
  },
  settle,

  // the dial
  /** What the next dials do: `rig.dials('fail', 'open')` fails the next one and opens the one after; the mode in `state.dial` rules once the list is used up. */
  dials(...modes: DialMode[]) {
    S.script = modes;
  },
  /** The hello's pair list: `rig.listing({ p_first: 'online', p_second: 'gone' })`; a pair left out is not joined. */
  listing(presence: Record<string, 'online' | 'sleeping' | 'gone'>) {
    S.hello = {
      ...S.hello,
      pairs: Object.entries(presence).map(([pair, state]) => ({ pair, joined: true, peerOnline: state === 'online', presence: state })),
    };
  },
  /** Sets whether the hello says the computer `pair` is joined. */
  joined(pair: string, joined: boolean) {
    S.hello = { ...S.hello, pairs: S.hello.pairs.map((p: Any) => (p.pair === pair ? { ...p, joined } : p)) };
  },
  /** A hanging dial gets its hello (or its failure). */
  openDial() {
    const dial = S.pendingDial;
    assert.ok(dial, 'no dial is waiting');
    S.pendingDial = null;
    dial.resolve(undefined);
  },
  failDial(error = new Error('relay connection failed')) {
    const dial = S.pendingDial;
    assert.ok(dial, 'no dial is waiting');
    S.pendingDial = null;
    dial.reject(error);
  },
  /** The relay (or the network) closes the socket with this code; a refusal code is read as the relay client reads it. */
  close(code = 1006) {
    closeFromRelay(code);
  },
  /** The relay says something on the open socket: any message shows it alive. */
  heard() {
    S.relayOptions.onHeard();
  },
  frame(frame: Any) {
    S.relayOptions.onFrame(frame);
  },
  event(event: Any) {
    S.relayOptions.onEvent(event);
  },
  presence(pair: string, state: 'online' | 'sleeping' | 'gone', at?: number) {
    S.relayOptions.onEvent({ ev: 'machine.presence', pair, state, at });
  },

  // the computer's answers
  /** The requests this phone sent to a computer, in order. */
  sent(pair = 'p_first'): Any[] {
    return sessionOf(pair).sent.filter((m: Any) => m.kind === 'request');
  },
  session: sessionOf,
  /** The computer answers a request (the last one, or the given one) with a result. */
  answer(result: unknown, pair = 'p_first', request?: Any) {
    const target = request ?? rig.sent(pair).at(-1);
    assert.ok(target, 'no request to answer');
    sessionOf(pair).options.onMessage({ kind: 'reply', inReplyTo: target.id, ok: true, result });
  },
  /** The computer answers with an error. */
  error(message: string, pair = 'p_first', request?: Any) {
    const target = request ?? rig.sent(pair).at(-1);
    assert.ok(target, 'no request to answer');
    sessionOf(pair).options.onMessage({ kind: 'reply', inReplyTo: target.id, ok: false, error: { message } });
  },
  /** The computer sends an event. */
  push(message: Any, pair = 'p_first') {
    sessionOf(pair).options.onMessage(message);
  },

  // the platform
  /** The app comes to the front after being away `awayMs`. */
  foreground(awayMs = 0) {
    assert.ok(S.foregroundHook, 'nothing listens to the lifecycle');
    S.foregroundHook.listener(awayMs);
  },
  background() {
    assert.ok(S.foregroundHook, 'nothing listens to the lifecycle');
    S.foregroundHook.onBackground();
  },
  network(type: 'wifi' | 'cellular' | 'other' | 'none' | 'unknown') {
    assert.ok(S.foregroundHook, 'nothing listens to the lifecycle');
    S.netType = type;
    S.foregroundHook.onNetwork(type);
  },

  // time
  /** Takes the clocks of the link, the requests and the status into the test's hands; `advance(ms)` then runs them forward in small steps with the promises settled between. */
  timers(t: { mock: { timers: { enable(options: Any): void; tick(ms: number): void } } }) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
    return {
      async advance(ms: number, step = 100) {
        await settle(2);
        for (let left = ms; left > 0; left -= step) {
          t.mock.timers.tick(Math.min(step, left));
          await settle(2);
        }
      },
    };
  },
};
