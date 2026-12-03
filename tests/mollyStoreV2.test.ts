// Molly's second schema: a version-1 database keeps its waits and memory history through the move to pull-request, repeating and handed-chat waits, per-bot settings, background runs and tidy-up history; and the new store calls on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate, MIGRATIONS } = require('../electron/molly/store/migrations.cjs');
const { RUNS_KEEP } = require('../electron/molly/store/runs.cjs');

test('a version-1 database keeps its waits and memory history through the later schemas', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.slice(0, 1));
  db.exec(`INSERT INTO bots (id, name, slug, harness, created_at, updated_at) VALUES ('b', 'Molly', 'molly', 'codex', 1, 1)`);
  db.exec(
    `INSERT INTO waits (id, bot_id, chat_id, kind, prompt, due_at, created_at, updated_at) VALUES ('w', 'b', 'c', 'time', 'ping', 5, 1, 1)`,
  );
  db.exec(`INSERT INTO memory_history (bot_id, action, fact, at) VALUES ('b', 'forget', '- a', 2)`);
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  const store = createStore({ db, now: () => 10 });
  const wait = store.waits.get('w');
  assert.equal(wait.prompt, 'ping');
  assert.deepEqual(wait.spec, {});
  assert.equal(wait.itemNumber, null);
  assert.equal(store.memory.list('b')[0].fact, '- a');
  assert.equal(store.memory.list('b')[0].data, null);
  assert.deepEqual(store.bots.get('b').settings, {});
});

function store() {
  let t = 100;
  let seq = 0;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('PRAGMA foreign_keys = ON');
  const s = createStore({ db, now: () => t, newId: () => `id-${++seq}` });
  s.bots.create({ id: 'b', name: 'Molly', slug: 'molly', harness: 'codex' });
  return { s, db, tick: (ms: number) => (t += ms) };
}

test('settings are saved whole and read back; a damaged value reads as empty', () => {
  const { s, db } = store();
  assert.deepEqual(s.bots.setSettings('b', { lookAround: { on: true } }).settings, { lookAround: { on: true } });
  assert.deepEqual(s.bots.setSettings('b', null).settings, {});
  db.exec(`UPDATE bots SET settings = 'not json'`);
  assert.deepEqual(s.bots.get('b').settings, {});
  db.exec(`UPDATE bots SET settings = '[1]'`);
  assert.deepEqual(s.bots.get('b').settings, {});
});

test('waits of each kind: due takes time and repeats, open lists one kind, a repeat moves on, specs are kept', () => {
  const { s, db, tick } = store();
  s.waits.add({ id: 't', botId: 'b', chatId: 'c', kind: 'time', prompt: 'p', dueAt: 50 });
  s.waits.add({ id: 'r', botId: 'b', chatId: 'c', kind: 'repeat', prompt: 'p', dueAt: 60, spec: { schedule: { kind: 'every', ms: 1 } } });
  s.waits.add({ id: 'p', botId: 'b', chatId: 'c', kind: 'pr', ref: 'u', prompt: 'p', dueAt: 70, itemNumber: 2, spec: null });
  s.waits.add({ id: 'h', botId: 'b', chatId: 'c', kind: 'chat', ref: 'x', prompt: 'p' });
  assert.deepEqual(
    s.waits.due().map((w: any) => w.id),
    ['t', 'r'],
  );
  assert.deepEqual(
    s.waits.open('pr').map((w: any) => w.id),
    ['p'],
  );
  assert.deepEqual(
    s.waits.openFor('b', 'pr', 'u').map((w: any) => w.id),
    ['p'],
  );
  assert.deepEqual(s.waits.openFor('b', 'pr', 'other'), []);
  assert.equal(s.waits.get('p').itemNumber, 2);
  assert.deepEqual(s.waits.get('p').spec, {});
  tick(1);
  s.waits.attempted('r');
  assert.equal(s.waits.reschedule('r', 500).attempts, 0);
  assert.equal(s.waits.get('r').dueAt, 500);
  assert.deepEqual(s.waits.saveSpec('p', { a: 1 }).spec, { a: 1 });
  assert.deepEqual(s.waits.saveSpec('p', null).spec, {});
  assert.equal(s.waits.settle('p', 'fired', 'merged').outcome, 'merged');
  assert.equal(s.waits.settle('p', 'canceled', 'late').status, 'fired', 'a settled wait keeps its first outcome');
  assert.equal(s.waits.reschedule('p', 1).dueAt, 70, 'a closed wait is not moved');
  assert.equal(s.waits.cancel('h').outcome, 'canceled');
  assert.throws(() => s.waits.settle('t', 'later'), /Unknown wait outcome/);
  db.exec(`UPDATE waits SET spec = 'oops' WHERE id = 't'`);
  assert.deepEqual(s.waits.get('t').spec, {});
  db.exec(`UPDATE waits SET spec = '"x"' WHERE id = 't'`);
  assert.deepEqual(s.waits.get('t').spec, {});
});

test('runs start, end once, keep a bounded history, and are found by their chat', () => {
  const { s, tick } = store();
  const run = s.runs.start({ id: 'r1', botId: 'b', kind: 'look' });
  assert.equal(run.status, 'running');
  assert.equal(run.endedAt, null);
  assert.equal(s.runs.setChat('r1', 'chat-1').chatId, 'chat-1');
  assert.equal(s.runs.byChat('chat-1').id, 'r1');
  assert.equal(s.runs.byChat('nope'), null);
  tick(5);
  assert.equal(s.runs.end('r1', 'done', 'fine').note, 'fine');
  assert.equal(s.runs.end('r1', 'failed').status, 'done', 'an ended run keeps its outcome');
  assert.throws(() => s.runs.end('r1', 'odd'), /Unknown run outcome/);
  const skipped = s.runs.start({ id: 'r2', botId: 'b', kind: 'tidy', status: 'skipped', note: 'quiet' });
  assert.equal(skipped.endedAt, skipped.startedAt);
  for (let i = 0; i < RUNS_KEEP + 3; i++) s.runs.start({ id: `x${i}`, botId: 'b', kind: 'look' });
  assert.equal(s.runs.list('b', 100).filter((r: any) => r.kind === 'look').length, RUNS_KEEP);
  assert.equal(s.runs.last('b', 'look').id, `x${RUNS_KEEP + 2}`);
  assert.equal(s.runs.last('b', 'tidy').id, 'r2');
  assert.equal(s.runs.last('other', 'look'), null);
  assert.equal(s.runs.get('missing'), null);
});

test('a tidy-up history entry keeps its data', () => {
  const { s } = store();
  const entry = s.memory.add('b', { action: 'tidy', fact: 'Tidy-up moved 1 line', data: '{"before":"a","after":""}' });
  assert.equal(entry.data, '{"before":"a","after":""}');
});
