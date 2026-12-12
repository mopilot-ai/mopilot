// The two transient flags of the chats list, a read in flight and a page in flight, held outside the app root: each flips twice per read, and as root state each flip drew the root, the open chat and every row. Only the home's "Load more" button and the open-chat list watcher subscribe.
import { useSyncExternalStore } from 'react';

export type ListStatus = { reading: boolean; loading: boolean };
export type ListStatusStore = {
  get: () => ListStatus;
  set: (patch: Partial<ListStatus>) => void;
  subscribe: (listener: () => void) => () => void;
};

/** A store that tells its listeners only when a flag really changed. */
export function createListStatus(): ListStatusStore {
  let value: ListStatus = { reading: false, loading: false };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(patch) {
      const next = { ...value, ...patch };
      if (next.reading === value.reading && next.loading === value.loading) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** One flag, for the screen that shows it: it is drawn again only when that flag changes. */
export function useListFlag(store: ListStatusStore, flag: keyof ListStatus): boolean {
  const read = () => store.get()[flag];
  return useSyncExternalStore(store.subscribe, read, read);
}
