// electron/app/fallbackMoves.cjs: the fallback order over main's services: the flag and switch, the logins and their billing, which steps may take a chat, and what windows ask of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fallbackFor, FLAG } = require('../electron/app/fallbackMoves.cjs');
const { attachLimitContinue } = require('../electron/app/limitContinue.cjs');
const { quotaOf } = require('../electron/session/orchestration/autoHarness.cjs');

const login = (account: string, more: object = {}) => ({
  account,
  status: 'ok',
  limited: false,
  active: false,
  billing: 'subscription',
  label: null,
  left: 50,
  units: 1,
  ...more,
});

function wire(o: { prefs?: any; kind?: string; instances?: Record<string, any[]>; meta?: any; usable?: string[]; quota?: any } = {}) {
  const world = {
    kind: o.kind ?? 'codex',
    prefs: o.prefs ?? { fallbackOn: true, fallbackChain: [{ harness: 'claude' }] },
    meta: o.meta ?? {},
    instances: o.instances ?? {
      codex: [login('main', { active: true }), login('work', { label: 'Work' })],
      claude: [login('default', { active: true })],
    },
    remote: false,
    momo: false,
  };
  const pinned: any[] = [];
  const own: any[] = [];
  const broadcast: any[] = [];
  const state: any = { turn: 'idle', activeTurn: null, queue: [], pendingSwitch: null };
  const controller: any = {
    ref: () => ({ kind: world.kind, id: 'thread-1' }),
    state: { get: () => state, patch: (_id: string, p: object) => Object.assign(state, p) },
    remote: { owns: () => world.remote },
  };
  const live: any = {
    controller,
    chats: {
      record: () => ({ meta: world.meta }),
      records: { get: () => ({ meta: world.momo ? { momo: 'main' } : world.meta }) },
      patchMeta: (_id: string, patch: object) => (Object.assign(world.meta, patch), true),
      get: (id: string) => ({ id }),
    },
    identity: { instances: (family: string) => world.instances[family] ?? [] },
    accounts: {
      pins: new Map(),
      state: { chatPins: {} as Record<string, string> },
      get: (id: string) => id,
      pinChat: (thread: string, id: string) => pinned.push([thread, id]),
    },
    claudeTurns: { own: new Map(), setOwn: (...a: any[]) => own.push(a) },
  };
  const orchestrator: any = {
    o: {
      controller,
      kinds: () => ['codex', 'claude', 'acp:kimi', 'acp:nope:x'],
      usable: async (k: string) => (o.usable ?? ['claude', 'acp:kimi']).includes(k),
      lacks: () => false,
      quota: (k: string) => (o.quota !== undefined ? o.quota : quotaOf(world.instances[k], k)),
      prefs: () => world.prefs,
    },
  };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-'));
  let flag = true;
  const made = fallbackFor({
    live,
    orchestrator,
    prefs: () => world.prefs,
    broadcastAll: (...a: any[]) => broadcast.push(a),
    userData,
    enabled: () => flag,
  });
  return { ...made, world, live, pinned, own, broadcast, state, orchestrator, userData, off: () => (flag = false) };
}

test('the order moves a chat only with the flag and the switch on, and never MoMo’s or a machine’s chat', () => {
  const t = wire();
  assert.equal(t.chain.active('c'), true);
  t.world.remote = true;
  assert.equal(t.chain.active('c'), false);
  t.world.remote = false;
  t.world.momo = true;
  assert.equal(t.chain.active('c'), false);
  t.world.momo = false;
  t.world.prefs = { fallbackChain: [{ harness: 'claude' }] };
  assert.equal(t.chain.active('c'), false);
  t.world.prefs = { fallbackOn: true, fallbackChain: [{ harness: 'claude' }] };
  t.off();
  assert.equal(t.chain.active('c'), false);
  assert.equal(FLAG, 'shared.fallback.chain');
});

test('the flag is on by default, and a server kill turns the order off', () => {
  const t = wire();
  t.world.prefs = { fallbackOn: true, fallbackChain: [{ harness: 'claude' }] };
  const make = (enabled?: () => boolean) =>
    fallbackFor({
      live: t.live,
      orchestrator: t.orchestrator,
      prefs: () => t.world.prefs,
      broadcastAll: () => undefined,
      userData: t.userData,
      ...(enabled ? { enabled } : {}),
    }).chain;
  assert.equal(make().active('c'), true);
  assert.equal(make(() => false).active('c'), false);
});

test('a chat’s login is its pin, else the active one; a basic harness has none', () => {
  const t = wire();
  assert.equal(t.chain.current('c').account, 'main');
  t.live.accounts.state.chatPins['thread-1'] = 'work';
  assert.equal(t.chain.current('c').account, 'work');
  t.live.accounts.pins.set('thread-1', { id: 'main' });
  assert.equal(t.chain.current('c').account, 'main');
  t.world.kind = 'claude';
  assert.equal(t.chain.current('c').account, 'default');
  t.world.meta.account = { id: 'other', pinned: true };
  assert.equal(t.chain.current('c').account, 'other');
  t.world.kind = 'acp:kimi';
  assert.equal(t.chain.current('c').account, null);
  t.world.kind = 'codex';
  t.live.accounts = null;
  t.world.instances = {};
  assert.equal(t.chain.current('c').account, null);
  t.live.identity = null;
  assert.equal(t.chain.o.activeAccount('codex'), null);
});

test('only a login the user or a move chose counts as the chat’s pin, and clearing it forgets the pool’s placement', () => {
  const t = wire();
  t.live.accounts.pins.set('thread-1', { id: 'work', sticky: false });
  assert.equal(t.chain.o.loginOf('c'), 'work', 'served where the pool placed it');
  assert.equal(t.chain.o.pinnedOf('c'), null);
  t.live.accounts.state.chatPins['thread-1'] = 'work';
  assert.equal(t.chain.o.pinnedOf('c'), 'work');
  delete t.live.accounts.state.chatPins['thread-1'];
  t.chain.o.pin('c', 'codex', null);
  assert.equal(t.live.accounts.pins.has('thread-1'), false);
  assert.equal(t.chain.o.loginOf('c'), 'main');
  t.world.kind = 'claude';
  t.world.meta.account = { id: 'served', pinned: false };
  assert.equal(t.chain.o.loginOf('c'), 'served');
  assert.equal(t.chain.o.pinnedOf('c'), null);
  t.world.meta.account = { id: 'mine', pinned: true };
  assert.equal(t.chain.o.pinnedOf('c'), 'mine');
});

test('pinning a step’s login uses the harness’s own account pool', () => {
  const t = wire();
  t.chain.o.pin('c', 'codex', 'work');
  assert.deepEqual(t.pinned, [['thread-1', 'work']]);
  t.world.kind = 'claude';
  t.chain.o.pin('c', 'claude', 'default');
  assert.equal(t.own.length, 1);
});

test('a login step needs a harness that routes by chat and a login in the chat’s billing lane', async () => {
  const t = wire();
  const step = { harness: 'codex', account: 'work' };
  const drivers: Record<string, any> = { codex: { perChat: false, poolPolicy: { autoSwitch: false } } };
  t.live.identity.driver = (family: string) => drivers[family];
  assert.equal(await t.chain.o.fit('c', step), null);
  assert.equal(t.chain.o.poolMoves('codex'), false);
  assert.equal(t.chain.o.poolMoves('claude'), true);
  drivers.codex.perChat = true;
  t.live.accounts.inChatLane = (_thread: string, login: string) => login !== 'work';
  assert.equal(await t.chain.o.fit('c', step), null);
  t.live.accounts.inChatLane = () => true;
  assert.deepEqual(await t.chain.o.fit('c', step), {});
  assert.deepEqual(await t.chain.o.fit('c', { harness: 'claude', account: 'default' }), { billing: 'subscription' });
});

test('putting a chat back on no login of its own clears its pin on each harness', () => {
  const t = wire();
  t.live.accounts.pins.set('thread-1', { id: 'work', sticky: true });
  t.live.accounts.state.chatPins['thread-1'] = 'work';
  t.chain.o.pin('c', 'codex', null);
  assert.deepEqual(t.pinned, [['thread-1', null]]);
  t.world.kind = 'claude';
  t.world.meta.account = { id: 'default', pinned: true };
  t.chain.o.pin('c', 'claude', null);
  assert.equal(t.world.meta.account, null);
  assert.equal(t.own.at(-1)[1].account, null);
  t.world.kind = 'acp:kimi';
  t.chain.o.pin('c', 'acp:kimi', null);
  assert.equal(t.chain.o.pinnedOf('c'), null);
});

test('a step must be able to run, have usage left and be billed as automatic switching allows', async () => {
  const t = wire({
    instances: {
      codex: [
        login('main', { active: true }),
        login('work'),
        login('out', { limited: true }),
        login('key', { billing: 'apiKey' }),
        login('broken', { status: 'expired' }),
      ],
      claude: [login('default', { active: true }), login('spare')],
    },
  });
  const fit = (harness: string, account: string | null = null) => t.chain.o.fit('c', { harness, account });
  assert.deepEqual(await fit('codex', 'work'), {});
  assert.equal(await fit('codex', 'out'), null);
  assert.equal(await fit('codex', 'broken'), null);
  assert.equal(await fit('codex', 'missing'), null);
  assert.equal(await fit('codex', 'key'), null);
  assert.equal(await fit('codex'), null, 'the same harness with no login named is the chat’s own');
  assert.deepEqual(await fit('claude'), { billing: 'subscription' });
  assert.deepEqual(await fit('claude', 'spare'), { billing: 'subscription' });
  assert.equal(await fit('acp:nope:x'), null);
  assert.equal(await fit('acp:goose'), null, 'not usable');
  t.world.prefs = { ...t.world.prefs, autoSwitchBilling: 'subscriptionThenPaid' };
  assert.deepEqual(await fit('codex', 'key'), {});
  t.world.instances.claude = [login('default', { active: true, billing: 'apiKey' })];
  assert.match((await fit('claude'))!.billing, /per use/);
  t.world.prefs = { ...t.world.prefs, autoSwitchBilling: 'subscription' };
  assert.equal(await fit('claude'), null, 'no pay-per-use step under subscriptions only');
  t.orchestrator.o.usable = async () => {
    throw new Error('probe failed');
  };
  assert.equal(await fit('claude'), null);
});

test('usage readings, reset times and names come from the registry', () => {
  const t = wire();
  assert.equal(t.chain.o.capacity('codex'), 0.5);
  assert.equal(wire({ quota: null }).chain.o.capacity('codex'), null);
  assert.equal(wire({ quota: { payPerUse: 'apiKey', limited: false, fraction: null } }).chain.o.capacity('codex'), null);
  assert.equal(wire({ quota: { payPerUse: null, limited: true, fraction: null } }).chain.o.capacity('codex'), 0);
  assert.equal(t.chain.o.resetAt('codex'), null);
  t.world.instances.codex = [login('main', { active: true, limited: true, limitedUntil: 42 })];
  assert.equal(t.chain.o.resetAt('codex'), 42);
  t.world.instances.codex = [login('main', { active: true }), login('work', { label: 'Work' })];
  assert.equal(t.chain.o.label({ harness: 'codex', account: 'work' }), 'Codex (Work)');
  assert.equal(t.chain.o.label({ harness: 'codex', account: 'main' }), 'Codex (main)');
  assert.equal(t.chain.o.label({ harness: 'codex', account: null }), 'Codex');
  assert.equal(t.chain.o.label({ harness: 'claude', account: 'default' }), 'Claude Code');
  t.chain.o.changed('c');
  assert.deepEqual(t.broadcast, [['chats:changed', { id: 'c', chat: { id: 'c' } }]]);
});

test('Settings is offered each harness that takes a chat over, and each login when it has several', () => {
  const t = wire();
  const options = t.options();
  assert.deepEqual(
    options.map((o: any) => o.label),
    ['Codex', 'Codex (main)', 'Codex (Work)', 'Claude Code', options.at(-1).label],
  );
  assert.equal(options.at(-1).harness, 'acp:kimi');
  assert.equal(
    options.some((o: any) => o.paused),
    false,
  );
  // a login the user paused says so in the list, and only that one
  const { accountMetaFor } = require('../electron/identity/accountMeta.cjs');
  accountMetaFor(t.userData).set('codex', 'work', { paused: true });
  assert.deepEqual(
    t.options().map((o: any) => [o.label, o.paused]),
    [
      ['Codex', undefined],
      ['Codex (main)', undefined],
      ['Codex (Work)', true],
      ['Claude Code', undefined],
      [options.at(-1).label, undefined],
    ],
  );
  // a step that names only the agent runs on the login in use, and is skipped when that one is paused
  accountMetaFor(t.userData).set('codex', 'main', { paused: true });
  assert.deepEqual(
    t.options().map((o: any) => o.paused),
    [true, true, true, undefined, undefined],
  );
});

test('with the flag off the windows’ calls do nothing', () => {
  const t = wire();
  assert.equal(t.switchBack('c'), false, 'on, with nothing moved');
  t.off();
  assert.deepEqual(t.options(), []);
  assert.equal(t.switchBack('c'), false);
});

test('a chat whose folder is gone is told apart from an agent that will not start', async () => {
  const t = wire();
  const folders: Record<string, string | null> = { here: os.tmpdir(), gone: path.join(os.tmpdir(), 'no-such-folder-6175'), none: null };
  const { chain } = fallbackFor({
    live: t.live,
    orchestrator: t.orchestrator,
    prefs: () => t.world.prefs,
    broadcastAll: () => undefined,
    userData: t.userData,
    projectOf: async (id: string) => folders[id],
  });
  assert.equal(await chain.o.folderGone('here'), false);
  assert.equal(await chain.o.folderGone('gone'), true);
  assert.equal(await chain.o.folderGone('none'), false);
  assert.equal(await t.chain.o.folderGone('gone'), false, 'with no way to read it');
});

test('windows ask for the choices and for Switch back, and only the app’s own windows', () => {
  const t = wire();
  const handlers = new Map<string, any>();
  const checked: unknown[] = [];
  const hooks: any = { onFinished: null };
  Object.assign(t.live.controller, hooks);
  attachLimitContinue({
    live: t.live,
    orchestrator: t.orchestrator,
    prefs: () => t.world.prefs,
    broadcastAll: () => undefined,
    fallback: {
      ipcMain: { handle: (k: string, fn: any) => handlers.set(k, fn) },
      appWindow: (e: unknown) => checked.push(e),
      userData: t.userData,
    },
  });
  // the flag is on by default: the options are the agents that take a chat over in place, and Switch back asks the order
  assert.ok(handlers.get('fallback:options')('window').length > 0);
  assert.equal(handlers.get('fallback:switchBack')('window', 'c'), false);
  assert.deepEqual(checked, ['window', 'window']);
});

test('a login the user paused is skipped by the order, by the key the chat records use for it', () => {
  const t = wire();
  const { accountMetaFor } = require('../electron/identity/accountMeta.cjs');
  const { metaKey } = require('../shared/accountMeta.mjs');
  assert.equal(t.chain.o.paused(metaKey('codex', 'work')), false);
  accountMetaFor(t.userData).set('codex', 'work', { paused: true });
  assert.equal(t.chain.o.paused(metaKey('codex', 'work')), true);
  assert.equal(t.chain.o.paused(metaKey('codex', 'main')), false);
});
