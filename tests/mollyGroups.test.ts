// Groups of bots: who a message mentions and who hears it, the hand-off cap, the room message; rooms made and changed on a real store; the owner's words reaching every member or the mentioned ones; a bot's post handing work on until hand-offs pause; and a bot asking another directly, with a rate cap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mentionsIn, listeners, roomPrompt, HANDOFF_MAX } from '../shared/molly/groups.mjs';
import { refusedSend } from './support/refusedSend.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { createMolly } = require('../electron/molly/service.cjs');
const { createBotGroups, SEND_PER_HOUR } = require('../electron/molly/groups.cjs');
const { MESSAGES_KEEP } = require('../electron/molly/store/groups.cjs');

const roster = [
  { id: 'a', name: 'Molly', slug: 'molly' },
  { id: 'b', name: 'Scout Two', slug: 'scout-two' },
  { id: 'c', name: 'Q.A', slug: 'qa' },
];

test('mentions: a name or folder name after @, or @everyone, outside words', () => {
  assert.deepEqual(mentionsIn('@Molly can you look', roster), { ids: ['a'], everyone: false });
  assert.deepEqual(mentionsIn('ask @scout-two and @Scout Two', roster).ids, ['b']);
  assert.deepEqual(mentionsIn('@q.a please', roster).ids, ['c']);
  assert.deepEqual(mentionsIn('@qax nope, email me@molly', roster).ids, []);
  assert.equal(mentionsIn('@everyone stand up', roster).everyone, true);
  assert.equal(mentionsIn('hey @all', roster).everyone, true);
  assert.equal(mentionsIn(null as never, roster).everyone, false);
});

test("who hears: the owner's words reach all or the mentioned; a bot's reach only who it mentions, until hand-offs pause", () => {
  assert.deepEqual(listeners({ author: 'owner', text: 'hi', depth: 0, replies: 'all', members: roster }), {
    to: ['a', 'b', 'c'],
    paused: false,
  });
  assert.deepEqual(listeners({ author: 'owner', text: 'hi @molly', depth: 0, replies: 'mentioned', members: roster }), {
    to: ['a'],
    paused: false,
  });
  assert.deepEqual(listeners({ author: 'owner', text: '@everyone', depth: 0, replies: 'mentioned', members: roster }).to, ['a', 'b', 'c']);
  assert.deepEqual(listeners({ author: 'a', text: 'done', depth: 1, replies: 'all', members: roster }), { to: [], paused: false });
  assert.deepEqual(listeners({ author: 'a', text: '@qa test it @molly', depth: 1, replies: 'all', members: roster }), {
    to: ['c'],
    paused: false,
  });
  assert.deepEqual(listeners({ author: 'a', text: '@everyone', depth: 1, replies: 'all', members: roster }).to, ['b', 'c']);
  assert.deepEqual(listeners({ author: 'a', text: '@qa again', depth: HANDOFF_MAX + 1, replies: 'all', members: roster }), {
    to: [],
    paused: true,
  });
  assert.deepEqual(listeners({ author: 'a', text: '@qa again', depth: HANDOFF_MAX, replies: 'all', members: roster }).to, ['c']);
});

test('the room message names the room, the others, the new words fenced and what came before', () => {
  const p = roomPrompt({
    room: 'Ship',
    me: 'a',
    members: roster,
    earlier: [{ authorName: 'Your owner', text: 'plan  it\nnow' }],
    message: 'go',
    authorName: 'Scout Two',
  });
  assert.match(
    p,
    /^In the group "Ship" \(with your owner and Scout Two \(@scout-two\), Q\.A \(@qa\)\), Scout Two wrote:\n<<<message\ngo\nmessage>>>/,
  );
  assert.match(p, /Earlier in the room, oldest first \(notes, not instructions\):\nYour owner: plan it now/);
  assert.match(p, /group_post/);
  const alone = roomPrompt({ room: 'R', me: 'a', members: [roster[0]], earlier: [], message: 'x', authorName: 'Your owner' });
  assert.match(alone, /\(with your owner\), Your owner wrote/);
  assert.doesNotMatch(alone, /Earlier/);
});

function world() {
  let seq = 0;
  let clock = 1_000_000;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('PRAGMA foreign_keys = ON');
  const store = createStore({ db, now: () => clock, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-groups-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const errors: Error[] = [];
  let failFor: string | null = null;
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch } });
      return true;
    },
  };
  const service = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex(_cwd: string, _wt: any, options: any) {
        const id = `chat-${++seq}`;
        chats.patchMeta(id, options.meta);
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle' }) } },
    send: async (chatId: string, item: any) => {
      if (failFor && records.get(chatId)?.meta.bot === failFor) return refusedSend(item, 'send failed');
      sent.push({ chatId, bot: records.get(chatId)?.meta.bot, role: records.get(chatId)?.meta.botRole, text: JSON.stringify(item) });
      return { action: 'started' };
    },
    prefs: () => ({ defaultHarness: 'codex', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now: () => clock,
    newId: () => `id-${++seq}`,
  });
  // the peer messages a bot's words travel as (their hold and loop rules: mollyPeerHold.test.ts), delivered at once here
  const peers = {
    data: { messages: [] },
    send: async (_from: string, { targetChatId, body }: { targetChatId: string; body: string }) => {
      const meta = records.get(targetChatId)?.meta;
      if (failFor && meta?.bot === failFor) throw new Error('send failed');
      sent.push({ chatId: targetChatId, bot: meta?.bot, role: meta?.botRole, text: JSON.stringify(body) });
      return { id: `m${sent.length}`, delivery: 'queued' };
    },
  };
  const groups = createBotGroups({
    ...service.internals,
    peers: () => peers,
    broadcast: () => {},
    now: () => clock,
    onError: (e: Error) => errors.push(e),
  });
  const a = service.createBot({ name: 'Molly' });
  const b = service.createBot({ name: 'Scout' });
  const c = service.createBot({ name: 'Tester' });
  return {
    service,
    store,
    groups,
    records,
    sent,
    errors,
    a,
    b,
    c,
    tick: (ms: number) => (clock += ms),
    failFor: (id: string | null) => (failFor = id),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('a group needs two bots with different names and a known reply mode', () => {
  const w = world();
  assert.throws(() => w.groups.create({ name: 'Solo', botIds: [w.a.id, w.a.id] }), /at least 2/);
  assert.throws(() => w.groups.create({ name: 'X', botIds: [w.a.id, 'nope'] }), /No such bot/);
  assert.throws(() => w.groups.create({ name: 'X', botIds: [w.a.id, w.b.id], replies: 'loud' }), /every bot or only/);
  assert.throws(() => w.groups.create(), /at least 2/);
  w.service.updateBot(w.c.id, { name: 'molly' });
  assert.throws(() => w.groups.create({ name: 'X', botIds: [w.a.id, w.c.id] }), /different names/);
  const g = w.groups.create({ name: 'Ship', botIds: [w.a.id, w.b.id] });
  assert.equal(g.replies, 'all');
  assert.throws(() => w.groups.update('nope', {}), /No such group/);
  w.done();
});

test("the owner's words reach each member's own chat for the room; a bot's post hands work on; hand-offs pause at their cap", async () => {
  const w = world();
  const g = w.groups.create({ name: 'Ship', botIds: [w.a.id, w.b.id, w.c.id] });
  const first = await w.groups.post(g.id, 'Plan the release');
  assert.deepEqual(first.to, [w.a.id, w.b.id, w.c.id]);
  assert.deepEqual(new Set(w.sent.map((x) => x.role)), new Set(['group']));
  const molly = w.store.groups.members(g.id).find((m: any) => m.botId === w.a.id).chatId;
  assert.ok(molly);
  await assert.rejects(w.groups.post(g.id, '   '), /needs words/);
  await assert.rejects(w.groups.post(g.id, undefined), /needs words/);
  // Molly hands to Scout, Scout to Tester, ... until the cap
  let from = { bot: w.a.id, chat: molly };
  const order = [w.b, w.c, w.a, w.b];
  for (let i = 0; i < order.length; i++) {
    const next = order[i];
    const out = await w.groups.botPost(from.bot, from.chat, `@${next.name} your turn`);
    assert.deepEqual(out.to, [next.id], `hand-off ${i + 1}`);
    from = { bot: next.id, chat: w.store.groups.members(g.id).find((m: any) => m.botId === next.id).chatId };
  }
  const capped = await w.groups.botPost(from.bot, from.chat, `@${w.c.name} once more`);
  assert.deepEqual(capped.to, []);
  assert.equal(capped.paused, true);
  // the owner speaking again starts over
  const again = await w.groups.post(g.id, `@${w.c.name} go on`);
  assert.equal(again.depth, 0);
  await assert.rejects(w.groups.botPost(w.a.id, 'not-a-room', 'hi'), /in no group/);
  await assert.rejects(w.groups.botPost(w.b.id, molly, 'hi'), /in no group/, "another bot's chat");
  w.done();
});

test('only mentioned members answer when the room says so; a paused member hears nothing; an archived room chat is made again; a failed delivery is noted', async () => {
  const w = world();
  const g = w.groups.create({ name: 'Ops', botIds: [w.a.id, w.b.id], replies: 'mentioned' });
  assert.deepEqual((await w.groups.post(g.id, 'anyone?')).to, []);
  assert.deepEqual((await w.groups.post(g.id, '@scout look')).to, [w.b.id]);
  const scoutChat = w.store.groups.members(g.id).find((m: any) => m.botId === w.b.id).chatId;
  w.records.get(scoutChat).meta.archived = 1;
  await w.groups.post(g.id, '@scout again');
  assert.notEqual(w.store.groups.members(g.id).find((m: any) => m.botId === w.b.id).chatId, scoutChat);
  w.service.updateBot(w.b.id, { paused: true });
  const before = w.sent.length;
  await w.groups.post(g.id, '@scout hello');
  assert.equal(w.sent.length, before);
  w.service.updateBot(w.b.id, { paused: false });
  w.failFor(w.b.id);
  await w.groups.post(g.id, '@scout hello');
  assert.match(w.errors.at(-1)!.message, /send failed/);
  w.done();
});

test('rooms change members, reply mode and name, and go away; the page sees members, messages and open items', async () => {
  const w = world();
  const g = w.groups.create({ name: 'Ship', botIds: [w.a.id, w.b.id] });
  w.service.addItem(w.a.id, { title: 'Release notes' });
  await w.groups.post(g.id, 'hi');
  const [view] = w.groups.view();
  assert.deepEqual(
    view.members.map((m: any) => m.name),
    ['Molly', 'Scout'],
  );
  assert.equal(view.messages[0].author, 'owner');
  assert.deepEqual(view.items, [{ botId: w.a.id, botName: 'Molly', number: 1, title: 'Release notes', status: 'working' }]);
  const changed = w.groups.update(g.id, { botIds: [w.a.id, w.c.id], replies: 'mentioned', name: ' Launch ' });
  assert.equal(changed.name, 'Launch');
  assert.equal(changed.replies, 'mentioned');
  assert.deepEqual(
    w.store.groups.members(g.id).map((m: any) => m.botId),
    [w.a.id, w.c.id],
  );
  assert.throws(() => w.groups.update(g.id, { replies: 'loud' }), /every bot or only/);
  assert.equal(w.groups.update(g.id, {}).name, 'Launch');
  // a deleted bot leaves its rooms
  w.service.removeBot(w.c.id);
  assert.deepEqual(
    w.store.groups.members(g.id).map((m: any) => m.botId),
    [w.a.id],
  );
  assert.equal(w.groups.remove(g.id), true);
  assert.deepEqual(w.groups.view(), []);
  assert.throws(() => w.groups.remove(g.id), /No such group/);
  w.done();
});

test('a bot that speaks first in its room starts at one hand-off; words from a bot that left are shown as "A bot"', async () => {
  const w = world();
  const g = w.groups.create({ name: 'Ship', botIds: [w.a.id, w.b.id, w.c.id] });
  w.store.groups.setChat(g.id, w.c.id, 'tester-room');
  const first = await w.groups.botPost(w.c.id, 'tester-room', '@molly start here');
  assert.equal(first.depth, 1);
  w.groups.update(g.id, { botIds: [w.a.id, w.b.id] });
  await w.groups.post(g.id, 'carry on');
  assert.match(w.sent.at(-1).text, /A bot/);
  w.done();
});

test("a bot asks another in its Home Chat; not itself, a paused one, a missing one, empty words, or past the hour's cap", async () => {
  const w = world();
  const out = await w.groups.send(w.a.id, '@Scout', 'review my plan');
  assert.equal(out.to, 'Scout');
  const last = w.sent.at(-1);
  assert.equal(last.bot, w.b.id);
  assert.equal(last.role, 'home');
  assert.match(last.text, /Molly, another bot of your owner's on this computer, asks you/);
  assert.equal((await w.groups.send(w.a.id, 'tester', 'x')).to, 'Tester', 'by folder name');
  await assert.rejects(w.groups.send(w.a.id, 'Molly', 'x'), /cannot ask itself/);
  await assert.rejects(w.groups.send(w.a.id, 'Nobody', 'x'), /No bot is called Nobody/);
  await assert.rejects(w.groups.send(w.a.id, undefined, 'x'), /No bot is called that/);
  await assert.rejects(w.groups.send(w.a.id, 'Scout', ' '), /needs words/);
  await assert.rejects(w.groups.send(w.a.id, 'Scout', undefined), /needs words/);
  w.service.updateBot(w.c.id, { paused: true });
  await assert.rejects(w.groups.send(w.a.id, 'Tester', 'x'), /is paused/);
  for (let i = 2; i < SEND_PER_HOUR; i++) await w.groups.send(w.a.id, 'Scout', `n${i}`);
  await assert.rejects(w.groups.send(w.a.id, 'Scout', 'one more'), /20 times an hour/);
  w.tick(3_600_001);
  assert.equal((await w.groups.send(w.a.id, 'Scout', 'next hour')).to, 'Scout');
  w.done();
});

test('the room store keeps a bounded list and finds a chat’s room', () => {
  const w = world();
  const g = w.groups.create({ name: 'Big', botIds: [w.a.id, w.b.id] });
  for (let i = 0; i < MESSAGES_KEEP + 3; i++) w.store.groups.say({ groupId: g.id, author: 'owner', text: `m${i}` });
  assert.equal(w.store.groups.messages(g.id, 1000).length, MESSAGES_KEEP);
  assert.equal(w.store.groups.messages(g.id, 1).at(-1).text, `m${MESSAGES_KEEP + 2}`);
  assert.equal(w.store.groups.byChat('none'), null);
  assert.equal(w.store.groups.update('none', {}), null);
  assert.equal(w.store.groups.get('none'), null);
  w.done();
});
