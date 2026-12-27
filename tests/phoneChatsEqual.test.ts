// A machine chat on the phone against the real Host's protocol (host/src/protocol.mjs): after every step of a random run, with breaks, re-reads and the chat left and opened again, the page shows what a phone that opens the chat now is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEpochStore } from '../host/src/epochs.mjs';
import { createGuard } from '../host/src/guard.mjs';
import { createLedger } from '../host/src/ledger.mjs';
import { createProtocol } from '../host/src/protocol.mjs';
import { FEATURES, helloParams } from '../shared/host/schema.mjs';
import { createPhoneChats } from '../shared/remote/phoneChats.mjs';
import { displayRows, keyedRows, snapshot, update } from '../mobile/src/presentation/thread.ts';

const quiet = { report: () => undefined };

/** A real Host over a runtime that says what the test tells it to. */
function startHost() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-chats-equal-'));
  const host: any = new EventEmitter();
  host.cancel = () => undefined;
  const runtime: any = {
    host,
    send: async () => ({ turnId: 't' }),
    prepare: async () => undefined,
    permit: () => true,
    familyOf: () => 'acp',
  };
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const protocol = createProtocol({ runtime, epochs, guard, status: () => ({ running: true }) });
  return { protocol, tell: (event: object) => host.emit('event', event) };
}

/** One phone on that Host. `cut` drops its connection; the next request opens another. */
function phone(protocol: any) {
  const snapshots: number[] = [];
  let conn: any = null;
  const open = () => {
    const mine: any = protocol.connection((line: any) => {
      if (conn !== mine) return;
      if (line.frame?.t === 'hello') snapshots.push(line.frame.snapshot?.items.length ?? 0);
      // as it comes over the wire
      chats.onEvent('m', JSON.parse(JSON.stringify(line)));
    });
    return (conn = mine);
  };
  const call = async (method: string, p: object) => {
    const c = conn ?? open();
    c.ready ??= c.call('host.hello', { ...helloParams(), features: [...FEATURES] });
    await c.ready;
    return c.call(method, p);
  };
  const session: any = { subscribe: (p: object) => call('chat.subscribe', p), history: (p: object) => call('chat.history', p) };
  const listeners = new Set<(e: any) => void>();
  const chats = createPhoneChats({
    host: async () => session,
    hostKeyOf: () => 'a'.repeat(64),
    emit: (_chatId: string, event: any) => listeners.forEach((fn) => fn(event)),
  });
  return {
    chats,
    snapshots,
    listeners,
    cut: () => {
      conn?.close?.();
      conn = null;
      chats.sessionEnded('m');
    },
  };
}

/** The page of a chat: read, then kept by its events, and read again when they say so. */
function pageOf(p: ReturnType<typeof phone>, chatId: string) {
  let thread: any = null;
  const hear = (event: any) => void (thread &&= update(thread, event));
  p.listeners.add(hear);
  const read = async () => void (thread = snapshot(await p.chats.follow('m', chatId)));
  return {
    read,
    stale: () => thread.historyStale,
    leave: () => (p.chats.unfollow(chatId), (thread = null)),
    shows: () => keyedRows(displayRows(thread)).map((r) => [r.key, r.role, r.text]),
  };
}

/** Numbers that look random and are the same on every run (mulberry32). */
function dice(seed: number) {
  let a = seed;
  return (sides: number) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % sides;
  };
}

test('whatever happens on the way, the page shows what opening the chat now would show, and reads the log once', async () => {
  const { protocol, tell } = startHost();
  let compared = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const roll = dice(seed);
    const chatId = `acp:fake:c${seed}`;
    const p = phone(protocol);
    const page = pageOf(p, chatId);
    let turn = 0;
    let running = false;
    let part = 0;
    let call = 0;
    let open: string | null = null;
    const say = (up: object) => tell({ kind: 'update', turnId: `t${turn}`, update: up });
    const chunk = (sessionUpdate: string, messageId: string, extra: object = {}) =>
      say({ sessionUpdate, messageId, content: { type: 'text', text: ['one ', 'two\n\n', '**three** ', 'four. '][roll(4)] }, ...extra });
    const step = () => {
      if (!running) {
        turn += 1;
        running = true;
        tell({
          kind: 'turnStart',
          key: chatId,
          turnId: `t${turn}`,
          user: { id: `u${turn}`, clientId: `cl${turn}`, content: [{ type: 'text', text: `ask ${turn}` }] },
        });
        return;
      }
      const what = roll(12);
      if (what < 5) chunk('agent_message_chunk', `m${part}`);
      else if (what === 5) chunk('agent_thought_chunk', `r${part}`);
      else if (what === 6) chunk('agent_message_chunk', 'sub', { _meta: { claudeCode: { parentToolUseId: 'tool-1' } } });
      else if (what === 7) part += 1;
      else if (what === 8) {
        open = `c${++call}`;
        say({ sessionUpdate: 'tool_call', toolCallId: open, title: `run ${call}`, kind: 'execute', status: 'in_progress' });
      } else if (what === 9 && open)
        say({ sessionUpdate: 'tool_output_delta', toolCallId: open, content: { type: 'text', text: 'printed\n' } });
      else if (what === 10 && open) {
        say({ sessionUpdate: 'tool_call_update', toolCallId: open, status: roll(3) ? 'completed' : 'failed' });
        open = null;
      } else if (what === 11) {
        tell({ kind: 'turnEnd', turnId: `t${turn}`, stopReason: roll(4) ? 'end_turn' : 'cancelled' });
        running = false;
        open = null;
      }
    };
    step();
    await page.read();
    for (let n = 0; n < 70; n++) {
      const move = roll(14);
      if (move === 0) {
        // the connection goes, things happen, it is back
        p.cut();
        for (let k = roll(6); k > 0; k--) step();
        await page.read();
      } else if (move === 1) {
        // the chat is left and opened again
        page.leave();
        for (let k = roll(4); k > 0; k--) step();
        await page.read();
      } else if (move === 2) {
        // things happen while it is read
        const reading = page.read();
        step();
        await Promise.resolve();
        step();
        await reading;
      } else step();
      if (page.stale()) await page.read();
      const other = phone(protocol);
      const fresh = pageOf(other, chatId);
      await fresh.read();
      const shown = page.shows();
      assert.deepEqual(shown, fresh.shows(), `run ${seed}, step ${n}`);
      assert.ok(!JSON.stringify(shown).includes('printed'), 'what a command prints is no reply');
      other.cut();
      compared += 1;
    }
    // the first read brings the log; every later one only what came after
    assert.deepEqual(p.snapshots.slice(1).filter(Boolean), [], `run ${seed}`);
    p.cut();
  }
  assert.equal(compared, 24 * 70);
});
