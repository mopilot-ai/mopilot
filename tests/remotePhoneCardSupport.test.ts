// phoneCardSupport (#6243, electron/remote/service.cjs): whether every paired phone can render a role:'note' card of
// a kind, from its own cardKinds said on machine.hello (shared/remote/schema.mjs, methods/read.cjs). True with none
// paired, or once every paired phone said the kind; a cardKinds-less hello (an old phone, or another call site that
// never sends it, e.g. mobile/src/remote/machines.ts) never lowers what a connection already reported, only raises it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './support/remote-kit.ts';

const ok = (r: any) => (assert.equal(r.ok, true, JSON.stringify(r.error)), r.result);

test('phoneCardSupport', async () => {
  const r = rig();
  const [p1, p2] = [r.phone('p1'), r.phone('p2')]; // kept across calls: a fresh phone() restarts the request-id counter
  const sup = () => r.service.phoneCardSupport('routine');
  assert.equal(sup(), false, 'a paired phone that has not said hello yet counts as unsupporting');
  ok(await p1.ask('machine.hello', { cardKinds: ['routine'] }));
  assert.equal(sup(), false, 'p2 still has not said');
  ok(await p2.ask('machine.hello', {}));
  assert.equal(sup(), false, 'a plain hello changed nothing');
  ok(await p2.ask('machine.hello', { cardKinds: ['routine'] }));
  assert.equal(sup(), true);
  ok(await p2.ask('machine.hello', {}));
  assert.equal(sup(), true, 'a later cardKinds-less hello in the same connection does not undo it');
  assert.equal(r.service.phoneCardSupport('draft'), false, 'a kind neither phone named');
});
