// Files dropped on a chat's sidebar row, waiting for that chat's message box, which attaches them as its own drop does.
import { useEffect, useRef, useSyncExternalStore } from 'react';

const waiting = new Map<string, string[]>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function handFiles(chatId: string, paths: string[]) {
  if (!paths.length) return;
  waiting.set(chatId, [...(waiting.get(chatId) ?? []), ...paths]);
  for (const listener of listeners) listener();
}

/**
 * The message box of `chatId` takes what waits for it, once. Not `ready` while it is not known where the chat runs:
 * what the chat accepts depends on that, so the files wait.
 */
export function useHandedFiles(chatId: string | null, ready: boolean, add: (paths: string[]) => Promise<void>) {
  const queued = useSyncExternalStore(subscribe, () => waiting.get(chatId ?? ''));
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    if (!chatId || !ready || !queued) return;
    // after this commit's other effects: a box that has just opened restores its saved draft first
    queueMicrotask(() => {
      const paths = waiting.get(chatId);
      if (!paths) return;
      waiting.delete(chatId);
      // cannot reject: a preview that can't be read is left out, not the file
      void latest.current(paths);
    });
  }, [chatId, ready, queued]);
}
