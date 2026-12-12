// Mobile Remote end to end: a socket that dies without a close (a Wi-Fi switch, a NAT that forgot it, a short background) is found by an answer-based probe, and a close under an online pair is reopened quietly: the phone never flashes offline and the followed chat keeps flowing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until } from './support/mobileStack.ts';

async function connected(relay: Awaited<ReturnType<typeof startRelay>>) {
  const mac = await startMac(relay);
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  await phone.runtime.connect(pairId);
  mac.known.add('c1');
  await phone.ask('chat.follow', { chatId: 'c1' });
  return { mac, phone, pairId };
}
const turns = (phone: any) => phone.eventsOf('turn.state').map((e: any) => e.turnId);
const turn = (mac: any, n: number) => mac.service.onFeedEvent({ ev: 'turn.state', chatId: 'c1', turnId: `t${n}`, status: 'running' });
/** A request that goes through: asked again while the socket is being replaced, which fails the ones that meet it half way. */
async function reachable(phone: any) {
  await until(
    () =>
      phone.ask('machine.hello').then(
        () => true,
        () => false,
      ),
    'a request to go through the new socket',
    15_000,
  );
}
/** Every phase the phone passes through from now on. */
const watchPhases = (phone: any) => {
  const phases: string[] = [];
  phone.runtime.subscribe(() => {
    const phase = phone.snap().phase;
    if (phases.at(-1) !== phase) phases.push(phase);
  });
  return phases;
};

test('a socket that goes half open is found when the network changes: asked with a token-free ping, replaced quietly, never offline', async () => {
  const relay = await startRelay();
  const { mac, phone } = await connected(relay);
  const phases = watchPhases(phone);
  const opened = phone.opened();
  const before = phone.sent().length;
  phone.halfOpen();
  phone.networkChanged();
  await until(() => phone.opened() > opened, 'the silent socket to be replaced', 12_000);
  await until(() => phone.snap().phase === 'online', 'the phone to stay online');
  assert.ok(!phases.includes('offline'), `phases: ${phases.join(' > ')}`);
  const asked = phone.sent().slice(before);
  assert.ok(asked.includes('ping'), 'the probe is a ping');
  assert.ok(!asked.includes('auth'), 'the probe sends no token');
  await reachable(phone);
  turn(mac, 1);
  await until(() => turns(phone).includes('t1'), 'the followed chat to keep flowing on the new socket');
});

test('a short background over a half-open socket: coming back checks the socket and replaces it without a visible drop', async () => {
  const relay = await startRelay();
  const { mac, phone } = await connected(relay);
  const phases = watchPhases(phone);
  const opened = phone.opened();
  phone.halfOpen();
  phone.foreground(30_000);
  await until(() => phone.opened() > opened, 'the silent socket to be replaced', 12_000);
  await until(() => phone.snap().phase === 'online', 'the phone to stay online');
  assert.ok(!phases.includes('offline'));
  await reachable(phone);
  turn(mac, 2);
  await until(() => turns(phone).includes('t2'), 'the chat to flow again');
});

test('a close under an online pair reopens quietly: no offline flash, the session and the chat stay', async () => {
  const relay = await startRelay();
  const { mac, phone, pairId } = await connected(relay);
  const phases = watchPhases(phone);
  const opened = phone.opened();
  for (const ws of phone.env.sockets.splice(0)) ws.terminate();
  await until(() => phone.opened() > opened, 'the phone to reopen the relay socket');
  await until(() => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId, 'the pair to stay online');
  assert.ok(!phases.includes('offline'), `phases: ${phases.join(' > ')}`);
  assert.equal(phone.snap().reconnect, null);
  await reachable(phone);
  turn(mac, 3);
  await until(() => turns(phone).includes('t3'), 'the chat to flow on the reopened socket');
});

test('a close that cannot be reopened falls through to offline and the usual wait', async () => {
  const relay = await startRelay();
  const { phone, pairId } = await connected(relay);
  phone.goOffline();
  await until(() => phone.snap().phase === 'offline' && phone.snap().reconnect?.pairId === pairId, 'the phone to go offline and wait');
  phone.comeBack();
  await until(() => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId, 'the phone to return with the network');
});

/** What reached the Mac's chat panel, in order. */
const reached = (mac: any) => mac.calls.filter((c: any[]) => c[0] === 'send').map((c: any[]) => `${c[1].chatId}:${c[1].text}`);

test('a message lost on a dying socket is sent again after the quiet reopen, once, without another send to prompt it', async () => {
  const relay = await startRelay();
  const { mac, phone } = await connected(relay);
  const opened = phone.opened();
  phone.halfOpen();
  phone.runtime.send('c1', 'lost in flight');
  phone.networkChanged();
  await until(() => phone.opened() > opened, 'the silent socket to be replaced', 12_000);
  await until(() => phone.snap().outbox.length === 0, 'the queue to be delivered by the reopen alone', 15_000);
  assert.deepEqual(reached(mac), ['c1:lost in flight'], 'once');
  assert.equal(phone.snap().phase, 'online');
});

test('frames the Mac pushed while the socket was replaced reach the chat once each', async () => {
  const relay = await startRelay();
  const { mac, phone } = await connected(relay);
  const opened = phone.opened();
  for (const ws of phone.env.sockets.splice(0)) ws.terminate();
  for (let n = 10; n < 16; n++) turn(mac, n);
  await until(() => phone.opened() > opened, 'the phone to reopen');
  await until(() => turns(phone).length >= 6, 'every pushed turn to arrive', 15_000);
  const seen = turns(phone).filter((id: string) => /^t1[0-5]$/.test(id));
  assert.deepEqual([...seen].sort(), ['t10', 't11', 't12', 't13', 't14', 't15'], 'each exactly once');
});

test('a computer that went away while the socket was replaced is shown as away, not online', async () => {
  const relay = await startRelay();
  const { mac, phone, pairId } = await connected(relay);
  mac.stop();
  for (const ws of phone.env.sockets.splice(0)) ws.terminate();
  await until(() => phone.snap().reconnect?.pairId === pairId, 'the phone to wait for the computer', 15_000);
  assert.notEqual(phone.snap().phase, 'online');
});

test('a computer that removed the phone while its socket was down is not shown online after the reopen', async () => {
  const relay = await startRelay();
  const { mac, phone, pairId } = await connected(relay);
  phone.halfOpen();
  await mac.remote.channel.o.relay.request({ t: 'pair.remove', pair: pairId });
  for (const ws of phone.env.sockets.splice(0)) ws.terminate();
  await until(() => phone.snap().phase !== 'online', 'the removed computer to leave online', 15_000);
  assert.notEqual(phone.snap().selectedPair, pairId);
});
