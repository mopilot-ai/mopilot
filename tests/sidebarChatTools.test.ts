// rename_chat, archive_chat, snooze_chat (electron/capabilities/tools/sidebarChatTools.cjs) and what holds a chat from
// being archived in the running app (sidebarChatWiring.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { registerSidebarTools } = require('../electron/capabilities/tools/sidebarTools.cjs');
const { sidebarChatDeps } = require('../electron/capabilities/tools/sidebarChatWiring.cjs');

const HOUR = 3_600_000;

function setup() {
  const records = new Map<string, any>([
    ['me', { meta: {} }],
    ['other', { meta: {} }],
    ['old', { meta: { archived: 5 } }],
    ['momo', { meta: { momo: 'main' } }],
  ]);
  const did: any[] = [];
  const asked: string[] = [];
  const state = new Map<string, any>();
  const w: any = {
    allow: true,
    onAsk: null,
    deleted: new Set(),
    waiting: false,
    goal: null,
    terminals: [],
    queued: [],
    snooze: { ok: true },
  };
  const live: any = {
    chats: {
      records,
      isDeleted: (id: string) => w.deleted.has(id),
      ensure: (id: string) => (records.has(id) || records.set(id, { meta: {} }), true),
    },
    peerRuntime: {
      takeIn: async (id: string) => id === 'listed' && records.set(id, { meta: {} }),
      titles: async () =>
        new Map([
          ['other', 'Fix login'],
          ['old', 'A very long title that goes on'],
        ]),
    },
    controller: { state: { has: (id: string) => state.has(id), get: (id: string) => state.get(id), goalStatus: () => w.goal } },
    attention: { waiting: () => w.waiting },
    orchestrator: {
      journal: {
        data: {
          get queue() {
            return w.queued;
          },
        },
      },
    },
    terminalChats: { list: () => w.terminals },
    sessionHost: {
      setTitle: async (id: string, title: string) => did.push(['title', id, title]),
      unarchive: async (id: string) => did.push(['unarchive', id]),
    },
    archiveChat: (id: string) => (did.push(['archive', id]), w.saves !== false),
    snooze: {
      snooze: (id: string, until: number) => (did.push(['snooze', id, until]), w.snooze),
      clear: (id: string) => (did.push(['wake', id]), w.snoozed !== false),
    },
  };
  const r = new Registry();
  registerSidebarTools(r, {
    owner: (ctx: any) => ctx.chatId,
    records: () => records,
    patchMeta: () => true,
    prefs: () => ({}),
    patchPrefs: () => true,
    projects: () => [],
    ask: async (_chat: string, summary: string) => {
      asked.push(summary);
      w.onAsk?.();
      return w.allow;
    },
    ...sidebarChatDeps(live),
  });
  const call = async (tool: string, args: any) => {
    const res = await r.invoke('me', 'me', tool, args);
    return res.ok ? JSON.parse(res.content[0].text) : { error: res.error };
  };
  return { call, did, asked, records, state, w };
}

test('rename_chat: this chat at once, another after a card that names both titles, the same title checks', async () => {
  const t = setup();
  assert.equal((await t.call('rename_chat', { session_id: 'self', title: '  Mine   now ' })).title, 'Mine now');
  assert.deepEqual(t.asked, []);
  await t.call('rename_chat', { session_id: 'other', title: 'Login bug' });
  await t.call('rename_chat', { session_id: 'listed', title: 'x' });
  assert.deepEqual(t.asked, ['rename "Fix login" to "Login bug"', 'rename "Untitled chat" to "x"']);
  assert.deepEqual(t.did, [
    ['title', 'me', 'Mine now'],
    ['title', 'other', 'Login bug'],
    ['title', 'listed', 'x'],
  ]);
  for (const title of [' ', 'a'.repeat(201), 'a\u200bb'])
    assert.equal((await t.call('rename_chat', { session_id: 'self', title })).error.code, 'invalid_title');
  for (const session_id of ['momo', 'nope'])
    assert.equal((await t.call('rename_chat', { session_id, title: 'x' })).error.code, 'not_found');
});

test('a chat denied, or deleted while its card waits, is left as it was', async () => {
  const t = setup();
  t.w.allow = false;
  assert.equal((await t.call('rename_chat', { session_id: 'other', title: 'x' })).error.code, 'denied');
  t.w.allow = true;
  t.w.onAsk = () => t.w.deleted.add('other');
  assert.equal((await t.call('archive_chat', { session_id: 'other', archived: true })).error.code, 'not_found');
  assert.deepEqual(t.did, []);
});

test('archive_chat: restores, archives, and refuses one that is held, before and after the card', async () => {
  const t = setup();
  assert.equal((await t.call('archive_chat', { session_id: 'self', archived: true })).error.code, 'chat_busy');
  assert.equal((await t.call('archive_chat', { session_id: 'old', archived: true })).changed, false);
  assert.equal((await t.call('archive_chat', { session_id: 'other', archived: false })).changed, false);
  assert.equal((await t.call('archive_chat', { session_id: 'self', archived: false })).changed, false);
  assert.equal((await t.call('archive_chat', { session_id: 'old', archived: false })).changed, true);
  assert.equal((await t.call('archive_chat', { session_id: 'other', archived: true })).changed, true);
  assert.deepEqual(t.asked, ['unarchive "A very long title…"', 'archive "Fix login"']);
  assert.deepEqual(t.did, [
    ['unarchive', 'old'],
    ['archive', 'other'],
  ]);
  const why = async () => (await t.call('archive_chat', { session_id: 'other', archived: true })).error?.message;
  const s = { turn: 'idle', queue: [] as any[], approvals: [] as any[], pendingSwitch: null as any };
  t.state.set('other', s);
  t.w.waiting = true;
  assert.match(await why(), /waiting on the user/);
  t.w.waiting = false;
  s.approvals = [1];
  assert.match(await why(), /waiting on the user/);
  s.approvals = [];
  s.turn = 'awaitingUser';
  assert.match(await why(), /waiting on the user/);
  s.turn = 'running';
  assert.match(await why(), /is working/);
  s.turn = 'idle';
  t.w.goal = 'active';
  assert.match(await why(), /is working/);
  t.w.goal = null;
  s.queue = [1];
  assert.match(await why(), /queued messages/);
  s.queue = [];
  t.w.queued = [{ chatId: 'other' }];
  assert.match(await why(), /queued messages/);
  t.w.queued = [];
  s.pendingSwitch = {};
  assert.match(await why(), /switch pending/);
  s.pendingSwitch = null;
  t.w.onAsk = () => (t.w.terminals = [{ chatId: 'other', process: 'running' }]);
  assert.match(await why(), /running a terminal/);
  t.w.onAsk = null;
  t.w.terminals = [];
  t.w.saves = false;
  assert.match(await why(), /Couldn't archive/);
});

test('snooze_chat: a time ahead or null, each refusal said in a sentence', async () => {
  const t = setup();
  const until = new Date(Date.now() + 48 * HOUR).toISOString();
  assert.equal((await t.call('snooze_chat', { session_id: 'other', until })).until, until);
  assert.match(t.asked[0], /^snooze "Fix login" until [A-Z][a-z]{2} \d+, \d+:\d\d [AP]M$/);
  assert.equal((await t.call('snooze_chat', { session_id: 'other', until: null })).said, 'Brought it back.');
  assert.equal(t.asked[1], 'wake "Fix login"');
  t.w.snoozed = false;
  assert.equal((await t.call('snooze_chat', { session_id: 'self', until: null })).said, 'It was not snoozed.');
  for (const bad of ['soon', '2001-01-01T00:00:00Z'])
    assert.match((await t.call('snooze_chat', { session_id: 'other', until: bad })).error.message, /time ahead/);
  for (const [reason, said] of [
    ['time', /time ahead/],
    ['gone', /gone or archived/],
    ['waiting', /waiting on the user/],
  ] as const) {
    t.w.snooze = { ok: false, reason };
    assert.match((await t.call('snooze_chat', { session_id: 'self', until })).error.message, said);
  }
});

test('before the app’s services are up: nothing holds a chat, no title, no chat taken in', async () => {
  const d = sidebarChatDeps({ chats: { records: new Map() } });
  assert.equal(d.chats.held('x'), null);
  assert.equal(d.chats.meta('x'), undefined);
  assert.equal(d.deleted('x'), false);
  assert.deepEqual(await d.titles(), new Map());
  assert.equal(await d.takeIn('x'), undefined);
  assert.equal(typeof d.chats.now(), 'number');
  const targets = require('../electron/capabilities/tools/sidebarChatTools.cjs').chatTargets({ records: () => new Map() });
  await assert.rejects(targets.resolve('me', 'x'), /No such chat/);
  assert.equal(await targets.name('x'), '"Untitled chat"');
  const failing = require('../electron/capabilities/tools/sidebarChatTools.cjs').chatTargets({
    records: () => new Map(),
    titles: async () => {
      throw new Error('list');
    },
  });
  assert.equal(await failing.name('x'), '"Untitled chat"');
});
