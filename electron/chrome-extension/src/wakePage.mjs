// The settings page MoPilot opens only to wake the extension (#6648), once Chrome was closed or had unloaded its profile: nobody asked for it, so a chat's tab takes its place (openTab.mjs).
// It can't close itself: as the last tab of its window it would take the window with it, then the profile and the extension.

/** The word in the page's address while nobody used it: a background that starts again later still finds it by that. */
const WAKE = 'wake';

/**
 * The page's side: says so until the user presses or types something on it, which makes the page theirs.
 * @param {any} g the page's window
 */
export function markWakePage({ document, history, location }) {
  const mark = (/** @type {string} */ hash) => history.replaceState(null, '', `${location.pathname}${hash}`);
  mark(`#${WAKE}`);
  for (const used of ['pointerdown', 'keydown']) document.addEventListener(used, () => mark(''), { once: true, capture: true });
}

/** The background's side: the tab of such a page nobody used yet, also one still loading as MoPilot opened it, or undefined. @param {any} chrome */
export async function wakePage(chrome) {
  const page = chrome.runtime.getURL('options.html');
  return (await chrome.tabs.query({})).find((/** @type {any} */ t) => {
    const [address, hash] = String(t.url || t.pendingUrl).split('#');
    return address === page && new URLSearchParams(hash).has(WAKE);
  });
}
