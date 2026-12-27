// A tap on a machine's card (shared/remote/phoneHosts.mjs `answer`): a retry is the same request, another choice is another one, and a session that did not open has asked nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './support/phone/host-rig.ts';
import { answeredState, failureState } from '../mobile/src/remote/hostCards.ts';

const MACHINE = 'ssh:box';

async function withCard(o: Parameters<typeof rig>[0]) {
  const r = rig({ requestMs: 200, ...o });
  await r.phones.load();
  await r.settle(r.phones.refresh(MACHINE));
  const id = r.cards.list()[0].id;
  return {
    r,
    tap: (optionId: string, form?: object) =>
      r.settle(
        r.phones.answer(
          MACHINE,
          'build-box',
          id,
          optionId,
          (e: any) => failureState(e, 'build-box', optionId),
          (k: any) => answeredState(k, null),
          form,
        ),
      ),
    sent: () => r.seen.filter((m) => m.method === 'chat.answer').map((m) => m.params),
    state: () => r.cards.list()[0]?.state,
  };
}

test('Deny after an Allow whose answer was lost is a request of its own: under the key of the first the Host would answer with what it did for that one', async () => {
  const c = await withCard({ answer: (_m, n) => (n === 1 ? 'silent' : { result: { ok: true } }) });
  await c.tap('a');
  assert.equal(c.state().kind, 'unreachable', 'the buttons are live again');
  await c.tap('d');
  const [allow, deny] = c.sent();
  assert.deepEqual([allow.optionId, deny.optionId], ['a', 'd']);
  assert.notEqual(allow.key, deny.key);
});

test('the same choice tried again is the same request, and a form with other words in it is not', async () => {
  const again = await withCard({ answer: (_m, n) => (n === 1 ? 'silent' : { result: { ok: true } }) });
  await again.tap('a');
  await again.tap('a');
  assert.equal(again.sent()[0].key, again.sent()[1].key);

  const form = await withCard({ answer: (_m, n) => (n < 3 ? 'silent' : { result: { ok: true } }) });
  await form.tap('submit', { action: 'accept', content: { q: 'yes' } });
  await form.tap('submit', { action: 'accept', content: { q: 'yes' } });
  await form.tap('submit', { action: 'accept', content: { q: 'no' } });
  const keys = form.sent().map((p) => p.key);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
});

test('a card whose machine does not let the phone in now waits on, and is closed only when the machine removed this phone', async () => {
  let hello: any = null;
  const c = await withCard({ hello: () => hello });
  c.r.phones.background();
  hello = { error: 'This Host has connections turned off.', code: 'connections_off' };
  await c.tap('a');
  assert.deepEqual(c.state(), { kind: 'unreachable', optionId: 'a' });
  assert.deepEqual(c.sent(), []);
  hello = null;
  await c.tap('a');
  assert.equal(c.state().kind, 'closed');
  assert.equal(c.sent().length, 1);

  let out: any = null;
  const gone = await withCard({ hello: () => out });
  gone.r.phones.background();
  out = { error: 'This Mac removed this client.', code: 'unknown_client', details: { linkRemoved: true } };
  await gone.tap('a');
  assert.notEqual(gone.state()?.kind, 'unreachable', 'there is nothing left to try');
  assert.deepEqual(gone.sent(), []);
});
