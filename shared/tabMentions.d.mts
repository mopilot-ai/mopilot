/** Where a referenced tab lives: the chat's in-app browser, or the user's Chrome. */
export type TabWhere = 'app' | 'chrome';
/** How a harness adapter serializes tab references (shared/tabMentions.mjs). */
export type TabMentionStyle = 'codex-browser-plugin' | 'text';
/** `held`: the browser host's id of a Chrome tab the chat already has (the user picked it for the chat). */
export type TabRef = {
  where: TabWhere;
  title: string;
  url: string;
  tabId?: string | null;
  browserId?: string | null;
  held?: string | null;
};
export type TabMention = {
  token: string;
  title: string;
  where: TabWhere;
  url: string;
  tabId: string | null;
  browserId: string | null;
  held: string | null;
  /** stands for a Chrome tab the user picks once the message is sent */
  later: boolean;
  native: boolean;
  start: number;
  end: number;
};
export const LATER_TAB: string;
export function tabToken(tab: TabRef): string;
export function tabMentions(text: string): TabMention[];
export function withHeldTabs(prompt: string, heldNow: (m: TabMention) => string | null): string;
export function withTabMentions(prompt: string, style: TabMentionStyle): string;
