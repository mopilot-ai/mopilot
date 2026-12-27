// Browser tab references in a prompt (BU-09). The composer inserts a token for a tab the user picked
// from the @ menu: one of the chat's in-app browser tabs, or a tab in the user's Chrome that an agent's
// browser tools reported. The token stays in the draft and the queued message; each harness adapter
// serializes it on send in the form its browser tooling understands (TabMentionStyle):
//   'codex-browser-plugin': a Chrome tab the Codex Browser plugin reported becomes the plugin's own
//     tab mention link (docs/tab-claiming-chrome.md: plugin://browser@openai-bundled?mention=tab-v1&
//     source=extension&browserId=…&tabId=…&title=…&url=…); a Chrome tab without a browser id is text.
//   'text': plain words with the tab's title and URL (Claude Code, ACP harnesses).
// An in-app tab is the same in every style: its title, URL and the tabId the browser_* tools take. So is a Chrome tab the user
// picked for the chat ("Chrome tab" in the composer): the chat has it already, so it names the ids its Chrome tools take, which
// main checks as the message goes out (withHeldTabs). In a chat that has not started, whose tab an older extension can't hold, the
// token stands for one the user picks once the message is sent (LATER_TAB).

import { wellFormedUriText } from './uriText.mjs';

const SCHEME = 'mopilot-tab://';
const PLUGIN = 'plugin://browser@openai-bundled';

/** A query value: encodeURIComponent, with the parentheses that would end a markdown link encoded too. */
const enc = (s) => encodeURIComponent(s).replace(/[()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
/** A title as markdown link text: brackets and backslashes escaped, whitespace on one line. */
const linkText = (t) => t.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');

/** The token for a Chrome tab the user picks after sending: the connected extension holds none for a chat not started yet, so its agent asks for it. */
export const LATER_TAB = `[Chrome tab](${SCHEME}chrome?pick=1)`;

/**
 * The composer token for a tab: `[Title](mopilot-tab://chrome?tabId=…&url=…&browserId=…)`. `held`: the browser host's id of a
 * Chrome tab the chat has.
 * @param {{ where: 'app' | 'chrome', title: string, url: string, tabId?: string | null, browserId?: string | null, held?: string | null }} tab
 */
export function tabToken(tab) {
  const query = [
    ['tabId', tab.tabId],
    ['url', tab.url],
    ['browserId', tab.browserId],
    ['held', tab.held],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${enc(String(v))}`)
    .join('&');
  return `[${linkText(tab.title || tab.url)}](${SCHEME}${tab.where}?${query})`;
}

/** Our token, or a tab mention link the Codex Browser plugin understands (a sent Codex message reads back with it). */
const TOKEN = /\[((?:\\.|[^\]\\\n])*)\]\((?:mopilot-tab:\/\/(app|chrome)|plugin:\/\/([\w-]+@[\w.-]+))\?([^\s)]*)\)/g;

function params(query) {
  const out = {};
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    if (at > 0) out[pair.slice(0, at)] = decodeURIComponent(pair.slice(at + 1));
  }
  return out;
}

/**
 * The tab references in a text, in order. `native` marks a Codex plugin link (already in the
 * harness's form); our own tokens are what adapters serialize.
 */
export function tabMentions(text) {
  return [...String(text).matchAll(TOKEN)].flatMap((m) => {
    try {
      const p = params(m[4]);
      // a plugin:// link is a tab mention only when it says so; only the bundled plugin's own
      // (source-less) mention names an in-app tab, every other one a tab in an external browser
      if (m[3] && p.mention !== 'tab-v1') return [];
      const where = m[2] ?? (m[3] === 'browser@openai-bundled' && p.source !== 'extension' ? 'app' : 'chrome');
      return [
        {
          token: m[0],
          title: m[1].replace(/\\(.)/g, '$1'),
          where,
          url: p.url ?? '',
          tabId: p.tabId ?? null,
          browserId: p.browserId ?? null,
          held: p.held ?? null,
          later: p.pick === '1',
          native: !!m[3],
          start: m.index,
          end: m.index + m[0].length,
        },
      ];
    } catch {
      return [];
    }
  });
}

/** How one tab reads to a harness. Its page chose its title, so a title can't close the quotes it stands in. */
function serialize(mention, style) {
  const m = { ...mention, title: mention.title.replace(/[“”]/g, "'") };
  const url = m.url ? ` <${m.url}>` : '';
  if (m.where === 'app')
    return `the built-in browser tab “${m.title}”${url}${m.tabId ? ` (tabId "${m.tabId}" for the browser_* tools)` : ''}`;
  if (m.later) return 'a tab I have open in Chrome (ask me for it with chrome_request_tab)';
  if (m.held && m.tabId) {
    // which of the two a Codex thread has depends on how MoPilot serves Chrome to it (capabilities/browser/chromeControl.cjs codexChromeRoute)
    const plugin = style === 'codex-browser-plugin' ? `, or providerTabId "${m.held}" in the Browser plugin's tabs.list` : '';
    return `the open tab “${m.title}”${url} in my Chrome (tabId ${m.tabId} for the chrome_* tools${plugin})`;
  }
  if (style === 'codex-browser-plugin' && m.browserId && m.tabId)
    return `[${linkText(m.title)}](${PLUGIN}?mention=tab-v1&source=extension&browserId=${enc(m.browserId)}&tabId=${enc(m.tabId)}&title=${enc(wellFormedUriText(m.title))}&url=${enc(m.url)})`;
  return `the open tab “${m.title}”${url} in my Chrome`;
}

/**
 * The prompt with the tabs the user picked checked as it is sent. `heldNow` gives the browser host's id of one the chat still has; without one its token keeps the
 * title and address alone, so no harness is told of ids that are not the chat's.
 * @param {string} prompt
 * @param {(m: import('./tabMentions.mjs').TabMention) => string | null} heldNow
 */
export function withHeldTabs(prompt, heldNow) {
  let out = '';
  let at = 0;
  for (const m of tabMentions(prompt)) {
    const held = m.held && heldNow(m);
    if (held === m.held) continue;
    out += prompt.slice(at, m.start) + tabToken({ where: m.where, title: m.title, url: m.url, ...(held ? { tabId: m.tabId, held } : {}) });
    at = m.end;
  }
  return at ? out + prompt.slice(at) : prompt;
}

/**
 * The prompt with each tab token in a harness's form (see the top of this file).
 * @param {string} prompt
 * @param {'codex-browser-plugin' | 'text'} style
 */
export function withTabMentions(prompt, style) {
  let out = '';
  let at = 0;
  for (const m of tabMentions(prompt)) {
    if (m.native) continue;
    out += prompt.slice(at, m.start) + serialize(m, style);
    at = m.end;
  }
  return at ? out + prompt.slice(at) : prompt;
}
