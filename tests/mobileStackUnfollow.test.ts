// Mobile Remote end to end: a chat closed on the phone during an outage is not followed by the computer any more once the phone is back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until } from './support/mobileStack.ts';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const followPath = '../mobile/src/presentation/follow.ts';
const { followRequest, holdFollow } = await import(followPath);

async function reading() {
  const relay = await startRelay();
  const mac = await startMac(relay);
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  await phone.runtime.connect(pairId);
  mac.known.add('c1');
  const close = holdFollow(phone.runtime, 'c1');
  await followRequest(phone.runtime, 'c1', 'chat.follow');
  const followed = () => (mac.service as any).phones.get(pairId).client.follows.has('c1');
  assert.equal(followed(), true);
  return { phone, close, followed };
}

test('a chat closed while online is unfollowed', async () => {
  const { close, followed } = await reading();
  close();
  await until(() => !followed(), 'the computer to hear of it');
});

test('a chat closed in an outage the person was told about is unfollowed once the phone is back', async () => {
  const { phone, close, followed } = await reading();
  phone.networkChanged('none');
  phone.goOffline();
  await until(() => phone.snap().phase === 'offline', 'the outage to be told');
  close();
  phone.comeBack();
  phone.networkChanged('wifi');
  await until(() => phone.snap().phase === 'online', 'the phone to be back');
  await until(() => !followed(), 'the computer to hear of it');
});
