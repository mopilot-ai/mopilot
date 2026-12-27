// Phone runtime: scanning a code to pair, its expiry timer, and giving a pairing up, which leads back to the computer the phone had.
import type { MobileRuntime } from './contracts';
import { ConnectionCancelled } from './linkErrors';
import { takeBackLeftover } from './pairLeftover';
import type { RuntimeContext } from './runtimeContext';

/** How long a pairing waits for the person at the computer. */
const WAIT_MS = 5 * 60 * 1000;
/** What a deadline gets that the phone slept through: the computer's answer may be waiting at the relay, and a fresh connection needs this long to bring it. */
const LATE_MS = 20 * 1000;

export function createPairingFlow(ctx: RuntimeContext): Pick<MobileRuntime, 'pair' | 'cancelPairing'> {
  return {
    async pair(qr, name) {
      if (ctx.pairScope.cleanup !== null) throw new Error('Pair cleanup is in progress');
      ctx.disconnect();
      ctx.pairScope.owner = null;
      const owner = ctx.generation;
      let attempt: Promise<{ pairId: string; safetyNumber: string }> | null = null;
      try {
        // the vault holds one pairing at a time, so one that is being taken back, or still has to be, goes first
        if (ctx.pairScope.taking !== null) await ctx.pairScope.taking.catch(() => undefined);
        if (ctx.pairScope.leftover) await takeBackLeftover(ctx);
        if (owner !== ctx.generation) throw new ConnectionCancelled();
        ctx.publish({ phase: 'pairing', error: null });
        attempt = ctx.pairing.begin(qr, name);
        ctx.pairScope.task = attempt;
        const result = await attempt;
        if (ctx.pairScope.task === attempt) ctx.pairScope.task = null;
        await ctx.updatePairs(owner);
        if (owner === ctx.generation && ctx.pairing.status() !== 'idle') {
          ctx.publish({ safetyNumber: result.safetyNumber });
          const wait = (ms: number) => {
            ctx.pairScope.timer = setTimeout(expire, ms);
          };
          let end = ctx.now() + WAIT_MS;
          const expire = () => {
            if (owner !== ctx.generation) return;
            if (ctx.pairing.status() === 'committing') return wait(1000);
            // locked in a pocket while its person went to the computer: no timer ran, and all of them are due the moment it is back
            if (ctx.now() - end > 1000) {
              end = ctx.now() + LATE_MS;
              return wait(LATE_MS);
            }
            ctx.disconnect();
            const retired = ctx.generation;
            void ctx.updatePairs(retired).then(
              () => {
                if (retired === ctx.generation) ctx.fail(new Error('Pairing timed out. Scan a new code.'));
              },
              (error) => {
                if (retired === ctx.generation) ctx.fail(error);
              },
            );
          };
          wait(WAIT_MS);
        }
      } catch (error) {
        if (ctx.pairScope.task === attempt) ctx.pairScope.task = null;
        const mine = owner === ctx.generation;
        if (mine) {
          // nobody waits for the relay any more; without this a socket nobody uses stays open
          ctx.connection.want('pairing', false);
          // the form says why it failed: what it left in the vault is not another thing for the person to deal with
          ctx.pairScope.owner = null;
        }
        await ctx.incoming.failed(owner, error);
        // the computer may have heard of it all the same, and would go on asking its person
        if (mine) void takeBackLeftover(ctx).catch(() => undefined);
        throw error;
      }
    },
    async cancelPairing() {
      if (ctx.pairScope.cleanup !== null) return ctx.pairScope.cleanup;
      ctx.pairing.cancel();
      ctx.disconnect();
      const owner = ctx.generation;
      const attempt = ctx.pairScope.task;
      const task = (async () => {
        // the attempt may still be writing down what it claimed
        await attempt?.catch(() => undefined);
        // the person is done with it, whatever the relay can be told now
        ctx.pairScope.owner = null;
        try {
          await ctx.updatePairs();
        } catch (error) {
          if (owner === ctx.generation) ctx.fail(error);
          throw error;
        }
        // something newer has the connection (a sign-out)
        if (owner !== ctx.generation) return;
        void ctx.backToLast(owner);
        void takeBackLeftover(ctx).catch(() => undefined);
      })();
      ctx.pairScope.cleanup = task;
      try {
        await task;
      } finally {
        if (ctx.pairScope.cleanup === task) ctx.pairScope.cleanup = null;
      }
    },
  };
}
