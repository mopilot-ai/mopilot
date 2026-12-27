// Moving a chat to another project in main: what refuses it, what its record says afterwards on each kind of agent, and that a failure leaves it where it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup, message } from './support/acp-switch-world.ts';
import { waitFor } from './support/waitFor.ts';
import { TO, world } from './support/chat-move-world.ts';

const require = createRequire(import.meta.url);
const { createChatMove, copiers, busyReason, leftBehind } = require('../electron/session/chatMove.cjs');
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { addGuard, addHook } = require('../electron/session/hookChain.cjs');
const { HandoffTooLarge } = require('../shared/handoff.mjs');

test('each thing that runs in a chat refuses the move with its own reason', () => {
  assert.equal(busyReason({ turn: 'crashed', queue: [] }), null);
  assert.equal(busyReason({ turn: 'idle', tasks: [{ status: 'completed' }], backgroundWork: { shells: 0, agents: 0 } }), null);
  assert.equal(busyReason({ turn: 'running' }), 'Wait for the turn to finish');
  assert.equal(busyReason({ turn: 'awaitingUser' }), 'Wait for the turn to finish');
  assert.equal(busyReason({ pendingSwitch: {} }), 'Send or undo the agent switch first');
  assert.equal(busyReason({ switching: {} }), 'Send or undo the agent switch first');
  for (const s of [
    { tasks: [{ status: 'running' }] },
    { backgroundWork: { shells: 1 } },
    { backgroundWork: { agents: 1 } },
    { lateWork: {} },
  ])
    assert.equal(busyReason(s), 'Wait for its background work to finish');
  assert.equal(busyReason({ runningElsewhere: true }), 'Another app is running a turn here');
});

test('a chat that may never move, a folder that is gone and a busy chat are refused and nothing changes', async (t) => {
  const away = world(t, 'codex', { remote: true });
  assert.equal(away.mover.preview('chat').blocked, 'A chat on another computer stays in its folder');
  const own = world(t, 'codex', { runner: { workspaceOf: () => '/momo' } });
  assert.equal(own.mover.preview('chat').blocked, 'This chat always works in its own folder');
  const momo = world(t);
  momo.chats.patchMeta('chat', { momo: 'main' });
  assert.equal(momo.mover.preview('chat').blocked, 'This chat always works in its own folder');
  assert.equal(world(t, 'terminal:claude').mover.preview('chat').blocked, 'A terminal chat stays in its folder');

  const w = world(t);
  const before = JSON.stringify(w.record());
  w.session.turn = 'running';
  assert.deepEqual(w.mover.preview('chat'), { blocked: 'Wait for the turn to finish', handoff: false });
  assert.deepEqual(await w.mover.move('chat', TO), { ok: false, error: 'Wait for the turn to finish' });
  w.session.turn = 'idle';
  w.session.queue = [{}];
  assert.equal(w.mover.preview('chat').blocked, 'Send or remove the queued message first');
  w.session.queue = [];
  const gone = { ok: false, error: "That project's folder isn't there" };
  assert.deepEqual(await w.mover.move('chat', { ...TO, cwd: 'relative' }), gone);
  assert.deepEqual(await w.mover.move('chat', { ...TO, cwd: path.join(os.tmpdir(), 'no-such-folder-here') }), gone);
  const file = path.join(os.tmpdir(), `chat-move-file-${process.pid}`);
  fs.writeFileSync(file, '');
  t.after(() => fs.rmSync(file, { force: true }));
  assert.deepEqual(await w.mover.move('chat', { ...TO, cwd: file }), gone);
  assert.equal(JSON.stringify(w.record()), before);
});

test('a session its agent can copy goes on as the copy, with every turn in place and one line about the move', async (t) => {
  const w = world(t);
  assert.deepEqual(w.mover.preview('chat'), { blocked: null, handoff: false });
  assert.deepEqual(await w.mover.move('chat', TO), { ok: true });
  const r = w.record();
  assert.deepEqual(
    r.segments.map((s: any) => [s.nativeId, s.start, s.count]),
    [
      ['old', 0, 0],
      ['copied', 0, null],
    ],
  );
  assert.equal(r.meta.projectId, 'p2');
  const { ran, ...movedTo } = r.meta.movedTo;
  assert.deepEqual(movedTo, { cwd: TO.cwd, left: ['old'], context: null });
  assert.deepEqual(
    ran.map((x: any) => x.cwd),
    ['/work/alpha'],
  );
  assert.deepEqual([r.meta.notes[0].text, r.meta.notes[0].turnId, r.meta.notes[0].turn], ['Moved from Alpha to Beta', 't2', 1]);
  assert.equal(leftBehind(r, r.segments[0]), true);
  assert.equal(leftBehind(r, r.segments[1]), false);
  assert.equal(leftBehind(undefined, r.segments[0]), false);
  assert.deepEqual(w.log, [
    ['copy', 'old', TO.cwd],
    ['claim', 'copied'],
    ['invalidate'],
    ['ended', 'codex:old', 'codex:copied'],
    ['changed'],
  ]);
  // a second move keeps what the first one left
  assert.deepEqual(await w.mover.move('chat', { ...TO, projectId: 'p1' }), { ok: true });
  assert.deepEqual(w.record().meta.movedTo.left, ['old', 'copied']);
  assert.equal(w.record().meta.notes.length, 2);
});

test('a copied part keeps the divider it came in with, and a chat with no turns gets a new session and no line', async (t) => {
  const w = world(t);
  const handoff = { mode: 'auto', tokens: 1, text: 'from claude' };
  w.chats.commit({ ...w.record(), segments: [{ ...w.record().segments[0], handoff }] });
  await w.mover.move('chat', TO);
  assert.deepEqual(w.record().segments[1].handoff, handoff);

  const empty = world(t, 'claude', { turns: 0 });
  assert.deepEqual(await empty.mover.move('chat', TO), { ok: true });
  assert.deepEqual(empty.record().meta.movedTo.context, null);
  assert.deepEqual(empty.record().meta.notes, []);
  assert.deepEqual(empty.log[0], ['start', TO.cwd]);
});

test('an agent with no copy, or a session the chat came back to, starts anew and is owed the conversation', async (t) => {
  const w = world(t, 'acp:kimi');
  w.chats.commit({ ...w.record(), segments: [{ ...w.record().segments[0], model: null }] });
  assert.deepEqual(w.mover.preview('chat'), { blocked: null, handoff: true });
  assert.deepEqual(await w.mover.move('chat', TO), { ok: true });
  assert.deepEqual(
    w.record().segments.map((s: any) => [s.nativeId, s.start, s.count]),
    [
      ['old', 0, 2],
      ['new', 2, null],
    ],
  );
  assert.deepEqual(w.record().meta.movedTo.context, { key: 'acp:kimi:new', text: 'THE CONVERSATION' });

  const back = world(t);
  const one = back.record().segments[0];
  back.chats.commit({
    ...back.record(),
    segments: [
      { ...one, count: 1 },
      { ...one, kind: 'claude', nativeId: 'c', start: 1, count: 0 },
      { ...one, start: 1 },
    ],
  });
  assert.equal(back.mover.preview('chat').handoff, true);
});

test('a move that fails half way leaves the chat in its old project, the new session let go', async (t) => {
  const failing = async (o: any, kind = 'codex') => {
    const w = world(t, kind, o);
    const before = JSON.stringify(w.record());
    const out = await w.mover.move('chat', TO);
    return { w, out, same: JSON.stringify(w.record()) === before };
  };
  const copy = await failing({ copy: { codex: async () => Promise.reject(new Error('no rollout')) } });
  assert.deepEqual([copy.out, copy.same], [{ ok: false, error: 'no rollout' }, true]);
  const unread = await failing({ runner: { chatTurns: async () => ({ segs: [], failed: [{}], turns: [] }) } });
  assert.deepEqual([unread.out.error, unread.same], ["Part of this chat's history can't be read right now", true]);
  const long = await failing({ runner: { handoff: async () => Promise.reject(new HandoffTooLarge(9, 1)) } }, 'acp:kimi');
  assert.deepEqual([long.out.error, long.same], ['This chat is too long to hand over', true]);
  assert.deepEqual(long.w.log.slice(-2), [
    ['unclaim', 'acp:kimi:new'],
    ['remove', 'acp:kimi:new'],
  ]);
});

test('an agent that never answers does not hold the chat: the move is given up, and what it makes later goes', async (t) => {
  let answer!: () => void;
  const w = world(t, 'acp:gemini', {
    limitMs: 20,
    runner: {
      startNative: async (_c: string, _k: string, _cwd: string, _m: any, claimed: string[]) => {
        await new Promise<void>((r) => (answer = r));
        claimed.push('acp:gemini:late');
        return { nativeId: 'late', fresh: false };
      },
    },
  });
  const before = w.record();
  assert.deepEqual(await w.mover.move('chat', TO), { ok: false, error: "acp:gemini didn't answer. The chat stays where it was" });
  assert.deepEqual(w.record(), before);
  assert.equal(w.mover.preview('chat').blocked, null, 'the chat is free again');
  answer();
  await waitFor(() => w.log.some(([what, key]) => what === 'remove' && key === 'acp:gemini:late'), 'the late session to go');
  assert.deepEqual(w.record(), before);
});

test('what changes while the new session is made, or a record that will not save, keeps the chat where it was', async (t) => {
  let release: ((id: string) => void) | undefined;
  const w = world(t, 'codex', { copy: { codex: () => new Promise((r) => (release = r)) } });
  const asked = async () => {
    await waitFor(() => release, 'the copy to be asked for');
    const give = release!;
    release = undefined;
    return give;
  };
  const moving = w.mover.move('chat', TO);
  assert.equal(w.mover.preview('chat').blocked, 'Its folder is being changed. Try again in a moment');
  let give = await asked();
  w.session.pendingSwitch = {};
  give('copied');
  assert.deepEqual(await moving, { ok: false, error: 'Send or undo the agent switch first' });
  assert.equal(w.record().segments.length, 1);
  assert.deepEqual(w.log.at(-1), ['unclaim', 'copied']);

  w.session.pendingSwitch = null;
  const again = w.mover.move('chat', TO);
  give = await asked();
  w.chats.commit({ ...w.record(), segments: [{ ...w.record().segments[0], model: 'other' }] });
  give('copied');
  assert.deepEqual(await again, { ok: false, error: 'The chat changed while it was moving' });

  const unsaved = world(t);
  unsaved.chats.commit = () => false;
  assert.deepEqual(await unsaved.mover.move('chat', TO), { ok: false, error: "Couldn't save the chat" });
});

test('the copy of each agent: Claude Code is told the folder of its new session, Codex forks the thread there', async () => {
  const log: any[] = [];
  const copy = copiers({
    claude: {
      forkLinkedSession: async (id: string, cwd: string, o: object) => (log.push(['claude', id, cwd, o]), { sessionId: 'c2' }),
    },
    codex: () => ({ fork: async (p: any) => (log.push(['codex', p]), { thread: { id: 'x2' } }) }),
    register: (key: string, info: any) => log.push(['register', key, info]),
  });
  assert.equal(await copy.claude('c1', '/b'), 'c2');
  assert.equal(await copy.codex('x1', '/b'), 'x2');
  assert.deepEqual(log, [
    ['claude', 'c1', '/b', { keepIds: true }],
    ['register', 'claude:c2', { cwd: '/b', resume: true }],
    ['codex', { threadId: 'x1', cwd: '/b', deferGoalContinuation: true, trustFolder: true }],
  ]);
});

test('the owed conversation goes with each message of the new session until a turn that had it ends well', async (t) => {
  const w = world(t, 'acp:kimi');
  await w.mover.move('chat', TO);
  const ref = { key: 'acp:kimi:new' };
  const send = (opts: any, key = ref.key, kind = 'send') => {
    const item = { opts };
    w.mover.beforeDispatch({ chatId: 'chat', item, ref: { key }, kind });
    return item.opts.prefix;
  };
  const end = (completed: boolean) => w.mover.finished({ chatId: 'chat', completed });
  const owedStill = () => !!w.record().meta.movedTo.context;
  assert.equal(send({}), 'THE CONVERSATION');
  assert.equal(send({ prefix: 'the issue' }), 'THE CONVERSATION\n\nthe issue');
  assert.equal(send({ prefix: 'THE CONVERSATION' }), 'THE CONVERSATION');
  // a steer joins the turn that has it
  assert.equal(send({}, ref.key, 'steer'), undefined);
  // signed out, out of quota or stopped: Retry carries it again
  end(false);
  assert.equal(owedStill(), true);
  assert.equal(send({}, ref.key, 'steer'), 'THE CONVERSATION');
  // a compaction carries nothing, so its end proves nothing
  assert.equal(send({ compact: true }), undefined);
  end(true);
  assert.equal(owedStill(), true);
  assert.equal(send({}, 'claude:other'), undefined);
  end(true);
  assert.equal(owedStill(), true);
  assert.equal(w.mover.beforeDispatch({ chatId: 'unknown', item: { opts: {} }, ref }), undefined);
  world(t, 'acp:kimi').mover.finished({ chatId: 'chat', completed: true });
  assert.equal(send({}), 'THE CONVERSATION');
  end(true);
  assert.equal(owedStill(), false);
  assert.equal(send({}), undefined);
});

test('an ACP agent answers from a new session in the new folder, given the conversation with that message', async (t) => {
  const s = setup(t);
  const mover = createChatMove({
    runner: () => s.runner,
    chats: () => s.chats,
    controller: () => s.controller,
    copy: {},
    isFolder: () => true,
  });
  addGuard(s.controller, 'beforeDispatch', mover.beforeDispatch);
  addHook(s.controller, 'onFinished', mover.finished);
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({
    ...s.chats.record('chat'),
    segments: [{ kind: 'acp:opencode', nativeId: 'first', instance: null, provider: null, model: '', start: 0, count: null }],
  });
  const settled = () => waitFor(() => s.state.get('chat')?.turn !== 'running', 'the turn to end');
  await s.host.ensure('acp:opencode:first', { cwd: '/work/alpha', chatId: 'chat' });
  assert.equal((await s.controller.send('chat', { ...message('one'), text: 'remember KEPT-1' }, null, true)).action, 'started');
  await settled();
  assert.deepEqual(await mover.move('chat', { ...TO, cwd: '/work/beta' }), { ok: true });
  const made = s.sp.procs.flatMap((p: any) => p.received).filter((m: any) => m.method === 'session/new');
  assert.equal(made.at(-1).params.cwd, '/work/beta');
  assert.equal((await s.controller.send('chat', { ...message('two'), text: 'and now' }, null, true)).action, 'started');
  await settled();
  const prompt = s.sp.procs.flatMap((p: any) => p.received).filter((m: any) => m.method === 'session/prompt');
  assert.match(JSON.stringify(prompt.at(-1).params.prompt), /KEPT-1/);
  assert.equal(s.chats.record('chat').meta.movedTo.context, null);
});

test('the window asks through IPC, which hooks the controller it was given', async (t) => {
  const w = world(t);
  const handlers: Record<string, any> = {};
  const controller: any = { remote: {}, state: { get: () => w.session }, drain() {} };
  const live = {
    controller,
    switchRunner: w.runner,
    chats: w.chats,
    codex: { fork: async () => ({ thread: { id: 'x2' } }) },
    claudeTurns: { registerSession() {} },
  };
  const listeners: Record<string, any> = {};
  const ipc = (h: Record<string, any>) => ({
    handle: (name: string, fn: any) => (h[name] = fn),
    on: (name: string, fn: any) => (listeners[name] = fn),
  });
  register(ipc(handlers) as any, { live, claude: { scheduled: () => false, chatMoved() {} } } as any);
  assert.equal(typeof controller.beforeDispatch, 'function');
  assert.equal(typeof controller.onFinished, 'function');
  const asked: string[] = [];
  t.mock.method(require('../electron/platform/pty.cjs'), 'runningFor', (id: string) => (asked.push(id), ['node']));
  assert.deepEqual(handlers['chats:movePreview']({}, 'chat'), { blocked: null, handoff: false, commands: ['node'], servers: [] });
  assert.deepEqual(asked, ['chat']);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  assert.equal(w.record().segments.at(-1).nativeId, 'x2');
  assert.deepEqual(await handlers['chats:move']({}, 7, undefined), { ok: false, error: "That project's folder isn't there" });
  // Claude Code's copy is told its folder through the adapter's turns
  const c = world(t, 'claude');
  const told: any[] = [];
  const claudeHandlers: Record<string, any> = {};
  register(
    ipc(claudeHandlers) as any,
    {
      live: {
        ...live,
        controller: { remote: {}, state: { get: () => c.session }, drain() {} },
        switchRunner: c.runner,
        chats: c.chats,
        claudeTurns: { registerSession: (key: string) => told.push(key) },
      },
      claude: { forkLinkedSession: async () => ({ sessionId: 'c2' }), scheduled: () => false, chatMoved() {} },
    } as any,
  );
  assert.deepEqual(await claudeHandlers['chats:move']({}, 'chat', TO), { ok: true });
  assert.deepEqual(told, ['claude:c2']);
  controller.remote.owns = () => true;
  assert.match(handlers['chats:movePreview']({}, 'chat').blocked, /another computer/);
  // before the controller is open there is nothing to hold
  register({ handle() {}, on() {} } as any, { live: {}, claude: {} } as any);
});
