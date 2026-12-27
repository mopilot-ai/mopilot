// What a machine's refusal means for a message on the phone: one the Host made before it did anything, or before the message left, is "not sent" with its reason and Retry; only what nobody can know is "may have reached the chat".
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore: plain ESM without declarations
import { NOT_DONE } from '../host/src/ledger.mjs';
import { createHostChatKit } from '../mobile/src/remote/hostChat.ts';
import { HOST_NOT_DONE, notSent, pathLost } from '../mobile/src/remote/hostRefused.ts';
import { failedSend, sendLost } from '../mobile/src/outbox.ts';
import { rig } from './support/phone/host-chat-rig.ts';
import { waitFor } from './support/waitFor.ts';

const refusal = (code: string, message = 'words') => Object.assign(new Error(message), { code });

test('the phone and the Host mean the same refusals by "nothing was done"', () => {
  assert.deepEqual([...HOST_NOT_DONE].sort(), [...NOT_DONE].sort());
});

test('a refusal with nothing done keeps its reason, its code and Retry; one nobody knows stays uncertain', () => {
  for (const code of HOST_NOT_DONE)
    assert.deepEqual(failedSend(refusal(code)), { status: 'failed', error: 'words', errorCode: code }, code);
  const unknown = failedSend(refusal('internal'));
  assert.deepEqual([unknown.uncertain, unknown.final], [true, true]);
});

test('a lost path is waited out, whatever was asked; before a message left any other reason is a plain refusal', () => {
  for (const code of ['unreachable', 'timeout']) {
    assert.equal(sendLost(pathLost(refusal(code))), true, code);
    assert.equal(sendLost(notSent(refusal(code))), true, code);
  }
  const off = refusal('connections_off', 'This Host has connections turned off.');
  assert.equal(pathLost(off), off, 'the answer to a message is told as it came');
  assert.deepEqual([notSent(off).message, (notSent(off) as any).code], ['This Host has connections turned off.', 'failed']);
  assert.equal((notSent(refusal('agent_signed_out')) as any).code, 'agent_signed_out');
  assert.equal(notSent('No.').message, 'No.');
});

function kitOver(session: () => Promise<any>) {
  const r: any = rig();
  r.phones.session = session;
  let n = 0;
  return createHostChatKit({
    phones: () => r.phones,
    cards: r.cards,
    newId: () => (++n).toString(16).padStart(32, 'd'),
    changed: () => undefined,
  });
}

test('a machine that does not let the phone in now has not taken the message: its reason shows with Retry, and Retry sends it', async () => {
  const sent: any[] = [];
  let off = true;
  const kit = kitOver(async () => {
    if (off) throw refusal('connections_off', 'This Host has connections turned off.');
    return { send: async (p: any) => (sent.push(p), {}), subscribe: async () => ({}) };
  });
  const id = kit.outbox.add({ pairId: 'm1', chatId: 'acp:host-claude:c1', text: 'hello', attachments: [] });
  await waitFor(() => kit.items()[0]?.status === 'failed', 'the refusal');
  const [item] = kit.items();
  assert.deepEqual([item.error, item.uncertain, item.final], ['This Host has connections turned off.', undefined, undefined]);
  off = false;
  assert.equal(kit.outbox.retry(id), true);
  await waitFor(() => kit.items().length === 0, 'the message to go');
  assert.deepEqual(
    sent.map((p) => p.text),
    ['hello'],
  );
});

test('an agent that is signed out on the machine refuses the message with its reason, and it can go again', async () => {
  let out = true;
  const kit = kitOver(async () => ({
    subscribe: async () => ({}),
    send: async () => {
      if (out) throw refusal('login_signed_out', 'Claude Code is signed out on Studio.');
      return {};
    },
  }));
  const id = kit.outbox.add({ pairId: 'm1', chatId: 'acp:host-claude:c1', text: 'hello', attachments: [] });
  await waitFor(() => kit.items()[0]?.status === 'failed', 'the refusal');
  assert.equal(kit.items()[0].error, 'Claude Code is signed out on Studio.');
  out = false;
  assert.equal(kit.outbox.retry(id), true);
  await waitFor(() => kit.items().length === 0, 'the message to go');
});
