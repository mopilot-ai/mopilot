// The runtime gives the phone auth the account module's revoke, so signing out ends the session at the account service.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

test('the phone auth is made with the account module’s refresh and revoke', async () => {
  rig.reset();
  const revoked: string[] = [];
  S.accountApi.revoke = async (token: string) => (revoked.push(token), true);
  const runtime = rig.create();
  await runtime.start();
  assert.equal(await S.authOptions.revoke('held-refresh-token'), true);
  assert.equal(await S.authOptions.refresh('x').then(() => 'ok'), 'ok');
  assert.deepEqual(revoked, ['held-refresh-token']);
});

test('deleting the account sends the access token and the confirmation to the account service, and refuses before storage is open', async () => {
  rig.reset();
  const deleted: Array<[string, string]> = [];
  S.accountApi.deleteAccount = async (token: string, confirm: string) => void deleted.push([token, confirm]);
  const runtime = rig.create();
  await assert.rejects(runtime.deleteAccount('a@b.co'), /Secure storage unavailable/);
  await runtime.start();
  await runtime.deleteAccount('a@b.co');
  assert.deepEqual(deleted, [['token', 'a@b.co']]);
});

test('the invite is asked with the access token, and before start there is nothing to ask with', async () => {
  rig.reset();
  S.accountApi.accountFeatures = async (token: string) => [token === 'token' ? 'phone' : 'wrong token'];
  const runtime = rig.create();
  assert.equal(await runtime.features(), null);
  await runtime.start();
  assert.deepEqual(await runtime.features(), ['phone']);
});

test('MoMo’s entitlement for a Host is asked with the access token, and before start there is nothing to ask with', async () => {
  rig.reset();
  S.accountApi.momoEntitlement = async (token: string, hostId: string) => ({ entitlement: `${token}:${hostId}`, expiresAt: 1 });
  const runtime = rig.create();
  await assert.rejects(runtime.momoEntitlement!('host-a'), /Secure storage unavailable/);
  await runtime.start();
  assert.deepEqual(await runtime.momoEntitlement!('host-a'), { entitlement: 'token:host-a', expiresAt: 1 });
});
