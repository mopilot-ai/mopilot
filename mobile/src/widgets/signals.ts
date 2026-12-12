// Tells the widgets that a computer's "titles in notifications" was just saved from this phone, so its titles leave the widgets without waiting for the next read.
type Listener = (pairId: string | null, titlesInPush: boolean) => void;

const listeners = new Set<Listener>();

export function onComputerTitles(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const computerTitlesSaved = (pairId: string | null, titlesInPush: boolean) => {
  for (const listener of listeners) listener(pairId, titlesInPush);
};
