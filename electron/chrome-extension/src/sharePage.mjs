// The share page (share.html): an agent asked the user for a tab. It lists the open tabs (title and site), the user picks one and presses Share, or Not now. The worker (shareRequests.mjs) says which request this page answers and mints the grant on the user's click; this page only shows and asks.

/** The words on the page. */
export const SHARE_LINES = Object.freeze({
  title: (/** @type {string} */ chat) => `Share a tab with ${chat}`,
  none: 'No web pages are open.',
  noMatch: 'No tabs match.',
  gone: 'This request is over. You can close this tab.',
  failed: "Couldn't share that tab.",
});
/** More tabs than this show a search field. */
export const SEARCH_FROM = 8;

/**
 * Starts the page in its window (`g`: document, chrome, navigator, addEventListener).
 * @param {any} g
 */
export async function startSharePage(g) {
  const $ = (/** @type {string} */ id) => g.document.getElementById(id);
  const send = (/** @type {object} */ message) => Promise.resolve(g.chrome.runtime.sendMessage(message));
  /** @type {{ id: number, title: string, site: string, icon: string }[]} */
  let tabs = [];
  /** @type {number | null} */
  let picked = null;
  let busy = false;

  const shown = () => {
    const q = $('search').value.trim().toLowerCase();
    return q ? tabs.filter((t) => `${t.title} ${t.site}`.toLowerCase().includes(q)) : tabs;
  };
  const error = (/** @type {string} */ text) => {
    $('error').textContent = text;
    $('error').hidden = !text;
  };
  const failed = (/** @type {any} */ e) => error(e?.message || SHARE_LINES.failed);
  /** The request is over (answered elsewhere, withdrawn, or this page is not its page): nothing here does anything. */
  const over = (/** @type {string} */ text) => {
    for (const id of ['share', 'decline', 'search']) $(id).disabled = true;
    $('tabs').hidden = true;
    $('empty').hidden = true;
    error(text);
  };

  function render() {
    const list = shown();
    if (!list.some((t) => t.id === picked)) picked = null;
    const ul = $('tabs');
    ul.textContent = '';
    for (const t of list) {
      const li = g.document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `tab-${t.id}`;
      li.setAttribute('aria-selected', String(t.id === picked));
      const letter = () => {
        const mark = g.document.createElement('span');
        mark.className = 'icon letter';
        mark.textContent = (t.site || t.title || '?').slice(0, 1).toUpperCase();
        return mark;
      };
      if (t.icon) {
        const img = g.document.createElement('img');
        img.className = 'icon';
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.src = t.icon;
        img.addEventListener('error', () => img.replaceWith(letter()));
        li.append(img);
      } else li.append(letter());
      const text = g.document.createElement('span');
      text.className = 'text';
      const name = g.document.createElement('span');
      name.className = 'name';
      name.textContent = t.title;
      const site = g.document.createElement('span');
      site.className = 'site';
      site.textContent = t.site;
      text.append(name, site);
      li.append(text);
      li.addEventListener('click', () => pick(t.id));
      ul.append(li);
    }
    ul.setAttribute('aria-activedescendant', picked == null ? '' : `tab-${picked}`);
    ul.hidden = !list.length;
    $('empty').textContent = tabs.length ? SHARE_LINES.noMatch : SHARE_LINES.none;
    $('empty').hidden = list.length > 0;
    $('search').hidden = tabs.length <= SEARCH_FROM;
    $('share').disabled = picked == null || busy;
  }

  function pick(/** @type {number} */ id) {
    picked = id;
    error('');
    render();
    g.document.getElementById(`tab-${id}`)?.scrollIntoView?.({ block: 'nearest' });
  }

  /** Moves the pick down (1) or up (-1) the list as shown; the first press picks the first tab. */
  function move(/** @type {number} */ by) {
    const list = shown();
    if (!list.length) return;
    const at = list.findIndex((t) => t.id === picked);
    const next = at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + by));
    pick(list[next].id);
  }

  async function load() {
    const answer = await send({ type: 'shareState' });
    if (answer?.error || !Array.isArray(answer?.tabs)) return over(SHARE_LINES.gone);
    $('title').textContent = SHARE_LINES.title(String(answer.title ?? 'this chat'));
    const reason = String(answer.reason ?? '');
    $('reason').textContent = reason ? `“${reason}”` : '';
    $('reason').hidden = !reason;
    tabs = answer.tabs;
    render();
  }

  async function share() {
    if (picked == null || busy) return;
    // only a click or key of the user's, never a script's
    if (g.navigator?.userActivation && !g.navigator.userActivation.isActive) return;
    busy = true;
    $('share').disabled = true;
    const answer = await send({ type: 'shareAnswer', tabId: picked }).catch(() => ({ error: SHARE_LINES.failed }));
    busy = false;
    if (!answer?.error) return;
    // the page, the request or the tab went: the list is read again, and the user picks from what it says now
    picked = null;
    error(String(answer.error));
    await load().catch(failed);
  }

  const decline = () => void send({ type: 'shareDecline' }).catch(failed);

  $('share').addEventListener('click', () => void share());
  $('decline').addEventListener('click', decline);
  $('search').addEventListener('input', render);
  g.document.addEventListener('keydown', (/** @type {any} */ e) => {
    // an input method's own keys: its Enter takes a word, its arrows go through the words it offers
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      decline();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && !/^(BUTTON|A)$/.test(String(e.target?.tagName))) {
      e.preventDefault();
      void share();
    }
  });
  // tabs opened or closed while the page waits show when the user comes back to it
  g.addEventListener?.('focus', () => void load().catch(failed));
  await load();
}
