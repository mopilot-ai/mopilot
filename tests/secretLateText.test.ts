// An ACP reply whose end could begin a saved value is held back until it is whole or over: every way a turn, or what comes
// after one, ends gives it to its own reply, in the windows and in the record, and none to the next.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { INIT, fakeSpawn } from './support/electron-acp-fake.ts';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { AcpHost } = require('../electron/harness/acp.cjs');
const { ItemsLog } = require('../electron/platform/chats.cjs');
const { QUIET_MS } = require('../electron/harness/acp/lateWork.cjs');
const { redactor, DOTS } = require('../shared/secretRedact.cjs');

const KEY = 'acp:antigravity:c1';
const VALUE = 'sk-proj-Late1Text2Value3';
redactor.add('LATE', VALUE);
const REPLY = 'The build passed all tests';

const chunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

/** A chat whose first prompt was answered. `lateWork`: the harness's work after a prompt is a turn of its own (opencode). */
async function opened(t: any, clock: ReturnType<typeof useFakeClock>, lateWork: boolean) {
  const items = new ItemsLog(path.join(fs.mkdtempSync(path.join(tmpdir(), 'secret-late-')), 'items'));
  const events: any[] = [];
  let hold = false;
  const sp = fakeSpawn({
    initialize: () => INIT({ loadSession: true }),
    'session/new': () => ({ sessionId: 's1' }),
    'session/load': (_p: any, proc: any) => {
      for (const text of ['I fixed the ', 'failing tests']) proc.notify('session/update', { sessionId: 's1', update: chunk(text) });
      return {};
    },
    'session/prompt': () => (hold ? new Promise(() => {}) : { stopReason: 'end_turn' }),
  });
  const start = () => {
    const host = new AcpHost({
      items,
      ids: ['antigravity'],
      quirks: (id: string) => ({ ...Q.quirks(id), lateWork }),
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
    t.after(() => host.closeAll());
    return host;
  };
  t.after(() => items.drain());
  const r = {
    host: start(),
    clock,
    sp,
    restart() {
      r.host.closeAll();
      r.host = start();
    },
    hold: () => (hold = true),
    ends: () => events.filter((e) => e.kind === 'turnEnd').length,
    async send(said: string) {
      const before = r.ends();
      await r.host.send(KEY, { cwd: '/repo', blocks: [{ type: 'text', text: said }], display: said }, { uuid: said, human: 1 });
      if (!hold) await waitFor(() => r.ends() > before, 'the turn to end');
    },
    /** What the agent sends, taken in by the host. */
    async says(update: any) {
      const before = events.length;
      sp.procs.at(-1)!.notify('session/update', { sessionId: 's1', update });
      await waitFor(() => events.length > before, 'the update to arrive');
    },
    /** The texts by turn, in the windows; the record must say the same. */
    async texts() {
      const by = (rows: any[]) => {
        const out: Record<string, string> = {};
        for (const { turnId, update } of rows) {
          const id = /^late-/.test(turnId) ? 'late' : turnId;
          out[id] = (out[id] ?? '') + update.content.text;
        }
        return out;
      };
      await items.flush(KEY);
      const shown = by(events.filter((e) => e.kind === 'update'));
      assert.deepEqual(by((await items.readAsync(KEY)).filter((x: any) => x.t === 'update')), shown);
      return shown;
    },
  };
  await r.host.ensure(KEY, { cwd: '/repo', chatId: 'c1' });
  await r.send('first');
  return r;
}

test('work after the prompt keeps its last letters when it goes quiet, and the next turn starts with none of them', async (t) => {
  const r = await opened(t, useFakeClock(t, 1_700_000_000_000), true);
  await r.says(chunk(REPLY));
  assert.deepEqual(await r.texts(), { late: REPLY.slice(0, -1) });
  r.clock.advance(QUIET_MS);
  assert.deepEqual(await r.texts(), { late: REPLY });
  r.hold();
  await r.send('second');
  await r.says(chunk('Hello there.'));
  assert.deepEqual(await r.texts(), { late: REPLY, 'at-second': 'Hello there.' });
});

const OVER: Record<string, (r: any) => unknown> = {
  'the next prompt': (r) => r.send('second'),
  'a Stop': (r) => r.host.cancel(KEY),
  'closing the chat': (r) => r.host.close(KEY),
  'the agent exiting': async (r) => {
    r.sp.procs[0].exit(1);
    await waitFor(() => !r.host.chats.has(KEY), 'the chat to close');
  },
};
for (const [what, end] of Object.entries(OVER)) {
  test(`work after the prompt keeps its last letters over ${what}`, async (t) => {
    const r = await opened(t, useFakeClock(t, 1_700_000_000_000), true);
    await r.says(chunk(REPLY));
    await end(r);
    assert.deepEqual(await r.texts(), { late: REPLY });
  });
  test(`a reply that joined the turn before it keeps its last letters over ${what}`, async (t) => {
    const r = await opened(t, useFakeClock(t, 1_700_000_000_000), false);
    await r.says(chunk(REPLY));
    await end(r);
    assert.deepEqual(await r.texts(), { 'at-first': REPLY });
  });
}

test('a reply that joined the turn before it is whole once it is quiet, and a value in it is covered', async (t) => {
  const r = await opened(t, useFakeClock(t, 1_700_000_000_000), false);
  await r.says(chunk(`It used ${VALUE.slice(0, 9)}`));
  r.clock.advance(QUIET_MS - 1);
  await r.says(chunk(`${VALUE.slice(9)} for all test`));
  await r.says(chunk('s'));
  r.clock.advance(QUIET_MS);
  assert.deepEqual(await r.texts(), { 'at-first': `It used LATE ${DOTS} for all tests` });
});

test('a chat closed while its prompt runs keeps the last letters; a Stop lets out no half of a value', async (t) => {
  const r = await opened(t, useFakeClock(t, 1_700_000_000_000), false);
  r.hold();
  await r.send('second');
  await r.says(chunk(`It is ${VALUE.slice(0, 9)}`));
  r.host.cancel(KEY);
  assert.deepEqual(await r.texts(), { 'at-second': 'It is ' });
  await r.says(chunk(`${VALUE.slice(9)}, and `));
  await r.says(chunk('that is all it says'));
  r.host.close(KEY);
  assert.deepEqual(await r.texts(), { 'at-second': `It is LATE ${DOTS}, and that is all it says` });
});

test('the history an agent replays when a chat is opened again leaves nothing in the next reply', async (t) => {
  const r = await opened(t, useFakeClock(t, 1_700_000_000_000), false);
  r.restart();
  r.hold();
  await r.send('second');
  assert.ok(r.sp.procs.at(-1)!.received.some((m: any) => m.method === 'session/load'));
  await r.says(chunk('Hello there.'));
  assert.deepEqual(await r.texts(), { 'at-second': 'Hello there.' });
});
