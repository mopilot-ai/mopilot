// The machineOffline push the relay holds for a Mac that vanished (relay/src/liveness.mjs): dropped when the Mac is back, sleeping or removed, one pending per Mac, none left after a shutdown.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, makeHub, settle, paired as pairedOn } from './support/relayKit.ts';

const { db, reset } = await makeDb();
beforeEach(reset);
const paired = (o: Parameters<typeof makeHub>[1] = {}) => pairedOn(db, o);

test('the held machineOffline push is dropped when the Mac connects again, says it is sleeping, or is removed', async () => {
  const r = await paired();
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  // back before the hold ends
  r.mac.h.close(1006);
  await settle(r.hub);
  assert.equal(r.timers.live().length, 1);
  const back = await r.join('u1', 'mac1', 'desktop');
  assert.equal(r.timers.live().length, 0, 'connecting again drops it');
  // says it is sleeping while the hold runs (a second drop; the Mac never connected in between)
  back.h.close(1006);
  await settle(r.hub);
  assert.equal(r.timers.live().length, 1);
  r.hub.presence.set('mac1', { state: 'sleeping', at: 0 });
  await r.timers.fire();
  await settle(r.hub);
  assert.equal(r.pushed.length, 0, 'a Mac that is sleeping raises nothing even when the timer runs');
  // removed before the hold ends
  const again = await r.join('u1', 'mac1', 'desktop');
  await again.say({ t: 'presence', state: 'online' }); // a Mac that said it sleeps says so when it is awake
  again.h.close(1006);
  await settle(r.hub);
  assert.equal(r.timers.live().length, 1);
  await r.hub.revoke({ userId: 'u1', deviceId: 'mac1' });
  assert.equal(r.timers.live().length, 0, 'removing the Mac drops it');
  await r.timers.fire();
  await settle(r.hub);
  assert.equal(r.pushed.length, 0);
});

test('a Mac that sends presence sleeping drops its held push; one Mac has at most one pending push however often it drops', async () => {
  const r = await paired();
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  r.mac.h.close(1006);
  await settle(r.hub);
  // a second socket of the same Mac that drops again while the first hold runs adds nothing
  const second = await r.join('u1', 'mac1', 'desktop');
  second.h.close(1006);
  await settle(r.hub);
  const third = await r.join('u1', 'mac1', 'desktop');
  third.h.close(1006);
  await settle(r.hub);
  assert.equal(r.timers.pending.length, 3);
  assert.equal(r.timers.live().length, 1, 'each reconnect dropped the earlier one');
  const fourth = await r.join('u1', 'mac1', 'desktop');
  await fourth.say({ t: 'presence', state: 'sleeping' });
  assert.equal(r.timers.live().length, 0);
  fourth.h.close(1006);
  await settle(r.hub);
  assert.equal(r.timers.live().length, 0, 'a sleeping Mac holds nothing');
});

test('the hold is not duplicated while it is pending, and a shutdown clears it', async () => {
  const r = await paired();
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  r.mac.h.close(1006);
  await settle(r.hub);
  // the same Mac closing twice before anything cancels (a late close event of the same device)
  const { holdOfflinePush } = await import('../relay/src/liveness.mjs');
  holdOfflinePush(r.hub, 'mac1');
  assert.equal(r.timers.live().length, 1);
  await r.hub.shutdown({ graceMs: 10 });
  assert.equal(r.timers.live().length, 0, 'a shutdown leaves no timer behind');
  await r.timers.fire();
  await settle(r.hub);
  assert.equal(r.pushed.length, 0);
});

test('the held push goes out only if the Mac is still gone and some phone still has the pair; a draining or reconnected hub sends nothing', async () => {
  const r = await paired();
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  r.mac.h.close(1006);
  await settle(r.hub);
  const [held] = r.timers.live();
  // the Mac is back by the time it runs (a path that did not cancel): nothing goes out
  r.hub.conns.set('mac1', {} as any);
  await held.fn();
  await settle(r.hub);
  assert.equal(r.pushed.length, 0);
  r.hub.conns.delete('mac1');
  // a hub that started draining between the lookup and the first push
  const { sendOfflinePush } = await import('../relay/src/liveness.mjs');
  r.hub.draining = true;
  await sendOfflinePush(r.hub, 'mac1');
  assert.equal(r.pushed.length, 0);
});

test('with a real timer the held push goes out after offlinePushMs and does not keep the process alive', async () => {
  const r = await pairedOn(db, { offlinePushMs: 15 });
  r.hub.hold.timers = { set: setTimeout, clear: clearTimeout };
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  r.mac.h.close(1006);
  await settle(r.hub);
  assert.equal(r.pushed.length, 0);
  assert.equal(r.hub.hold.pushes.get('mac1')?.hasRef(), false, 'the timer is unref-ed');
  await new Promise((resolve) => setTimeout(resolve, 60));
  await settle(r.hub);
  assert.equal(r.pushed.length, 1);
  assert.equal(r.hub.hold.pushes.size, 0);
});

test('a database error while the held push goes out is logged and stays inside the timer', async () => {
  const r = await paired();
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  r.mac.h.close(1006);
  await settle(r.hub);
  const [held] = r.timers.live();
  const phonesOfMac = r.store.phonesOfMac;
  r.store.phonesOfMac = async () => {
    throw new Error('database away');
  };
  // the timer is nobody's to await: a rejection here would end the relay's process
  await assert.doesNotReject(async () => held.fn());
  r.store.phonesOfMac = phonesOfMac;
  assert.equal(r.pushed.length, 0);
  assert.deepEqual(
    r.logs.filter(([event]) => event === 'error'),
    [['error', { device: 'mac1', message: 'database away' }]],
  );
});
