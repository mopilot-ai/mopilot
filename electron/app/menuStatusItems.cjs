// The menu-bar item's Needs you, Running and plan usage rows, as plain menu items from a snapshot (electron/app/menuStatus.cjs reads it).
const NEEDS_SHOWN = 8;
const RUNNING_SHOWN = 20;
const TITLE_MAX = 40;
const FOLDER_MAX = 60;
const DAY = 24 * 60 * 60 * 1000;

/**
 * @typedef {{ command: string, folder: string, version: string, allow: () => void, deny: () => void }} Quick
 * @typedef {{ chatId: string, title: string, quick: Quick | null }} NeedsRow
 * @typedef {{ chatId: string, title: string, turn: string, stop: (() => void) | null }} RunningRow
 * @typedef {{ label: string, usedPercent: number, resetsAt: number | null, resetsText?: string, stale: boolean }} UsageWindow
 * @typedef {{ harness: string, account: string, label: string, status: string, state: string, windows: UsageWindow[] }} UsageAccount
 * @typedef {(text: string, values?: readonly unknown[]) => string} T
 */

/** A folder's end, which tells it from another. */
const tail = (/** @type {string} */ path) => (path.length > FOLDER_MAX ? `…${path.slice(1 - FOLDER_MAX)}` : path);
const clip = (/** @type {string} */ s, max = TITLE_MAX) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** "3:00 PM" today, "Fri" within a week, else "Nov 20". @param {number} at ms @param {number} now */
function resetTime(at, now) {
  const when = new Date(at);
  if (when.toDateString() === new Date(now).toDateString()) return when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (at - now < 7 * DAY) return when.toLocaleDateString([], { weekday: 'short' });
  return when.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** What one window says: the share left (or Limited), its reset and whether the reading is old. */
function windowText(/** @type {UsageWindow} */ w, /** @type {number} */ now, /** @type {T} */ t) {
  // a figure from before its own reset is not a figure
  if (w.resetsAt !== null && w.resetsAt * 1000 <= now) return t('Refresh needed');
  const left = Math.max(0, 100 - Math.round(w.usedPercent));
  const reset =
    w.resetsAt !== null ? t('resets {0}', [resetTime(w.resetsAt * 1000, now)]) : w.resetsText ? t('resets {0}', [w.resetsText]) : '';
  return [left ? t('{0}% left', [left]) : t('Limited'), reset, w.stale ? t('last known') : ''].filter(Boolean).join(' · ');
}

/** The window with the least left among those still in their period, else the first. */
function tightest(/** @type {UsageWindow[]} */ windows, /** @type {number} */ now) {
  const current = windows.filter((w) => w.resetsAt === null || w.resetsAt * 1000 > now);
  return (current.length ? current : windows).reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
}

/** An address as a menu may show it: its first letter and its domain, for anyone who can see the screen. */
const masked = (/** @type {string} */ s) => s.replace(/([^\s@<>()·])[^\s@<>()·]*@([^\s@<>()·]+\.[^\s@<>()·]+)/g, '$1***@$2');

/**
 * What each account's row is called: the agent's name; two rows of one name also say their account (masked), or its id
 * where the account has no other name, and are numbered if that still reads the same.
 * @param {UsageAccount[]} accounts @param {(harness: string, account: UsageAccount) => string} nameOf
 */
function told(accounts, nameOf) {
  const twice = (/** @type {string[]} */ list, /** @type {string} */ s) => list.indexOf(s) !== list.lastIndexOf(s);
  const plain = accounts.map((a) => masked(nameOf(a.harness, a)));
  const full = plain.map((name, i) => {
    if (!twice(plain, name)) return name;
    const own = masked(accounts[i].label);
    return `${name} · ${own === name ? masked(accounts[i].account) : own}`;
  });
  return full.map((name, i) => (twice(full, name) ? `${name} (${full.slice(0, i + 1).filter((n) => n === name).length})` : name));
}

/**
 * One row per signed-in account whose plan is read; an account with no reader (an API key, a harness without one) has no row.
 * @param {UsageAccount[]} accounts @param {{ nameOf: (harness: string, account: UsageAccount) => string, now: number, t: T, open: () => void }} o
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function usageItems(accounts, { nameOf, now, t, open }) {
  // a login that lapsed is worth saying; one never signed in, or an agent that is off or being checked, is not
  const shown = accounts.filter(
    (a) => a.state === 'available' || (a.state === 'unavailable' && a.status === 'ok') || a.status === 'expired',
  );
  const names = told(shown, nameOf);
  return shown.map((a, i) => {
    const name = clip(names[i]);
    if (a.state !== 'available' || !a.windows.length)
      return {
        label: `${name}   ${a.status === 'expired' ? t('Sign in needed') : t('Usage unavailable')}`,
        click: open,
      };
    const worst = tightest(a.windows, now);
    const label = `${name}   ${windowText(worst, now, t)}`;
    if (a.windows.length === 1) return { label, click: open };
    return {
      label,
      submenu: a.windows.map((w) => ({
        label: `${w.label}   ${windowText(w, now, t)}`,
        click: open,
      })),
    };
  });
}

/**
 * @param {object} o
 * @param {NeedsRow[]} o.needs
 * @param {RunningRow[]} o.running
 * @param {UsageAccount[]} o.usage
 * @param {(harness: string, account: UsageAccount) => string} o.nameOf
 * @param {(chatId: string) => void} o.openChat
 * @param {() => void} o.openUsage
 * @param {() => void} o.openApp
 * @param {number} o.now
 * @param {T} o.t
 * @returns {Electron.MenuItemConstructorOptions[]} empty when there is nothing to say; else ending in a separator
 */
function menuStatusItems({ needs, running, usage, nameOf, openChat, openUsage, openApp, now, t }) {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const out = [];
  if (needs.length) {
    out.push({ label: t('Needs you'), enabled: false });
    for (const row of needs.slice(0, NEEDS_SHOWN)) {
      const open = () => openChat(row.chatId);
      // the id tells a redraw that another chat or request is behind the same words
      const id = `needs:${row.chatId}:${row.quick?.version ?? ''}`;
      if (!row.quick) out.push({ id, label: clip(row.title), click: open });
      else
        out.push({
          id,
          label: `${clip(row.title)} · ${clip(row.quick.command, 30)}`,
          submenu: [
            { label: row.quick.command, enabled: false },
            ...(row.quick.folder ? [{ label: t('in {0}', [tail(row.quick.folder)]), enabled: false }] : []),
            { type: 'separator' },
            { label: t('Allow Once'), click: row.quick.allow },
            { label: t('Deny'), click: row.quick.deny },
            { type: 'separator' },
            { label: t('Open Chat'), click: open },
          ],
        });
    }
    if (needs.length > NEEDS_SHOWN)
      out.push({
        label: t('{0} more…', [needs.length - NEEDS_SHOWN]),
        click: openApp,
      });
  }
  if (running.length) {
    const rows = running.slice(0, RUNNING_SHOWN).map((row) => ({
      id: `running:${row.chatId}:${row.turn}`,
      label: clip(row.title),
      submenu: [{ label: t('Open Chat'), click: () => openChat(row.chatId) }, ...(row.stop ? [{ label: t('Stop'), click: row.stop }] : [])],
    }));
    out.push({
      label: t('Running {0}', [running.length]),
      submenu:
        running.length > RUNNING_SHOWN
          ? [
              ...rows,
              {
                label: t('{0} more…', [running.length - RUNNING_SHOWN]),
                click: openApp,
              },
            ]
          : rows,
    });
  }
  const rows = usageItems(usage, { nameOf, now, t, open: openUsage });
  if (rows.length) {
    if (out.length) out.push({ type: 'separator' });
    out.push(...rows);
  }
  if (out.length) out.push({ type: 'separator' });
  return out;
}

module.exports = { menuStatusItems, resetTime, NEEDS_SHOWN, RUNNING_SHOWN };
