// The blocked page (blocked.html, #1986), as Claude in Chrome's: the address the administrator blocks, as text, and Go back (Close tab where nothing came before); the site itself never loads.

/** The address the page was opened for (`#url=`), as text; empty for anything that isn't a web address. */
export function blockedUrl(/** @type {string} */ hash) {
  const url = new URLSearchParams(String(hash).replace(/^#/, '')).get('url') ?? '';
  return /^https?:\/\//i.test(url) ? url.slice(0, 2_000) : '';
}

/** Shows the page in its window (`g`: document, location, history, close). */
export function showBlocked(/** @type {any} */ g) {
  const { document, location, history } = g;
  document.getElementById('blocked-url').textContent = blockedUrl(location.hash);
  const back = document.getElementById('back');
  // an agent's new tab opens on this page: there is nothing to go back to, and Chrome lets a page close its own tab then
  const first = history.length < 2;
  if (first) back.textContent = 'Close tab';
  back.addEventListener('click', () => (first ? g.close() : history.back()));
}
