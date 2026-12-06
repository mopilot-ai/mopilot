// What a push needs to open the lease stamp sealed in it: the signed-in account and the stamp key of every Host enrollment on this phone (derived from each enrollment's pair root, which stays in the encrypted vault and is never kept anywhere else).
import { fromBase64 } from '../../../shared/remote/envelope.mjs';
import { createPhoneVault } from '../../../shared/remote/phoneVault.mjs';
import { createStampSeal } from '../../../shared/remote/stampSeal.mjs';
import type { StampContext } from '../momoPhone/pushStamps';
import type { DirectMomoPush } from '../push/route';
import { phonePrimitives } from './crypto';
import { openVaultStorage } from './vault';

/** null when nobody is signed in or no Host is enrolled: there is nothing to open a stamp with. */
export async function momoStampContext(): Promise<
  (StampContext & { locate: (sealed: string, ref: string) => DirectMomoPush | null }) | null
> {
  const prim = phonePrimitives();
  const vault = createPhoneVault({ prim, ...(await openVaultStorage()) });
  const user = (await vault.getAccount())?.user?.id;
  const hosts = Object.values((await vault.getHosts()) as Record<string, { root?: unknown; pairId?: string; hostKey?: string }>);
  const seal = createStampSeal(prim);
  const enrollments = hosts.flatMap((h) => (typeof h.root === 'string' ? [{ ...h, key: seal.stampKey(fromBase64(h.root)) }] : []));
  if (typeof user !== 'string' || !enrollments.length) return null;
  const keys = enrollments.map((h) => h.key);
  return {
    user,
    open: (sealed, ref) => seal.open({ sealed, ref, keys }),
    locate(sealed, ref) {
      for (const h of enrollments) {
        if (!h.pairId) continue;
        const stamp = seal.open({ sealed, ref, keys: [h.key] });
        if (stamp && stamp.homeId === h.hostKey) return { pairId: h.pairId, homeId: stamp.homeId };
      }
      return null;
    },
  };
}
