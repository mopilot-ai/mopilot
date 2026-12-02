// A switch's first message gives the session the chat moved to the chat's name (#5929, ChatController carryName): only once
// that message started (the new session exists then), never for a turn with no switch, and a failed carry ends nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { recentIgnored, clearIgnored } = require('../electron/ignored.cjs');

function setup(o: { started?: boolean | (() => boolean); carry?: (chatId: string) => Promise<void> } = {}) {
  const records = new Map<string, any>([['chat', { segments: [{ kind: 'codex', nativeId: 'cx' }], meta: {} }]]);
  const state = new SessionStore();
  const carried: string[] = [];
  const starts = () => (typeof o.started === 'function' ? o.started() : o.started !== false);
  const startTurn = async () => (starts() ? { started: true, turnId: 't1' } : { started: false, error: 'refused' });
  const controller = new ChatController({
    state,
    chats: { records, record: (id: string) => records.get(id) },
    codex: { startTurn, steer: startTurn, peerCapabilities: () => ({ steer: true }) },
    claudeTurns: { startTurn, steer: startTurn, peerCapabilities: () => ({ steer: true }) },
    acpTurns: { startTurn, peerCapabilities: () => ({ steer: false }) },
    carryName: o.carry ?? (async (chatId: string) => void carried.push(chatId)),
  });
  // the switch settles: the chat's record gains the Claude session it moved to
  controller.switcher = {
    perform: async () => {
      records.get('chat').segments.push({ kind: 'claude', nativeId: 'cl' });
      return { ready: true };
    },
  };
  return { controller, state, carried };
}

const send = (c: any) => c.send('chat', { text: 'go on', attachments: [], opts: { human: true } }, null);

test('the first message on the harness a chat switched to carries its name there', async () => {
  const f = setup();
  f.state.patch('chat', { pendingSwitch: { harness: 'claude', mode: 'auto', model: null } });
  await send(f.controller);
  await waitFor(() => f.carried.length === 1);
  assert.deepEqual(f.carried, ['chat']);
});

test('a message with no switch, and a switch whose message did not start, carry nothing', async () => {
  const plain = setup();
  await send(plain.controller);
  const refused = setup({ started: false });
  refused.state.patch('chat', { pendingSwitch: { harness: 'claude', mode: 'auto', model: null } });
  await send(refused.controller);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([...plain.carried, ...refused.carried], []);
});

test('a switch whose first message failed carries the name with the retry that starts, once', async () => {
  let tries = 0;
  const f = setup({ started: () => ++tries > 1 });
  f.state.patch('chat', { pendingSwitch: { harness: 'claude', mode: 'auto', model: null } });
  const settled = () => waitFor(() => f.state.get('chat').turn !== 'running' && f.state.get('chat').turn !== 'starting');
  await send(f.controller);
  await waitFor(() => tries === 1);
  await settled();
  assert.deepEqual(f.carried, []);
  assert.equal(f.state.get('chat').pendingSwitch, null, 'the switch settled: the retry carries none');
  await send(f.controller);
  await waitFor(() => f.carried.length === 1);
  // the next turn on the same session has nothing to carry
  f.controller.end('chat');
  await send(f.controller);
  await waitFor(() => tries >= 3);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(f.carried, ['chat']);
});

test('a carry that throws is noted; the turn goes on', async () => {
  clearIgnored();
  const f = setup({
    carry: () => {
      throw new Error('no name for you');
    },
  });
  f.state.patch('chat', { pendingSwitch: { harness: 'claude', mode: 'auto', model: null } });
  await send(f.controller);
  await waitFor(() => recentIgnored().some((e: any) => /switched to/.test(e.context)));
  assert.notEqual(f.state.get('chat').turn, 'crashed');
});
