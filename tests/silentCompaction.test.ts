// A compaction main starts on its own is silent (opts.silent): its turn is told to none of the services that follow a turn's end, and the person's own /compact keeps all of that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, selectSegment, tick } from './support/controller/fixture';

const require = createRequire(import.meta.url);
const { finishTurn, endedTurn } = require('../electron/session/userTurn.cjs');
const { clearIgnored, recentIgnored } = require('../electron/ignored.cjs');
const { guardInput } = require('../electron/session/contract/inputGuard.cjs');

const compact = (silent: boolean) => ({
  id: silent ? 'idle' : 'manual',
  text: '/compact',
  attachments: [],
  opts: { human: !silent, retainInMain: true, ...(silent ? { silent: true } : {}), compact: { args: '' } },
});

/** A chat on Claude Code with every listener of a turn's start and end recorded: the controller's hooks and its notifications. */
function chat(auto = true) {
  const heard: string[] = [];
  const f = setup({ auto, notify: (kind: string) => heard.push(`notify:${kind}`) });
  selectSegment(f.c, f.chats, 'chat', [['claude', 's']]);
  f.c.onFinished = (e: any) => heard.push(`finished:${e.silent ? 'silent' : 'turn'}`);
  f.c.beforeDispatch = async () => void heard.push('dispatch');
  return { ...f, heard };
}

test("the person's own /compact is told to every listener: the dispatch guards, the finished hooks and the turn-end notification", async () => {
  const { c, state, heard } = chat();
  const receipt = await c.send('chat', compact(false), 1, true);
  assert.equal(receipt.action, 'started');
  assert.equal(state.snapshot('chat').activeTurn.silent, undefined);
  c.end('chat');
  assert.deepEqual(heard, ['dispatch', 'finished:turn', 'notify:turn']);
});

test('a compaction main started on its own is told to none of them, whichever way it ends', async () => {
  for (const ending of ['completed', 'failed', 'stopped']) {
    const { c, state, heard } = chat();
    const receipt = await c.send('chat', compact(true), null, true);
    assert.equal(receipt.action, 'started');
    assert.equal(state.snapshot('chat').activeTurn.silent, true);
    assert.equal(state.snapshot('chat').activeTurn.compact, true);
    // the controller says so for the attention feed, which asks as the turn starts
    assert.equal(c.rts.get('chat').silent, true);
    if (ending === 'stopped') c.noteStop('chat');
    c.end('chat', { outcome: ending === 'failed' ? 'failed' : 'completed' });
    assert.equal(c.rts.get('chat').silent, false);
    assert.deepEqual(heard, [], ending);
    // its mark ended with it: the person's next compaction is theirs and is heard
    const next = await c.send('chat', compact(false), 1, true);
    assert.equal(next.action, 'started');
    assert.equal(state.snapshot('chat').activeTurn.silent, undefined);
    c.end('chat');
    assert.deepEqual(heard, ['dispatch', 'finished:turn', 'notify:turn'], ending);
  }
});

test('a harness that quits during a silent compaction ends it as a failed silent turn: no crash, and what was queued meanwhile goes', async () => {
  const { c, state, heard } = chat();
  await c.send('chat', compact(true), null, true);
  assert.equal(c.rts.get('chat').silent, true);
  assert.equal(c.crash('chat', 'The agent quit', undefined), true);
  assert.equal(c.rts.get('chat').silent, false);
  assert.equal(state.snapshot('chat').turn, 'idle');
  assert.equal(state.snapshot('chat').crashed, null);
  assert.deepEqual(heard, []);
});

test("a crash while the person's own compaction runs is still a crash", async () => {
  const { c, state } = chat();
  await c.send('chat', compact(false), 1, true);
  assert.equal(c.crash('chat', 'The agent quit', undefined), true);
  assert.equal(state.snapshot('chat').turn, 'crashed');
});

test('a silent turn ends through onFreed, and every other turn through onFinished; a failing hook is noted, never thrown', async () => {
  clearIgnored();
  const told: string[] = [];
  const hooks = { onFinished: (e: any) => told.push(`finished:${e.chatId}`), onFreed: (id: string) => told.push(`freed:${id}`) };
  finishTurn(hooks, { chatId: 'c' });
  finishTurn(hooks, { chatId: 'c', silent: true });
  // no onFreed hook at all is fine
  finishTurn({ onFinished: hooks.onFinished }, { chatId: 'c', silent: true });
  assert.deepEqual(told, ['finished:c', 'freed:c']);
  finishTurn(
    {
      onFinished: () => {
        throw new Error('sync');
      },
    },
    { chatId: 'c' },
  );
  finishTurn({ onFinished: () => Promise.reject(new Error('async')) }, { chatId: 'c' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(recentIgnored().filter((e: any) => /turn-finished hook/.test(e.context)).length, 2);
});

test('a silent turn that ends frees what waited, through the controller own hook and never through onFinished', async () => {
  const { c, heard } = chat();
  const freed: string[] = [];
  c.onFreed = (id: string) => freed.push(id);
  await c.send('chat', compact(true), null, true);
  c.end('chat');
  assert.deepEqual(freed, ['chat']);
  assert.deepEqual(heard, []);
});

test('the last look is taken again at the start: a guard that says no refuses before anything changes, with no crash card', async () => {
  const { c, state, heard } = chat();
  const item = compact(true);
  let current = true;
  guardInput(item, () => current);
  current = false;
  const receipt = await c.send('chat', item, null, true);
  assert.notEqual(receipt.action, 'started');
  assert.equal(state.snapshot('chat').turn, 'idle');
  assert.equal(state.snapshot('chat').crashed, null);
  assert.deepEqual(heard, []);
});

test('a harness that is switched off is no card for a compaction nobody asked for', async () => {
  const { c, state } = chat();
  c.killed = () => 'Claude Code is switched off';
  const receipt = await c.send('chat', compact(true), null, true);
  assert.notEqual(receipt.action, 'started');
  assert.equal(state.snapshot('chat').turn, 'idle');
  assert.equal(state.snapshot('chat').crashed, null);
});

test('a silent start that fails ends as a silent turn that drains: no crash shows and no listener is told', async () => {
  const { c, state, heard, execs } = chat(false);
  const sent = c.send('chat', compact(true), null, true);
  await tick();
  execs.at(-1)?.done({ started: false, error: 'refused' });
  const receipt = await sent;
  assert.notEqual(receipt.action, 'started');
  assert.equal(state.snapshot('chat').turn, 'idle');
  assert.equal(state.snapshot('chat').crashed, null);
  assert.deepEqual(heard, []);
});

test("a turn's completion says it was silent only when it was", () => {
  assert.deepEqual(endedTurn({ id: 't', human: false, silent: true }), { turnId: 't', person: false, silent: true });
  assert.deepEqual(endedTurn({ id: 't', human: true }), { turnId: 't', person: true });
  assert.deepEqual(endedTurn(null), { turnId: null, person: false });
});

test("a failed result of main's own compaction tells no failure hook (no limit card, no failed last message); the person's own does", async () => {
  const { c } = chat();
  const failures: string[] = [];
  c.onFailure = (chatId: string, f: any) => failures.push(`${chatId}:${f.message}`);
  await c.send('chat', compact(true), null, true);
  c.claudeResulted('chat', c.rts.get('chat'), { result: 'Not enough messages to compact.' }, true);
  assert.deepEqual(failures, []);
  assert.equal(c.rts.get('chat').silent, false);
  await c.send('chat', compact(false), 1, true);
  c.claudeResulted('chat', c.rts.get('chat'), { result: 'boom' }, true);
  assert.equal(failures.length, 1);
});
