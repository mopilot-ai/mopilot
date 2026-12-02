// The opencode and Antigravity native-session adapters (#5576): read-only from their SQLite files, top-level sessions only, tolerant of a missing, locked, foreign or differently laid out file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { antigravityNativeSessions, folderOfUris, msOf, opencodeNativeSessions, readOnly } from '../host/src/native/acpSqlite.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'acp-sqlite-'));
function make(file: string, sql: string[]) {
  const db = new DatabaseSync(file);
  for (const s of sql) db.exec(s);
  db.close();
}

test('msOf reads seconds, milliseconds and ISO-like text, and nothing else', () => {
  assert.equal(msOf(1_700_000_000), 1_700_000_000_000);
  assert.equal(msOf(1_700_000_000_123), 1_700_000_000_123);
  assert.equal(msOf('2026-12-02 00:31:52.490242+00:00'), Date.parse('2026-12-02T00:31:52.490Z'));
  for (const bad of [0, -1, NaN, '', ' ', 'soon', null, {}]) assert.equal(msOf(bad), null);
});

test('opencode 1.x: top-level, unarchived sessions with folder and title; a sub-agent and an archived one are skipped; newest first', async () => {
  const file = path.join(dir(), 'opencode.db');
  make(file, [
    'CREATE TABLE session (id text PRIMARY KEY, parent_id text, directory text, title text, time_created integer, time_updated integer, time_archived integer)',
    "INSERT INTO session VALUES ('a', NULL, '/work/a', 'Fix bug', 1700000000000, 1700000005000, NULL)",
    "INSERT INTO session VALUES ('b', NULL, '/work/b', 'Newer', 1700000001000, 1700000009000, NULL)",
    "INSERT INTO session VALUES ('c', 'a', '/work/a', 'Sub', 1700000001000, 1700000009000, NULL)",
    "INSERT INTO session VALUES ('d', NULL, '/work/d', 'Old', 1700000001000, 1700000009000, 1700000010000)",
    "INSERT INTO session VALUES ('e', '', 'relative', '', 1700000000000, 1700000000500, 0)",
  ]);
  const cap = opencodeNativeSessions({ file });
  assert.equal(cap.family, 'acp:opencode');
  const { sessions, truncated } = await cap.list({ limit: 2 });
  assert.deepEqual(
    sessions.map((s) => s.id),
    ['b', 'a'],
  );
  assert.equal(truncated, true);
  assert.deepEqual(sessions[1], { id: 'a', createdAt: 1700000000000, updatedAt: 1700000005000 });
  const titles = await cap.titles(['a', 'b', 'zzz']);
  assert.deepEqual([...titles.keys()], ['a', 'b']);
  assert.deepEqual(titles.get('a'), { title: 'Fix bug', folder: '/work/a' });
  assert.equal(await cap.live(), null);
  const all = await cap.list();
  assert.deepEqual(
    all.sessions.map((s) => s.id),
    ['b', 'a', 'e'],
  );
  assert.equal(all.truncated, false);
  assert.deepEqual((await cap.titles(['e'])).get('e'), {}, 'a relative folder and an empty title are not carried');
});

test('opencode 2.x: another column naming is read by its usual names; a time that is not one marks the format unknown', async () => {
  const file = path.join(dir(), 'opencode.db');
  make(file, [
    'CREATE TABLE session (id text, cwd text, name text, created_at text, updated_at text)',
    "INSERT INTO session VALUES ('x', '/p', 'Hello', '2026-12-01 10:00:00', '2026-12-01 11:00:00')",
    "INSERT INTO session VALUES ('y', '/q', 'Bad time', 'never', 'never')",
    "INSERT INTO session VALUES ('', '/r', 'No id', '2026-12-01 10:00:00', '2026-12-01 11:00:00')",
  ]);
  const cap = opencodeNativeSessions({ file });
  const { sessions } = await cap.list();
  assert.deepEqual(
    sessions.map((s) => s.id),
    ['x', 'y'],
  );
  assert.equal(sessions[0]!.updatedAt, Date.parse('2026-12-01T11:00:00'));
  assert.deepEqual(sessions[1], { id: 'y', createdAt: 0, updatedAt: 0 });
  assert.deepEqual((await cap.titles(['y'])).get('y'), { title: 'Bad time', folder: '/q', format: 'unknown' });
});

test('a session table with only ids lists them with no times, folder or title, in id order', async () => {
  const file = path.join(dir(), 'opencode.db');
  make(file, ['CREATE TABLE session (id text)', "INSERT INTO session VALUES ('b')", "INSERT INTO session VALUES ('a')"]);
  const cap = opencodeNativeSessions({ file });
  assert.deepEqual((await cap.list()).sessions, [
    { id: 'a', createdAt: 0, updatedAt: 0 },
    { id: 'b', createdAt: 0, updatedAt: 0 },
  ]);
  assert.deepEqual((await cap.titles(['a'])).get('a'), { format: 'unknown' });
});

test('a missing, foreign or id-less file lists nothing and never throws', async () => {
  const d = dir();
  assert.deepEqual((await opencodeNativeSessions({ file: path.join(d, 'none.db') }).list()).sessions, []);
  fs.writeFileSync(path.join(d, 'junk.db'), 'not a database at all');
  assert.deepEqual((await opencodeNativeSessions({ file: path.join(d, 'junk.db') }).list()).sessions, []);
  make(path.join(d, 'noid.db'), ['CREATE TABLE session (title text)']);
  assert.deepEqual((await opencodeNativeSessions({ file: path.join(d, 'noid.db') }).list()).sessions, []);
  make(path.join(d, 'other.db'), ['CREATE TABLE other (id text)']);
  assert.deepEqual((await opencodeNativeSessions({ file: path.join(d, 'other.db') }).list()).sessions, []);
});

test('a file another process holds locked is read as it is on disk, in a WAL or journal layout alike', async () => {
  for (const mode of ['WAL', 'DELETE']) {
    const file = path.join(dir(), 'opencode.db');
    make(file, [
      `PRAGMA journal_mode=${mode}`,
      'CREATE TABLE session (id text PRIMARY KEY, parent_id text, directory text, title text, time_created integer, time_updated integer, time_archived integer)',
      "INSERT INTO session VALUES ('s', NULL, '/w', 'T', 1700000000000, 1700000001000, NULL)",
    ]);
    const holder = new DatabaseSync(file);
    holder.exec('BEGIN EXCLUSIVE');
    try {
      const { sessions } = await opencodeNativeSessions({ file }).list();
      assert.deepEqual(
        sessions.map((s) => s.id),
        ['s'],
        mode,
      );
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
  }
});

test('readOnly gives its fallback when it cannot be read, and uses the loader it is given', async () => {
  const file = path.join(dir(), 'x.db');
  make(file, ['CREATE TABLE t (a)']);
  assert.equal(await readOnly(file, () => 1, 0), 1);
  assert.equal(
    await readOnly(
      file,
      () => {
        throw new Error('no');
      },
      'fallback',
    ),
    'fallback',
  );
  const loaded = {
    DatabaseSync: class {
      constructor() {
        throw new Error('closed');
      }
    },
  } as any;
  assert.equal(
    await readOnly(
      file,
      () => 1 as number | string,
      'none',
      async () => loaded,
    ),
    'none',
  );
});

test('folderOfUris takes the first file URI, decoded; anything else is no folder', () => {
  assert.equal(folderOfUris('["file:///Users/me/my%20app","file:///b"]'), '/Users/me/my app');
  assert.equal(folderOfUris('["https://x","file:///b"]'), '/b');
  for (const bad of ['[]', '["https://x"]', 'nope', '{}', undefined]) assert.equal(folderOfUris(bad), undefined);
  assert.equal(folderOfUris('["file://host/b"]'), undefined);
});

test('Antigravity: top-level conversations with the first workspace as folder, title else preview; busy while a run is not idle; sub-agents and killed are skipped', async () => {
  const file = path.join(dir(), 'conversation_summaries.db');
  make(file, [
    "CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT '', preview text NOT NULL DEFAULT '', last_modified_time text, last_user_input_time text, workspace_uris text NOT NULL, status text NOT NULL DEFAULT '', parent_conversation_id text NOT NULL DEFAULT '', nesting_depth integer NOT NULL DEFAULT 0, killed numeric NOT NULL DEFAULT 0, not_fully_idle numeric NOT NULL DEFAULT 0)",
    `INSERT INTO conversation_summaries VALUES ('one', 'Fix it', 'p', '2026-12-02 00:31:52.49+00:00', '2026-12-02 00:30:00+00:00', '["file:///w/one"]', 'CASCADE_RUN_STATUS_IDLE', '', 0, 0, 0)`,
    `INSERT INTO conversation_summaries VALUES ('two', '', 'Only a preview', '2026-12-01 10:00:00+00:00', '', '[]', 'CASCADE_RUN_STATUS_RUNNING', '', 0, 0, 0)`,
    `INSERT INTO conversation_summaries VALUES ('three', '', '', 'garbage', '2026-12-01 09:00:00+00:00', 'bad', '', '', 0, 0, 1)`,
    `INSERT INTO conversation_summaries VALUES ('sub', 'S', '', '2026-12-02 00:31:52+00:00', '', '[]', '', 'one', 1, 0, 0)`,
    `INSERT INTO conversation_summaries VALUES ('dead', 'D', '', '2026-12-02 00:31:52+00:00', '', '[]', '', '', 0, 1, 0)`,
    `INSERT INTO conversation_summaries VALUES ('', 'No id', '', '2026-12-02 00:31:52+00:00', '', '[]', '', '', 0, 0, 0)`,
    `INSERT INTO conversation_summaries VALUES ('zero', '', '', 'x', 'y', '[]', '', '', 0, 0, 0)`,
  ]);
  const cap = antigravityNativeSessions({ file });
  assert.equal(cap.family, 'acp:antigravity');
  assert.equal(cap.label, 'Antigravity');
  const { sessions } = await cap.list();
  assert.deepEqual(
    sessions.map((s) => s.id),
    ['one', 'two', 'three', 'zero'],
  );
  assert.deepEqual(sessions[3], { id: 'zero', createdAt: 0, updatedAt: 0 });
  assert.equal(sessions[0]!.createdAt, Date.parse('2026-12-02T00:30:00Z'));
  assert.equal(sessions[2]!.updatedAt, Date.parse('2026-12-01T09:00:00Z'), 'a time it cannot read stays the other one');
  const titles = await cap.titles(['one', 'two', 'three']);
  assert.deepEqual(titles.get('one'), { title: 'Fix it', folder: '/w/one' });
  assert.deepEqual(titles.get('two'), { title: 'Only a preview' });
  assert.deepEqual(titles.get('three'), { format: 'unknown' });
  const live = await cap.live();
  assert.deepEqual(
    [...live!].map(([id, v]) => [id, v.busy]),
    [
      ['one', false],
      ['two', true],
      ['three', true],
      ['zero', false],
    ],
  );
  assert.deepEqual((await antigravityNativeSessions({ file: path.join(dir(), 'none.db') }).list()).sessions, []);
});
