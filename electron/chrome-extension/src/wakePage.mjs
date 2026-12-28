// The settings page MoPilot opens only to wake the extension (#6648), once Chrome was closed or had unloaded its profile: nobody asked for it, so it goes once that is done.
// It has a window of its own and closes it, if another window keeps the profile open (#6737): with the last window Chrome unloads the profile, and the extension with it.
// Where it can't, alone or beside other tabs (an older MoPilot opens it there, and Chrome would bring one of them to the front), a chat's tab takes its place (openTab.mjs).

/** The word in the page's address while nobody used it: a background that starts again later still finds it by that. */
const WAKE = 'wake';

/**
 * Such pages in the profile's windows, also one still loading as MoPilot opened it, and every other tab there.
 * @param {any} chrome @returns {Promise<{ pages: any[], others: any[] }>}
 */
export async function wakePages(chrome) {
  const address = chrome.runtime.getURL('options.html');
  const wakes = (/** @type {any} */ t) => {
    const [page, hash] = String(t.url || t.pendingUrl).split('#');
    return page === address && new URLSearchParams(hash).has(WAKE);
  };
  const tabs = (await chrome.tabs.query({ windowType: 'normal' })).filter((/** @type {any} */ t) => !t.incognito);
  return { pages: tabs.filter(wakes), others: tabs.filter((/** @type {any} */ t) => !wakes(t)) };
}

/**
 * The page's side: says so until the user presses or types something on it, which makes the page theirs.
 * @param {any} g the page's window
 * @returns {(connected: boolean) => Promise<void>} hears how the connection is: the page has done its work once it is up. It looks again
 *   whenever a tab has loaded: on a slow start the extension connects, and opens the chat's tab, before this page is there
 */
export function markWakePage({ chrome, document, history, location }) {
  let unused = true;
  let connected = false;
  const mark = (/** @type {string} */ hash) => history.replaceState(null, '', `${location.pathname}${hash}`);
  mark(`#${WAKE}`);
  const used = () => {
    unused = false;
    mark('');
  };
  for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, used, { once: true, capture: true });
  const leave = async () => {
    if (!connected) return;
    const { others } = await wakePages(chrome);
    const own = await chrome.tabs.getCurrent();
    const beside = others.some((/** @type {any} */ t) => t.windowId === own.windowId);
    // a tab still loading may turn out to be a download, and close again
    const open = others.some((/** @type {any} */ t) => t.status !== 'loading');
    if (unused && open && !beside) await chrome.tabs.remove(own.id);
  };
  const hear = (/** @type {boolean} */ now) => {
    connected = now;
    return leave().catch((error) => console.warn("MoPilot: couldn't close the page that woke the extension:", error));
  };
  chrome.tabs.onUpdated.addListener((/** @type {number} */ _id, /** @type {any} */ change) => {
    if (change.status === 'complete') void hear(connected);
  });
  return hear;
}
