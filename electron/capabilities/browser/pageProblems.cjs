// What broke in a tab that the model does not know yet: its uncaught page errors and its failed requests to the page's own site (tabEntries.cjs, from CDP), as at most two short lines.
// Whose doing it was is noted as it comes in (doing): an action's, from when it was made until two seconds after its call was answered; the user's, while they have the tab; else the page's own,
// or nobody's we know ('before'), when it happened while no debugger was attached: such a one is not told, and says nothing about the page.
// An action's failure is told once: with the answer to its call or, when it came later or that call failed, with the next. Of what the page does on its own (a timer that throws, a poll that fails) only a change the site refused is told (an autosave), the first time; what the user did never is.
// Page text, so the lines are cut with clip() and pass the registry's untrusted-content screen like the rest of the result. They hold no query, fragment, password, body or header.
const { clip } = require('../../../shared/clippedText.mjs');

/** How many entries a line lists; the rest are counted. */
const LISTED = 3;
/** The longest an error's text or a request's path is, before clip() marks the cut. */
const ERROR_CHARS = 120;
const PATH_CHARS = 80;
/** How much of a page's text or address is looked at: one of any length must not hold up the main process. */
const LOOKED_AT = 4000;
/** A word this long, made of token characters, is a key or id the page may hold secret: it is not repeated. */
const OPAQUE = /[A-Za-z0-9_-]{32,}/g;
/** How long after the answer to an action the page may still be at it: a save sent once typing stopped, an error after an animation. */
const REACH_MS = 2000;
/** Second-level labels under a two-letter country code (shop.co.uk), where the site is one label further left. */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);

/** The site of a host: its last two labels (three under co.uk and alike); an address or a host with one label stays whole. @param {string} host */
function siteOf(host) {
  const h = host.toLowerCase();
  const labels = h.split('.');
  if (labels.length <= 2 || /^[\d.]+$/.test(h)) return h;
  const three = labels[labels.length - 1].length === 2 && SECOND_LEVEL.has(labels[labels.length - 2]);
  return labels.slice(three ? -3 : -2).join('.');
}

/** A URL's { site, path } without its query, fragment or path parameters (`;jsessionid=…`); null when it is none. @param {string} url */
function partsOf(url) {
  try {
    const u = new URL(url.slice(0, LOOKED_AT));
    return u.hostname ? { site: siteOf(u.hostname), path: u.pathname.replace(/;[^/]*/g, '').replace(OPAQUE, ':id') } : null;
  } catch {
    return null;
  }
}

/**
 * A word without the `name:password@` in it, also in an address written without its `//`. Rather too much goes than too little: an `@` further on in the word may be taken for the login's end.
 * @param {string} word
 */
function withoutLogin(word) {
  const at = word.lastIndexOf('@');
  if (at < 0) return word;
  // no port follows the colon: a password, and a slash in it does not end the host (a double quote does, no address has one). Looked for without the `@`, as one pattern for both takes long on a text made for it
  const start = word.search(/\/\/[^/:[]*:(?!\d+(?:[/"]|$))/);
  return (start >= 0 && start < at ? `${word.slice(0, start)}//${word.slice(at + 1)}` : word)
    .split('/')
    .map((part) => part.replace(/^[^:]*:.*@/, ''))
    .join('/')
    .replace(/\/\/[^/]*@/g, '//');
}

/**
 * One word of page text without what an address or path in it may hold besides the site and the path: a query, a fragment, a name and password, a data: address's content.
 * It is cut to the word's end, not at a bracket or quote as a link in prose is (shared/proseLinks.mjs): in `?ids[]=5&token=x` all of it is the query.
 * @param {string} word
 */
function bare(word) {
  const w = withoutLogin(word.replace(/^([^/]*\/[^?#]*)[?#].*$/, '$1')).replace(/\bdata:[\w.+-]+\/[\w.+-]+[;,].*$/i, 'data:');
  // with no slash before it, only what reads as a query is one: `callback?code=x`, `#token=x`, `;session=x`, but not `Why?`
  const cut = w.search(/[?#;&]/);
  return cut >= 0 && w.includes('=', cut) ? w.slice(0, cut) : w;
}

/** The first line of page text for the model: no query, fragment or password of an address, no long opaque word, no markup, cut. @param {string} text @param {number} n */
function plain(text, n) {
  const [line] = String(text)
    .slice(0, LOOKED_AT)
    .trimStart()
    .split(/[\n\r\u2028\u2029]/, 1);
  return clip(
    line
      .replace(/\S+/g, (word) => bare(word))
      .replace(OPAQUE, ':id')
      .replace(/[<>]/g, ' ')
      .trim(),
    n,
  );
}

/** Whether the site refused a request, which its status says also while the rest of that answer is on its way. @param {any} r */
const isRefused = (r) => r.status >= 400;

/** Whether a request failed: the site refused it, or it ended in an error. @param {any} r */
const isBroken = (r) => isRefused(r) || !!r.error;

/** How a request failed: its status, else Chrome's error name when it is one (net::ERR_...). @param {any} r */
const reason = (r) => (isRefused(r) ? String(r.status) : /^net::ERR_[A-Z_]{1,40}$/.test(r.error) ? r.error : 'failed');

/**
 * Whether a failed request says nothing about the page: a cancelled one, an aborted navigation (a download), one a blocker stopped, a preflight or beacon and what every page asks for.
 * @param {any} r @param {string} path
 */
const isNoise = (r, path) =>
  r.error === 'canceled' ||
  /^(Preflight|Ping)$/.test(r.type) ||
  /\/favicon\.ico$/.test(path) ||
  /^net::ERR_(ABORTED|BLOCKED_BY_CLIENT)$/.test(r.error);

/** Whether a request changes something or opens a page, so each time it is refused is news; what else a page loads it may ask for again and again. @param {any} r */
const matters = (r) => r.type === 'Document' || !/^(GET|HEAD)$/.test(r.method);

/** @typedef {{ open: number, ended: number }} Calls  a chat's calls that overlap, as one: how many are not answered yet, and when the last one was */
/** The calls each chat has under way. @type {Map<string, Calls>} */
const underWay = new Map();
/** A tab's last action: when it was made, and the chat's calls under way then; THEIRS when the user made it. @type {WeakMap<object, { at: number, calls: Calls, user?: true }>} */
const actions = new WeakMap();

/** The chat's calls are over: the last one was answered, or their turn ended. @param {string} chatId */
function callsOver(chatId) {
  const calls = underWay.get(chatId);
  if (calls) calls.ended = Date.now();
  underWay.delete(chatId);
}

/** A call of the chat's begins (a batch is one call). The function it returns says that it was answered. @param {string} chatId @returns {() => void} */
function called(chatId) {
  const calls = underWay.get(chatId) ?? { open: 0, ended: Infinity };
  underWay.set(chatId, calls);
  calls.open++;
  return () => {
    calls.open--;
    // a turn that ended first closed them
    if (!calls.open && underWay.get(chatId) === calls) callsOver(chatId);
  };
}

/** The mark of a tab the user acted in last: it is theirs until the agent acts on it. */
const THEIRS = Object.freeze({ at: 0, calls: Object.freeze({ open: 0, ended: -Infinity }), user: /** @type {const} */ (true) });

/** Whether `tab` has `key` set, or the tab it is a popup of. @param {any} tab @param {'signin' | 'takenOver' | 'userTook'} key */
const has = (tab, key) => !!(tab[key] || tab.root?.[key]);
/** Whether the user has the tab now. @param {any} tab */
const isTheirs = (tab) => has(tab, 'signin') || has(tab, 'takenOver');

/**
 * An action is made on `tab` now: what the page does from here on is its doing. To be called before the page hears of it.
 * While the user has the tab the action is theirs: what they do in a page on a Host reaches it as commands too (remoteView.cjs).
 * @param {any} tab
 */
function acted(tab) {
  const now = Date.now();
  actions.set(tab, isTheirs(tab) ? THEIRS : { at: now, calls: underWay.get(tab.chatId) ?? { open: 0, ended: now } });
}

/**
 * The page in `opener` opened `tab` (a popup, or a tab of its own): it goes with the action at work in `opener`; it is the user's while they have `opener`, until the agent acts on it; else it is the page's own.
 * @param {any} tab @param {any} opener
 */
function openedBy(tab, opener) {
  const last = doing(opener) === 'user' ? THEIRS : actions.get(opener);
  if (last) actions.set(tab, last);
}

/** Whether a call besides the one that asks is under way that may be at work in `tab`: what breaks there is for that call to tell. @param {any} tab */
function inOtherHands(tab) {
  const calls = underWay.get(tab.chatId);
  return !!calls && calls.open > 1 && actions.get(tab)?.calls === calls;
}

/** @typedef {'user' | 'action' | 'opening' | 'page'} Doing */

/**
 * Whose doing what happens in `tab` at `at` (now) is: 'user', while they have it (a popup goes with the tab that opened it); 'action', from an action on until REACH_MS after its call was answered,
 * and 'opening' once that action opened a page; else 'page', the page's own.
 * @param {any} tab @param {number} [at] @returns {Doing}
 */
function doing(tab, at = Date.now()) {
  if (isTheirs(tab)) return 'user';
  const last = actions.get(tab);
  if (last && at >= last.at && at <= last.calls.ended + REACH_MS) return tab.openedAt >= last.at ? 'opening' : 'action';
  // taken over in an earlier turn and not handed back: the agent may act on it again, and between its actions it is the user's
  return has(tab, 'userTook') || last?.user ? 'user' : 'page';
}

/** @typedef {{ entry: any, page: string, at: number, key: string, text: string, matters: boolean }} Failure  `page`: the address of the page it came from; `key`: what makes it the same failure as another */

/**
 * The texts of the `failures` (oldest first) to tell now. An action's is told each time (a second Save that is refused too must not look saved), unless it is no change to the site and the page
 * fails so on its own, or did when it was opened before. Of what the page does on its own a refused change alone is told, the first time.
 * @param {Failure[]} failures @param {number} began @param {(url: string) => boolean} mayRead
 */
function news(failures, began, mayRead) {
  /** @type {Map<string, any[]>} the entries of each failure so far */
  const seen = new Map();
  /** @type {Set<string>} */
  const out = new Set();
  for (const { entry, page, at, key, text, matters } of failures) {
    const same = seen.get(key) ?? [];
    const own = same.some((e) => e.by === 'page');
    const told = same.some((e) => e.told);
    seen.set(key, same);
    same.push(entry);
    if (entry.told || entry.by === 'user' || entry.by === 'before' || (entry.by === 'page' && !matters) || !mayRead(page)) continue;
    entry.told = true;
    if (entry.by === 'page') {
      if (!told) out.add(`${text} (from before this call)`);
    } else if (matters && own) out.add(`${text} (the page also sends this on its own)`);
    else if (matters || !(own || (entry.by === 'opening' && told))) out.add(at < began ? `${text} (from before this call)` : text);
  }
  return [...out];
}

/** The requests `tab` buffered, in the order they were sent. @param {any} tab @returns {any[]} */
const sentBy = (tab) => tab.netOrder.map((/** @type {string} */ id) => tab.network.get(id)).filter(Boolean);

/** `items` listed up to LISTED, with how many more there were, after `what`. @param {string} what @param {string[]} items */
const line = (what, items) =>
  `${what} (${items.length}): ${items.slice(0, LISTED).join('; ')}${items.length > LISTED ? ` (+${items.length - LISTED} more)` : ''}.`;

/**
 * The lines for what broke in `tab` that the model does not know yet, for the answer to a call that began at `began`; none when nothing did.
 * @param {any} tab @param {number} began
 * @param {(url: string) => boolean} mayRead whether the chat may read the page at an address now: what broke on another is told once it may
 * @returns {string[]}
 */
function problemLines(tab, began, mayRead) {
  const here = partsOf(tab.url)?.site;
  const errors = tab.console
    .filter((/** @type {any} */ e) => e.uncaught)
    .map((/** @type {any} */ e) => {
      const text = (e.line ??= plain(e.text, ERROR_CHARS));
      return { entry: e, page: e.page, at: e.at, key: `${partsOf(e.page)?.site} ${text}`, text, matters: false };
    });
  const requests = sentBy(tab).flatMap((r) => {
    const p = isBroken(r) ? partsOf(r.url) : null;
    // the page it is one of: the one that sent it, if it went to that page's own site, or the open one, for the page's own document
    const page = p && !isNoise(r, p.path) && [r.page, tab.url].find((url) => partsOf(url)?.site === p.site);
    if (!page) return [];
    const where = `${p.site === here ? '' : p.site}${clip(p.path, PATH_CHARS)}`;
    return [
      {
        entry: r,
        page,
        at: r.started,
        key: `${r.method} ${p.site}${p.path}`,
        text: `${r.method} ${where} ${reason(r)}`,
        matters: matters(r),
      },
    ];
  });
  const broke = { 'Page errors': errors.filter((/** @type {Failure} */ e) => e.text), 'Failed requests': requests };
  return Object.entries(broke)
    .map(([what, failures]) => ({ what, items: news(failures, began, mayRead) }))
    .filter(({ items }) => items.length)
    .map(({ what, items }) => line(what, items));
}

/**
 * A call that began at `began` failed: nothing about `tab` is told with it, and what broke comes with the next answer, but for a page that did not load. The failure says that, though not the status of a page
 * the site refused with nothing in it.
 * @param {any} tab @param {number} began
 */
function callFailed(tab, began) {
  for (const r of sentBy(tab)) if (r.started >= began && r.type === 'Document' && r.error && !isRefused(r)) r.told = true;
}

module.exports = { problemLines, callFailed, called, callsOver, acted, openedBy, doing, inOtherHands, siteOf, REACH_MS };
