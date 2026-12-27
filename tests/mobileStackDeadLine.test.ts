// Mobile Remote end to end: the Mac's line dies while a chat goes on. What it sent into the dead line goes again on its next one; from a Mac that does not do that yet, the phone notices the hole and reads again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startMac, startPhone, startRelay, until, sleep } from './support/mobileStack.ts';

/** A phone that follows a chat of its Mac; `turn` is a live event of that chat, `turns` what the phone has seen of them. */
async function following() {
  const relay = await startRelay();
  const mac = await startMac(relay);
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const { pairId } = phone.snap().pairs[0];
  await phone.runtime.connect(pairId);
  mac.known.add('c1');
  await phone.ask('chat.follow', { chatId: 'c1' });
  const turns = () => phone.eventsOf('turn.state').map((e: any) => e.turnId);
  const turn = (id: string) => mac.service.onFeedEvent({ ev: 'turn.state', chatId: 'c1', turnId: id, status: 'running' });
  turn('before');
  await until(() => turns().includes('before'), 'a live event');
  const presence: string[] = [];
  phone.runtime.subscribe(() => presence.push(phone.snap().presence[pairId]?.state as string));
  /** The Mac takes its line for dead and opens another. */
  const redial = () => (mac.remote.channel as any).o.relay.reconnect();
  return { mac, phone, turns, turn, presence, redial };
}
const LOST = ['lost 1', 'lost 2', 'the last word'];

test('what a Mac sent into a line that had died reaches the phone on the next one, once and in order', async () => {
  const { mac, turns, turn } = await following();
  const cut = mac.deadLine();
  LOST.forEach(turn);
  await sleep(100);
  assert.deepEqual(turns(), ['before'], 'the dead line swallowed them');
  cut();
  // nothing follows: a phone that waited for the next event to notice the hole would never have the last word
  await until(() => turns().includes('the last word'), 'the last word');
  turn('after');
  await until(() => turns().includes('after'), 'the next live event');
  assert.deepEqual(turns(), ['before', ...LOST, 'after']);
});

test('a Mac that gives its line up for another one is never shown as gone, and the phone has nothing to read again', async () => {
  const { mac, phone, turns, turn, presence, redial } = await following();
  const relinks = phone.snap().relinks;
  mac.deadLine();
  LOST.forEach(turn);
  await sleep(100);
  assert.deepEqual(turns(), ['before']);
  redial();
  await until(() => turns().includes('the last word'), 'the last word');
  assert.deepEqual(turns(), ['before', ...LOST]);
  assert.equal(presence.includes('gone'), false);
  assert.equal(phone.snap().relinks, relinks);
});

test('a Mac of an earlier version loses them: the phone sees the hole at the next word and reads its screens again', async () => {
  const { mac, phone, turns, turn, redial } = await following();
  (mac.remote.channel as any).o.relay.frames.again = false;
  // a reading of the last 3 s covers this one
  await sleep(3100);
  const relinks = phone.snap().relinks ?? 0;
  mac.deadLine();
  LOST.forEach(turn);
  await sleep(100);
  assert.deepEqual(turns(), ['before']);
  redial();
  await until(() => mac.relayState() === 'open' && mac.dials() === 2, 'the next connection');
  turn('after');
  await until(() => turns().includes('after'), 'the next live event');
  assert.deepEqual(turns(), ['before', 'after']);
  await until(() => (phone.snap().relinks ?? 0) > relinks, 'the screens to read again');
});
