// A Mac that closes its line with 4000 took it for dead and opens another (relay/src/liveness.mjs): its phones hear that it went only when it is not back in ten seconds.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, paired as pairedOn, settle } from './support/relayKit.ts';

const { db, reset } = await makeDb();
beforeEach(reset);
/** A paired Mac that has just closed with `code`; `told` is what its phone has heard about it since. */
async function closed(code: number) {
  const r = await pairedOn(db, {});
  await r.phone.say({ t: 'push.register', platform: 'apns', token: 'tok' });
  const before = r.phone.socket.sent.length;
  r.mac.h.close(code);
  await settle(r.hub);
  const told = () =>
    r.phone.socket.sent
      .slice(before)
      .filter((m: any) => m.ev === 'machine.presence')
      .map((m: any) => m.state);
  return { ...r, told };
}

test('back in time: its phones never hear that it went, and nothing is left waiting', async () => {
  const r = await closed(4000);
  assert.deepEqual([r.told(), r.timers.live().map((t: any) => t.ms)], [[], [10_000]]);
  // a phone that connects meanwhile is told the same
  const other = await r.join('u1', 'ph1', 'phone');
  assert.equal(other.socket.sent[0].pairs[0].presence, 'online');
  await r.join('u1', 'mac1', 'desktop');
  assert.equal(r.timers.live().length, 0);
  assert.equal(r.logs.filter(([e, d]: any) => e === 'presence' && d.state === 'gone').length, 0);
});

test('not back: its phones hear it after the ten seconds, without a push', async () => {
  const r = await closed(4000);
  await r.timers.fire();
  await settle(r.hub);
  assert.deepEqual([r.told(), r.hub.presenceOf('mac1'), r.pushed.length, r.timers.live().length], [['gone'], 'gone', 0, 0]);
});

test('one that says goodbye, and one that vanishes, is gone at once', async () => {
  for (const code of [1000, 1006]) {
    const r = await closed(code);
    assert.deepEqual(r.told(), ['gone'], String(code));
    await reset();
  }
});

test('on its way back when the time ends, removed, or the relay stops: nothing more is said', async () => {
  const back = await closed(4000);
  back.hub.conns.set('mac1', {} as any);
  await back.timers.fire();
  assert.deepEqual([back.told(), back.hub.presenceOf('mac1')], [[], 'online']);
  back.hub.conns.delete('mac1');
  await reset();

  const removed = await closed(4000);
  await removed.hub.revoke({ userId: 'u1', deviceId: 'mac1' });
  assert.equal(removed.timers.live().length, 0);
  await reset();

  const stopped = await closed(4000);
  await stopped.hub.shutdown({ graceMs: 10 });
  assert.equal(stopped.timers.live().length, 0);
});

test('a database error while its phones are told is logged and stays inside the timer', async () => {
  const r = await closed(4000);
  r.hub.broadcastPresence = async () => {
    throw new Error('database away');
  };
  await r.timers.fire();
  assert.deepEqual(r.logs.at(-1), ['error', { device: 'mac1', message: 'database away' }]);
});

test('the wait does not keep the process alive', async () => {
  const r = await pairedOn(db, {});
  r.hub.hold.timers = { set: setTimeout, clear: clearTimeout };
  r.mac.h.close(4000);
  await settle(r.hub);
  assert.equal(r.hub.hold.gone.get('mac1')?.hasRef(), false);
  await r.join('u1', 'mac1', 'desktop');
  assert.equal(r.hub.hold.gone.size, 0);
});
