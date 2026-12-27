// The tabs a side-panel message mentions: which tokens in its text name a tab, and the one-use grants the background offers for them when the user presses Send.

/** How many mentioned tabs one message may hand over. */
export const MAX_MENTIONED = 5;
/** A tab token the @ menu wrote (panelMention.mjs tabToken): its query is the group. */
const TAB_TOKEN = /\[(?:\\.|[^\]\\\n])*\]\(mopilot-tab:\/\/chrome\?([^\s)]*)\)/g;

/**
 * The tabs a text names with a token, once each, in order. The address is what the token carried: only a hint, which
 * the background checks against what Chrome says about the tab.
 * @param {unknown} text
 * @returns {{ id: number, url: string }[]}
 */
export function mentionedTabs(text) {
  /** @type {Map<number, { id: number, url: string }>} */
  const found = new Map();
  for (const m of String(text ?? '').matchAll(TAB_TOKEN)) {
    const query = new URLSearchParams(m[1]);
    const raw = query.get('tabId') ?? '';
    const id = /^\d{1,10}$/.test(raw) ? Number(raw) : -1;
    if (Number.isSafeInteger(id) && id >= 0 && !found.has(id)) found.set(id, { id, url: query.get('url') ?? '' });
  }
  return [...found.values()];
}

/**
 * The grants for the tabs the panel named that the text mentions, judged by what Chrome says about each tab now: a web
 * page, at the address the token carried, not the panel's own tab, at most MAX_MENTIONED. A tab that is not offered stays
 * a mention (its title and address are in the text). The caller revokes every grant once the message is answered.
 * @param {{ admissions: { offer: Function, revoke: Function }, text: unknown, named: unknown, own: Set<number>, targetChat: string | null,
 *           log?: (what: string, error: unknown) => void }} o
 *   named: the ids the panel says the text mentions (only a claim); own: the panel's own tab (its toggle hands that one over)
 */
export async function offerMentions({ admissions, text, named, own, targetChat, log }) {
  const names = Array.isArray(named) ? named.slice(0, MAX_MENTIONED) : [];
  const tokens = new Map(mentionedTabs(text).map((t) => [t.id, t]));
  const offered = [];
  for (const id of names) {
    const token = tokens.get(id);
    if (!token || own.has(id) || offered.some((o) => o.id === id)) continue;
    try {
      const grant = await admissions.offer(id, Date.now(), targetChat);
      if (grant.url === token.url) offered.push(grant);
      else admissions.revoke(grant.grant);
    } catch (error) {
      // a tab that closed, or is not a web page, stays a mention
      log?.('offer a mentioned tab', error);
    }
  }
  return offered;
}
