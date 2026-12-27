// The usage history in this window: the readings main keeps for each saved login's plan windows (electron/identity/usageHistory.cjs), read over IPC when a chart first asks and kept in step with what main tells. Nothing is taken or stored here; the chart that draws it is components/accounts/UsageHistory.tsx.
import { useEffect, useSyncExternalStore } from 'react';
import type { History } from '../../../shared/usageHistory.mjs';
import { noteIgnored } from '../../lib/ignored';
import { native } from '../../lib/native';

let current: History = {};
let loading: Promise<void> | null = null;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

export const getUsageHistory = (): History => current;

function put(next: History) {
  current = next;
  for (const l of listeners) l();
}

/** Reads the history from main once, and follows what main tells; a read that fails is tried again by the next chart that asks. */
export function loadUsageHistory(): Promise<void> {
  if (!loading) {
    stop ??= native.accountMeta.onHistoryChanged(put);
    loading = native.accountMeta.history().then(
      (history) => put(history),
      (error: unknown) => {
        loading = null;
        noteIgnored('read the usage history', error);
      },
    );
  }
  return loading;
}

/** The history, loaded on first use. */
export function useUsageHistory(): History {
  useEffect(() => void loadUsageHistory(), []);
  return useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), getUsageHistory, getUsageHistory);
}

/** Test seam: back to nothing read. */
export function resetUsageHistory() {
  current = {};
  loading = null;
  stop?.();
  stop = null;
  listeners.clear();
}
