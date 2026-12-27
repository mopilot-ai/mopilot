// The props each chat of the stack takes: its own header (a covered chat keeps its own title while the top one is swiped away, #6229) and callbacks that keep their identity, so a root render that changed nothing for a chat does not draw it again.
import { useCallback, useRef } from 'react';
import type { MobileRuntime } from './contracts';
import type { ChatListItem } from './components/ChatRow';
import { chatHeader } from './useChatTrail';
import type { SettingsStart } from './remote/useSettingsRoute';
import { useLatest } from './useLatest';

export function useChatStackProps(o: {
  runtime: MobileRuntime;
  chats: ChatListItem[] | null | undefined;
  /** The chat on top of the stack and the parents under it. */
  chat: string | null | undefined;
  trail: readonly string[];
  online: boolean;
  setReviewing: (on: boolean) => void;
  setMirror: (screen: 'terminal' | null) => void;
  /** Forgets a chat this phone started; an archived chat is forgotten, then the app closes it and refreshes. */
  forget: (id: string) => void;
  close: () => void;
  refresh: () => void;
  openPage: (page: SettingsStart) => void;
}) {
  const { runtime, chats, chat, trail, online, setReviewing, setMirror } = o;
  const goReview = useCallback(() => {
    setReviewing(true);
    setMirror(null);
  }, [setReviewing, setMirror]);
  const goTerminal = useCallback(() => {
    setReviewing(false);
    setMirror('terminal');
  }, [setReviewing, setMirror]);
  const navs = useRef(new Map<string, Record<string, unknown>>());
  /** The header of one chat of the stack, the same object while its fields hold. */
  const navFor = (id: string) => {
    const next: Record<string, unknown> = {
      // a covered chat's Back returns to the parents under it, not to the top chat's
      ...chatHeader(chats, id, id === chat ? trail : trail.slice(0, Math.max(trail.indexOf(id), 0))),
      // a chat this phone started on a machine is called what it was asked until the machine names it
      ...(!chats?.some((c) => c.id === id) ? { title: runtime.direct?.chat?.titleOf(id) } : {}),
      // Changes and Terminal open only while the computer is there
      ...(online ? { review: goReview, terminal: goTerminal } : {}),
      ownHarness: chats?.find((c) => c.id === id)?.harness,
      hostId: chats?.find((c) => c.id === id)?.hostId ?? runtime.direct?.chat?.hostOf(id),
    };
    const old = navs.current.get(id);
    const keys = Object.keys(next);
    if (old && keys.length === Object.keys(old).length && keys.every((k) => Object.is(old[k], next[k]))) return old;
    navs.current.set(id, next);
    return next;
  };
  const close = useLatest(o.close);
  const changed = useLatest(o.refresh);
  const archivedLatest = useLatest((id: string) => (o.forget(id), o.close(), o.refresh()));
  const archivedFns = useRef(new Map<string, () => void>());
  /** One function per chat that archives it. */
  const archivedOf = (id: string) => {
    let fn = archivedFns.current.get(id);
    if (!fn) archivedFns.current.set(id, (fn = () => archivedLatest(id)));
    return fn;
  };
  return { navFor, archivedOf, back: close, changed, where: useLatest(o.openPage) };
}
