// The menu-bar item's Needs you, Running and usage rows: what is listed, what a click answers, stops and opens, and that it redraws and reads only when something changed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { NOW, account, approval, chat, find, flush, labels, status, t, win, world } from './support/menuStatusKit.ts';

const require = createRequire(import.meta.url);
const { createMenuStatus, SETTLE_MS, USAGE_MS } = require('../electron/app/menuStatus.cjs');
const { NEEDS_SHOWN } = require('../electron/app/menuStatusItems.cjs');

test('waiting chats come first, running ones under Running; idle, unreachable and MoMo chats are left out', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world({
    wait: chat({ title: 'Waits', turn: 'awaitingUser', approvals: [approval('git status')] }),
    ask: chat({ title: 'Asks', turn: 'idle', questions: [{}] }),
    login: chat({ title: 'Sign in', handoffs: [{}] }),
    // the turn that handed the tab over has ended, and the user is still wanted
    handed: chat({ title: 'Handed over', turn: 'idle', handoffs: [{}] }),
    run: chat({ title: 'Runs' }),
    idle: chat({ title: 'Idle', turn: 'idle' }),
    momo: chat({ title: 'MoMo', hidden: true }),
  });
  const { s } = status(w);
  const items = s.items();
  assert.deepEqual(labels(items), ['Needs you', 'Waits · git status', 'Asks', 'Sign in', 'Handed over', 'Running 1', '-']);
});

test('Allow answers the request as it was drawn; a stale or failed answer opens the chat', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C', turn: 'awaitingUser', approvals: [approval('git status')] }) });
  const { s, commands } = status(w);
  const sub = () => s.items()[1].submenu;
  const first = sub();
  first[2].click();
  await flush();
  first[3].click();
  await flush();
  const answers = w.calls.filter((c) => c[0] === 'answer').map((c) => c[1]);
  assert.deepEqual(
    answers.map((a) => [a.chatId, a.approvalId, a.choice]),
    [
      ['c', 'cperm-1', 'once'],
      ['c', 'cperm-1', 'deny'],
    ],
  );
  assert.equal(typeof answers[0].version, 'string');
  assert.deepEqual(commands, []);
  w.ops.answer = async () => false;
  first[2].click();
  await flush();
  w.ops.answer = async () => Promise.reject(new Error('offline'));
  const warned = mock.method(console, 'debug', () => undefined);
  first[2].click();
  await flush();
  warned.mock.restore();
  assert.deepEqual(commands, [
    ['open-chat', 'c'],
    ['open-chat', 'c'],
  ]);
});

test('a held request has no inline answer', (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C', turn: 'awaitingUser', approvals: [approval('rm -rf build')] }) });
  assert.equal(status(w).s.items()[1].submenu, undefined);
});

test('Stop stops the turn the row was drawn for, never a later one', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C' }) });
  const stop = () => status(w).s.items()[0].submenu[0].submenu[1];
  const first = stop();
  first.click();
  await flush();
  w.chats.c.activeTurn = { id: 't2' };
  first.click();
  w.chats.c.activeTurn = { id: 't1' };
  w.chats.c.turn = 'idle';
  first.click();
  await flush();
  assert.equal(w.calls.filter((c) => c[0] === 'stop').length, 1);
  w.chats.c.turn = 'running';
  w.ops.stop = async () => Promise.reject(new Error('gone'));
  const warned = mock.method(console, 'debug', () => undefined);
  stop().click();
  await flush();
  assert.equal(warned.mock.callCount(), 1);
  warned.mock.restore();
});

test('a new turn, request or chat behind the same words redraws the item', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'Same', activeTurn: { id: 'pending-1' } }) });
  const { s, redraws } = status(w);
  s.watch(true);
  await flush();
  clock.advance(SETTLE_MS);
  s.items();
  redraws.length = 0;
  const moved = (patch: object) => {
    w.state.publish({ chatId: 'c', rev: 1, patch });
    clock.advance(SETTLE_MS);
    s.items();
  };
  w.chats.c.activeTurn = { id: 'turn-1' };
  moved({ activeTurn: {} });
  assert.equal(redraws.length, 1);
  Object.assign(w.chats.c, { turn: 'awaitingUser', approvals: [approval('git status')] });
  moved({ approvals: [] });
  w.chats.c.approvals = [approval('git status', 'cperm-2')];
  moved({ approvals: [] });
  assert.equal(redraws.length, 3);
  s.close();
});

test('rows open the chat, the accounts and the app; a failure to open is only reported', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world(
    Object.fromEntries(Array.from({ length: NEEDS_SHOWN + 1 }, (_, i) => [`c${i}`, chat({ title: `C${i}`, questions: [{}] })])),
  );
  const { s, commands, opened } = status(w);
  s.watch(true);
  await flush();
  const items = s.items();
  items[1].click();
  find(items, '1 more…').click();
  find(items, /^Claude Code {3}62% left/).click();
  await flush();
  assert.deepEqual(commands, [
    ['open-chat', 'c0'],
    ['settings', 'harnesses'],
  ]);
  assert.deepEqual(opened, ['app']);
  s.close();
  const failing = status(w, { command: async () => Promise.reject(new Error('no window')) });
  failing.s.watch(true);
  await flush();
  const warned = mock.method(console, 'debug', () => undefined);
  const again = failing.s.items();
  again[1].click();
  find(again, /^Claude Code/).click();
  await flush();
  assert.equal(warned.mock.callCount(), 2);
  warned.mock.restore();
  failing.s.close();
});

test('a chat main holds no name for is named once it is read', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ a: chat(), b: chat(), c: chat(), d: chat() });
  w.live.codex = { chatName: (id: string) => (id === 'd' ? 'From Codex' : null) };
  const asked: string[] = [];
  const warned = mock.method(console, 'debug', () => undefined);
  const { s, redraws } = status(w, {
    readName: async (id: string) => {
      asked.push(id);
      if (id === 'b') return null;
      if (id === 'c') throw new Error('unreadable');
      return 'Read name';
    },
  });
  s.watch(true);
  const names = () =>
    s
      .items()
      .find((i: any) => /^Running/.test(i.label))
      .submenu.map((r: any) => r.label);
  assert.deepEqual(names(), ['Untitled chat', 'Untitled chat', 'Untitled chat', 'From Codex']);
  await flush();
  assert.deepEqual(names(), ['Read name', 'Untitled chat', 'Untitled chat', 'From Codex']);
  assert.deepEqual(asked, ['a', 'b', 'c']);
  assert.ok(redraws.length >= 1);
  warned.mock.restore();
  s.close();
});

test("a chat is named as the sidebar lists it, else by its sessions' name; a new one is asked about again soon, from one shared list", async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ a: chat(), b: chat() });
  let listed: any[] = [];
  let reads = 0;
  w.ops.recent = async () => (reads++, listed);
  w.live.chats.records.set('b', { meta: {}, segments: [{ kind: 'acp:kimi', nativeId: 'n' }] });
  w.live.acpHost = { titleOf: async () => ({ name: 'Session name' }) };
  const { s, redraws } = status(w, { readName: undefined });
  s.watch(true);
  const names = () =>
    s
      .items()
      .find((i: any) => /^Running/.test(i.label))
      .submenu.map((r: any) => r.label);
  names();
  await flush();
  assert.deepEqual(names(), ['Untitled chat', 'Session name']);
  assert.equal(reads, 1, 'one list serves every unnamed chat');
  // the agent titles the chat a few seconds in: nothing in the session says so
  listed = [{ id: 'a', title: 'Fix flaky login' }];
  redraws.length = 0;
  clock.advance(5_000);
  await flush();
  assert.equal(reads, 2);
  assert.ok(redraws.length >= 1, 'the title redraws the item by itself');
  assert.deepEqual(names(), ['Fix flaky login', 'Session name']);
  s.close();
});

test('a chat that stays unnamed is asked about less and less, and not at all once the item is gone', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ a: chat() });
  const asks: number[] = [];
  const { s } = status(w, { readName: async () => (asks.push(clock.now() - NOW), null) });
  s.watch(true);
  s.items();
  for (let i = 0; i < 700; i++) {
    clock.advance(1_000);
    await flush();
    s.items();
  }
  assert.deepEqual(asks.slice(0, 4), [0, 5_000, 20_000, 65_000]);
  assert.equal(asks.length, 6, 'then once in five minutes');
  s.close();
  assert.equal(clock.pending, 0);
});

test('only a change of turn or card redraws, once per burst, and only when a row changed', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C' }) });
  const { s, redraws } = status(w);
  s.watch(true);
  s.watch(true);
  await flush();
  s.items();
  clock.advance(SETTLE_MS);
  redraws.length = 0;
  const publish = (patch: object) => w.state.publish({ chatId: 'c', rev: 1, patch });
  publish({ progressAt: 1 });
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 0);
  // the app's own publisher still hears everything
  assert.equal(w.heard.length, 1);
  publish({ turn: 'running' });
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 0, 'the rows are as drawn');
  w.chats.c.turn = 'awaitingUser';
  publish({ turn: 'awaitingUser' });
  publish({ approvals: [] });
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 1);
  s.items();
  const reads = () => w.calls.filter((c) => c[0] === 'usage').length;
  const before = reads();
  w.chats.c.turn = 'idle';
  publish({ turn: 'idle' });
  await flush();
  assert.equal(reads(), before + 1, 'a finished turn asks for usage again');
  clock.advance(SETTLE_MS);
  s.items();
  redraws.length = 0;
  w.chats.c.handoffs = [{}];
  w.chats.c.turn = 'running';
  w.change();
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 1, 'a login sheet redraws without a session patch');
  s.items();
  s.usageChanged();
  await flush();
  clock.advance(USAGE_MS);
  await flush();
  assert.equal(reads(), before + 3);
  assert.deepEqual(w.calls.find((c) => c[0] === 'usage')[1], { background: true });
  s.sync();
  assert.equal(redraws.length, 1, 'another switch changing redraws nothing');
  publish({ turn: 'running' });
  s.watch(false);
  assert.equal(clock.pending, 0);
  publish({ turn: 'awaitingUser' });
  s.usageChanged();
  assert.equal(clock.pending, 0);
});

test('a failed usage read keeps the last answer and one read runs at a time', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({});
  const { s } = status(w);
  s.watch(true);
  await flush();
  assert.match(s.items()[0].label, /62% left/);
  let fail!: (e: Error) => void;
  let started = 0;
  w.ops.usage = () => (started++, new Promise((_r, reject) => (fail = reject)));
  s.usageChanged();
  s.usageChanged();
  assert.equal(started, 1);
  const warned = mock.method(console, 'debug', () => undefined);
  fail(new Error('An account changed.'));
  await flush();
  warned.mock.restore();
  assert.match(s.items()[0].label, /62% left/);
  clock.advance(USAGE_MS);
  s.close();
});

test('an agent without a name of its own here is listed by its label, and a turn not yet named can still be listed', async (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C', activeTurn: null }) });
  w.ops.usage = async () => ({ accounts: [account({ harness: 'acp', label: 'Gemini', windows: [win({ resetsAt: null })] })] });
  const { s } = status(w);
  s.watch(true);
  await flush();
  assert.deepEqual(labels(s.items()), ['Running 1', '-', 'Gemini   62% left', '-']);
  s.close();
});

test('before the sessions and the panel are up it says nothing, and picks both up when they are', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ c: chat({ title: 'C' }) });
  const { controller, chromePanel } = w.live;
  w.live.controller = undefined;
  w.live.chromePanel = undefined;
  const { s, redraws } = status(w);
  s.watch(true);
  assert.deepEqual(s.items(), []);
  s.usageChanged();
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 0);
  w.live.controller = controller;
  assert.deepEqual(s.items(), []);
  w.live.chromePanel = chromePanel;
  clock.advance(USAGE_MS);
  await flush();
  assert.ok(redraws.length >= 1);
  assert.equal(find(s.items(), 'Running 1') !== undefined, true);
  s.close();
});

test('a turn with no id offers no Stop, so a stale row can never stop a newer turn', (tc) => {
  useFakeClock(tc, NOW);
  for (const activeTurn of [null, { id: '' }]) {
    const w = world({ c: chat({ title: 'C', activeTurn }) });
    assert.deepEqual(labels(status(w).s.items()[0].submenu[0].submenu), ['Open Chat']);
  }
});

test('only this switch changing redraws on a switch change', (tc) => {
  useFakeClock(tc, NOW);
  let on = false;
  const { s, redraws } = status(world({}), { enabled: () => on });
  s.items();
  s.sync();
  assert.equal(redraws.length, 0);
  on = true;
  s.sync();
  assert.equal(redraws.length, 1);
  s.items();
  s.sync();
  assert.equal(redraws.length, 1);
});

test('rows that cannot be read are left out, and the item stays', (tc) => {
  useFakeClock(tc, NOW);
  const w = world({ c: chat() });
  w.state.all = () => assert.fail('unreadable');
  const warned = mock.method(console, 'debug', () => undefined);
  assert.deepEqual(status(w).s.items(), []);
  warned.mock.restore();
});

test('with its switch off it lists, watches and reads nothing', async (tc) => {
  const clock = useFakeClock(tc, NOW);
  const w = world({ c: chat() });
  let on = true;
  const { s, redraws } = status(w, { enabled: () => on });
  s.watch(true);
  await flush();
  s.items();
  redraws.length = 0;
  on = false;
  clock.advance(SETTLE_MS);
  assert.equal(redraws.length, 1, 'the rows are taken away');
  s.watch(true);
  assert.equal(clock.pending, 0);
  assert.deepEqual(s.items(), []);
  // the switch's own default is on (a server kill turns it off), and a chat's name is read from its sessions
  const shipped = createMenuStatus({
    live: w.live,
    redraw: () => {},
    command: async () => {},
    openApp: () => {},
    t,
    readName: async () => null,
  });
  assert.ok(shipped.items().length > 0);
  w.ops.recent = async () => [];
  const named = status(w, { readName: undefined });
  assert.equal(named.s.items()[0].submenu[0].label, 'Untitled chat');
  await flush();
});
