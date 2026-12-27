// A phone's sealed state that outlives the app: each call opens it as a new run of the app would.
import { createPhoneVault } from '../../../shared/remote/phoneVault.mjs';
import { prim } from '../phonePairingFixture.ts';

/** One stored vault row that a new run of the app opens again. */
export function stored() {
  let row: string | null = null;
  let key: string | null = null;
  let queue = Promise.resolve();
  const storage = {
    key: { get: async () => key, set: async (v: string) => void (key = v) },
    transaction: async (fn: any) => {
      const result = queue.then(async () => {
        let next = row;
        const value = await fn({ read: async () => row, write: async (v: string) => void (next = v) });
        row = next;
        return value;
      });
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  return () => createPhoneVault({ prim, ...storage });
}
