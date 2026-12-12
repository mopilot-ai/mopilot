// A function that never changes identity but always runs the latest one given: for the callbacks a memoized screen takes, so a root render does not draw it again.
import { useCallback, useRef } from 'react';

export function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const held = useRef(fn);
  held.current = fn;
  return useCallback((...args: A) => held.current(...args), []);
}
