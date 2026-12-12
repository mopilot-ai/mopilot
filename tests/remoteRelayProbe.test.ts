// The Mac's relay connection finding a dead socket and reconnecting on demand (electron/remote/relayClient.cjs): the ping probe that drops a socket silent for two ticks, and reconnect(now) after sleep or a network change.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { R, rig, withTimers } from './support/remote-relay-kit.ts';
import { tick } from './support/async-scenarios.ts';

test('probe: a silent socket is pinged after one tick and dropped after the next, then reopened', async () => {
  await withTimers(async () => {
    const { client, sockets } = rig();
    client.start();
    await tick();
    sockets[0].hello();
    mock.timers.tick(R.PROBE_MS);
    assert.equal(sockets[0].sentOf('ping').length, 1);
    assert.deepEqual(sockets[0].closed, []);
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual(sockets[0].closed, [R.CLOSE_STALE]);
    assert.equal(client.state, 'backoff');
    mock.timers.tick(1000);
    await tick();
    assert.equal(sockets.length, 2);
    client.stop();
  });
});

test('probe: any inbound message counts as heard, an answer ends the probe, and a relay that predates ping answers with an error', async () => {
  await withTimers(async () => {
    const { client, sockets } = rig();
    const errors: unknown[] = [];
    client.on('error', (e: unknown) => errors.push(e));
    client.start();
    await tick();
    sockets[0].hello();
    sockets[0].recv({ t: 'event', ev: 'peer' });
    mock.timers.tick(R.PROBE_MS);
    assert.equal(sockets[0].sentOf('ping').length, 0, 'a busy socket is not pinged');
    mock.timers.tick(R.PROBE_MS);
    const rid = sockets[0].sentOf('ping')[0].rid;
    sockets[0].recv({ t: 'ok', op: 'ping', rid });
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual(sockets[0].closed, [], 'an answered ping keeps the socket');
    mock.timers.tick(R.PROBE_MS);
    const old = sockets[0].sentOf('ping')[1].rid;
    sockets[0].recv({ t: 'error', code: 'bad_message', rid: old });
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual([sockets[0].closed, errors], [[], []]);
    client.stop();
  });
});

test('reconnect: with no socket it ends a backoff wait now; an open socket that went quiet is replaced at once, a healthy or just-opening one is left alone', async () => {
  await withTimers(async () => {
    let clock = 1_000_000;
    const { client, sockets } = rig({ now: () => clock });
    client.reconnect();
    assert.equal(sockets.length, 0);
    client.start();
    await tick();
    sockets[0].serverClose(1006);
    assert.equal(client.state, 'backoff');
    client.reconnect();
    await tick();
    assert.equal(sockets.length, 1, 'a plain reconnect still waits out the backoff');
    client.reconnect(true);
    client.reconnect(true); // a wake, an unlock and a network change together: the second finds it connecting
    await tick();
    assert.equal(sockets.length, 2, 'the network is back: no waiting out the backoff, and once');
    sockets[1].hello();
    client.reconnect(true);
    await tick();
    assert.equal(sockets.length, 2, 'a socket heard from a moment ago is healthy: an unlock does not drop it');
    clock += 2 * R.PROBE_MS; // an idle socket's age reaches two ticks just before its ping is answered: still healthy
    client.reconnect(true);
    await tick();
    assert.equal(sockets.length, 2, 'two ticks of quiet is not a dead socket');
    clock += 1000;
    client.reconnect(true);
    await tick();
    assert.equal(sockets.length, 3, 'a socket that went quiet for longer is replaced at once');
    assert.deepEqual(sockets[1].closed, [1000]);
    client.stop();
  });
});

test('probe: a send backlog that keeps shrinking is a live socket; one that stops shrinking is probed and dropped', async () => {
  await withTimers(async () => {
    const { client, sockets } = rig();
    client.start();
    await tick();
    sockets[0].hello();
    const buffer = (n: number) => ((sockets[0] as any).bufferedAmount = n);
    buffer(1000);
    mock.timers.tick(R.PROBE_MS);
    buffer(800);
    mock.timers.tick(R.PROBE_MS);
    assert.equal(sockets[0].sentOf('ping').length, 0, 'a download going out is not pinged behind its own bytes');
    mock.timers.tick(R.PROBE_MS);
    assert.equal(sockets[0].sentOf('ping').length, 1, 'no progress: asked');
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual(sockets[0].closed, [R.CLOSE_STALE]);
    client.stop();
  });
});

test('probe: an answer that comes back inside the ping send keeps the socket (it is heard for the next tick)', async () => {
  await withTimers(async () => {
    const { client, sockets } = rig();
    client.start();
    await tick();
    const socket = sockets[0];
    socket.hello();
    const send = socket.send.bind(socket);
    socket.send = (text: string) => {
      send(text);
      const m = JSON.parse(text);
      if (m.t === 'ping') socket.recv({ t: 'ok', op: 'ping', rid: m.rid }); // the same turn, as a fake relay or a fast loopback does
    };
    mock.timers.tick(R.PROBE_MS);
    assert.equal(socket.sentOf('ping').length, 1);
    mock.timers.tick(R.PROBE_MS);
    assert.deepEqual(socket.closed, [], 'the answered socket is kept');
    client.stop();
  });
});
