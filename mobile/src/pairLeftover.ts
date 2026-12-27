// A pairing nobody is making any more (given up, or cut off when the app was closed) is still in the vault and at the relay, and can never finish: its keys lived in the attempt. The phone takes it back by itself, and no screen waits for it or speaks of it.
import { sameRelay } from '../../shared/remote/relayAddress.mjs';
import type { RuntimeContext } from './runtimeContext';

/** The relay's answers to a join that say this phone is not in the pair: there is nothing of it to take away there. */
const NOT_IN_IT = /^relay: (unknown_pair|expired|taken|forbidden|pair_limit)$/;
const GONE = /^relay: unknown_pair$/;
const except = (known: RegExp) => (error: unknown) => {
  if (!(error instanceof Error) || !known.test(error.message)) throw error;
};

async function takeBack(ctx: RuntimeContext) {
  const { leftover } = ctx.pairScope;
  if (!leftover) return;
  const owner = ctx.generation;
  if (leftover.phase === 'prepared') {
    // the relay was never asked, so there is nobody to tell, and the code is still good
    await ctx.vault.clearPrepared(leftover.owner);
    ctx.pairScope.leftover = null;
    return;
  }
  const claim = await ctx.vault.claimCleanup(leftover.owner, leftover.pairId);
  // one that never got to the relay, or was made with another relay (a test build whose host moved), is in the vault alone
  const known = claim && claim.cleanupFrom !== 'prepared' && sameRelay(claim.relay, ctx.relayUrl);
  if (known) {
    // the sign-in it belongs to may have ended while the vault was writing: this throws then
    await ctx.prepareChannels(owner);
    await ctx.connection.withLink('cleanup', async () => {
      // whether the first join arrived is not known; asked again it is certain, and only a phone of the pair may remove it
      const joined = await ctx.relay.join(claim.pairId).then(() => true, except(NOT_IN_IT));
      if (joined) await ctx.relay.remove(claim.pairId).catch(except(GONE));
    });
  }
  if (claim) await ctx.vault.finishCleanup(claim.cleanupClaim);
  ctx.pairScope.leftover = null;
}

/** Tells the relay (and so the computer) that the pairing is off, then drops it from the vault. One at a time; a relay that cannot be asked now is asked the next time the phone is on it. */
export function takeBackLeftover(ctx: RuntimeContext): Promise<void> {
  ctx.pairScope.taking ??= takeBack(ctx).finally(() => {
    ctx.pairScope.taking = null;
  });
  return ctx.pairScope.taking;
}
