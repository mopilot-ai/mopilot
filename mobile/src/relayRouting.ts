// Scope account-wide relay events and receive failures to the exact selected or joining phone pair.
import { decodeFrame, EnvelopeError } from '../../shared/remote/envelope.mjs';
import { failureOutcome } from './pairingLog';
import { isTransient } from './linkErrors';

type Channel = { receive(frame: { pair: string }): Promise<void>; flush?(): Promise<void>; close(): void };
/** What a request says when the link, not the computer, failed. */
const LOST = /^(Connection closed|Connect to a computer first|relay )/i;

const settled = (error: unknown) =>
  failureOutcome(error) === 'badCode' ||
  failureOutcome(error) === 'otherAccount' ||
  isTransient(error) ||
  (error instanceof Error && error.message.startsWith('relay: '));

export function createRelayRouting(o: {
  channels: Map<string, Channel>;
  selectedPair(): string | null;
  /** The chosen computer cannot be used any more until a person does something about it. */
  broken(error: string): void;
  generation(): number;
  refreshPairs(owner: number): Promise<void>;
  reconciliationError(error: unknown): void;
  /** A pairing failed in a way that says nothing about the sign-in (a bad code, another account, no network, any refusal of the relay): the form says why, and the app carries on. */
  pairingSettled(owner: number): void;
  /** The relay says this committed pair is gone (the computer removed this phone, or its device was revoked): forget it here too. */
  removed?(pair: string): void;
  /** The relay reports a computer's presence (any pair this phone has, not only the selected one). */
  presence?(pair: string, state: unknown, at: unknown): void;
  /** One cheap request to the selected computer, to learn whether it still answers (a `pair.resync` notice can be stale). */
  probe?(): Promise<unknown>;
  /** Whether the relay reaches that computer now: silence from one it does not reach says nothing of its keys. */
  there?(pair: string): boolean;
  /** How long the probe may take before the computer is taken to be not answering. */
  probeMs?: number;
}) {
  let joiningPair: string | null = null;
  let joiningOwner = 0;
  let retiredCommit: { owner: number; generation: number } | null = null;
  const reportCurrent = (owner: number, error: unknown) => {
    if (owner === o.generation()) o.reconciliationError(error);
  };
  const committed = async (owner: number) => {
    const current = o.generation();
    try {
      await o.refreshPairs(current);
    } catch (error) {
      if (owner === o.generation()) throw error;
      // once a computer is chosen since, a pairing that is over has no say about what is on screen
      const waiting = current === o.generation() && o.selectedPair() === null;
      if (retiredCommit?.owner === owner && retiredCommit.generation === current && waiting) o.reconciliationError(error);
      return false;
    }
    return owner === o.generation();
  };
  return {
    joining(pair: string) {
      joiningPair = pair;
      joiningOwner = o.generation();
    },
    reset() {
      if (joiningPair && joiningOwner !== o.generation()) retiredCommit = { owner: joiningOwner, generation: o.generation() };
      joiningPair = null;
    },
    committed,
    async failed(owner: number, error: unknown) {
      try {
        if (await committed(owner)) settled(error) ? o.pairingSettled(owner) : reportCurrent(owner, error);
      } catch (readError) {
        reportCurrent(owner, readError);
        throw readError;
      }
    },
    event(value: unknown) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const event = value as { ev?: unknown; pair?: unknown; state?: unknown };
      const pair = event.pair;
      if (typeof pair !== 'string' || !pair) return;
      if (event.ev === 'pair.removed' || event.ev === 'mailbox.dropped') {
        const channel = o.channels.get(pair);
        channel?.close();
        o.channels.delete(pair);
        // read before interrupting, which retires the joining pair
        const making = pair === joiningPair;
        // the computer taking away a pair still being made is its refusal, not a dropped connection
        const why = making && event.ev === 'pair.removed' ? 'pairing rejected' : 'Connection interrupted; pair again if necessary';
        if (pair === o.selectedPair() || making) o.broken(why);
        // a pair still being made is cleaned up by the pairing flow, not forgotten here
        if (event.ev === 'pair.removed' && !making) o.removed?.(pair);
      } else if (event.ev === 'machine.presence') o.presence?.(pair, event.state, (event as { at?: unknown }).at);
    },
    /**
     * The computer's sealed `pair.resync` notice: it closed its session with this phone. A notice can be old (the computer restarted since),
     * so a request decides. An answer, even an error, means nothing is wrong; a link or a computer that went away meanwhile comes back by
     * itself; two requests left without any answer by a computer that is there mean it is not accepting this phone's messages.
     */
    async resync(pair: string) {
      if (pair !== o.selectedPair() || !o.probe) return;
      const owner = o.generation();
      const current = () => owner === o.generation() && pair === o.selectedPair();
      let outcome: 'answered' | 'lost' | 'silent' = 'silent';
      for (let attempt = 0; attempt < 2 && outcome === 'silent' && current(); attempt++) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        outcome = await Promise.race([
          o.probe().then(
            () => 'answered' as const,
            (error) => (LOST.test(error instanceof Error ? error.message : '') ? ('lost' as const) : ('answered' as const)),
          ),
          new Promise<'silent'>((resolve) => {
            timer = setTimeout(() => resolve('silent'), o.probeMs ?? 8000);
          }),
        ]);
        clearTimeout(timer);
      }
      if (outcome !== 'silent' || !current() || o.there?.(pair) === false) return;
      o.broken(
        'Your computer stopped accepting messages from this phone. Restart MoPilot on the computer. If that does not help, remove the computer here and pair it again.',
      );
    },
    /** Saves the counters of the frames received so far and acknowledges them, on every channel; a failure ends the selected pair's connection and drops any other channel. */
    async flush() {
      for (const [pair, channel] of [...o.channels]) {
        try {
          await channel.flush?.();
        } catch (error) {
          if (o.channels.get(pair) !== channel) continue;
          if (pair === o.selectedPair()) throw error;
          channel.close();
          o.channels.delete(pair);
        }
      }
    },
    async receive(frame: { pair: string }) {
      const channel = o.channels.get(frame.pair);
      if (!channel) return;
      try {
        await channel.receive(frame);
      } catch (error) {
        if (o.channels.get(frame.pair) !== channel) return;
        if (frame.pair === o.selectedPair()) throw error;
        channel.close();
        o.channels.delete(frame.pair);
      }
    },
  };
}

/** Whether a counter-zero frame has the shape of a pairing reply; a frame that isn't one is skipped, anything else that goes wrong is raised. */
export function isSealedReply(frame: Parameters<typeof decodeFrame>[0]) {
  try {
    const decoded = decodeFrame(frame);
    return decoded.nonce.length === 24 && decoded.box.length >= 16;
  } catch (error) {
    if (error instanceof EnvelopeError) return false;
    throw error;
  }
}
