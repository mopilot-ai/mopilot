// Which computer the phone ends on when it is asked for several in a row, and that a pairing which failed leaves no connection behind (real relay, Mac side and phone runtime).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startMac, startPhone, startRelay, until } from './support/mobileStack.ts';

const open = (phone: any) => phone.env.sockets.filter((s: any) => s.readyState === 1).length;
const paired = (phone: any, count: number) => () => phone.snap().pairs.length === count && phone.snap().safetyNumber === null;

test('the last computer asked for is the one chosen, also when it was chosen all along', { timeout: 60_000 }, async () => {
  const relay = await startRelay();
  const a = await startMac(relay, { deviceId: 'mac-a' });
  const b = await startMac(relay, { deviceId: 'mac-b' });
  const phone = await startPhone(relay);
  await phone.pair(await a.qr());
  await until(paired(phone, 1), 'the first pair');
  await phone.pair(await b.qr());
  await until(paired(phone, 2), 'the second pair');
  const [first, second] = phone.snap().pairs.map((p: any) => p.pairId);
  await phone.runtime.connect(first);
  const away = phone.runtime.connect(second).then(
    () => 'chosen',
    (e: any) => e.message,
  );
  await phone.runtime.connect(first);
  assert.equal(await away, 'Connection cancelled', 'the one passed over says so');
  assert.equal(phone.snap().selectedPair, first);
  assert.equal(phone.snap().phase, 'online');
  const back = phone.runtime.connect(second).then(
    () => 'chosen',
    (e: any) => e.message,
  );
  assert.equal(await back, 'chosen');
  assert.equal(phone.snap().selectedPair, second);
  phone.runtime.disconnect();
});

test('a pairing the relay refuses, and one that failed in an outage, leave no socket and no dial behind', { timeout: 90_000 }, async () => {
  const relay = await startRelay();
  const mac = await startMac(relay, { deviceId: 'mac-a' });
  const phone = await startPhone(relay);
  const used = await mac.qr();
  await phone.pair(used);
  await until(paired(phone, 1), 'the pair');
  await phone.runtime.unpair(phone.snap().pairs[0].pairId);
  phone.runtime.disconnect();
  await until(() => open(phone) === 0, 'the socket to close');
  await assert.rejects(phone.runtime.pair(used, 'again'));
  await until(() => open(phone) === 0, 'the socket of the failed pairing to close', 2000);

  phone.link.blackholeNew(true);
  await assert.rejects(phone.runtime.pair(await mac.qr(), 'again'));
  const dials = phone.env.sockets.length;
  phone.link.clear();
  await sleep(4000);
  assert.equal(phone.env.sockets.length, dials, 'nothing is dialled for a pairing that is over');
  assert.equal(open(phone), 0);
  phone.runtime.disconnect();
});
