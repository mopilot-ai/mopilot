// A draft in a component that shows or edits it: its text, a setter that takes the new text or a function of the old one, and the same setter for what the text field reports; only the components that call this re-render when the text changes.
import { useCallback, useSyncExternalStore } from 'react';
import type { DraftHandle } from './drafts';

type Setter = (value: string | ((old: string) => string)) => void;

export function useDraft(handle: DraftHandle): [string, Setter, Setter] {
  const text = useSyncExternalStore(handle.subscribe, handle.get);
  const set = useCallback(
    (value: string | ((old: string) => string)) => handle.set(typeof value === 'function' ? value(handle.get()) : value),
    [handle],
  );
  const typed = useCallback(
    (value: string | ((old: string) => string)) => handle.typed(typeof value === 'function' ? value(handle.get()) : value),
    [handle],
  );
  return [text, set, typed];
}
