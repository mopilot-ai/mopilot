// A session over the real vault: frames are acknowledged only once their counters are saved, across crashes, failed writes and a backlog.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneSession } from '../shared/remote/phoneSession.mjs';
import { createCrypto } from '../shared/remote/crypto.mjs';
import { toWire, utf8 } from '../shared/remote/envelope.mjs';
import { prim } from './support/phonePairingFixture.ts';
import { PAIR, pairedVault, step } from './support/ratchetVaultFixture.ts';

function mac(chain: string) {
  const sender = createCrypto(prim).createSender({ pair: PAIR, dir: 'm2p', chain: Uint8Array.from(Buffer.from(chain, 'hex')) });
  return (id: number) => toWire(sender.seal(utf8(JSON.stringify({ id: String(id), t: id, kind: 'event' }))));
}
const sessionOver = (vault: any, o: any = {}) =>
  createPhoneSession({ prim, pairId: PAIR, vault, send: async () => {}, onMessage: () => {}, ...o });

test('a crash between a receive and its acknowledgement: the frame comes again, opens once, and is then a duplicate', async () => {
  const { vault, chain, reopen } = await pairedVault();
  const frame = mac(chain);
  const wire = frame(1);
  const acked1: string[] = [],
    got1: any[] = [];
  const s1 = sessionOver(vault, {
    batchAcks: true,
    acker: { enabled: () => true, settle: (_f: any, outcome: string) => (acked1.push(outcome), true) },
    onMessage: (m: any) => got1.push(m),
  });
  await s1.receive(wire);
  assert.equal(got1.length, 1, 'shown at once');
  assert.deepEqual(acked1, [], 'not acknowledged before it is saved');
  // the app dies here: nothing was flushed
  const acked2: string[] = [],
    got2: any[] = [];
  const restarted = reopen();
  const s2 = sessionOver(restarted, {
    batchAcks: true,
    acker: { enabled: () => true, settle: (_f: any, outcome: string) => (acked2.push(outcome), true) },
    onMessage: (m: any) => got2.push(m),
  });
  await s2.receive(wire);
  await s2.flush();
  assert.equal(got2.length, 1, 'the redelivered frame decrypts once');
  assert.deepEqual(acked2, ['accepted']);
  await s2.receive(wire);
  await s2.flush();
  assert.equal(got2.length, 1, 'no double delivery');
  assert.deepEqual(acked2, ['accepted', 'duplicate']);
  assert.equal((await reopen().rxState(PAIR)).ctr, 1, 'the saved counter is the one that was acknowledged');
});

test('a duplicate is acknowledged only after the counter that makes it one is saved', async () => {
  const { vault, st, chain } = await pairedVault();
  const frame = mac(chain);
  const wire = frame(1);
  const acked: string[] = [];
  const s = sessionOver(vault, {
    batchAcks: true,
    acker: { enabled: () => true, settle: (_f: any, outcome: string) => (acked.push(outcome), true) },
  });
  await s.receive(wire);
  await s.receive(wire);
  st.fail.write = true;
  await assert.rejects(s.flush(), /disk full/);
  assert.deepEqual(acked, [], 'neither was acknowledged');
  st.fail.write = false;
  await s.receive(wire);
  await s.flush();
  assert.deepEqual(acked, ['duplicate'], 'the third try is gated by a save that worked');
});

test('a send and a receive at the same time both go through, in order, with distinct counters', async () => {
  const { vault, chain, reopen } = await pairedVault();
  const frame = mac(chain);
  const sent: number[] = [];
  const got: string[] = [];
  const s = sessionOver(vault, { send: async (f: any) => void sent.push(f.ctr), onMessage: (m: any) => got.push(m.id) });
  await Promise.all([
    s.send({ id: 'a', t: 1, kind: 'event' }),
    s.receive(frame(1)),
    s.send({ id: 'b', t: 2, kind: 'event' }),
    s.receive(frame(2)),
    s.send({ id: 'c', t: 3, kind: 'event' }),
    s.receive(frame(3)),
  ]);
  assert.deepEqual(sent, [1, 2, 3]);
  assert.deepEqual(got, ['1', '2', '3']);
  assert.equal((await reopen().rxState(PAIR)).ctr, 3, 'the receives were saved before the call returned');
});

test('a backlog of 5000 frames drains with writes in the order of the batches, not of the frames', async () => {
  const { vault, st, chain, reopen } = await pairedVault();
  const frame = mac(chain);
  const wires = Array.from({ length: 5000 }, (_, i) => frame(i + 1));
  const acked: number[] = [];
  let got = 0;
  const s = sessionOver(vault, {
    batchAcks: true,
    acker: { enabled: () => true, settle: (f: any) => (acked.push(f.ctr), true) },
    onMessage: () => got++,
  });
  const base = st.counts.writes;
  const BATCH = 128;
  for (let i = 0; i < wires.length; i++) {
    await s.receive(wires[i]);
    if ((i + 1) % BATCH === 0) await s.flush();
  }
  assert.equal(got, 5000);
  assert.ok(acked.length < 5000, 'the tail waits for the end of the drain');
  await s.flush();
  assert.equal(acked.length, 5000);
  assert.deepEqual(
    acked,
    wires.map((_, i) => i + 1),
    'acknowledged in order',
  );
  assert.equal(st.counts.writes - base, Math.ceil(5000 / BATCH), 'one write per batch');
  assert.equal((await reopen().rxState(PAIR)).ctr, 5000);
});

test('frames decided in ratchets that were since replaced are never acknowledged, whether or not the ratchets were loaded again', async () => {
  for (const reload of [false, true]) {
    const { vault, chain, reopen } = await pairedVault();
    const frame = mac(chain);
    const acked: string[] = [];
    const s = sessionOver(vault, {
      batchAcks: true,
      acker: { enabled: () => true, settle: (_f: any, outcome: string) => (acked.push(outcome), true) },
    });
    await s.receive(frame(1));
    await s.receive(frame(1)); // a duplicate of the frame just opened: held too
    // another writer saves the ratchets; this object's next write finds them changed and drops its view
    const other = reopen();
    await other.rxState(PAIR);
    other.commitRx(PAIR, 0, { ctr: 1, chain: 'z' });
    await other.flushRx();
    await assert.rejects(
      vault.sealTx(PAIR, (tx: any) => step(tx)),
      /changed elsewhere/,
    );
    assert.equal(vault.epoch(), -1);
    if (reload) assert.equal((await vault.rxState(PAIR)).chain, 'z');
    await assert.rejects(s.flush(), /changed elsewhere/);
    assert.deepEqual(acked, [], 'nothing was acknowledged: the relay sends the frames again');
  }
});

test('a receive that fails for a reason other than the frame is raised and never acknowledged', async () => {
  const acked: string[] = [];
  const { vault, chain } = await pairedVault();
  const s = sessionOver(
    {
      ...vault,
      rxState: async () => {
        throw new Error('storage unavailable');
      },
    },
    { acker: { enabled: () => true, settle: (_f: any, outcome: string) => (acked.push(outcome), true) } },
  );
  await assert.rejects(s.receive(mac(chain)(1)), /storage unavailable/);
  assert.deepEqual(acked, []);
});
