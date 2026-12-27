// Two computers paired with one phone over its one socket: a message goes to its own computer whichever is on screen, a chat left behind stops being sent, and a switch opens nothing new (real relay, Mac side and phone runtime).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startMac, startPhone, startRelay, until } from './support/mobileStack.ts';

const followPath = '../mobile/src/presentation/follow.ts';
const { followRequest, holdFollow } = await import(followPath);

const paired = (phone: any, count: number) => () => phone.snap().pairs.length === count && phone.snap().safetyNumber === null;
const texts = (mac: any) =>
  mac.calls.filter(([name]: [string]) => name === 'send').map(([, sent]: [string, { text: string }]) => sent.text);

/** A phone paired with two computers, the first one on screen. */
async function two() {
  const relay = await startRelay();
  const a = await startMac(relay, { deviceId: 'mac-a' });
  const b = await startMac(relay, { deviceId: 'mac-b' });
  const phone = await startPhone(relay);
  await phone.pair(await a.qr());
  await until(paired(phone, 1), 'the first pair');
  await phone.pair(await b.qr());
  await until(paired(phone, 2), 'the second pair');
  const [first, second] = phone.snap().pairs.map((p: any) => p.pairId) as string[];
  await phone.runtime.connect(first);
  return { relay, a, b, phone, first, second };
}

/** The answers still on their way have arrived: nothing came for a while. */
async function quiet(phone: any) {
  for (let seen = -1; seen !== phone.bytes().in; await sleep(400)) seen = phone.bytes().in;
}

test('a message written while its computer was away goes when that one is back, with another one on screen', {
  timeout: 60_000,
}, async () => {
  const { a, b, phone, first, second } = await two();
  a.holdOff(3000);
  await until(() => phone.snap().presence[first]?.state === 'gone', 'the first computer to be gone');
  phone.runtime.send('c1', 'for the first');
  await phone.runtime.connect(second);
  phone.runtime.send('c1', 'for the second');
  await until(() => texts(b).length === 1 && phone.snap().outbox.length === 1, 'the message of the computer on screen');
  assert.deepEqual([texts(a), texts(b)], [[], ['for the second']]);
  assert.deepEqual(
    phone.snap().outbox.map((item: any) => [item.pairId, item.text, item.status]),
    [[first, 'for the first', 'queued']],
  );
  await until(() => texts(a).length === 1, 'the message of the computer that is back', 20_000);
  await until(() => phone.snap().outbox.length === 0, 'the queue to empty');
  assert.deepEqual([texts(a), texts(b)], [['for the first'], ['for the second']], 'each to its own, once');
  assert.equal(phone.snap().selectedPair, second, 'nothing was switched for it');
});

test('a switch opens no socket, lets a message on its way arrive, and ends the chat that was followed', { timeout: 60_000 }, async () => {
  let release!: () => void;
  const { a, b, phone, first, second } = await two();
  const { send } = a.ops;
  a.ops.send = async (sent: any) => {
    await new Promise<void>((resolve) => (release = resolve));
    return send(sent);
  };
  const letGo = holdFollow(phone.runtime, 'c1');
  await followRequest(phone.runtime, 'c1', 'chat.follow');
  const sockets = phone.opened();
  phone.runtime.send('c1', 'on its way');
  await until(() => release, 'the message to reach the computer');
  const asked = phone.ask('chats.recent').then(
    () => 'answered',
    (error: Error) => error.message,
  );
  await phone.runtime.connect(second);
  letGo();
  assert.match(await asked, /^(answered|Connection closed)$/);
  release();
  await until(() => phone.snap().outbox.length === 0, 'the message to be confirmed');
  assert.deepEqual(texts(a), ['on its way']);
  assert.equal(phone.opened(), sockets, 'one socket serves every computer');
  // what happens in the chat left behind is no longer sent to this phone
  await quiet(phone);
  const before = phone.bytes().in;
  for (let i = 0; i < 20; i++) a.state.patch('c1', { turn: i % 2 ? 'running' : 'idle' });
  await sleep(500);
  // the computer still says once, in under 300 bytes, that its list changed
  assert.ok(phone.bytes().in - before < 400, `${phone.bytes().in - before} bytes came for a chat nobody looks at`);
  assert.equal(phone.snap().selectedPair, second);
  assert.equal(texts(b).length, 0);
  phone.runtime.disconnect();
  void first;
});
