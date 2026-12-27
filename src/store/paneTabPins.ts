// What a person does to a side pane tab by hand: pin it, put it in another place, close it (asked once for a pinned one).

import { placeTab, withPin } from '../lib/paneTabOrder';
import { closeTerminals, terminalPtys } from '../lib/terminalClose';
import { get, set } from './core';
import { noteClosedTabs } from './closedPaneTabs';
import { closePaneTab } from './panes';

export function pinPaneTab(id: string, pinned: boolean) {
  set((s) => ({ paneTabs: withPin(s.paneTabs, id, pinned) }));
}

export function reorderPaneTab(id: string, anchor: string, after: boolean) {
  set((s) => ({ paneTabs: placeTab(s.paneTabs, id, anchor, after) }));
}

/** Closes a tab a person is done with: "Reopen closed tab" brings it back. */
export function closeByHand(id: string) {
  const before = get().paneTabs;
  closePaneTab(id);
  noteClosedTabs(before);
}

/** The close a person asks for, by the tab's button, menu or key: a pinned tab, or a terminal running a command, goes only once they agree. */
export function askClosePaneTab(id: string) {
  const tab = get().paneTabs.find((t) => t.id === id);
  if (tab?.pinned && !window.confirm('Close pinned tab?')) return;
  void closeTerminals(terminalPtys(tab ? [tab] : []), () => closeByHand(id));
}
