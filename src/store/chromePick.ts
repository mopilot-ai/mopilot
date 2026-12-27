// "Chrome tab" in the composer: the user picks one of their open tabs on the Chrome extension's own page, and its chip joins the draft they asked from (taken out again: ../lib/tabChips.ts).
import { create } from 'zustand';
import { native, type ChromePick } from '../lib/native';
import { errorText, ignoring } from '../lib/ignored';
import { dispatchComposerChip, withChip } from '../lib/composerEvents';
import { goneChipsGoBack } from '../lib/tabChips';
import { LATER_TAB, tabToken, type TabRef } from '../../shared/tabMentions.mjs';
import { newChatKind } from './chats';
import { get, setDraft, toast } from './core';
import { navigate } from './panes';

/** `open`: the drafts whose pick waits for the user in Chrome (a chat's, or the new chat's), each with the call that opened it. `atOnce`: whether a new chat's tab is picked before its message is sent. */
export const useChromePick = create<{ open: Record<string, symbol>; atOnce: boolean }>(() => ({ open: {}, atOnce: false }));
/** Asks main when a new chat's tab is picked: the extension that is connected now decides. */
export const readPickTime = () =>
  native.browser
    .chromePickAtOnce()
    .then((atOnce) => useChromePick.setState({ atOnce }), ignoring('ask when a new chat picks its Chrome tab'));
/** The name of a composer's draft (store/core.ts). */
export const draftKeyOf = (threadId: string | null) => threadId ?? 'home';
/** How long a new chat's pick may take to be answered before the strip shows: an extension that holds no tab for one answers at once, and its chip asks later. */
const AT_ONCE_MS = 150;

/** Why no tab can be picked, and whether Settings is where that is fixed. */
const WHY: Record<NonNullable<ChromePick['why']>, { text: string; settings?: true }> = {
  off: { text: 'Chrome control is turned off.', settings: true },
  none: { text: "This chat can't use Chrome." },
  setup: { text: "Set up MoPilot's Chrome extension to add a tab.", settings: true },
  closed: { text: "Chrome isn't connected. Open it, then try again." },
  update: { text: "Update MoPilot's Chrome extension to add a tab.", settings: true },
  other: { text: 'This chat uses another Chrome connection.' },
  first: { text: 'Send your message first, then add the tab.' },
  failed: { text: "Couldn't ask Chrome for a tab. Try again." },
};

function sayWhy(why: NonNullable<ChromePick['why']>) {
  const { text, settings } = WHY[why];
  const run = () => navigate({ name: 'settings', section: 'browser' });
  toast(text, 'error', settings && { action: { label: 'Browser settings', run } });
}

const ended = (key: string) =>
  useChromePick.setState((s) => ({ open: Object.fromEntries(Object.entries(s.open).filter(([k]) => k !== key)) }));

/** The chip goes to the composer it was asked from, or to that chat's saved draft when it is not on screen any more. */
function addChip(threadId: string | null, token: string) {
  if (dispatchComposerChip(window, threadId, token)) return;
  const key = draftKeyOf(threadId);
  const draft = get().drafts[key];
  setDraft(key, { ...draft, text: withChip(draft?.text ?? '', token), attachments: draft?.attachments ?? [] });
}

/** Asks for a tab. A draft with a pick open already gets its page brought forward; a new chat whose extension can't hold a tab for it gets a chip that asks once it is sent. */
export async function addChromeTab(threadId: string | null): Promise<void> {
  const key = draftKeyOf(threadId);
  // the pick this call opens: a second click only brings its page forward
  const mine = !useChromePick.getState().open[key];
  const call = Symbol();
  const show = () => useChromePick.setState((s) => ({ open: { ...s.open, [key]: call } }));
  const soon = mine && !threadId ? setTimeout(show, AT_ONCE_MS) : undefined;
  if (mine && threadId) show();
  try {
    // a tab whose chip they just took out can be picked again: the page lists only tabs the chat does not have
    await goneChipsGoBack();
    const { tab, later, why } = await native.browser.pickChromeTab(threadId, threadId ? undefined : newChatKind());
    if (why) sayWhy(why);
    else if (tab) addChip(threadId, tabToken({ where: 'chrome', title: tab.title, url: tab.url, tabId: String(tab.id), held: tab.hostId }));
    else if (later) addChip(threadId, LATER_TAB);
  } catch (error) {
    toast(`Couldn't add a Chrome tab: ${errorText(error)}`, 'error');
  } finally {
    clearTimeout(soon);
    // one called off may end after the user asked again: that pick is still open
    if (useChromePick.getState().open[key] === call) ended(key);
  }
}

/** Calls the pick off. The strip goes at once: main may still be starting Chrome for it. */
export function cancelChromePick(threadId: string | null) {
  ended(draftKeyOf(threadId));
  void native.browser.cancelChromePick(threadId).catch(ignoring('call off the pick of a Chrome tab'));
}

/** What a row of the @ menu's browser tabs puts in the draft: the tab's token, or nothing for the row that asks for a tab (its chip follows). */
export function tabRowText(tab: TabRef & { pick?: boolean }, threadId: string | null): string {
  if (!tab.pick) return `${tabToken(tab)} `;
  void addChromeTab(threadId);
  return '';
}
