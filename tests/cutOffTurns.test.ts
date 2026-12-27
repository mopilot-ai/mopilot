// The turn a chat was running when MoPilot ended (electron/session/cutOffTurns.cjs): written while it runs, known after the restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openRestartRecords } = require('../electron/session/restartRecords.cjs');
const { cutOffHere } = require('../electron/session/contract/cutOff.cjs');
const { ExternalWrites, claudeTailPrompt } = require('../electron/session/contract/reconcile.cjs');
const { CodexAdapter } = require('../electron/harness/codex.cjs');
const { SessionStore } = require('../electron/session/state.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-off-turns-'));
let files = 0;

type Run = { onHost?: string; temporary?: string; deleted?: string; unknown?: string; quitting?: { passed: boolean } };
/** One run of the app over the data folder of `file`: its chats' live state, with the records following it as sessions.cjs wires them. */
function run(file: string, o: Run = {}) {
  const live = {
    chats: { records: { has: (id: string) => id !== o.unknown } },
    chatDeletion: { isDeleted: (id: string) => id === o.deleted },
    exitGate: o.quitting,
  };
  const controller: any = { remote: { owns: (id: string) => id === o.onHost }, ref: (id: string) => ({ kind: 'acp', id }) };
  const records = openRestartRecords(
    path.dirname(file),
    live,
    () => controller,
    (ref: any) => ref.id === o.temporary,
  );
  controller.state = new SessionStore({ publish: (p: any) => records.sessionPatch(p) });
  records.restoreInto(controller);
  return controller.state;
}
const fresh = () => {
  const folder = path.join(dir, String(files++));
  fs.mkdirSync(folder, { recursive: true });
  return path.join(folder, 'running-turns.json');
};
const saved = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('a turn running when the app goes away is known after the restart, by the id every harness reads it back with', () => {
  const file = fresh();
  const before = run(file);
  before.step('claude-chat', 'start', { turnId: 'ct-u1' });
  before.step('acp-chat', 'start', { turnId: 'at-u2' });
  // a Codex turn has the message's own id until Codex names it
  before.step('codex-chat', 'start', { turnId: 'pending-u3' });
  before.patch('codex-chat', { activeTurn: { id: 'codex-turn', human: true } });
  before.step('done', 'start', { turnId: 'ct-u4' });
  before.step('done', 'end');

  const after = run(file);
  assert.equal(cutOffHere(after, 'claude-chat', 'h-u1'), true);
  assert.equal(cutOffHere(after, 'acp-chat', 'at-u2'), true);
  assert.equal(cutOffHere(after, 'codex-chat', 'codex-turn'), true);
  assert.equal(cutOffHere(after, 'codex-chat', 'u3'), false);
  assert.equal(after.has('done'), false, 'a turn that ended was not cut off');
  // another turn of the chat, an unknown one, and a chat nothing is known of are not it
  assert.equal(cutOffHere(after, 'claude-chat', 'h-other'), false);
  assert.equal(cutOffHere(after, 'claude-chat', null), false);
  assert.equal(cutOffHere(after, 'never-seen', 'h-u1'), false);
  assert.equal(after.has('never-seen'), false, 'asking makes no chat');
});

test('the chat keeps it over further restarts, until a turn of its own begins', () => {
  const file = fresh();
  run(file).step('chat', 'start', { turnId: 'ct-u1' });
  assert.equal(run(file).get('chat').cutOffTurn, 'u1');
  const third = run(file);
  assert.equal(third.get('chat').cutOffTurn, 'u1');
  third.step('chat', 'start', { turnId: 'ct-u2' });
  assert.deepEqual(saved(file), { chat: 'u2' });
  third.step('chat', 'end');
  assert.deepEqual(saved(file), {});
});

test('a harness that went away leaves its turn without an end; so does an end that comes once the quit is decided', () => {
  const file = fresh();
  const quitting = { passed: false };
  const before = run(file, { quitting });
  before.step('crashed', 'start', { turnId: 'at-u1' });
  before.step('crashed', 'crash', { reason: 'The harness exited' });
  before.step('stopped', 'start', { turnId: 'at-u2' });
  before.step('stopped', 'end');
  before.step('quit', 'start', { turnId: 'at-u3' });
  quitting.passed = true;
  before.step('quit', 'end');
  assert.deepEqual(saved(file), { crashed: 'u1', quit: 'u3' });
});

test('a turn the agent started by itself is known by the message before it, which is what its transcript ends with', () => {
  const file = fresh();
  const before = run(file);
  before.step('chat', 'start', { turnId: 'ct-u1' });
  before.step('chat', 'end');
  assert.deepEqual(saved(file), {});
  // a background task finished: Claude Code goes on without a message
  before.step('chat', 'start', { turnId: 'auto-1' });
  before.step('unasked', 'start', { turnId: 'auto-2' });
  assert.deepEqual(saved(file), { chat: 'u1', unasked: 'auto-2' });

  const after = run(file);
  assert.equal(cutOffHere(after, 'chat', 'h-u1'), true);
  // a terminal asked something after it: that turn is the terminal's
  assert.equal(cutOffHere(after, 'chat', 'h-u9'), false);
});

test("a chat another machine runs is not this app's to cut off, a temporary one leaves no trace, and one that is gone is forgotten", () => {
  const file = fresh();
  const before = run(file, { onHost: 'on-a-host', temporary: 'side-chat' });
  for (const [chat, turn] of [
    ['on-a-host', 'at-u1'],
    ['side-chat', 'at-u2'],
    ['deleted', 'at-u3'],
    ['unknown', 'at-u4'],
    ['kept', 'at-u5'],
  ])
    before.step(chat, 'start', { turnId: turn });
  assert.deepEqual(Object.keys(saved(file)), ['deleted', 'unknown', 'kept']);
  const after = run(file, { deleted: 'deleted', unknown: 'unknown' });
  assert.deepEqual(after.all(), ['kept']);
  assert.equal(after.get('kept').cutOffTurn, 'u5');
  assert.deepEqual(saved(file), { kept: 'u5' });
});

test('a file that cannot be read or written costs only the record, never the turn', () => {
  const broken = fresh();
  for (const text of ['not json', '[]', 'null', '{"chat":7}']) {
    fs.writeFileSync(broken, text);
    assert.equal(run(broken).has('chat'), false, text);
  }
  // a folder in the file's place cannot be written over
  const blocked = fresh();
  fs.mkdirSync(blocked);
  const state = run(blocked);
  state.step('chat', 'start', { turnId: 'ct-u1' });
  assert.equal(state.get('chat').turn, 'running');
});

const line = (o: object) => JSON.stringify(o);
const assistant = (stop: string) => line({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content: [] } });
const user = (content: unknown, extra: object = {}) => line({ type: 'user', message: { role: 'user', content }, ...extra });

test("Codex: only the newest turn can be another app's, and never the one MoPilot's own end cut off", async () => {
  let turns: any[] = [];
  const state = new SessionStore();
  const a = new CodexAdapter({ server: { listeners: new Set(), proc: {}, start() {}, send() {} }, state });
  a.request = async () => ({ data: turns });
  const open = (id: string) => ({ id, status: 'interrupted', completedAt: null, durationMs: null });
  turns = [open('ours')];
  assert.equal(await a.runningElsewhere('t'), true, 'nothing says whose it is');
  state.patch('t', { cutOffTurn: 'ours' });
  assert.equal(await a.runningElsewhere('t'), false);
  // another client's turn right after it counts at once
  turns = [open('theirs'), open('ours')];
  assert.equal(await a.runningElsewhere('t'), true);
  // and once that one ended, the old turn without an end says nothing
  turns = [{ id: 'theirs', status: 'completed', completedAt: 1 }, open('ours')];
  assert.equal(await a.runningElsewhere('t'), false);
});

test("Claude Code: the turn MoPilot's own end cut off is no other app's, and a prompt from a terminal after it is at once", async () => {
  const { createTranscriptWatchers } = require('../electron/app/transcriptWatchers.cjs');
  const state = new SessionStore();
  const external = new ExternalWrites({ state });
  const controller = { state, chatOf: () => 'chat' };
  const api = createTranscriptWatchers({ broadcast: () => {}, claude: { ownWrites: () => false }, live: { external, controller } });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut-off-tail-')), 's.jsonl');
  // what the last run left is older than this one
  let written = Date.now() / 1000 - 5;
  const check = async (...records: string[]) => {
    fs.writeFileSync(file, `${records.join('\n')}\n`);
    fs.utimesSync(file, written, written);
    const on = await api.reconcileClaude('claude:s', file);
    api.forgetClaude('claude:s');
    return on;
  };
  const ours = user('hold on', { uuid: 'u1' });
  const result = user([{ type: 'tool_result', content: 'x'.repeat(1000) }], { uuid: 'r' });
  assert.equal(await check(ours), true, 'nothing says whose it is');
  state.patch('chat', { cutOffTurn: 'u1' });
  assert.equal(await check(ours), false);
  assert.equal(await check(ours, assistant('tool_use'), result), false);
  assert.equal(await check(ours, 'cut off mid-line {"type":'), false);
  // a long turn: its prompt is further back than the first read reaches
  assert.equal(await check(user('before'), assistant('end_turn'), ours, ...Array(1200).fill(result)), false);
  assert.equal(await check(ours, user('from a terminal', { uuid: 'u2' })), true);
  assert.equal(await check(ours, user('no id')), true);
  // no prompt anywhere in the file: nothing says it is ours
  assert.equal(await check(result), true);
  assert.equal(state.get('chat').cutOffTurn, 'u1');
  // an agent that outlived a crash still writes the turn: it runs it, so the turn is not cut off and nothing may be sent beside it
  written = Date.now() / 1000 + 1;
  assert.equal(await check(ours, assistant('tool_use'), result), true);
  assert.equal(state.get('chat').cutOffTurn, null);
});

test('a transcript that is gone ends with no prompt', () => {
  assert.equal(claudeTailPrompt(path.join(dir, 'no-such-transcript.jsonl')), null);
});
