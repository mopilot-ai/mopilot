// The Chats tab's list: read from the computer, kept for the pair it came from so it is still there (marked as the last one read) while the computer is away or the list is read again.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type SetStateAction } from 'react';
import type { MobileRuntime } from './contracts';
import type { ChatListItem } from './components/ChatRow';
import { CHAT_PAGE, readChatWindow } from './chatPages';
import { useMoreChats } from './useMoreChats';
import { mark } from './launchTrace';
import { createListStatus } from './listStatus';
import { askRecent } from './recentShare';
import { listKeyOf, type ListCache } from './presentation/listCache';
import { explain } from './remote/requestError';

/** The Mac's `chats.changed` events of a burst are answered by one read this long after the first. */
export const LIST_REREAD_MS = 300;
/** The computer the connection was last up to: kept while it is away, for the one-tap reconnect and for the chats' keys. */
export function useLastPair(selected: string | null, pairs: { pairId: string }[]) {
  const last = useRef<string | null>(null);
  if (selected) last.current = selected;
  // a computer no longer paired is not the one to show: its chats went with it
  else if (last.current && !pairs.some((p) => p.pairId === last.current)) last.current = null;
  return last;
}

/** The computer a chat belongs to: the one connected, else the last one used, else the one being waited for, else the only one paired. A chat opened at launch with that computer away is kept under the same key it was saved under. */
export function chatPairOf(
  state: { selectedPair: string | null; pairs: { pairId: string }[]; reconnect?: { pairId: string } | null },
  lastPair: string | null,
) {
  return state.selectedPair ?? lastPair ?? state.reconnect?.pairId ?? (state.pairs.length === 1 ? state.pairs[0].pairId : null);
}

/** Whose list this is: the account and the computer. Before the first connection the computer being waited for, or the one paired, is the one the list will be read from, so its saved list can paint at launch. */
export function chatListKey(
  state: { user?: { id?: string } | null; selectedPair: string | null; pairs: { pairId: string }[]; reconnect?: { pairId: string } | null },
  lastPair: string | null,
) {
  return listKeyOf(state.user?.id, chatPairOf(state, lastPair));
}

/** The same chats in the same order, as the Mac told them (they are plain data). */
export function sameChats(a: ChatListItem[], b: ChatListItem[]) {
  return a.length === b.length && a.every((chat, i) => chat === b[i] || JSON.stringify(chat) === JSON.stringify(b[i]));
}

export function useChatList(o: {
  runtime: MobileRuntime;
  /** The screen's lifetime and the count of list reads; a change in either leaves an answer that was on its way unused. */
  lifetime: MutableRefObject<number>;
  reads: MutableRefObject<number>;
  /** Who the answer is for (account, computer and connection): an answer for another is dropped. */
  owner: () => string;
  /** Whose list this is (account and computer): what was read for another is never shown. */
  key: string;
  setError: (message: string | null) => void;
  /** The sealed last list per account and computer, opening: shown at once, until the computer's own list replaces it in place. */
  lists?: Promise<ListCache | null>;
}) {
  const [held, setHeld] = useState<{ key: string; chats: ChatListItem[] } | null>(null);
  /** Whether the list shown was read since the computer was last away: until the first page lands again it is the last one read. */
  const [fresh, setFresh] = useState(false);
  const keyNow = useRef(o.key);
  keyNow.current = o.key;
  // read by the reads in flight, so the one that starts a read does not change with every render
  const ownerNow = useRef(o.owner);
  ownerNow.current = o.owner;
  const chats = held && held.key === o.key ? held.chats : null;
  // A start receipt makes the chat reachable before the Mac's native index has listed it. Keep it out of
  // the server's pagination offset and the sealed list cache, and let the first real row replace it by id.
  const [started, setStarted] = useState<{ key: string; rows: ChatListItem[] } | null>(null);
  const rememberStart = useCallback((row: ChatListItem) => {
    const key = keyNow.current;
    setStarted((old) => ({ key, rows: [row, ...(old?.key === key ? old.rows.filter((r) => r.id !== row.id) : [])].slice(0, CHAT_PAGE) }));
  }, []);
  const forgetStart = useCallback((id: string) => {
    const key = keyNow.current;
    setStarted((old) => (old?.key === key ? { key, rows: old.rows.filter((row) => row.id !== id) } : old));
  }, []);
  const display = useMemo(() => {
    if (started?.key !== o.key || !started.rows.length) return chats;
    const known = new Set(chats?.map((row) => row.id));
    const unlisted = started.rows.filter((row) => !known.has(row.id));
    return unlisted.length ? [...unlisted, ...(chats ?? [])] : chats;
  }, [started, o.key, chats]);
  useEffect(() => {
    setStarted((old) => {
      if (old?.key !== o.key) return null;
      if (!chats?.length) return old;
      const known = new Set(chats.map((row) => row.id));
      const rows = old.rows.filter((row) => !known.has(row.id));
      return rows.length === old.rows.length ? old : { key: o.key, rows };
    });
  }, [chats, o.key]);
  const setChats = useCallback((next: SetStateAction<ChatListItem[] | null>) => {
    setHeld((old) => {
      const was = old && old.key === keyNow.current ? old.chats : null;
      const value = typeof next === 'function' ? next(was) : next;
      // a read that finds the list as it was changes nothing: the screens that show it are not drawn again for it
      if (old && was && value && sameChats(was, value)) return old;
      return value && { key: keyNow.current, chats: value };
    });
  }, []);
  const [cache, setCache] = useState<ListCache | null>(null);
  useEffect(() => {
    let live = true;
    o.lists?.then(
      (opened) => live && setCache(opened),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [o.lists]);
  useEffect(() => {
    if (chats) mark('list-shown');
  }, [chats]);
  // the last list read for this key paints from disk; it never replaces one already read or held for the key
  useEffect(() => {
    if (!cache) return;
    let live = true;
    const key = o.key;
    cache
      .load(key)
      .then((saved) => {
        if (!live || !saved.length) return;
        mark('list-cached');
        setHeld((old) => (old && old.key === key ? old : { key, chats: saved }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [cache, o.key]);
  // what the computer answered is what is kept for next launch
  useEffect(() => {
    if (cache && fresh && chats) void cache.save(keyNow.current, chats).catch(() => undefined);
  }, [cache, fresh, chats]);
  const status = useRef(createListStatus()).current;
  const setReading = useCallback((reading: boolean) => status.set({ reading }), [status]);
  const setLoading = useCallback((loading: boolean) => status.set({ loading }), [status]);
  const { more, setMore, load } = useMoreChats({
    status,
    runtime: o.runtime,
    lifetime: o.lifetime,
    reads: o.reads,
    owner: o.owner,
    setChats,
    setError: o.setError,
  });
  const shownCount = useRef(0);
  shownCount.current = chats?.length ?? 0;
  /** A new connection makes the list stale, but refreshes the same window. On another machine the window starts at page one. */
  const read = useCallback(
    async (connectionChanged: boolean, owner: string) => {
      const life = o.lifetime.current;
      const id = ++o.reads.current;
      const current = () =>
        life === o.lifetime.current && id === o.reads.current && owner === ownerNow.current() && o.runtime.snapshot().phase === 'online';
      o.setError(null);
      setReading(true);
      setLoading(false);
      if (connectionChanged) {
        setMore(false);
        setFresh(false);
      }
      try {
        mark('list-sent');
        const page = await readChatWindow(shownCount.current, (params) => askRecent(o.runtime, params), current);
        mark('list-answer');
        if (page && current()) {
          setChats(page.chats);
          setMore(page.more);
          setFresh(true);
        }
      } catch (e: unknown) {
        if (current()) o.setError(explain(e));
      } finally {
        if (current()) setReading(false);
      }
    },
    [o.runtime, o.lifetime, o.reads, o.setError, setChats, setLoading, setReading, setMore],
  );
  // the Mac says its list changed (a new chat, a title, a state, a harness's list that landed late): read it again, once for a burst, in place
  useEffect(() => {
    let queued: { owner: string; timer: ReturnType<typeof setTimeout> } | null = null;
    // (a runtime without events, as some test doubles are, has nothing to hear)
    const off = o.runtime.onEvent?.((event) => {
      if ((event as { ev?: unknown }).ev !== 'chats.changed' || o.runtime.snapshot().phase !== 'online') return;
      const owner = ownerNow.current();
      if (queued?.owner === owner) return;
      if (queued) clearTimeout(queued.timer);
      queued = {
        owner,
        timer: setTimeout(() => {
          queued = null;
          if (owner === ownerNow.current()) void read(false, owner);
        }, LIST_REREAD_MS),
      };
    });
    return () => {
      off?.();
      if (queued) clearTimeout(queued.timer);
    };
  }, [o.runtime, read]);
  /** The computer is away: the list stays as the last one read, or goes when it cannot be (another account, nothing connected before). */
  const leave = useCallback(
    (keep: boolean) => {
      setMore(false);
      setLoading(false);
      setReading(false);
      setFresh(false);
      if (!keep) setHeld(null);
    },
    [setLoading, setReading, setMore],
  );
  return { chats, display, rememberStart, forgetStart, fresh, more, status, read, leave, loadMore: load, cache };
}
