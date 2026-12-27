// Which scroll owns a chat on this build: the native surface where the module exists (one constant at load), or the older JavaScript follower; a developer switch picks the older one for chats opened afterwards.
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { nativeChatSurface } from './chatSurfaceNative';

/** An iPhone build with the native module. Android and the web preview have none and keep the older follower. */
export const SURFACE_AVAILABLE = Platform.OS === 'ios' && nativeChatSurface() !== null;

let older = false;
const listeners = new Set<() => void>();

/** Settings > About > performance: use the older follower in chats opened from now on. */
export function setOlderChatScroll(value: boolean): void {
  if (older === value) return;
  older = value;
  for (const listener of [...listeners]) listener();
}

export function useOlderChatScroll(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => older,
  );
}

/** The path a chat screen opened now takes (read once per screen, so a chat never changes owner while it is open). */
export const nativeChatScroll = (): boolean => SURFACE_AVAILABLE && !older;
