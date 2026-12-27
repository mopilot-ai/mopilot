// The phone relay client against the real relay and the real Mac side: a request handed over while the socket is cut, or while the relay restarts, is written again on the next socket and answered once, and a Mac frame still waiting in the inbox is acknowledged on the new socket.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { createPhoneSession } from '../shared/remote/phoneSession.mjs';
import { startRelay, startMac, startPhone, until, sleep, vaultOf } from './support/mobileStack.ts';
import { prim } from './support/phonePairingFixture.ts';

/** A phone that paired through the runtime and then stopped, and a bare relay client and session of its own over the same saved state. */
async function bareClient(o: { receipts?: boolean } = {}) {
  const relay = await startRelay();
  const mac = await startMac(relay);
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  phone.runtime.disconnect();
  await until(() => phone.snap().phase !== 'online', 'the runtime to stop');
  const vault = vaultOf(phone.storage);
  const token = () => relay.keys.sign('u1', phone.env.id, { kind: 'phone' });
  const frames: any[] = [];
  const sockets: WebSocket[] = [];
  const closed: number[] = [];
  const client = createPhoneRelay({
    open: (_url: string, t: string) => {
      const ws = new WebSocket(relay.wsUrl, { headers: { authorization: `Bearer ${t}` } });
      ws.on('error', () => undefined);
      sockets.push(ws);
      return ws as any;
    },
    onFrame: (f: any) => (frames.push(f), void session.receive(f).catch(() => undefined)),
    onEvent: () => {},
    onClose: () => void closed.push(Date.now()),
  });
  const replies = new Map<string, any>();
  const session = createPhoneSession({
    prim,
    pairId,
    vault,
    send: (frame: any) => client.send(frame).then(() => undefined),
    room: client.room,
    ...(o.receipts === false ? {} : { acker: client.acker }),
    onMessage: (m: any) => m.kind === 'reply' && replies.set(m.inReplyTo, m),
  });
  const dial = async () => {
    await client.connect(relay.wsUrl, await token());
    await client.join(pairId).catch(() => undefined);
  };
  const ask = (id: string, method = 'machine.hello', params: object = {}) =>
    session.send({ id, t: Date.now(), kind: 'request', method, params });
  return { relay, mac, client, session, dial, ask, replies, sockets, frames, closed, pairId };
}

test('relayBlipInvisible: a request handed over while the socket is cut is sent on the next socket, answered once, and nothing is rejected', async () => {
  const c = await bareClient();
  await c.dial();
  await c.ask('warm');
  await until(() => c.replies.has('warm'), 'the first reply');
  // the network cuts the socket under us; the request is made at once, before anyone has redialled
  c.sockets.at(-1)!.terminate();
  const sent = c.ask('during');
  await until(() => c.closed.length > 0, 'the close to be noticed');
  assert.equal(
    await Promise.race([
      sent.then(
        () => 'sent',
        () => 'failed',
      ),
      new Promise((r) => setTimeout(() => r('waiting'), 50)),
    ]),
    'waiting',
  );
  await c.dial();
  await sent;
  await until(() => c.replies.has('during'), 'the Mac to answer');
  assert.equal(c.replies.get('during').ok, true);
  c.session.close();
  c.client.close();
});

test('dropWithQueuedInbox: a Mac frame that was not acknowledged when the phone dropped comes again on the next socket, and its receipt goes out on that socket', async () => {
  // no automatic receipts: the frame is "queued in the inbox" when the socket drops
  const c = await bareClient({ receipts: false });
  await c.dial();
  c.mac.known.add('c1');
  await c.ask('follow', 'chat.follow', { chatId: 'c1' });
  await until(() => c.replies.get('follow')?.ok === true, 'the follow to be answered');
  c.frames.length = 0;
  c.mac.service.onFeedEvent({ ev: 'turn.state', chatId: 'c1', turnId: 't1', status: 'running' });
  await until(() => c.frames.length > 0, 'a frame from the Mac');
  const first = c.frames[0];
  const times = () => c.frames.filter((f) => f.ctr === first.ctr).length;
  c.client.drop(4000, 'test');
  assert.equal(c.client.acker.settle(first, 'accepted'), false, 'no socket, no receipt');
  await c.dial();
  await until(() => times() === 2, 'the relay to send the frame again');
  assert.equal(c.client.acker.settle(c.frames.at(-1), 'duplicate'), true, 'the receipt goes out on the new socket');
  c.client.drop(4000, 'test again');
  await c.dial();
  await sleep(150);
  assert.equal(times(), 2, 'the relay has what it was told and sends it no more');
  c.session.close();
  c.client.close();
});

test('a relay that restarts under a request in flight: the request is answered after the phone redials', async () => {
  const c = await bareClient();
  await c.dial();
  const asked = c.ask('across');
  await c.relay.restart(20);
  await until(() => c.closed.length > 0, 'the phone to see the relay go');
  const again = c.ask('after');
  await until(async () => {
    try {
      await c.dial();
      return true;
    } catch {
      return false;
    }
  }, 'the relay to be back');
  await Promise.all([asked, again]);
  await until(() => c.replies.has('across') && c.replies.has('after'), 'both replies after the redial');
  c.session.close();
  c.client.close();
});
