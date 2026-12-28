// Phone runtime: the encrypted channel of each paired computer, kept for as long as the sign-in and its pairs, whatever happens to the socket under it.
import { catchUpHandler } from './inboxCatchUp';
import { createPhoneSession } from '../../shared/remote/phoneSession.mjs';
import { sameRelay } from '../../shared/remote/relayAddress.mjs';
import { ConnectionCancelled } from './linkErrors';
import type { RuntimeContext } from './runtimeContext';

export function createChannels(ctx: RuntimeContext) {
  function addChannel(pairId: string, owner: number) {
    const chosen = () => owner === ctx.generation && ctx.state.selectedPair === pairId;
    const channel = createPhoneSession({
      prim: ctx.prim,
      vault: ctx.vault,
      pairId,
      send: (frame, opts) => ctx.relay.send(frame, opts).then(() => undefined),
      room: ctx.relay.room,
      acker: ctx.relay.acker,
      batchAcks: true,
      // the frames inside the gap are gone, so what is shown is read again
      onCatchUp: catchUpHandler(chosen, ctx.publish, ctx.connection.relink),
      onHole: () => chosen() && ctx.connection.missed(true),
      onMalformed: ({ inReplyTo }) => {
        if (owner === ctx.generation) ctx.requests.unreadable(inReplyTo, pairId);
      },
      onMessage: (message) => {
        // the answer to what was asked of it counts whichever computer is on screen; what it tells by itself, only while it is the one
        if (message.kind === 'reply' && owner === ctx.generation) ctx.requests.answered(message, pairId);
        else if (message.kind === 'event' && chosen()) {
          if (message.ev === 'pair.resync') void ctx.incoming.resync(pairId);
          else if (message.ev === 'live.missed') ctx.connection.missed();
          for (const fn of ctx.events) fn(message);
        }
      },
    });
    ctx.channels.set(pairId, channel);
    return channel;
  }
  /** Every paired computer on this relay has its channel before the first frame is read; one that is open stays as it is. */
  async function prepareChannels(owner: number) {
    const pairs = await ctx.vault.pairs();
    if (owner !== ctx.generation) throw new ConnectionCancelled();
    for (const pair of pairs) {
      if (!ctx.channels.has(pair.pairId) && sameRelay(pair.relay, ctx.relayUrl)) ctx.addChannel(pair.pairId, owner);
    }
    ctx.routing = true;
    void ctx.drain();
  }
  return { addChannel, prepareChannels };
}
