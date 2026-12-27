// Phone runtime: start-up of the vault and account services, sign-in and sign-out.
import { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import { createPhoneAuth } from '../../shared/remote/phoneAuth.mjs';
import { createPhonePairing } from '../../shared/remote/phonePairing.mjs';
import { perf } from './perfLog';
import * as accountApi from './platform/auth';
import { openVaultStorage } from './platform/vault';
import { openPhoneSocket } from './platform/socket';
import { takeBackLeftover } from './pairLeftover';
import { joinedPeer } from './presence';
import type { MobileRuntime } from './contracts';
import { createDirectHosts } from './remote/directHosts';
import { marked, restoreAccount } from './startSteps';
import type { RuntimeContext } from './runtimeContext';

export function createAccountFlow(ctx: RuntimeContext): Pick<MobileRuntime, 'start' | 'signIn' | 'signOut'> {
  // which sign-in or sign-out is the newest: the link's generation also moves for a connection that fails meanwhile
  let turn = 0;
  return {
    start() {
      if (ctx.started !== null) return ctx.started;
      const owner = ctx.generation;
      ctx.started = (async () => {
        try {
          const storage = await openVaultStorage().then(marked('vault-open'));
          ctx.vault = createPhoneVault({ prim: ctx.prim, ...storage, note: (name, fields) => perf.note(name, fields) });
          ctx.auth = createPhoneAuth({
            // the link's clock: a token's end is a deadline of the connection, and the wall clock can be set back
            now: ctx.now,
            vault: ctx.vault,
            refresh: accountApi.refresh,
            revoke: accountApi.revoke,
            relayToken: accountApi.relayToken,
          });
          ctx.direct = createDirectHosts({
            prim: ctx.prim,
            vault: ctx.vault,
            auth: ctx.auth,
            now: ctx.now,
            relayUrl: ctx.relayUrl,
            request: ctx.runtime.request,
            open: openPhoneSocket,
            deviceName: accountApi.thisPhoneName,
            hostChat: ctx.hostChat,
          });
          void ctx.hostChat?.load().catch(() => undefined);
          ctx.pairing = createPhonePairing({
            prim: ctx.prim,
            store: {
              ...ctx.vault,
              claimPending: (pending: Parameters<typeof ctx.vault.claimPending>[0]) => {
                ctx.pairScope.owner = pending.owner;
                return ctx.vault.claimPending(pending);
              },
            },
            relayUrl: ctx.relayUrl,
            plainRelay: ctx.plainRelay,
            transport: {
              join: async (_url, pair, asking) => {
                const owner = ctx.generation;
                const current = () => owner === ctx.generation;
                ctx.incoming.joining(pair);
                await ctx.prepareChannels(owner);
                ctx.connection.want('pairing', true);
                for (;;) {
                  const { info } = await ctx.connection.up(current);
                  // a socket that dropped under the join may have carried it: the next hello says
                  if (joinedPeer(info, pair)) return;
                  await asking();
                  try {
                    return ctx.connection.joined(pair, await ctx.relay.join(pair));
                  } catch (error) {
                    if (!(error instanceof Error) || !/^relay (disconnected|acknowledgement timed out)$/.test(error.message)) throw error;
                  }
                }
              },
              send: (frame) => ctx.relay.send(frame).then(() => undefined),
            },
          });
          if (owner !== ctx.generation) return;
          const account = await restoreAccount({ auth: ctx.auth, direct: ctx.direct, updatePairs: () => ctx.updatePairs(owner) });
          if (owner !== ctx.generation) return;
          ctx.publish({
            user: account?.user ? { id: account.user.id, name: account.user.name, email: account.user.email } : null,
            phase: account ? 'ready' : 'signedOut',
            error: null,
            resuming: !!account?.user,
          });
          // with no account there is nothing to read back, and what is typed from now on is kept
          if (!account?.user) return ctx.outboxStore.markRestored();
          // a pairing the app was closed in the middle of: beside the connection, and never in its way
          void takeBackLeftover(ctx).catch(() => undefined);
          await ctx.resumeLastPair(owner, () => ctx.outboxStore.restore(account.user.id));
        } catch (error) {
          if (owner === ctx.generation) {
            ctx.started = null;
            ctx.fail(error);
          }
        }
      })();
      return ctx.started;
    },
    async signIn() {
      turn++;
      ctx.disconnect();
      ctx.outboxStore.forget();
      const owner = ctx.generation;
      try {
        if (ctx.started !== null) await ctx.started;
        if (owner !== ctx.generation || !ctx.auth) throw new Error('Sign-in cancelled');
        // a new sign-in starts with no computer chosen
        ctx.rememberPair(null);
        const installId = await ctx.vault.getInstallId();
        if (owner !== ctx.generation) throw new Error('Sign-in cancelled');
        const account = await accountApi.authorize(installId);
        if (owner !== ctx.generation) throw new Error('Sign-in cancelled');
        await ctx.auth.install(account);
        if (owner !== ctx.generation) throw new Error('Sign-in cancelled');
        await ctx.updatePairs();
        if (owner === ctx.generation)
          ctx.publish({ user: { id: account.user.id, name: account.user.name, email: account.user.email }, phase: 'ready', error: null });
      } catch (error) {
        if (owner === ctx.generation) {
          ctx.started = null;
          ctx.fail(error);
        }
        throw error;
      }
    },
    async signOut() {
      ctx.disconnect();
      ctx.outboxStore.forget();
      const owner = ctx.generation;
      const mine = ++turn;
      if (ctx.started !== null) await ctx.started;
      if (owner !== ctx.generation) return;
      if (!ctx.auth) throw new Error('Secure storage unavailable');
      ctx.rememberPair(null);
      await ctx.auth.signOut();
      await ctx.direct?.afterSignOut();
      if (mine !== turn) return;
      // whatever asked for a link while the service was answering has failed for want of a sign-in: that is not an error to show
      ctx.disconnect();
      await ctx.updatePairs();
      if (mine === turn) ctx.publish({ user: null, phase: 'signedOut', error: null });
    },
  };
}
