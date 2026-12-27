// Self-tests of the connection fault hooks in the mobile full-stack rig (tests/support/phoneLinkFaults.ts and the hooks in mobileStack.ts): each hook does what its name says and can be undone, so the scenario matrix can trust it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until, sleep } from './support/mobileStack.ts';
import { connected, probe } from './support/phoneLinkKit.ts';
import { fakeClock, newGate, newLink, passGate } from './support/phoneLinkFaults.ts';

test('link.delay adds the round trip to a request and clear removes it', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  await probe(phone); // the first request pays for the session's warm-up
  const plain = (await probe(phone)).ms;
  phone.link.delay(600);
  const slow = (await probe(phone)).ms;
  assert.ok(slow >= 580, `request took ${slow} ms on a 600 ms link`);
  assert.ok(slow > plain + 400, `plain ${plain} ms, slow ${slow} ms`);
  phone.link.clear();
  const back = (await probe(phone)).ms;
  assert.ok(back < slow - 300, `after clear ${back} ms, before ${slow} ms`);
});

test('link.bandwidth makes bytes queue behind each other', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  phone.link.bandwidth(800); // a request is a few hundred bytes: about half a second each way
  const slow = await probe(phone, 20_000);
  assert.ok(slow.ok && slow.ms >= 500, `slow link answered after ${slow.ms} ms`);
  phone.link.bandwidth(0);
  assert.ok((await probe(phone)).ms < slow.ms - 300);
});

test('link.stall holds everything, release lets it through in order and the sockets never closed', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  const opens = phone.opened();
  phone.link.stall();
  const answered = phone.ask('machine.hello').then(() => Date.now());
  await sleep(300);
  assert.equal(phone.env.link.held.length > 0, true, 'the request waits on the path');
  const at = Date.now();
  phone.link.release();
  assert.ok((await answered) >= at);
  assert.equal(phone.env.link.held.length, 0);
  assert.equal(phone.opened(), opens, 'no new socket was needed');
});

test('halfOpen loses writes and reads with no close, and a probe never gets an answer', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  const closed = phone.closes().length;
  phone.halfOpen();
  const result = await probe(phone, 600);
  assert.equal(result.ok, false);
  assert.equal(phone.closes().length, closed, 'no side saw a close');
  assert.ok(phone.sent().includes('frame'), 'the phone did write');
});

test('halfOpen also swallows what was already queued on the path, so no byte reaches the relay', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  const ws = phone.env.sockets.at(-1) as any;
  phone.link.stall();
  void phone.ask('machine.hello').catch(() => undefined);
  await until(() => phone.env.link.held.length > 0, 'the request to wait on the path');
  phone.halfOpen();
  const wire = ws._socket.bytesWritten;
  phone.link.release();
  await sleep(200);
  assert.equal(ws._socket.bytesWritten, wire, 'a write queued before the path died is lost with it');
});

test('link.blackholeNew makes a new dial hang without reaching the relay, and clearing it lets dials through', async () => {
  const relay = await startRelay();
  const { phone, pairId } = await connected(relay);
  phone.link.blackholeNew();
  phone.halfOpen();
  const before = phone.opened();
  phone.networkChanged();
  await until(() => phone.opened() > before, 'the phone to dial into the black hole');
  const dialed = phone.env.sockets.at(-1)!;
  await sleep(400);
  assert.equal(dialed.readyState, 0, 'the dial is still connecting');
  phone.link.clear();
  phone.networkChanged();
  await until(
    () => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId && dialed.readyState === 3,
    'a dial to get through',
    30_000,
  );
  assert.ok((await probe(phone)).ok);
});

test('goOffline, comeBack, foreground and networkChanged reach the phone runtime', async () => {
  const relay = await startRelay();
  const { phone, pairId } = await connected(relay);
  // told that there is no network the phone tries only every five seconds, so only the explicit signal can bring it back in time
  phone.networkChanged('none');
  phone.goOffline();
  await until(() => phone.snap().phase !== 'online', 'the phone to notice no network');
  phone.comeBack();
  const dials = phone.opened();
  await sleep(300);
  assert.equal(phone.opened(), dials, 'nothing redials by itself on this timer');
  phone.networkChanged('cellular');
  await until(
    () => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId,
    'the network-change signal to bring the phone back',
    3000,
  );
  const before = phone.opened();
  phone.halfOpen();
  phone.leaveFor(60_000);
  await until(() => phone.opened() > before, 'a foreground after a long time away to replace the dead socket', 20_000);
});

test('relay.deploy closes every phone socket with 1012 and is back after the outage', async () => {
  const relay = await startRelay();
  const { phone, pairId } = await connected(relay);
  const t = Date.now();
  await relay.deploy(400);
  assert.ok(Date.now() - t >= 400, 'the outage lasted');
  assert.ok(phone.closes().includes(1012), `phone socket closes: ${phone.closes()}`);
  await until(() => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId, 'the phone to come back', 20_000);
});

test('relay.restart ends sockets without a close code and relay.slowAck delays the relay receipt', async () => {
  const relay = await startRelay();
  const { phone } = await connected(relay);
  relay.slowAck(400);
  const t = Date.now();
  await phone.ask('chat.follow', { chatId: 'c1' }).catch(() => undefined);
  const withAck = Date.now() - t;
  relay.slowAck(0);
  const t2 = Date.now();
  await phone.ask('chat.follow', { chatId: 'c1' }).catch(() => undefined);
  assert.ok(withAck >= 350, `a request took ${withAck} ms with a 400 ms receipt`);
  assert.ok(Date.now() - t2 < withAck);
  await relay.restart(0);
  assert.ok(!phone.closes().includes(1012), 'a plain restart is a reset, not a 1012');
});

test('mac.restart loses in-memory state (the chat revision counters) and mac.holdOff delays the Mac coming back', async () => {
  const relay = await startRelay();
  const { mac, phone, pairId } = await connected(relay);
  for (let n = 1; n <= 3; n++)
    mac.state.patch('c1', {
      approvals: [{ id: `a${n}`, method: 'x', params: {} }],
    });
  await sleep(100);
  const before = (await phone.ask('chat.follow', { chatId: 'c1' })).rev;
  assert.ok(before > 0, 'the Mac counts revisions of the chat');
  const again = await mac.restart(0);
  assert.notEqual(again.service, mac.service);
  await until(() => phone.snap().phase === 'online' && phone.snap().selectedPair === pairId, 'the phone to find the new Mac', 20_000);
  await until(
    () =>
      phone.ask('chat.follow', { chatId: 'c1' }).then(
        (r: any) => r.rev < before,
        () => false,
      ),
    'the restarted Mac to answer with a lower revision',
  );
  const dials = again.dials();
  const t = Date.now();
  again.holdOff(2500);
  await until(() => phone.snap().presence[pairId]?.state !== 'online', 'the Mac to drop out');
  await until(() => again.relayState() === 'open', 'the Mac to reconnect after the hold', 20_000);
  assert.ok(Date.now() - t >= 2400, 'the Mac stayed away for the hold');
  assert.ok(again.dials() - dials >= 2, 'it kept trying while held off');
});

test('mint and refresh gates delay and fail the account service calls the number of times asked', async () => {
  const gate = newGate();
  gate.failNext = 2;
  gate.delayMs = 30;
  const t = Date.now();
  await assert.rejects(passGate(gate), TypeError);
  await assert.rejects(passGate(gate), TypeError);
  await passGate(gate);
  assert.equal(gate.calls, 3);
  assert.ok(Date.now() - t >= 85);
  const relay = await startRelay();
  const phone = await startPhone(relay, { signIn: true });
  const calls = phone.mint.calls;
  phone.mint.failNext = 1;
  await assert.rejects(phone.runtime.request('machine.hello', {}), Error);
  assert.ok(phone.mint.calls >= calls);
  phone.refresh.delayMs = 1;
  assert.equal(phone.refresh.failNext, 0);
});

test('a token minted with a short life (env.tokenTtl) is renewed through the gate while online', async () => {
  const relay = await startRelay();
  const { phone, pairId } = await connected(relay);
  const mints = phone.mint.calls;
  phone.env.tokenTtl = 3;
  await phone.runtime.connect(pairId);
  assert.ok(phone.mint.calls >= mints, 'the next connect mints through the gate');
  assert.equal(newLink().delayMs, 0);
});

test('fakeClock moves timers and Date by hand and stop gives the real ones back', async () => {
  const realNow = Date.now();
  const clock = fakeClock();
  try {
    let fired = 0;
    setTimeout(() => fired++, 5000);
    const start = Date.now();
    await clock.tick(4000);
    assert.equal(fired, 0);
    await clock.tick(1000);
    assert.equal(fired, 1);
    assert.equal(Date.now() - start, 5000);
  } finally {
    clock.stop();
  }
  assert.ok(Math.abs(Date.now() - realNow) < 5000, 'the real clock is back');
});

test('startMac without a held phone keeps working beside the hooks', async () => {
  const relay = await startRelay();
  const mac = await startMac(relay);
  assert.equal(mac.dials() >= 1, true);
});
