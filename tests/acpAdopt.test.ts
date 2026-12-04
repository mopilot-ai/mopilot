// Terminal chats of opencode and Antigravity put in the sidebar (electron/harness/acp/adopt.cjs), over real files in a scratch home.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const { createAdopter, ADOPTABLE } = createRequire(import.meta.url)('../electron/harness/acp/adopt.cjs');
const sqlite = createRequire(import.meta.url)('../host/src/native/acpSqlite.mjs');

const AGY = 'abcdef12-3456-7890-abcd-ef1234567890';

function world(t: any, o: { chats?: any[]; folder?: string | null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adopt-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const written: [string, any][] = [];
  const items = { append: (k: string, r: any) => written.push([k, r]), flush: async () => {} };
  let n = 0;
  const detail = (title: string | null) => ({ ...(title ? { title } : {}), ...(o.folder === null ? {} : { folder: o.folder ?? '/repo' }) });
  const rows = new Map([
    ['agy-1', { id: AGY, createdAt: 5, updatedAt: 50 }],
    ['oc-1', { id: 'ses_one123', createdAt: 0, updatedAt: 60 }],
    ['oc-2', { id: 'ses_held123', createdAt: 1, updatedAt: 40 }],
  ]);
  const cap = (family: string, ids: string[], titles: Record<string, string | null>) => ({
    family,
    list: async () => ({ sessions: ids.map((i) => [...rows.values()].find((r) => r.id === i)!), truncated: false }),
    titles: async (want: string[]) => new Map(want.filter((i) => i in titles).map((i) => [i, detail(titles[i])])),
  });
  const natives = [
    cap('acp:antigravity', [AGY], { [AGY]: 'Fix the bug' }),
    cap('acp:opencode', ['ses_one123', 'ses_held123'], { ses_one123: null, ses_held123: 'Held' }),
  ];
  const adopter = createAdopter({
    items,
    chats: async () =>
      o.chats ?? [
        { harness: 'opencode', sessionId: 'ses_held123' },
        { harness: 'opencode', sessionId: null },
      ],
    home,
    now: () => 1234,
    uuid: () => `u${++n}`,
    natives,
  });
  return { home, written, adopter };
}

function agyTranscript(home: string, id: string, lines: string[]) {
  const dir = path.join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'transcript_full.jsonl'), lines.join('\n'));
}

test('only these two harnesses have terminal chats to add', async (t) => {
  assert.deepEqual([...ADOPTABLE].sort(), ['antigravity', 'opencode']);
  const { adopter } = world(t);
  await assert.rejects(adopter.list('kimi'), /no terminal chats/);
  await assert.rejects(adopter.adopt('kimi', 'x'), /no terminal chats/);
});

test('the list leaves out sessions a MoPilot chat already holds, with titles and folders', async (t) => {
  const { adopter } = world(t);
  assert.deepEqual(await adopter.list('opencode'), [{ id: 'ses_one123', title: null, cwd: '/repo', updatedAt: 60 }]);
  assert.deepEqual(await adopter.list('antigravity'), [{ id: AGY, title: 'Fix the bug', cwd: '/repo', updatedAt: 50 }]);
  // a session its agent recorded no folder for is listed without one
  assert.deepEqual((await world(t, { folder: null }).adopter.list('antigravity'))[0].cwd, null);
  const none = createAdopter({ items: {}, chats: async () => [], natives: [] });
  assert.deepEqual(await none.list('opencode'), []);
});

test('Antigravity: adopting writes the session, a title and the turns', async (t) => {
  const { home, written, adopter } = world(t);
  agyTranscript(home, AGY, [
    JSON.stringify({
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: '2026-11-30T12:00:00Z',
      content: '<USER_REQUEST>\nhi\n</USER_REQUEST>',
    }),
    JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-30T12:00:05Z', content: 'hello' }),
  ]);
  const key = await adopter.adopt('antigravity', AGY);
  assert.equal(key, 'acp:antigravity:u1');
  assert.deepEqual(written[0], [key, { t: 'session', harness: 'antigravity', sessionId: AGY, cwd: '/repo', at: 5 }]);
  assert.deepEqual(written[1], [key, { t: 'title', name: 'Fix the bug', auto: true, at: 1234 }]);
  assert.deepEqual(
    written.slice(2).map(([, r]) => r.t),
    ['user', 'update', 'end'],
  );
});

test('opencode: its message and part tables, and a title from the first message when it has none', async (t) => {
  const { home, written, adopter } = world(t);
  const dir = path.join(home, '.local', 'share', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'opencode.db'));
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.exec('CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)');
  db.prepare('INSERT INTO message VALUES (?,?,?,?)').run('m1', 'ses_one123', 1_700_000_000_000, JSON.stringify({ role: 'user' }));
  db.prepare('INSERT INTO part VALUES (?,?,?,?,?)').run('p1', 'm1', 'ses_one123', 1, JSON.stringify({ type: 'text', text: 'first words' }));
  db.close();
  const key = await adopter.adopt('opencode', 'ses_one123');
  assert.equal(written[1][1].name, 'first words');
  assert.deepEqual(
    written.slice(2).map(([, r]) => r.t),
    ['user', 'end'],
  );
  assert.ok(key.startsWith('acp:opencode:'));
});

test('an adoption that cannot be done says why and writes nothing', async (t) => {
  const { home, written, adopter } = world(t);
  await assert.rejects(adopter.adopt('antigravity', '../etc'), /Not a session/);
  await assert.rejects(adopter.adopt('antigravity', 'gone-session-id'), /no longer there/);
  await assert.rejects(adopter.adopt('antigravity', AGY), /can't be read/);
  agyTranscript(home, AGY, ['{"source":"MODEL"}']);
  await assert.rejects(adopter.adopt('antigravity', AGY), /can't be read/);
  const lost = world(t, { folder: null });
  await assert.rejects(lost.adopter.adopt('antigravity', AGY), /no folder/);
  const rel = world(t, { folder: 'relative/dir' });
  await assert.rejects(rel.adopter.adopt('antigravity', AGY), /no folder/);
  const noCap = createAdopter({ items: {}, chats: async () => [], natives: [] });
  await assert.rejects(noCap.adopt('opencode', 'ses_one123'), /no longer there/);
  // no database at all: the opencode reader finds nothing
  await assert.rejects(adopter.adopt('opencode', 'ses_one123'), /can't be read/);
  assert.deepEqual(written, []);
});

test('the real Host listers are the default and a missing database lists nothing', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adopt-real-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const real = createAdopter({ items: {}, chats: async () => [], home });
  // no agent database in this scratch home: the Host's own adapters read it as empty
  assert.deepEqual(await real.list('opencode'), []);
  assert.equal(typeof sqlite.acpNative, 'function');
});
