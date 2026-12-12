// Encrypted phone channel: one message at a time through the in-memory ratchets, which are durable before a frame is sent or acknowledged.
import { PHONE_CATCH_UP_SKIP, RemoteCryptoError, createCrypto, createWalker } from './crypto.mjs';
import { EnvelopeError, checkMessage, decodeFrame, decodeMessage, fromHex, toHex, toWire, utf8 } from './envelope.mjs';

/** Hash steps walked between two breaks that let the app draw. Measured on an iPhone (Dev build) a step costs about 230 µs, so 128 steps block JS for about 30 ms and a long catch-up keeps the screen live. */
export const CHUNK_STEPS = 128;
/** The spacing of the walker's cached chain points (apart from the break, so a short break does not make a dense cache): about 0.24 s of hashing between two points. */
export const CHECKPOINT_STRIDE = 1024;
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

/** @param {{ prim: import('./crypto.mjs').Primitives, vault: any, pairId: string, send: (frame: object) => Promise<void>, onMessage: (message: any) => void, onMalformed?: (info: { inReplyTo: string | null }) => void, catchUpSkip?: number, onCatchUp?: (phase: 'start' | 'done' | 'failed') => void, pause?: () => Promise<void>, acker?: { enabled(): boolean, settle(frame: any, outcome: 'accepted' | 'duplicate' | 'dropped' | 'retry'): boolean }, batchAcks?: boolean }} o */
export function createPhoneSession(o) {
  const crypto = createCrypto(o.prim);
  let active = true;
  let queue = Promise.resolve();
  /** Frames whose outcome is known and whose acknowledgement waits for their counters to be durable. */
  /** @type {Array<[any, 'accepted' | 'duplicate' | 'dropped']>} */
  let held = [];
  /** The epochs of the vault's ratchets in which the held outcomes (and the frames opened since the last flush) were decided. */
  let seen = new Set();
  /** The chain points walked from the saved counter, kept so forged far frames only make later real ones cheaper (the work for one saved counter is bounded, not timed). */
  const walker = createWalker(crypto.advance, { stride: CHECKPOINT_STRIDE, chunk: CHUNK_STEPS, cap: o.catchUpSkip ?? PHONE_CATCH_UP_SKIP });
  const run = (/** @type {() => Promise<any>} */ fn) => {
    const next = queue.then(() => {
      if (!active) throw new Error('session closed');
      return fn();
    });
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  return {
    /** The counters of the chain points the walker holds (none at or below the saved counter after a frame opened); read-only, for tests. */
    walkedPoints: () => walker.points(),
    close() {
      active = false;
    },
    send(message) {
      // The ratchet save and the hand-off to the relay are in order, one message at a time. The relay's acknowledgement is not: the next message
      // (and a reply being read) does not wait a round trip for it, which is what made every request cost one. The caller's promise settles
      // with the acknowledgement, or with the refusal.
      return new Promise((resolve, reject) => {
        run(async () => {
          // the counter is already durable (a block is reserved ahead), so a crash skips counters and never reuses one
          const frame = await o.vault.sealTx(o.pairId, (tx) => {
            const sender = crypto.createSender({ pair: o.pairId, dir: 'p2m', ctr: tx.ctr, chain: fromHex(tx.chain) });
            const wire = toWire(sender.seal(utf8(JSON.stringify(checkMessage(message)))));
            const next = sender.state();
            return { state: { ctr: next.ctr, chain: toHex(next.chain) }, value: wire };
          });
          if (!active) throw new Error('session closed');
          Promise.resolve(o.send(frame)).then(resolve, reject);
        }).catch(reject);
      });
    },
    /** Saves the counters of the frames opened so far and then acknowledges them: the end of a batch of `receive`s when `batchAcks` is on. */
    flush,
    receive(wire) {
      return run(async () => {
        let message;
        try {
          message = await open(wire).catch((error) => {
            // the Mac is far ahead of what was saved here (frames went by while this app was away): the chain still reaches it, so the walk is
            // made at a cost the phone bounds (work per saved counter, not time), and the frame must open under the pair's own chain, so nothing is trusted that was not before
            if (!(error instanceof RemoteCryptoError) || error.code !== 'gap') throw error;
            return catchUp(wire);
          });
        } catch (error) {
          if (await settleFailure(wire, error)) return;
          throw error;
        }
        // the chain points walked from the old saved counter derive keys at or below the new one: none is kept once a frame opened and was saved
        walker.reset();
        if (message.malformed) {
          // The connection, the pairing and the sign-in stay: the message is dropped and noted, and a reply it answered fails only that request.
          hold(wire, 'dropped');
          await settled();
          if (active) o.onMalformed?.({ inReplyTo: message.inReplyTo });
          return;
        }
        // Batched, the message is shown at once and only the acknowledgement waits for the save: a crash before it redelivers the frame, which opens again from the saved counter.
        hold(wire, 'accepted');
        await settled();
        if (active) o.onMessage(message);
      });
    },
  };

  function hold(/** @type {any} */ wire, /** @type {'accepted' | 'duplicate' | 'dropped'} */ outcome) {
    if (!o.acker) return;
    held.push([wire, outcome]);
    seen.add(o.vault.epoch());
  }
  /** Not batched: save and acknowledge before the next step. */
  function settled() {
    return o.batchAcks ? undefined : flush();
  }
  async function flush() {
    const batch = held,
      epochs = seen;
    held = [];
    seen = new Set();
    await o.vault.flushRx();
    // the ratchets were replaced after these were decided (another writer, or a failed write): what they advanced is not saved, so none is acknowledged and the relay sends them again
    if ([...epochs].some((epoch) => epoch !== o.vault.epoch())) throw new Error('phone ratchet changed elsewhere');
    for (const [wire, outcome] of batch) o.acker?.settle(wire, outcome);
  }

  /**
   * The walk to a frame far past the saved counter, in chunks that let the app draw, and only then the frame: it is saved only if its tag opens
   * under the chain that was walked (`open` checks the saved counter is still the one the walk began from), so a forged counter walks, fails
   * and changes nothing. A frame beyond the bound is not walked for at all.
   */
  async function catchUp(/** @type {any} */ wire) {
    const frame = decodeFrame(wire);
    const saved = await o.vault.rxState(o.pairId);
    if (frame.ctr - saved.ctr > (o.catchUpSkip ?? PHONE_CATCH_UP_SKIP))
      throw new RemoteCryptoError('lost', 'this computer is too far ahead to catch up');
    // a frame at or behind the saved counter is no gap: never walked for (re-read above, so a save made since the gap was seen counts)
    if (frame.ctr <= saved.ctr) throw new RemoteCryptoError('rewind', 'the counter went back');
    o.onCatchUp?.('start');
    let done = false;
    try {
      const chain = await walker.walkTo({ ctr: saved.ctr, chain: fromHex(saved.chain) }, frame.ctr - 1, {
        yieldFn: o.pause ?? pause,
        alive: () => active,
      });
      if (!chain) throw new Error('session closed');
      const message = await open(wire, { from: saved.ctr, ctr: frame.ctr - 1, chain });
      done = true;
      return message;
    } finally {
      o.onCatchUp?.(done ? 'done' : 'failed');
    }
  }

  /** The frame read and saved in one durable step, from the saved counter (or from a walked one, `start`, when the saved one is still where the walk began). */
  async function open(
    /** @type {any} */ wire,
    /** @type {{ from: number, ctr: number, chain: Uint8Array } | undefined} */ start = undefined,
  ) {
    const rx = await o.vault.rxState(o.pairId);
    if (start && rx.ctr !== start.from) throw new RemoteCryptoError('state', 'the saved counter moved during the catch-up');
    const receiver = crypto.createReceiver({
      pair: o.pairId,
      dir: 'm2p',
      ctr: start ? start.ctr : rx.ctr,
      chain: start ? start.chain : fromHex(rx.chain),
    });
    const plain = receiver.open(decodeFrame(wire));
    // An authentic frame whose payload is not a protocol message still advances the ratchet: it was opened, so it can never come again.
    let parsed;
    try {
      parsed = decodeMessage(plain);
    } catch {
      // decodeMessage throws only EnvelopeError
      parsed = { malformed: true, inReplyTo: replyTarget(plain) };
    }
    const next = receiver.state();
    // in memory, with no await since the counter was read; durable at the next flush
    seen.add(o.vault.commitRx(o.pairId, rx.ctr, { ctr: next.ctr, chain: toHex(next.chain) }));
    return parsed;
  }

  /**
   * With a relay that keeps frames until acked: a frame behind the ratchet is a redelivery (a lost ack), so it is acked and ignored; a frame that can
   * never be opened is acked (so it is not redelivered forever) and still fails the receive; a failed save is not acked, so it comes again.
   * @returns {Promise<boolean>} whether the failure is a harmless duplicate
   */
  async function settleFailure(/** @type {any} */ wire, /** @type {unknown} */ error) {
    if (!o.acker?.enabled()) return false;
    const code = error instanceof RemoteCryptoError ? error.code : null;
    const duplicate = code === 'replay' || code === 'rewind';
    // a duplicate is acknowledged only once the counter that makes it one is durable (it may have been opened since the last save)
    if (duplicate) hold(wire, 'duplicate');
    else if (code || error instanceof EnvelopeError) hold(wire, 'dropped');
    else return false;
    await settled();
    return duplicate;
  }
}

/** The request a sealed payload claims to answer, when it is JSON that says so; a malformed reply fails that request instead of leaving it to time out. */
function replyTarget(/** @type {Uint8Array} */ plain) {
  try {
    const x = JSON.parse(new TextDecoder().decode(plain));
    return x && typeof x.inReplyTo === 'string' && x.inReplyTo ? x.inReplyTo : null;
  } catch {
    return null;
  }
}
