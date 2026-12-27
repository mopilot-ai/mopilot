// The sessions a move makes and leaves: what a new one is set to, what goes when the move doesn't happen, and what a switch or a rewind may resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/acp-switch-world.ts';
import { TO, turn, world } from './support/chat-move-world.ts';

const require = createRequire(import.meta.url);
const { createChatMove } = require('../electron/session/chatMove.cjs');
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { performRestart } = require('../electron/session/switchRestart.cjs');

test('a session made for a move that does not happen is closed or deleted, whatever stopped it', async (t) => {
  const changed = world(t, 'acp:kimi');
  changed.runner.handoff = async () => ((changed.session.pendingSwitch = {}), 'text');
  assert.equal((await changed.mover.move('chat', TO)).ok, false);
  assert.deepEqual(changed.log.at(-1), ['remove', 'acp:kimi:new']);

  const full = world(t, 'acp:kimi');
  full.chats.commit = () => {
    throw new Error('disk full');
  };
  assert.deepEqual(await full.mover.move('chat', TO), { ok: false, error: "Couldn't save the chat" });
  assert.deepEqual(full.log.at(-1), ['remove', 'acp:kimi:new']);

  // a copy on disk goes too, or it would show up as a chat of its own
  const gone: string[] = [];
  for (const discard of [async (id: string) => gone.push(id), async () => Promise.reject(new Error('nothing on disk'))]) {
    const w = world(t, 'codex', { discard: { codex: discard } });
    w.chats.commit = () => false;
    assert.deepEqual(await w.mover.move('chat', TO), { ok: false, error: "Couldn't save the chat" });
  }
  assert.deepEqual(gone, ['copied']);
});

test('a `!` command running in any window holds the move, also one started while it moves', async (t) => {
  let runs = true;
  const w = world(t, 'codex', { commandRunning: () => runs });
  assert.equal(w.mover.preview('chat').blocked, 'Wait for the command to finish');
  runs = false;
  const late = world(t, 'codex', {
    commandRunning: () => runs,
    copy: { codex: async () => ((runs = true), 'copied') },
  });
  assert.deepEqual(await late.mover.move('chat', TO), { ok: false, error: 'Wait for the command to finish' });
});

test('the new ACP session is on the mode, model and effort the chat was on, or the chat does not move', async (t) => {
  const modes = {
    currentModeId: 'ask',
    availableModes: [{ id: 'ask' }, { id: 'full' }, { id: 'plan' }].map((m) => ({ ...m, name: m.id })),
  };
  const options = () => [
    { id: 'model', category: 'model', type: 'select', currentValue: 'small', options: [{ value: 'small' }, { value: 'big' }] },
    { id: 'effort', type: 'select', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] },
  ];
  let refuse = false;
  let made = 0;
  const s = setup(t, {
    modes,
    anchors: { ask: 'ask', full: 'full' },
    newSession: async () => ({ sessionId: `n${++made}`, modes, configOptions: options() }),
    setMode: () => {
      if (refuse) throw new Error('not now');
      return {};
    },
  });
  const mover = createChatMove({
    runner: () => s.runner,
    chats: () => s.chats,
    controller: () => s.controller,
    copy: {},
    isFolder: () => true,
  });
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({
    ...s.chats.record('chat'),
    segments: [{ kind: 'acp:kimi', nativeId: 'first', instance: null, provider: null, model: '', start: 0, count: null }],
  });
  await s.host.ensure('acp:kimi:first', { cwd: '/work/alpha', chatId: 'chat' });
  await s.host.setMode('acp:kimi:first', 'plan');
  await s.host.setConfigOption('acp:kimi:first', 'model', 'big');
  await s.host.setConfigOption('acp:kimi:first', 'effort', 'high');
  const sentFor = (sessionId: string) =>
    s.sp.procs
      .flatMap((p: any) => p.received)
      .filter((m: any) => m.params?.sessionId === sessionId && m.method.startsWith('session/set_'))
      .map((m: any) => m.params.modeId ?? `${m.params.configId}=${m.params.value}`);

  // the agent will not take the mode: the chat stays, and the session made for it is gone
  refuse = true;
  const no = await mover.move('chat', { ...TO, cwd: '/work/beta' });
  assert.equal(no.ok, false);
  assert.match((no as any).error, /access/);
  assert.equal(s.chats.record('chat').segments.length, 1);
  assert.equal(s.host.chats.size, 1);

  refuse = false;
  assert.deepEqual(await mover.move('chat', { ...TO, cwd: '/work/beta' }), { ok: true });
  const { nativeId } = s.chats.record('chat').segments.at(-1);
  const state = s.host.chats.get(`acp:kimi:${nativeId}`).state;
  assert.equal(state.modes.currentModeId, 'plan');
  assert.deepEqual(
    state.configOptions.map((o: any) => o.currentValue),
    ['big', 'high'],
  );
  assert.deepEqual(sentFor('n3'), ['plan', 'model=big', 'effort=high']);
});

test('a session a move made and nothing was sent in is not resumed: the return hands over the whole chat', async (t) => {
  const s = setup(t);
  const seg = (kind: string, nativeId: string, start: number, count: number | null) => ({
    kind,
    nativeId,
    instance: null,
    provider: null,
    model: '',
    start,
    count,
  });
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({
    ...s.chats.record('chat'),
    segments: [seg('claude', 'c1', 0, 1), seg('claude', 'moved', 1, 0), seg('codex', 'x2', 1, null)],
    meta: {
      ...s.chats.record('chat').meta,
      movedTo: { cwd: '/repo', left: ['claude:c1'], context: { key: 'claude:moved', text: 'owed' } },
    },
  });
  const said = (id: string, text: string) => ({
    id,
    status: 'completed',
    items: [{ type: 'userMessage', id: `u-${id}`, content: [{ type: 'text', text }] }],
  });
  s.runner.chatTurns = async () => ({
    segs: s.chats.record('chat').segments.map((x: any) => ({ ...x })),
    cwd: '/repo',
    failed: [],
    turns: [said('t1', 'remember KEPT-1'), said('t2', 'then WORD-2')],
  });
  const out = await s.runner.perform('chat', { harness: 'claude', model: '', modelLabel: '', mode: 'auto' }, null);
  assert.equal(out.ready, true);
  assert.match(out.prefix, /KEPT-1/);
  assert.match(out.prefix, /WORD-2/);
  assert.notEqual(s.chats.record('chat').segments.at(-1).nativeId, 'moved');
});

test('a rewind in a session still waiting for the conversation starts anew with it, not as a fork', async (t) => {
  const w = world(t, 'acp:kimi');
  await w.mover.move('chat', TO);
  w.log.length = 0;
  w.runner.ref = () => ({ kind: 'acp:kimi', id: 'new', key: 'acp:kimi:new' });
  w.runner.chats = w.chats;
  w.runner.emit = () => {};
  w.runner.cwdOf = async () => TO.cwd;
  w.runner.chatTurns = async () => ({
    segs: w.record().segments.map((s: any) => ({ ...s })),
    cwd: TO.cwd,
    failed: [],
    turns: [turn('t1'), turn('t2'), turn('t3'), turn('t4')],
  });
  const ps = { harness: 'acp:kimi', restart: { keep: 3 } };
  const out = await performRestart(w.runner, 'chat', ps, null, [], () => {});
  assert.equal(out.ready, true);
  assert.equal(out.prefix, 'THE CONVERSATION');
  assert.ok(w.log.some(([name]) => name === 'start'));
});

test('main counts the `!` commands of each window, and drops a window that reloads or closes', async (t) => {
  const w = world(t);
  const handlers: Record<string, any> = {};
  const listeners: Record<string, any> = {};
  const removed: string[] = [];
  register(
    {
      handle: (name: string, fn: any) => (handlers[name] = fn),
      on: (name: string, fn: any) => (listeners[name] = fn),
    } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        codex: { threadDelete: async (id: string) => removed.push(`codex ${id}`) },
      },
      claude: {
        deleteSession: async (id: string) => removed.push(`claude ${id}`),
        forkLinkedSession: async () => ({ sessionId: 'c2' }),
        scheduled: () => false,
      },
    } as any,
  );
  const window = (id: number) => {
    const on: Record<string, () => void> = {};
    return { id, on: (name: string, fn: () => void) => (on[name] = fn), once: (name: string, fn: () => void) => (on[name] = fn), fire: on };
  };
  const a = window(1);
  const b = window(2);
  const note = (sender: any, on: boolean) => listeners['chats:command']({ sender }, 'chat', on);
  const held = () => handlers['chats:movePreview']({}, 'chat').blocked === 'Wait for the command to finish';
  note(a, true);
  note(a, true);
  note(a, false);
  assert.equal(held(), true);
  note(a, false);
  assert.equal(held(), false);
  note(a, true);
  note(b, true);
  a.fire['did-navigate']!();
  assert.equal(held(), true);
  b.fire.destroyed!();
  assert.equal(held(), false);
  // the copies of a move that cannot be saved are deleted by their own agent
  w.chats.commit = () => false;
  w.runner.claim = () => {};
  const codexCopy = { fork: async () => ({ thread: { id: 'x9' } }), threadDelete: async (id: string) => removed.push(`codex ${id}`) };
  const second = world(t, 'claude');
  second.chats.commit = () => false;
  const more: Record<string, any> = {};
  for (const [world_, live] of [
    [w, { codex: codexCopy }],
    [second, { claudeTurns: { registerSession() {} } }],
  ] as const) {
    register(
      { handle: (name: string, fn: any) => (more[name] = fn), on() {} } as any,
      {
        live: {
          controller: { remote: {}, state: { get: () => world_.session }, drain() {} },
          switchRunner: world_.runner,
          chats: world_.chats,
          ...live,
        },
        claude: {
          deleteSession: async (id: string) => removed.push(`claude ${id}`),
          forkLinkedSession: async () => ({ sessionId: 'c2' }),
          scheduled: () => false,
        },
      } as any,
    );
    assert.equal((await more['chats:move']({}, 'chat', TO)).ok, false);
  }
  assert.deepEqual(removed, ['codex x9', 'claude c2']);
});

test('a mode declared as an option is carried from the record, and a refused setting or a plan is said', async (t) => {
  const state = () => ({
    configOptions: [
      { id: 'agent', category: 'mode', type: 'select', currentValue: 'build', options: [{ value: 'build' }, { value: 'plan' }] },
    ],
  });
  // the old session is closed: its transcript says the mode, under the option's own id or as a mode
  for (const [records, quirks, failed] of [
    [[{ t: 'config', configId: 'agent', value: 'plan' }], { plan: { configOption: 'agent', value: 'plan' } }, ['effort high']],
    [[{ t: 'mode', modeId: 'plan' }], undefined, []],
  ] as const) {
    const set: unknown[] = [];
    const chat: any = { key: 'acp:kimi:new', harness: 'kimi', agent: { caps: {} }, state: state() };
    const w = world(t, 'acp:kimi', {
      runner: {
        acpHost: {
          items: { readAsync: async () => records, append() {} },
          reapplySettings: async () => failed,
          chats: new Map(),
          remove() {},
          emitEvent() {},
          now: () => 0,
          quirksOf: () => quirks,
          setConfigOption: async (...args: unknown[]) =>
            void (set.push(args), (chat.state.configOptions[0]!.currentValue = String(args[2]))),
        },
        startNative: async () => ({ nativeId: 'new', chat }),
      },
    });
    assert.deepEqual(await w.mover.move('chat', TO), { ok: true });
    assert.deepEqual(set, [['acp:kimi:new', 'agent', 'plan']]);
    assert.equal(chat.openedInPlan, quirks ? true : undefined);
    assert.deepEqual(
      w.log.filter(([name]) => name === 'toast').map(([, said]) => said),
      failed.length ? ["acp:kimi didn't take effort high; it keeps its own"] : [],
    );
  }
});

test('a note asked of a session still waiting for the conversation is composed without it', async (t) => {
  const s = setup(t);
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({
    ...s.chats.record('chat'),
    segments: [{ kind: 'claude', nativeId: 'moved', instance: null, provider: null, model: '', start: 0, count: null }],
    meta: { ...s.chats.record('chat').meta, movedTo: { cwd: '/repo', left: [], context: { key: 'claude:moved', text: 'owed' } } },
  });
  s.runner.chatTurns = async () => ({
    segs: s.chats.record('chat').segments.map((x: any) => ({ ...x })),
    cwd: '/repo',
    failed: [],
    turns: [{ id: 't1', status: 'completed', items: [{ type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'KEPT-1' }] }] }],
  });
  const out = await s.runner.perform('chat', { harness: 'codex', model: '', modelLabel: '', mode: 'summary' }, null);
  assert.equal(out.ready, true);
  assert.match(out.prefix, /KEPT-1/);
  assert.equal(s.chats.record('chat').segments.at(-1).handoff.mode, 'auto');
});
