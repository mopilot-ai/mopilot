// The side pane tabs a person closed in this window, the latest last: "Reopen closed tab" puts them back one by one, where they stood.

import { DEFAULT_PROFILE, isProfilePartition, profileOf } from '../../shared/browserProfiles.mjs';
import { inView, viewChats } from '../lib/agentTabs';
import { hostOfTabKey } from '../lib/hostTabKey';
import { noteIgnored } from '../lib/ignored';
import { installedNative } from '../lib/native';
import { paneOpensFull } from '../lib/paneLayout';
import { leaf, panesOf, withPanes } from '../lib/terminalLayout';
import { parkedWithChat } from './chatPanes';
import { chatOf } from './chats';
import { get, set } from './core';
import { keptTab } from './keptPaneTabs';
import { focusedChat } from './split';
import type { PaneTab } from './state';

/** How many are remembered. */
export const CLOSED_TABS = 25;
/** `chat`: the one it was closed in, for a tab that has one id in every chat but is each chat's own (Changes, Background tasks). */
type Closed = { tab: PaneTab; at: number; chat?: string | null };
let closed: Closed[] = [];

/** What of a closed tab can come back, or null: an agent's page comes back as its chat's own, which no agent drives, unless it was on a machine. */
function comesBack({ agentChat, agentTab, ...tab }: PaneTab): PaneTab | null {
  if (tab.kind === 'browser' && (!tab.url || tab.url === 'about:blank' || hostOfTabKey(agentTab))) return null;
  return keptTab(agentChat ? { ...tab, ownerChat: agentChat } : tab);
}

/** Remembers what a person just closed: the tabs of `before` that are gone. Of several, the first comes back first, so each finds its place. */
export function noteClosedTabs(before: readonly PaneTab[]) {
  const s = get();
  const open = new Set(s.paneTabs.map((t) => t.id));
  const gone = before.flatMap((t, at): Closed[] => {
    const tab = open.has(t.id) ? null : comesBack(t);
    return tab ? [{ tab, at, ...(parkedWithChat(tab) && { chat: focusedChat(s) }) }] : [];
  });
  const again = (c: Closed) => gone.some((g) => g.tab.id === c.tab.id && g.chat === c.chat);
  closed = [...closed.filter((c) => !again(c)), ...gone.reverse()].slice(-CLOSED_TABS);
  if (gone.some(({ tab }) => isProfilePartition(tab.browserPartition))) watchProfiles();
}

/** A deleted chat's tabs never come back. */
export function forgetClosedTabs(chat: string) {
  closed = closed.filter((c) => c.chat !== chat && c.tab.ownerChat !== chat && c.tab.threadId !== chat);
}

let watching = false;
/** A browser profile that is deleted takes its closed tabs along, as it does its open ones: a page never comes back in another profile. */
function watchProfiles() {
  const api = installedNative()?.browser?.profiles;
  if (watching || !api?.onChanged) return;
  watching = true;
  api.onChanged(() => {
    api.state(null).then(
      ({ profiles, error }) => {
        // a list that can't be read names none, though its profiles may be there
        if (error) return;
        const there = new Set<string | null>([null, DEFAULT_PROFILE, ...profiles.map((p) => p.id)]);
        closed = closed.filter(({ tab }) => there.has(profileOf(tab.browserPartition)));
      },
      (error: unknown) => noteIgnored('read the browser profiles for the closed tabs', error),
    );
  });
}

/** The latest closed tab this view may show that is not open again. */
function latest() {
  const s = get();
  const here = focusedChat(s);
  const chats = viewChats(here, s.paneTabs);
  return closed.findLast(
    ({ tab, chat }) => (chat === undefined || chat === here) && inView(tab, chats, chatOf) && !s.paneTabs.some((t) => t.id === tab.id),
  );
}
export const canReopenTab = () => !!latest();

/** A page or a shell that ended is made again, so it gets ids of its own; a split terminal keeps its arrangement. */
function madeAgain(tab: PaneTab): PaneTab {
  if (tab.kind !== 'browser' && tab.kind !== 'terminal') return tab;
  const newId = () => `${tab.kind}-${crypto.randomUUID()}`;
  if (tab.kind === 'browser') return { ...tab, id: newId(), fromBefore: true };
  const layout = tab.termLayout ?? leaf(tab.id);
  const ids = new Map(panesOf(layout).map((pane) => [pane, newId()]));
  const id = ids.get(tab.id) ?? newId();
  return { ...tab, id, termLayout: withPanes(layout, (pane) => ids.get(pane)!), termFocus: ids.get(tab.termFocus ?? '') };
}

/** Puts the last closed tab back in its place and in front; nothing when there is none. */
export function reopenClosedTab() {
  const found = latest();
  if (!found) return;
  closed = closed.filter((c) => c !== found);
  const s = get();
  const tab = madeAgain(found.tab);
  set({
    paneTabs: [...s.paneTabs.slice(0, found.at), tab, ...s.paneTabs.slice(found.at)],
    paneActive: tab.id,
    diffPanel: { ...s.diffPanel, open: true },
    paneFull: paneOpensFull(tab.kind, s.diffPanel.open, s.paneFull, s.prefs.fullViewDefault),
  });
}
