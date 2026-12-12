// The phone vault's ratchets: reads never write, sends use only reserved counters, receives are saved by a flush, and old blobs migrate.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneVault, TX_RESERVE } from '../shared/remote/phoneVault.mjs';
import { fromBase64, toBase64, toHex, utf8 } from '../shared/remote/envelope.mjs';
import { prim } from './support/phonePairingFixture.ts';
import { account, PAIR, pairedVault, step, storage } from './support/ratchetVaultFixture.ts';

test('reads never write and are served from memory; another object over the row is seen at once', async () => {
  const st = storage({ withRead: true });
  const { vault, reopen } = await pairedVault(st);
  const writes = st.counts.writes,
    transactions = st.counts.transactions;
  for (let i = 0; i < 5; i++) {
    assert.equal((await vault.getPair(PAIR)).macId, 'mac');
    assert.equal((await vault.pairs()).length, 1);
    assert.equal(await vault.getLastPair(), null);
    assert.equal(await vault.getPending(), null);
  }
  assert.equal(st.counts.writes, writes, 'a read writes nothing');
  assert.equal(st.counts.transactions, transactions, 'a read takes no lock when the adapter can read');
  assert.ok(st.counts.reads >= 20);
  await reopen().setLastPair(PAIR);
  assert.equal(await vault.getLastPair(), PAIR, 'the blob another writer changed is decrypted again');
  // an identity and an install id are made once and then only read
  const id = await vault.getInstallId();
  const after = st.counts.writes;
  assert.equal(await vault.getInstallId(), id);
  const identity = await vault.getIdentity();
  const afterIdentity = st.counts.writes;
  assert.deepEqual(await vault.getIdentity(), identity);
  assert.equal(st.counts.writes, afterIdentity);
  assert.ok(after > writes);
});

test('without a read adapter a read takes the lock but still writes nothing; an empty vault reads as empty and makes no key', async () => {
  const st = storage();
  const vault = createPhoneVault({ prim, ...st.adapter });
  assert.equal(await vault.getAccount(), null);
  assert.equal(st.key(), null);
  assert.equal(st.counts.writes, 0);
  const { vault: paired, st: s2 } = await pairedVault();
  const w = s2.counts.writes;
  assert.equal((await paired.getAccount()).deviceId, 'phone_1234');
  assert.equal(s2.counts.writes, w);
});

test('a crash after counters were reserved never reuses one: the restart resumes at the end of the block', async () => {
  const { vault, st, reopen } = await pairedVault();
  const base = st.counts.writes;
  const used: number[] = [];
  for (let i = 0; i < 3; i++) used.push(await vault.sealTx(PAIR, (tx: any) => step(tx)));
  assert.deepEqual(used, [0, 1, 2]);
  assert.equal(st.counts.writes - base, 1, 'one write reserved the block for all three');
  const restarted = reopen();
  const next = await restarted.sealTx(PAIR, (tx: any) => step(tx));
  assert.equal(next, TX_RESERVE, 'the first counter used after the crash is past every counter the block could have held');
  assert.ok(next > Math.max(...used) + 1);
});

test('a block is used up, then the next one is reserved before its first counter is used', async () => {
  const { vault, st } = await pairedVault(storage(), undefined, { txReserve: 4 });
  const base = st.counts.writes;
  const seen: number[] = [];
  for (let i = 0; i < 9; i++) seen.push(await vault.sealTx(PAIR, (tx: any) => step(tx)));
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(st.counts.writes - base, 3, 'ceil(9 / 4) reserves');
  // what is stored at every moment is at or past what was handed out
  const stored = createPhoneVault({ prim, ...st.adapter, txReserve: 4 });
  assert.equal(await stored.sealTx(PAIR, (tx: any) => step(tx)), 12);
});

test('a reserve that cannot be saved hands out nothing; the next try works', async () => {
  const { vault, st } = await pairedVault();
  st.fail.write = true;
  let ran = false;
  await assert.rejects(
    vault.sealTx(PAIR, (tx: any) => ((ran = true), step(tx))),
    /disk full/,
  );
  assert.equal(ran, false, 'no counter was used');
  st.fail.write = false;
  assert.equal(await vault.sealTx(PAIR, (tx: any) => step(tx)), 0);
});

test('a seal may not jump past the reserved block or stand still, and an unknown pair has no chain', async () => {
  const { vault } = await pairedVault();
  await assert.rejects(
    vault.sealTx(PAIR, (tx: any) => step(tx, tx.ctr + TX_RESERVE + 1)),
    /beyond the reserved block/,
  );
  await assert.rejects(
    vault.sealTx(PAIR, (tx: any) => step(tx, tx.ctr)),
    /beyond the reserved block/,
  );
  await assert.rejects(
    vault.sealTx('p_other', (tx: any) => step(tx)),
    /unknown pair/,
  );
  await assert.rejects(vault.rxState('p_other'), /unknown pair/);
  assert.throws(() => vault.commitRx('p_other', 0, { ctr: 1, chain: 'x' }), /moved/);
  assert.throws(() => vault.commitRx(PAIR, 5, { ctr: 6, chain: 'x' }), /moved/);
  assert.throws(() => vault.commitRx(PAIR, 0, { ctr: 0, chain: 'x' }), /moved/);
});

test('received counters are saved by flush (one write for any number of commits), and a failed save is retried by the next flush', async () => {
  const { vault, st, reopen } = await pairedVault();
  const base = st.counts.writes;
  for (let i = 0; i < 10; i++) vault.commitRx(PAIR, i, { ctr: i + 1, chain: 'c' + i });
  assert.equal((await vault.rxState(PAIR)).ctr, 10);
  assert.equal((await reopen().rxState(PAIR)).ctr, 0, 'nothing is saved before a flush');
  st.fail.write = true;
  await assert.rejects(vault.flushRx(), /disk full/);
  st.fail.write = false;
  await Promise.all([vault.flushRx(), vault.flushRx(), vault.flushRx()]);
  assert.equal(st.counts.writes - base, 1, 'three callers shared one write');
  assert.equal((await reopen().rxState(PAIR)).ctr, 10);
  await vault.flushRx();
  assert.equal(st.counts.writes - base, 1, 'nothing changed: nothing written');
});

test('an old blob keeps its ratchets inside the pairs: they move into their own box, the pairs lose them, and nothing is lost', async () => {
  const st = storage();
  const { vault: seed } = await pairedVault(st);
  void seed;
  // plant what an older app saved: the whole state in one box, with ratchets in the pair
  const keyBytes = fromBase64(st.key()!);
  const env = JSON.parse(st.raw()!);
  const { fromUtf8 } = await import('../shared/remote/envelope.mjs');
  const state = JSON.parse(fromUtf8(prim.aeadOpen(keyBytes, fromBase64(env.nonce), fromBase64(env.box), utf8('mopilot-phone-vault-v1'))!));
  assert.equal(state.pairs[PAIR].tx, undefined, 'the new code never writes ratchets into the pair');
  state.pairs[PAIR].tx = { ctr: 41, chain: toHex(prim.randomBytes(32)) };
  state.pairs[PAIR].rx = { ctr: 17, chain: toHex(prim.randomBytes(32)) };
  const nonce = prim.randomBytes(24);
  st.setRaw(
    JSON.stringify({
      nonce: toBase64(nonce),
      box: toBase64(prim.aeadSeal(keyBytes, nonce, utf8(JSON.stringify(state)), utf8('mopilot-phone-vault-v1'))),
    }),
  );
  // a read of the old blob migrates it first
  const vault = createPhoneVault({ prim, ...st.adapter });
  const pair = await vault.getPair(PAIR);
  assert.equal(pair.tx, undefined);
  assert.equal(pair.rx, undefined);
  assert.equal((await vault.rxState(PAIR)).ctr, 17);
  assert.equal(
    await vault.sealTx(PAIR, (tx: any) => step(tx)),
    41,
    'the send chain resumed where the old app left it (then a block was reserved)',
  );
  const stored = JSON.parse(st.raw()!);
  assert.ok(stored.ratchet, 'the ratchets have their own sealed box');
  const reread = JSON.parse(
    fromUtf8(prim.aeadOpen(keyBytes, fromBase64(stored.nonce), fromBase64(stored.box), utf8('mopilot-phone-vault-v1'))!),
  );
  assert.equal(reread.pairs[PAIR].tx, undefined, 'an older app that reads the blob finds no counters to reuse and fails closed');
  assert.equal(
    prim.aeadOpen(keyBytes, fromBase64(stored.ratchet.nonce), fromBase64(stored.ratchet.box), utf8('mopilot-phone-vault-v1')),
    null,
    'the ratchet box does not open under the blob’s AAD',
  );
});

test('when the blob still has ratchets and the ratchet box has some too, no counter goes back', async () => {
  const st = storage();
  await pairedVault(st);
  const keyBytes = fromBase64(st.key()!);
  const env = JSON.parse(st.raw()!);
  const { fromUtf8 } = await import('../shared/remote/envelope.mjs');
  const open = (box: any, aad: string) =>
    JSON.parse(fromUtf8(prim.aeadOpen(keyBytes, fromBase64(box.nonce), fromBase64(box.box), utf8(aad))!));
  const seal = (value: any, aad: string) => {
    const nonce = prim.randomBytes(24);
    return { nonce: toBase64(nonce), box: toBase64(prim.aeadSeal(keyBytes, nonce, utf8(JSON.stringify(value)), utf8(aad))) };
  };
  const state = open(env, 'mopilot-phone-vault-v1');
  const ratchets = open(env.ratchet, 'mopilot-phone-ratchet-v1');
  ratchets.pairs[PAIR].rx = { ctr: 90, chain: toHex(prim.randomBytes(32)) };
  ratchets.pairs.orphan = { tx: { ctr: 1, chain: 'a' }, rx: { ctr: 1, chain: 'a' } };
  state.pairs[PAIR].tx = { ctr: 500, chain: toHex(prim.randomBytes(32)) };
  state.pairs[PAIR].rx = { ctr: 3, chain: toHex(prim.randomBytes(32)) };
  st.setRaw(JSON.stringify({ ...seal(state, 'mopilot-phone-vault-v1'), ratchet: seal(ratchets, 'mopilot-phone-ratchet-v1') }));
  const vault = createPhoneVault({ prim, ...st.adapter });
  assert.equal((await vault.rxState(PAIR)).ctr, 90);
  assert.equal(await vault.sealTx(PAIR, (tx: any) => step(tx)), 500);
  const after = open(JSON.parse(st.raw()!).ratchet, 'mopilot-phone-ratchet-v1');
  assert.deepEqual(Object.keys(after.pairs), [PAIR], 'a ratchet with no pair is dropped');
});

test('malformed ratchet state fails closed', async () => {
  for (const bad of [
    { v: 2, pairs: {} },
    { v: 1 },
    { v: 1, pairs: { [PAIR]: { tx: { ctr: -1, chain: 'a' }, rx: { ctr: 0, chain: 'a' } } } },
  ]) {
    const st = storage();
    await pairedVault(st);
    const keyBytes = fromBase64(st.key()!);
    const env = JSON.parse(st.raw()!);
    const nonce = prim.randomBytes(24);
    env.ratchet = {
      nonce: toBase64(nonce),
      box: toBase64(prim.aeadSeal(keyBytes, nonce, utf8(JSON.stringify(bad)), utf8('mopilot-phone-ratchet-v1'))),
    };
    st.setRaw(JSON.stringify(env));
    await assert.rejects(createPhoneVault({ prim, ...st.adapter }).rxState(PAIR), /invalid phone vault/);
  }
  const st = storage();
  await pairedVault(st);
  const env = JSON.parse(st.raw()!);
  env.ratchet = { nonce: 'AAAA', box: 'AAAA' };
  st.setRaw(JSON.stringify(env));
  await assert.rejects(createPhoneVault({ prim, ...st.adapter }).rxState(PAIR), /invalid phone vault/);
  env.ratchet = 5;
  st.setRaw(JSON.stringify(env));
  await assert.rejects(createPhoneVault({ prim, ...st.adapter }).rxState(PAIR), /invalid phone vault/);
  st.setRaw('[]');
  await assert.rejects(createPhoneVault({ prim, ...st.adapter }).getAccount(), /invalid phone vault/);
});

test('another writer’s ratchets are never overwritten: the write fails closed and the next call adopts what is stored', async () => {
  const { vault, st, reopen } = await pairedVault();
  await vault.sealTx(PAIR, (tx: any) => step(tx));
  const other = reopen();
  await other.rxState(PAIR);
  other.commitRx(PAIR, 0, { ctr: 1, chain: 'z' });
  await other.flushRx();
  vault.commitRx(PAIR, 0, { ctr: 1, chain: 'y' });
  await assert.rejects(vault.flushRx(), /changed elsewhere/);
  assert.equal((await vault.rxState(PAIR)).chain, 'z', 'what the other writer saved is what is used now');
  // a write of the blob finds the same, once
  await other.sealTx(PAIR, (tx: any) => step(tx));
  await assert.rejects(vault.setLastPair(PAIR), /changed elsewhere/);
  await vault.setLastPair(PAIR);
  assert.equal(await vault.getLastPair(), PAIR);
  void st;
});

test('a pair removed or an account changed drops its ratchets, in memory and in the row', async () => {
  const { vault, st } = await pairedVault();
  assert.equal(await vault.removePair(PAIR), true);
  await assert.rejects(
    vault.sealTx(PAIR, (tx: any) => step(tx)),
    /unknown pair/,
  );
  const keyBytes = fromBase64(st.key()!);
  const { fromUtf8 } = await import('../shared/remote/envelope.mjs');
  const ratchet = JSON.parse(st.raw()!).ratchet;
  assert.deepEqual(
    JSON.parse(fromUtf8(prim.aeadOpen(keyBytes, fromBase64(ratchet.nonce), fromBase64(ratchet.box), utf8('mopilot-phone-ratchet-v1'))!)),
    { v: 1, pairs: {} },
  );
  const again = await pairedVault();
  await again.vault.setAccount({ ...account, user: { id: 'someone else' } });
  await assert.rejects(again.vault.rxState(PAIR), /unknown pair/);
  // a pair record may not set ratchets of a pair that has them
  const third = await pairedVault();
  await third.vault.updatePair(PAIR, (pair: any) => ({
    pair: { ...pair, tx: { ctr: 0, chain: 'q' }, rx: { ctr: 0, chain: 'q' } },
    value: null,
  }));
  assert.equal(await third.vault.sealTx(PAIR, (tx: any) => step(tx)), 0);
  assert.equal((await third.vault.getPair(PAIR)).tx, undefined);
});

test('every write that took time is noted with its size', async () => {
  const notes: any[] = [];
  let t = 0;
  const { vault } = await pairedVault(storage(), undefined, { note: (name: string, f: any) => notes.push([name, f]), now: () => (t += 3) });
  await vault.sealTx(PAIR, (tx: any) => step(tx));
  await vault.flushRx();
  assert.ok(notes.length >= 2);
  for (const [name, f] of notes) {
    assert.equal(name, 'vault-mutate');
    assert.equal(f.ms, 3);
    assert.ok(f.bytes > 100);
    assert.equal(typeof f.ratchet, 'boolean');
  }
  assert.ok(notes.some(([, f]) => f.ratchet));
  assert.ok(notes.some(([, f]) => !f.ratchet));
});

test('a migration that cannot be written changes nothing, and the next call migrates', async () => {
  const st = storage();
  await pairedVault(st);
  const keyBytes = fromBase64(st.key()!);
  const env = JSON.parse(st.raw()!);
  const { fromUtf8 } = await import('../shared/remote/envelope.mjs');
  const aad = utf8('mopilot-phone-vault-v1');
  const state = JSON.parse(fromUtf8(prim.aeadOpen(keyBytes, fromBase64(env.nonce), fromBase64(env.box), aad)!));
  state.pairs[PAIR].tx = { ctr: 9, chain: toHex(prim.randomBytes(32)) };
  state.pairs[PAIR].rx = { ctr: 4, chain: toHex(prim.randomBytes(32)) };
  const nonce = prim.randomBytes(24);
  const old = JSON.stringify({ nonce: toBase64(nonce), box: toBase64(prim.aeadSeal(keyBytes, nonce, utf8(JSON.stringify(state)), aad)) });
  st.setRaw(old);
  const vault = createPhoneVault({ prim, ...st.adapter });
  st.fail.write = true;
  await assert.rejects(vault.rxState(PAIR), /disk full/);
  assert.equal(st.raw(), old);
  st.fail.write = false;
  assert.equal((await vault.rxState(PAIR)).ctr, 4);
});

test('a blob write that fails keeps the ratchets in memory, unless it was changing which pairs have one', async () => {
  const { vault, st } = await pairedVault();
  vault.commitRx(PAIR, 0, { ctr: 1, chain: 'c' });
  const loaded = vault.epoch();
  st.fail.write = true;
  await assert.rejects(vault.setLastPair(PAIR), /disk full/);
  assert.equal(vault.epoch(), loaded, 'nothing of the ratchets was being written');
  await assert.rejects(vault.removePair(PAIR), /disk full/);
  assert.equal(vault.epoch(), -1, 'what is in memory no longer matches what is stored');
  st.fail.write = false;
  assert.equal((await vault.rxState(PAIR)).ctr, 0, 'the stored pair and its ratchets are still there');
});

test('a blob write queued behind one that found another writer is refused too', async () => {
  const { vault, reopen } = await pairedVault();
  const other = reopen();
  await other.rxState(PAIR);
  other.commitRx(PAIR, 0, { ctr: 1, chain: 'z' });
  await other.flushRx();
  vault.commitRx(PAIR, 0, { ctr: 1, chain: 'y' });
  const flushed = vault.flushRx();
  const wrote = vault.setLastPair(PAIR);
  await assert.rejects(flushed, /changed elsewhere/);
  await assert.rejects(wrote, /changed elsewhere/);
});

test('a ratchet save over a row that is gone fails closed', async () => {
  const { vault, st } = await pairedVault();
  vault.commitRx(PAIR, 0, { ctr: 1, chain: 'c' });
  st.setRaw(null);
  await assert.rejects(vault.flushRx(), /invalid phone vault/);
  assert.equal(st.raw(), null);
});

test('a pair change whose commit fails is not counted as saved: the ratchets are dropped and loaded again from what is stored', async () => {
  const { vault, st } = await pairedVault();
  vault.commitRx(PAIR, 0, { ctr: 1, chain: 'c' });
  await vault.claimPending({ owner: 'b', pairId: 'p_other', relay: 'wss://example.com', phase: 'prepared' });
  await vault.markJoining('b');
  st.fail.commit = true;
  await assert.rejects(vault.savePair('b', { pairId: 'p_other', tx: { ctr: 0, chain: 'a' }, rx: { ctr: 0, chain: 'a' } }), /commit failed/);
  st.fail.commit = false;
  assert.equal(vault.epoch(), -1, 'the view with a pair that was never stored is gone');
  await assert.rejects(vault.rxState('p_other'), /unknown pair/);
  assert.equal((await vault.rxState(PAIR)).ctr, 0, 'the receive counter that was never saved is not claimed saved');
});

test('after another writer rolled the row back, counters already used are never handed out again', async () => {
  const { vault, st } = await pairedVault(storage(), undefined, { txReserve: 4 });
  const used: number[] = [];
  used.push(await vault.sealTx(PAIR, (tx: any) => step(tx)));
  const older = st.raw();
  for (let i = 0; i < 7; i++) used.push(await vault.sealTx(PAIR, (tx: any) => step(tx)));
  assert.deepEqual(used, [0, 1, 2, 3, 4, 5, 6, 7]);
  st.setRaw(older); // the stored reserve is now 4, behind the 8 counters this object used
  await assert.rejects(
    vault.sealTx(PAIR, (tx: any) => step(tx)),
    /changed elsewhere/,
  );
  assert.ok((await vault.sealTx(PAIR, (tx: any) => step(tx))) >= 8, 'the next counter is past every one used');
});
