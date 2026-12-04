// Molly's store branches: a rollback that fails, unreadable JSON kept as null, every partial bot update, duplicate links, and a damaged database that cannot be set aside.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore, openStore, StoreDamagedError } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { openDatabase } = require('../electron/molly/store/open.cjs');
const home = require('../electron/molly/home.cjs');

let seq = 0;
function world() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1, newId: () => `id-${++seq}` });
  const bot = store.bots.create({ id: 'b1', name: 'Molly', slug: 'molly', harness: 'codex' });
  return { db, store, bot };
}

test('a failing rollback keeps the original error and attaches the rollback failure', () => {
  const { db, store } = world();
  const real = db.exec.bind(db);
  db.exec = (sql: string) => {
    if (sql === 'ROLLBACK') throw new Error('rollback failed');
    return real(sql);
  };
  assert.throws(
    () =>
      store.atomic(() => {
        throw new Error('work failed');
      }),
    (error: any) => error.message === 'work failed' && error.rollbackError.message === 'rollback failed',
  );
  db.exec = real;
});

test('a row with unreadable JSON reads as no ask and no event data', () => {
  const { db, store, bot } = world();
  const item = store.items.add({ botId: bot.id, chatId: 'c', title: 'One' });
  db.prepare('UPDATE items SET question = ? WHERE uid = ?').run('{not json', item.uid);
  db.prepare("UPDATE item_events SET data = ? WHERE item_uid = ? AND kind = 'create'").run('{not json', item.uid);
  assert.equal(store.items.get(bot.id, 1).ask, null);
  assert.deepEqual(store.items.events(item.uid)[0].data, {});
});

test('every partial bot update keeps the field it was not given', () => {
  const { store, bot } = world();
  const kept = store.bots.update(bot.id, {
    name: '',
    purpose: 3 as any,
    harness: '',
    model: '',
    effort: '',
    permission: '',
    paused: 'yes' as any,
    slug: '',
  });
  assert.equal(kept.name, 'Molly');
  assert.equal(kept.purpose, '');
  assert.equal(kept.harness, 'codex');
  assert.equal(kept.model, null);
  assert.equal(kept.effort, null);
  assert.equal(kept.permission, 'default');
  assert.equal(kept.paused, false);
  assert.equal(kept.slug, 'molly');
  assert.equal(store.bots.update(bot.id, { harness: 'claude', model: undefined, effort: undefined, paused: true }).harness, 'claude');
  assert.equal(store.bots.update(bot.id, { paused: false }).paused, false);
  store.bots.update(bot.id, { paused: true });
  assert.equal(store.bots.update(bot.id, { paused: 'yes' as any }).paused, true);
  assert.equal(store.bots.remove('nope'), null);
});

test('items cover missing rows, duplicate links and the empty ask', () => {
  const { store, bot } = world();
  assert.equal(store.items.get(bot.id, 0), null);
  const item = store.items.add({ botId: bot.id, chatId: 'c', title: 'One', ask: { text: 'Q' } });
  assert.equal(store.items.get(bot.id, 1).ask.text, 'Q');
  assert.throws(() => store.items.comment(bot.id, 9, 'x'), /No item/);
  assert.throws(() => store.items.update(bot.id, 9, {}), /No item/);
  assert.throws(() => store.items.link(bot.id, 9, 'pr', 'x'), /No item/);
  store.items.link(bot.id, item.number, 'pr', 'u');
  store.items.link(bot.id, item.number, 'pr', 'u');
  assert.deepEqual(
    store.items.links(item.uid).map((l: any) => [l.kind, l.ref]),
    [['pr', 'u']],
  );
  assert.equal(store.items.events(item.uid, 2).length, 2);
  const commented = store.items.comment(bot.id, item.number, 'A note');
  assert.equal(commented.version > item.version, true);
});

test('memory keeps a null snapshot and answers for a missing entry', () => {
  const { store, bot } = world();
  store.memory.saveSnapshot(bot.id, null as any);
  assert.equal(store.memory.snapshot(bot.id), '');
  assert.equal(store.memory.get(bot.id, 999), null);
  assert.equal(store.memory.undo(bot.id, 999), null);
  assert.equal(store.memory.lastForget(bot.id, 'x'), null);
  assert.equal(store.memory.list(bot.id).length, 0);
});

test('home reads and writes a missing file and a null soul or memory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-home-null-'));
  assert.equal(home.readSoul(fs, dir), null);
  assert.equal(home.readMemory(fs, dir), null);
  home.writeSoul(fs, dir, null as any);
  home.writeMemory(fs, dir, null as any);
  assert.equal(home.readSoul(fs, dir), '');
  assert.equal(home.readMemory(fs, dir), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a store without an id source still numbers items', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1 });
  const bot = store.bots.create({ id: 'b1', name: 'Molly', slug: 'molly', harness: 'codex' });
  const item = store.items.add({ botId: bot.id, chatId: 'c', title: 'One' });
  assert.equal(item.number, 1);
});

test('a corrupted file that cannot be renamed stays in place and reports why', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-open-'));
  const file = path.join(dir, 'molly.db');
  fs.writeFileSync(file, 'broken');
  fs.writeFileSync(`${file}-wal`, 'broken too');
  const refusing = {
    ...fs,
    renameSync: () => {
      throw new Error('no rename');
    },
  };
  assert.throws(
    () => openStore({ file, now: () => 1, fsOps: refusing }),
    (error: any) => error instanceof StoreDamagedError && /could not set the damaged database aside/.test(error.message),
  );
  assert.ok(fs.existsSync(file));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a move that fails after one file was moved puts it back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-open-'));
  const file = path.join(dir, 'molly.db');
  fs.writeFileSync(file, 'broken');
  fs.writeFileSync(`${file}-wal`, 'broken too');
  let calls = 0;
  const moving = {
    ...fs,
    existsSync: (target: string) => target === `${file}-wal` || fs.existsSync(target),
    renameSync: (from: string, to: string) => {
      calls += 1;
      if (calls === 2) throw new Error('second move failed');
      return fs.renameSync(from, to);
    },
  };
  assert.throws(() => openStore({ file, now: () => 1, fsOps: moving }), StoreDamagedError);
  assert.ok(fs.existsSync(file));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a corrupted file with a failing close still says what was kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-open-'));
  const file = path.join(dir, 'molly.db');
  const brokenDb = {
    exec() {},
    prepare() {
      return { get: () => ({ quick_check: 'not ok' }) };
    },
    close() {
      throw new Error('close failed');
    },
  };
  assert.throws(
    () => openDatabase({ file, now: () => 2, fsOps: fs, openDb: () => brokenDb, migrate, assertKnown: () => undefined }),
    (error: any) => error instanceof StoreDamagedError && /closing it also failed/.test(error.message),
  );
  fs.rmSync(dir, { recursive: true, force: true });
});
