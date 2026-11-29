// A move carries whether the home needs a signed entitlement (#5619): a home that took one hands `entitlementRequired` to the new Host in the sealed bundle, so it never goes back to a bare grant; the Host-bound entitlement.json itself never travels, and a bundle that does not say (an older one) requires nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore: plain ESM without declarations
import { newMoveKey, openBundle, sealBundle } from '../host/src/momoBundle.mjs';
// @ts-ignore
import { moveHome } from '../shared/momoMove.mjs';
import { A, B, host } from './support/host/momoMoveWorld.ts';

const ids = { moveId: 'move-0001' };
const move = (a: any, b: any) => moveHome({ ...ids, from: a.side, to: b.side, target: B, fromName: A.name });

test('a home that needs a signed entitlement hands that on: the new Host needs one too, and its entitlement.json is its own', async (t) => {
  const a = await host(t, A, { gated: true });
  await a.home.start(A);
  await a.home.entitlement.require();
  assert.equal(a.home.entitlement.required(), true);
  const b = await host(t, B, { gated: true });
  assert.equal(b.home.entitlement.required(), false);
  const done = await move(a, b);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(b.home.status().home.state, 'running');
  assert.equal(b.home.entitlement.required(), true, 'the new Host does not go back to a bare grant');
});

test('a home that never took one moves as before, and a Host without a gate ignores the flag', async (t) => {
  const a = await host(t, A, { gated: true });
  await a.home.start(A);
  const b = await host(t, B, { gated: true });
  assert.equal((await move(a, b)).ok, true);
  assert.equal(b.home.entitlement.required(), false);
  // the old home needs one, the new Host has no gate (a build before the entitlement): the move still lands
  const c = await host(t, A, { gated: true });
  await c.home.start(A);
  await c.home.entitlement.require();
  const d = await host(t, B);
  assert.equal((await move(c, d)).ok, true);
  assert.equal(d.home.status().home.state, 'running');
});

test('the bundle says it only when it is so; one that does not say requires nothing', () => {
  const key = newMoveKey();
  const files = [{ path: 'memory/a.json', data: Buffer.from('x') }];
  const dataKey = Buffer.alloc(32, 7);
  const open = (b: { sealed: string }) => openBundle({ moveId: 'move-0001', privateKey: key.privateKey, sealed: b.sealed });
  const plain = sealBundle({ moveId: 'move-0001', files, dataKey, targetKey: key.publicKey });
  assert.equal(open(plain).entitlementRequired, false);
  const required = sealBundle({ moveId: 'move-0001', files, dataKey, targetKey: key.publicKey, entitlementRequired: true });
  assert.equal(open(required).entitlementRequired, true);
  assert.notEqual(open(plain).hash, open(required).hash, 'the flag is inside what the hash covers');
});
