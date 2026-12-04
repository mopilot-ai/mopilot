// Molly's store and home folder at their edges: nested transactions and a failed one, partial updates, snooze, closed items, missing rows, and a home folder that already exists.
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
const home = require('../electron/molly/home.cjs');

let seq = 0;
function world() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 5, newId: () => `id-${++seq}` });
  const bot = store.bots.create({ id: 'b1', name: 'Molly', slug: 'molly', harness: 'codex' });
  return { store, bot, db };
}

test('a nested transaction joins the outer one, and a failing one rolls back', () => {
  const { store } = world();
  const out = store.atomic(() => store.atomic(() => 7));
  assert.equal(out, 7);
  assert.throws(
    () =>
      store.atomic(() => {
        store.bots.create({ id: 'b2', name: 'B', slug: 'b', harness: 'codex' });
        throw new Error('stop');
      }),
    /stop/,
  );
  assert.equal(store.bots.get('b2'), null);
  assert.throws(() => store.atomic(() => Promise.resolve(1)), /must be synchronous/);
  assert.equal(store.bots.get('b1')?.name, 'Molly');
  assert.equal(store.isOpen, true);
  store.close();
  assert.equal(store.isOpen, false);
});

test('bot updates may change one field and keep the rest', () => {
  const { store, bot } = world();
  assert.equal(store.bots.update(bot.id, {}).name, 'Molly');
  assert.equal(store.bots.update(bot.id, { purpose: 'Find bugs' }).purpose, 'Find bugs');
  assert.equal(store.bots.update(bot.id, { slug: 'scout' }).slug, 'scout');
  assert.equal(store.bots.update(bot.id, { effort: 'high' }).effort, 'high');
  assert.equal(store.bots.update(bot.id, { paused: false }).paused, false);
  assert.equal(store.bots.bySlug('nope'), null);
});

test('item updates cover snooze, ask, a plain touch and a second close', () => {
  const { store, bot } = world();
  const item = store.items.add({ botId: bot.id, chatId: 'c1', title: 'One' });
  assert.equal(store.items.list(bot.id, { includeClosed: true }).length, 1);
  const snoozed = store.items.update(bot.id, 1, { snoozedUntil: 99 });
  assert.equal(snoozed.snoozedUntil, 99);
  const touched = store.items.update(bot.id, 1, {});
  assert.ok(touched.version > snoozed.version);
  const asked = store.items.update(bot.id, 1, { ask: { text: 'Which?', options: [], recommended: null } });
  assert.equal(asked.ask.text, 'Which?');
  const noAsk = store.items.update(bot.id, 1, { ask: null });
  assert.equal(noAsk.ask, null);
  const closed = store.items.close(bot.id, 1, { status: 'canceled', note: 'dropped' });
  assert.equal(closed.status, 'canceled');
  assert.equal(closed.closeNote, 'dropped');
  const again = store.items.close(bot.id, 1, { note: 'again' });
  assert.equal(again.closedAt, closed.closedAt);
  assert.equal(again.status, 'done');
  assert.equal(store.items.list(bot.id, { status: 'planned' }).length, 0);
  assert.equal(store.items.list(bot.id, { includeClosed: true }).length, 1);
  assert.equal(store.items.itemUid(bot.id, 1), item.uid);
  assert.equal(store.items.itemUid(bot.id, 9), null);
  assert.equal(store.items.links(item.uid).length, 0);
  assert.equal(store.items.events(item.uid, 1).length, 1);
});

test('waits and suggestions answer for rows that are not there', () => {
  const { store, bot } = world();
  assert.equal(store.waits.get('nope'), null);
  assert.equal(store.waits.cancel('nope'), null);
  assert.equal(store.waits.attempted('nope'), null);
  const wait = store.waits.add({ id: 'w', botId: bot.id, chatId: 'c', kind: 'time', prompt: 'x', dueAt: 6, maxAttempts: 1 });
  assert.equal(store.waits.attempted(wait.id).status, 'fired');
  assert.equal(store.waits.list(bot.id, { openOnly: true }).length, 0);
  assert.equal(store.suggestions.dismiss(bot.id, 'nope'), null);
  assert.equal(store.suggestions.start(bot.id, 'nope', 1), null);
  assert.equal(store.memory.undo(bot.id, 999), null);
});

test('a home folder that exists keeps what the person wrote, and fills in a missing file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-home-'));
  const first = home.ensureHome({ fsOps: fs, root, slug: 'molly', name: 'Molly', id: 'b1' });
  assert.equal(first.created, true);
  fs.writeFileSync(path.join(first.folder, 'SOUL.md'), '# Mine\n');
  fs.rmSync(path.join(first.folder, 'MEMORY.md'));
  const second = home.ensureHome({ fsOps: fs, root, slug: 'molly', name: 'Molly', id: 'b1' });
  assert.equal(second.created, false);
  assert.equal(home.readSoul(fs, second.folder), '# Mine\n');
  assert.match(home.readMemory(fs, second.folder)!, /One line per fact/);
  assert.equal(home.readText(fs, path.join(second.folder, 'missing.md')), null);
  home.writeText(fs, path.join(second.folder, 'note.md'), 'hello');
  assert.equal(home.readText(fs, path.join(second.folder, 'note.md')), 'hello');
  home.writeMemory(fs, second.folder, 'memory');
  assert.equal(home.readMemory(fs, second.folder), 'memory');
  assert.equal(home.botFolder(root, 'molly'), second.folder);
  assert.match(home.AGENTS('Molly'), /SOUL\.md/);
  fs.rmSync(root, { recursive: true, force: true });
});
