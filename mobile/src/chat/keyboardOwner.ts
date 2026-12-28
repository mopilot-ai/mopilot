// Who owns the keyboard's lift: the app frame pads every screen by the keyboard, except while a chat on the native surface is the page in front (its dock lifts itself, in the keyboard's own animation).
import { createContext, useEffect, useState, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';

const claimed = new Map<string, number>();
let front: string | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of [...listeners]) listener();
};

/** A chat screen on the surface is open; the returned function says it is gone. */
export function claimKeyboard(chatId: string): () => void {
  claimed.set(chatId, (claimed.get(chatId) ?? 0) + 1);
  tell();
  return () => {
    const left = (claimed.get(chatId) as number) - 1;
    if (left > 0) claimed.set(chatId, left);
    else claimed.delete(chatId);
    tell();
  };
}

/** The chat that is the page in front (null: another screen is). */
export function setFrontChat(chatId: string | null): void {
  if (front === chatId) return;
  front = chatId;
  tell();
}

const owned = () => front !== null && claimed.has(front);

/** A chat on the native surface is the page in front: its scroll has no ghost bubble to launch. */
export const surfaceChatInFront = owned;

export function useChatOwnsKeyboard(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, owned);
}

/** The owner as the frame applies it: a change waits until the keyboard is down, since a lift handed over under an open keyboard would jump. */
export function useKeyboardHandover(owned: boolean): boolean {
  const [handed, setHanded] = useState(owned);
  useEffect(() => {
    if (handed === owned) return;
    if (!Keyboard.isVisible()) return setHanded(owned);
    const sub = Keyboard.addListener('keyboardDidHide', () => setHanded(owned));
    return () => sub.remove();
  }, [owned, handed]);
  return handed;
}

/** Whether the chat on the surface has the keyboard's lift now (the app frame pads nothing): as the frame applies it, so a sheet and the frame never both lift or both leave it. */
export const useChatHasLift = () => useKeyboardHandover(useChatOwnsKeyboard());

/** On a native page of its own (New chat, adding a computer, the quick review) the app frame's padding does not reach: the page lifts its bottom bar itself, and so does a sheet on it. */
export const OutsideFrame = createContext(false);

/** The app's top route: a chat in front owns the keyboard's lift when it is on the surface. */
export function useFrontChat(top: { kind: string; chatId?: string } | undefined): void {
  const chatId = top?.kind === 'chat' ? (top.chatId ?? null) : null;
  useEffect(() => setFrontChat(chatId), [chatId]);
}
