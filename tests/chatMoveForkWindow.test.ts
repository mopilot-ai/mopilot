// Forking a chat that was moved to another project: the fork works in the new folder, its earlier turns stay where they ran,
// and a later switch never resumes a session left behind. The window's fork runs over main's real move, store and IPC.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { called, fx, reset } from './support/harness-logic-fakes.ts';
import { setup } from './support/acp-switch-world.ts';
import { TO } from './support/chat-move-world.ts';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { leftBehind } = require('../electron/session/chatMove.cjs');
const { performContinue } = require('../electron/session/switchContinue.cjs');
const { OwnershipStore } = require('../electron/host/ownership.cjs');
const { forkSwitchedChat } = await import('../src/session/harness/forkSwitched.ts');

const OLD = '/work/alpha';
const rename = async () => {};
const seg = (kind: string, nativeId: string, start: number, count: number | null) => ({
  kind,
  nativeId,
  instance: null,
  provider: null,
  model: '',
  start,
  count,
});
const said = (id: string) => ({
  id,
  status: 'completed',
  items: [{ type: 'userMessage', id: `u-${id}`, content: [{ type: 'text', text: `WORD-${id}` }] }],
});

/** the folder of each session, as its harness would answer */
let folders: Record<string, string> = {};
let handlers: Record<string, any> = {};
beforeEach(() => {
  reset();
  folders = {};
  handlers = {};
});

/** A saved chat over a real store and SwitchRunner, moved by main's IPC, as the window then holds it. */
async function moved(t: any, segments: any[], turns = 2) {
  const s = setup(t);
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({ ...s.chats.record('chat'), segments });
  const all = Array.from({ length: turns }, (_, i) => said(`t${i + 1}`));
  s.runner.chatTurns = async (id: string) => ({
    segs: s.chats.record(id).segments.map((x: any) => ({ ...x })),
    cwd: OLD,
    failed: [],
    turns: all,
  });
  for (const x of segments) folders[x.nativeId] = OLD;
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => ({ turn: 'idle', queue: [], tasks: [] }) }, drain() {} },
        switchRunner: s.runner,
        chats: s.chats,
        codex: {
          fork: async (p: any) => ((folders.copied = p.cwd), { thread: { id: 'copied' } }),
          request: async () => ({ goal: null }),
        },
        claudeTurns: { registerSession() {} },
      },
      claude: {
        forkLinkedSession: async (_id: string, cwd: string) => ((folders.copied = cwd), { sessionId: 'copied' }),
        scheduled: () => false,
        chatMoved() {},
      },
    } as any,
  );
  return s;
}

/** The window's copy of the chat, and its stand-ins for the harness forks: each answers the folder its session runs in. */
function inWindow(s: any) {
  const view = s.chats.get('chat');
  fx.state.segments.chat = view.segments;
  const at = view.meta.movedTo;
  if (at) fx.state.chatMoved = { chat: { cwd: at.cwd, ran: at.ran } };
  fx.state.threads.chat = { id: 'chat', cwd: at?.cwd ?? OLD, name: 'a chat', projectId: TO.projectId };
  fx.native.codex = {
    fork: async (p: any) => {
      fx.calls.push(['codex.fork', [p]]);
      const id = `${p.threadId}-fork`;
      folders[id] = p.cwd ?? folders[p.threadId];
      return { thread: { id, cwd: folders[id] } };
    },
  };
  fx.native.claude = {
    fork: async (...a: any[]) => {
      fx.calls.push(['claude.fork', a]);
      const [sid, , , cwd] = a;
      folders[`${sid}-fork`] = cwd ?? folders[sid];
      return { sessionId: `${sid}-fork` };
    },
    discardFork: async (sid: string) => void fx.calls.push(['claude.discard', [sid]]),
  };
  fx.native.chats = { forkMoved: async (...a: unknown[]) => handlers['chats:forkMoved']({}, ...a) };
}

/** Fork in the window, then save what its store holds as boot.ts does. */
async function forkIt(s: any, turnId?: string) {
  const id = await forkSwitchedChat('chat', turnId, rename);
  if (id && fx.state.segments[id]) s.chats.setSegments(id, fx.state.segments[id]);
  return id!;
}
const row = () => called('upsertThread')[0][0];
const lastSession = (s: any, id: string) => s.chats.record(id).segments.at(-1).nativeId;

test('the fork of a moved Codex chat is filed and runs in the new folder, and keeps where earlier turns ran', async (t) => {
  const s = await moved(t, [seg('codex', 'x1', 0, null)]);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  inWindow(s);
  const id = await forkIt(s);
  assert.equal(id, 'x1-fork');
  // the row is what `!` commands, links and the Git panel read
  assert.equal(row().cwd, TO.cwd);
  assert.equal(folders[lastSession(s, id)], TO.cwd);
  const { movedTo } = s.chats.record(id).meta;
  assert.deepEqual(movedTo, { cwd: TO.cwd, left: ['x1-fork'], context: null, ran: s.chats.record('chat').meta.movedTo.ran });
  assert.equal(movedTo.ran[0].cwd, OLD);
});

test('the fork of a moved Claude Code chat copies the running session into the new folder', async (t) => {
  const s = await moved(t, [seg('claude', 'c1', 0, null)]);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  inWindow(s);
  const id = await forkIt(s);
  assert.deepEqual(called('claude.fork'), [
    ['c1', null, true],
    ['copied', null, true, TO.cwd],
  ]);
  assert.equal(row().cwd, TO.cwd);
  const record = s.chats.record(id);
  assert.equal(leftBehind(record, record.segments[0]), true);
  assert.equal(leftBehind(record, record.segments[1]), false);
});

test('a switch back in the fork of a moved chat hands the chat over instead of resuming the session in the old folder', async (t) => {
  const s = await moved(t, [seg('claude', 'c1', 0, 1), seg('codex', 'x1', 1, null)]);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  inWindow(s);
  const id = await forkIt(s);
  const out = await s.runner.perform(id, { harness: 'claude', model: '', modelLabel: '', mode: 'auto' }, null);
  assert.equal(out.ready, true);
  assert.notEqual(lastSession(s, id), 'c1-fork');
  assert.match(out.prefix, /WORD-t1/);
});

test('a fork from before the move runs in the new folder, though its session was left in the old one', async (t) => {
  // the chat came back to Codex, so the move gave it a session of its own; the fork point is before that
  const back = [seg('codex', 'x1', 0, 1), seg('claude', 'c1', 1, 1), seg('codex', 'x1', 2, null)];
  const s = await moved(t, back, 3);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  inWindow(s);
  fx.state.runtime.chat = { turns: ['t1', 't2', 't3'].map(said) };
  const id = await forkIt(s, 't1');
  assert.deepEqual(called('codex.fork'), [
    [{ threadId: 'x1', excludeTurns: true, deferGoalContinuation: true, lastTurnId: 't1', cwd: TO.cwd, trustFolder: true }],
  ]);
  assert.equal(row().cwd, TO.cwd);
  assert.deepEqual(s.chats.record(id).meta.movedTo, { cwd: TO.cwd, left: [], context: null, ran: s.chats.record('chat').meta.movedTo.ran });
});

test('the fork of a moved chat that came back from a machine to another folder runs in that folder', async (t) => {
  const s = await moved(t, [seg('codex', 'x1', 0, null)]);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-fork-back-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const owners = new OwnershipStore(path.join(dir, 'host-ownership.json'));
  owners.set('chat', { hostId: 'studio', ownerHostId: 'studio', epoch: 1, folder: '/srv/repo' });
  owners.set('chat', { hostId: 'local', ownerHostId: 'local', epoch: 2, folder: '/work/gamma' });
  const back = { harness: 'codex', cwd: '/work/gamma', text: 'what was said there' };
  assert.equal((await performContinue(s.runner, 'chat', back, null, [], () => {})).ready, true);
  inWindow(s);
  const id = await forkIt(s);
  assert.equal(folders[lastSession(s, id)], '/work/gamma');
  assert.equal(row().cwd, '/work/gamma');
  assert.equal(s.chats.record(id).meta.movedTo.cwd, '/work/gamma');
});

test('a fork taken before the new session was given the conversation is owed it too', async (t) => {
  const back = [seg('codex', 'x1', 0, 1), seg('claude', 'c1', 1, 1), seg('codex', 'x1', 2, null)];
  const s = await moved(t, back, 3);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  folders[lastSession(s, 'chat')] = TO.cwd;
  const owed = s.chats.record('chat').meta.movedTo.context;
  inWindow(s);
  const id = await forkIt(s);
  assert.deepEqual(s.chats.record(id).meta.movedTo.context, { key: lastSession(s, id), text: owed.text });
});

test('a fork of a moved session trusts its folder as a new chat there does, a read only one never', async (t) => {
  for (const [config, trust] of [
    [{ permission: 'read-only' }, { sandbox: 'read-only' }],
    [{ permission: 'plan', planBasePermission: 'read-only' }, { sandbox: 'read-only' }],
    [{ permission: 'default' }, { trustFolder: true }],
  ] as const) {
    reset();
    const s = await moved(t, [seg('codex', 'x1', 0, null)]);
    await handlers['chats:move']({}, 'chat', TO);
    inWindow(s);
    fx.state.chatConfig = { chat: config };
    await forkIt(s);
    const { sandbox, trustFolder } = called('codex.fork').at(-1)![0];
    assert.deepEqual({ ...(sandbox && { sandbox }), ...(trustFolder && { trustFolder }) }, trust);
  }
});

test('a fork whose record cannot be saved is not made, and its Claude Code copies go', async (t) => {
  const s = await moved(t, [seg('claude', 'c1', 0, null)]);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  inWindow(s);
  const commit = s.chats.commit.bind(s.chats);
  const failures: [() => unknown, RegExp][] = [
    [() => false, /Couldn't save the chat/],
    [
      () => {
        throw new Error('disk full');
      },
      /Couldn't save the chat/,
    ],
  ];
  for (const [fail, message] of failures) {
    s.chats.commit = fail as never;
    fx.calls.length = 0;
    assert.equal(await forkSwitchedChat('chat', undefined, rename), undefined);
    assert.deepEqual(called('claude.discard'), [['c1-fork'], ['copied-fork']]);
    assert.match(called('toast')[0][0], message);
    assert.deepEqual(called('upsertThread'), []);
  }
  s.chats.commit = commit;
  // main can't be asked at all
  fx.native.chats.forkMoved = async () => {
    throw new Error('main is busy');
  };
  fx.calls.length = 0;
  assert.equal(await forkSwitchedChat('chat', undefined, rename), undefined);
  assert.match(called('toast')[0][0], /main is busy/);
  assert.equal(called('claude.discard').length, 2);
});
