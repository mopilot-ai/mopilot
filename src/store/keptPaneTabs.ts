// A chat's side pane tabs kept for a reload or the next start, once a person has pinned one or put them in an order: which tabs, in
// what order, pinned or not. Tabs that would run something again (a command's terminal) or end with the app (side chats,
// an agent's browser pages) are left out.

import { frontTab, shownTabs, viewChats } from '../lib/agentTabs';
import { noteIgnored } from '../lib/ignored';
import { chatOf } from './chats';
import { get, set, useStore } from './core';
import { focusedChat } from './split';
import type { AppState, PaneTab } from './state';
import { unasked } from './unaskedPanes';

const KEY = 'mopilot:paneTabs';
/** The chats whose tabs are kept, the latest arranged ones. */
export const KEPT_CHATS = 100;
type Kept = Record<string, PaneTab[]>;

function read(): Kept {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return saved && typeof saved === 'object' ? (saved as Kept) : {};
  } catch (error) {
    noteIgnored('read the side pane tabs kept from before', error);
    return {};
  }
}

function write(chat: string, tabs: PaneTab[] | null) {
  const kept = read();
  if (!tabs && !(chat in kept)) return;
  delete kept[chat];
  if (tabs) kept[chat] = tabs;
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-KEPT_CHATS))));
  } catch (error) {
    noteIgnored('keep the side pane tabs', error);
  }
}

/** What of a tab is kept, or null for one that cannot come back. */
export function keptTab(tab: PaneTab): PaneTab | null {
  if (tab.kind === 'chat' || tab.agentChat || tab.command || tab.signIn) return null;
  const { duplicating, restoring, fromBefore, browserView, input, env, seen, ...rest } = tab as PaneTab & Record<string, unknown>;
  return rest as PaneTab;
}

/** A chat that is gone keeps no tabs. */
export const forgetPaneTabs = (chat: string) => write(chat, null);

const inStrip = (s: AppState, chat: string | null) => shownTabs(s.paneTabs, viewChats(chat, s.paneTabs), chatOf);

/** The kept tabs brought back into the view of their chat, first and in their order, beside what it already shows. */
function bring(chat: string) {
  const saved = read()[chat];
  if (!Array.isArray(saved)) return;
  const s = get();
  const tabs = saved.filter((t) => typeof t?.id === 'string' && typeof t.kind === 'string');
  const back = tabs.map((t) => {
    const open = s.paneTabs.find((o) => o.id === t.id);
    if (open) return { ...open, pinned: t.pinned, arranged: t.arranged };
    // its page is made again: one with no profile recorded goes by the storage setting, never a choice made since
    return t.kind === 'browser' && t.url ? { ...t, fromBefore: true } : t;
  });
  const paneTabs = [...back, ...s.paneTabs.filter((o) => !tabs.some((t) => t.id === o.id))];
  const chats = viewChats(focusedChat(s), paneTabs);
  unasked(() => set({ paneTabs, paneActive: frontTab(paneTabs, s.paneActive, chats, chatOf) }));
}

/** Brings each chat's tabs back as it comes into view, and keeps them as they change. Returns the stop. */
export function keepPaneTabs() {
  const brought = new Set<string>();
  const sync = () => {
    const s = get();
    const chat = focusedChat(s);
    const key = chat ?? '';
    if (!brought.has(key)) {
      brought.add(key);
      bring(key);
    }
    const strip = inStrip(get(), chat);
    const arranged = strip.some((t) => t.pinned || t.arranged);
    write(key, arranged ? strip.flatMap((t) => keptTab(t) ?? []) : null);
  };
  const stop = useStore.subscribe((s, prev) => {
    if (s.paneTabs !== prev.paneTabs || s.route !== prev.route || s.split !== prev.split) sync();
  });
  sync();
  return stop;
}
