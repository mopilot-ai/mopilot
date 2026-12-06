// A Claude session made but never started, forgotten by a restart (a harness switch's new segment, a new bot chat): its next turn starts it fresh in its chat's own folder instead of resuming into "No conversation found" on every message (electron/harness/claude/forgottenSession.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/controller/fixture';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { startForgotten } = require('../electron/harness/claude/forgottenSession.cjs');
const { freshSessions } = require('../electron/harness/claude/freshSessions.cjs');
const { adapterSettings } = require('../electron/session/adapterSettings.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');

const ref = { key: 'claude:s1', id: 's1' };

/** The adapter's parts startForgotten reads; each probe can be set per case. */
function fakeAdapter(o: { live?: boolean; transcript?: boolean; workspace?: string | null; hasTranscript?: boolean } = {}) {
  const adapter: any = Object.create(ClaudeAdapter.prototype);
  adapter.sessions = new Map();
  adapter.fresh = freshSessions(null);
  adapter.workspaceOf = () => (o.workspace === undefined ? '/bots/molly' : o.workspace);
  adapter.api = {
    isLive: () => !!o.live,
    ...(o.hasTranscript === false ? {} : { hasTranscript: async () => !!o.transcript }),
  };
  return adapter;
}

test('a forgotten, never-started session with a known folder is registered fresh there', async () => {
  const adapter = fakeAdapter();
  assert.equal(await startForgotten(adapter, 'chat-1', ref), true);
  assert.deepEqual(adapter.sessions.get(ref.key), { cwd: '/bots/molly', ephemeral: false, forkFrom: null, fresh: true });
  assert.equal(adapter.isFresh(ref.key), true);
});

test('a session that is registered, live, has a transcript or has no known folder keeps resuming', async () => {
  const registered = fakeAdapter();
  registered.registerSession(ref.key, { cwd: '/w', resume: true });
  assert.equal(await startForgotten(registered, 'chat-1', ref), false);
  assert.equal(registered.sessions.get(ref.key).fresh, false);

  assert.equal(await startForgotten(fakeAdapter({ live: true }), 'chat-1', ref), false);
  assert.equal(await startForgotten(fakeAdapter({ transcript: true }), 'chat-1', ref), false);
  // an ordinary chat: only its transcript knew its folder, so it is never started somewhere else
  for (const workspace of [null, '']) {
    const none = fakeAdapter({ workspace });
    assert.equal(await startForgotten(none, 'chat-1', ref), false);
    assert.equal(none.sessions.has(ref.key), false);
  }
  // an api without the transcript probe says nothing
  assert.equal(await startForgotten(fakeAdapter({ hasTranscript: false }), 'chat-1', ref), false);
});

test('a session a window registers or a CLI starts while the transcript is looked for is left as it is', async () => {
  const adapter = fakeAdapter();
  adapter.api.hasTranscript = async () => {
    adapter.registerSession(ref.key, { cwd: '/w', resume: true });
    return false;
  };
  assert.equal(await startForgotten(adapter, 'chat-1', ref), false);
  assert.deepEqual(adapter.sessions.get(ref.key), { cwd: '/w', ephemeral: false, forkFrom: null, fresh: false });

  let live = false;
  const started = fakeAdapter();
  started.api.isLive = () => live;
  started.api.hasTranscript = async () => ((live = true), false);
  assert.equal(await startForgotten(started, 'chat-1', ref), false);
  assert.equal(started.sessions.has(ref.key), false);
});

/** The controller with a real Claude adapter over a session no CLI holds and no transcript names. */
function forgottenChat(chat: string, workspace: string | null) {
  const fx = setup();
  const api: any = {
    isLive: () => false,
    hasTranscript: async () => false,
    sessionCwd: async () => null,
    accounts: () => ({ active: 'default', accounts: [{ id: 'default', loggedIn: true }] }),
    metered: () => false,
  };
  const adapter = new ClaudeAdapter({
    api,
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
    workspaceOf: (chatId: string) => (chatId === chat ? workspace : null),
  });
  fx.c.claudeTurns = adapter;
  return { ...fx, adapter };
}

/** The session options of the first send to the CLI. */
const sentOptions = (claudeSends: any[]) => claudeSends[0].find((a: any) => a && typeof a === 'object' && 'sessionId' in a);

test("a bot chat's forgotten session starts fresh in the bot's home on its next message", async () => {
  const chat = 'claude:bot1';
  const { c, claudeSends } = forgottenChat(chat, '/bots/molly');
  c.send(chat, { id: 'm1', text: 'hello', opts: { human: true } }, 1);
  await waitFor(() => claudeSends.length > 0, 'the send to the CLI');
  const opts = sentOptions(claudeSends);
  assert.equal(opts.sessionId, 'bot1');
  assert.equal(opts.resume, false);
  assert.equal(opts.cwd, '/bots/molly');
});

test('an ordinary chat whose folder only its transcript knew still resumes, as before', async () => {
  const chat = 'claude:plain1';
  const { c, claudeSends } = forgottenChat(chat, null);
  c.send(chat, { id: 'm1', text: 'hello', opts: { human: true } }, 1);
  await waitFor(() => claudeSends.length > 0, 'the send to the CLI');
  const opts = sentOptions(claudeSends);
  assert.equal(opts.resume, true);
  assert.equal(opts.cwd, '/Users/someone');
});

test("a session's folder falls back to its chat's own when neither its registration nor its transcript names one", async () => {
  const { adapter } = forgottenChat('claude:bot2', '/bots/molly');
  assert.equal(await adapter.cwdOf({ key: 'claude:bot2', id: 'bot2' }), '/bots/molly');
  assert.equal(await adapter.cwdOf({ key: 'claude:other', id: 'other' }), null);
  adapter.registerSession('claude:bot2', { cwd: '/registered' });
  assert.equal(await adapter.cwdOf({ key: 'claude:bot2', id: 'bot2' }), '/registered');
  // an adapter told no chatOf names no chat's folder
  const bare: any = Object.create(ClaudeAdapter.prototype);
  bare.sessions = new Map();
  bare.api = { sessionCwd: async () => null };
  bare.workspaceOf = () => '/never';
  assert.equal(await bare.cwdOf({ key: 'claude:x', id: 'x' }), null);
});

test('an adapter made without workspaceOf knows no chat folder', () => {
  const adapter = new ClaudeAdapter({ api: {}, state: { get: () => ({}) }, prefs: () => ({}) });
  assert.equal(adapter.workspaceOf('claude:x'), null);
});

test("main's chat folder is MoMo's workspace, else a bot's home, read when asked", () => {
  const live: any = { chats: { records: new Map() } };
  const { workspaceOf } = adapterSettings(live);
  // neither service is up yet
  assert.equal(workspaceOf('momo-1'), null);
  live.switchRunner = { workspaceOf: (id: string) => (id === 'momo-1' ? '/momo' : null) };
  live.molly = { workspaceOf: (id: string) => (id === 'bot-1' ? '/bots/molly' : null) };
  assert.equal(workspaceOf('momo-1'), '/momo');
  assert.equal(workspaceOf('bot-1'), '/bots/molly');
  assert.equal(workspaceOf('plain'), null);
});
