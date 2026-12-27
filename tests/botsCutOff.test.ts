// A worker counts as cut off only when it was in a turn as MoPilot closed: which chats run is kept in the bots store while Bots are on, read once by the next opening, and its item then waits under Needs you with Continue, which sends exactly those workers on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { botsWorld as world } from './support/botsWorld.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createCutOff } = require('../electron/molly/cutOff.cjs');
const { createTurnsNow } = require('../electron/molly/turnsNow.cjs');

const ASK = 'Its worker stopped when MoPilot closed.';

/** A bot with one in-progress item for each worker named, linked to it. */
async function working(names: string[]) {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  await opened(w);
  const workers: string[] = [];
  for (const [i, title] of names.entries()) {
    const { chatId } = await w.service.internals.botChats.open(bot, 'worker', i + 1);
    w.service.addItem(bot.id, { title });
    w.service.linkItem(bot.id, i + 1, 'session', chatId);
    workers.push(chatId);
  }
  return { w, bot, workers };
}

/** The app opens: what the last run left is read. */
async function opened(w: any) {
  w.service.start()();
  await waitFor(() => w.store.setting.get('workers:running') !== null);
  await new Promise((r) => setTimeout(r, 5));
}

/** The app quits (or crashes) as it stands, and opens again over the same store. */
async function again(w: any) {
  const next = world({ again: w });
  await opened(next);
  return next;
}

const itemsOf = (w: any) => Object.fromEntries(w.service.state().bots[0].items.map((i: any) => [i.title, i]));

test('only the worker in a turn when MoPilot closed is cut off: one that had finished keeps its item in progress', async () => {
  const { w, bot, workers } = await working(['Running', 'Finished']);
  w.turn(workers[0], true);
  w.turn(workers[1], true);
  w.turn(workers[1], false);
  w.state.ending = true;
  // quitting stops the turn itself: that is the cut, not an end
  w.turn(workers[0], false);
  const next = await again(w);
  const items = itemsOf(next);
  assert.equal(items.Running.status, 'needs_you');
  assert.equal(items.Running.cutOff, true);
  assert.deepEqual(items.Running.ask, { text: ASK, options: ['Continue'], recommended: null });
  assert.equal(items.Finished.status, 'working');
  assert.equal(items.Finished.cutOff, false);
  // Continue sends that worker on in its own chat, once
  const saved = await next.service.continueItem(bot.id, 1);
  assert.equal(saved.status, 'working');
  assert.equal(next.sent.length, 1);
  assert.equal(next.sent[0].chatId, workers[0]);
  assert.match(next.sent[0].item.text, /while you were working on item #1/);
  assert.equal(itemsOf(next).Running.cutOff, false);
  await assert.rejects(next.service.continueItem(bot.id, 1), { code: 'no_chat' });
  await assert.rejects(next.service.continueItem(bot.id, 99), /No item/);
  // a third opening reads the second one's own list: nothing ran, nothing is cut off
  const third = await again(next);
  assert.equal(itemsOf(third).Running.status, 'working');
  w.done();
});

test('a crash leaves the same: the list was written when the turn began', async () => {
  const { w, workers } = await working(['Running']);
  w.turn(workers[0], true);
  const next = await again(w);
  assert.equal(itemsOf(next).Running.cutOff, true);
  w.done();
});

test('with two workers on one item, Continue goes to the one cut off, and a failed Continue is not sent twice', async () => {
  const { w, bot, workers } = await working(['Both']);
  const second = (await w.service.internals.botChats.open(bot, 'worker', 1)).chatId;
  const done = (await w.service.internals.botChats.open(bot, 'worker', 1)).chatId;
  for (const id of [second, done]) w.service.linkItem(bot.id, 1, 'session', id);
  w.turn(workers[0], true);
  w.turn(second, true);
  const next = await again(w);
  next.state.onSend = (id: string) => (next.state.failSend = id === second);
  await assert.rejects(next.service.continueItem(bot.id, 1), /too long to start/);
  assert.deepEqual(
    next.sent.map((m: any) => m.chatId),
    [workers[0]],
  );
  assert.equal(itemsOf(next).Both.cutOff, true, 'the other one still waits');
  next.state.onSend = null;
  next.state.failSend = false;
  await next.service.continueItem(bot.id, 1);
  assert.deepEqual(
    next.sent.map((m: any) => m.chatId),
    [workers[0], second],
    'the first was not told again, and the one that had finished never',
  );
  w.done();
});

test('a question the bot asks later is its own, and words said on a cut-off item are a comment', async () => {
  const { w, bot, workers } = await working(['Running']);
  w.turn(workers[0], true);
  const next = await again(w);
  await next.service.ownerSays(bot.id, 1, 'Take care');
  assert.equal(itemsOf(next).Running.cutOff, true, 'only Continue sends the worker on');
  next.service.updateItem(bot.id, 1, { status: 'needs_you', ask: { text: 'Which?', options: ['A'] } });
  assert.equal(itemsOf(next).Running.cutOff, false);
  await next.service.ownerSays(bot.id, 1, 'A');
  assert.equal(itemsOf(next).Running.status, 'working');
  w.done();
});

test('Bots turned off and on in one run call nothing cut off, and an item with no worker chat never is', async () => {
  const { w, bot, workers } = await working(['Running', 'Lost']);
  // the app opens its store file again; here the same open store is kept
  w.store.close = () => undefined;
  w.turn(workers[0], true);
  w.turn(workers[1], true);
  w.state.on = false;
  w.service.sync();
  // off: what runs goes on as an ordinary chat
  w.state.on = true;
  w.service.sync();
  w.service.recoverCutOff();
  await opened(w);
  assert.equal(itemsOf(w).Running.status, 'working');
  // a worker chat deleted since cannot go on
  w.turn(workers[1], false);
  w.turn(workers[1], true);
  w.deleted.add(workers[1]);
  const next = await again(w);
  assert.equal(itemsOf(next).Lost.status, 'working');
  assert.ok(bot);
  w.done();
});

test('the list of running chats: read once, never over a turn of this run, and a damaged one is empty', () => {
  const kept = new Map<string, string>();
  const s = { setting: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) } };
  const running = new Set<string>();
  let open: any = null;
  let ending = false;
  const make = () => createTurnsNow({ store: () => open, running: (id: string) => running.has(id), ending: () => ending });
  kept.set('workers:running', JSON.stringify(['a', 'b', 7, '']));
  const now = make();
  // Bots are off as the app opens: a turn is noted, nothing is written, and what the last run left is not lost
  running.add('b');
  now.turn('b');
  assert.equal(JSON.parse(kept.get('workers:running')!).length, 4);
  now.leave(s);
  assert.equal(JSON.parse(kept.get('workers:running')!).length, 4, 'nothing to leave before it was read');
  open = s;
  assert.deepEqual(now.take(s), ['a'], 'b went on in this run');
  assert.deepEqual(now.take(s), []);
  assert.equal(kept.get('workers:running'), '["b"]');
  running.add('c');
  now.turn('c');
  running.clear();
  now.turn('c');
  assert.equal(kept.get('workers:running'), '[]', 'b ended without a word and is dropped too');
  running.add('d');
  ending = true;
  now.turn('d');
  assert.equal(kept.get('workers:running'), '[]', 'while the app quits nothing is noted');
  now.leave(s);
  assert.equal(kept.get('workers:running'), '[]');
  for (const bad of ['{', '"a"', '']) {
    kept.set('workers:running', bad);
    assert.deepEqual(make().take(s), []);
  }
});

test('an item that cannot be marked is noted, a damaged note is none, and nothing is read while off or without a store', async () => {
  const errors: Error[] = [];
  const told: string[] = [];
  const kept = new Map<string, string>([['cutoff:b:1', '{']]);
  const s: any = {
    bots: { list: () => [{ id: 'b' }] },
    items: { list: () => [{ status: 'working', uid: 'u', number: 1 }], links: () => [{ kind: 'session', ref: 'c' }] },
    setting: { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) },
  };
  let on = false;
  let store: any = s;
  const cut = createCutOff({
    need: () => s,
    sync: () => store,
    enabled: () => on,
    botChats: { isUsable: () => true },
    lastRunning: () => ['c'],
    updateItem: () => {
      throw new Error('locked');
    },
    broadcast: (c: string) => told.push(c),
    onError: (e: Error) => errors.push(e),
  });
  assert.equal(cut.recover(), 0);
  on = true;
  store = null;
  assert.equal(cut.recover(), 0);
  assert.equal(errors.length, 0);
  store = s;
  assert.equal(cut.recover(), 0);
  assert.equal(errors.length, 1);
  assert.deepEqual(told, []);
  const item = { status: 'needs_you', number: 1, ask: { text: ASK } };
  assert.equal(cut.isCutOff(s, 'b', item), false, 'a damaged note');
  kept.set('cutoff:b:1', '"c"');
  assert.equal(cut.isCutOff(s, 'b', item), false);
  kept.set('cutoff:b:1', '["c"]');
  assert.equal(cut.isCutOff(s, 'b', item), true);
});
