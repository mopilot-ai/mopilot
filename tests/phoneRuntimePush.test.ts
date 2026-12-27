// Push token registration rides the runtime's one relay socket, opened for it when none is open and shared with whatever else uses it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

test('register and unregister open the relay socket when it is down and let it go when nothing else wants it', async () => {
  rig.reset();
  const runtime = await rig.ready();
  assert.equal(S.sockets, 0, 'nothing wants the relay yet');
  await runtime.pushRegister('apns', 'tok');
  assert.equal(S.sockets, 1);
  assert.deepEqual(S.drops, [{ code: 1000, reason: 'not wanted' }]);
  await runtime.pushUnregister();
  assert.deepEqual(S.registrations, ['register:apns:tok', 'unregister']);
  assert.equal(S.sockets, 2);
  assert.equal(S.socketOpen, false);
  runtime.disconnect();
});

test('registrations made together share one socket', async () => {
  rig.reset();
  const runtime = await rig.ready();
  await Promise.all([runtime.pushRegister('apns', 'tok'), runtime.activityRegister('ab')]);
  assert.equal(S.sockets, 1);
  assert.deepEqual([...S.registrations].sort(), ['activity:ab', 'register:apns:tok']);
  runtime.disconnect();
});

test('a socket that is already open for the chosen computer carries the registration without another dial and stays open', async () => {
  rig.reset();
  const runtime = await rig.online();
  const before = S.sockets;
  await runtime.pushRegister('fcm', 'abc');
  assert.deepEqual(S.registrations, ['register:fcm:abc']);
  assert.equal(S.sockets, before);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(S.socketOpen, true);
  runtime.disconnect();
});

test('the Live Activity token rides the relay socket too, opening it first when it is down', async () => {
  rig.reset();
  const runtime = await rig.ready();
  await runtime.activityRegister('ab');
  assert.equal(S.sockets, 1);
  await runtime.activityUnregister();
  assert.deepEqual(S.registrations, ['activity:ab', 'activity.unregister']);
  runtime.disconnect();
});

test('a relay that cannot be reached rejects the registration so the next sync retries it', async () => {
  rig.reset();
  const runtime = await rig.ready();
  S.dial = 'fail';
  await assert.rejects(runtime.pushRegister('fcm', 'tok'), /connection failed/);
  await assert.rejects(runtime.pushUnregister(), /connection failed/);
  await assert.rejects(runtime.activityRegister('cd'), /connection failed/);
  await assert.rejects(runtime.activityUnregister(), /connection failed/);
  assert.deepEqual(S.registrations, []);
  S.dial = 'open';
  await runtime.pushRegister('fcm', 'tok');
  assert.deepEqual(S.registrations, ['register:fcm:tok'], 'the retry goes through');
  runtime.disconnect();
});
