// Phone runtime: the inbox drain that opens received frames, finishes a pairing reply and saves the receive counters in batches.
import { frameSize } from './inboxGuard';
import { isSealedReply } from './relayRouting';
import type { RuntimeContext } from './runtimeContext';

/** Frames opened between two saves of the receive counters (and so between two acknowledgements) while a backlog drains. */
const FLUSH_EVERY = 128;

export function createDrain(ctx: RuntimeContext) {
  async function drain() {
    if (ctx.processing || !ctx.routing) return;
    const processOwner = {};
    ctx.processing = processOwner;
    const drainOwner = ctx.generation;
    let justPaired: string | null = null;
    let unsaved = 0;
    try {
      do {
        // frames that came while the counters were being saved are taken in the next round: this drain still owns the queue
        unsaved = 0;
        while (drainOwner === ctx.generation && ctx.inbox.length && ctx.routing) {
          const { frame, owner } = ctx.inbox.shift()!;
          ctx.guard.taken(frameSize(frame));
          if (frame.ctr === 0) {
            if (ctx.pairing.status() === 'idle') continue;
            if (!isSealedReply(frame)) continue;
            let paired;
            try {
              paired = await ctx.pairing.finish(frame);
            } catch (error) {
              if (
                error instanceof SyntaxError ||
                (error instanceof Error && ['invalid pairing reply', 'invalid pairing data', 'no pending pairing'].includes(error.message))
              )
                continue;
              if (owner !== ctx.generation) {
                await ctx.incoming.failed(owner, error);
                continue;
              }
              throw error;
            }
            await ctx.incoming.committed(owner);
            if (owner !== ctx.generation) continue;
            ctx.incoming.reset();
            if (ctx.pairScope.timer) clearTimeout(ctx.pairScope.timer);
            ctx.pairScope.timer = null;
            ctx.addChannel(paired.pairId, owner);
            ctx.publish({ phase: 'ready', safetyNumber: null, error: null });
            justPaired = paired.pairId;
          } else {
            await ctx.incoming.receive(frame);
            if (frame.pair === ctx.state.selectedPair) ctx.requests.heard();
            // the counters of the frames opened so far are saved, and only then acknowledged, once per batch
            if (++unsaved % FLUSH_EVERY === 0) await ctx.incoming.flush();
          }
        }
        if (unsaved % FLUSH_EVERY) await ctx.incoming.flush();
      } while (drainOwner === ctx.generation && ctx.inbox.length && ctx.routing);
    } catch (error) {
      if (drainOwner === ctx.generation) {
        ctx.disconnect();
        ctx.fail(error);
      }
    } finally {
      if (ctx.processing === processOwner) ctx.processing = null;
    }
    if (drainOwner !== ctx.generation) return;
    // frames past the queue's bound were left to the relay: they come again on a fresh socket, unseen
    if (ctx.guard.tripped() && !ctx.inbox.length) ctx.connection.refill();
    // just paired in order to use it
    if (justPaired)
      void ctx.connection
        .select(justPaired)
        .catch(() => undefined)
        .then(() => {
          if (drainOwner === ctx.generation) ctx.connection.want('pairing', false);
        });
  }
  return drain;
}
