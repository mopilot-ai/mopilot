// The store of the user's notes on saved logins: read from main once, kept in step with each change, and read by every account surface through the account list (harness/accountMeta.ts lays it on).
import { useEffect, useSyncExternalStore } from 'react';
import { native } from '../../lib/native';
import { noteIgnored } from '../../lib/ignored';
import type { HarnessId } from '../../harness/types';
import type { AccountMetaList } from '../../harness/accountMeta';

let current: AccountMetaList = {};
let loading: Promise<void> | null = null;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

export const getAccountMeta = () => current;

function put(next: AccountMetaList) {
  current = next;
  for (const l of listeners) l();
}

/** Reads the notes from main once, and follows every change main tells (another window's rename, a removed login); a read that fails is tried again by the next surface that asks. */
export function loadAccountMeta(): Promise<void> {
  if (!loading) {
    // told before the read answers: whichever is newer stands (main sends the whole list each time)
    stop ??= native.accountMeta.onChanged(put);
    loading = native.accountMeta.list().then(
      (list) => put(list),
      (error: unknown) => {
        loading = null;
        noteIgnored('read the names and pauses of saved logins', error);
      },
    );
  }
  return loading;
}

/** The notes, loaded on first use; the list changes only when a note does. */
export function useAccountMeta(): AccountMetaList {
  useEffect(() => void loadAccountMeta(), []);
  return useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), getAccountMeta, getAccountMeta);
}

/** Names a login (an empty name clears it) or pauses it. Rejects when main could not save it; the notes stay as they were. */
export async function setAccountMeta(harness: HarnessId, id: string, patch: { name?: string | null; paused?: boolean }) {
  put(await native.accountMeta.set(harness, id, patch));
}

/** Test seam: back to nothing read. */
export function resetAccountMeta() {
  current = {};
  loading = null;
  stop?.();
  stop = null;
  listeners.clear();
}
