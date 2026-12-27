// Account-wide relay traffic retires only its exact selected, joining or loaded phone pair.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, TEST_RELAY } from './support/phone/runtime-rig.ts';

const S = rig.state;
const pairs = ['p_first000', 'p_second00'].map((pairId) => ({ pairId, macId: pairId, relay: TEST_RELAY }));
let pairingStatus = 'idle';
let savedPair = false,
  pendingPair = false;
let commitGate: Promise<void> | null = null;
let commitFailure: Error | null = null;
let joinGate: Promise<void> | null = null;
let pairAttempt: object | null = null;
let pairReadError: Error | null = null;
const sessions = { get: (pair: string) => rig.session(pair), has: (pair: string) => S.sessions.has(pair) };
async function setup() {
  rig.reset();
  pairingStatus = 'idle';
  savedPair = false;
  pendingPair = false;
  commitGate = null;
  commitFailure = null;
  joinGate = null;
  pairAttempt = null;
  pairReadError = null;
  S.pairs = pairs.map((p) => ({ ...p }));
  rig.listing({ p_first000: 'online', p_second00: 'online' });
  S.vaultOver.pairs = async () => {
    if (pairReadError) throw pairReadError;
    return savedPair ? [...pairs, { pairId: 'p_joining0', macId: 'new-mac' }] : pairs;
  };
  S.vaultOver.getPending = async () => (pendingPair ? { owner: 'local', pairId: 'p_joining0' } : null);
  S.vaultOver.claimPending = async () => (pendingPair = true);
  S.relayOver.join = async (pair: string) => {
    S.joined.push(pair);
    if (joinGate) await joinGate;
    return {};
  };
  S.pairingOver = (o: any) => ({
    status: () => pairingStatus,
    cancel: () => {
      pairAttempt = null;
      pairingStatus = 'idle';
    },
    begin: async () => {
      const attempt = {};
      pairAttempt = attempt;
      pairingStatus = 'starting';
      await o.store.claimPending({ owner: 'local', pairId: 'p_joining0' });
      await o.transport.join(TEST_RELAY, 'p_joining0', async () => undefined);
      if (pairAttempt !== attempt) throw new Error('pairing cancelled');
      pairingStatus = 'waiting';
      return { pairId: 'p_joining0', safetyNumber: '123456' };
    },
    finish: async () => {
      pairingStatus = 'committing';
      if (commitGate) await commitGate;
      if (commitFailure) {
        pairingStatus = 'idle';
        throw commitFailure;
      }
      savedPair = true;
      pendingPair = false;
      pairingStatus = 'idle';
      return { pairId: 'p_joining0' };
    },
  });
  const runtime = rig.create();
  await runtime.start();
  return runtime;
}
const tick = () => rig.settle(1);
const reply = {
  pair: 'p_joining0',
  dir: 'm2p',
  ctr: 0,
  nonce: Buffer.alloc(24).toString('base64'),
  box: Buffer.alloc(16).toString('base64'),
};

test('a retired commit failure reconciles and reports a still-owned storage read failure', async () => {
  const runtime = await setup();
  let release!: () => void;
  commitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  commitFailure = new Error('commit failed');
  try {
    await runtime.pair('{}', 'Phone');
    rig.frame(reply);
    await tick();
    rig.event({ ev: 'pair.removed', pair: 'p_joining0' });
    pairReadError = new Error('pair storage unavailable');
    release();
    await tick();
    assert.equal(runtime.snapshot().phase, 'error');
    assert.match(runtime.snapshot().error!, /pair storage unavailable/);
    assert.equal(runtime.snapshot().pairCleanup, true);
  } finally {
    release();
    runtime.disconnect();
  }
});

test('an active commit stays in progress instead of offering cleanup', async () => {
  const runtime = await setup();
  let release!: () => void;
  commitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await runtime.pair('{}', 'Phone');
    rig.frame(reply);
    await tick();
    assert.equal(pairingStatus, 'committing');
    const active = runtime.snapshot() as ReturnType<typeof runtime.snapshot> & { pairingCommit?: boolean };
    assert.equal(active.pairingCommit, true);
    assert.equal(active.pairCleanup, false);
    assert.equal(active.safetyNumber, '123456');
    release();
    await tick();
    assert.equal((runtime.snapshot() as typeof active).pairingCommit, false);
    assert.equal(runtime.snapshot().pendingPair, false);
  } finally {
    release();
    runtime.disconnect();
  }
});

for (const interruption of ['pair.removed', 'mailbox.dropped', 'disconnect']) {
  test(`${interruption} after begin returns replaces confirmation with the cleanup action`, async () => {
    const runtime = await setup();
    try {
      await runtime.pair('{}', 'Phone');
      assert.equal(runtime.snapshot().pendingPair, true);
      assert.equal(runtime.snapshot().pairCleanup, false);
      assert.equal(runtime.snapshot().safetyNumber, '123456');
      if (interruption === 'disconnect') runtime.disconnect();
      else rig.event({ ev: interruption, pair: 'p_joining0' });
      assert.equal(runtime.snapshot().pendingPair, true);
      assert.equal(runtime.snapshot().pairCleanup, true);
      assert.equal(runtime.snapshot().safetyNumber, null);
    } finally {
      runtime.disconnect();
    }
  });
}

test('a lost socket after begin returns keeps the confirmation on screen and dials again', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await setup();
  try {
    await runtime.pair('{}', 'Phone');
    const sockets = S.sockets;
    rig.close();
    await time.advance(1500);
    assert.equal(S.sockets, sockets + 1);
    assert.equal(runtime.snapshot().phase, 'pairing');
    assert.equal(runtime.snapshot().pendingPair, true);
    assert.equal(runtime.snapshot().pairCleanup, false);
    assert.equal(runtime.snapshot().safetyNumber, '123456');
  } finally {
    runtime.disconnect();
  }
});

test('a join the socket dropped under is asked again, and one the hello already lists is not asked at all', async () => {
  for (const failure of ['relay disconnected', 'relay acknowledgement timed out']) {
    const runtime = await setup();
    try {
      let calls = 0;
      S.relayOver.join = async (pair: string) => {
        S.joined.push(pair);
        if (++calls === 1) throw new Error(failure);
        return {};
      };
      await runtime.pair('{}', 'Phone');
      assert.equal(calls, 2);
      assert.equal(runtime.snapshot().safetyNumber, '123456');
    } finally {
      runtime.disconnect();
    }
  }
  const listed = await setup();
  try {
    rig.listing({ p_first000: 'online', p_second00: 'online', p_joining0: 'online' });
    await listed.pair('{}', 'Phone');
    assert.deepEqual(S.joined, []);
    assert.equal(listed.snapshot().safetyNumber, '123456');
  } finally {
    listed.disconnect();
  }
});

test('a join the relay refuses fails the pairing with the relay’s word, for the form to say, and leaves the person nothing to clean up', async () => {
  const runtime = await setup();
  try {
    S.relayOver.join = async () => {
      throw new Error('relay: forbidden');
    };
    await assert.rejects(runtime.pair('{}', 'Phone'), /forbidden/);
    assert.equal(runtime.snapshot().safetyNumber, null);
    assert.equal(runtime.snapshot().pendingPair, false);
    assert.equal(runtime.snapshot().pairCleanup, false);
    assert.equal(runtime.snapshot().phase, 'ready');
  } finally {
    runtime.disconnect();
  }
});

test('snapshot projections preserve the runtime-owned identity and pair list', async () => {
  const runtime = await setup();
  try {
    const copy = runtime.snapshot();
    copy.user!.id = 'forged';
    copy.pairs[0].pairId = 'forged';
    assert.equal(runtime.snapshot().user!.id, 'user');
    assert.equal(runtime.snapshot().pairs[0].pairId, 'p_first000');
  } finally {
    runtime.disconnect();
  }
});

test('retirement after reconciliation cannot install a stale paired channel', async () => {
  const runtime = await setup();
  let queued = false;
  const unsubscribe = runtime.subscribe(() => {
    if (!queued && runtime.snapshot().pairs.some((p) => p.pairId === 'p_joining0')) {
      assert.equal(runtime.snapshot().pairingCommit, true);
      queued = true;
      queueMicrotask(() => queueMicrotask(() => runtime.disconnect()));
    }
  });
  try {
    await runtime.pair('{}', 'Phone');
    rig.frame(reply);
    await tick();
    assert.equal(queued, true);
    assert.equal(runtime.snapshot().phase, 'offline');
    assert.equal(sessions.has('p_joining0'), false);
  } finally {
    unsubscribe();
    runtime.disconnect();
  }
});

for (const replacement of [false, true])
  for (const interruption of ['pair.removed', 'mailbox.dropped', 'disconnect']) {
    test(`${interruption} before join completes exposes cleanup ${replacement ? 'while a replacement remains connected' : 'after retirement'}`, async () => {
      const runtime = await setup();
      let release!: () => void;
      joinGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        const attempt = runtime.pair('{}', 'Phone').then(
          () => null,
          (error) => error,
        );
        await tick();
        assert.equal(pairingStatus, 'starting');
        assert.equal(runtime.snapshot().pendingPair, false);
        if (interruption === 'disconnect') runtime.disconnect();
        else rig.event({ ev: interruption, pair: 'p_joining0' });
        if (replacement) await runtime.connect('p_first000');
        const retired = runtime.snapshot();
        release();
        assert.match((await attempt).message, /cancelled/);
        assert.equal(runtime.snapshot().pendingPair, true);
        assert.equal(runtime.snapshot().pairCleanup, true);
        assert.equal(runtime.snapshot().phase, retired.phase);
        assert.equal(runtime.snapshot().error, retired.error);
        assert.equal(runtime.snapshot().generation, retired.generation);
      } finally {
        release();
        runtime.disconnect();
      }
    });
  }

test('a retired commit finishing cannot disturb a replacement connection', async () => {
  const runtime = await setup();
  let release!: () => void;
  commitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await runtime.pair('{}', 'Phone');
    rig.frame(reply);
    await tick();
    assert.equal(pairingStatus, 'committing');
    rig.event({ ev: 'pair.removed', pair: 'p_joining0' });
    await runtime.connect('p_first000');
    const replacement = runtime.snapshot();
    release();
    await tick();
    assert.equal(runtime.snapshot().phase, 'online');
    assert.equal(runtime.snapshot().selectedPair, 'p_first000');
    assert.equal(runtime.snapshot().generation, replacement.generation);
    assert.equal(runtime.snapshot().error, replacement.error);
    assert.equal(sessions.get('p_first000').closed, false);
  } finally {
    release();
    runtime.disconnect();
  }
});

test('a retired commit whose pair list cannot be read leaves the computer chosen since alone', async () => {
  const runtime = await setup();
  let release!: () => void;
  commitGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  commitFailure = new Error('commit failed');
  try {
    await runtime.pair('{}', 'Phone');
    rig.frame(reply);
    await tick();
    rig.event({ ev: 'pair.removed', pair: 'p_joining0' });
    await runtime.connect('p_first000');
    pairReadError = new Error('pair storage unavailable');
    release();
    await tick();
    assert.equal(runtime.snapshot().phase, 'online');
    assert.equal(runtime.snapshot().error, null);
    assert.equal(sessions.get('p_first000').closed, false);
  } finally {
    release();
    runtime.disconnect();
  }
});

for (const ev of ['pair.removed', 'mailbox.dropped']) {
  test(`${ev} during commit refreshes durable pair state without clearing the interruption`, async () => {
    const runtime = await setup();
    let release!: () => void;
    commitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await runtime.pair('{}', 'Phone');
      rig.frame(reply);
      await tick();
      assert.equal(pairingStatus, 'committing');
      rig.event({ ev, pair: 'p_joining0' });
      const retired = runtime.snapshot();
      assert.equal(retired.phase, 'error');
      assert.equal(retired.pendingPair, true);
      release();
      await tick();
      assert.equal(runtime.snapshot().phase, 'error');
      assert.equal(runtime.snapshot().error, retired.error);
      assert.equal(runtime.snapshot().generation, retired.generation);
      assert.equal(runtime.snapshot().pendingPair, false);
      assert.equal(runtime.snapshot().pairCleanup, false);
      assert.ok(runtime.snapshot().pairs.some((p) => p.pairId === 'p_joining0'));
    } finally {
      release();
      runtime.disconnect();
    }
  });
}

for (const ev of ['pair.removed', 'mailbox.dropped']) {
  test(`${ev} for another computer preserves the selected pair and its pending request`, async () => {
    const runtime = await setup();
    try {
      await runtime.connect('p_first000');
      const selected = sessions.get('p_first000');
      const other = sessions.get('p_second00');
      const generation = runtime.snapshot().generation;
      const answer = runtime.request('recent', {}).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      await tick();
      rig.event({ ev, pair: 'p_second00' });
      assert.equal(runtime.snapshot().phase, 'online');
      assert.equal(runtime.snapshot().selectedPair, 'p_first000');
      assert.equal(runtime.snapshot().generation, generation);
      assert.equal(selected.closed, false);
      assert.equal(other.closed, true);
      selected.options.onMessage({ kind: 'reply', inReplyTo: selected.sent[0].id, ok: true, result: 'still connected' });
      assert.deepEqual(await answer, { value: 'still connected' });
    } finally {
      runtime.disconnect();
    }
  });

  test(`${ev} for the selected computer still interrupts and rejects its pending request`, async () => {
    const runtime = await setup();
    try {
      await runtime.connect('p_first000');
      const answer = runtime.request('recent', {}).then(
        () => null,
        (error) => error,
      );
      rig.event({ ev, pair: 'p_first000' });
      assert.equal(runtime.snapshot().phase, 'error');
      assert.match((await answer).message, /closed/);
    } finally {
      runtime.disconnect();
    }
  });

  test(`${ev} interrupts only the exact joining pair`, async () => {
    const runtime = await setup();
    try {
      await runtime.pair('{}', 'Phone');
      rig.event({ ev, pair: 'p_second00' });
      assert.equal(runtime.snapshot().phase, 'pairing');
      assert.equal(runtime.snapshot().safetyNumber, '123456');
      rig.event({ ev, pair: 'p_joining0' });
      assert.equal(runtime.snapshot().phase, 'error');
    } finally {
      runtime.disconnect();
    }
  });
}
