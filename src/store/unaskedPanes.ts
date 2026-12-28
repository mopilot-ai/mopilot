// The side pane's tab that the person asked for: the one their last change put in front. A terminal takes the keyboard as it comes on screen only there;
// one that an agent's tool, a turn's result or a shell's end brings, or that comes back with its chat, leaves it where they are typing.
import { frontTab, viewChats } from '../lib/agentTabs';
import { chatOf } from './chats';
import { get, useStore } from './core';
import { focusedChat } from './split';
import type { AppState, PaneTab } from './state';

type View = Pick<AppState, 'paneTabs' | 'paneActive' | 'diffPanel' | 'route' | 'split'>;
const viewOf = ({ paneTabs, paneActive, diffPanel, route, split }: View): View => ({ paneTabs, paneActive, diffPanel, route, split });
/** One tab with the same panes in it: its title or address is no part of what the pane shows. */
const sameTab = (a?: PaneTab, b?: PaneTab) => a?.id === b?.id && a?.termLayout === b?.termLayout && a?.termFocus === b?.termFocus;
const sameChats = (a: View, b: View) => a.route === b.route && a.split === b.split;
const sameView = (a: View, b: View) =>
  sameChats(a, b) &&
  a.paneActive === b.paneActive &&
  a.diffPanel.open === b.diffPanel.open &&
  a.paneTabs.length === b.paneTabs.length &&
  a.paneTabs.every((t, i) => sameTab(t, b.paneTabs[i]));
/** The tab in front of the open pane. */
const front = (v: View) => {
  const id = v.diffPanel.open && frontTab(v.paneTabs, v.paneActive, viewChats(focusedChat(v), v.paneTabs), chatOf);
  return v.paneTabs.find((t) => t.id === id);
};

const NOTHING = { gone: true };
/** The tab the person asked for; `gone`: they have gone to another chat or page since. */
let asked: { tab?: string; gone: boolean } = NOTHING;
/** The pane as an unasked change left it: a batch of writes publishes it only as it ends. */
let left: View | null = null;

/** Makes a change to the side pane that the person did not ask for. */
export function unasked<T>(change: () => T): T {
  const [before, was] = [viewOf(get()), asked];
  const result = change();
  const after = viewOf(get());
  if (!sameView(after, before)) {
    left = after;
    // a tab added behind the one they asked for leaves that one as it was
    asked = sameTab(front(after), front(before)) ? was : NOTHING;
  }
  return result;
}

/** Whether the person asked for this tab of the side pane. */
export const askedFor = (tab: string) => asked.tab === tab;

/** Follows the side pane's changes from here on. Returns the stop. */
export const followPaneChanges = () =>
  useStore.subscribe((s, prev) => {
    if (sameView(s, left ?? prev)) return;
    left = null;
    const tab = front(s)?.id;
    if (sameChats(s, prev)) asked = { tab, gone: false };
    // Going to a chat is asking for its message box, not for the terminal beside it. One they open on a page that has no pane (Settings, an ssh
    // address: its password is typed next) is asked for until the app is where it shows.
    else asked = !asked.gone && asked.tab === tab ? { tab, gone: true } : NOTHING;
  });
