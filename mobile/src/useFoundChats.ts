// A search looks through every chat of the computer, not only the pages this phone has loaded: the computer answers with the chats that match, and they join the ones the list holds.
import { useEffect, useState } from 'react';
import type { ChatListItem } from './components/ChatRow';
import { chatPage, type ChatPage } from './chatPages';
import type { ListStatusStore } from './listStatus';
import { cutOffOnTheWay, explain } from './remote/requestError';

/** A pause in the typing this long sends the search to the computer. */
export const FIND_WAIT_MS = 250;
/** A question the computer did not answer is asked again after this long, for as long as the search stands. */
export const FIND_AGAIN_MS = 3000;
/** The most chats one search is answered with. */
export const FOUND_MAX = 100;

export type Ask = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** What the computer found; null from one too old to search, which answers with its newest chats and does not repeat the words. */
async function findChats(ask: Ask, query: string): Promise<ChatPage | null> {
  const answer = await ask('chats.recent', { limit: FOUND_MAX, query });
  return typeof (answer as { query?: unknown } | null)?.query === 'string' ? chatPage(answer) : null;
}

const NONE: ChatListItem[] = [];

/** The chats listed with the ones a search found beside them; a chat in both is the list's own, which is read again with every change. */
export function withFound(listed: ChatListItem[] | null, found: ChatListItem[]): ChatListItem[] | null {
  if (!listed || !found.length) return listed;
  const known = new Set(listed.map((chat) => chat.id));
  return [...listed, ...found.filter((chat) => !known.has(chat.id))];
}

/** `ask` is absent while the list holds every chat, or while the computer cannot be asked. `list` says when the computer's list was read. */
export function useFoundChats(ask: Ask | undefined, search: string, list?: ListStatusStore) {
  const query = search.trim();
  /** what the last search found; its page is null when the computer did not search */
  const [held, setHeld] = useState<{ query: string; page: ChatPage | null } | null>(null);
  /** why the last try brought no answer, in words: the search goes on being tried under them */
  const [why, setWhy] = useState<{ query: string; words: string } | null>(null);
  // a search that is closed takes its chats with it
  if (!query && held) setHeld(null);
  if (!query && why) setWhy(null);
  useEffect(() => {
    if (!query || !ask) return;
    let timer: ReturnType<typeof setTimeout>;
    /** The questions so far, and the newest one answered: an older answer that comes after it is worth nothing. */
    let asked = 0;
    let answered = 0;
    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(look, ms);
    };
    const look = () => {
      const mine = ++asked;
      void findChats(ask, query).then(
        (page) => {
          if (mine < answered) return;
          answered = mine;
          setHeld({ query, page });
          setWhy(null);
        },
        // no answer says nothing about the chats: what was found stays, and the computer is asked again
        (error: unknown) => {
          if (mine <= answered) return;
          later(FIND_AGAIN_MS);
          // the header tells a lost line; anything else would leave "Searching…" standing for as long as it lasts
          if (!cutOffOnTheWay(error)) setWhy({ query, words: explain(error) });
        },
      );
    };
    later(FIND_WAIT_MS);
    // the list was read again, because a chat was renamed, archived or brought back or its turn ended: a chat only the search found is not in it
    let was = list?.get().reading;
    const stop = list?.subscribe(() => {
      const { reading } = list.get();
      if (was && !reading) later(FIND_WAIT_MS);
      was = reading;
    });
    return () => {
      answered = Number.POSITIVE_INFINITY;
      clearTimeout(timer);
      stop?.();
    };
  }, [ask, query, list]);
  const answered = !!query && held?.query === query;
  const told = !!query && !!ask && !answered && why?.query === query ? why.words : null;
  return {
    /** kept while the next letters are on their way: the list narrows them itself */
    chats: (query && held?.page?.chats) || NONE,
    looking: !!query && !!ask && !answered && !told,
    why: told,
    /** the computer looked through all its chats, so there is nothing more to load for these words */
    all: answered && !!held.page,
    more: answered && held.page?.more === true,
  };
}
