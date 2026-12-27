// Giving a pairing up, and one an earlier run of the app left half made: the person is done with it at once, and the phone takes it back at the relay and drops it from the vault by itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, TEST_RELAY } from './support/phone/runtime-rig.ts';
import { waitFor } from './support/waitFor.ts';

const S = rig.state;
const deferred = () => {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
let finalReadGate: Promise<any> | null = null,
  holdFinalRead = false,
  finalReadEntered = false;
let pendingFails = false,
  failPendingOnJoin = false;
let joinError: Error | null = null,
  joinCalls = 0;
let pending: any = null,
  claim = 0,
  removeCalls = 0,
  removeError: Error | null = null,
  beginGate: Promise<any> | null = null;
let beginFailure: Error | null = null;
/** The attempt fails after the relay has the pair (its greeting did not get through). */
let failsAfterClaim: Error | null = null;
let pairingStatus = 'idle',
  joinOnBegin = false;
let claimOnBegin = false;
/** How far the pairing of this run got when it claimed the vault's one place. */
let claimedAs = 'joining';
let expiryHook: (() => void) | null = null;
let blockedStage = '',
  stageEntered = '',
  stageGate: Promise<any> | null = null;
const gateStage = async (name: string) => {
  stageEntered = name;
  if (blockedStage === name && stageGate) await stageGate;
};
const reply = {
  pair: 'p_12345678',
  dir: 'm2p',
  ctr: 0,
  nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  box: 'AAAAAAAAAAAAAAAAAAAAAA==',
};

/** Puts the rig and every variable of this file back, and puts the vault, relay and pairing of the tests in their place. */
function setup() {
  rig.reset();
  finalReadGate = null;
  holdFinalRead = false;
  finalReadEntered = false;
  pendingFails = false;
  failPendingOnJoin = false;
  joinError = null;
  joinCalls = 0;
  pending = null;
  claim = 0;
  removeCalls = 0;
  removeError = null;
  beginGate = null;
  beginFailure = null;
  failsAfterClaim = null;
  pairingStatus = 'idle';
  joinOnBegin = false;
  claimOnBegin = false;
  claimedAs = 'joining';
  expiryHook = null;
  blockedStage = '';
  stageEntered = '';
  stageGate = null;
  S.pairs = [];
  S.lastPair = null;
  S.vaultOver.claimPending = async (value: any) => {
    pending = value;
    return true;
  };
  S.vaultOver.getPending = async () => {
    if (holdFinalRead && finalReadGate) {
      finalReadEntered = true;
      await finalReadGate;
    }
    if (pendingFails) throw new Error('pending unavailable');
    return pending;
  };
  S.vaultOver.claimCleanup = async () => {
    await gateStage('claim');
    if (!pending) return null;
    pending = {
      ...pending,
      cleanupFrom: pending.phase === 'cleanup' ? pending.cleanupFrom : pending.phase,
      phase: 'cleanup',
      cleanupClaim: String(++claim),
    };
    return pending;
  };
  S.vaultOver.clearPrepared = async (owner: string) => {
    if (owner !== pending?.owner) throw new Error('stale');
    pending = null;
  };
  S.vaultOver.finishCleanup = async (owner: string) => {
    await gateStage('finish');
    if (owner !== pending?.cleanupClaim) throw new Error('stale');
    pending = null;
    if (finalReadGate) holdFinalRead = true;
  };
  S.authOver.expiresAt = () => {
    expiryHook?.();
    return Date.now() + 900000;
  };
  S.relayOver.connect = async () => {
    await gateStage('connect');
    return { pairs: [] };
  };
  S.relayOver.join = async () => {
    await gateStage('join');
    joinCalls++;
    if (joinError) {
      if (failPendingOnJoin) pendingFails = true;
      throw joinError;
    }
    return {};
  };
  S.relayOver.remove = async () => {
    await gateStage('remove');
    removeCalls++;
    if (removeError) throw removeError;
    return {};
  };
  S.pairingOver = (options: any) => ({
    status: () => pairingStatus,
    cancel: () => {
      pairingStatus = 'idle';
    },
    begin: async () => {
      pairingStatus = 'waiting';
      if (beginFailure) {
        holdFinalRead = true;
        throw beginFailure;
      }
      if (joinOnBegin) await options.transport.join(TEST_RELAY, 'p_12345678', async () => undefined);
      if (beginGate) await beginGate;
      if (claimOnBegin)
        await options.store.claimPending({
          owner: 'local',
          pairId: 'p_12345678',
          relay: TEST_RELAY,
          phase: claimedAs,
        });
      if (failsAfterClaim) {
        pairingStatus = 'idle';
        throw failsAfterClaim;
      }
      return { safetyNumber: '123456' };
    },
    finish: async () => {
      pairingStatus = 'idle';
      pending = null;
      return { pairId: 'p_12345678' };
    },
  });
}

/** What an earlier run of the app left in the vault. */
const left = (more: object = {}) => ({ owner: 'earlier', pairId: 'p_12345678', relay: TEST_RELAY, phase: 'joining', ...more });
/** A runtime whose own pairing waits for the computer. */
async function waiting() {
  claimOnBegin = true;
  const runtime = await rig.ready();
  await runtime.pair('{}', 'Phone');
  assert.equal(runtime.snapshot().pendingPair, true);
  return runtime;
}

test('giving a pairing up waits for the attempt it interrupts, and the vault lets go once the relay has heard', async () => {
  setup();
  claimOnBegin = true;
  const runtime = await rig.ready();
  const gate = deferred();
  beginGate = gate.promise;
  const pair = runtime.pair('{}', 'Phone');
  await Promise.resolve();
  const given = runtime.cancelPairing();
  await rig.settle();
  assert.equal(removeCalls, 0);
  // the attempt still writes down what it claimed, and that is what is taken back
  gate.resolve(null);
  await Promise.all([pair, given]);
  assert.equal(runtime.snapshot().pendingPair, false, 'the person is done with it before the relay answers');
  await waitFor(() => pending === null, 'the vault to let go of it');
  assert.equal(removeCalls, 1);
  assert.equal(runtime.snapshot().phase, 'ready');
});

test('what an earlier run left is never offered, and goes by itself at the start', async () => {
  setup();
  pending = left();
  const runtime = await rig.ready();
  assert.deepEqual([runtime.snapshot().pendingPair, runtime.snapshot().pairCleanup, runtime.snapshot().phase], [false, false, 'ready']);
  await waitFor(() => pending === null, 'the relay to have heard');
  assert.deepEqual([joinCalls, removeCalls], [1, 1]);
});

test('a pairing the relay cannot be told about now is told the next time the phone is on it, and before a new code is used', async () => {
  setup();
  pending = left();
  joinError = new Error('relay: rate_limited');
  const runtime = await rig.ready();
  await waitFor(() => joinCalls === 1, 'the first try');
  await rig.settle();
  assert.equal(pending.phase, 'cleanup', 'it is kept for the next try');
  await assert.rejects(runtime.pair('{}', 'Phone'), /rate_limited/, 'the vault has one place, so a new pairing waits for it');
  joinError = null;
  removeError = new Error('relay: mailbox_full');
  S.pairs = [{ pairId: 'p_first', macId: 'mac1', relay: TEST_RELAY }];
  delete S.relayOver.connect;
  rig.listing({ p_first: 'online' });
  await runtime.connect('p_first');
  await waitFor(() => removeCalls === 1, 'the try on the connection of a computer');
  await rig.settle();
  assert.equal(pending.phase, 'cleanup');
  removeError = new Error('relay: unknown_pair');
  claimOnBegin = true;
  await runtime.pair('{}', 'Phone');
  assert.equal(pending.owner, 'local', 'the new pairing has the place');
  assert.equal(runtime.snapshot().safetyNumber, '123456');
  runtime.disconnect();
});

test('one that never got to the relay, or belongs to another relay, is dropped without asking it', async () => {
  for (const more of [{ phase: 'prepared' }, { phase: 'cleanup', cleanupFrom: 'prepared' }, { relay: 'wss://other.example/v1/ws' }]) {
    setup();
    pending = left(more);
    const runtime = await rig.ready();
    await waitFor(() => pending === null, 'the vault to let go of it');
    assert.deepEqual([joinCalls, removeCalls, S.sockets], [0, 0, 0]);
    // the real vault keeps a tombstone of what it claims: one the relay never heard of must not get it, or its code is refused as used
    assert.equal(claim, more.phase === 'prepared' ? 0 : 1);
    runtime.disconnect();
  }
});

test('an attempt that fails once the relay has the pair is taken back at once, also with no other computer to connect to', async () => {
  setup();
  claimOnBegin = true;
  failsAfterClaim = new Error('relay: mailbox_full');
  const runtime = await rig.ready();
  await assert.rejects(runtime.pair('{}', 'Phone'), /mailbox_full/);
  assert.deepEqual([runtime.snapshot().pendingPair, runtime.snapshot().phase], [false, 'ready']);
  await waitFor(() => pending === null, 'the computer to be told');
  assert.equal(removeCalls, 1);
});

test('a sign-out while the vault is claiming what is left ends the taking back: no connection is opened for it', async () => {
  setup();
  pending = left();
  const gate = deferred();
  blockedStage = 'claim';
  stageGate = gate.promise;
  const runtime = await rig.ready();
  await waitFor(() => stageEntered === 'claim', 'the claim');
  await runtime.signOut();
  gate.resolve(null);
  await rig.settle(5);
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().error, S.sockets, joinCalls], ['signedOut', null, 0, 0]);
});

test('a relay that does not let the phone into the pair has nothing of it to remove', async () => {
  for (const code of ['unknown_pair', 'expired', 'taken', 'forbidden', 'pair_limit']) {
    setup();
    pending = left();
    joinError = new Error(`relay: ${code}`);
    const runtime = await rig.ready();
    await waitFor(() => pending === null, 'the vault to let go of it');
    assert.equal(removeCalls, 0);
    assert.equal(runtime.snapshot().error, null, 'and the person is not told');
    runtime.disconnect();
  }
});

test('a pairing nobody answers times out with a reason, and stays on the screen until the person has read it', async (t) => {
  setup();
  const time = rig.timers(t);
  const runtime = await waiting();
  assert.equal(runtime.snapshot().pairCleanup, false);
  pairingStatus = 'committing';
  await time.advance(300000, 5000);
  assert.equal(runtime.snapshot().phase, 'pairing');
  pairingStatus = 'waiting';
  await time.advance(1000, 100);
  assert.equal(runtime.snapshot().pairCleanup, true);
  assert.match(runtime.snapshot().error ?? '', /timed out/);
  await runtime.cancelPairing();
  assert.deepEqual([runtime.snapshot().pendingPair, runtime.snapshot().error], [false, null]);
});

test('a phone that slept through the deadline gives the answer that waits at the relay time to arrive', async (t) => {
  setup();
  const time = rig.timers(t);
  const runtime = await waiting();
  // locked in a pocket: no timer ran, and the clock is six minutes on
  t.mock.timers.setTime(Date.now() + 6 * 60 * 1000);
  await time.advance(1000);
  assert.equal(runtime.snapshot().phase, 'pairing', 'the deadline is long past, but the phone is back only now');
  await time.advance(15_000);
  assert.equal(runtime.snapshot().phase, 'pairing');
  await time.advance(6000);
  assert.match(runtime.snapshot().error ?? '', /timed out/, 'nothing came: it is over all the same');
});

test('a taking back that something newer overtakes changes nothing on the screen, wherever it was', async () => {
  for (const stage of ['claim', 'connect', 'join', 'remove', 'finish']) {
    setup();
    pending = left();
    const gate = deferred();
    blockedStage = stage;
    stageGate = gate.promise;
    const runtime = await rig.ready();
    await waitFor(() => stageEntered === stage, 'the stage to be entered');
    runtime.disconnect();
    const { phase, error, generation } = runtime.snapshot();
    gate.resolve(null);
    await rig.settle(5);
    assert.deepEqual(
      [runtime.snapshot().phase, runtime.snapshot().error, runtime.snapshot().generation],
      [phase, error, generation],
      stage,
    );
    // and it is no obstacle: the next pairing takes back what is left, then has the place
    blockedStage = '';
    claimOnBegin = true;
    await runtime.pair('{}', 'Phone');
    assert.equal(pending.owner, 'local', stage);
    runtime.disconnect();
  }
});

test('a second Cancel is the first one, and no new code is read until the attempt is over', async () => {
  setup();
  claimOnBegin = true;
  const runtime = await rig.ready();
  const gate = deferred();
  beginGate = gate.promise;
  const pair = runtime.pair('{}', 'Phone');
  await Promise.resolve();
  const first = runtime.cancelPairing(),
    second = runtime.cancelPairing();
  await assert.rejects(runtime.pair('{}', 'Phone'), /cleanup is in progress/);
  gate.resolve(null);
  await Promise.all([pair, first, second]);
  await waitFor(() => pending === null, 'the vault to let go of it');
  assert.equal(removeCalls, 1);
});

test('a new code read right after Cancel waits for the taking back, and a sign-out meanwhile ends it', async () => {
  for (const signedOut of [false, true]) {
    setup();
    const runtime = await waiting();
    const gate = deferred();
    blockedStage = 'remove';
    stageGate = gate.promise;
    await runtime.cancelPairing();
    await waitFor(() => stageEntered === 'remove', 'the relay to be asked');
    const next = runtime.pair('{}', 'Phone');
    await rig.settle();
    assert.equal(pending.phase, 'cleanup', 'the vault has one place, and it is still taken');
    const signOut = signedOut ? runtime.signOut() : null;
    gate.resolve(null);
    if (signOut) await Promise.all([assert.rejects(next, /cancelled/), signOut]);
    else await next;
    assert.equal(pending?.owner, signedOut ? undefined : 'local');
    runtime.disconnect();
  }
});

test('storage failures during timeout or giving up remain visible', async (t) => {
  setup();
  const time = rig.timers(t);
  const runtime = await waiting();
  pendingFails = true;
  await time.advance(300000, 5000);
  assert.match(runtime.snapshot().error ?? '', /pending unavailable/);
  await assert.rejects(runtime.cancelPairing(), /pending unavailable/);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error ?? '', /pending unavailable/);
});

test('a storage failure after a sign-out took over is told to the caller, not to the screen', async () => {
  setup();
  const runtime = await waiting();
  const gate = deferred();
  let reads = 0;
  S.vaultOver.getPending = async () => {
    if (++reads > 1) return null;
    await gate.promise;
    throw new Error('pending unavailable');
  };
  const given = assert.rejects(runtime.cancelPairing(), /pending unavailable/);
  await waitFor(() => reads === 1, 'the read');
  const signOut = runtime.signOut();
  gate.resolve(null);
  await Promise.all([given, signOut]);
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().error], ['signedOut', null]);
});

test('successful pair reply cancels the waiting deadline', async () => {
  setup();
  joinOnBegin = true;
  const runtime = await waiting();
  rig.frame(reply);
  await rig.settle(5);
  assert.equal(runtime.snapshot().pendingPair, false);
  runtime.disconnect();
});

test('a queued pairing deadline cannot affect a retired operation', async () => {
  setup();
  const originalSet = globalThis.setTimeout,
    originalClear = globalThis.clearTimeout;
  const deadlines: Array<() => void> = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => {
    if (ms !== 5 * 60 * 1000) return originalSet(fn, ms, ...args);
    deadlines.push(fn);
    return -deadlines.length as any;
  }) as any;
  globalThis.clearTimeout = ((id?: any) => (typeof id === 'number' && id < 0 ? undefined : originalClear(id))) as any;
  try {
    const runtime = await waiting();
    assert.equal(deadlines.length, 1);
    runtime.disconnect();
    deadlines[0]();
    assert.notEqual(runtime.snapshot().phase, 'error');
  } finally {
    globalThis.setTimeout = originalSet;
    globalThis.clearTimeout = originalClear;
  }
});

test('giving up cannot publish into a newer sign-out', async () => {
  setup();
  const runtime = await waiting();
  const gate = deferred();
  finalReadGate = gate.promise;
  holdFinalRead = true;
  const { sockets } = S;
  const given = runtime.cancelPairing();
  await waitFor(() => finalReadEntered, 'the final read');
  const signOut = runtime.signOut();
  gate.resolve(null);
  await Promise.all([given, signOut]);
  assert.equal(runtime.snapshot().phase, 'signedOut');
  assert.equal(runtime.snapshot().error, null);
  assert.equal(S.sockets, sockets, 'and it leads back to no computer');
});

test('late pair failure cannot replace a newer signed-out state', async () => {
  setup();
  pending = null;
  const runtime = await rig.ready();
  const gate = deferred();
  finalReadGate = gate.promise;
  finalReadEntered = false;
  holdFinalRead = false;
  beginFailure = new Error('old pairing failed');
  const pair = runtime.pair('{}', 'Phone');
  const rejected = assert.rejects(pair, /old pairing failed/);
  await waitFor(() => finalReadEntered, 'the final read');
  assert.equal(finalReadEntered, true);
  const signOut = runtime.signOut();
  gate.resolve(null);
  await Promise.all([rejected, signOut]);
  assert.equal(runtime.snapshot().phase, 'signedOut');
  assert.equal(runtime.snapshot().error, null);
  beginFailure = null;
  finalReadGate = null;
  holdFinalRead = false;
});
