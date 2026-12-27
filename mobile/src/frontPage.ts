// Whether another page of the stack stands over the home: the home stays mounted under them all, so what was open on it has to hear that the person has left it.
import { useEffect, useSyncExternalStore } from 'react';

let covered = false;
const listeners = new Set<() => void>();

/** The stack says whether a page stands over the home. */
export function useCovering(on: boolean): void {
  useEffect(() => {
    covered = on;
    for (const listener of [...listeners]) listener();
  }, [on]);
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useHomeCovered = (): boolean => useSyncExternalStore(listen, () => covered);
