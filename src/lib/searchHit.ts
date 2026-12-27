// Counts presses of a Settings search hit: pressing the same one again leaves the route equal, so pages watch this too.
import { useSyncExternalStore } from 'react';

let presses = 0;
const listeners = new Set<() => void>();

/** A search hit was pressed. */
export function searchHit(): void {
  presses++;
  for (const run of listeners) run();
}

const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => void listeners.delete(run);
};

/** The presses so far: a dependency for what a hit opens. */
export const useSearchHits = () => useSyncExternalStore(subscribe, () => presses);
