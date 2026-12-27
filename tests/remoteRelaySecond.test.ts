// A relay connection that does not answer may only be slow (electron/remote/relayClient.cjs): a second one is opened beside it and takes over when it speaks, and phones hear nothing of it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { R, rig, withTimers } from './support/remote-relay-kit.ts';
import { deferred, tick } from './support/async-scenarios.ts';

/** An open connection that has gone silent, with the second one on its way beside it. */
async function silent(o: Parameters<typeof rig>[0] = {}) {
  const r = rig(o);
  r.client.start();
  await tick();
  r.sockets[0].hello();
  r.states.length = 0;
  mock.timers.tick(R.PROBE_MS);
  mock.timers.tick(R.PROBE_MS);
  await tick();
  return { ...r, first: r.sockets[0], second: r.sockets[1] };
}
const frame = (ctr: number) => ({ pair: 'p_abcdefgh', dir: 'm2p', ctr, nonce: 'AA==', box: 'AA==' });
const run = (fn: () => Promise<void>) => () => withTimers(fn);

test(
  'it was only slow, and its answer comes while the second one is on its way: that one is not broken off, since the relay may have given it the place already',
  run(async () => {
    const { client, sockets, states, first, second } = await silent();
    assert.deepEqual(second.headers, { authorization: 'Bearer jwt-1' });
    first.recv({ t: 'ok', op: 'ping', rid: first.sentOf('ping')[0].rid });
    assert.deepEqual([first.closed, second.closed, states, client.state], [[], [], [], 'open']);
    // the first one serves until then
    assert.equal(client.sendFrame(frame(1)), 'sent');
    assert.deepEqual([first.sentOf('frame').length, second.sent], [1, []]);
    second.hello();
    assert.deepEqual([first.closed, second.closed, states], [[1000], [], ['backoff', 'connecting', 'open']]);
    for (let i = 0; i < 6; i++) {
      second.recv({ t: 'event', ev: 'peer' });
      mock.timers.tick(R.PROBE_MS);
    }
    assert.deepEqual([sockets.length, second.closed, client.state], [2, [], 'open']);
    client.stop();
  }),
);

test(
  'a process that was held up reads the answer that has been there all along before a second one is made',
  run(async () => {
    const { client, sockets } = rig();
    client.start();
    await tick();
    sockets[0].hello();
    mock.timers.tick(R.PROBE_MS);
    // the late timer runs first, then what came meanwhile is read
    mock.timers.tick(R.PROBE_MS);
    sockets[0].recv({ t: 'ok', op: 'ping', rid: sockets[0].sentOf('ping')[0].rid });
    await tick();
    await tick();
    assert.deepEqual([sockets.length, sockets[0].closed, client.state], [1, [], 'open']);
    client.stop();
  }),
);

test(
  'it was dead: the hello of the second one takes over at once, as a reconnect to everything above',
  run(async () => {
    const { client, sockets, states, first, second } = await silent();
    const opened: any[] = [];
    client.on('open', (v: any) => opened.push(v.pairs));
    const asked = client.request({ t: 'pair.register', pair: 'p_abcdefgh' });
    second.hello([{ pair: 'p_abcdefgh' }]);
    await assert.rejects(asked, /connection was lost/);
    assert.deepEqual(states, ['backoff', 'connecting', 'open']);
    assert.deepEqual([first.closed, second.closed, opened], [[1000], [], [[{ pair: 'p_abcdefgh' }]]]);
    assert.deepEqual(second.sent, [{ t: 'presence', state: 'online' }]);
    client.sendFrame(frame(7));
    assert.equal(second.sentOf('frame').length, 1);
    first.recv({ t: 'frame', ...frame(9) });
    first.serverClose(1006);
    assert.equal(client.state, 'open', 'what the old one still says is not heard');
    // it is watched like any other
    mock.timers.tick(R.PROBE_MS);
    assert.equal(second.sentOf('ping').length, 1);
    mock.timers.tick(R.PROBE_MS);
    await tick();
    assert.deepEqual([sockets.length, second.closed], [3, []]);
    client.stop();
  }),
);

test(
  'the relay closes the first one for the second before the hello has come: no wait and no third one',
  run(async () => {
    const { client, sockets, states, first, second } = await silent();
    second.open();
    first.serverClose(R.CLOSE_STALE);
    assert.equal(client.state, 'connecting');
    assert.equal(client.sendFrame(frame(1)), 'queued');
    second.recv({ t: 'hello', device: 'mac-1', kind: 'desktop', pairs: [] });
    assert.deepEqual([states, sockets.length], [['backoff', 'connecting', 'open'], 2]);
    assert.equal(second.sentOf('frame').length, 1);
    client.stop();
  }),
);

test(
  'a second one that opens and says nothing is let go after its time, and the first goes on',
  run(async () => {
    const { client, first, second } = await silent();
    second.open();
    for (let t = 0; t < R.READY_TIMEOUT_MS; t += R.PROBE_MS) {
      first.recv({ t: 'event', ev: 'peer' });
      mock.timers.tick(R.PROBE_MS);
    }
    assert.deepEqual([first.closed, second.closed, client.state], [[], [R.CLOSE_STALE], 'open']);
    client.stop();
  }),
);

test(
  'both silent: the first one goes after its time, and the second one is waited for as the only one',
  run(async () => {
    const { client, sockets, first, second } = await silent();
    mock.timers.tick(R.PROBE_MS);
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual([first.closed.at(-1), second.closed, client.state], [R.CLOSE_STALE, [], 'connecting']);
    // it opens late: a line where every step takes seconds still gets through
    mock.timers.tick(R.READY_TIMEOUT_MS - 1);
    second.open();
    mock.timers.tick(R.READY_TIMEOUT_MS);
    assert.deepEqual([second.closed, client.state], [[R.CLOSE_STALE], 'backoff']);
    assert.equal(sockets.length, 2);
    client.stop();
  }),
);

test(
  'a second one that fails, or cannot be made, is tried again a tick later; the first is asked again each time under one id',
  run(async () => {
    const { client, sockets, first, second } = await silent();
    const errors: unknown[] = [];
    client.on('error', (e: unknown) => errors.push(e));
    second.onerror();
    second.serverClose(1006);
    second.onerror();
    mock.timers.tick(R.PROBE_MS);
    await tick();
    assert.equal(sockets.length, 3);
    const ids = first.sentOf('ping').map((m) => m.rid);
    assert.deepEqual([ids.length, new Set(ids).size], [3, 1]);
    // a relay from before the ping answers each with an error: one of them is enough, and none is reported
    first.recv({ t: 'error', code: 'bad_message', rid: ids[0] });
    first.recv({ t: 'error', code: 'bad_message', rid: ids[0] });
    assert.deepEqual([errors, sockets[2].closed], [[], []]);
    client.stop();
  }),
);

test(
  'without a token there is no second one: the first is closed after its time, as before',
  run(async () => {
    const { client, sockets, first } = await silent({ tokens: ['jwt-1', null, new Error('offline')] });
    assert.equal(sockets.length, 1);
    mock.timers.tick(R.PROBE_MS);
    await tick();
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual([sockets.length, first.closed, client.state], [1, [R.CLOSE_STALE], 'backoff']);
    client.stop();
  }),
);

test(
  'a stop, a revoke, and a wake let the second one go; one whose token comes later is never made',
  run(async () => {
    const stopped = await silent();
    stopped.client.stop();
    assert.deepEqual([stopped.first.closed, stopped.second.closed, stopped.client.state], [[1000], [1000], 'stopped']);

    const revoked = await silent();
    revoked.first.serverClose(R.CLOSE_REVOKED);
    assert.deepEqual([revoked.second.closed, revoked.client.state], [[R.CLOSE_STALE], 'revoked']);

    let clock = 0;
    const woken = await silent({ now: () => clock });
    clock += 60_000;
    woken.client.reconnect(true);
    await tick();
    assert.deepEqual([woken.first.closed, woken.second.closed, woken.sockets.length], [[R.CLOSE_STALE], [R.CLOSE_STALE], 3]);
    woken.client.stop();

    const later = await silent();
    later.second.serverClose(1006);
    const token = deferred<string>();
    (later.client as any).o.getToken = () => token.promise;
    mock.timers.tick(R.PROBE_MS);
    later.first.recv({ t: 'event', ev: 'peer' });
    token.resolve('late');
    await tick();
    assert.equal(later.sockets.length, 2);
    later.client.stop();
  }),
);

test(
  'a listener that ends this client on the change also ends the second one',
  run(async () => {
    for (const at of ['backoff', 'connecting']) {
      const { client, second } = await silent();
      client.on('state', (s: string) => s === at && client.stop());
      second.hello();
      assert.deepEqual([client.state, second.closed, second.sent], ['stopped', [1000], []], at);
    }
  }),
);
