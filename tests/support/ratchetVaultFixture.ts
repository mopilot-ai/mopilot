// A phone vault over an in-memory row that counts and can fail writes, with one paired computer, for the ratchet tests.
import { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import { toHex } from '../../shared/remote/envelope.mjs';
import { prim } from './phonePairingFixture.ts';

export const PAIR = 'p_12345678';
export const account = { user: { id: 'u' }, deviceId: 'phone_1234', refreshToken: 'r' };

export function storage(o: { withRead?: boolean } = {}) {
  let row: string | null = null,
    key: string | null = null,
    queue = Promise.resolve();
  const counts = { writes: 0, transactions: 0, reads: 0 };
  const fail = { write: false, commit: false };
  const adapter = {
    key: { get: async () => key, set: async (v: string) => void (key = v) },
    ...(o.withRead ? { read: async () => (counts.reads++, row) } : {}),
    transaction: (fn: any) => {
      counts.transactions++;
      const result = queue.then(async () => {
        let next = row;
        const value = await fn({
          read: async () => row,
          write: async (v: string) => {
            if (fail.write) throw new Error('disk full');
            counts.writes++;
            next = v;
          },
        });
        if (fail.commit) throw new Error('commit failed');
        row = next;
        return value;
      });
      queue = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
  return { adapter, counts, fail, raw: () => row, setRaw: (v: string | null) => void (row = v), key: () => key };
}

export async function pairedVault(st = storage(), chain = toHex(prim.randomBytes(32)), extra: object = {}) {
  const vault = createPhoneVault({ prim, ...st.adapter, ...extra });
  await vault.setAccount(account);
  await vault.claimPending({ owner: 'a', pairId: PAIR, relay: 'wss://example.com', phase: 'prepared' });
  await vault.markJoining('a');
  await vault.savePair('a', { pairId: PAIR, macId: 'mac', tx: { ctr: 0, chain }, rx: { ctr: 0, chain } });
  return { st, vault, chain, reopen: () => createPhoneVault({ prim, ...st.adapter, ...extra }) };
}
export const step = (tx: any, to = tx.ctr + 1) => ({ state: { ctr: to, chain: tx.chain }, value: tx.ctr });
