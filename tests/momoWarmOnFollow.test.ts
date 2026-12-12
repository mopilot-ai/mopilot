// A phone opening MoMo's main chat makes its brain ready (#6243, momo.warmOnFollow): session/warmOnOpen.cjs followedByPhone, remote/momoOps.cjs warm, remote/methods/momo.cjs momo.chat.follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWarmOnOpen } = require('../electron/session/warmOnOpen.cjs');
const { claudeWarmOnOpen } = require('../electron/harness/claude/warmOnOpen.cjs');
const { createMomoRemoteOps, tapIpc } = require('../electron/remote/momoOps.cjs');
const methods = require('../electron/remote/methods/momo.cjs');
const { initFlags } = require('../electron/platform/flags.cjs');
const { FLAG_DEFS } = await import('../shared/flagDefs.mjs');

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 2));
};
const flags = (on: boolean) =>
  initFlags({
    file: path.join(os.tmpdir(), 'momo-warm-follow-no-flags.json'),
    url: null,
    channel: () => 'stable',
    version: '0.0.0',
    override: { 'momo.warmOnFollow': on },
  });

function warmer(o: any = {}) {
  const warmed: string[] = [];
  const s = createWarmOnOpen({
    hooks: { claude: { warm: async (id: string) => void warmed.push(id) } },
    kindOf: () => 'claude',
    shown: () => false,
    enabled: o.enabled,
    staggerMs: 0,
  });
  return { s, warmed };
}

test('a chat a phone follows is warmed at once, with no window and no settling wait; not queued twice', async () => {
  const { s, warmed } = warmer();
  let follows = true;
  s.followedByPhone('main', () => follows);
  await flush();
  assert.deepEqual(warmed, ['main']);
  // a later follow asks again: the hook skips a CLI that is live
  s.followedByPhone('main', () => follows);
  await flush();
  assert.deepEqual(warmed, ['main', 'main']);
  // a follow while it already waits for its turn is not queued twice
  const busy = warmer();
  busy.s.followedByPhone('a', () => follows);
  busy.s.followedByPhone('b', () => follows);
  busy.s.followedByPhone('b', () => follows);
  await flush();
  assert.deepEqual(busy.warmed.filter((id) => id === 'b').length, 1);
});

test('a phone that stopped following, a disabled warm, no chat and a quit start nothing', async () => {
  const gone = warmer();
  gone.s.followedByPhone('main', () => false);
  await flush();
  assert.deepEqual(gone.warmed, []);
  const off = warmer({ enabled: () => false });
  off.s.followedByPhone('main', () => true);
  off.s.followedByPhone('', () => true);
  await flush();
  assert.deepEqual(off.warmed, []);
  const quit = warmer();
  quit.s.stop();
  quit.s.followedByPhone('main', () => true);
  await flush();
  assert.deepEqual(quit.warmed, []);
});

function ops(o: any = {}) {
  const calls: any[] = [];
  const state = { allowed: true, paused: false, main: 'main' };
  Object.assign(state, o);
  const remote = createMomoRemoteOps({
    tap: tapIpc({ handle: () => {}, removeHandler: () => {} }),
    mainChat: { ensureMainChat: async () => ({ chatId: state.main }), mainChatId: () => state.main },
    controller: { send: async () => ({}), stopChat: () => {}, state: { get: () => ({ approvals: [] }) } },
    broker: () => null,
    routines: () => null,
    runTask: async () => {},
    answerOf: () => null,
    brainChangeAllowed: () => false,
    allowed: () => state.allowed,
    momoPrefs: () => ({ paused: state.paused }),
    setPref: () => ({}),
    warm: (chatId: string, still: () => boolean) => (o.warmed ?? calls).push([chatId, still()]),
  });
  return { remote, calls, state };
}

test('only MoMo’s main chat is warmed, with the flag on, MoMo allowed and not paused', () => {
  flags(true);
  const w = ops();
  w.remote.warm('main', () => true);
  assert.deepEqual(w.calls, [['main', true]]);
  w.remote.warm('other', () => true);
  w.state.allowed = false;
  w.remote.warm('main', () => true);
  w.state.allowed = true;
  w.state.paused = true;
  w.remote.warm('main', () => true);
  assert.equal(w.calls.length, 1);
  flags(false);
  w.state.paused = false;
  w.remote.warm('main', () => true);
  assert.equal(w.calls.length, 1);
});

test('without a warm hook the operation does nothing', () => {
  flags(true);
  const bare = createMomoRemoteOps({
    tap: tapIpc({ handle: () => {}, removeHandler: () => {} }),
    mainChat: { ensureMainChat: async () => ({ chatId: 'main' }), mainChatId: () => 'main' },
    controller: { send: async () => ({}), stopChat: () => {}, state: { get: () => ({ approvals: [] }) } },
    broker: () => null,
    routines: () => null,
    runTask: async () => {},
    answerOf: () => null,
    brainChangeAllowed: () => false,
    allowed: () => true,
    momoPrefs: () => ({}),
    setPref: () => ({}),
  });
  assert.equal(
    bare.warm('main', () => true),
    undefined,
  );
});

test('a phone’s follow of the main chat asks to warm it, through MoMo’s own operations; a channel’s does not', async () => {
  flags(true);
  // the real operations MoMo's phone methods run (remote/momoOps.cjs); the service's own `ops` are another object and hold no warm
  const warmed: any[] = [];
  const real = ops({ warmed }).remote;
  real.chatFor = async () => 'channel-chat';
  const owner = {};
  const svc: any = {
    paired: () => false,
    ops: {},
    momo: () => real,
    cardUpdates: { follow: () => ({ owner, request: 1 }) },
    followers: () => [{}],
    snapshot: async () => ({ chatId: 'main' }),
  };
  const client: any = { follows: { owners: new Map([['main', owner]]), requests: new Map(), delete: () => {} } };
  await methods['momo.chat.follow'](svc, client, { items: 3 });
  assert.deepEqual(warmed, [['main', true]]);
  client.follows.owners.set('channel-chat', owner);
  await methods['momo.chat.follow'](svc, client, { items: 3, channelId: 'c1' });
  assert.equal(warmed.length, 1);
  // a phone that has left by the time the warm asks is not warmed for
  svc.followers = () => [];
  await methods['momo.chat.follow'](svc, client, { items: 3 });
  assert.deepEqual(warmed.at(-1), ['main', false]);
});

test('repeated follows (a phone reconnecting, foregrounding) start one warm process, never stacked; a running turn is left alone', async () => {
  const starts: string[] = [];
  const live = new Set<string>();
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const api = (o: { running?: boolean } = {}) => ({
    isLive: (key: string) => !!o.running || live.has(key),
    sessionCwd: async () => '/work',
    warm: async (key: string) => {
      starts.push(key);
      await gate;
      live.add(key);
      return true;
    },
  });
  const make = (o?: { running?: boolean }) =>
    createWarmOnOpen({
      hooks: {
        claude: {
          warm: (chatId: string, current: () => boolean) =>
            claudeWarmOnOpen({
              adapter: { sessions: new Map(), startingTurns: new Set(), live: new Map(), settings: () => ({ prefs: {} }) },
              api: api(o),
              ref: (id: string) => ({ key: `claude:${id}`, id }),
            }).warm(chatId, current),
        },
      },
      kindOf: () => 'claude',
      shown: () => false,
      staggerMs: 0,
    });
  const s = make();
  for (let i = 0; i < 5; i++) s.followedByPhone('main', () => true);
  await flush();
  assert.deepEqual(starts, ['claude:main'], 'five follows while it starts: one process');
  release();
  await flush();
  for (let i = 0; i < 3; i++) s.followedByPhone('main', () => true);
  await flush();
  assert.deepEqual(starts, ['claude:main'], 'follows after it is up add none');
  // a turn running: its CLI is live, so a follow starts nothing
  starts.length = 0;
  const running = make({ running: true });
  running.followedByPhone('main', () => true);
  await flush();
  assert.deepEqual(starts, []);
});

test('the flag ships off', () => {
  const def = FLAG_DEFS.find((f: any) => f.key === 'momo.warmOnFollow');
  assert.equal(def?.default, false);
  assert.equal(def?.mode, 'toggle');
});

test('in the app, the follow reaches the warm-on-open service main made', () => {
  flags(true);
  const wired = require('../electron/remote/momoOps.cjs').wireMomoRemote({
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    toWindows: () => {},
  });
  const followed: any[] = [];
  const live: any = {
    controller: { state: { get: () => ({ approvals: [] }) } },
    warmOnOpen: { followedByPhone: (chatId: string, still: () => boolean) => followed.push([chatId, still()]) },
  };
  const remote = wired.attach({
    live,
    mainChat: { mainChatId: () => 'main', ensureMainChat: async () => ({ chatId: 'main' }) },
    readState: () => ({ prefs: {} }),
    runAttended: async () => {},
    allowed: () => true,
    setPref: () => ({}),
  });
  remote.warm('main', () => true);
  assert.deepEqual(followed, [['main', true]]);
  // before main made the warm-on-open service, a follow still goes through
  live.warmOnOpen = undefined;
  remote.warm('main', () => true);
});
