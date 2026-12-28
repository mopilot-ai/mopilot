// Molly's store: schema and migrations, bot records, numbered items with versions and events, links, waits, suggestions, memory history, and what a damaged or newer database does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore, openStore, acknowledgeDamage, StoreDamagedError, StoreNewerError } = require('../electron/molly/store/index.cjs');
const { migrate, assertKnown, MIGRATIONS } = require('../electron/molly/store/migrations.cjs');

let seq = 0;
function mem(start = 1000) {
  const clock = { t: start };
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return { clock, store: createStore({ db, now: () => clock.t, newId: () => `id-${++seq}` }) };
}

function bot(store: any, name = 'Molly') {
  return store.bots.create({
    id: `bot-${++seq}`,
    name,
    slug: `${name.toLowerCase()}-${seq}`,
    harness: 'codex',
    model: 'gpt',
    permission: 'default',
  });
}

test('migrate builds the schema once and refuses a newer one before touching it', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r: any) => r.name);
  for (const table of [
    'bots',
    'items',
    'item_links',
    'item_events',
    'waits',
    'suggestions',
    'memory_history',
    'memory_snapshot',
    'settings',
  ]) {
    assert.ok(names.includes(table), table);
  }
  const newer = new DatabaseSync(':memory:');
  newer.exec('PRAGMA user_version = 99');
  assert.throws(() => assertKnown(newer), StoreNewerError);
  assert.throws(() => migrate(newer), StoreNewerError);
  assert.equal(newer.prepare('PRAGMA user_version').get().user_version, 99);
});

test('bots are created, changed, listed and removed with their items', () => {
  const { store } = mem();
  const a = bot(store, 'Molly');
  assert.equal(store.bots.list().length, 1);
  assert.equal(store.bots.bySlug(a.slug).id, a.id);
  assert.equal(store.bots.get('nope'), null);
  const renamed = store.bots.update(a.id, { name: 'Scout', purpose: 'Find issues', paused: true, model: null });
  assert.equal(renamed.name, 'Scout');
  assert.equal(renamed.paused, true);
  assert.equal(renamed.model, null);
  assert.equal(store.bots.update('nope', { name: 'x' }), null);
  store.items.add({ botId: a.id, chatId: 'c1', title: 'Ship it' });
  assert.equal(store.items.list(a.id).length, 1);
  assert.equal(store.bots.remove(a.id).id, a.id);
  assert.equal(store.bots.get(a.id), null);
  assert.equal(store.items.list(a.id).length, 0);
  assert.equal(store.bots.remove(a.id), null);
});

test('items are numbered per bot, versioned, and keep their events and links', () => {
  const { store } = mem();
  const a = bot(store);
  const first = store.items.add({ botId: a.id, chatId: 'c1', title: 'First', doneMeans: 'checks pass' });
  const second = store.items.add({ botId: a.id, chatId: 'c1', title: 'Second' });
  assert.equal(first.number, 1);
  assert.equal(second.number, 2);
  assert.equal(first.version, 2);
  assert.equal(first.doneMeans, 'checks pass');
  assert.equal(store.items.get(a.id, 9), null);

  const updated = store.items.update(a.id, 1, {
    status: 'needs_you',
    ask: { text: 'Which?', options: ['A', 'B'], recommended: 1 },
    comment: 'Need a call',
  });
  assert.equal(updated.status, 'needs_you');
  assert.equal(updated.version, 5);
  assert.deepEqual(updated.ask, { text: 'Which?', options: ['A', 'B'], recommended: 1 });
  const kinds = store.items.events(updated.uid).map((e: any) => e.kind);
  assert.deepEqual(kinds, ['create', 'comment', 'status', 'ask']);

  assert.throws(() => store.items.update(a.id, 1, { comment: 'stale' }, { expectedVersion: 1 }), /changed since you read it/);
  assert.throws(() => store.items.update(a.id, 9, { comment: 'none' }), /No item #9/);
  assert.throws(() => store.items.comment(a.id, 9, 'x'), /No item #9/);
  assert.throws(() => store.items.link(a.id, 9, 'pr', 'x'), /No item #9/);
  const linked = store.items.link(a.id, 1, 'pr', 'https://example.test/pr/1');
  assert.deepEqual(
    store.items.links(linked.uid).map((l: any) => [l.kind, l.ref]),
    [['pr', 'https://example.test/pr/1']],
  );

  const closed = store.items.close(a.id, 1, { note: 'done' });
  assert.equal(closed.status, 'done');
  assert.equal(closed.closeNote, 'done');
  assert.ok(closed.closedAt);
  assert.equal(store.items.list(a.id).length, 1);
  assert.equal(store.items.list(a.id, { includeClosed: true }).length, 2);
  assert.equal(store.items.list(a.id, { status: 'done' }).length, 1);
  assert.deepEqual(store.items.counts(a.id), { needs_you: 0, working: 1, waiting: 0, planned: 0, done: 1, canceled: 0 });
});

test('waits fire once, cancel, and count attempts', () => {
  const { clock, store } = mem();
  const a = bot(store);
  const wait = store.waits.add({ id: 'w1', botId: a.id, chatId: 'c1', kind: 'time', prompt: 'Check', dueAt: clock.t + 1000 });
  assert.equal(store.waits.list(a.id).length, 1);
  assert.equal(store.waits.due().length, 0);
  clock.t += 2000;
  assert.deepEqual(
    store.waits.due().map((w: any) => w.id),
    ['w1'],
  );
  assert.equal(store.waits.settle(wait.id, 'fired').status, 'fired');
  assert.equal(store.waits.due().length, 0);
  const other = store.waits.add({ id: 'w2', botId: a.id, chatId: 'c1', kind: 'pr', prompt: 'PR', maxAttempts: 2 });
  assert.equal(store.waits.attempted('w2').status, 'open');
  assert.equal(store.waits.attempted('w2').status, 'fired');
  assert.equal(store.waits.cancel('w1').status, 'fired');
  assert.throws(() => store.waits.settle('w2', 'open'), /Unknown wait outcome/);
  assert.equal(store.waits.get('nope'), null);
  assert.equal(store.waits.list(a.id, { openOnly: true }).length, 0);
  assert.equal(other.kind, 'pr');
});

test('suggestions dedupe, dismissal is remembered, and starting one records its item', () => {
  const { store } = mem();
  const a = bot(store);
  const one = store.suggestions.add({ id: 's1', botId: a.id, text: ' Fix the flaky test ' });
  assert.equal(one.text, ' Fix the flaky test ');
  assert.equal(store.suggestions.add({ id: 's2', botId: a.id, text: 'fix the flaky test' }), null);
  assert.equal(store.suggestions.list(a.id).length, 1);
  assert.equal(store.suggestions.start(a.id, 's1', 3).startedItem, 3);
  const dismissed = store.suggestions.dismiss(a.id, 's1');
  assert.ok(dismissed.dismissedAt);
  assert.equal(store.suggestions.list(a.id).length, 0);
  assert.equal(store.suggestions.list(a.id, { includeDismissed: true }).length, 1);
  assert.equal(store.suggestions.add({ id: 's3', botId: a.id, text: 'fix the flaky test' }), null);
});

test('memory history is bounded, undoes once, and keeps the last snapshot', () => {
  const { store } = mem();
  const a = bot(store);
  assert.equal(store.memory.snapshot(a.id), null);
  store.memory.saveSnapshot(a.id, '- one\n');
  assert.equal(store.memory.snapshot(a.id), '- one\n');
  const entry = store.memory.add(a.id, { action: 'forget', fact: '- one', lineIndex: 0 });
  assert.equal(store.memory.list(a.id)[0].id, entry.id);
  assert.equal(store.memory.lastForget(a.id, '- one').id, entry.id);
  assert.equal(store.memory.lastForget(a.id, '- two'), null);
  assert.equal(store.memory.undo(a.id, entry.id).undoneAt !== null, true);
  assert.equal(store.memory.undo(a.id, entry.id).undoneAt !== null, true);
  assert.equal(store.memory.lastForget(a.id, '- one'), null);
  assert.equal(store.memory.get(a.id, 9999), null);
  for (let i = 0; i < 205; i++) store.memory.add(a.id, { action: 'restore', fact: `line ${i}` });
  assert.equal(store.memory.list(a.id, 500).length, 200);
});

test('a damaged database is set aside and stops the store until acknowledged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-store-'));
  const file = path.join(dir, 'molly.db');
  fs.writeFileSync(file, 'not a database at all');
  assert.throws(
    () => openStore({ file, now: () => 7, fsOps: fs }),
    (e: any) => e instanceof StoreDamagedError && /kept as/.test(e.message),
  );
  assert.ok(fs.existsSync(`${file}.stopped`));
  // after a restart the marker still names the copy
  assert.throws(
    () => openStore({ file, now: () => 8, fsOps: fs }),
    (e: any) => e instanceof StoreDamagedError && e.setAside === `${file}.damaged-7`,
  );
  fs.writeFileSync(`${file}.stopped`, 'no copy named here');
  assert.throws(
    () => openStore({ file, now: () => 8, fsOps: fs }),
    (e: any) => e.setAside === null,
  );
  assert.equal(acknowledgeDamage(file, fs), true);
  assert.equal(acknowledgeDamage(file, fs), false);
  const store = openStore({ file, now: () => 9, fsOps: fs });
  assert.deepEqual(store.bots.list(), []);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a damaged database that cannot be set aside is itself the kept copy, also after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-store-'));
  const file = path.join(dir, 'molly.db');
  fs.writeFileSync(file, 'not a database at all');
  const stuck = {
    ...fs,
    renameSync: () => {
      throw new Error('busy');
    },
  };
  const kept = (e: any) => e instanceof StoreDamagedError && e.setAside === file;
  assert.throws(() => openStore({ file, now: () => 7, fsOps: stuck }), kept);
  assert.throws(() => openStore({ file, now: () => 8, fsOps: fs }), kept);
  fs.rmSync(dir, { recursive: true, force: true });
});
