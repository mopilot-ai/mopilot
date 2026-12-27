// What this phone holds of its machines in memory goes with the sign-in, and with a machine that is removed: messages that wait, chats it started, moves under way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { toBase64 } from '../shared/remote/envelope.mjs';
import { createDirectHosts } from '../mobile/src/remote/directHosts.ts';
import { rig } from './support/phone/host-chat-rig.ts';
import { waitFor } from './support/waitFor.ts';

const CHAT = 'acp:host-claude:c1';

/** Two machines of one account, and no network: whatever is typed for them waits. */
async function offline(t: { after(fn: () => void): void }) {
  const prim = createNodePrimitives();
  const identity = { ed: prim.edKeypair() };
  const record = (machineId: string, pairId: string) => ({
    machineId,
    hostKey: 'a'.repeat(32),
    name: machineId,
    features: [],
    hostId: `h_${machineId}`,
    pairId,
    relayUrl: 'wss://r/v1/ws',
    root: toBase64(prim.randomBytes(32)),
  });
  const box: { hosts: Record<string, object> } = {
    hosts: { one: record('one', 'p_pair00001'), two: record('two', 'p_pair00002') },
  };
  const direct = createDirectHosts({
    prim,
    vault: {
      getHosts: async () => box.hosts,
      putHost: async () => undefined,
      removeHost: async (id: string) => {
        const { [id]: gone, ...rest } = box.hosts;
        box.hosts = rest;
        return !!gone;
      },
      getIdentity: async () => identity,
    } as never,
    relayUrl: 'wss://r/v1/ws',
    auth: { relayToken: async () => 'tok', relayExpiresAt: () => 0 },
    open: () => {
      throw new Error('no network');
    },
    request: async () => ({}),
    deviceName: () => 'Test phone',
  });
  t.after(() => direct.phones.background());
  await direct.phones.load();
  const type = (pairId: string, text: string) => void direct.chat.outbox.add({ pairId, chatId: CHAT, text, attachments: [] });
  type('one', 'for the first');
  type('two', 'for the second');
  const texts = () => direct.chat.items().map((i) => i.text);
  await waitFor(() => direct.chat.items().length === 2 && direct.chat.items().every((i) => i.status === 'queued'), 'both to wait');
  return { direct, box, texts };
}

test('signing out takes back the messages that wait for the account’s machines and the chats it started there', async (t) => {
  const { direct, box, texts } = await offline(t);
  const begun = direct.chat.begin('claude');
  direct.chat.launch('one', begun, { text: 'build it' });
  assert.equal(texts().length, 3);
  assert.equal(direct.chat.hostOf(begun.chatId), 'one');
  box.hosts = {};
  await direct.afterSignOut();
  assert.deepEqual(texts(), []);
  assert.equal(direct.chat.hostOf(begun.chatId), undefined);
});

test('a machine that is removed takes the messages that wait for it, and no other’s', async (t) => {
  const { direct, texts } = await offline(t);
  await direct.phones.forget('one');
  assert.deepEqual(texts(), ['for the second']);
});

test('a move or a mode that was chosen under the last account is not held for the next', async () => {
  const r = rig();
  r.kit.held.moving.set(CHAT, { harness: 'codex' } as never);
  r.kit.held.permits.set(CHAT, 'plan' as never);
  r.kit.forget();
  assert.deepEqual([r.kit.held.moving.size, r.kit.held.permits.size], [0, 0]);
});
