// Mobile Remote end to end: a pairing that ends without a new computer (cancelled, declined, or cut off because the app was closed) leaves the phone with the computer it had, and nothing for the person to clean up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until, type Mac, type Phone, type Relay } from './support/mobileStack.ts';

type Answer = (request: { signal: AbortSignal }) => Promise<'allow' | 'deny' | null>;
/** Nobody at the computer answers: its question stands until the computer takes it away. */
const unanswered: Answer = ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)));

/** A phone connected to its computer, and a second computer it does not know yet. */
async function connectedTo(relay: Relay, answer?: Answer) {
  const mac = await startMac(relay);
  const other = await startMac(relay, { deviceId: 'mac-2', answer });
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().phase === 'online', 'the phone to connect to its computer');
  return { mac, other, phone, had: phone.snap().selectedPair };
}
/** The same, once the phone has scanned the second computer's code and that one asks its person. */
async function midway(relay: Relay, answer: Answer = unanswered) {
  const all = await connectedTo(relay, answer);
  await all.phone.pair(await all.other.qr());
  await until(() => all.other.confirms.length === 1, 'the second computer to ask');
  return all;
}
const online = (phone: Phone, had: string | null) => () => phone.snap().phase === 'online' && phone.snap().selectedPair === had;
/** The phone holds no half-made pairing any more. */
const takenBack = (phone: Phone) =>
  until(async () => (await phone.vault().getPending()) === null, 'the half-made pairing to be taken back');
/** The computer's next code, which it gives out once its question about the phone is gone. */
async function nextCode(mac: Mac) {
  let code = '';
  await until(async () => (code = await mac.qr().catch(() => '')) !== '', 'the computer to take its question away');
  return code;
}

test('the app closed in the middle of a pairing starts connected to the computer it had, and takes the half-made one back by itself', async () => {
  const relay = await startRelay();
  const { other, phone, had } = await midway(relay);
  // iOS closes the app: its socket ends, and nothing more of it is saved
  phone.goOffline();
  const again = await startPhone(relay, { storage: phone.storage });
  await until(online(again, had), 'the computer it had');
  assert.equal(again.snap().pendingPair, false, 'nobody is asked about the half-made one');
  assert.equal(again.snap().error, null);
  await takenBack(again);
  assert.ok(online(again, had)(), 'taking it back leaves the connection alone');
  // the next code is read as if nothing had happened
  await again.pair(await nextCode(other));
  assert.match(String(again.snap().safetyNumber), /\d/);
  assert.equal(again.snap().pendingPair, true);
});

test('with no computer yet, an app closed in the middle of its first pairing starts ready for the next code', async () => {
  const relay = await startRelay();
  const mac = await startMac(relay, { answer: unanswered });
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => mac.confirms.length === 1, 'the computer to ask');
  phone.goOffline();
  const again = await startPhone(relay, { storage: phone.storage });
  assert.equal(again.snap().phase, 'ready');
  assert.equal(again.snap().pendingPair, false);
  // the computer is told by itself, though there is none to connect to
  await again.pair(await nextCode(mac));
  assert.equal(again.snap().pendingPair, true);
});

test('Cancel while the computer has not answered leads back to the computer the phone had', async () => {
  const relay = await startRelay();
  const { phone, had } = await midway(relay);
  await phone.runtime.cancelPairing();
  assert.equal(phone.snap().pendingPair, false);
  await until(online(phone, had), 'the computer it had');
  assert.equal(phone.snap().error, null);
  await takenBack(phone);
});

test('Cancel without a network ends the pairing all the same, and the phone is back on its computer once it can be', async () => {
  const relay = await startRelay();
  const { other, phone, had } = await midway(relay);
  phone.goOffline();
  await phone.runtime.cancelPairing();
  assert.equal(phone.snap().pendingPair, false, 'the person is done with it');
  phone.comeBack();
  await until(online(phone, had), 'the computer it had');
  // what the relay could not be told then is told now, by itself
  await takenBack(phone);
  await phone.pair(await nextCode(other));
  assert.match(String(phone.snap().safetyNumber), /\d/);
});

test('a computer that declines leads back to the computer the phone had, once the person has read why', async () => {
  const relay = await startRelay();
  const { phone, had } = await midway(relay, async () => 'deny');
  await until(() => phone.snap().phase === 'error', 'the phone to learn the answer');
  assert.equal(phone.snap().pairCleanup, true);
  await phone.runtime.cancelPairing();
  await until(online(phone, had), 'the computer it had');
  assert.equal(phone.snap().pendingPair, false);
});

test('a pairing tried without a network leaves nothing behind: the form says why, the phone is back on its computer, and the same code works', async () => {
  const relay = await startRelay();
  const { other, phone, had } = await connectedTo(relay);
  const code = await other.qr();
  phone.goOffline();
  await assert.rejects(phone.pair(code), /relay connection/);
  assert.deepEqual([phone.snap().pendingPair, phone.snap().pairCleanup], [false, false], 'no page asks for a clean-up');
  assert.equal(await phone.vault().getPending(), null, 'the relay was never asked, so nothing is owed to it');
  phone.comeBack();
  await until(online(phone, had), 'the computer it had');
  await phone.pair(code);
  await until(() => phone.snap().pairs.length === 2 && phone.snap().phase === 'online', 'the second computer to be added');
  assert.notEqual(phone.snap().selectedPair, had);
});

test('a pairing the relay refuses for the account leaves the phone on its computer, not in an error', async () => {
  const relay = await startRelay();
  const { mac, other, phone, had } = await connectedTo(relay);
  // the account is at its limit of computers: the relay counts what is joined
  relay.server.hub.limits.pairsPerAccount = 1;
  await assert.rejects(phone.pair(await other.qr()), /pair_limit/);
  assert.equal(phone.snap().pendingPair, false);
  await until(online(phone, had), 'the computer it had');
  assert.equal(phone.snap().error, null);
  assert.equal(mac.remote.devices.list().length, 1);
});
