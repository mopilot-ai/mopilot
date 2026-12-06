// Work a harness does after its prompt answered (quirks lateWork, opencode 2.x's woken session) through the real ACP host: it is a
// turn of its own with its own id, ended before the next prompt starts, on Stop, when the chat closes and when the harness exits,
// and its end never ends the session controller's turn (electron/harness/acp/lateWork.cjs, #6260).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fakeSpawn, INIT } from './support/electron-acp-fake.ts';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { AcpHost } = require('../electron/harness/acp.cjs');
const { ItemsLog } = require('../electron/platform/chats.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { QUIET_MS } = require('../electron/harness/acp/lateWork.cjs');

const KEY = 'acp:antigravity:c1';

function rig(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-late-'));
  const items = new ItemsLog(path.join(dir, 'items'));
  const events: any[] = [];
  const sp = fakeSpawn({
    initialize: () => INIT({ loadSession: true }),
    'session/new': () => ({ sessionId: 'oc-1' }),
    'session/prompt': () => ({ stopReason: 'end_turn' }),
  });
  const host = new AcpHost({
    items,
    ids: ['antigravity'],
    // a harness that keeps working after its prompt, as opencode 2.x does
    quirks: (id: string) => ({ ...Q.quirks(id), lateWork: true }),
    resolveBin: () => '/tools/agent',
    env: () => ({}),
    spawnFn: sp.spawnFn,
    tools: { prepare: async () => ({ serverName: 'sage_0123456789ab', mcpServers: [] }), admission: async () => true, end() {} },
    plugins: { forAcp: async () => ({ mcpServers: [], release() {}, withheld: [] }) },
    pty: { spawn() {}, kill() {} },
    notify() {},
    cwd: '/home',
    dataDir: '/data',
    now: () => 1_700_000_000_000,
  });
  host.on('event', (e: any) => events.push(e));
  t.after(async () => {
    host.closeAll();
    await items.drain();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const send = (said: string) =>
    host.send(KEY, { cwd: '/repo', blocks: [{ type: 'text', text: said }], display: said }, { uuid: `u-${said}`, human: 1 });
  const ends = () => events.filter((e) => e.kind === 'turnEnd');
  /** opencode's own work after its prompt: what a finished background shell wakes it to do. */
  const late = (update: any) => sp.procs[0].notify('session/update', { sessionId: 'oc-1', update });
  const lateEvent = async (n: number) => {
    await waitFor(() => events.filter((e) => e.kind === 'update' && /^late-/.test(e.turnId)).length >= n, 'late work to arrive');
    return events.filter((e) => e.kind === 'update' && /^late-/.test(e.turnId)).at(-1);
  };
  return { host, items, events, sp, send, ends, late, lateEvent };
}

/** A chat whose first prompt has ended: the turn late work comes after. */
async function opened(t: any) {
  const r = rig(t);
  await r.host.ensure(KEY, { cwd: '/repo', chatId: 'c1' });
  await r.send('first');
  await waitFor(() => r.ends().length === 1, 'the first turn to end');
  return r;
}

test('late work is a turn of its own, recorded with its end once it goes quiet, and the next burst is another', async (t) => {
  const clock = useFakeClock(t, 1_700_000_000_000);
  const r = await opened(t);
  const first = r.ends()[0].turnId;
  r.late({ sessionUpdate: 'tool_call', toolCallId: 'sh', title: 'gh pr checks', kind: 'execute', status: 'pending' });
  const started = await r.lateEvent(1);
  assert.notEqual(started.turnId, first);
  r.late({ sessionUpdate: 'tool_call_update', toolCallId: 'sh', status: 'completed' });
  r.late({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'PR merged.' } });
  await r.lateEvent(3);
  assert.equal(r.events.filter((e) => e.kind === 'unattended').length, 0, 'not cancelled as a harness acting on its own');
  // its start names no message and is marked late: a Host journals it, the controller leaves it alone
  const starts = r.events.filter((e) => e.kind === 'turnStart');
  assert.deepEqual(starts[1], { key: KEY, kind: 'turnStart', turnId: started.turnId, cwd: '/repo', late: true });
  clock.advance(QUIET_MS);
  const end = r.ends().at(-1);
  assert.deepEqual(end, { key: KEY, kind: 'turnEnd', turnId: started.turnId, stopReason: 'end_turn', error: null, late: true });
  r.late({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Another wake-up.' } });
  const again = await r.lateEvent(4);
  assert.notEqual(again.turnId, started.turnId);
  await r.items.flush(KEY);
  const rows = await r.items.readAsync(KEY);
  const turnIds = rows.filter((x: any) => x.t === 'update' && /^late-/.test(x.turnId)).map((x: any) => x.turnId);
  assert.deepEqual([...new Set(turnIds)], [started.turnId, again.turnId]);
  assert.ok(rows.some((x: any) => x.t === 'end' && x.turnId === started.turnId && x.stopReason === 'end_turn'));
});

test('a prompt sent while late work runs ends that turn first: its end comes before the prompt starts', async (t) => {
  useFakeClock(t, 1_700_000_000_000);
  const r = await opened(t);
  r.late({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'checking CI' } });
  const late = await r.lateEvent(1);
  await r.send('second');
  await waitFor(() => r.ends().length === 3, 'the second turn to end');
  const order = r.events.filter((e) => e.kind === 'turnStart' || e.kind === 'turnEnd').map((e) => `${e.kind}:${e.turnId}`);
  assert.deepEqual(order.slice(2), [`turnStart:${late.turnId}`, `turnEnd:${late.turnId}`, 'turnStart:at-u-second', 'turnEnd:at-u-second']);
  assert.equal(r.ends()[1].stopReason, 'end_turn');
  await r.items.flush(KEY);
  const rows = (await r.items.readAsync(KEY)).filter((x: any) => x.t === 'user' || x.t === 'end').map((x: any) => `${x.t}:${x.turnId}`);
  assert.deepEqual(rows, ['user:at-u-first', 'end:at-u-first', `end:${late.turnId}`, 'user:at-u-second', 'end:at-u-second']);
});

test('Stop ends late work as cancelled and asks the harness to stop it', async (t) => {
  useFakeClock(t, 1_700_000_000_000);
  const r = await opened(t);
  r.late({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } });
  const late = await r.lateEvent(1);
  assert.equal(r.host.cancel(KEY), true);
  assert.deepEqual(r.ends().at(-1), { key: KEY, kind: 'turnEnd', turnId: late.turnId, stopReason: 'cancelled', error: null, late: true });
  await waitFor(() => r.sp.procs[0].received.some((m: any) => m.method === 'session/cancel'), 'session/cancel');
});

test('closing the chat ends its late work as cancelled', async (t) => {
  useFakeClock(t, 1_700_000_000_000);
  const r = await opened(t);
  r.late({ sessionUpdate: 'plan', entries: [] });
  const late = await r.lateEvent(1);
  r.host.close(KEY);
  assert.deepEqual(r.ends().at(-1), { key: KEY, kind: 'turnEnd', turnId: late.turnId, stopReason: 'cancelled', error: null, late: true });
});

test('a harness that exits ends its late work with the error', async (t) => {
  useFakeClock(t, 1_700_000_000_000);
  const r = await opened(t);
  r.late({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'still going' } });
  const late = await r.lateEvent(1);
  r.sp.procs[0].exit(1);
  await waitFor(() => r.events.some((e) => e.kind === 'closed'), 'the chat to close');
  const end = r.ends().at(-1);
  assert.equal(end.turnId, late.turnId);
  assert.equal(end.stopReason, 'error');
  assert.match(end.error, /exited/);
  assert.equal(end.late, true);
});

test("a late turn's end never ends the controller's turn, even one just starting", () => {
  const state = new SessionStore();
  const rec = { id: 'acp1', segments: [{ kind: 'acp:kimi', nativeId: 'acp1' }] };
  const c = new ChatController({
    state,
    chats: { record: () => rec, records: new Map([['acp1', rec]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    acp: { send: async () => true, cancel: () => true },
    notify: () => undefined,
  });
  const key = 'acp:kimi:acp1';
  // a message the person just sent, not yet started by the harness
  state.step('acp1', 'start', { turnId: 'pending-1', human: true });
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 'late-x', cwd: '/repo', late: true });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'late-x', stopReason: 'end_turn', error: null, late: true });
  assert.equal(state.get('acp1').turn, 'running');
  assert.equal(state.get('acp1').activeTurn.id, 'pending-1');
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 't1' });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 't1', stopReason: 'end_turn' });
  assert.notEqual(state.get('acp1').turn, 'running', 'its own turn still ends');
});

test("late work shows on the chat's session while it runs, only from the chat's current segment, and its own end clears it", () => {
  const state = new SessionStore();
  const rec = { id: 'acp1', segments: [{ kind: 'acp:kimi', nativeId: 'acp1' }] };
  const c = new ChatController({
    state,
    chats: { record: () => rec, records: new Map([['acp1', rec]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    acp: { send: async () => true, cancel: () => true },
    notify: () => undefined,
  });
  const key = 'acp:kimi:acp1';
  state.step('acp1', 'start', { turnId: 't0', human: true });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 't0', stopReason: 'end_turn' });
  assert.equal(state.get('acp1').lateWork, null);
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 'late-x', cwd: '/repo', late: true });
  assert.deepEqual(state.get('acp1').lateWork, { source: { kind: 'acp', key }, turnId: 'late-x' });
  assert.equal(state.get('acp1').turn, 'idle', 'still no turn of the controller');
  // a segment the chat is not on, and another late turn's end, change nothing
  c.onAcpEvent({ key: 'acp:kimi:other', kind: 'turnStart', turnId: 'late-y', cwd: '/repo', late: true });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'late-y', stopReason: 'end_turn', error: null, late: true });
  c.onAcpEvent({ key: 'acp:kimi:other', kind: 'turnEnd', turnId: 'late-x', stopReason: 'end_turn', error: null, late: true });
  assert.equal(state.get('acp1').lateWork?.turnId, 'late-x');
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'late-x', stopReason: 'cancelled', error: null, late: true });
  assert.equal(state.get('acp1').lateWork, null);
  assert.equal(state.get('acp1').turn, 'idle');
  // a repeated end and another segment's own turn leave it as it is
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'late-x', stopReason: 'end_turn', error: null, late: true });
  c.onAcpEvent({ key: 'acp:kimi:other', kind: 'turnStart', turnId: 't9', cwd: '/repo' });
  assert.equal(state.get('acp1').lateWork, null);
  assert.equal(state.get('acp1').turn, 'idle');
});

test("a segment the chat switched away from still clears its own late work, and the chat's next turn supersedes any", () => {
  const state = new SessionStore();
  const rec = { id: 'acp1', segments: [{ kind: 'acp:kimi', nativeId: 'acp1' }] };
  const c = new ChatController({
    state,
    chats: { record: () => rec, records: new Map([['acp1', rec]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    acp: { send: async () => true, cancel: () => true },
    notify: () => undefined,
  });
  const left = 'acp:kimi:acp1';
  const now = 'acp:opencode:oc2';
  state.step('acp1', 'start', { turnId: 't0', human: true });
  c.onAcpEvent({ key: left, kind: 'turnEnd', turnId: 't0', stopReason: 'end_turn' });
  c.onAcpEvent({ key: left, kind: 'turnStart', turnId: 'late-a', cwd: '/repo', late: true });
  // the switch commits, as settleSwitch does
  rec.segments.push({ kind: 'acp:opencode', nativeId: 'oc2' });
  c.invalidate();
  // the left segment's late start no longer counts, but its own end still clears what it set
  c.onAcpEvent({ key: left, kind: 'turnStart', turnId: 'late-b', cwd: '/repo', late: true });
  assert.equal(state.get('acp1').lateWork?.turnId, 'late-a');
  c.onAcpEvent({ key: left, kind: 'turnEnd', turnId: 'late-a', stopReason: 'cancelled', error: null, late: true });
  assert.equal(state.get('acp1').lateWork, null);
  // late work whose end never comes (a call left open): the chat's own next turn takes over
  c.onAcpEvent({ key: now, kind: 'turnStart', turnId: 'late-c', cwd: '/repo', late: true });
  assert.equal(state.get('acp1').lateWork?.source.key, now);
  state.step('acp1', 'start', { turnId: 'pending-2', human: true });
  assert.equal(state.get('acp1').lateWork, null);
  assert.equal(state.get('acp1').turn, 'running');
});
