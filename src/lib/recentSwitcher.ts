// The recent-chats switcher's state: this window's visit order (in sessionStorage, so a reload keeps it) and the list open while its modifier is held.
import { create } from 'zustand';
import { noteIgnored } from './ignored';
import { imeComposing } from './focus';

const KEY = 'mopilot.visitOrder';
const KEPT = 50;
const SHOWN = 9;
export const SHOW_AFTER_MS = 120;

/** The chats this window visited, newest first. */
export function visitOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch (error) {
    noteIgnored("read the window's visit order", error);
    return [];
  }
}

export function visit(id: string) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify([id, ...visitOrder().filter((other) => other !== id)].slice(0, KEPT)));
  } catch (error) {
    noteIgnored("keep the window's visit order", error);
  }
}

export interface SwitcherHost {
  /** whether the chat may be listed now: not archived, deleted, snoozed away or MoMo's own */
  usable: (id: string) => boolean;
  current: () => string | null;
  open: (id: string) => void;
}
/** Set by the mounted switcher (components/RecentChatSwitcher.tsx). */
export const switcherHost: { current: SwitcherHost | null } = { current: null };

export const useRecentSwitcher = create<{
  ids: string[] | null;
  at: number;
  shown: boolean;
}>(() => ({ ids: null, at: 0, shown: false }));

/** The listed chats that may still be listed, and which of them is picked. */
export function pickedRecent(ids: string[], at: number, usable: (id: string) => boolean) {
  const live = ids.filter(usable);
  const picked = live.includes(ids[at]) ? ids[at] : live[Math.min(at, live.length - 1)];
  return { live, picked: picked as string | undefined };
}

let release: (() => void) | null = null;

export function closeRecent() {
  release?.();
  release = null;
  useRecentSwitcher.setState({ ids: null, at: 0, shown: false });
}

/** Opens the picked chat, or the one given, and closes the list. */
export function commitRecent(id?: string) {
  const host = switcherHost.current;
  const { ids, at } = useRecentSwitcher.getState();
  if (!host || !ids) return;
  const pick = id ?? pickedRecent(ids, at, host.usable).picked;
  closeRecent();
  if (pick && host.usable(pick) && pick !== host.current()) host.open(pick);
}

/** Until `modifier` is released: that opens the pick, Escape or the window losing focus leaves the chat as it is. */
function holding(modifier: string) {
  const up = (e: KeyboardEvent) => {
    if (e.key === modifier) commitRecent();
  };
  const down = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || imeComposing(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeRecent();
  };
  const show = setTimeout(() => useRecentSwitcher.setState({ shown: true }), SHOW_AFTER_MS);
  window.addEventListener('keyup', up, true);
  window.addEventListener('keydown', down, true);
  window.addEventListener('blur', closeRecent);
  return () => {
    clearTimeout(show);
    window.removeEventListener('keyup', up, true);
    window.removeEventListener('keydown', down, true);
    window.removeEventListener('blur', closeRecent);
  };
}

/** One press of the switcher's key: `modifier` is the key being held, null when there is none (the palette, a lone key). */
export function pressRecent(dir: 1 | -1, modifier: string | null) {
  const host = switcherHost.current;
  if (!host) return;
  const state = useRecentSwitcher.getState();
  if (state.ids) {
    const { live, picked } = pickedRecent(state.ids, state.at, host.usable);
    if (!picked) return closeRecent();
    return useRecentSwitcher.setState({
      ids: live,
      at: (live.indexOf(picked) + dir + live.length) % live.length,
    });
  }
  const current = host.current();
  const open = current && host.usable(current) ? current : null;
  const others = visitOrder().filter((id) => id !== open && host.usable(id));
  const ids = (open ? [open, ...others] : others).slice(0, SHOWN);
  if (ids.length < 2) return;
  const at = dir === -1 ? ids.length - 1 : open ? 1 : 0;
  if (!modifier) return host.open(ids[at]);
  release = holding(modifier);
  useRecentSwitcher.setState({ ids, at, shown: false });
}
