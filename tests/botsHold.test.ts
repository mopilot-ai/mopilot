// What Bots must never lose or do: the first bot is made once, off means off in the middle of a pass, a promise outlives its chat, an agent cannot link to nothing, memory written by the bot shows, and deleting a bot stops what runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { botsWorld as world, callTool as call } from './support/botsWorld.ts';

const require = createRequire(import.meta.url);
const { OWN_LINES } = require('../shared/ownToolLines.mjs');

const PR = 'https://github.com/acme/app/pull/12';

test('the first bot is made once: deleting the last one leaves the empty state, and a new bot never takes its folder', async () => {
  const w = world();
  assert.equal(w.service.needsFirst(), true);
  w.service.makeFirst('codex');
  const first = w.service.state().bots;
  assert.equal(first.length, 1);
  await w.service.removeBot(first[0].id);
  assert.equal(w.service.needsFirst(), false, 'nothing makes Molly again');
  assert.deepEqual(w.service.state().bots, []);
  assert.equal(w.service.state().ok, true);
  w.service.makeFirst('codex');
  assert.deepEqual(w.service.state().bots, [], 'not even when asked');
  const again = w.service.createBot({ name: 'Molly' });
  assert.equal(again.slug, 'molly-2', 'the kept folder is not taken');
  assert.equal(fs.existsSync(path.join(w.root, 'molly')), true);
  w.done();
});

test('a store that already has bots counts as made, and an unknown permission is refused when a bot is made', () => {
  const w = world();
  w.store.bots.create({
    id: 'old',
    name: 'Old',
    slug: 'old',
    purpose: '',
    harness: 'codex',
    model: null,
    effort: null,
    permission: 'default',
  });
  w.service.state();
  assert.equal(w.store.setting.get('first:made'), '1');
  assert.throws(() => w.service.createBot({ name: 'Bad', permission: 'yolo' }), /Unknown permission/);
  assert.equal(w.service.createBot({ name: 'Ok', permission: 'read-only' }).permission, 'read-only');
  w.done();
});

test('turning Bots off in the middle of a pass stops it: three due waits, one told', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const waits = ['a', 'b', 'c'].map((p) => w.service.addWait(bot.id, { when: '10m', prompt: p }));
  w.tick(11 * 60_000);
  const before = w.sent.length;
  w.state.onSend = () => (w.state.on = false);
  await w.service.tick();
  assert.equal(w.sent.length, before + 1, 'only the first was told');
  w.state.on = true;
  assert.deepEqual(
    waits.map((x) => w.store.waits.get(x.id).status),
    ['fired', 'open', 'open'],
    'the others are still promised',
  );
  assert.ok(chatId);
  w.done();
});

test('turning Bots off during a pull-request look, a handed chat pass and the runs stops each of them', async () => {
  const w = world({
    readPr: async () => ({ state: 'OPEN', head: 'h', pending: 0, checks: 1, checksPassed: true, mergeable: 'MERGEABLE', events: [] }),
  });
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const one = w.service.watchPr(bot.id, chatId, { url: PR });
  const two = w.service.watchPr(bot.id, chatId, { url: 'https://github.com/acme/app/pull/13' });
  w.state.on = true;
  w.store.waits.saveSpec(one.id, { ...one.spec, baseline: { head: 'h', pending: 0, conflict: false, feedback: [] } });
  w.store.waits.saveSpec(two.id, { ...two.spec, baseline: { head: 'old', pending: 0, conflict: false, feedback: [] } });
  w.state.onSend = () => (w.state.on = false);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(one.id).status, 'open', 'no change on the first');
  assert.equal(w.store.waits.get(two.id).status, 'fired', 'the second changed and was told');
  w.state.on = false;
  const sent = w.sent.length;
  await w.service.checkPrs();
  await w.service.tickRuns();
  await w.service.checkHanded();
  await w.service.tick();
  assert.equal(w.sent.length, sent, 'nothing runs while off');
  w.done();
});

test('a due wait whose chat was archived or deleted is delivered in the Home Chat; only a deleted bot ends it', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  const side = (await w.service.openChat(bot.id, 'side')).chatId;
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check the build', from: side });
  w.store.waits.moveChat(wait.id, side);
  w.records.get(side).meta.archived = 1;
  w.tick(11 * 60_000);
  await w.service.tick();
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  assert.equal(w.sent.at(-1).chatId, home, 'it is a promise to the person, not to that chat');
  // the Home Chat itself archived: a new one is made for it
  const second = w.service.addWait(bot.id, { when: '10m', prompt: 'Again' });
  w.records.get(home).meta.archived = 1;
  w.tick(11 * 60_000);
  await w.service.tick();
  assert.equal(w.store.waits.get(second.id).status, 'fired');
  assert.notEqual(w.sent.at(-1).chatId, home);
  w.done();
});

test('a pull-request wait whose chat is gone is woken in the Home Chat', async () => {
  const w = world({
    readPr: async () => ({ state: 'MERGED', head: 'h', pending: 0, checks: 1, checksPassed: true, mergeable: 'MERGEABLE', events: [] }),
  });
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  const side = (await w.service.openChat(bot.id, 'side')).chatId;
  const wait = w.service.watchPr(bot.id, side, { url: PR });
  w.store.waits.saveSpec(wait.id, { ...wait.spec, baseline: { head: 'h', pending: 0, conflict: false, feedback: [] } });
  w.deleted.add(side);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  assert.equal(w.sent.at(-1).chatId, home);
  w.done();
});

test('an agent cannot link an item to a chat, pull request, URL or automation that is not real', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  const worker = (await w.service.internals.botChats.open(bot, 'worker', 1)).chatId;
  w.service.addItem(bot.id, { title: 'Ship it' });
  const link = (kind: string, ref: string) => call(w, home, 'bot_item_link', { number: 1, kind, ref });
  const bad = await link('session', 'ses_d603abc');
  assert.equal(bad.ok, false);
  assert.match(bad.text, /ses_d603abc is not a chat here\. Start the worker with bot_worker_start; it is linked for you\./);
  assert.equal((await link('session', worker)).ok, true);
  w.deleted.add(worker);
  assert.equal((await link('session', worker)).ok, false, 'a deleted chat is not one');
  assert.equal((await link('pr', 'not a url')).ok, false);
  assert.equal((await link('pr', 'http://github.com/a/b/pull/1')).ok, false, 'https only');
  assert.equal((await link('pr', PR)).ok, true);
  assert.equal((await link('url', 'ftp://x')).ok, false);
  assert.equal((await link('url', '::bad')).ok, false);
  assert.equal((await link('url', 'https://example.com/a')).ok, true);
  assert.equal((await link('file', 'notes/plan.md')).ok, true);
  assert.equal((await link('automation', 'nope')).ok, false);
  const wait = w.service.addWait(bot.id, { when: '2h', prompt: 'later' });
  assert.equal((await link('automation', wait.id)).ok, true);
  // another bot's wait is not this bot's automation
  const other = w.service.createBot({ name: 'Scout' });
  await w.service.openChat(other.id, 'home');
  const theirs = w.service.addWait(other.id, { when: '2h', prompt: 'x' });
  assert.equal((await link('automation', theirs.id)).ok, false);
  w.done();
});

test('bot_memory_add writes the dated line itself, records it, and is not offered to a chat that answers someone outside', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  const ask = (await w.service.internals.botChats.open(bot, 'ask')).chatId;
  const file = path.join(w.root, bot.slug, 'MEMORY.md');
  fs.writeFileSync(file, '# Memory\n\n- 2026-11-01 Older fact\n');
  const first = await call(w, home, 'bot_memory_add', { fact: '  The owner  prefers\n pnpm ' });
  assert.equal(first.ok, true);
  assert.match(fs.readFileSync(file, 'utf8'), /^# Memory\n\n- 2026-12-02 The owner prefers pnpm\n- 2026-11-01 Older fact\n/);
  assert.equal(w.service.state().bots[0].memoryHistory[0].action, 'remember');
  const again = await call(w, home, 'bot_memory_add', { fact: 'the owner prefers pnpm' });
  assert.match(again.text, /Already remembered/);
  assert.equal(fs.readFileSync(file, 'utf8').match(/pnpm/g)!.length, 1);
  assert.equal((await call(w, home, 'bot_memory_add', { fact: '   ' })).ok, false);
  assert.equal((await call(w, ask, 'bot_memory_add', { fact: 'x' })).ok, false, 'not offered outside');
  // an empty file gets the line too
  fs.writeFileSync(file, '');
  assert.equal((await call(w, home, 'bot_memory_add', { fact: 'First' })).ok, true);
  assert.match(fs.readFileSync(file, 'utf8'), /- 2026-12-02 First/);
  w.done();
});

test('a fact the bot writes with its file tool shows after its turn, in History as remembered, and the page is told', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  w.service.state();
  const file = path.join(w.root, bot.slug, 'MEMORY.md');
  const soul = path.join(w.root, bot.slug, 'SOUL.md');
  w.service.turnEnded(home);
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n- 2026-12-02 Uses opencode\n`);
  w.service.turnEnded(home);
  const view = w.service.state().bots[0];
  assert.equal(
    view.memoryFacts.some((f: any) => f.text === 'Uses opencode'),
    true,
  );
  assert.equal(view.memoryHistory[0].action, 'remember');
  assert.match(view.memoryHistory[0].fact, /Uses opencode/);
  // nothing changed: nothing recorded twice
  w.service.turnEnded(home);
  assert.equal(w.service.state().bots[0].memoryHistory.filter((e: any) => e.action === 'remember').length, 1);
  // SOUL.md edited by the bot is noticed; a chat that is no bot's, or a bot gone, is ignored
  fs.writeFileSync(soul, 'New soul\n');
  w.service.turnEnded(home);
  w.service.turnEnded('not-a-chat');
  w.done();
});

test('every registered bot tool has its words in the live line, never its code name', () => {
  const w = world();
  const names = w.registry.list({ all: true }).map((t: any) => t.name);
  const bots = names.filter((n: string) => /^(bot_|group_post$)/.test(n));
  assert.ok(bots.length >= 24, 'the guard reads every tool');
  for (const name of bots) {
    assert.ok(OWN_LINES[name], `${name} reads in words`);
    for (const word of ['doing', 'done', 'failed']) assert.doesNotMatch(OWN_LINES[name][word], /bot_|group_post|_/);
  }
  w.done();
});

test('deleting a bot that is working stops its chats first, with the app’s own stop', async () => {
  const stopped: string[] = [];
  const w = world({ stopChat: async (id: string) => void stopped.push(id) });
  const bot = w.service.createBot({ name: 'Molly' });
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  const worker = (await w.service.internals.botChats.open(bot, 'worker', 1)).chatId;
  const ask = (await w.service.internals.botChats.open(bot, 'ask')).chatId;
  w.state.working.add(worker);
  w.state.working.add(ask);
  await w.service.removeBot(bot.id);
  assert.deepEqual(stopped.sort(), [ask, worker].sort(), 'running chats stopped, idle ones left');
  assert.ok(home);
  const failing = world({
    stopChat: async () => {
      throw new Error('stop refused');
    },
  });
  const b = failing.service.createBot({ name: 'Molly' });
  const c = (await failing.service.openChat(b.id, 'home')).chatId;
  failing.state.working.add(c);
  await failing.service.removeBot(b.id);
  assert.match(failing.errors[0].message, /stop refused/);
  assert.equal(failing.store.bots.get(b.id), null, 'it is deleted all the same');
  w.done();
  failing.done();
});
