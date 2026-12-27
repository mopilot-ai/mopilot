// One side-panel request on its way to MoPilot: its deadline, and the one-use grants for its own tab and the tabs it mentions, each minted here from this extension's own panel and ended with the request.
import { REQUEST_MS, START_MS } from './panelLink.mjs';
import { offerMentions } from './panelMentionTabs.mjs';
import { ownerOf } from './panelTab.mjs';

/**
 * The panel's request, sent as it is (chromePanel.cjs checks it there) with the deadline and the grants this extension adds.
 * @param {{ message: any, sender: any, client: { panelTabs: boolean, panelMentions: boolean }, admissions: any,
 *           panel: { request: (method: string, params: object) => Promise<any> }, status: () => Promise<object>,
 *           log: (what: string, error: unknown) => void }} o
 */
export async function panelRequest({ message, sender, client, admissions, panel, status, log }) {
  const params = { ...message.params };
  // the ids the panel says its text mentions are a claim: only what is checked below goes on
  const named = params.mentions;
  delete params.mentions;
  const sends = ['start', 'send'].includes(message.method);
  if (sends) params.deadline = Date.now() + (message.method === 'start' ? START_MS : REQUEST_MS) - 1000;
  /** @type {string[]} */
  const grants = [];
  try {
    if (sends && params.tab) {
      if (!client.panelTabs) throw new Error('Update MoPilot to use this existing page from the side panel.');
      const source = new URL(String(sender.url));
      if (source.pathname !== '/sidepanel.html' || source.searchParams.get('tabId') !== String(params.tab.id))
        throw new Error('Send from the panel of the page you want to use.');
      if (message.method === 'send' && (typeof params.chatId !== 'string' || !params.chatId))
        throw new Error('Choose a chat before sending this page.');
      const targetChat = message.method === 'send' ? params.chatId : null;
      params.tab = await admissions.offer(params.tab.id, Date.now(), targetChat);
      grants.push(params.tab.grant);
    }
    // the tabs the message mentions go with it, from the panel of this extension only, and only where MoPilot takes them
    if (sends && client.panelMentions && Array.isArray(named) && named.length) {
      const source = new URL(String(sender.url));
      const chat = message.method === 'send' ? params.chatId : null;
      if (source.pathname === '/sidepanel.html' && (message.method !== 'send' || (typeof chat === 'string' && chat))) {
        const own = new Set([ownerOf(source.search), params.tab?.id].filter((id) => Number.isSafeInteger(id)));
        const offered = await offerMentions({ admissions, text: params.text, named, own, targetChat: chat, log });
        if (offered.length) {
          params.mentions = offered;
          grants.push(...offered.map((o) => o.grant));
        }
      }
    }
    return { ...(await status()), result: await panel.request(String(message.method), params) };
  } finally {
    for (const grant of grants) admissions.revoke(grant);
  }
}
