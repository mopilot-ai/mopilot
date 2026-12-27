// The Chats page's search: opened from the header, whose place its field takes (ChatSearchField), and read by the list. The words are held outside React's state, so a letter redraws the field and the list, not the page.
import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { type SmallStore, smallStore } from '../smallStore';

/** `listed` is whether a chat list is on the page: without one there is nothing to search, so nothing offers it. */
export type ChatSearch = {
  open: boolean;
  show: () => void;
  hide: () => void;
  listed: boolean;
  list: () => () => void;
  /** What is typed; empty again when the search closes. */
  words: SmallStore<string>;
};
/** Outside a provider nothing can open the search, so it stays closed. */
const nothing = () => undefined;
const Closed: ChatSearch = { open: false, show: nothing, hide: nothing, listed: false, list: () => nothing, words: smallStore('') };
const Context = createContext<ChatSearch>(Closed);

/** Holds whether the search is open for the page below it; the list reads it, the page's header opens it. */
export function ChatSearchProvider({ children }: { children: (search: ChatSearch) => ReactNode }) {
  const [wanted, setOpen] = useState(false);
  const [lists, setLists] = useState(0);
  const [words] = useState(() => smallStore(''));
  const list = useCallback(() => {
    setLists((n) => n + 1);
    return () => setLists((n) => n - 1);
  }, []);
  const listed = lists > 0;
  // a search left open when the list goes away (the Mac drops) is closed with it: its field is gone, so nothing could close it
  if (wanted && !listed) setOpen(false);
  const open = wanted && listed;
  // closing the search clears it, so it opens empty next time
  useEffect(() => {
    if (!open) words.set('');
  }, [open, words]);
  const value: ChatSearch = { open, show: () => setOpen(true), hide: () => setOpen(false), listed, list, words };
  return createElement(Context.Provider, { value }, children(value));
}

/** Outside a provider the search is closed and cannot open. */
export const useChatSearch = () => useContext(Context);

/** The list says it is on the page while it is mounted, so the page offers its search. */
export function useSearchableList() {
  const search = useContext(Context);
  useEffect(() => search.list(), [search.list]);
  return search;
}

/** What stands above the list goes out of the way while a search is open, so what it finds is right under the field; it stays mounted. */
export function AsideInSearch({ children }: { children: ReactNode }) {
  const { open } = useChatSearch();
  return <View style={open ? { display: 'none' } : undefined}>{children}</View>;
}
