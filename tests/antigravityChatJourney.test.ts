// An Antigravity chat through the real ACP host with what `agy acp` 1.5.20 answers: send, stream, tool calls and cards, Stop,
// reopen from history, close, and a harness switch away and back, with each step's transcript and state checked.
import { waitFor } from './support/waitFor.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeSpawn, INIT } from './support/electron-acp-fake.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { AcpHost } = require('../electron/harness/acp.cjs');
const { AcpTurns } = require('../electron/harness/acpTurns.cjs');
const { SwitchRunner } = require('../electron/session/switch.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { adapterSettings } = require('../electron/session/adapterSettings.cjs');
const { ChatsStore, ItemsLog } = require('../electron/platform/chats.cjs');

const SAGE = 'sage_0123456789ab';
const BIN = '/tools/agy';
// initialize and session/new as a signed-in agy 1.5.20 answers them: no mcpCapabilities, models and modes in the older shapes,
// and its model again as a select config option
const initialize = () =>
  INIT(
    {
      loadSession: true,
      promptCapabilities: { image: true, audio: false, embeddedContext: true },
      sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, additionalDirectories: {} },
    },
    { agentInfo: { name: 'Antigravity ACP Server', version: '1.5.20' }, authMethods: [] },
  );
const MODELS = {
  availableModels: [
    { modelId: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
    { modelId: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6 (Thinking)' },
    { modelId: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B (Medium)' },
  ],
  currentModelId: 'gemini-4-hydrogen-high',
};
const MODES = {
  currentModeId: 'default',
  availableModes: [
    { id: 'default', name: 'Default' },
    { id: 'accept-edits', name: 'Accept edits' },
    { id: 'auto', name: 'Auto' },
    { id: 'plan', name: 'Plan' },
  ],
};
const CONFIG = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gemini-4-hydrogen',
    options: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'claude-sonnet-4-6'].map((value) => ({ value, name: value })),
  },
];
const SHELL = { toolCallId: 'sh', title: 'Run ls -la', kind: 'execute' };
const OWN = { toolCallId: 'own', title: `Run mcp_${SAGE}_click`, name: `mcp_${SAGE}_click`, kind: 'other' };
const OPTIONS = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
];

function rig(t: any, o: { replay?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-journey-'));
  const items = new ItemsLog(path.join(dir, 'items'));
  const events: any[] = [];
  const prepared: any[] = [];
  const plugged: any[] = [];
  const answers: any[] = [];
  let released: ((v: any) => void) | null = null;
  const text = (p: any) => p.prompt.map((b: any) => b.text ?? '').join('\n');
  const chunk = (proc: any, sessionId: string, t: string) =>
    proc.notify('session/update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } });
  const sp = fakeSpawn({
    initialize,
    'session/new': () => ({ sessionId: 'agy-1', models: MODELS, modes: MODES, configOptions: CONFIG }),
    'session/set_config_option': () => ({}),
    'session/set_mode': () => ({}),
    'session/load': (p: any, proc: any) => {
      if (o.replay) chunk(proc, p.sessionId, 'replayed old answer');
      return { models: MODELS, modes: MODES, configOptions: CONFIG };
    },
    // agy serves both; resume reopens it with no replay (acp.cjs prefers it)
    'session/resume': () => ({ models: MODELS, modes: MODES, configOptions: CONFIG }),
    'session/close': () => ({}),
    'session/prompt': async (p: any, proc: any) => {
      const said = text(p);
      const sid = p.sessionId;
      if (said.includes('SLOW')) {
        chunk(proc, sid, 'working');
        return new Promise((r) => (released = r));
      }
      chunk(proc, sid, 'par');
      if (said.includes('ASK')) {
        const q = { toolCallId: 'interaction_1', title: 'Proceed with this plan?', kind: 'other' };
        answers.push((await proc.request('session/request_permission', { sessionId: sid, toolCall: q, options: OPTIONS })).result);
      }
      if (said.includes('TOOLS')) {
        proc.notify('session/update', { sessionId: sid, update: { sessionUpdate: 'tool_call', ...OWN, status: 'pending' } });
        answers.push((await proc.request('session/request_permission', { sessionId: sid, toolCall: OWN, options: OPTIONS })).result);
        proc.notify('session/update', { sessionId: sid, update: { sessionUpdate: 'tool_call', ...SHELL, status: 'pending' } });
        answers.push((await proc.request('session/request_permission', { sessionId: sid, toolCall: SHELL, options: OPTIONS })).result);
      }
      chunk(proc, sid, 'tial');
      return { stopReason: 'end_turn' };
    },
  });
  const state = new SessionStore();
  const chats = new ChatsStore(path.join(dir, 'threads'), { legacyMirror: false });
  let controller: any;
  const host = new AcpHost({
    items,
    ids: ['antigravity', 'opencode'],
    quirks: Q.quirks,
    resolveBin: () => BIN,
    env: () => ({}),
    spawnFn: sp.spawnFn,
    tools: {
      prepare: async (key: string, opts: any) => (
        prepared.push({ key, ...opts }), { serverName: SAGE, mcpServers: [{ name: SAGE, command: '/sage-mcp', args: [], env: [] }] }
      ),
      admission: async () => true,
      end() {},
    },
    plugins: {
      forAcp: async (opts: any) => (plugged.push(opts), { mcpServers: [], release() {}, withheld: [{ id: 'web', why: 'needs http' }] }),
    },
    pty: { spawn() {}, kill() {} },
    notify() {},
    cwd: '/home',
    dataDir: '/data',
    now: () => 1_700_000_000_000,
    cancelRetryMs: 5,
    cancelForceMs: 400,
  });
  host.on('event', (e: any) => (events.push(e), controller?.onAcpEvent(e)));
  t.after(async () => {
    host.closeAll();
    await items.drain();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const turn = async (key: string, said: string) => {
    const n = events.filter((e) => e.kind === 'turnEnd').length;
    await host.send(key, { cwd: '/repo', blocks: [{ type: 'text', text: said }], display: said }, { uuid: `u${Math.random()}`, human: 1 });
    return n;
  };
  const ended = async (n: number) => {
    await waitFor(() => events.filter((e) => e.kind === 'turnEnd').length > n, 'the turn to end');
    return events.filter((e) => e.kind === 'turnEnd').at(-1);
  };
  const card = async () => {
    await waitFor(() => events.some((e) => e.kind === 'permission'), 'a permission card');
    return events.find((e) => e.kind === 'permission');
  };
  return {
    items,
    host,
    events,
    sp,
    prepared,
    plugged,
    answers,
    turn,
    ended,
    card,
    release: (v: any) => released?.(v),
    state,
    chats,
    setController: (c: any) => (controller = c),
  };
}

test('an agy chat: tools go over stdio since no mcpCapabilities, one card for the shell command, the reply streams once', async (t) => {
  const r = rig(t);
  const key = 'acp:antigravity:c1';
  const chat = await r.host.ensure(key, { cwd: '/repo', chatId: 'c1' });
  // agy 1.5.20 declares no mcpCapabilities: MoPilot's tools still go over the stdio sage-mcp, and plugins' http/sse servers are withheld
  assert.deepEqual(chat.agent.caps.mcp, { http: false, sse: false });
  assert.equal(r.prepared[0].http, false);
  assert.deepEqual(r.plugged[0].mcp, { http: false, sse: false });
  const opened = r.sp.procs[0].received.find((m: any) => m.method === 'session/new');
  assert.equal(opened.params.mcpServers[0].command, '/sage-mcp');
  assert.deepEqual(r.sp.calls[0].args, ['acp']);
  assert.equal(chat.agent.caps.audio, false);
  assert.equal(r.host.takesImages(key), true);
  // the session's own modes are shown; the models are the agent's read-only catalog
  const session = r.events.find((e) => e.kind === 'session');
  assert.equal(session.modes.currentModeId, 'default');
  assert.equal(session.models.currentModelId, 'gemini-4-hydrogen-high');
  const n = await r.turn(key, 'TOOLS please');
  const shell = await r.card();
  // MoPilot's own tool (agy's mcp_<server>_<tool> naming) never asks; the shell command does, with the agent's options
  assert.equal(r.events.filter((e) => e.kind === 'permission').length, 1);
  assert.deepEqual(shell.options, OPTIONS);
  assert.equal(r.host.permission(shell.requestId, 'allow'), true);
  const end = await r.ended(n);
  assert.equal(end.stopReason, 'end_turn');
  assert.deepEqual(
    r.answers.map((a: any) => a.outcome),
    [
      { outcome: 'selected', optionId: 'allow' },
      { outcome: 'selected', optionId: 'allow' },
    ],
  );
  const rows = await r.items.readAsync(key);
  assert.equal(rows.filter((x: any) => x.t === 'user').length, 1);
  assert.equal(rows.filter((x: any) => x.t === 'end').length, 1);
});

test("in agy's auto mode (Full access) a request the agent still makes is allowed without a card", async (t) => {
  const r = rig(t);
  const key = 'acp:antigravity:c-full';
  await r.host.ensure(key, { cwd: '/repo', chatId: 'c-full' });
  await r.host.setMode(key, 'auto');
  const n = await r.turn(key, 'TOOLS please');
  assert.equal((await r.ended(n)).stopReason, 'end_turn');
  assert.equal(r.events.filter((e) => e.kind === 'permission').length, 0);
  assert.deepEqual(
    r.answers.map((a: any) => a.outcome),
    [
      { outcome: 'selected', optionId: 'allow' },
      { outcome: 'selected', optionId: 'allow' },
    ],
  );
});

test("in agy's auto mode a question it asks as a permission (interaction_*) waits for the user's answer", async (t) => {
  const r = rig(t);
  const key = 'acp:antigravity:c-ask';
  await r.host.ensure(key, { cwd: '/repo', chatId: 'c-ask' });
  await r.host.setMode(key, 'auto');
  const n = await r.turn(key, 'ASK please');
  const ask = await r.card();
  assert.equal(ask.toolCall.toolCallId, 'interaction_1');
  assert.deepEqual(r.answers, [], 'nothing answered it for the user');
  assert.equal(r.host.permission(ask.requestId, 'allow'), true);
  assert.equal((await r.ended(n)).stopReason, 'end_turn');
  assert.deepEqual(
    r.answers.map((a: any) => a.outcome),
    [{ outcome: 'selected', optionId: 'allow' }],
  );
});

test('Stop mid-turn ends it cancelled, and the next message goes', async (t) => {
  const r = rig(t);
  const key = 'acp:antigravity:c2';
  const n = await r.turn(key, 'SLOW work');
  await waitFor(() => r.events.some((e) => e.kind === 'update'), 'an update');
  assert.equal(r.host.cancel(key), true);
  r.release({ stopReason: 'cancelled' });
  assert.equal((await r.ended(n)).stopReason, 'cancelled');
  assert.ok(r.sp.procs[0].notes.some((m: any) => m.method === 'session/cancel' && m.params.sessionId === 'agy-1'));
  const next = await r.turn(key, 'again');
  assert.equal((await r.ended(next)).stopReason, 'end_turn');
  assert.equal(r.host.chats.get(key).prompting, null);
});

test('reopening from history resumes the native session (no replay to ignore); closing closes the session', async (t) => {
  const r = rig(t, { replay: true });
  const key = 'acp:antigravity:c3';
  const n = await r.turn(key, 'first');
  await r.ended(n);
  r.host.close(key);
  assert.ok(r.sp.procs[0].received.some((m: any) => m.method === 'session/close' && m.params.sessionId === 'agy-1'));
  await r.items.drain();
  const again = await r.host.ensure(key, { cwd: '/repo' });
  assert.equal(
    r.sp.procs[1].received.some((m: any) => m.method === 'session/load'),
    false,
  );
  const loaded = r.sp.procs[1].received.find((m: any) => m.method === 'session/resume');
  assert.deepEqual([loaded.params.sessionId, loaded.params.cwd], ['agy-1', '/repo']);
  assert.equal(loaded.params.mcpServers.length, 1);
  assert.equal(again.sessionId, 'agy-1');
  assert.equal(again.state.modes.currentModeId, 'default');
  // the replayed answer is the transcript's already: nothing was added by the reopen
  const rows = await r.items.readAsync(key);
  assert.equal(JSON.stringify(rows).includes('replayed old answer'), false);
  assert.equal(rows.filter((x: any) => x.t === 'session').length, 1);
  const m = await r.turn(key, 'second');
  assert.equal((await r.ended(m)).stopReason, 'end_turn');
});

// a chat switched to Claude, Codex and another basic harness and back, through the real controller and switch runner
test('a harness switch away from agy and back keeps one chat and its history, and carries no model id between harnesses', async (t) => {
  const r = rig(t);
  const chat = 'stable';
  const sent: any[] = [];
  let controller: any;
  const adapter = {
    stopTurn: async () => true,
    startTurn: async (_c: string, ref: any, item: any) => (sent.push({ ref, item }), { started: true, turnId: item.id }),
  };
  const saved = adapterSettings({ chats: r.chats, orchestrator: { journal: { child: () => null } } });
  const acpTurns = new AcpTurns({
    savedSettings: saved.acpSettings,
    send: (...a: any[]) => controller.acpSend(...a),
    readImage: async () => null,
    rename() {},
    named: () => true,
    emit: (e: any) => (r.events.push(e), true),
    turnCheck: (id: string) => controller.turnCheck(id),
  });
  const runner = new SwitchRunner({
    chats: r.chats,
    acpHost: r.host,
    ref: (id: string) => controller.ref(id),
    claim: (k: string, id: string) => controller.claim(k, id),
    unclaim: (k: string, id: string) => controller.unclaim(k, id),
    invalidate: () => controller.invalidate(),
    changed() {},
    prefs: () => ({ permission: 'default' }),
    home: '/home/me',
    emit: (e: any) => r.events.push(e),
    permissionParams: () => ({}),
    git: { info: async () => null, status: async () => null },
    codex: {
      cwdOf: () => '/repo',
      ensureResumed: async () => {},
      threadTurns: async () => ({ data: [], nextCursor: null }),
      startThread: async () => ({ thread: { id: 'cx' } }),
    },
    claude: { isFresh: () => true, cwdOf: () => '/repo', registerSession() {} },
  });
  controller = new ChatController({
    chats: r.chats,
    state: r.state,
    switcher: runner,
    acp: r.host,
    acpTurns,
    codex: adapter,
    claudeTurns: adapter,
  });
  r.setController(controller);
  const message = (id: string) => ({ id, text: `message ${id}`, opts: { human: true } });
  const idle = async () => {
    await waitFor(() => r.state.get(chat).turn === 'idle', 'the chat to go idle');
  };
  // start on agy with its own model picked, and a setting picked for another harness that agy's session doesn't declare: the
  // model is set through agy's config option, the other is not sent and is named
  r.state.patch(chat, {
    pendingSwitch: {
      harness: 'acp:antigravity',
      model: '',
      modelLabel: 'gemini-3.8-flash',
      mode: 'auto',
      config: { model: 'gemini-3.8-flash', thinking: 'high' },
    },
  });
  assert.equal((await controller.send(chat, message('one'), null, true)).action, 'started');
  await idle();
  assert.equal(controller.ref(chat).kind, 'acp:antigravity');
  const agy = r.sp.procs[0].received.map((m: any) => m.method);
  const sets = r.sp.procs[0].received.filter((m: any) => m.method === 'session/set_config_option').map((m: any) => m.params.configId);
  assert.deepEqual(sets, ['model'], agy.join(','));
  assert.match(r.events.findLast((e) => e.kind === 'toast' && e.level === 'error').text, /Antigravity didn't take high; it keeps its own/);
  const key = controller.ref(chat).key;
  // to Claude and Codex and back: the chat stays one, and the way back finds agy's own session
  for (const harness of ['claude', 'codex']) {
    const away = await runner.perform(chat, { harness, model: '', mode: 'auto' });
    assert.equal(away.ready, true, harness);
    assert.equal(controller.ref(chat).kind, harness);
    const back = await runner.perform(chat, { harness: 'acp:antigravity', model: '', mode: 'auto' });
    assert.equal(back.ready, true, `back from ${harness}`);
    assert.equal(controller.chatOf(controller.ref(chat).key), chat);
  }
  // to another basic harness, which is handed agy's turns, and back
  const other = await runner.perform(chat, { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(other.ready, true);
  assert.match(other.prefix, /message one/);
  assert.equal((await runner.perform(chat, { harness: 'acp:antigravity', model: '', mode: 'auto' })).ready, true);
  assert.equal(controller.ref(chat).key, key);
  // agy's own session was resumed (still live here, or loaded), never replaced by a new one
  const sessions = (await r.items.readAsync(key)).filter((x: any) => x.t === 'session');
  assert.deepEqual(
    sessions.map((x: any) => x.sessionId),
    ['agy-1'],
  );
  assert.equal(r.chats.records.size, 1);
});
