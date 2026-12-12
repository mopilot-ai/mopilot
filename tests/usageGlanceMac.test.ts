// What the Mac answers the phone's usage ring (electron/remote/usageGlance.cjs): the plan of the login and model a chat's next message uses, nothing where that can't be told, and none of it while the flag is off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { readUsageGlance, applicableWindows, loginRow } = require('../electron/remote/usageGlance.cjs');
const readMethods = require('../electron/remote/methods/read.cjs');
const schemaPath = '../shared/remote/schema.mjs';
const { parseParams } = await import(schemaPath);

const w = (label: string, usedPercent = 10) => ({ label, usedPercent, resetsAt: null, at: 1, stale: false });
const row = (over: object = {}) => ({
  harness: 'claude',
  account: 'a',
  label: 'a@x.com',
  active: true,
  state: 'available',
  windows: [w('5h'), w('Weekly', 93), w('Weekly Fable only', 5), w('Weekly Sonnet', 99)],
  ...over,
});

function svc(menu: any, rows: any[], over: any = {}) {
  const asked: unknown[] = [];
  return {
    asked,
    ops: {
      harnesses: async () =>
        over.harnesses ?? [
          { id: 'claude', label: 'Claude Code' },
          { id: 'codex', label: 'Codex' },
        ],
      options: async (p: unknown) => (asked.push(p), menu),
      usage: async (p: unknown) => (asked.push(p), { accounts: rows }),
      newChatStart: over.newChatStart,
      basicUsageGlance: over.basicUsageGlance,
      usageMachineName: over.usageMachineName,
    },
    host: () => over.host ?? null,
  };
}
const menu = (over: object = {}) => ({ harnessId: 'claude', harness: 'Claude Code', model: 'claude-fable-5', ...over });
const labels = async (s: any, p: object = { chatId: 'c' }) =>
  (await readUsageGlance(s, p)).glance?.windows.map((x: any) => x.label) ?? null;

test('the dev host offers the header usage ring and answers with fake plan data', async () => {
  const { createFakeApp } = await import('../scripts/mobile-dev-host/fakeApp.mjs');
  const { ops } = createFakeApp({ repo: '/repo', now: () => 5_000_000 });
  assert.equal(ops.usageGlanceOn(), true);
  const reading = await readUsageGlance({ ops, host: () => null }, { chatId: 'dev-seed-readme' });
  assert.equal(reading.glance?.harness, 'claude');
  assert.ok(reading.glance?.windows.length);
});

test("a chat's glance is its login's windows, without those that meter another model", async () => {
  const s = svc(menu(), [row()]);
  assert.deepEqual(await readUsageGlance(s, { chatId: 'c' }), {
    glance: {
      harness: 'claude',
      label: 'Claude Code',
      account: 'a@x.com',
      computer: null,
      windows: [w('5h'), w('Weekly', 93), w('Weekly Fable only', 5)],
    },
  });
  assert.deepEqual(s.asked, [
    { chatId: 'c', plan: true },
    { refresh: false, background: true },
  ]);
  assert.deepEqual(await labels(svc(menu({ model: null }), [row()])), ['5h', 'Weekly']);
  // an agent the menu has no name for is named by its id
  assert.equal((await readUsageGlance(svc(menu({ harness: null }), [row()]), { chatId: 'c' })).glance.label, 'claude');
  assert.deepEqual(applicableWindows('codex', 'gpt', [w('Weekly Sonnet')]), [w('Weekly Sonnet')]);
  assert.equal(await labels(svc(menu(), [row({ windows: [w('Weekly Sonnet')] })])), null);
  const unread = svc(menu(), []);
  assert.equal(await labels({ ...unread, ops: { ...unread.ops, usage: async () => null } }), null);
});

test('a new chat is the remembered agent while it can take one, else the first that can; the list is read again after ten minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let listed = 0;
  let list = [{ id: 'claude', unavailable: true }, { id: 'codex' }, { id: 'acp:gemini' }] as { id: string; unavailable?: boolean }[];
  const s = svc(menu(), [row()]);
  s.ops.harnesses = async () => (listed++, list);
  const asked = async (p: object) => {
    await readUsageGlance(s, p);
    return (s.asked.splice(0)[0] as any).harness;
  };
  assert.equal(await asked({ harness: 'acp:gemini' }), 'acp:gemini');
  assert.equal(await asked({ harness: 'claude' }), 'codex');
  assert.equal(await asked({ harness: 'gone' }), 'codex');
  list = [{ id: 'claude' }];
  assert.deepEqual([await asked({}), listed], ['codex', 1]);
  t.mock.timers.tick(10 * 60_000);
  assert.deepEqual([await asked({}), listed], ['claude', 2]);
  // an empty list is asked for again at the next read
  const none = svc(menu(), [], { harnesses: [] });
  let reads = 0;
  none.ops.harnesses = async () => (reads++, []);
  assert.deepEqual(await readUsageGlance(none, {}), { glance: null });
  assert.deepEqual(await readUsageGlance(none, { harness: 'claude' }), { glance: null });
  assert.equal(reads, 2);
});

test("the home ring follows the Mac's new-chat prefs even while its list of offered agents is cached", async () => {
  const start = { saved: 'codex', last: 'codex', followLast: false, machines: {} };
  const s = svc(menu(), [row()], { newChatStart: () => start });
  let listed = 0;
  s.ops.harnesses = async () => (listed++, [{ id: 'claude' }, { id: 'codex' }]);
  const asked = async (p: object) => {
    await readUsageGlance(s, p);
    return (s.asked.splice(0)[0] as any).harness;
  };
  assert.equal(await asked({ harness: 'claude' }), 'codex');
  start.followLast = true;
  assert.equal(await asked({ harness: 'claude' }), 'claude');
  assert.equal(await asked({}), 'codex');
  assert.equal(listed, 1);
});

test('a new chat’s remembered model picks its windows while the agent lists it', async () => {
  const s = svc(menu({ models: [{ id: 'claude-sonnet-5' }] }), [row()]);
  assert.deepEqual(await labels(s, { harness: 'claude', model: 'claude-sonnet-5' }), ['5h', 'Weekly', 'Weekly Sonnet']);
  assert.deepEqual(await labels(s, { harness: 'claude', model: 'claude-gone' }), ['5h', 'Weekly', 'Weekly Fable only']);
  // another agent's remembered model, and a chat, take the menu's
  assert.deepEqual(await labels(s, { harness: 'gone', model: 'claude-sonnet-5' }), ['5h', 'Weekly', 'Weekly Fable only']);
  assert.deepEqual(await labels(s, { chatId: 'c', model: 'claude-sonnet-5' }), ['5h', 'Weekly', 'Weekly Fable only']);
});

test('of several logins it is the pinned one, else the one serving, else the active one; a login it cannot tell is nobody’s', () => {
  const a = row();
  const b = row({ account: 'b', label: 'b@x.com', active: false });
  const of = (own: any) => loginRow([a, b], own)?.account ?? null;
  assert.equal(of({ pinned: true, id: 'b', serving: 'a@x.com' }), 'b');
  assert.equal(of({ pinned: true, id: 'gone' }), null);
  assert.equal(of({ serving: 'b@x.com' }), 'b');
  assert.equal(of({ serving: 'else@x.com' }), null);
  assert.equal(of(undefined), 'a');
  assert.equal(of({ unknown: true }), null);
  assert.equal(loginRow([b], { unknown: true }), b);
  assert.equal(loginRow([a, { ...b, label: 'a@x.com' }], { serving: 'a@x.com' }), null);
  assert.equal(loginRow([b], { serving: 'else@x.com' }), null);
  assert.equal(loginRow([{ ...a, active: false }, b], undefined), null);
});

test('the Mac owns ACP readings, and partial plans or unavailable readings say nothing', async () => {
  const of = (id: string, reading: object | null) => {
    const computer = svc(menu({ harnessId: `acp:${id}`, harness: id }), []);
    computer.ops.basicUsageGlance = (asked: string) => {
      assert.equal(asked, id);
      return reading;
    };
    return labels(computer);
  };
  const reading = { fetchState: 'success', at: 15, windows: [w('Daily')] };
  assert.deepEqual(await of('kimi', reading), ['Daily']);
  const unnamed = svc(menu({ harnessId: 'acp:kimi', harness: null }), [], { basicUsageGlance: () => reading });
  assert.equal((await readUsageGlance(unnamed, { chatId: 'c' })).glance.account, 'kimi');
  for (const id of ['opencode', 'antigravity', 'gemini']) assert.equal(await of(id, reading), null);
  for (const absent of [null, { ...reading, windows: [] }, { ...reading, fetchState: 'error' }])
    assert.equal(await of('kimi', absent), null);
  assert.equal(await labels(svc({}, [row()])), null);
});

test('the Host ring uses only its unambiguous owned login and never promotes its cached figures to fresh', async () => {
  const m = menu({ machine: { id: 'ssh:box', name: 'box' } });
  const login = { label: 'box login', id: 'h', billing: 'subscription', state: 'ok', usage: [w('5h')] };
  const own = { id: 'claude', using: 'own', logins: [login] };
  const host = (agent: object, status = 'online') => ({ allowed: () => true, rows: () => [{ id: 'ssh:box', status, agents: [agent] }] });
  const read = await readUsageGlance(svc(m, [], { host: host(own) }), { chatId: 'c' });
  assert.deepEqual([read.glance.computer, read.glance.account, read.glance.windows[0].stale], ['box', 'box login', true]);
  for (const agent of [
    { id: 'claude' },
    { ...own, using: 'key' },
    { ...own, lent: true },
    { ...own, lendable: true },
    { ...own, sources: { key: true } },
    { ...own, sources: { org: true } },
    { ...own, id: 'codex' },
    { ...own, logins: [] },
    { ...own, logins: [login, { ...login, id: 'other' }] },
    { ...own, logins: [{ ...login, billing: 'apiKey' }] },
    { ...own, logins: [{ ...login, state: 'expired' }] },
    { ...own, logins: [{ ...login, usage: [] }] },
  ])
    assert.equal(await labels(svc(m, [], { host: host(agent) })), null);
  assert.equal(await labels(svc(m, [], { host: host(own, 'offline') })), null);
  assert.equal(await labels(svc({ ...m, switching: true }, [], { host: host(own) })), null);
  const hidden = svc(menu(), [row()]);
  hidden.ops.usageMachineName = () => '';
  assert.equal(await labels(hidden), null);
});

test('usage.glance is offered to phones only and only when enabled', () => {
  const { RemoteService } = require('../electron/remote/service.cjs');
  const { PHONE_ONLY } = require('../electron/remote/audience.cjs');
  const offer = (on: boolean) =>
    RemoteService.prototype.offered.call(
      {
        ops: { usageGlanceOn: () => on },
        homeOffered: () => false,
        bots: () => null,
      },
      'usage.glance',
    );
  assert.equal(PHONE_ONLY.has('usage.glance'), true);
  assert.equal(offer(false), false);
  assert.equal(offer(true), true);
});

test('the request names a chat, an agent or neither, and the method answers from the reader', async () => {
  assert.deepEqual(parseParams('usage.glance', {}), {});
  assert.deepEqual(parseParams('usage.glance', { harness: 'codex' }), { harness: 'codex' });
  assert.deepEqual(parseParams('usage.glance', { chatId: 'claude:abc' }), { chatId: 'claude:abc' });
  assert.deepEqual(parseParams('usage.glance', { harness: 'claude', model: 'claude-sonnet-5' }), {
    harness: 'claude',
    model: 'claude-sonnet-5',
  });
  assert.throws(() => parseParams('usage.glance', { harness: 'nope nope' }));
  assert.deepEqual(await readMethods['usage.glance'](svc({}, []), {}, { chatId: 'c' }), { glance: null });
});

// the panel's own menu, asked whose plan the next message spends: Codex is not asked for its models, and a waiting switch names the login picked with it
test('the plan question leaves Codex’s model list alone and names a waiting switch’s login', async () => {
  const { createPanelOptions } = require('../electron/app/chromePanelOptions.cjs');
  let pending: object | null = null;
  let listed = 0;
  const menus = createPanelOptions({
    live: {
      codex: { modelList: async () => (listed++, { data: [] }) },
      chats: { records: new Map() },
      controller: { state: { get: () => ({ pendingSwitch: pending }) }, ref: () => null },
    },
    claude: {},
    prefs: () => ({}),
    kindOf: () => 'codex',
    labelOf: () => 'Codex',
    usable: async () => true,
  });
  const read = await menus.options({ harness: 'codex', plan: true });
  assert.deepEqual([read.harnessId, read.model, read.account, listed], ['codex', null, undefined, 0]);
  pending = { harness: 'codex', account: 'b', model: '' };
  const moving = await menus.options({ chatId: 'c', plan: true });
  assert.deepEqual([moving.account, moving.switching, listed], [{ id: 'b', pinned: true, serving: null }, true, 0]);
  pending = { harness: 'codex', model: '', automaticAccount: true };
  assert.equal((await menus.options({ chatId: 'c', plan: true })).account, undefined);
  pending = { harness: 'codex', model: '', account: null };
  assert.equal((await menus.options({ chatId: 'c', plan: true })).account.unknown, true);
  assert.equal((await menus.options({ chatId: 'c' })).account, undefined);
});

test('a machine row says when this Mac holds a key or lease it would send, signed in there or not', async () => {
  const path = '../shared/host/agentReadiness.mjs';
  const { agentsOf } = await import(path);
  const [keyed, plain, checking] = agentsOf(
    [
      { id: 'claude', detected: true, signedIn: true, keyed: true },
      { id: 'codex', detected: true, signedIn: true },
      { id: 'opencode', detected: true, signedIn: false, checking: true },
    ],
    'box',
  );
  assert.deepEqual([keyed.lendable, keyed.lent, plain.lendable], [true, undefined, undefined]);
  assert.deepEqual([keyed.checking, checking.lendable, checking.state, checking.checking], [undefined, undefined, 'signin', true]);
});
