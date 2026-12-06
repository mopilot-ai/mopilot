// A late turn on a Host (the harness's own work after its prompt, electron/harness/acp/lateWork.cjs): its start and end reach the
// chat's stream; MoMo's turn ledger settles no accepted turn on it, a task session's reader does not take it for the end of the
// turn it waits on, and a viewer draws its start at once with no message, never taking a queued one for it (#6260).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProtocol } from '../host/src/protocol.mjs';
import { createEpochStore } from '../host/src/epochs.mjs';
import { createLedger } from '../host/src/ledger.mjs';
import { createGuard } from '../host/src/guard.mjs';
import { createTurnReader } from '../host/src/momoTasks/sessionEvents.mjs';
import { createStartPairs } from '../shared/host/turnStartPairs.mjs';
import { helloParams } from '../shared/host/schema.mjs';

test("a late turn reaches the chat's stream with its start and end; MoMo's ledger hears only the chat's own turn end", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-late-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const quiet = { report: () => undefined };
  const host: any = new EventEmitter();
  host.cancel = () => undefined;
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const ended: any[] = [];
  const momo = { turnEnded: (chatId: string, e: any) => ended.push([chatId, e.turnId]), turnStarted: () => undefined };
  const protocol = createProtocol({ runtime: { host, send: async () => ({ turnId: 't1' }) }, epochs, guard, status: () => ({}), momo });
  const out: any[] = [];
  const conn = protocol.connection((m: object) => out.push(m));
  await conn.call('host.hello', helloParams());
  const key = 'acp:opencode:m1';
  await conn.call('chat.subscribe', { chatId: key, epoch: 1 });
  host.emit('event', { key, kind: 'turnStart', turnId: 'at-1', user: { id: 'u', content: [] } });
  host.emit('event', { key, kind: 'turnEnd', turnId: 'at-1', stopReason: 'end_turn' });
  host.emit('event', { key, kind: 'turnStart', turnId: 'late-1', cwd: '/w', late: true });
  host.emit('event', {
    key,
    kind: 'update',
    turnId: 'late-1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'woke' } },
  });
  host.emit('event', { key, kind: 'turnEnd', turnId: 'late-1', stopReason: 'end_turn', error: null, late: true });
  const told = out
    .map((m) => m.frame)
    .filter((f) => f?.t === 'durable' && f.item.event?.turnId === 'late-1')
    .map((f) => f.item.event.kind);
  assert.deepEqual(told, ['turnStart', 'update', 'turnEnd'], 'viewers of the Host draw the late turn and see it end');
  assert.deepEqual(ended, [[key, 'at-1']]);
});

test("a task session's reader ends on its own turn's end, not on a late turn's", () => {
  const reader = createTurnReader();
  reader.track('c1');
  reader.read('c1', { kind: 'turnStart', turnId: 'at-1' });
  reader.read('c1', { kind: 'update', turnId: 'at-1', update: { sessionUpdate: 'agent_message_chunk', content: { text: 'report' } } });
  assert.equal(reader.read('c1', { kind: 'turnEnd', turnId: 'late-1', stopReason: 'end_turn', late: true }), null);
  assert.deepEqual(reader.read('c1', { kind: 'turnEnd', turnId: 'at-1', stopReason: 'end_turn' }), {
    end: { kind: 'finished', report: 'report' },
  });
});

test('a viewer draws a late start at once, with no message, and never pairs it with a message it queued', () => {
  let asked = 0;
  const pairs = createStartPairs({ unasked: () => (asked++, 'queued words') });
  const start = { key: 'acp:opencode:m1', kind: 'turnStart', turnId: 'late-1', late: true };
  assert.deepEqual(pairs.take({ t: 'event' }, start), [start]);
  const update = { kind: 'update', turnId: 'late-1', update: {} };
  assert.deepEqual(pairs.take({ t: 'event' }, update), [update]);
  assert.equal(asked, 0);
});
