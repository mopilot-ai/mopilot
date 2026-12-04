// Requests from outside through the intake, on a real store: a source is read only while a bot listens and resumes where it stopped; an allowed request starts (or continues) its thread's conversation at Ask at most; observe mode only records; someone not listed is held for the owner to allow or ignore; a bot answers in the thread with bot_reply, signed as a bot's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { createMolly } = require('../electron/molly/service.cjs');
const { createAskIntake, REPLY_MAX } = require('../electron/molly/asks/intake.cjs');
const { ASKS_KEEP } = require('../electron/molly/store/asks.cjs');

const event = (patch: any = {}) => ({
  externalId: 'c1',
  threadKey: 'https://github.com/a/b/issues/1',
  threadUrl: 'https://github.com/a/b/issues/1',
  actor: 'alice',
  isBot: false,
  isOwner: false,
  text: '/molly please fix the login bug',
  replyTo: { comments: 'repos/a/b/issues/1/comments' },
  ...patch,
});

function world({ confined = true } = {}) {
  let seq = 0;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1000, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-asks-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const opened: any[] = [];
  const errors: Error[] = [];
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
        opened.push(options);
        chats.patchMeta(id, options.meta);
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle' }) } },
    send: async (chatId: string, item: any) => (sent.push({ chatId, item }), { action: 'started' }),
    prefs: () => ({ defaultHarness: 'codex', permission: 'full-access' }),
    broadcast: () => {},
    fsOps: fs,
    // the fixture's chats stand in for a harness that keeps request chats apart
    confinesRequests: () => confined,
    now: () => 1000,
    newId: () => `id-${++seq}`,
  });
  const reads: any[] = [];
  const replies: any[] = [];
  let events: any[] = [event()];
  let fail: Error | null = null;
  const source = {
    async read(cursor: any) {
      reads.push(cursor);
      if (fail) throw fail;
      return { events, cursor: { since: `t${reads.length}` } };
    },
    async reply(ask: any, text: string) {
      replies.push({ ask, text });
      return { url: 'https://github.com/a/b/issues/1#c9' };
    },
  };
  const intake = createAskIntake({
    ...service.internals,
    enabled: () => true,
    setSettings: (botId: string, patch: any) => service.setSettings(botId, patch),
    broadcast: () => {},
    onError: (e: Error) => errors.push(e),
    sources: { github: source },
  });
  const bot = service.createBot({ name: 'Molly' });
  return {
    service,
    store,
    intake,
    bot,
    sent,
    opened,
    reads,
    replies,
    errors,
    records,
    setEvents: (e: any[]) => (events = e),
    failWith: (e: Error | null) => (fail = e),
    mode: (mode: string, extra: any = {}) => service.setSettings(bot.id, { asks: { mode, ...extra } }),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('nothing is read while no bot listens; a source resumes where it stopped and its errors are kept', async () => {
  const w = world();
  await w.intake.poll();
  assert.equal(w.reads.length, 0);
  w.mode('observe');
  await w.intake.poll();
  await w.intake.poll();
  assert.deepEqual(w.reads, [null, { since: 't1' }]);
  assert.deepEqual(w.intake.sourceErrors(), { github: null });
  w.failWith(new Error('gh: not signed in'));
  await w.intake.poll();
  assert.deepEqual(w.intake.sourceErrors(), { github: 'gh: not signed in' });
  assert.deepEqual(w.reads.at(-1), { since: 't2' }, 'a failed read keeps the cursor');
  // a paused bot does not listen
  w.service.updateBot(w.bot.id, { paused: true });
  const n = w.reads.length;
  await w.intake.poll();
  assert.equal(w.reads.length, n);
  w.done();
});

test('observe mode records what it would answer, once per message', async () => {
  const w = world();
  w.mode('observe', { github: ['alice'] });
  await w.intake.poll();
  await w.intake.poll();
  const asks = w.intake.list(w.bot.id);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].status, 'observed');
  assert.equal(asks[0].text, 'please fix the login bug');
  assert.equal(w.sent.length, 0);
  w.done();
});

test('a bot on a harness that cannot keep a request chat apart answers none: the request waits, and Allow says why', async () => {
  const w = world({ confined: false });
  w.mode('on', { github: ['alice'] });
  await w.intake.poll();
  const [ask] = w.intake.list(w.bot.id);
  assert.equal(ask.status, 'held');
  assert.equal(ask.chatId, null);
  assert.deepEqual(w.opened, []);
  assert.deepEqual(w.sent, []);
  await assert.rejects(w.intake.allow(w.bot.id, ask.id), (e: any) => e.code === 'cannot_confine');
  assert.deepEqual(w.opened, []);
});

test('an allowed request opens its thread’s conversation at Ask at most, and the next one in that thread continues it', async () => {
  const w = world();
  w.mode('on', { github: ['alice'] });
  await w.intake.poll();
  const first = w.intake.list(w.bot.id)[0];
  assert.equal(first.status, 'accepted');
  assert.equal(w.opened.at(-1).meta.botRole, 'ask');
  assert.equal(w.opened.at(-1).permission, 'default', 'a full-access bot still starts a request at Ask');
  assert.equal(w.sent.at(-1).chatId, first.chatId);
  assert.match(JSON.stringify(w.sent.at(-1).item), /alice, whom your owner allowed to ask you, asked you on GitHub/);
  w.setEvents([event({ externalId: 'c2', text: '/molly and the signup bug' })]);
  await w.intake.poll();
  const second = w.intake.list(w.bot.id)[0];
  assert.equal(second.chatId, first.chatId);
  assert.equal(w.opened.length, 1);
  // a conversation that was archived is replaced by a new one
  w.records.get(first.chatId).meta.archived = 1;
  w.setEvents([event({ externalId: 'c3' })]);
  await w.intake.poll();
  assert.notEqual(w.intake.list(w.bot.id)[0].chatId, first.chatId);
  w.done();
});

test('the owner may always ask; a bot never does; a message for no bot is skipped', async () => {
  const w = world();
  w.mode('on');
  w.setEvents([
    event({ externalId: 'o1', actor: 'me', isOwner: true }),
    event({ externalId: 'b1', actor: 'ci[bot]', isBot: true }),
    event({ externalId: 'n1', text: 'thanks!' }),
  ]);
  await w.intake.poll();
  const asks = w.intake.list(w.bot.id);
  assert.deepEqual(
    asks.map((a: any) => [a.externalId, a.status]),
    [['o1', 'accepted']],
  );
  assert.match(JSON.stringify(w.sent.at(-1).item), /Your owner asked you on GitHub/);
  w.done();
});

test('someone not listed is held; Allow adds them and answers, or only records in observe mode; Ignore refuses', async () => {
  const w = world();
  w.mode('on');
  w.setEvents([
    event({ externalId: 'h1', actor: 'Mallory' }),
    event({ externalId: 'h2', actor: 'eve' }),
    event({ externalId: 'h3', actor: 'zed' }),
  ]);
  await w.intake.poll();
  const held = Object.fromEntries(w.intake.list(w.bot.id).map((a: any) => [a.externalId, a]));
  assert.equal(held.h1.status, 'held');
  assert.equal(w.sent.length, 0);
  const allowed = await w.intake.allow(w.bot.id, held.h1.id);
  assert.equal(allowed.status, 'accepted');
  assert.deepEqual(w.service.bot(w.bot.id).settings.asks.github, ['mallory']);
  await assert.rejects(w.intake.allow(w.bot.id, held.h1.id), /No such request waiting/);
  assert.equal(w.intake.ignore(w.bot.id, held.h2.id).status, 'refused');
  assert.throws(() => w.intake.ignore(w.bot.id, held.h2.id), /No such request waiting/);
  assert.throws(() => w.intake.ignore('other', held.h3.id), /No such request waiting/);
  w.mode('observe');
  assert.equal((await w.intake.allow(w.bot.id, held.h3.id)).status, 'observed');
  w.done();
});

test('bot_reply answers in the thread its conversation came from, signed as a bot’s, and refuses elsewhere', async () => {
  const w = world();
  w.mode('on', { github: ['alice'] });
  await w.intake.poll();
  const ask = w.intake.list(w.bot.id)[0];
  const out = await w.intake.reply(w.bot.id, ask.chatId, 'On it.');
  assert.deepEqual(out, { url: 'https://github.com/a/b/issues/1#c9', source: 'github', thread: 'https://github.com/a/b/issues/1' });
  assert.equal(w.replies[0].text, 'On it.\n\n— Molly, a MoPilot bot answering for its owner');
  assert.equal(w.replies[0].ask.replyTo.comments, 'repos/a/b/issues/1/comments');
  await w.intake.reply(w.bot.id, ask.chatId, 'x'.repeat(REPLY_MAX + 50));
  assert.equal(w.replies[1].text.startsWith('x'.repeat(REPLY_MAX) + '\n\n—'), true);
  await assert.rejects(w.intake.reply(w.bot.id, ask.chatId, '  '), /needs words/);
  await assert.rejects(w.intake.reply(w.bot.id, 'other-chat', 'hi'), /answers no request/);
  // a request whose source is gone cannot be answered
  w.store.db.exec(`UPDATE asks SET source = 'slack'`);
  await assert.rejects(w.intake.reply(w.bot.id, ask.chatId, 'hi'), /not available here/);
  w.done();
});

test('a request whose conversation cannot start stays held for the owner, and the error is noted', async () => {
  const w = world();
  w.mode('on', { github: ['alice'] });
  (w.service.internals.botChats as any).open = async () => {
    throw new Error('no harness');
  };
  await w.intake.poll();
  assert.equal(w.intake.list(w.bot.id)[0].status, 'held');
  assert.match(w.errors.at(-1)!.message, /no harness/);
  w.done();
});

test('the store keeps a bounded list, ignores a repeat, and refuses an unknown status', () => {
  const w = world();
  const add = (i: number) =>
    w.store.asks.add({
      id: `a${i}`,
      botId: w.bot.id,
      source: 'github',
      externalId: `e${i}`,
      threadKey: 't',
      actor: 'a',
      text: 'x',
      status: 'observed',
    });
  for (let i = 0; i < ASKS_KEEP + 2; i++) add(i);
  assert.equal(w.store.asks.list(w.bot.id, 500).length, ASKS_KEEP);
  assert.equal(add(ASKS_KEEP + 1), null, 'seen already');
  assert.throws(() => w.store.asks.setStatus('a5', 'odd'), /Unknown request status/);
  w.store.db.exec(`UPDATE asks SET reply_to = 'bad' WHERE id = 'a5'`);
  assert.deepEqual(w.store.asks.get('a5').replyTo, {});
  w.store.db.exec(`UPDATE asks SET reply_to = '[1]' WHERE id = 'a5'`);
  assert.deepEqual(w.store.asks.get('a5').replyTo, {});
  assert.equal(w.store.asks.latestFor('none'), null);
  assert.equal(w.store.asks.threadChat(w.bot.id, 'github', 'none'), null);
  w.store.setting.set('k', 'v');
  w.store.setting.set('k', 'w');
  assert.equal(w.store.setting.get('k'), 'w');
  assert.equal(w.store.setting.get('missing'), null);
  w.done();
});

test('the intake does nothing while off or without a store', async () => {
  const w = world();
  const off = createAskIntake({
    ...w.service.internals,
    enabled: () => false,
    setSettings: () => null,
    broadcast: () => {},
    onError: () => {},
    sources: {},
  });
  await off.poll();
  const closed = createAskIntake({
    ...w.service.internals,
    sync: () => null,
    enabled: () => true,
    setSettings: () => null,
    broadcast: () => {},
    onError: () => {},
    sources: { github: {} },
  });
  await closed.poll();
  assert.deepEqual(closed.sourceErrors(), {});
  const stop = closed.start();
  stop();
  w.done();
});

test('a pushed Slack message names its bot, drops the mention, and is answered unsigned; a turned-off source is neither read nor taken', async () => {
  const w = world();
  w.mode('on', { slack: ['u2'] });
  const posted: any[] = [];
  const slack = { postsAsBot: true, reply: async (ask: any, text: string) => (posted.push(text), { url: null }) };
  let on = true;
  const intake = createAskIntake({
    ...w.service.internals,
    enabled: () => true,
    setSettings: (botId: string, patch: any) => w.service.setSettings(botId, patch),
    broadcast: () => {},
    onError: () => {},
    sources: { slack, github: { read: async () => (w.reads.push('gh'), { events: [], cursor: {} }) } },
    sourceOn: (name: string) => on && name === 'slack',
  });
  const out = await intake.push('slack', {
    botId: w.bot.id,
    externalId: 'C1:1',
    threadKey: 'C1:1',
    actor: 'U2',
    text: '<@UBOT> fix it',
    replyTo: { channel: 'C1', thread: '1' },
  });
  assert.equal(out.status, 'accepted');
  assert.equal(out.text, 'fix it');
  assert.equal(
    await intake.push('slack', { botId: 'other', externalId: 'C1:2', threadKey: 'C1:2', actor: 'U2', text: 'x', replyTo: {} }),
    null,
  );
  assert.equal(
    await intake.push('slack', { botId: w.bot.id, externalId: 'C1:3', threadKey: 'C1:3', actor: 'U2', text: '<@UBOT>', replyTo: {} }),
    null,
    'nothing asked',
  );
  await intake.reply(w.bot.id, out.chatId, 'Done');
  assert.deepEqual(posted, ['Done']);
  await intake.poll();
  assert.equal(w.reads.includes('gh'), false, 'GitHub is off');
  on = false;
  assert.equal(
    await intake.push('slack', { botId: w.bot.id, externalId: 'C1:4', threadKey: 'C1:4', actor: 'U2', text: 'hi', replyTo: {} }),
    null,
  );
  const closed = createAskIntake({
    ...w.service.internals,
    sync: () => null,
    enabled: () => true,
    setSettings: () => null,
    broadcast: () => {},
    onError: () => {},
    sources: {},
  });
  assert.equal(await closed.push('slack', {}), null);
  w.done();
});

test('a pushed message with no text asks nothing, and a reply with no words is refused', async () => {
  const w = world();
  w.mode('on', { slack: ['u2'], github: ['alice'] });
  const intake = createAskIntake({
    ...w.service.internals,
    enabled: () => true,
    setSettings: (b: string, p: any) => w.service.setSettings(b, p),
    broadcast: () => {},
    onError: () => {},
    sources: { slack: { postsAsBot: true, reply: async () => ({}) } },
  });
  assert.equal(await intake.push('slack', { botId: w.bot.id, externalId: 'x', threadKey: 't', actor: 'U2', replyTo: {} }), null);
  await w.intake.poll();
  const ask = w.intake.list(w.bot.id)[0];
  await assert.rejects(w.intake.reply(w.bot.id, ask.chatId, undefined), /needs words/);
  w.done();
});
