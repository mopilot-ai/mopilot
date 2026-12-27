// Opens a Chrome tab even when Chrome runs with no normal window (#3714): on macOS Chrome keeps running after its last
// window closes (and starts so with --no-startup-window), and chrome.tabs.create without a windowId then throws
// "No current window". The tab opens in a new normal window instead, unfocused unless asked, so the user's work in
// another app keeps the focus. Overlapping opens while that window is being made share it rather than each making one.
// A chat's tab takes the place of the page that only woke the extension, if one is there (#6648, wakePage.mjs).
import { wakePage } from './wakePage.mjs';

const NO_WINDOW = /no current window/i;

/**
 * Makes the extension's one tab opener (every chrome.tabs.create of the service worker goes through one;
 * tests/chromeTabsCreate.invariant.test.ts checks).
 * @param {any} chrome @param {(what: string, error: unknown) => void} log where a fallback's failure goes
 * @returns {(props: { url?: string, active?: boolean, windowId?: number }, o?: { focused?: boolean, chat?: boolean }) => Promise<any>}
 *   focused: a window made for it comes to the front; chat: a chat's tab, not a page of the extension's own
 */
export function tabOpener(chrome, log) {
  /** @type {Promise<any> | null} the window being made for a windowless Chrome, shared by the opens that overlap it */
  let opening = null;
  /** @param {any} props @param {boolean} focused @param {boolean} joined whether this open already tried a shared window */
  const open = async (props, focused, joined) => {
    try {
      return await chrome.tabs.create(props);
    } catch (error) {
      if (props.windowId != null || !NO_WINDOW.test(String(/** @type {any} */ (error)?.message ?? error))) throw error;
    }
    if (opening && !joined) {
      // the shared window may fail to open, or close with its first tab before this one lands: then open as if first
      try {
        return await chrome.tabs.create({ ...props, windowId: (await opening).id });
      } catch (error) {
        log('open a tab in the window opened for a windowless Chrome', error);
      }
      return open(props, focused, true);
    }
    const made = Promise.resolve(chrome.windows.create({ url: props.url, focused, type: 'normal' }));
    opening = made;
    try {
      const window = await made;
      // Chrome returns the window with the tab it opened on the url; open one there if it did not say
      return window?.tabs?.[0] ?? (await chrome.tabs.create({ ...props, windowId: window.id }));
    } finally {
      if (opening === made) opening = null;
    }
  };
  /** Opens the tab where `page` is, unless its chat has a window already, and closes the page once the tab keeps the window. */
  const replace = async (/** @type {any} */ page, /** @type {any} */ props, /** @type {boolean} */ focused) => {
    const place = props.windowId == null ? { windowId: page.windowId, index: page.index, active: page.active } : {};
    const tab = await chrome.tabs.create({ ...props, ...place }).catch((/** @type {unknown} */ error) => {
      log('open a tab where the page that woke the extension is', error);
      return open(props, focused, false);
    });
    await chrome.tabs.remove(page.id).catch((/** @type {unknown} */ error) => log('close the page that woke the extension', error));
    return tab;
  };
  return async (props, { focused = false, chat = false } = {}) => {
    const page = chat && (await wakePage(chrome).catch((error) => log('look for the page that woke the extension', error)));
    return page ? replace(page, props, focused) : open(props, focused, false);
  };
}
