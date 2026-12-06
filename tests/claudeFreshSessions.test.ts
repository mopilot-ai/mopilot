// The Claude sessions no message has started are kept in a file, so a restart still starts each fresh in its folder (any chat, on the app or a Host), and a harness switch's record reaches the first message of the session it switched to even when the message that carried it was lost (electron/harness/claude/freshSessions.cjs, forgottenSession.cjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup } from './support/controller/fixture';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { freshSessions, KEEP_MS } = require('../electron/harness/claude/freshSessions.cjs');
const { settleRestored, withHandoff, markStarted } = require('../electron/harness/claude/forgottenSession.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');
const { adapterSettings } = require('../electron/session/adapterSettings.cjs');
const { recentIgnored } = require('../electron/ignored.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-fresh-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fileFor = () => path.join(tmp, `fresh-${++n}.json`);
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const info = (o: any = {}) => ({ cwd: '/w', ephemeral: false, forkFrom: null, fresh: true, ...o });

test('a session no message started is kept, comes back fresh and restored, and is forgotten once started', () => {
  const file = fileFor();
  const a = freshSessions(file, () => 1000);
  a.keep('claude:s1', info({ forkFrom: 'p1' }));
  assert.deepEqual(read(file), { 'claude:s1': { cwd: '/w', forkFrom: 'p1', at: 1000 } });
  const b = freshSessions(file, () => 2000);
  assert.deepEqual([...b.restore()], [['claude:s1', { cwd: '/w', ephemeral: false, forkFrom: 'p1', fresh: true, restored: true }]]);
  b.started('claude:s1');
  assert.deepEqual(read(file), {});
  // started again, or never kept: nothing is written
  fs.rmSync(file);
  b.started('claude:s1');
  assert.equal(fs.existsSync(file), false);
});

test('only a fresh session with a folder that outlives this run is kept', () => {
  const file = fileFor();
  const s = freshSessions(file);
  s.keep('claude:e', info({ ephemeral: true }));
  s.keep('claude:n', info({ cwd: null }));
  s.keep('claude:r', info({ fresh: false }));
  assert.equal(fs.existsSync(file), false);
  // without a file nothing is written and nothing comes back
  const none = freshSessions(null);
  none.keep('claude:x', info());
  none.started('claude:x');
  assert.equal(none.restore().size, 0);
});

test('a kept file drops what is too old or malformed, and a missing file reads empty', () => {
  const file = fileFor();
  fs.writeFileSync(
    file,
    JSON.stringify({
      'claude:ok': { cwd: '/w', forkFrom: 7, at: 5000 },
      'claude:old': { cwd: '/w', at: 5000 - KEEP_MS - 1 },
      'claude:nocwd': { cwd: '', at: 5000 },
      'claude:noat': { cwd: '/w' },
      'claude:null': null,
    }),
  );
  assert.deepEqual(
    [
      ...freshSessions(file, () => 5000)
        .restore()
        .keys(),
    ],
    ['claude:ok'],
  );
  assert.equal(
    freshSessions(file, () => 5000)
      .restore()
      .get('claude:ok').forkFrom,
    null,
  );
  assert.equal(freshSessions(path.join(tmp, 'none.json')).restore().size, 0);
  fs.writeFileSync(file, '[1]');
  assert.equal(freshSessions(file).restore().size, 0);
});

test('a kept session that cannot be written is still started fresh in this run, and the failure is noted', () => {
  const s = freshSessions(path.join(tmp, 'missing-dir', 'fresh.json'));
  s.keep('claude:x', info());
  assert.ok(recentIgnored().some((e: any) => e.context === 'keep the Claude Code sessions no message has started'));
});

/** The parts of an adapter the helpers read. */
function bare(o: { transcript?: boolean; hasTranscript?: boolean; handoff?: string | null } = {}) {
  const adapter: any = Object.create(ClaudeAdapter.prototype);
  adapter.fresh = freshSessions(fileFor());
  adapter.sessions = new Map();
  adapter.api = { isLive: () => false, ...(o.hasTranscript === false ? {} : { hasTranscript: async () => !!o.transcript }) };
  adapter.handoffOf = () => (o.handoff === undefined ? null : o.handoff);
  adapter.workspaceOf = () => null;
  return adapter;
}
const ref = { key: 'claude:s1', id: 's1' };

test('a restored session is resumed when the CLI took a message for it before the app quit, else stays fresh', async () => {
  const started = bare({ transcript: true });
  started.fresh.keep(ref.key, info());
  started.sessions.set(ref.key, { ...info(), restored: true });
  await settleRestored(started, ref);
  assert.deepEqual(started.sessions.get(ref.key), { ...info(), restored: false, fresh: false });
  assert.equal(started.fresh.restore().size, 0);

  for (const adapter of [bare({ transcript: false }), bare({ hasTranscript: false })]) {
    adapter.sessions.set(ref.key, { ...info(), restored: true });
    await settleRestored(adapter, ref);
    assert.deepEqual(adapter.sessions.get(ref.key), { ...info(), restored: false, fresh: true });
  }
  // not restored, or none: nothing to settle
  const plain = bare({ transcript: true });
  plain.sessions.set(ref.key, info());
  await settleRestored(plain, ref);
  assert.deepEqual(plain.sessions.get(ref.key), info());
  await settleRestored(bare(), ref);
});

test('a window registering the session while the transcript is looked for keeps its record', async () => {
  const adapter = bare();
  adapter.sessions.set(ref.key, { ...info(), restored: true });
  adapter.api.hasTranscript = async () => {
    adapter.registerSession(ref.key, { cwd: '/new', resume: true });
    return true;
  };
  await settleRestored(adapter, ref);
  assert.deepEqual(adapter.sessions.get(ref.key), { cwd: '/new', ephemeral: false, forkFrom: null, fresh: false });
});

test("a switch's record goes on the fresh session's first message once, before what the message already carries", () => {
  const item = (opts: any = {}) => ({ id: 'm', text: 'hi', opts });
  const adapter = bare({ handoff: '<sage-handoff>record</sage-handoff>' });
  adapter.sessions.set(ref.key, info());
  assert.equal(withHandoff(adapter, 'c', ref.key, item()).opts.prefix, '<sage-handoff>record</sage-handoff>');
  assert.equal(withHandoff(adapter, 'c', ref.key, item({ prefix: 'issue' })).opts.prefix, '<sage-handoff>record</sage-handoff>\n\nissue');
  const carried = item({ prefix: '<sage-handoff>record</sage-handoff>' });
  assert.equal(withHandoff(adapter, 'c', ref.key, carried), carried);
  // a started session, an unknown one, or no record: the message is left as it is
  const plain = item();
  adapter.sessions.set(ref.key, info({ fresh: false }));
  assert.equal(withHandoff(adapter, 'c', ref.key, plain), plain);
  assert.equal(withHandoff(adapter, 'c', 'claude:other', plain), plain);
  const none = bare({ handoff: '' });
  none.sessions.set(ref.key, info());
  assert.equal(withHandoff(none, 'c', ref.key, plain), plain);
});

test('a started session is forgotten in the file even when the adapter holds no record of it', () => {
  const adapter = bare();
  adapter.fresh.keep(ref.key, info());
  markStarted(adapter, ref.key, info());
  assert.equal(adapter.sessions.has(ref.key), false);
  assert.equal(adapter.fresh.restore().size, 0);
});

/** The controller with a real Claude adapter whose kept sessions live in `file`. */
function adapterOver(file: string, o: { handoffOf?: (chatId: string, key: string) => string | null } = {}) {
  const fx = setup();
  const adapter = new ClaudeAdapter({
    api: {
      isLive: () => false,
      hasTranscript: async () => false,
      sessionCwd: async () => null,
      accounts: () => ({ active: 'default', accounts: [{ id: 'default', loggedIn: true }] }),
      metered: () => false,
    },
    state: fx.state,
    prefs: () => ({ permission: 'default' }),
    send: (chatId: string, key: string, opts: any, input: any, priority: any, meta: any) =>
      fx.c.claudeSend(chatId, key, opts, input, priority, meta),
    enqueue: () => undefined,
    chatOf: (key: string) => fx.c.chatOf(key),
    ref: (chatId: string) => fx.c.ref(chatId),
    emit: () => true,
    setGoal: () => false,
    home: '/Users/someone',
    freshFile: file,
    ...o,
  });
  fx.c.claudeTurns = adapter;
  return { ...fx, adapter };
}

test("after a restart an ordinary chat's never-started session starts fresh in its own folder, and is then forgotten", async () => {
  const file = fileFor();
  const before = adapterOver(file);
  before.adapter.registerSession('claude:plain', { cwd: '/repo' });
  assert.ok(read(file)['claude:plain']);
  // the app restarts: a new adapter over the same file
  const { c, claudeSends } = adapterOver(file);
  c.send('claude:plain', { id: 'm1', text: 'hello', opts: { human: true } }, 1);
  await waitFor(() => claudeSends.length > 0, 'the send to the CLI');
  const opts = claudeSends[0].find((a: any) => a && typeof a === 'object' && 'sessionId' in a);
  assert.equal(opts.resume, false);
  assert.equal(opts.cwd, '/repo');
  await waitFor(() => !read(file)['claude:plain'], 'the kept session forgotten');
  // a session registered to resume is never kept
  before.adapter.registerSession('claude:fork', { cwd: '/repo', resume: true });
  assert.equal(read(file)['claude:fork'], undefined);
});

test("a restarted switch's first message carries the switch's record from the chat's file", async () => {
  const { c, claudeSends } = adapterOver(fileFor(), {
    handoffOf: (_chatId: string, key: string) => (key === 'claude:sw' ? '<sage-handoff>earlier turns</sage-handoff>' : null),
  });
  c.claudeTurns.registerSession('claude:sw', { cwd: '/repo' });
  c.send('claude:sw', { id: 'm1', text: 'go on', opts: { human: true } }, 1);
  await waitFor(() => claudeSends.length > 0, 'the send to the CLI');
  assert.match(JSON.stringify(claudeSends[0]), /earlier turns/);
});

test("main's switch record and kept-sessions file come from the chats store", () => {
  const records = new Map<string, any>([
    [
      'chat',
      {
        segments: [
          { kind: 'codex', nativeId: 't1' },
          { kind: 'claude', nativeId: 's2', handoff: { text: 'rec' } },
        ],
      },
    ],
    ['bare', { segments: [{ kind: 'claude', nativeId: 's3' }] }],
  ]);
  const settings = adapterSettings({ chats: { records, dir: '/data/threads' } });
  assert.equal(settings.handoffOf('chat', 'claude:s2'), 'rec');
  assert.equal(settings.handoffOf('chat', 'claude:other'), null);
  assert.equal(settings.handoffOf('bare', 'claude:s3'), null);
  assert.equal(settings.handoffOf('gone', 'claude:x'), null);
  assert.equal(settings.freshFile(), path.join('/data', 'claude-fresh-sessions.json'));
  assert.equal(adapterSettings({ chats: { records } }).freshFile(), null);
});

test("the app asks for the adapter's settings before its chats store opens: the kept file is found when the adapter is made", () => {
  const live: any = {};
  // main.cjs reads live.chats while it loads, before startup opens the chats store
  const settings = adapterSettings(live);
  assert.equal(settings.freshFile(), null);
  live.chats = { records: new Map(), dir: path.join(tmp, 'threads') };
  const file = settings.freshFile();
  assert.equal(file, path.join(tmp, 'claude-fresh-sessions.json'));
  // the adapter resolves it when made, and keeps there
  const kept = freshSessions(settings.freshFile);
  kept.keep('claude:late', info());
  assert.ok(read(file)['claude:late']);
});
